// @vitest-environment jsdom
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { identityProvider } from "../dev/identity";
import { authentication, callerPath, pages } from "../src/web/pages";
import { served as toldByName } from "../src/web/served";

import { AUDIENCE, CLIENT_ID, SOMEBODY, signedIn, toldOf } from "./caller";
import { ROLES, servedWith } from "./service";
import type { Running } from "./service";

// Signing in, from the button to a page, with nothing stood in for: the app as
// `main.tsx` draws it, the identity provider this project develops against
// (`dev/identity.ts`), and the project's real service (the program cargo
// built, which `./service.ts` starts) checking that provider's tokens with
// `src/auth.rs`, by keys it fetches from the provider itself. The one thing a
// test cannot do is leave for the provider's page, so where the app would
// send the browser away, the test goes instead: it asks the provider as the
// browser would, fills in its form, and brings the browser back with what the
// provider answered.
//
// `web.test.tsx` draws the app as somebody already signed in. This is how
// they got there.

// A browser has one `ArrayBuffer`. The document these tests draw in (jsdom)
// brings its own, while what does the hashing here is Node's and answers with
// Node's. So code that asks whether a digest is an `ArrayBuffer`, as the
// sign-in library does, is told it is not, which no browser would say. Node's
// own two are put back for this file: taken from a `Buffer`, which is the one
// place they can still be reached from.
vi.stubGlobal("ArrayBuffer", Buffer.alloc(0).buffer.constructor);
vi.stubGlobal("Uint8Array", Object.getPrototypeOf(Buffer.prototype).constructor);

type Stage = Readonly<{
  issuer: string;
  /** Where the service is. */
  url: string;
}>;

/**
 * A provider and the service, each on a port of its own, for the length of
 * one test. `lifetime` is how long the provider's tokens are good for, in
 * seconds: ten minutes, unless the test is about one running out.
 */
const staged = async (lifetime = 600): Promise<Stage> => {
  const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles: ROLES, lifetime });

  onTestFinished(() => provider.close());

  // Started as it is where it is deployed, from the three settings it cannot
  // do without and nothing more: see `toldOf`, in `./caller.ts`.
  const { url } = await servedWith(toldOf(provider));

  // What the app is built with. Read when its modules are loaded, which is why
  // each test loads them afresh.
  vi.stubEnv("VITE_OIDC_ISSUER", provider.issuer);
  vi.stubEnv("VITE_OIDC_CLIENT_ID", CLIENT_ID);
  vi.stubEnv("VITE_API_URL", url);

  return { issuer: provider.issuer, url };
};

/**
 * The app, loaded as a browser loads it at the address it is at: its modules
 * read afresh, so that it finds out where it stands again. Answers with where
 * it tried to send the browser, as they come.
 */
const loaded = async (): Promise<Readonly<{ left: () => readonly string[] }>> => {
  const leaveFor = vi.fn<(address: string) => void>();

  cleanup();
  vi.resetModules();
  vi.doMock("../src/web/router", async (original) => ({
    ...(await original<typeof import("../src/web/router")>()),
    leaveFor,
  }));

  const { App } = await import("../src/web/App");

  render(<App />);

  return { left: () => leaveFor.mock.calls.map(([address]) => address) };
};

/**
 * The provider's page, answered as a person would: who they are, and the
 * roles they hold, which is every role unless the test says fewer.
 */
const signedInAt = async (address: string, roles: readonly string[] = ROLES): Promise<string> => {
  const asked = new URL(address);
  const page = await fetch(asked);

  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Development sign-in");

  const answered = await fetch(`${asked.origin}/authorize`, {
    method: "POST",
    body: new URLSearchParams([
      ...asked.searchParams,
      ["sub", SOMEBODY],
      ...roles.map((role) => ["role", role]),
    ]),
    redirect: "manual",
  });

  expect(answered.status).toBe(303);

  return answered.headers.get("location") ?? "";
};

/** The browser, brought back to the app at the address the provider sent it to. */
const backAt = (address: string): void => {
  const back = new URL(address);

  expect(back.origin).toBe(window.location.origin);
  window.history.replaceState(null, "", `${back.pathname}${back.search}`);
};

/** The browser, moved to a path of the app, and the app told. */
const movedTo = (path: string): void => {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

/** Where the app keeps, for all its tabs, when somebody last signed out. */
const SIGNED_OUT_AT = "signed-out-at";

/** What the app says to somebody who signed out in another tab of it. */
const ELSEWHERE = "You signed out in another tab.";

/** The browser, at the provider and back with an answer, and the app not loaded there yet. */
const cameBack = async (): Promise<void> => {
  const first = await loaded();

  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
  await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
  backAt(await signedInAt(first.left()[0] ?? ""));
};

/**
 * What the app asks of anybody from here on, by address. Where one matches
 * `held` it is kept from being sent until `letGo`, so that a test can have
 * something happen while the app waits and does not have to race it.
 */
const asking = (
  held?: RegExp,
): Readonly<{ asked: (what: RegExp) => readonly string[]; letGo: () => void }> => {
  const real = globalThis.fetch;
  const sent = vi.fn<(address: string) => void>();
  const free = new AbortController();

  vi.stubGlobal("fetch", async (...request: Parameters<typeof fetch>) => {
    const [to] = request;
    const address = to instanceof Request ? to.url : String(to);

    sent(address);

    if (held?.test(address) === true && !free.signal.aborted) {
      await new Promise((go) => free.signal.addEventListener("abort", go, { once: true }));
    }

    return real(...request);
  });
  onTestFinished(() => {
    free.abort();
    vi.stubGlobal("fetch", real);
  });

  return {
    asked: (what) => sent.mock.calls.map(([address]) => address).filter((to) => what.test(to)),
    letGo: () => free.abort(),
  };
};

/** A sign-out in another tab, for a tab that is loaded and can be told. */
const toldOfSignOut = (): void => {
  const other = new BroadcastChannel("sign-outs");

  onTestFinished(() => other.close());
  other.postMessage("signed-out");
};

/**
 * The session as one more component would have it, once the app has found out
 * where it stands, with every state it was given on the way. A component is
 * given nothing before that, so what is here is what came of a sign-in, and
 * nothing in a test has to guess how long one takes to come to nothing.
 */
const alsoDrawn = async () => {
  const { useSession } = await import("../src/web/session");
  const given = vi.fn<(session: ReturnType<typeof useSession>) => void>();
  const { result } = renderHook(() => {
    const session = useSession();

    given(session);

    return session;
  });

  await waitFor(() => expect(result.current.kind).not.toBe("starting"), SIGNS_IN_WITHIN);

  return { now: () => result.current, given: () => given.mock.calls.map(([session]) => session) };
};

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/web/router");
  vi.unstubAllEnvs();
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** What the app says to somebody whose sign-in the service has stopped taking. */
const RAN_OUT = "Your sign-in has run out.";

/** Somebody who is signed in and holds no role, as the app is told of one. */
const ROLELESS = { kind: "signed-in", subject: SOMEBODY, roles: [] } as const;

/**
 * The pages such a viewer is not shown: each is of a resource whose rules
 * ask a role of whoever lists it. None, unless a rule does.
 */
const WITHHELD = pages.filter((page) => !page.shownTo(ROLELESS));

/**
 * How long a wait is given that a sign-in has to have happened for. What is
 * waited on is there only after the app has asked the provider (where to
 * send the browser, or for tokens in exchange for the code it came back
 * with) and after the service, a program of its own, has answered who that
 * is, which the first time takes it a fetch of the provider's keys. On a
 * machine with nothing else to do, all of that is a few hundredths of a
 * second. A wait that says nothing is given one second, which nobody can
 * promise of a busy machine, so each of these says ten: well inside a test's
 * own thirty (`vitest.config.ts`), so that a sign-in that never comes still
 * fails on the line that waited for it.
 */
const SIGNS_IN_WITHIN = { timeout: 10_000 } as const;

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
// asking (`"auth": "none"`) has a service with nothing to say about who a
// token's holder is, and so nothing here to sign in to.
describe.runIf(authentication !== undefined)("signing in", () => {
  it("sends the browser to the provider, and draws the app for whoever comes back", async () => {
    await staged();
    window.history.replaceState(null, "", "/somewhere?kept=yes");

    const first = await loaded();

    // Nobody yet, and nothing of the app behind the question.
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    expect(screen.queryAllByRole("tab")).toEqual([]);

    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();

    // Signed in: the name the provider gave, and a way out.
    expect(await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN)).toBeDefined();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDefined();
    // And every page is told who that is, by the name the service knows them by.
    const { useSession } = await import("../src/web/session");
    const { result } = renderHook(useSession);

    await waitFor(
      () =>
        expect(result.current).toMatchObject({ viewer: { kind: "signed-in", subject: SOMEBODY } }),
      SIGNS_IN_WITHIN,
    );
    // Put back where they were, with the provider's answer gone from the
    // address: a reload must not offer the same code twice.
    expect(`${window.location.pathname}${window.location.search}`).toBe("/somewhere?kept=yes");
  });

  it("asks the provider again without a click when the app is loaded by somebody who was signed in", async () => {
    await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

    // A reload: the token was only ever in memory, so it is gone.
    const again = await loaded();

    await waitFor(() => expect(again.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  // The service here is a program of its own, and nothing in a test can
  // reach into it to have it stop taking a token. What stops it is what
  // stops it anywhere: the token runs out. So this one is signed for a few
  // seconds, and the test goes on opening a page until the service, which
  // gives a token a few seconds past its time for clocks that disagree
  // (`CLOCK_TOLERANCE_SECONDS`, in `src/auth.rs`), answers that it is
  // nobody's. That is some seconds of waiting, which is why this case is
  // given longer than the rest.
  //
  // What finds out is a page that asks the service for something. A project
  // with no page at all has none, and this does not run there: it is said to
  // have been skipped, and is not a test that passed.
  it.skipIf(pages.length === 0)(
    "says that the sign-in has run out when the service stops taking it, whichever page asked",
    async () => {
      await staged(3);

      const first = await loaded();

      fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
      await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
      backAt(await signedInAt(first.left()[0] ?? ""));
      await loaded();
      await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

      const { pages: drawn } = await import("../src/web/pages");
      const asking = drawn.find((page) =>
        page.shownTo({ kind: "signed-in", subject: SOMEBODY, roles: ROLES }),
      );

      // The project has pages, and whoever signed in holds every role its
      // rules name, so one of them is theirs to open. If none is, nothing
      // below would ask the service, and nothing would be found out: that
      // is a failure, and it says which.
      expect(
        asking,
        `No page of the app is shown to somebody who is signed in and holds every role the project's rules name (${JSON.stringify(ROLES)}), so there is no page to open that would find out the sign-in had run out. The pages are at ${drawn.map((page) => page.path).join(", ")}. See \`shownTo\` in src/web/pages.tsx.`,
      ).toBeDefined();

      // That page, opened again and again.
      await vi.waitFor(
        async () => {
          if (screen.queryByText(RAN_OUT) === null) {
            movedTo("/nowhere-at-all");
            // Drawn, before going on: two moves made in one breath are drawn
            // as the second alone, and a page that never left does not ask
            // again.
            await screen.findByText("There is no page at /nowhere-at-all.");
            movedTo(asking?.path ?? "/");
          }

          expect(await screen.findByText(RAN_OUT)).toBeDefined();
        },
        { timeout: 40_000, interval: 250 },
      );
      expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    },
    60_000,
  );

  it("signs out of the provider too, so that signing in asks who it is again", async () => {
    const stage = await staged();
    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    backAt(await signedInAt(first.left()[0] ?? ""));

    const signedInNow = await loaded();
    // Another tab of the app, as far as this one can tell.
    const other = new BroadcastChannel("sign-outs");
    const heard = new Promise<unknown>((told) => {
      other.addEventListener("message", ({ data }) => told(data));
    });

    onTestFinished(() => other.close());

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }, SIGNS_IN_WITHIN));

    await waitFor(() => expect(signedInNow.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    expect(signedInNow.left()[0]).toContain(`${stage.issuer}/logout?`);
    expect(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN)).toBeDefined();
    // That somebody signed out, and nothing of who.
    expect(await heard).toBe("signed-out");
  });

  it("does not finish signing in where another tab signed out meanwhile", async () => {
    await staged();
    await cameBack();

    const service = asking(/./);

    await loaded();
    toldOfSignOut();
    expect(await screen.findByText(ELSEWHERE, undefined, SIGNS_IN_WITHIN)).toBeDefined();
    service.letGo();

    const { now } = await alsoDrawn();

    expect(now()).toMatchObject({ kind: "signed-out", said: ELSEWHERE });
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    expect(screen.getByText(ELSEWHERE)).toBeDefined();
    expect(window.sessionStorage.getItem("signed-in")).toBeNull();
  });

  it("does not leave to sign in again by itself where another tab signed out while it asked where to go", async () => {
    await staged();
    // Loaded again by somebody who was signed in.
    window.sessionStorage.setItem("signed-in", "yes");

    const provider = asking(/openid-configuration/);
    const again = await loaded();

    await waitFor(
      () => expect(provider.asked(/openid-configuration/)).toHaveLength(1),
      SIGNS_IN_WITHIN,
    );
    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
    provider.letGo();

    // One of the two comes, and it has to be the second.
    await waitFor(
      () => expect(again.left().length > 0 || screen.queryByText(ELSEWHERE) !== null).toBe(true),
      SIGNS_IN_WITHIN,
    );
    expect(again.left(), "where the browser was sent").toEqual([]);
    expect(screen.getByText(ELSEWHERE)).toBeDefined();
  });

  it("does not spend the code it came back with where somebody signed out since it left", async () => {
    await staged();
    await cameBack();

    const { began } = JSON.parse(window.sessionStorage.getItem("sign-in") ?? "{}") as Readonly<{
      began?: number;
    }>;

    expect(began).toBeTypeOf("number");
    // At the very moment it left, which is the least there can be.
    window.localStorage.setItem(SIGNED_OUT_AT, String(began));

    const provider = asking();

    await loaded();

    const { now, given } = await alsoDrawn();

    expect(provider.asked(/\/token$/), "asked for a token").toEqual([]);
    expect(now()).toMatchObject({ kind: "signed-out", said: ELSEWHERE });
    expect(given().filter((session) => "fetch" in session)).toEqual([]);
    expect(screen.getByText(ELSEWHERE)).toBeDefined();
  });

  it.each([
    ["the provider is asked for a token", /\/token$/],
    ["the service is asked who that is", /\/whoami$/],
  ])("does not finish signing in where somebody signs out while %s", async (_while, held) => {
    await staged();
    await cameBack();

    // Not told: this tab only finds the moment that was kept.
    const kept = vi.spyOn(Storage.prototype, "setItem");

    onTestFinished(() => kept.mockRestore());

    const waiting = asking(held);

    await loaded();
    await waitFor(() => expect(waiting.asked(held)).toHaveLength(1), SIGNS_IN_WITHIN);
    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
    waiting.letGo();

    const { now, given } = await alsoDrawn();

    expect(now()).toMatchObject({ kind: "signed-out", said: ELSEWHERE });
    expect(given().filter((session) => "fetch" in session)).toEqual([]);
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    // Nor was it written down, for a moment, that somebody is signed in here.
    expect(kept.mock.calls.filter(([name]) => name === "signed-in")).toEqual([]);
  });

  it("gives a component that is drawn after a sign-out nothing to ask the service with", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);
    // Nothing is kept here of when it was, so it is having been told that counts.
    toldOfSignOut();
    await screen.findByText(ELSEWHERE, undefined, SIGNS_IN_WITHIN);

    const { now, given } = await alsoDrawn();

    expect(now()).toMatchObject({ kind: "signed-out", said: ELSEWHERE });
    expect(given().filter((session) => "fetch" in session)).toEqual([]);
  });

  it("gives a component that is drawn after the sign-in ran out nothing to ask the service with", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

    const first = await alsoDrawn();
    const session = first.now();

    expect(session.kind).toBe("ready");

    // The service, no longer taking the token.
    const real = globalThis.fetch;

    vi.stubGlobal("fetch", () => Promise.resolve(new Response("{}", { status: 401 })));
    onTestFinished(() => {
      vi.stubGlobal("fetch", real);
    });
    if (session.kind === "ready") await session.fetch("http://127.0.0.1/anything");

    const ranOut = { kind: "signed-out", said: "Your sign-in has run out." };

    await waitFor(() => expect(first.now()).toMatchObject(ranOut), SIGNS_IN_WITHIN);

    const { now, given } = await alsoDrawn();

    expect(now()).toMatchObject(ranOut);
    expect(given().filter((one) => "fetch" in one)).toEqual([]);
  });

  it("is signed out when the browser puts it back as it was, after a sign-out it was not told of", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));

    expect(await screen.findByText(ELSEWHERE, undefined, SIGNS_IN_WITHIN)).toBeDefined();
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    expect(window.sessionStorage.getItem("signed-in")).toBeNull();
  });

  it("keeps of a sign-out when it was, and nothing of who", async () => {
    await staged();
    await cameBack();
    await loaded();

    const before = Date.now();

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }, SIGNS_IN_WITHIN));

    const kept = Object.entries({ ...window.localStorage });

    expect(kept).toEqual([[SIGNED_OUT_AT, expect.stringMatching(/^\d+$/)]]);
    expect(Number(kept[0]?.[1])).toBeGreaterThanOrEqual(before);
    expect(Number(kept[0]?.[1])).toBeLessThanOrEqual(Date.now());
  });

  it("signs out where the browser will keep nothing for it", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

    // Full, or turned off.
    const kept = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("No room", "QuotaExceededError");
    });

    onTestFinished(() => kept.mockRestore());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN)).toBeDefined();
    expect(screen.queryByText(SOMEBODY)).toBeNull();
  });

  it.each([
    ["is no moment at all", () => "somebody"],
    ["was before this sign-in began", (began: number) => String(began - 1)],
  ])("signs somebody in over a kept sign-out that %s", async (_what, keptOf) => {
    await staged();
    await cameBack();

    const { began } = JSON.parse(window.sessionStorage.getItem("sign-in") ?? "{}") as Readonly<{
      began?: number;
    }>;

    window.localStorage.setItem(SIGNED_OUT_AT, keptOf(began ?? Number.NaN));
    await loaded();

    expect(await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN)).toBeDefined();
  });

  it("signs somebody in who presses Sign in, over a kept sign-out dated later than now", async () => {
    await staged();
    // Kept while the clock was an hour ahead, which has been put right since.
    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now() + 3_600_000));

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    expect(screen.queryByText(ELSEWHERE)).toBeNull();
    expect(window.localStorage.getItem(SIGNED_OUT_AT)).toBeNull();

    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();

    expect(await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN)).toBeDefined();
  });

  it("is signed out by another tab that signs out, and stays so when it is loaded again", async () => {
    await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();
    await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

    const other = new BroadcastChannel("sign-outs");

    onTestFinished(() => other.close());
    other.postMessage("signed-out");

    expect(
      await screen.findByText("You signed out in another tab.", undefined, SIGNS_IN_WITHIN),
    ).toBeDefined();
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    expect(screen.queryAllByRole("tab")).toEqual([]);

    // Not off to the provider by itself, as somebody who was signed in is.
    const again = await loaded();

    expect(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN)).toBeDefined();
    expect(again.left()).toEqual([]);
  });

  it("says that the service could not be asked, and not that the sign-in was refused, where something else answers for it", async () => {
    const stage = await staged();

    // Whatever is at the service's address and is not the service. Here the
    // provider, which has no such route and says so.
    vi.stubEnv("VITE_API_URL", stage.issuer);

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();

    expect(
      await screen.findByText(
        /the service could not be asked who you are: it answered 404/,
        undefined,
        SIGNS_IN_WITHIN,
      ),
    ).toBeDefined();
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("signs in where it is told to when it is served, over where it was built to", async () => {
    const stage = await staged();

    // Built for one provider, and deployed where the page says another: a
    // `<meta>` each, as the program writes them into the page it serves,
    // from the settings it was started with (`src/told.rs`, in the crate).
    // The last test here has the program write them itself.
    vi.stubEnv("VITE_OIDC_ISSUER", "http://127.0.0.1:1/built-for-somewhere-else");
    vi.stubEnv("VITE_OIDC_CLIENT_ID", "built-as-somebody-else");

    const said = [
      ["oidc-issuer", stage.issuer],
      ["oidc-client-id", CLIENT_ID],
    ].map(([name, content]) => {
      const meta = document.createElement("meta");

      meta.setAttribute("name", name ?? "");
      meta.setAttribute("content", content ?? "");

      return document.head.appendChild(meta);
    });

    onTestFinished(() => said.forEach((meta) => meta.remove()));

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);

    const sentTo = new URL(first.left()[0] ?? "");

    expect(sentTo.origin).toBe(new URL(stage.issuer).origin);
    expect(sentTo.searchParams.get("client_id")).toBe(CLIENT_ID);
  });

  it("says what the provider said when it sends the browser back with a refusal", async () => {
    const stage = await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
    await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);

    const state = new URL(first.left()[0] ?? "").searchParams.get("state") ?? "";

    window.history.replaceState(
      null,
      "",
      // As a provider sends one: what went wrong, the `state` it was asked
      // with, and its own name, which this one says it always gives.
      `/?error=access_denied&error_description=${encodeURIComponent("Not today.")}&state=${state}&iss=${encodeURIComponent(stage.issuer)}`,
    );
    await loaded();

    expect(
      await screen.findByText("Signing in did not work: Not today.", undefined, SIGNS_IN_WITHIN),
    ).toBeDefined();
    // And is not sent round again by itself.
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  });

  // A project is created with rules that name no role, and then the two
  // below have nothing to hold: whoever is signed in is shown everything.
  // The first begins to run when a rule names a role, for anything. The
  // second when a rule asks a role of whoever lists a resource, which is
  // what keeps its page from somebody: a role asked of a write alone keeps
  // nobody from a page, and there is then no page to be told of.
  it.skipIf(ROLES.length === 0)(
    "takes somebody who signed in with no role for somebody who holds none: the service says so of the token the app sent, and the app shows the pages open to whoever is signed in",
    async () => {
      const stage = await staged();
      // Every request the app makes, as it makes it: the token it is handed
      // is in nothing but its memory, and the one place it shows is what the
      // app sends.
      const asked = vi.spyOn(globalThis, "fetch");

      onTestFinished(() => asked.mockRestore());

      const first = await loaded();

      fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
      await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
      // Who they said they were, and not one role with it.
      backAt(await signedInAt(first.left()[0] ?? "", []));
      await loaded();
      await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

      // The roles are the ones the service read out of the token and
      // answered with: the app does not read them itself. So the service is
      // asked once more, here, with what the app sent it, and has to say
      // the same somebody with no role at all. Whatever the project's rules
      // ask a role for, this is what stands between that and somebody who
      // has none.
      const sent = asked.mock.calls
        .filter(
          ([input]) =>
            (input instanceof Request ? input.url : String(input)) ===
            `${stage.url}${callerPath ?? ""}`,
        )
        // However `fetch` was handed them: beside the address, or in a request.
        .map(([input, init]) =>
          new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).get(
            "authorization",
          ),
        )
        .at(-1);

      expect(sent).toMatch(/^Bearer \S+$/);
      expect(
        await (
          await fetch(`${stage.url}${callerPath ?? ""}`, {
            headers: { authorization: sent ?? "" },
          })
        ).json(),
      ).toEqual({ kind: "identified", subject: SOMEBODY, roles: [] });
      // And the app goes by that answer: the pages open to somebody who is
      // signed in and holds no role, each of them and no other.
      expect(generatedAmong(screen.queryAllByRole("tab"), pages)).toEqual(
        pages.filter((page) => page.shownTo(ROLELESS)).map((page) => page.title),
      );
    },
  );

  it.skipIf(WITHHELD.length === 0)(
    "tells somebody who signed in with no role that a page which asks for one is not theirs to see",
    async () => {
      await staged();

      const first = await loaded();

      fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
      await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);
      backAt(await signedInAt(first.left()[0] ?? "", []));
      await loaded();
      await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN);

      // Not in the navigation, and said at its address: they may have been
      // sent it.
      expect(screen.queryAllByRole("tab").map((tab) => tab.textContent)).not.toContain(
        WITHHELD[0]?.title,
      );
      movedTo(WITHHELD[0]?.path ?? "/");
      expect(await screen.findByText("You are not permitted to see this page.")).toBeDefined();
    },
  );
});

describe("the provider this project develops against", () => {
  it("sends a browser back to this machine and nowhere else", async () => {
    const provider = await identityProvider({
      port: 0,
      audience: AUDIENCE,
      roles: ROLES,
      lifetime: 600,
    });

    onTestFinished(() => provider.close());

    const asked = (redirect: string): Promise<Response> =>
      fetch(
        `${provider.issuer}/authorize?client_id=web&response_type=code&code_challenge=x&code_challenge_method=S256&redirect_uri=${encodeURIComponent(redirect)}`,
      );

    expect((await asked("http://localhost:5173/")).status).toBe(200);
    expect((await asked("https://example.com/")).status).toBe(400);
  });

  it("gives a code only to whoever asked for it", async () => {
    const provider = await identityProvider({
      port: 0,
      audience: AUDIENCE,
      roles: ROLES,
      lifetime: 600,
    });

    onTestFinished(() => provider.close());

    const form = new URLSearchParams({
      client_id: "web",
      response_type: "code",
      redirect_uri: "http://localhost:5173/",
      // The challenge of some verifier this test does not hold.
      code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
      code_challenge_method: "S256",
      sub: SOMEBODY,
    });
    const answered = await fetch(`${provider.issuer}/authorize`, {
      method: "POST",
      body: form,
      redirect: "manual",
    });
    const code = new URL(answered.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const redeemed = await fetch(`${provider.issuer}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: "web",
        redirect_uri: "http://localhost:5173/",
        code_verifier: "a-guess-at-what-the-verifier-was-that-is-long-enough",
      }),
    });

    expect(redeemed.status).toBe(400);
    expect(await redeemed.json()).toMatchObject({ error: "invalid_grant" });
  });
});

// ---- Which token, and what it is carried in --------------------------------------
//
// The provider hands the app two tokens, signed with the same keys. One is
// for calling the service with. The other is the provider's word to the app
// of who signed in (the ID token), and a service that took it would be
// called by whoever an app showed it to. `src/web/session.ts` sends the
// first. These hold the service to refusing the second, whoever sends it.
//
// And once more of the program as it is deployed: told where a built app is
// (`WEB_ROOT`), it is the whole site, with its API under /api, and that is
// where a browser's requests go. The service takes a token that arrived in
// two `Authorization` lines for one that did not arrive, since nothing says
// which of two is the caller's own, and that is only worth anything if two
// lines sent to the site are still two when the API's routes read them.
// Nothing stands between, here: a request under /api is handed to the routes
// as it arrived (`src/web.rs`, in the crate). This holds it to that.

/** Who the service says is calling, and with what status. */
type Answered = Readonly<{ status: number; said: unknown }>;

/** Asks a service who it takes the holder of a token to be. */
const callerOf = async (service: Running, token: string): Promise<unknown> =>
  (
    await fetch(`${service.url}${callerPath ?? ""}`, {
      headers: { authorization: `Bearer ${token}` },
    })
  ).json();

/**
 * What a service has said of tokens it refused: it says why, once for each
 * reason, of a token the provider did sign (`Refused`, in `src/auth.rs`),
 * and nothing of one it could not check at all.
 */
const refusals = (service: Running): readonly string[] =>
  service.said().filter((line) => line.includes("A token the provider signed was refused"));

// What a built app must have and nothing more: a page, and one script named
// as a build names one. The app is not built for a test, and what serves
// these does not look inside either.
const PAGE = `<!doctype html>
<html lang="en">
  <head>
    <title>The app</title>
    <script type="module" src="/assets/app-1a2b.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>
`;

/** A built app in a folder of this test's own, gone when the test is. */
const built = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "built-app-"));

  // Left where it is if the system will not let go of it yet: it is in the
  // system's own folder for such things, and a test does not fail on that.
  onTestFinished(() => {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Nothing to do about it here.
    }
  });

  mkdirSync(join(folder, "assets"));
  writeFileSync(join(folder, "index.html"), PAGE);
  writeFileSync(join(folder, "assets", "app-1a2b.js"), 'console.log("the app");\n');

  return folder;
};

describe.runIf(authentication !== undefined && callerPath !== undefined)(
  "who the service takes a token's holder for",
  () => {
    // What stands in for a provider has to stand in for one honestly: a
    // service started with nothing said of where the roles are finds them,
    // and the token meant for the app is not one the service can be called
    // with.
    it("is whoever signed in, by the token for calling a service, and nobody by the ID token", async () => {
      const provider = await identityProvider({
        port: 0,
        audience: AUDIENCE,
        roles: ROLES,
        lifetime: 600,
      });

      onTestFinished(() => provider.close());

      const tokens = await signedIn(provider, { sub: SOMEBODY, roles: ["maintainer", "auditor"] });
      const service = await servedWith(toldOf(provider));
      // A service given the app's own name at the provider, by mistake: the
      // ID token is meant for exactly that name.
      const mistaken = await servedWith(toldOf(provider, CLIENT_ID));

      expect(await callerOf(service, tokens.access_token)).toEqual({
        kind: "identified",
        subject: SOMEBODY,
        roles: ["maintainer", "auditor"],
      });
      // Meant for the app, so not for the service.
      expect(await callerOf(service, tokens.id_token)).toEqual({ kind: "anonymous" });
      // And a service that goes by the app's name still does not take it:
      // the provider says what the token is, as Keycloak does, and that is
      // read. Nothing else is wrong with it there, and the service says so
      // to whoever runs it, in the one line it writes of that reason. With a
      // moment's patience, as much as a sign-in is given: the line is written
      // as the service goes, by another program, and the answer may be here
      // before it. It is written as text, whatever the shell the tests run
      // in says of that: `./service.ts` starts the service without the
      // shell's `LOG_FORMAT`.
      expect(await callerOf(mistaken, tokens.id_token)).toEqual({ kind: "anonymous" });
      await vi.waitFor(
        () =>
          expect(refusals(mistaken)).toEqual([
            expect.stringContaining(
              'A token the provider signed was refused: it says it is "ID" (the "typ" among its claims), and this service is called with a token that says Bearer there, or says nothing.',
            ),
          ]),
        SIGNS_IN_WITHIN,
      );
      // Nor is the token for the service one for a service of another name.
      expect(await callerOf(mistaken, tokens.access_token)).toEqual({ kind: "anonymous" });
    });

    it("is the same asked of the program as the whole site, under /api, and nobody when two tokens arrived", async () => {
      const provider = await identityProvider({
        port: 0,
        audience: AUDIENCE,
        roles: ROLES,
        lifetime: 600,
      });

      onTestFinished(() => provider.close());

      const tokens = await signedIn(provider, { sub: SOMEBODY, roles: ROLES });
      const site = new URL((await servedWith({ ...toldOf(provider), WEB_ROOT: built() })).url);
      /** Asks who is calling, with header lines exactly as given. */
      const asking = (lines: readonly string[]): Promise<Answered> =>
        new Promise((resolve, reject) => {
          request(
            {
              host: site.hostname,
              port: site.port,
              path: `/api${callerPath ?? ""}`,
              agent: false,
              // Given as lines, nothing is joined and nothing is put in
              // order: `fetch` would make one header of two before they left.
              headers: ["Host", "app.test", ...lines],
            },
            (response) => {
              text(response).then(
                (body) =>
                  resolve({
                    status: response.statusCode ?? 0,
                    said: body === "" ? undefined : (JSON.parse(body) as unknown),
                  }),
                reject,
              );
            },
          )
            .on("error", reject)
            .end();
        });
      const somebody = {
        status: 200,
        said: { kind: "identified", subject: SOMEBODY, roles: ROLES },
      };
      const nobody = { status: 200, said: { kind: "anonymous" } };

      expect(await asking(["Authorization", `Bearer ${tokens.access_token}`])).toEqual(somebody);
      // Under another case too: a header's name is one name however it is written.
      expect(await asking(["AUTHORIZATION", `Bearer ${tokens.access_token}`])).toEqual(somebody);
      expect(await asking([])).toEqual(nobody);
      expect(await asking(["Authorization", `Bearer ${tokens.id_token}`])).toEqual(nobody);
      // Two lines, of which one is good, in either order: nothing says which
      // is the caller's own, so neither is believed.
      expect(
        await asking([
          "Authorization",
          `Bearer ${tokens.access_token}`,
          "authorization",
          `Bearer ${tokens.id_token}`,
        ]),
      ).toEqual(nobody);
      expect(
        await asking([
          "Authorization",
          `Bearer ${tokens.id_token}`,
          "Authorization",
          `Bearer ${tokens.access_token}`,
        ]),
      ).toEqual(nobody);
    });
  },
);

// ---- The project as it is deployed -------------------------------------------
//
// One program and a provider, and nothing the app was built with. The
// program is started with the settings a deployment gives it, which are the
// service's three and the name the app goes by, and told where a built app
// is. What it then writes into the page is all the app has to go on
// (`src/told.rs`, in the crate): where to sign in, and as whom. And the
// policy the page arrives under is what a browser holds the app to, so the
// provider has to be in it, or the first thing signing in does is refused.

describe.runIf(authentication !== undefined && callerPath !== undefined)(
  "the app, told where to sign in by the page the program serves",
  () => {
    it("signs somebody in at the provider the program was started with, and the program takes them for who they are", async () => {
      const provider = await identityProvider({
        port: 0,
        audience: AUDIENCE,
        roles: ROLES,
        lifetime: 600,
      });

      onTestFinished(() => provider.close());

      const { url } = await servedWith({
        ...toldOf(provider),
        OIDC_CLIENT_ID: CLIENT_ID,
        WEB_ROOT: built(),
      });
      const answer = await fetch(`${url}/`, { headers: { accept: "text/html" } });
      const page = await answer.text();

      expect(answer.status).toBe(200);
      // The provider's origin, in the one rule that says where the app may
      // send requests: nothing of its path, and nowhere else.
      expect((answer.headers.get("content-security-policy") ?? "").split("; ")).toContain(
        `connect-src 'self' ${new URL(provider.issuer).origin}`,
      );

      // Built for nowhere: what the page says is all there is.
      vi.stubEnv("VITE_OIDC_ISSUER", "");
      vi.stubEnv("VITE_OIDC_CLIENT_ID", "");
      // The app asks under /api on the origin it was served from, which is
      // the program's. Written whole, since a test's document has no origin
      // that anything listens at.
      vi.stubEnv("VITE_API_URL", `${url}/api`);
      // The page's head, put where a browser would put it.
      document.head.innerHTML = /<head>([^]*)<\/head>/.exec(page)?.[1] ?? "";
      onTestFinished(() => {
        document.head.innerHTML = "";
      });

      expect(toldByName("oidc-issuer")).toBe(provider.issuer);
      expect(toldByName("oidc-client-id")).toBe(CLIENT_ID);
      // Not set, so not said, and the app asks for what it asks for by
      // itself.
      expect(toldByName("oidc-scope")).toBeUndefined();

      const first = await loaded();

      fireEvent.click(await screen.findByRole("button", { name: "Sign in" }, SIGNS_IN_WITHIN));
      await waitFor(() => expect(first.left()).toHaveLength(1), SIGNS_IN_WITHIN);

      const sentTo = new URL(first.left()[0] ?? "");

      expect(sentTo.origin).toBe(new URL(provider.issuer).origin);
      expect(sentTo.searchParams.get("client_id")).toBe(CLIENT_ID);

      // And back, with what the provider answered: the app redeems it, and
      // asks the program under /api who it takes the holder for.
      backAt(await signedInAt(sentTo.href));
      await loaded();

      expect(await screen.findByText(SOMEBODY, undefined, SIGNS_IN_WITHIN)).toBeDefined();
    });
  },
);
