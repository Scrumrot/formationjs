// @vitest-environment jsdom
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Identify } from "../src/app";
import {
  authentication,
  callerPath,
  createApp,
  examples,
  grants,
  listable,
  memoryRepositories,
  roles,
} from "../src/app";
import { identifyWith } from "../src/auth";
import { front } from "../src/front";
import { sentOnFrom } from "../src/front-settings";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";

// Who the app takes somebody for, with nothing stood in for but the proxy:
// the app as `main.tsx` draws it, asking the project's own service, which
// finds out who is calling with `src/auth.ts` as it does when deployed.
//
// The proxy is the one part that cannot be here. It is the thing that sees a
// certificate, and all the service ever has of one is the headers the proxy
// writes: whose it was, and who issued it. So the test stands where the
// proxy is: every request the app makes passes through it, and it writes
// those headers, or does not.
//
// `web.test.tsx` draws the app as somebody already known. This is how the app
// finds that out, and what it says when it cannot.

const SUBJECT_HEADER = "x-test-client-subject";
const ISSUER_HEADER = "x-test-client-issuer";
const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
// The authority whose certificates sign people in here, made up like Jane.
const PEOPLE = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

type Stage = Readonly<{
  /** Where the service is. */
  url: string;
  /** From now on the browser shows the proxy a certificate. */
  present: () => void;
  /** From now on the proxy passes requests on as nobody's. */
  withdraw: () => void;
}>;

/** The service and a proxy in front of it, for the length of one test. */
const staged = async (certified: boolean): Promise<Stage> => {
  const identify: Identify = identifyWith({
    subjectHeader: SUBJECT_HEADER,
    // Told whose certificates count, as a deployed service is: the app is
    // drawn behind the check, and not behind the arrangement without one.
    issuers: { header: ISSUER_HEADER, listed: [PEOPLE] },
    roles: { [JANE]: roles },
  });
  // No record is kept of what these change: left out, the app would print each entry.
  const service = await listen(
    createApp(memoryRepositories(), undefined, identify, () => {}),
    LOCAL,
  );
  const url = `http://127.0.0.1:${service.port}`;
  // Each is a thing that happens once and stays so, which is all a test needs
  // of a certificate arriving and of one going away.
  const presented = new AbortController();
  const withdrawn = new AbortController();
  const direct = globalThis.fetch;

  if (certified) presented.abort();

  // The proxy. Whatever the app sent under the headers' names is thrown
  // away, and what the proxy knows is written in its place.
  vi.stubGlobal("fetch", ((input, init) => {
    const headers = new Headers(init?.headers);

    headers.delete(SUBJECT_HEADER);
    headers.delete(ISSUER_HEADER);

    if (presented.signal.aborted && !withdrawn.signal.aborted) {
      headers.set(SUBJECT_HEADER, JANE);
      headers.set(ISSUER_HEADER, PEOPLE);
    }

    return direct(input, { ...init, headers });
  }) satisfies typeof fetch);

  onTestFinished(() => service.close());

  // What the app is built with. Read when its modules are loaded, which is why
  // each test loads them afresh.
  vi.stubEnv("VITE_API_URL", url);

  return { url, present: () => presented.abort(), withdraw: () => withdrawn.abort() };
};

/** The app's modules, read afresh: they find out where the service is as they load. */
const fresh = async () => {
  cleanup();
  vi.resetModules();

  return {
    ...(await import("../src/web/App")),
    ...(await import("../src/web/pages")),
    ...(await import("../src/web/session")),
  };
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, "", "/");
});

/** A list the service does not hand to a caller it cannot identify, where the project has one. */
const guarded = listable.find((resource) => (grants[resource]?.list ?? "anyone") !== "anyone");

/**
 * The names in the navigation that are pages formation generated. An app may have
 * pages of its own beside them (`src/web/App.tsx`), and those are not these
 * cases' to count.
 */
const generatedAmong = (
  tabs: readonly HTMLElement[],
  generated: readonly Readonly<{ title: string }>[],
): readonly (string | null)[] =>
  tabs
    .map((tab) => tab.textContent)
    .filter((title) => generated.some((page) => page.title === title));

// For as long as the service asks who is calling. A project whose config stops
// asking (`"auth": "none"`) has a service with nothing to say about whose
// certificate a request came with, and so nobody here to find out about.
describe.runIf(authentication !== undefined)("who the app takes somebody for", () => {
  it("is whoever the proxy says the certificate was, with no button to press", async () => {
    await staged(true);

    const { App, pages, useSession } = await fresh();

    render(<App />);

    // Nothing is drawn for somebody until the service has said who they are.
    expect(screen.getByText("Finding out who you are...")).toBeDefined();
    expect(generatedAmong(await screen.findAllByRole("tab"), pages)).toEqual(
      pages.map((page) => page.title),
    );
    // As the service knows them: it is what the roles are written against.
    expect(screen.getByText(JANE)).toBeDefined();
    // And every page is told who that is, by that same name.
    const { result } = renderHook(useSession);

    await waitFor(() =>
      expect(result.current).toMatchObject({ viewer: { kind: "signed-in", subject: JANE } }),
    );
    // A page cannot take a certificate back, and does not offer to.
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("says so when no certificate reached the service, and asks again when told to", async () => {
    const proxy = await staged(false);
    const { App } = await fresh();

    render(<App />);

    expect(await screen.findByText(/was not told whose certificate/)).toBeDefined();
    expect(screen.queryAllByRole("tab")).toEqual([]);

    // Asking again without one changes nothing.
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText(/was not told whose certificate/)).toBeDefined();

    proxy.present();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect((await screen.findAllByRole("tab")).length).toBeGreaterThan(0);
    expect(screen.getByText(JANE)).toBeDefined();
  });

  it.skipIf(guarded === undefined)(
    "goes back to finding out who is looking when a request is refused as nobody's",
    async () => {
      const proxy = await staged(true);
      const { useSession } = await fresh();
      const Asking = () => {
        const session = useSession();

        return session.kind === "ready" ? (
          <button onClick={() => void session.fetch(`${proxy.url}/${guarded ?? ""}`)}>Ask</button>
        ) : (
          <p>{session.kind === "signed-out" ? session.said : session.kind}</p>
        );
      };

      render(<Asking />);

      // Let through while the certificate is shown: nothing changes.
      fireEvent.click(await screen.findByRole("button", { name: "Ask" }));
      expect(await screen.findByRole("button", { name: "Ask" })).toBeDefined();

      proxy.withdraw();
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));

      expect(await screen.findByText(/no longer knows who you are/)).toBeDefined();
    },
  );

  it("says that the service could not be asked, when what answers is not the service", async () => {
    const { url } = await staged(true);

    // Somewhere on the service that is not where it says who is calling.
    vi.stubEnv("VITE_API_URL", `${url}/nowhere`);

    const { App } = await fresh();

    render(<App />);

    expect(
      await screen.findByText(/could not be asked who you are: it answered 404/),
    ).toBeDefined();
  });
});

// ---- The same question, through what serves the app -----------------------------
//
// Deployed, a request does not reach the service from the proxy. It goes
// through what serves the app (`src/front.ts`), which hands `/api` on, and
// what the service decides who is calling from is whatever it was handed.
// The service takes a header that arrived twice for one that did not arrive
// (a proxy that adds its header beside a caller's own has sent two, and one
// is the caller's), which is only worth anything if two lines sent to the
// app are still two when they reach the service.
//
// So these ask the two together: the project's service behind the project's
// front, with header lines written out one by one, as a proxy and a caller
// between them would send them, and read who the service says is calling.
// `test/front.test.ts` holds what the front sends on. This holds that the
// service, sent that, takes nobody for somebody else.
//
// The front sends the service a header only when it was told of it, so it is
// told here what it is told where the project is deployed: the names the
// service reads the proxy's headers by, under the service's own settings
// (`src/front-settings.ts`). Told nothing, it hands on nothing that says who
// is calling, and the last of these holds the two together to that.

/** Somebody the service knows, whom another caller would like to be taken for. */
const RICHARD = "CN=ROE.RICHARD.R.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

/** What the proxy writes of a certificate of Jane's: a name, its value, the next name. */
const JANES = [SUBJECT_HEADER, JANE, ISSUER_HEADER, PEOPLE];

/** What a request was answered. */
type Answered = Readonly<{ status: number; said: unknown }>;

/** Asks who is calling, with header lines exactly as given, and reads the answer. */
type Asking = (lines: readonly string[]) => Promise<Answered>;

/**
 * Sends one request to what serves the app, with header lines exactly as
 * given and this body where there is one, and reads the answer.
 */
type Sending = (
  method: string,
  path: string,
  lines: readonly string[],
  body?: string,
) => Promise<Answered>;

/** What both halves are told of the proxy's headers where the project is deployed. */
const TOLD = {
  CLIENT_CERT_SUBJECT_HEADER: SUBJECT_HEADER,
  CLIENT_CERT_ISSUER_HEADER: ISSUER_HEADER,
};

/**
 * The service behind what serves the app, for the length of one test. `told`
 * is what the process that serves the app has for settings: the names of the
 * proxy's headers, unless a test says it was left without them.
 */
const sendingBehindTheApp = async (
  told: Readonly<Record<string, string>> = TOLD,
): Promise<Sending> => {
  const sending = sentOnFrom(told);

  if (sending.kind === "invalid") throw new Error(sending.problems.join("\n"));

  const service = await listen(
    createApp(
      memoryRepositories(),
      undefined,
      identifyWith({
        subjectHeader: SUBJECT_HEADER,
        issuers: { header: ISSUER_HEADER, listed: [PEOPLE] },
        roles: { [JANE]: roles, [RICHARD]: roles },
      }),
      () => {},
    ),
    LOCAL,
  );
  const server = createServer(
    front({
      // Nothing here asks for the app itself: a page with nothing on it.
      app: { page: "<!doctype html><html><head></head><body></body></html>", files: {} },
      api: new URL(`http://127.0.0.1:${service.port}`),
      told: {},
      speaksTo: [],
      sendsOn: sending.names,
      patienceMs: 2000,
      leaving: () => false,
    }),
  );

  onTestFinished(() => service.close());
  onTestFinished(
    () =>
      new Promise<void>((closed) => {
        server.close(() => closed());
        server.closeAllConnections();
      }),
  );
  await new Promise<void>((up) => {
    server.listen(0, "127.0.0.1", up);
  });

  const { port } = server.address() as AddressInfo;

  return (method, path, lines, body) =>
    new Promise((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          agent: false,
          // Given as lines, nothing is joined and nothing is put in order:
          // `fetch` would make one header of two before they left.
          headers: [
            "Host",
            "app.test",
            ...lines,
            ...(body === undefined ? [] : ["Content-Length", String(Buffer.byteLength(body))]),
          ],
        },
        (response) => {
          text(response).then(
            (answer) =>
              resolve({
                status: response.statusCode ?? 0,
                // A Node that refuses a request itself says nothing after the head.
                said: answer === "" ? undefined : (JSON.parse(answer) as unknown),
              }),
            reject,
          );
        },
      )
        .on("error", reject)
        .end(body);
    });
};

/** The same, to ask who is calling and nothing else. */
const behindTheApp = async (told: Readonly<Record<string, string>> = TOLD): Promise<Asking> => {
  const sending = await sendingBehindTheApp(told);

  return (lines) => sending("GET", `/api${callerPath ?? ""}`, lines);
};

describe.runIf(authentication !== undefined && callerPath !== undefined)(
  "who the service takes a caller for, asked through what serves the app",
  () => {
    it("is whoever the proxy's one line of each says", async () => {
      const asking = await behindTheApp();

      expect(await asking(JANES)).toEqual({
        status: 200,
        said: expect.objectContaining({ kind: "identified", subject: JANE }),
      });
      // Under another case too: a header's name is one name however it is written.
      expect(await asking(["X-Test-Client-SUBJECT", JANE, "X-TEST-Client-Issuer", PEOPLE])).toEqual(
        {
          status: 200,
          said: expect.objectContaining({ kind: "identified", subject: JANE }),
        },
      );
    });

    it("is nobody when a caller's own line arrived beside the proxy's, whichever is first", async () => {
      const asking = await behindTheApp();
      const nobody = { status: 200, said: { kind: "anonymous" } };

      // The proxy added its lines after the caller's, and before them.
      expect(await asking([SUBJECT_HEADER, RICHARD, ...JANES])).toEqual(nobody);
      expect(await asking([...JANES, SUBJECT_HEADER, RICHARD])).toEqual(nobody);
      // The caller's in a case of its own is the same header.
      expect(await asking(["X-Test-Client-Subject", RICHARD, ...JANES])).toEqual(nobody);
      // And the same of who issued the certificate: two answers are none.
      expect(await asking([ISSUER_HEADER, PEOPLE, ...JANES])).toEqual(nobody);
    });

    it("is nobody when the request called the proxy's header the connection's", async () => {
      const asking = await behindTheApp();

      // Whatever is named there goes no further than the app, by the rule
      // every proxy keeps, so the service is told of no certificate at all.
      expect(await asking([...JANES, "Connection", `close, ${SUBJECT_HEADER}`])).toEqual({
        status: 200,
        said: { kind: "anonymous" },
      });
    });

    it("is nobody through a front that was not told which headers the proxy writes", async () => {
      const nobody = { status: 200, said: { kind: "anonymous" } };
      const untold = await behindTheApp({});

      // The proxy's own lines, once each, which the service would take for
      // Jane: they stop at what serves the app, which hands on no header it
      // was not told of.
      expect(await untold(JANES)).toEqual(nobody);

      // And told of the subject's alone, in front of a service that asks who
      // issued the certificate: the issuer's stops there, and a certificate
      // from nobody the service knows of is nobody's.
      const half = await behindTheApp({ CLIENT_CERT_SUBJECT_HEADER: SUBJECT_HEADER });

      expect(await half(JANES)).toEqual(nobody);
    });

    it("is never asked of a request so long that the proxy's lines were not kept", async () => {
      const asking = await behindTheApp();
      // Node 22.14 keeps the first 1,023 header lines of a request and says
      // nothing of the rest. Behind enough of them the proxy's are gone, and
      // what is left is one subject, sent once: the caller's. A later Node
      // (22.23, 26.13) refuses a request of more than a thousand itself.
      const filler = Array.from({ length: 1100 }, (_, at) => [`F${at}`, "1"]).flat();
      const answer = await asking([
        SUBJECT_HEADER,
        RICHARD,
        ISSUER_HEADER,
        PEOPLE,
        ...filler,
        ...JANES,
      ]);

      // Refused by what serves the app, or by the Node under it with nothing
      // after the head: the service's answer never is, here.
      expect(answer.status).toBe(431);
      expect(answer.said).not.toEqual(expect.objectContaining({ kind: "identified" }));
    });
  },
);

// ---- A write from another site -----------------------------------------------
//
// A certificate is not something a page sends. The browser shows it to
// whatever stands in front of this app for every request it makes there,
// whichever page had it make the request, and the proxy writes its headers
// on that request as on any other. So a page on some other site, open in
// the browser of somebody the service knows, can have that browser send a
// write here, and what arrives says it is theirs.
//
// A browser can be had to send two things across sites without asking
// first: a form, and a request that reads no answer (`fetch` with
// `mode: "no-cors"`). Either carries a body of the page's choosing, under
// one of three types, none of them JSON. And a browser says of every such
// request where it comes from: `Sec-Fetch-Site`, and `Origin`.
//
// Two things refuse it, each by itself. What serves the app takes no write
// a browser says is from another site (`src/cross-site.ts`), and the
// generated routes read a body as JSON only when it says it is JSON. These
// send what such a page would have a browser send, through what serves the
// app, with the proxy's lines on it, and ask afterwards what the service
// holds.

/** A resource whose example can be created, and listed to see whether it was. */
const made = examples.find(
  ({ resource, operations }) => operations.includes("create") && listable.includes(resource),
);

/** What a browser writes on a request a page of another site had it send. */
const FROM_ELSEWHERE = ["Origin", "https://elsewhere.example", "Sec-Fetch-Site", "cross-site"];

describe.runIf(authentication !== undefined && made !== undefined)(
  "a write that a page of another site had the browser send",
  () => {
    const path = `/api/${made?.resource ?? ""}`;
    const body = JSON.stringify(made?.bodies.create);
    /** How many records the service holds, asked as Jane. */
    const held = async (sending: Sending): Promise<unknown> =>
      ((await sending("GET", path, JANES)).said as Readonly<{ total?: unknown }>).total;

    it("is taken when the app's own page sends it, which is what the rest are compared with", async () => {
      const sending = await sendingBehindTheApp();
      const answer = await sending(
        "POST",
        path,
        [...JANES, "Sec-Fetch-Site", "same-origin", "Content-Type", "application/json"],
        body,
      );

      expect(answer.status).toBe(201);
      expect(await held(sending)).toBe(1);
    });

    it("is refused by what serves the app, with the certificate's lines on it, and makes no record", async () => {
      const sending = await sendingBehindTheApp();
      // As `fetch(url, { method: "POST", mode: "no-cors", credentials:
      // "include", body })` sends it: a body that reads as JSON, called text.
      const answer = await sending(
        "POST",
        path,
        [...JANES, ...FROM_ELSEWHERE, "Content-Type", "text/plain;charset=UTF-8"],
        body,
      );

      expect({ status: answer.status, held: await held(sending) }).toEqual({
        status: 403,
        held: 0,
      });
      expect(answer.said).toMatchObject({ error: "cross_site" });
    });

    it("is refused by what serves the app whatever it calls its body", async () => {
      const sending = await sendingBehindTheApp();
      const answer = await sending(
        "POST",
        path,
        [...JANES, ...FROM_ELSEWHERE, "Content-Type", "application/json"],
        body,
      );

      expect({ status: answer.status, held: await held(sending) }).toEqual({
        status: 403,
        held: 0,
      });
    });

    it("is refused by the routes for what it calls its body, were it to get past what serves the app", async () => {
      const sending = await sendingBehindTheApp();
      // What a browser too old to say where a request comes from would send:
      // the same body under the same type, and neither header.
      const answer = await sending(
        "POST",
        path,
        [...JANES, "Content-Type", "text/plain;charset=UTF-8"],
        body,
      );

      expect({ status: answer.status, held: await held(sending) }).toEqual({
        status: 415,
        held: 0,
      });
      expect(answer.said).toMatchObject({ error: "unsupported_media_type" });
    });
  },
);
