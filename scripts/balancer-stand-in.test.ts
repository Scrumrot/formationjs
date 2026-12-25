import { X509Certificate } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  VERIFY_HEADERS,
  askedThrough,
  boundTo,
  certificateFor,
  forwardedHeaders,
  holderOf,
  listenerTls,
  listening,
  madeForARun,
  rfc2253,
  verifiedHeaders,
} from "./balancer-stand-in.mjs";

// The journeys that use this hold a project to who it takes a caller for
// behind the load balancer, and a project passes that for the wrong reason
// behind a stand-in that does less than the load balancer does: a caller with
// no certificate let through, and the project's own refusal of a request
// naming nobody is all that was seen; a caller's header left in place beside
// the stand-in's, and the project reading a header that arrived twice as one
// that did not is all that was seen. So the stand-in is held here, by what
// arrives behind it, to each thing AWS documents of the load balancer, and
// each of those is planted as a fault, to show the holding would see it go.

type Made = ReturnType<typeof madeForARun>;
type Lines = readonly string[];
type Balancer = Awaited<ReturnType<typeof listening>>;
// Read off the one parameter by its place. `Parameters<typeof listening>` is
// `never`: the stand-in is JavaScript that takes its options apart as they
// come in, and TypeScript will not read such a function's parameters as a list.
type Options = typeof listening extends (options: infer Asked) => unknown ? Partial<Asked> : never;

/**
 * What the stand-in hands whatever writes the lines it sends on
 * (`forwardedHeaders`). Said here because the stand-in, being JavaScript,
 * says nothing of it, and a fault below reads two of these as lists.
 */
type Forwarding = Readonly<{
  arrived: Lines;
  written: readonly (readonly [name: string, value: string])[];
  from: string;
  port: number;
}>;

/** The lines of a request's headers under one name, in whatever case they came. */
const linesOf = (lines: Lines, name: string): readonly string[] =>
  lines.flatMap((value, index) =>
    index % 2 === 0 && value.toLowerCase() === name.toLowerCase() ? [lines[index + 1] ?? ""] : [],
  );

/** What arrived behind the stand-in, one request's raw lines at a time, in order. */
const arrivals: Lines[] = [];

/** What the project's servers are, to the stand-in: something that answers, and keeps what it was sent. */
const target = http.createServer((request, response) => {
  // Added to in place: the one list this file keeps, at its edge.
  arrivals.push(request.rawHeaders);
  response.writeHead(200, { "content-type": "application/json" });
  response.end("{}");
});

const GROUP = "made-up:targetgroup/stand-in-cert/1";
const made: Made = madeForARun();

/** The issuer the stand-in writes for a caller under the authority that is trusted and not listed. */
const unlistedIssuer = rfc2253(new X509Certificate(made.unlisted.certificate).issuer);

const targetPort = (): number => (target.address() as AddressInfo).port;

const balancerWith = (options: Options = {}): Promise<Balancer> =>
  listening({
    certificate: made.server.certificate,
    key: made.server.key,
    bundle: made.bundle,
    checks: "certificates",
    group: GROUP,
    targetOf: (group: string) =>
      Promise.resolve(group === GROUP ? { host: "127.0.0.1", port: targetPort() } : undefined),
    ...options,
  });

/** One request through a stand-in, as `as`, and the lines that arrived behind it for it, if any did. */
const through = async (
  balancer: Balancer,
  as: Made["person"] | undefined,
  lines: Lines = [],
  path = "/whoami",
) => {
  const before = arrivals.length;
  const answer = await askedThrough({ port: balancer.port, authority: made.server.authority, as })(
    "GET",
    path,
    [...lines],
  );

  return { answer, arrived: arrivals.slice(before)[0] };
};

/** A caller's own lines under both names, twice and in three cases, naming somebody else under the listed authority. */
const FORGED: Lines = [
  VERIFY_HEADERS.subject,
  made.forged,
  VERIFY_HEADERS.subject.toLowerCase(),
  made.forged,
  VERIFY_HEADERS.issuer.toUpperCase(),
  made.issuer,
  VERIFY_HEADERS.issuer,
  made.issuer,
];

/**
 * What is wrong with a stand-in, by what arrives behind it, in words: what
 * the journeys need of it and the project cannot check.
 *
 * - A caller with a certificate the listed authority signed arrives named,
 *   once, by the subject and the issuer as RFC 2253 writes them.
 * - Sending somebody else's name under both headers changes nothing of that.
 * - A caller under an authority the store trusts and the project does not
 *   list arrives as that authority's, even sending the listed one's name.
 * - A caller with no certificate, and one under an authority the store does
 *   not hold, never arrive at all.
 */
const faultsOf = async (balancer: Balancer): Promise<readonly string[]> => {
  const named = (arrived: Lines | undefined, subject: string, issuer: string): boolean =>
    arrived !== undefined &&
    JSON.stringify(linesOf(arrived, VERIFY_HEADERS.subject)) === JSON.stringify([subject]) &&
    JSON.stringify(linesOf(arrived, VERIFY_HEADERS.issuer)) === JSON.stringify([issuer]);
  const person = await through(balancer, made.person);
  const forging = await through(balancer, made.person, FORGED);
  const unlisted = await through(balancer, made.unlisted, FORGED);
  const nobody = await through(balancer, undefined, FORGED);
  const stranger = await through(balancer, made.stranger, FORGED);

  return [
    ...(named(person.arrived, made.subject, made.issuer)
      ? []
      : ["a caller with a good certificate did not arrive named, once, as it is written"]),
    ...(named(forging.arrived, made.subject, made.issuer)
      ? []
      : ["a caller who sent somebody else's name arrived as other than their certificate"]),
    ...(named(unlisted.arrived, made.subject, unlistedIssuer)
      ? []
      : ["a caller under an authority that is not listed arrived under another issuer"]),
    ...(nobody.arrived === undefined && nobody.answer.code === 0
      ? []
      : ["a caller with no certificate was let through"]),
    ...(stranger.arrived === undefined && stranger.answer.code === 0
      ? []
      : ["a caller under an authority outside the store was let through"]),
  ];
};

beforeAll(() => new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve)));
afterAll(() => new Promise<void>((resolve) => target.close(() => resolve())));

describe("what the load balancer writes, against AWS's own examples", () => {
  // The page's examples, made into a certificate: a name the other way round
  // from how it is written, a serial number that begins with a zero, and the
  // example's dates. A certificate long expired, so it is read here and never
  // offered to anything.
  const issuer = holderOf([
    ["C", "US"],
    ["ST", "Washington"],
    ["L", "Seattle"],
    ["O", "mTLS"],
    ["OU", "rootCA"],
    ["CN", "rootcamtls.com"],
  ]);
  const holder = holderOf([
    ["C", "US"],
    ["ST", "Washington"],
    ["O", "mTLS"],
    ["OU", "client-3"],
    ["CN", "client_.com"],
  ]);
  const certificate = new X509Certificate(
    certificateFor({
      holder,
      by: issuer,
      kind: "client",
      serial: Buffer.from("03A5B1", "hex"),
      from: new Date("2023-09-21T01:50:17Z"),
      until: new Date("2024-09-20T01:50:17Z"),
    }),
  );
  const written = Object.fromEntries(verifiedHeaders(certificate));

  it("writes each header the page shows as the page shows it", () => {
    expect(written).toMatchObject({
      "X-Amzn-Mtls-Clientcert-Serial-Number": "03A5B1",
      "X-Amzn-Mtls-Clientcert-Issuer":
        "CN=rootcamtls.com,OU=rootCA,O=mTLS,L=Seattle,ST=Washington,C=US",
      "X-Amzn-Mtls-Clientcert-Subject": "CN=client_.com,OU=client-3,O=mTLS,ST=Washington,C=US",
      "X-Amzn-Mtls-Clientcert-Validity":
        "NotBefore=2023-09-21T01:50:17Z;NotAfter=2024-09-20T01:50:17Z",
    });
  });

  it("writes the leaf as its PEM, URL-encoded with +=/ left as they are", () => {
    const leaf = written["X-Amzn-Mtls-Clientcert-Leaf"] ?? "";

    expect(leaf.startsWith("-----BEGIN%20CERTIFICATE-----%0A")).toBe(true);
    expect(leaf).toMatch(/^[A-Za-z0-9\-._~+=/%]+$/);
    expect(decodeURIComponent(leaf)).toBe(certificate.toString());
  });

  // What RFC 2253 escapes is what a reader that takes a name apart gets
  // wrong. The project compares the whole of it, so all it needs is that the
  // same certificate is always written the same way, but the format is AWS's
  // to say and this is held to RFC 2253's.
  it("escapes a comma and a plus inside a value, and keeps a part with two values together", () => {
    const named = new X509Certificate(
      certificateFor({
        holder: holderOf([
          ["C", "US"],
          ["O", "Stand-In, Inc."],
          ["CN", "A+B"],
        ]),
        kind: "authority",
      }),
    );

    expect(rfc2253(named.subject)).toBe("CN=A\\+B,O=Stand-In\\, Inc.,C=US");
    expect(rfc2253("C=US\nO=One\nCN=Jane + UID=jdoe")).toBe("CN=Jane+UID=jdoe,O=One,C=US");
  });
});

describe("what a request is sent on with", () => {
  const written = [
    [VERIFY_HEADERS.subject, "CN=Jane"],
    [VERIFY_HEADERS.issuer, "CN=Authority"],
  ];

  it("takes away every line of the caller's under a name it writes, in any case", () => {
    const sent = forwardedHeaders({
      arrived: [
        "x-amzn-mtls-clientcert-subject",
        "CN=Sam",
        "X-AMZN-MTLS-CLIENTCERT-ISSUER",
        "CN=Mine",
        "X-Amzn-Mtls-Clientcert-Subject",
        "CN=Sam again",
        "Accept",
        "application/json",
      ],
      written,
      from: "203.0.113.7",
      port: 443,
    });

    expect(linesOf(sent, VERIFY_HEADERS.subject)).toEqual(["CN=Jane"]);
    expect(linesOf(sent, VERIFY_HEADERS.issuer)).toEqual(["CN=Authority"]);
    expect(linesOf(sent, "accept")).toEqual(["application/json"]);
  });

  it("hands on a caller's lines as sent where it writes none, which is a listener that checks nothing", () => {
    const sent = forwardedHeaders({
      arrived: [VERIFY_HEADERS.subject, "CN=Sam"],
      written: [],
      from: "203.0.113.7",
      port: 443,
    });

    expect(linesOf(sent, VERIFY_HEADERS.subject)).toEqual(["CN=Sam"]);
  });

  it("adds the caller's address after the X-Forwarded-For it was sent, and says how the caller came", () => {
    const sent = forwardedHeaders({
      arrived: [
        "X-Forwarded-For",
        "127.0.0.4",
        "x-forwarded-for",
        "127.0.0.8",
        "X-Forwarded-Proto",
        "http",
      ],
      written: [],
      from: "203.0.113.7",
      port: 443,
    });

    expect(linesOf(sent, "x-forwarded-for")).toEqual(["127.0.0.4, 127.0.0.8, 203.0.113.7"]);
    expect(linesOf(sent, "x-forwarded-proto")).toEqual(["https"]);
    expect(linesOf(sent, "x-forwarded-port")).toEqual(["443"]);
  });
});

describe("where a target group sends", () => {
  const cluster = (path: string): Promise<unknown> =>
    Promise.resolve(
      path === "/apis/eks.amazonaws.com/v1/targetgroupbindings"
        ? {
            items: [
              {
                metadata: { namespace: "shop" },
                spec: { targetGroupARN: GROUP, serviceRef: { name: "shop-web", port: "http" } },
              },
            ],
          }
        : path === "/api/v1/namespaces/shop/services/shop-web"
          ? { spec: { ports: [{ name: "http", port: 80 }] } }
          : path ===
              "/apis/discovery.k8s.io/v1/namespaces/shop/endpointslices?labelSelector=kubernetes.io%2Fservice-name%3Dshop-web"
            ? {
                items: [
                  {
                    ports: [{ name: "http", port: 8080 }],
                    endpoints: [
                      // A pod the Service has let go of, still stopping.
                      { addresses: ["10.42.0.7"], conditions: { ready: false } },
                      { addresses: ["10.42.0.9"], conditions: { ready: true } },
                    ],
                  },
                ],
              }
            : undefined,
    );

  it("is a pod ready behind the Service the binding names, on the port it names", async () => {
    expect(await boundTo(cluster)(GROUP)).toEqual({ host: "10.42.0.9", port: 8080 });
  });

  it("is nobody, for a Service with no pod ready behind it", async () => {
    const empty = (path: string): Promise<unknown> =>
      path.startsWith("/apis/discovery.k8s.io/") ? Promise.resolve({ items: [] }) : cluster(path);

    expect(await boundTo(empty)(GROUP)).toBeUndefined();
  });

  it("is nobody, for a group no binding names", async () => {
    expect(await boundTo(cluster)("made-up:targetgroup/stand-in-door/2")).toBeUndefined();
  });
});

describe("the stand-in for the load balancer", () => {
  it("does what AWS documents of a listener that verifies", async () => {
    const balancer = await balancerWith();

    try {
      expect(await faultsOf(balancer)).toEqual([]);
    } finally {
      await balancer.close();
    }
  });

  // Each fault planted alone, by replacing the one part of the stand-in that
  // does that thing, and each has to be named by what arrives behind it.
  const planted: readonly (readonly [string, Options, string])[] = [
    [
      "asks for a certificate and lets in one nobody signed",
      { tls: (asked) => ({ ...listenerTls(asked), rejectUnauthorized: false }) },
      "a caller with no certificate was let through",
    ],
    [
      "asks for a certificate and lets in one nobody signed",
      { tls: (asked) => ({ ...listenerTls(asked), rejectUnauthorized: false }) },
      "a caller under an authority outside the store was let through",
    ],
    [
      "never asks for a certificate",
      // Refusing nobody is said too, as the stand-in says it of a listener that
      // checks nothing: it means nothing where no certificate is asked for.
      { tls: () => ({ requestCert: false, rejectUnauthorized: false }) },
      "a caller with a good certificate did not arrive named, once, as it is written",
    ],
    [
      "writes its own lines beside the caller's",
      {
        forwards: ({ arrived, written, from, port }) => [
          ...forwardedHeaders({ arrived, written: [], from, port }),
          ...written.flat(),
        ],
      },
      "a caller who sent somebody else's name arrived as other than their certificate",
    ],
    [
      "takes away a caller's line only in the case it writes its own",
      {
        forwards: ({ arrived, written, from, port }: Forwarding) => {
          const names = written.map(([name]) => name);
          const kept = arrived.flatMap((value, index) =>
            index % 2 === 0 && !names.includes(value) ? [value, arrived[index + 1] ?? ""] : [],
          );

          return [
            ...forwardedHeaders({ arrived: kept, written: [], from, port }),
            ...written.flat(),
          ];
        },
      },
      "a caller who sent somebody else's name arrived as other than their certificate",
    ],
    [
      "writes the subject and leaves the issuer to the caller",
      {
        writes: (certificate) =>
          verifiedHeaders(certificate).filter(([name]) => name !== VERIFY_HEADERS.issuer),
      },
      "a caller under an authority that is not listed arrived under another issuer",
    ],
    [
      "writes a name in the order the certificate holds it",
      {
        writes: (certificate) =>
          verifiedHeaders(certificate).map(([name, value]) =>
            name === VERIFY_HEADERS.subject
              ? [name, certificate.subject.split("\n").join(",")]
              : [name, value],
          ),
      },
      "a caller with a good certificate did not arrive named, once, as it is written",
    ],
  ];

  it.each(planted)("is caught where it %s", async (_, options, fault) => {
    const balancer = await balancerWith(options);

    try {
      expect(await faultsOf(balancer)).toContain(fault);
    } finally {
      await balancer.close();
    }
  });

  it("is replaced as a listener is, and then checks what the new one checks and sends where it sends", async () => {
    const balancer = await balancerWith();

    try {
      // Changed where it stood, as Terraform does not: checking nothing, and
      // still sending to the group the servers are bound to. What a caller
      // wrote is what arrives, which is the harm door.tf replaces the
      // listener and the group together to keep away.
      await balancer.replaced({ checks: "nothing", group: GROUP });

      const unchecked = await through(balancer, undefined, FORGED);

      expect(linesOf(unchecked.arrived ?? [], VERIFY_HEADERS.subject)).toEqual([
        made.forged,
        made.forged,
      ]);

      // As Terraform does it: a new group, with nobody in it.
      await balancer.replaced({ checks: "nothing", group: "made-up:targetgroup/stand-in-door/2" });

      const replaced = await through(balancer, undefined, FORGED);

      expect([replaced.answer.code, replaced.arrived]).toEqual([503, undefined]);

      await balancer.replaced({ checks: "certificates", group: GROUP });
      expect(await faultsOf(balancer)).toEqual([]);
    } finally {
      await balancer.close();
    }
  });
});
