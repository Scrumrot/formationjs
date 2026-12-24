// Asking a service that may be away for a moment who somebody is.
//
// While developing, a change to formation.config.json loads the app again and
// starts the service again in the same moment, and the app is back first. A
// deployed service is away for a moment too, while a new version takes over
// from the old. What stands in front of it (the development server, a proxy)
// answers 500 or more for it meanwhile, and an app that took that for the
// answer would put somebody who is signed in back at Sign in.
//
// So the question is asked again, and the app says that it is waiting. Three
// things keep that from being more than a wait:
//
//   - Only 500 and up, or no answer at all, is waited out. Everything else is
//     an answer, 401 and 403 with it, and is handed on the moment it comes.
//   - It ends. After `PATIENCE` the last thing that was heard is handed on, for
//     the app to say what it always said of it.
//   - Nothing is known meanwhile. What is waited for is an answer, and there is
//     no guess at one: whoever asks has nobody to draw a page for until the
//     service has said who they are.

/** How long a service that is away is waited for, in thousandths of a second. */
export const PATIENCE = 20_000;

/**
 * How long is left between one time of asking and the next. Short at first,
 * for a service that is back at once, and longer after: every page that is
 * open asks, and one that is struggling is not helped by being asked more.
 */
const PAUSES: readonly number[] = [1000, 1000, 2000, 2000, 2000];

/** And every one after those. */
const PAUSE = 4000;

/** What the last time of asking is left to be answered in. */
const LAST = 1000;

/** What the wait reads time from. A test hands it one that does not take any. */
export type Clock = Readonly<{
  now: () => number;
  /** Settles once that long has passed: the time between two askings. */
  pause: (milliseconds: number) => Promise<void>;
  /** The same, for the time all of them have together. */
  over: (milliseconds: number) => Promise<void>;
}>;

const passed = (milliseconds: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, milliseconds);
  });

export const clock: Clock = { now: () => performance.now(), pause: passed, over: passed };

type Heard =
  | Readonly<{ kind: "answered"; response: Response }>
  | Readonly<{ kind: "unreached"; cause: unknown }>;

/** What was heard, as whoever asked would have had it: the answer, or what the request failed with. */
const handedOn = (heard: Heard): Response => {
  if (heard.kind === "answered") return heard.response;

  throw heard.cause;
};

/**
 * Asks, and goes on asking while the service is away. Answers with the first
 * answer that is the service's own, or when time is up with what was heard
 * last: the answer, or what the request failed with, thrown as `fetch` does.
 *
 * `waiting` is told once, when the first answer is not one.
 */
export const waitedFor = async (
  ask: () => Promise<Response>,
  time: Clock,
  waiting: () => void,
): Promise<Response> => {
  const began = time.now();
  // A service can also take a request and never answer it, so the end is not
  // only looked for between two askings.
  const over = time.over(PATIENCE).then((): "over" => "over");

  const from = async (at: number, last?: Heard): Promise<Response> => {
    const heard = await Promise.race([
      ask().then(
        (response): Heard => ({ kind: "answered", response }),
        (cause: unknown): Heard => ({ kind: "unreached", cause }),
      ),
      over,
    ]);

    if (heard === "over") {
      return handedOn(
        last ?? {
          kind: "unreached",
          cause: new Error(`the service did not answer in ${PATIENCE / 1000} seconds`),
        },
      );
    }
    if (heard.kind === "answered" && heard.response.status < 500) return heard.response;

    // The last time of asking comes as late as leaves it `LAST` to be
    // answered in, and not a whole pause before the end. Given up a pause
    // early, a service back in the last seconds was missed, and that is the
    // one a person has waited longest for.
    const left = PATIENCE - LAST - (time.now() - began);

    if (left <= 0) return handedOn(heard);
    if (at === 0) waiting();

    await time.pause(Math.min(PAUSES[at] ?? PAUSE, left));

    return from(at + 1, heard);
  };

  return from(0);
};
