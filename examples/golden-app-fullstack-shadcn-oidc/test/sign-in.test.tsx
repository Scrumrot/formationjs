// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { createHash } from "node:crypto";

import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { identityProvider } from "../dev/identity";
import type { Identify } from "../src/app";
import { authentication, createApp, memoryRepositories, roles } from "../src/app";
import { identifyFrom } from "../src/auth";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";

// Signing in, from the button to a page, with nothing stood in for: the app as
// `main.tsx` draws it, the identity provider this project develops against
// (`dev/identity.ts`), and the project's own service checking that provider's
// tokens with `src/auth.ts`. The one thing a test cannot do is leave for the
// provider's page, so where the app would send the browser away, the test
// goes instead: it asks the provider as the browser would, fills in its form,
// and brings the browser back with what the provider answered.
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

const AUDIENCE = "this-api";

/** Somebody to sign in as: a name, and every role the project's rules name. */
const SOMEBODY = "a developer";

type Stage = Readonly<{
  issuer: string;
  /** Stops the service taking anybody's token: every request after is answered as nobody's. */
  revoke: () => void;
}>;

/** A provider and the service, each on a port of its own, for the length of one test. */
const staged = async (): Promise<Stage> => {
  const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles, lifetime: 600 });
  // Started as the server starts it, from the three settings it cannot do
  // without and nothing more. So the roles are read where a service that is
  // told nothing reads them, and the provider has to have put them there.
  const believing = identifyFrom({
    OIDC_ISSUER: provider.issuer,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: provider.jwks,
  });
  const revoked = new AbortController();
  const identify: Identify = (header) =>
    revoked.signal.aborted || believing === undefined
      ? Promise.resolve({ kind: "anonymous" })
      : believing(header);
  // No record is kept of what these change: left out, the app would print each entry.
  const service = await listen(
    createApp(memoryRepositories(), undefined, identify, () => {}),
    LOCAL,
  );

  onTestFinished(async () => {
    await service.close();
    await provider.close();
  });

  // What the app is built with. Read when its modules are loaded, which is why
  // each test loads them afresh.
  vi.stubEnv("VITE_OIDC_ISSUER", provider.issuer);
  vi.stubEnv("VITE_OIDC_CLIENT_ID", "web");
  vi.stubEnv("VITE_API_URL", `http://127.0.0.1:${service.port}`);

  return { issuer: provider.issuer, revoke: () => revoked.abort() };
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

/** The provider's page, answered as a person would: who they are, and every role. */
const signedInAt = async (address: string): Promise<string> => {
  const asked = new URL(address);
  const page = await fetch(asked);

  expect(page.status).toBe(200);
  expect(await page.text()).toContain("Development sign-in");

  const form = new URLSearchParams(asked.searchParams);

  form.set("sub", SOMEBODY);
  roles.forEach((role) => form.append("role", role));

  const answered = await fetch(`${asked.origin}/authorize`, {
    method: "POST",
    body: form,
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

/** Where the app keeps, for all its tabs, when somebody last signed out. */
const SIGNED_OUT_AT = "signed-out-at";

/** What the app says to somebody who signed out in another tab of it. */
const ELSEWHERE = "You signed out in another tab.";

/** The browser, at the provider and back with an answer, and the app not loaded there yet. */
const cameBack = async (): Promise<void> => {
  const first = await loaded();

  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(first.left()).toHaveLength(1));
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

  await waitFor(() => expect(result.current.kind).not.toBe("starting"));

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

// For as long as the service asks who is calling. A project whose config stops
// asking (`"auth": "none"`) has a service with nothing to say about who a
// token's holder is, and so nothing here to sign in to.
describe.runIf(authentication !== undefined)("signing in", () => {
  it("sends the browser to the provider, and draws the app for whoever comes back", async () => {
    await staged();
    window.history.replaceState(null, "", "/somewhere?kept=yes");

    const first = await loaded();

    // Nobody yet, and nothing of the app behind the question.
    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    expect(screen.queryAllByRole("tab")).toEqual([]);

    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();

    // Signed in: the name the provider gave, and a way out.
    expect(await screen.findByText(SOMEBODY)).toBeDefined();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeDefined();
    // And every page is told who that is, by the name the service knows them by.
    const { useSession } = await import("../src/web/session");
    const { result } = renderHook(useSession);

    await waitFor(() =>
      expect(result.current).toMatchObject({ viewer: { kind: "signed-in", subject: SOMEBODY } }),
    );
    // Put back where they were, with the provider's answer gone from the
    // address: a reload must not offer the same code twice.
    expect(`${window.location.pathname}${window.location.search}`).toBe("/somewhere?kept=yes");
  });

  it("asks the provider again without a click when the app is loaded by somebody who was signed in", async () => {
    await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();
    await screen.findByText(SOMEBODY);

    // A reload: the token was only ever in memory, so it is gone.
    const again = await loaded();

    await waitFor(() => expect(again.left()).toHaveLength(1));
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });

  it("says that the sign-in has run out when the service stops taking it, whichever page asked", async () => {
    const stage = await staged();
    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();
    await screen.findByText(SOMEBODY);

    stage.revoke();

    const { pages } = await import("../src/web/pages");
    const asking = pages.find((page) =>
      page.shownTo({ kind: "signed-in", subject: SOMEBODY, roles }),
    );

    // A page that asks the service for something, opened now. A project with
    // no page has nothing that would find out.
    if (asking !== undefined) {
      window.history.pushState(null, "", "/nowhere-at-all");
      window.dispatchEvent(new PopStateEvent("popstate"));
      // Drawn, before going on: two moves made in one breath are drawn as
      // the second alone, and a page that never left does not ask again.
      await screen.findByText("There is no page at /nowhere-at-all.");
      window.history.pushState(null, "", asking.path);
      window.dispatchEvent(new PopStateEvent("popstate"));

      expect(await screen.findByText("Your sign-in has run out.")).toBeDefined();
      expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
    }
  });

  it("signs out of the provider too, so that signing in asks who it is again", async () => {
    const stage = await staged();
    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    backAt(await signedInAt(first.left()[0] ?? ""));

    const signedIn = await loaded();
    // Another tab of the app, as far as this one can tell.
    const other = new BroadcastChannel("sign-outs");
    const heard = new Promise<unknown>((told) => {
      other.addEventListener("message", ({ data }) => told(data));
    });

    onTestFinished(() => other.close());

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    await waitFor(() => expect(signedIn.left()).toHaveLength(1));
    expect(signedIn.left()[0]).toContain(`${stage.issuer}/logout?`);
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined();
    // That somebody signed out, and nothing of who.
    expect(await heard).toBe("signed-out");
  });

  it("does not finish signing in where another tab signed out meanwhile", async () => {
    await staged();
    await cameBack();

    const service = asking(/./);

    await loaded();
    toldOfSignOut();
    expect(await screen.findByText(ELSEWHERE)).toBeDefined();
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

    await waitFor(() => expect(provider.asked(/openid-configuration/)).toHaveLength(1));
    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
    provider.letGo();

    // One of the two comes, and it has to be the second.
    await waitFor(() =>
      expect(again.left().length > 0 || screen.queryByText(ELSEWHERE) !== null).toBe(true),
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
    await waitFor(() => expect(waiting.asked(held)).toHaveLength(1));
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
    await screen.findByText(SOMEBODY);
    // Nothing is kept here of when it was, so it is having been told that counts.
    toldOfSignOut();
    await screen.findByText(ELSEWHERE);

    const { now, given } = await alsoDrawn();

    expect(now()).toMatchObject({ kind: "signed-out", said: ELSEWHERE });
    expect(given().filter((session) => "fetch" in session)).toEqual([]);
  });

  it("gives a component that is drawn after the sign-in ran out nothing to ask the service with", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY);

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

    await waitFor(() => expect(first.now()).toMatchObject(ranOut));

    const { now, given } = await alsoDrawn();

    expect(now()).toMatchObject(ranOut);
    expect(given().filter((one) => "fetch" in one)).toEqual([]);
  });

  it("is signed out when the browser puts it back as it was, after a sign-out it was not told of", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY);

    window.localStorage.setItem(SIGNED_OUT_AT, String(Date.now()));
    window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));

    expect(await screen.findByText(ELSEWHERE)).toBeDefined();
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    expect(window.sessionStorage.getItem("signed-in")).toBeNull();
  });

  it("keeps of a sign-out when it was, and nothing of who", async () => {
    await staged();
    await cameBack();
    await loaded();

    const before = Date.now();

    fireEvent.click(await screen.findByRole("button", { name: "Sign out" }));

    const kept = Object.entries({ ...window.localStorage });

    expect(kept).toEqual([[SIGNED_OUT_AT, expect.stringMatching(/^\d+$/)]]);
    expect(Number(kept[0]?.[1])).toBeGreaterThanOrEqual(before);
    expect(Number(kept[0]?.[1])).toBeLessThanOrEqual(Date.now());
  });

  it("signs out where the browser will keep nothing for it", async () => {
    await staged();
    await cameBack();
    await loaded();
    await screen.findByText(SOMEBODY);

    // Full, or turned off.
    const kept = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("No room", "QuotaExceededError");
    });

    onTestFinished(() => kept.mockRestore());
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined();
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

    expect(await screen.findByText(SOMEBODY)).toBeDefined();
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

    expect(await screen.findByText(SOMEBODY)).toBeDefined();
  });

  it("is signed out by another tab that signs out, and stays so when it is loaded again", async () => {
    await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();
    await screen.findByText(SOMEBODY);

    const other = new BroadcastChannel("sign-outs");

    onTestFinished(() => other.close());
    other.postMessage("signed-out");

    expect(await screen.findByText("You signed out in another tab.")).toBeDefined();
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    expect(screen.queryAllByRole("tab")).toEqual([]);

    // Not off to the provider by itself, as somebody who was signed in is.
    const again = await loaded();

    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined();
    expect(again.left()).toEqual([]);
  });

  it("says that the service could not be asked, and not that the sign-in was refused, where something else answers for it", async () => {
    const stage = await staged();

    // Whatever is at the service's address and is not the service. Here the
    // provider, which has no such route and says so.
    vi.stubEnv("VITE_API_URL", stage.issuer);

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));
    backAt(await signedInAt(first.left()[0] ?? ""));
    await loaded();

    expect(
      await screen.findByText(/the service could not be asked who you are: it answered 404/),
    ).toBeDefined();
    expect(screen.queryAllByRole("tab")).toEqual([]);
  });

  it("signs in where it is told to when it is served, over where it was built to", async () => {
    const stage = await staged();

    // Built for one provider, and deployed where the page says another: a
    // `<meta>` each, as `src/front.ts` writes them from the settings of the
    // process that serves the app.
    vi.stubEnv("VITE_OIDC_ISSUER", "http://127.0.0.1:1/built-for-somewhere-else");
    vi.stubEnv("VITE_OIDC_CLIENT_ID", "built-as-somebody-else");

    const said = [
      ["oidc-issuer", stage.issuer],
      ["oidc-client-id", "web"],
    ].map(([name, content]) => {
      const meta = document.createElement("meta");

      meta.setAttribute("name", name ?? "");
      meta.setAttribute("content", content ?? "");

      return document.head.appendChild(meta);
    });

    onTestFinished(() => said.forEach((meta) => meta.remove()));

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));

    const sentTo = new URL(first.left()[0] ?? "");

    expect(sentTo.origin).toBe(new URL(stage.issuer).origin);
    expect(sentTo.searchParams.get("client_id")).toBe("web");
  });

  it("says what the provider said when it sends the browser back with a refusal", async () => {
    const stage = await staged();

    const first = await loaded();

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(first.left()).toHaveLength(1));

    const state = new URL(first.left()[0] ?? "").searchParams.get("state") ?? "";

    window.history.replaceState(
      null,
      "",
      // As a provider sends one: what went wrong, the `state` it was asked
      // with, and its own name, which this one says it always gives.
      `/?error=access_denied&error_description=${encodeURIComponent("Not today.")}&state=${state}&iss=${encodeURIComponent(stage.issuer)}`,
    );
    await loaded();

    expect(await screen.findByText("Signing in did not work: Not today.")).toBeDefined();
    // And is not sent round again by itself.
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  });
});

describe("the provider this project develops against", () => {
  it("sends a browser back to this machine and nowhere else", async () => {
    const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles, lifetime: 600 });

    onTestFinished(() => provider.close());

    const asked = (redirect: string): Promise<Response> =>
      fetch(
        `${provider.issuer}/authorize?client_id=web&response_type=code&code_challenge=x&code_challenge_method=S256&redirect_uri=${encodeURIComponent(redirect)}`,
      );

    expect((await asked("http://localhost:5173/")).status).toBe(200);
    expect((await asked("https://example.com/")).status).toBe(400);
  });

  it("gives a code only to whoever asked for it", async () => {
    const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles, lifetime: 600 });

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

  // What stands in for a provider has to stand in for one honestly: a
  // service started with nothing said of where the roles are finds them, and
  // the token meant for the app is not one the service can be called with.
  it("signs a token the service takes as it is started, and an ID token it does not", async () => {
    const provider = await identityProvider({ port: 0, audience: AUDIENCE, roles, lifetime: 600 });

    onTestFinished(() => provider.close());

    const verifier = "a-verifier-this-test-made-up-that-is-long-enough-to-be-one";
    const asking = {
      client_id: "web",
      response_type: "code",
      redirect_uri: "http://localhost:5173/",
      scope: "openid",
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    };
    const answered = await fetch(`${provider.issuer}/authorize`, {
      method: "POST",
      body: new URLSearchParams({ ...asking, sub: SOMEBODY, roles: "maintainer auditor" }),
      redirect: "manual",
    });
    const code = new URL(answered.headers.get("location") ?? "").searchParams.get("code") ?? "";
    const redeemed = await fetch(`${provider.issuer}/token`, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: asking.client_id,
        redirect_uri: asking.redirect_uri,
        code_verifier: verifier,
      }),
    });
    const tokens = (await redeemed.json()) as Readonly<{ access_token: string; id_token: string }>;
    const said = vi.fn<(line: string) => void>();
    const callerOf = (audience: string, token: string) =>
      identifyFrom(
        { OIDC_ISSUER: provider.issuer, OIDC_AUDIENCE: audience, OIDC_JWKS_URL: provider.jwks },
        said,
      )?.((name) => (name === "authorization" ? `Bearer ${token}` : undefined));

    expect(redeemed.status).toBe(200);
    expect(await callerOf(AUDIENCE, tokens.access_token)).toEqual({
      kind: "identified",
      subject: SOMEBODY,
      roles: ["maintainer", "auditor"],
    });
    expect(said).not.toHaveBeenCalled();
    // Meant for the app, so not for the service. And a service that was
    // given the app's own name by mistake still does not take it: the
    // provider says what the token is, as Keycloak does, and that is read.
    expect(await callerOf(AUDIENCE, tokens.id_token)).toEqual({ kind: "anonymous" });
    expect(said).not.toHaveBeenCalled();
    expect(await callerOf(asking.client_id, tokens.id_token)).toEqual({ kind: "anonymous" });
    expect(said.mock.calls).toEqual([
      [
        'A token the provider signed was refused: it says it is "ID" (the "typ" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check.',
      ],
    ]);
  });
});
