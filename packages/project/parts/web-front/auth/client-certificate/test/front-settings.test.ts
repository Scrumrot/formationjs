import { describe, expect, it } from "vitest";

import { SENT_ON, sentOn } from "../src/front";
import { sentOnFrom, told, unsaid } from "../src/front-settings";

// What the process that serves the app reads from its settings
// (`src/front-settings.ts`), in a project whose service goes by a
// certificate: which headers the proxy in front writes of one, under the
// names the service is told them by. Those are the headers that say who is
// calling which the service is sent, and it is sent no other.
//
// `front.test.ts` holds what is sent on to the list. This holds the list to
// the project. `certificate.test.tsx` asks the project's own service who is
// calling, through a front that was told this way.

/** What a deployment behind an AWS load balancer tells the service, and this. */
const SETTINGS = {
  CLIENT_CERT_SUBJECT_HEADER: "X-Amzn-Mtls-Clientcert-Subject",
  CLIENT_CERT_ISSUER_HEADER: "X-Amzn-Mtls-Clientcert-Issuer",
  // The service's alone, in the same ConfigMap. Neither names a header.
  CLIENT_CERT_ISSUERS: '["CN=An Authority,C=US"]',
  CLIENT_CERT_ROLES: '{"CN=DOE.JANE.Q.1234567890,OU=STAFF,C=US":["maintainer"]}',
};

const SUBJECT = "x-amzn-mtls-clientcert-subject";
const ISSUER = "x-amzn-mtls-clientcert-issuer";

const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
const RICHARD = "CN=ROE.RICHARD.R.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

/** Where a request came from, for what is sent on to be written with. */
const FROM = { to: "service.internal:3000", peer: "10.1.2.3", proto: "http" } as const;

/** What the front writes itself, on every request it hands on from there. */
const ITS_OWN = [
  ...["X-Forwarded-For", "10.1.2.3", "X-Forwarded-Host", "app.test"],
  ...["X-Forwarded-Proto", "http"],
];

/** What the settings make the list of what is sent on, for settings that are not refused. */
const sendsOn = (settings: Readonly<Record<string, string | undefined>>): readonly string[] => {
  const list = sentOnFrom(settings);

  return list.kind === "valid" ? list.names : [];
};

/** What the service is sent of these lines, by a front with these settings: every line but its own. */
const through = (
  settings: Readonly<Record<string, string | undefined>>,
  lines: readonly string[],
): readonly string[] =>
  sentOn(["Host", "app.test", ...lines], FROM, sendsOn(settings)).slice(2, -ITS_OWN.length);

describe("what the deployed app is told", () => {
  it("is nothing: the proxy signs somebody in before the page is asked for", () => {
    expect(told(SETTINGS)).toEqual({});
  });
});

describe("which headers the service is sent, where it goes by a certificate", () => {
  it("is what says what a request's body is, and the headers the service is told to believe", () => {
    expect(sentOnFrom(SETTINGS)).toEqual({ kind: "valid", names: [...SENT_ON, SUBJECT, ISSUER] });
    // And the one the proxy's verdict is in, where the service is told one.
    expect(sentOnFrom({ ...SETTINGS, CLIENT_CERT_VERIFIED_HEADER: "ssl-client-verify" })).toEqual({
      kind: "valid",
      names: [...SENT_ON, SUBJECT, ISSUER, "ssl-client-verify"],
    });
    // Read as the service reads them: what a file leaves around one let go,
    // and one that is there and empty not set.
    expect(
      sendsOn({
        CLIENT_CERT_SUBJECT_HEADER: " x-client-subject\r\n",
        CLIENT_CERT_ISSUER_HEADER: "",
        CLIENT_CERT_VERIFIED_HEADER: " \t",
      }),
    ).toEqual([...SENT_ON, "x-client-subject"]);
  });

  it("carries what the proxy wrote under those names, however the names are written, and nothing else of who is calling", () => {
    expect(
      through(SETTINGS, [
        ...[
          "x-amzn-mtls-clientcert-subject",
          JANE,
          "X-AMZN-MTLS-CLIENTCERT-ISSUER",
          "CN=An Authority",
        ],
        // What another proxy would have written, and what a caller might
        // try: none of it is what this deployment's service reads.
        ...["ssl-client-subject-dn", RICHARD, "X-Client-Subject", RICHARD],
        ...["X-Forwarded-Client-Cert", `Subject="${RICHARD}"`, "ssl-client-verify", "SUCCESS"],
        ...["Authorization", "Bearer a-token", "Cookie", "session=1"],
        ...["X-Amzn-Mtls-Clientcert-Serial-Number", "01"],
      ]),
    ).toEqual([
      ...["x-amzn-mtls-clientcert-subject", JANE],
      ...["X-AMZN-MTLS-CLIENTCERT-ISSUER", "CN=An Authority"],
    ]);
  });

  // The service takes a header that says who is calling and arrived twice
  // for one that did not arrive: a proxy that adds its header beside a
  // caller's own has sent two, and one is the caller's. That is only worth
  // anything if the two are still two when they get there.
  it("carries a header that arrived on two lines as two lines, and never as one made of both", () => {
    expect(
      through(SETTINGS, [
        ...["X-Amzn-Mtls-Clientcert-Subject", RICHARD, "Content-Type", "application/json"],
        ...["x-amzn-mtls-clientcert-subject", JANE],
        ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=Another Authority"],
        ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=An Authority"],
      ]),
    ).toEqual([
      ...["X-Amzn-Mtls-Clientcert-Subject", RICHARD, "Content-Type", "application/json"],
      ...["x-amzn-mtls-clientcert-subject", JANE],
      ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=Another Authority"],
      ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=An Authority"],
    ]);
  });

  it("carries nothing that says who is calling when it was not told which headers do, and says so", () => {
    expect(sentOnFrom({})).toEqual({ kind: "valid", names: SENT_ON });
    expect(
      through({}, [
        ...[
          "X-Amzn-Mtls-Clientcert-Subject",
          JANE,
          "X-Amzn-Mtls-Clientcert-Issuer",
          "CN=An Authority",
        ],
        ...["X-Client-Subject", JANE, "Authorization", "Bearer a-token"],
      ]),
    ).toEqual([]);
    expect(unsaid({})).toEqual([
      "CLIENT_CERT_SUBJECT_HEADER is not set: no header that says whose certificate a request came with is handed on to the service, which takes every caller for nobody. Give this process the settings the service has that name a header: CLIENT_CERT_SUBJECT_HEADER, CLIENT_CERT_ISSUER_HEADER, CLIENT_CERT_VERIFIED_HEADER.",
    ]);
    // There and empty is not set, as the service has it.
    expect(unsaid({ CLIENT_CERT_SUBJECT_HEADER: " " })).toHaveLength(1);
    expect(unsaid(SETTINGS)).toEqual([]);
  });

  it("carries the issuer's header only where it was told of one", () => {
    const alone = { CLIENT_CERT_SUBJECT_HEADER: SETTINGS.CLIENT_CERT_SUBJECT_HEADER };

    expect(
      through(alone, [
        ...["X-Amzn-Mtls-Clientcert-Subject", JANE],
        ...["X-Amzn-Mtls-Clientcert-Issuer", "CN=An Authority"],
      ]),
    ).toEqual(["X-Amzn-Mtls-Clientcert-Subject", JANE]);
  });

  it("is also what the deployment adds", () => {
    expect(sendsOn({ ...SETTINGS, API_FORWARD_HEADERS: "Accept-Language" })).toEqual([
      ...SENT_ON,
      SUBJECT,
      ISSUER,
      "accept-language",
    ]);
  });

  // A service told to read a subject from one of these would never be sent
  // it, and would take everybody for nobody without a word of why.
  it("is refused for a header that could never be sent on, by the setting that names it", () => {
    expect(
      sentOnFrom({
        CLIENT_CERT_SUBJECT_HEADER: "X-Forwarded-For",
        CLIENT_CERT_ISSUER_HEADER: "Proxy-Authorization",
        CLIENT_CERT_VERIFIED_HEADER: "ssl client verify",
        API_FORWARD_HEADERS: "host",
      }),
    ).toEqual({
      kind: "invalid",
      problems: [
        'CLIENT_CERT_SUBJECT_HEADER names "X-Forwarded-For" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
        'CLIENT_CERT_ISSUER_HEADER names "Proxy-Authorization" as a header to hand on to the service. It is about one connection and not the request on it, and is never carried to the next.',
        'CLIENT_CERT_VERIFIED_HEADER names "ssl client verify" as a header to hand on to the service. It is not a header\'s name.',
        'API_FORWARD_HEADERS names "host" as a header to hand on to the service. It is a header written here, over whatever arrived under its name, and is never sent on as it came.',
      ],
    });
  });
});
