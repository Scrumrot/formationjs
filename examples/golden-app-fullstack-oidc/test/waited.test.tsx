// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { identityProvider } from "../dev/identity";
import { authentication, callerPath } from "../src/web/pages";
import { PATIENCE, waitedFor } from "../src/web/waited";

// As in `sign-in.test.tsx`, and for its reason: the sign-in library asks
// whether a digest is an `ArrayBuffer`, and jsdom brings one of its own.
vi.stubGlobal("ArrayBuffer", Buffer.alloc(0).buffer.constructor);
vi.stubGlobal("Uint8Array", Object.getPrototypeOf(Buffer.prototype).constructor);

// The wait itself, with a clock that takes no time: nothing here sleeps.

/** A clock that is only read, and moves on by as much as each pause asks for. */
const quick = (over: Promise<void> = new Promise(() => {})) => {
  const pause = vi.fn((_milliseconds: number) => Promise.resolve());

  return {
    now: () => pause.mock.calls.reduce((sum, [milliseconds]) => sum + milliseconds, 0),
    pause,
    over: () => over,
  };
};

/** A promise and what settles it. */
const gated = (): Readonly<{ open: Promise<void>; goOn: () => void }> => {
  const told = new EventTarget();

  return {
    open: new Promise((done) => {
      told.addEventListener("open", () => done(), { once: true });
    }),
    goOn: () => void told.dispatchEvent(new Event("open")),
  };
};

const answering = (...answers: readonly (number | Error)[]) =>
  answers.reduce(
    (ask, answer) =>
      answer instanceof Error
        ? ask.mockRejectedValueOnce(answer)
        : ask.mockResolvedValueOnce(new Response(null, { status: answer })),
    vi.fn<() => Promise<Response>>(),
  );

describe("waiting for a service that is away", () => {
  it("asks again after 500 and up and after no answer at all, and says once that it waits", async () => {
    const time = quick();
    const waiting = vi.fn();
    const ask = answering(500, new TypeError("fetch failed"), 503, 200);

    expect((await waitedFor(ask, time, waiting)).status).toBe(200);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(waiting).toHaveBeenCalledTimes(1);
  });

  it.each([200, 204, 400, 401, 403, 404, 429])(
    "takes %i for the answer, with no wait and nothing said",
    async (status) => {
      const time = quick();
      const waiting = vi.fn();
      const ask = answering(status);

      expect((await waitedFor(ask, time, waiting)).status).toBe(status);
      expect(ask).toHaveBeenCalledTimes(1);
      expect(time.pause).not.toHaveBeenCalled();
      expect(waiting).not.toHaveBeenCalled();
    },
  );

  it("stops the moment a wait ends in a refusal: that is the service's own answer", async () => {
    const ask = answering(502, 401, 200);

    expect((await waitedFor(ask, quick(), () => {})).status).toBe(401);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("ends, with what was heard last", async () => {
    const time = quick();
    const ask = vi.fn(() => Promise.resolve(new Response(null, { status: 502 })));

    expect((await waitedFor(ask, time, () => {})).status).toBe(502);
    expect(time.now()).toBeLessThanOrEqual(PATIENCE);
    // Asked to the end and not given up a pause before it: a service back in
    // the last seconds is still found.
    expect(time.now()).toBeGreaterThanOrEqual(PATIENCE - 1000);
    // Few enough that a page left open is no load on a service in trouble.
    expect(ask.mock.calls.length).toBeLessThan(12);

    const nothing = vi.fn(() => Promise.reject(new TypeError("fetch failed")));

    await expect(waitedFor(nothing, quick(), () => {})).rejects.toThrow("fetch failed");
  });

  it("ends on a service that takes the request and never answers", async () => {
    const never = (): Promise<Response> => new Promise(() => {});

    await expect(waitedFor(never, quick(Promise.resolve()), () => {})).rejects.toThrow(
      "did not answer in 20 seconds",
    );
  });
});

// What the app says while the service is away, and that it takes nobody for
// anybody until the service is back. The wait is `src/web/waited.ts`, and
// the provider is the one this project develops against. Only the service is
// stood in for: what is asked of it is answered here.

const SOMEBODY = "a developer";
const SERVICE = "http://service.test";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/web/waited");
  vi.doUnmock("../src/web/router");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

/**
 * Somebody signing in, up to the moment the app asks the service who they are:
 * it answers each time of asking with the next of these, and then 500. The
 * clock stops at the first pause until it is told to go on.
 */
const signingIn = async (...answers: readonly (() => Response)[]) => {
  const provider = await identityProvider({
    port: 0,
    audience: "this-api",
    roles: [],
    lifetime: 600,
  });

  onTestFinished(() => provider.close());

  const gate = gated();
  const time = quick();
  const leaveFor = vi.fn<(address: string) => void>();
  const service = vi.fn<(authorization: string | null) => Response>(
    () => new Response("no service", { status: 500 }),
  );
  const direct = globalThis.fetch;

  answers.forEach((answer) => service.mockImplementationOnce(answer));
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) =>
    input === `${SERVICE}${callerPath ?? ""}`
      ? Promise.resolve(service(new Headers(init?.headers).get("authorization")))
      : direct(input, init),
  );
  vi.stubEnv("VITE_OIDC_ISSUER", provider.issuer);
  vi.stubEnv("VITE_OIDC_CLIENT_ID", "web");
  vi.stubEnv("VITE_API_URL", SERVICE);

  const loaded = async (): Promise<void> => {
    cleanup();
    vi.resetModules();
    vi.doMock("../src/web/router", async (original) => ({
      ...(await original<typeof import("../src/web/router")>()),
      leaveFor,
    }));
    vi.doMock("../src/web/waited", async (original) => ({
      ...(await original<typeof import("../src/web/waited")>()),
      clock: {
        ...time,
        pause: (milliseconds: number) => gate.open.then(() => time.pause(milliseconds)),
      },
    }));

    const { App } = await import("../src/web/App");

    render(<App />);
  };

  await loaded();
  fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
  await waitFor(() => expect(leaveFor).toHaveBeenCalledTimes(1), { timeout: 10_000 });

  const form = new URLSearchParams(new URL(leaveFor.mock.calls[0]?.[0] ?? "").searchParams);

  form.set("sub", SOMEBODY);

  const answered = await direct(`${provider.issuer}/authorize`, {
    method: "POST",
    body: form,
    redirect: "manual",
  });
  const back = new URL(answered.headers.get("location") ?? "");

  window.history.replaceState(null, "", `${back.pathname}${back.search}`);
  await loaded();

  return { service, goOn: gate.goOn };
};

const away = (): Response => new Response("Bad Gateway", { status: 502 });
const WITHIN = { timeout: 10_000 } as const;

describe.runIf(authentication !== undefined)("an app whose service is away", () => {
  it("says it is waiting, draws nobody's page, and goes on as whoever the service then says", async () => {
    const { service, goOn } = await signingIn(away, () =>
      Response.json({ kind: "identified", subject: SOMEBODY, roles: [] }),
    );

    expect(
      await screen.findByText(/^The service is not answering\. Waiting/, undefined, WITHIN),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryAllByRole("tab")).toEqual([]);
    // Not even by the name the provider gave, which the app has by now.
    expect(screen.queryByText(SOMEBODY)).toBeNull();
    // Nothing is kept of it: a reload from here asks the provider again.
    expect(window.sessionStorage.length).toBe(0);

    goOn();

    expect(await screen.findByText(SOMEBODY, undefined, WITHIN)).toBeDefined();
    // The one token, asked with twice.
    expect(service).toHaveBeenCalledTimes(2);
    expect(service.mock.calls[0]?.[0]).toMatch(/^Bearer ./);
    expect(service.mock.calls[1]).toEqual(service.mock.calls[0]);
  });

  it("says that the service could not be asked once it has waited long enough", async () => {
    const { goOn } = await signingIn(away);

    goOn();

    expect(
      await screen.findByText(
        /You signed in, and the service could not be asked who you are: it answered 500/,
        undefined,
        WITHIN,
      ),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  });

  it("does not wait out a refusal", async () => {
    const { service } = await signingIn(() => new Response(null, { status: 403 }));

    expect(await screen.findByText(/it answered 403/, undefined, WITHIN)).toBeDefined();
    expect(service).toHaveBeenCalledTimes(1);
  });
});
