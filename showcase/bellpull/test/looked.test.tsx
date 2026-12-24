// @vitest-environment jsdom
import { act, cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useLooked } from "../src/web/inbox/follow";
import type { Look } from "../src/web/inbox/follow";

// When a look is made, kept and dropped, with looks that take as long as the
// test says. The clock is the test's, so nothing here waits.

type Named = Look & Readonly<{ name: string }>;

const SLOW = 2500;

/** A look that takes longer than the gap between two pieces of news, and says which it was. */
const slowly = (name: string) =>
  vi.fn<(was: Named | undefined) => Promise<Named>>(
    () =>
      new Promise((done) =>
        setTimeout(() => done({ at: Date.now(), failures: 0, unreachable: false, name }), SLOW),
      ),
  );

const STEP = 20;

/** In small steps, since an effect runs only once an `act` is over. */
const passed = async (milliseconds: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(STEP);
  });

  return milliseconds > STEP ? passed(milliseconds - STEP) : undefined;
};

const show = (shown: boolean): void => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: shown ? "visible" : "hidden",
  });
  fireEvent(document, new Event("visibilitychange"));
};

type Given = Readonly<{ look: ReturnType<typeof slowly>; heard: number; paused?: boolean }>;

const looking = (given: Given) =>
  renderHook((props: Given) => useLooked(props), { initialProps: given });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  show(true);
  vi.useRealTimers();
});

describe("a look that is under way", () => {
  it("ends though there is news all the while, and the next begins at once", async () => {
    const look = slowly("a");
    const { result, rerender } = looking({ look, heard: 0 });

    // News every second, and a look takes two and a half.
    await passed(1000);
    rerender({ look, heard: 1 });
    await passed(1000);
    rerender({ look, heard: 2 });
    expect(look).toHaveBeenCalledTimes(1);

    await passed(600);
    expect(result.current?.name).toBe("a");
    // It is kept as what was known when it began, so there is news since.
    expect(result.current).toMatchObject({ heard: 0 });
    expect(look).toHaveBeenCalledTimes(2);

    await passed(SLOW + 100);
    expect(result.current).toMatchObject({ heard: 2 });
    // And nothing since that one began, so the next waits its time.
    expect(look).toHaveBeenCalledTimes(2);
  });

  it("is dropped for one of something else, which begins at once", async () => {
    const [first, second] = [slowly("first"), slowly("second")];
    const { result, rerender } = looking({ look: first, heard: 0 });

    await passed(1000);
    rerender({ look: second, heard: 0 });
    await passed(SLOW - 500);
    expect(result.current).toBeUndefined();

    await passed(600);
    expect(result.current?.name).toBe("second");
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("is dropped when it is paused or the tab is hidden, and made again after", async () => {
    const look = slowly("a");
    const { result, rerender } = looking({ look, heard: 0 });

    await passed(1000);
    rerender({ look, heard: 0, paused: true });
    await passed(SLOW * 2);
    expect(result.current).toBeUndefined();
    expect(look).toHaveBeenCalledTimes(1);

    rerender({ look, heard: 0 });
    await passed(1000);
    act(() => show(false));
    await passed(SLOW * 2);
    expect(result.current).toBeUndefined();
    expect(look).toHaveBeenCalledTimes(2);

    act(() => show(true));
    await passed(SLOW + 100);
    expect(result.current?.name).toBe("a");
    expect(look).toHaveBeenCalledTimes(3);
  });
});
