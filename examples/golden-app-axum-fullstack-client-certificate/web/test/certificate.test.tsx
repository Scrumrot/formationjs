// @vitest-environment jsdom
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { front } from "../src/front";
import { sentOnFrom } from "../src/front-settings";
import { authentication, callerPath, pages } from "../src/web/pages";

import { ISSUER_HEADER, JANE, PEOPLE, SUBJECT_HEADER, asTheProxy, toldOf } from "./caller";
import { ROLES, servedWith } from "./service";

// Who the app takes somebody for, with nothing stood in for but the proxy:
// the app as `main.tsx` draws it, asking the project's real service (the
// program cargo built, which `./service.ts` starts), which finds out who is
// calling with `src/auth.rs` as it does when deployed.
//
// The proxy is the one part that cannot be here. It is the thing that sees a
// certificate, and all the service ever has of one is the headers the proxy
// writes: whose it was, and who issued it. So the test stands where the
// proxy is: every request the app makes passes through it, and it writes
// those headers, or does not.
//
// `web.test.tsx` draws the app as somebody already known. This is how the app
// finds that out, and what it says when it cannot.

type Stage = Readonly<{
  /** Where the service is. */
  url: string;
  /** From now on the browser shows the proxy a certificate. */
  present: () => void;
  /** From now on the proxy passes requests on as nobody's. */
  withdraw: () => void;
}>;

/**
 * The service and a proxy in front of it, for the length of one test. `held`
 * is the roles the service is told Jane holds: every role the project's
 * rules name, unless the test is about somebody who holds fewer.
 */
const staged = async (certified: boolean, held: readonly string[] = ROLES): Promise<Stage> => {
  // Told which headers to read and whose certificates count, as a deployed
  // service is, and which roles are Jane's: a certificate carries none, and
  // who holds which is the service's to be told (`CLIENT_CERT_ROLES`).
  const { url } = await servedWith(toldOf({ [JANE]: held }));
  // Each is a thing that happens once and stays so, which is all a test needs
  // of a certificate arriving and of one going away.
  const presented = new AbortController();
  const withdrawn = new AbortController();
  const direct = globalThis.fetch;

  if (certified) presented.abort();

  // The proxy. Whatever the app sent under the headers' names is thrown
  // away, and what the proxy knows is written in its place.
  vi.stubGlobal("fetch", ((input, init) =>
    direct(input, {
      ...init,
      headers: asTheProxy(init?.headers, presented.signal.aborted && !withdrawn.signal.aborted),
    })) satisfies typeof fetch);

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

/**
 * A list the service does not hand to a caller it cannot identify, where the
 * project has one: the page that is not shown to nobody, which is at its
 * list's own path.
 */
const guarded = pages.find((page) => !page.shownTo({ kind: "anonymous" }));

/** Somebody the service knows who holds no role, as the app is told of one. */
const ROLELESS = { kind: "signed-in", subject: JANE, roles: [] } as const;

/**
 * The pages such a viewer is not shown: each is of a resource whose rules
 * ask a role of whoever lists it. None, unless a rule does.
 */
const WITHHELD = pages.filter((page) => !page.shownTo(ROLELESS));

/**
 * How long a wait is given that the service has to have said who is calling
 * for. What is waited on is there only after the app has asked a program of
 * its own, which on a machine with nothing else to do answers in a few
 * thousandths of a second. A wait that says nothing is given one second,
 * which nobody can promise of a busy machine, so each of these says ten:
 * well inside a test's own thirty (`vitest.config.ts`), so that an answer
 * that never comes still fails on the line that waited for it.
 */
const KNOWN_WITHIN = { timeout: 10_000 } as const;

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

    const { App, pages: drawn, useSession } = await fresh();

    render(<App />);

    // Nothing is drawn for somebody until the service has said who they are.
    expect(screen.getByText("Finding out who you are...")).toBeDefined();
    expect(
      generatedAmong(await screen.findAllByRole("tab", undefined, KNOWN_WITHIN), drawn),
    ).toEqual(drawn.map((page) => page.title));
    // As the service knows them: it is what the roles are written against.
    expect(screen.getByText(JANE)).toBeDefined();
    // And every page is told who that is, by that same name.
    const { result } = renderHook(useSession);

    await waitFor(
      () => expect(result.current).toMatchObject({ viewer: { kind: "signed-in", subject: JANE } }),
      KNOWN_WITHIN,
    );
    // A page cannot take a certificate back, and does not offer to.
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("says so when no certificate reached the service, and asks again when told to", async () => {
    const proxy = await staged(false);
    const { App } = await fresh();

    render(<App />);

    expect(
      await screen.findByText(/was not told whose certificate/, undefined, KNOWN_WITHIN),
    ).toBeDefined();
    expect(screen.queryAllByRole("tab")).toEqual([]);

    // Asking again without one changes nothing.
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(
      await screen.findByText(/was not told whose certificate/, undefined, KNOWN_WITHIN),
    ).toBeDefined();

    proxy.present();
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect((await screen.findAllByRole("tab", undefined, KNOWN_WITHIN)).length).toBeGreaterThan(0);
    expect(screen.getByText(JANE)).toBeDefined();
  });

  // A project is created with rules that name no role, and then the two
  // below have nothing to hold: whoever the service knows is shown
  // everything. The first begins to run when a rule names a role, for
  // anything. The second when a rule asks a role of whoever lists a
  // resource, which is what keeps its page from somebody: a role asked of a
  // write alone keeps nobody from a page, and there is then no page to be
  // told of.
  it.skipIf(ROLES.length === 0)(
    "takes somebody the service is told holds no role for somebody who holds none: the service says so, and the app shows the pages open to whoever it knows",
    async () => {
      // Jane's certificate, as in every case here, and not one role said to
      // be hers.
      const proxy = await staged(true, []);
      const { App } = await fresh();

      render(<App />);

      expect(await screen.findByText(JANE, undefined, KNOWN_WITHIN)).toBeDefined();
      // The roles are the ones the service was told and answered with: the
      // app has nothing else to go by. Asked here as the app asks, through
      // the proxy, it says Jane, by the authority that issued her
      // certificate, with no role at all. Whatever the project's rules ask a
      // role for, this is what stands between that and somebody who has
      // none.
      expect(await (await fetch(`${proxy.url}${callerPath ?? ""}`)).json()).toEqual({
        kind: "identified",
        subject: JANE,
        issuer: PEOPLE,
        roles: [],
      });
      // And the app goes by that answer: the pages open to somebody who is
      // known and holds no role, each of them and no other.
      expect(generatedAmong(screen.queryAllByRole("tab"), pages)).toEqual(
        pages.filter((page) => page.shownTo(ROLELESS)).map((page) => page.title),
      );
    },
  );

  it.skipIf(WITHHELD.length === 0)(
    "tells somebody the service is told holds no role that a page which asks for one is not theirs to see",
    async () => {
      await staged(true, []);
      // Opened at the page's own address: they may have been sent it.
      window.history.replaceState(null, "", WITHHELD[0]?.path ?? "/");

      const { App } = await fresh();

      render(<App />);

      expect(await screen.findByText(JANE, undefined, KNOWN_WITHIN)).toBeDefined();
      expect(screen.queryAllByRole("tab").map((tab) => tab.textContent)).not.toContain(
        WITHHELD[0]?.title,
      );
      expect(screen.getByText("You are not permitted to see this page.")).toBeDefined();
    },
  );

  it.skipIf(guarded === undefined)(
    "goes back to finding out who is looking when a request is refused as nobody's",
    async () => {
      const proxy = await staged(true);
      const { useSession } = await fresh();
      const Asking = () => {
        const session = useSession();

        return session.kind === "ready" ? (
          <button onClick={() => void session.fetch(`${proxy.url}${guarded?.path ?? ""}`)}>
            Ask
          </button>
        ) : (
          <p>{session.kind === "signed-out" ? session.said : session.kind}</p>
        );
      };

      render(<Asking />);

      // Let through while the certificate is shown: nothing changes.
      fireEvent.click(await screen.findByRole("button", { name: "Ask" }, KNOWN_WITHIN));
      expect(await screen.findByRole("button", { name: "Ask" }, KNOWN_WITHIN)).toBeDefined();

      proxy.withdraw();
      fireEvent.click(screen.getByRole("button", { name: "Ask" }));

      expect(
        await screen.findByText(/no longer knows who you are/, undefined, KNOWN_WITHIN),
      ).toBeDefined();
    },
  );

  it("says that the service could not be asked, when what answers is not the service", async () => {
    const { url } = await staged(true);

    // Somewhere on the service that is not where it says who is calling.
    vi.stubEnv("VITE_API_URL", `${url}/nowhere`);

    const { App } = await fresh();

    render(<App />);

    expect(
      await screen.findByText(
        /could not be asked who you are: it answered 404/,
        undefined,
        KNOWN_WITHIN,
      ),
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
// The two are written in two languages, and each reads header lines with a
// server of its own. `test/front.test.ts` holds what the front sends on.
// This holds that the service, sent that, takes nobody for somebody else.
//
// The front sends the service a header only when it was told of it, so it is
// told here what it is told where the project is deployed: the service's own
// settings, from which it reads the names the service reads the proxy's
// headers by (`src/front-settings.ts`). Told nothing, it hands on nothing
// that says who is calling, and the last of these holds the two together to
// that.

/** Somebody the service knows, whom another caller would like to be taken for. */
const RICHARD = "CN=ROE.RICHARD.R.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

/** What the proxy writes of a certificate of Jane's: a name, its value, the next name. */
const JANES = [SUBJECT_HEADER, JANE, ISSUER_HEADER, PEOPLE];

/** Asks who is calling, with header lines exactly as given, and reads the answer. */
type Asking = (lines: readonly string[]) => Promise<Readonly<{ status: number; said: unknown }>>;

/** What the service is told, and what serves the app with it where the project is deployed. */
const TOLD = toldOf({ [JANE]: ROLES, [RICHARD]: ROLES });

/**
 * The service behind what serves the app, for the length of one test. `told`
 * is what the process that serves the app has for settings: the service's
 * own, unless a test says it was left without them.
 */
const behindTheApp = async (told: Readonly<Record<string, string>> = TOLD): Promise<Asking> => {
  const sending = sentOnFrom(told);

  if (sending.kind === "invalid") throw new Error(sending.problems.join("\n"));

  const service = await servedWith(TOLD);
  const server = createServer(
    front({
      // Nothing here asks for the app itself: a page with nothing on it.
      app: { page: "<!doctype html><html><head></head><body></body></html>", files: {} },
      api: new URL(service.url),
      told: {},
      speaksTo: [],
      sendsOn: sending.names,
      patienceMs: 2000,
      leaving: () => false,
    }),
  );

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

  return (lines) =>
    new Promise((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port,
          path: `/api${callerPath ?? ""}`,
          agent: false,
          // Given as lines, nothing is joined and nothing is put in order:
          // `fetch` would make one header of two before they left.
          headers: ["Host", "app.test", ...lines],
        },
        (response) => {
          text(response).then(
            (body) =>
              resolve({
                status: response.statusCode ?? 0,
                // A Node that refuses a request itself says nothing after the head.
                said: body === "" ? undefined : (JSON.parse(body) as unknown),
              }),
            reject,
          );
        },
      )
        .on("error", reject)
        .end();
    });
};

describe.runIf(authentication !== undefined && callerPath !== undefined)(
  "who the service takes a caller for, asked through what serves the app",
  () => {
    it("is whoever the proxy's one line of each says", async () => {
      const asking = await behindTheApp();

      expect(await asking(JANES)).toEqual({
        status: 200,
        said: expect.objectContaining({ kind: "identified", subject: JANE, issuer: PEOPLE }),
      });
      // Under another case too: a header's name is one name however it is written.
      expect(await asking(["X-Test-Client-SUBJECT", JANE, "X-TEST-Client-Issuer", PEOPLE])).toEqual(
        {
          status: 200,
          said: expect.objectContaining({ kind: "identified", subject: JANE }),
        },
      );
    });

    it("is nobody when the proxy wrote nothing, or wrote of a certificate no listed authority issued", async () => {
      const asking = await behindTheApp();
      const nobody = { status: 200, said: { kind: "anonymous" } };

      expect(await asking([])).toEqual(nobody);
      // A subject by itself is only a name: the service is told whose
      // certificates count, and one that names no issuer is nobody's.
      expect(await asking([SUBJECT_HEADER, JANE])).toEqual(nobody);
      expect(
        await asking([SUBJECT_HEADER, JANE, ISSUER_HEADER, "CN=TEST EMAIL CA-1,O=Example Agency"]),
      ).toEqual(nobody);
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
