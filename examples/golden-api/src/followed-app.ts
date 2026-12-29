import { expect, onTestFinished } from "vitest";

import {
  createApp as createExpressApp,
  memoryRepositories as memoryForExpress,
} from "../followed/express/src/app";
import { appRoutes, memoryRepositories as memoryForFastify } from "../followed/fastify/src/app";
import { createApp, memoryRepositories } from "../followed/hono/src/app";
import type { Audit, Caller, Following, Identify, Repositories } from "../followed/hono/src/app";
import type { Message } from "../followed/hono/src/messages";
import type { Ask } from "./serving";
import { listening, registered } from "./serving";

// The three apps of the lists that are followed (followed/), as a test asks them, and
// the time they are given, which passes when a test says so. What is held of them is in
// `followed.test.ts`, and in `followed-changes.test.ts` for the records that change.

export const EVENTS = { accept: "text/event-stream" } as const;

export type Time = Readonly<{
  /** Lets the wait before the next turn end, now or as soon as it is begun. */
  turn: () => void;
  /** Lets every connection that heard of a new record look for it, before its turn. */
  wake: () => void;
  /** Ends the life of every connection that is open. */
  end: () => void;
  /** Settles when a wait is given up, which is how a connection ends. */
  over: Promise<void>;
  /** What the app is waiting for by now, and what it has been let, for a case that says where it stopped. */
  held: () => string;
  following: Following;
}>;

export const time = (now?: () => number): Time => {
  const turns = { allowed: 0 };
  const waiting = new Set<Readonly<{ milliseconds: number; go: () => void }>>();
  const ended = new Set<() => void>();
  const over = new Promise<void>((resolve) => ended.add(resolve));
  const isTurn = ({ milliseconds }: Readonly<{ milliseconds: number }>): boolean =>
    milliseconds >= 1_000 && milliseconds < 60_000;
  const looks = { allowed: 0 };
  const isLook = ({ milliseconds }: Readonly<{ milliseconds: number }>): boolean =>
    milliseconds < 1_000;
  // The clock the app is given where a case brings none: the real one, standing still
  // for as long as a turn's wait is pending. A connection that hears of a write looks at
  // the next tenth of a second since its turn began, and leaves the record to the turn
  // where 1.9 seconds have gone. A case lets a look and no turn. So on the real clock a
  // runner that stalled that long between two steps left the case waiting for good:
  // three times in CI, on Express, which begins a turn as soon as a batch is written.
  // It runs on between turns, since a clock behind the database's leaves no floor under
  // what a statement finds.
  const real = (): number => performance.timeOrigin + performance.now();
  const stood: { at: number | undefined } = { at: undefined };
  const stand = (): void => {
    stood.at = [...waiting].some(isTurn) ? (stood.at ?? real()) : undefined;
  };

  return {
    turn: () => {
      const [next] = [...waiting].filter(isTurn);

      if (next === undefined) turns.allowed += 1;
      else next.go();
    },
    wake: () => {
      const waits = [...waiting].filter(isLook);

      if (waits.length === 0) looks.allowed += 1;
      else waits.forEach(({ go }) => go());
    },
    end: () => [...waiting].filter((one) => !isTurn(one) && !isLook(one)).forEach(({ go }) => go()),
    over,
    held: () =>
      `It waits for [${[...waiting].map(({ milliseconds }) => Math.round(milliseconds)).join(", ")}] milliseconds, and was let ${looks.allowed} looks and ${turns.allowed} turns it has not taken.`,
    following: {
      now: now ?? (() => stood.at ?? real()),
      wait: (milliseconds, signal) =>
        new Promise((resolve) => {
          if (isTurn({ milliseconds }) && turns.allowed > 0) {
            turns.allowed -= 1;

            return resolve();
          }
          if (isLook({ milliseconds }) && looks.allowed > 0) {
            looks.allowed -= 1;

            return resolve();
          }

          const one = {
            milliseconds,
            go: () => {
              waiting.delete(one);
              stand();
              resolve();
            },
          };

          waiting.add(one);
          stand();
          signal.addEventListener("abort", () => {
            one.go();
            ended.forEach((resolve) => resolve());
          });
        }),
    },
  };
};

export type Given = Readonly<{
  audit?: Audit;
  following: Following;
}>;

export const quiet: Audit = () => undefined;

export const ADA = {
  kind: "identified",
  subject: "ada",
  roles: ["reader"],
} as const satisfies Caller;
export const EVE = {
  kind: "identified",
  subject: "eve",
  roles: ["reader"],
} as const satisfies Caller;

/** Who is known, by the name they send. Changed by a case whose caller changes. */
export const people = () => {
  const known = new Map<string, Caller>([
    ["ada", ADA],
    ["eve", EVE],
  ]);
  const identify: Identify = async (header) =>
    known.get(header("authorization") ?? "") ?? { kind: "anonymous" };

  return { known, identify };
};

export type Framework = Readonly<{
  name: string;
  /** The framework's own app's repositories, in memory. */
  memory: () => Repositories;
  serve: (repositories: Repositories, given: Given, identify: Identify) => Promise<Ask>;
}>;

export const INFO = { title: "Followed", version: "1.0.0" };

// The three projects are one but for `api`, and so are their repositories, but
// for a symbol each module makes for itself. So each app is only ever handed what
// its own module made, and the three are given one type here.
export const FRAMEWORKS: readonly Framework[] = [
  {
    name: "on Hono",
    memory: memoryRepositories,
    serve: async (repositories, { audit = quiet, following }, identify) => {
      const app = createApp(repositories, INFO, identify, audit, following);

      return async (path, init) => app.request(path, init);
    },
  },
  {
    name: "on Express",
    memory: () => memoryForExpress() as unknown as Repositories,
    serve: (repositories, { audit = quiet, following }, identify) =>
      listening(
        createExpressApp(
          repositories as unknown as ReturnType<typeof memoryForExpress>,
          INFO,
          identify,
          audit,
          following,
        ),
      ),
  },
  {
    name: "on Fastify",
    memory: () => memoryForFastify() as unknown as Repositories,
    serve: (repositories, { audit = quiet, following }, identify) =>
      registered("", async (app) => {
        await app.register(
          appRoutes(
            repositories as unknown as ReturnType<typeof memoryForFastify>,
            INFO,
            identify,
            audit,
            following,
          ),
        );
      }),
  },
];

export type Stream = Readonly<{
  status: number;
  headers: Headers;
  /** What comes next, or `undefined` where the connection was closed in order. */
  next: () => Promise<string | undefined>;
  hangUp: () => Promise<void>;
}>;

export const streamed = (answer: Response): Stream => {
  const reader = answer.body?.getReader();
  const decoder = new TextDecoder();

  // Before the app is closed, which waits for whoever is still connected.
  onTestFinished(async () => {
    await reader?.cancel().catch(() => undefined);
  });

  return {
    status: answer.status,
    headers: answer.headers,
    next: async () => {
      const chunk = await reader?.read();

      return chunk === undefined || chunk.done
        ? undefined
        : decoder.decode(chunk.value, { stream: true });
    },
    hangUp: async () => {
      await reader?.cancel();
    },
  };
};

export const as = (caller: string): Readonly<{ authorization: string }> => ({
  authorization: caller,
});

export type Listed = "/messages" | "/alerts" | "/remarks" | "/memos" | "/circulars";

/** Opens a stream of the messages, or of another of the lists, as somebody. */
export const followed = async (
  ask: Ask,
  caller: string,
  query = "",
  list: Listed = "/messages",
): Promise<Stream> =>
  streamed(await ask(`${list}${query}`, { headers: { ...EVENTS, ...as(caller) } }));

export const post = async (
  ask: Ask,
  caller: string,
  path: string,
  body: unknown,
): Promise<string> => {
  const answer = await ask(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...as(caller) },
    body: JSON.stringify(body),
  });

  expect(answer.status).toBe(201);

  return ((await answer.json()) as Readonly<{ id: string }>).id;
};

/** What the messages in some text say, in the order they came. */
export const bodiesIn = (text: string | undefined): readonly string[] =>
  [...(text ?? "").matchAll(/^data: (\{.*"body".*\})$/gm)].map(
    ([, data]) => (JSON.parse(data ?? "") as Message).body,
  );

export const placesIn = (text: string | undefined): readonly string[] =>
  [...(text ?? "").matchAll(/^id: (.*)$/gm)].map(([, place]) => place ?? "");

export const NOTHING = ":\n\n";

/**
 * What is coming, or a failure that says where the case stopped, where nothing
 * came in ten seconds. For a case that has timed out in CI and on no machine
 * where anybody could watch: a timeout names the case, and not which of its
 * steps the app never answered or what it was waiting for instead.
 */
export const inTime = async <Coming>(
  coming: Promise<Coming>,
  where: () => string,
): Promise<Coming> => {
  const came = new AbortController();

  try {
    return await Promise.race([
      coming,
      new Promise<never>((_, refuse) => {
        const timer = setTimeout(
          () => refuse(new Error(`Nothing came in ten seconds. ${where()}`)),
          10_000,
        );

        came.signal.addEventListener("abort", () => clearTimeout(timer));
      }),
    ]);
  } finally {
    came.abort();
  }
};
