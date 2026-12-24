// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authentication } from "../src/web/pages";
import { PATIENCE, waitedFor } from "../src/web/waited";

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
// anybody until the service is back. The wait is `src/web/waited.ts`.

const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,O=Example Agency,C=US";

afterEach(() => {
  cleanup();
  vi.doUnmock("../src/web/waited");
  vi.unstubAllGlobals();
});

/**
 * The app, loaded afresh in front of a service that answers each time of
 * asking with the next of these, and a clock that stops at the first pause
 * until it is told to go on.
 */
const drawn = async (...answers: readonly (() => Response)[]) => {
  const gate = gated();
  const time = quick();
  const ask = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({}, { status: 500 })));

  answers.forEach((answer) => ask.mockImplementationOnce(() => Promise.resolve(answer())));
  vi.stubGlobal("fetch", ask);
  vi.resetModules();
  vi.doMock("../src/web/waited", async (original) => ({
    ...(await original<typeof import("../src/web/waited")>()),
    clock: {
      ...time,
      pause: (milliseconds: number) => gate.open.then(() => time.pause(milliseconds)),
    },
  }));

  const { App } = await import("../src/web/App");

  render(<App />);

  return { ask, goOn: gate.goOn };
};

const away = (): Response => new Response("Bad Gateway", { status: 502 });

describe.runIf(authentication !== undefined)("an app whose service is away", () => {
  it("says it is waiting, draws nobody's page, and goes on as whoever the service then says", async () => {
    const { goOn } = await drawn(away, () =>
      Response.json({ kind: "identified", subject: JANE, roles: [] }),
    );

    expect(await screen.findByText(/^The service is not answering\. Waiting/)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
    expect(screen.queryAllByRole("tab")).toEqual([]);
    expect(screen.queryByText(JANE)).toBeNull();

    goOn();

    expect(await screen.findByText(JANE)).toBeDefined();
  });

  it("says that the service could not be asked once it has waited long enough", async () => {
    const { goOn } = await drawn(away);

    goOn();

    expect(
      await screen.findByText(/could not be asked who you are: it answered 500/),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  });
});
