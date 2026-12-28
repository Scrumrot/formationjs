import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import type { ChangedFactory } from "../../../laws/changed-stories";
import type { Factory } from "../../../laws/stories";

// The Rust handlers of a followed list, as something a story can be told to.
//
// A story (laws/stories.ts) is told to whatever a `Factory` makes: handlers
// over a repository and a clock that the story holds. The TypeScript handlers
// are made in this process. The Rust ones are a program (src/bin/stories.rs)
// that asks this process for everything a story decides, a line of JSON a
// question: what time it is, how long a wait took, which records a statement
// finds. This is the other end of that pipe, and what it hands back is a
// `Factory` like any other, so one story is told to both and neither knows.

/** What `cargo build` makes of src/bin/stories.rs. */
export const STORIES = fileURLToPath(
  new URL(`../target/debug/stories${process.platform === "win32" ? ".exe" : ""}`, import.meta.url),
);

export const storiesBuilt = (): boolean => existsSync(STORIES);

/** A line the program wrote: a question of its own, or what a command came to. */
type Line = Readonly<{
  ask?: "now" | "wait" | "follow" | "changed";
  milliseconds?: number;
  limit?: number;
  after?: Readonly<{ id: string; createdAt?: string; updatedAt?: string }> | null;
  answered?: Readonly<{ status: number; first?: string; error?: string }>;
  sent?: string;
  over?: true;
  failed?: string;
}>;

export type Program = Readonly<{
  /** What makes the Rust handlers, for a story. */
  create: Factory;
  /** The same for a story whose records are changed as well: the list of gauges. */
  createChanged: ChangedFactory;
  /** Ends the program. */
  stop: () => void;
}>;

/**
 * The stories program at `binary`, started. One connection is open at a time,
 * which is how a story follows a list, and each command is answered before the
 * next is sent.
 */
export const storiesProgram = (binary: string = STORIES): Program => {
  const child = spawn(binary, [], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const write = (line: unknown): void => {
    child.stdin.write(`${JSON.stringify(line)}\n`);
  };
  // Never aborted: a hang-up is a command here, and the program drops the connection.
  const { signal } = new AbortController();

  /** A statement of a story's, as the program asks for one. */
  type Statement = (
    asked: Readonly<{
      limit: number;
      after?: Readonly<{ id: string; createdAt?: string; updatedAt?: string }>;
    }>,
  ) => Promise<readonly unknown[]>;

  const handlersOf = (
    list: string | undefined,
    statements: Readonly<{ follow: Statement; changed?: Statement }>,
    following: Parameters<Factory>[1],
  ): ReturnType<Factory> => {
    /** Answers the program's questions until it says what the command came to. */
    const settled = async (): Promise<Line> => {
      const read = await lines.next();

      if (read.done === true)
        throw new Error("The stories program ended in the middle of a story.");

      const line = JSON.parse(read.value) as Line;

      switch (line.ask) {
        case undefined:
          return line;
        case "now":
          write({ now: following.now() });
          break;
        case "wait":
          // A wait in a story is over at once, or never: its clock is moved, and
          // nothing sleeps. One that is not over by the next turn of this
          // process's own loop is one of the second kind.
          write({
            waited: await Promise.race([
              following.wait(line.milliseconds ?? 0, signal).then(() => true),
              new Promise<boolean>((resolve) => {
                setImmediate(() => resolve(false));
              }),
            ]),
          });
          break;
        case "follow":
        case "changed":
          write({
            records: await statements[line.ask]?.({
              limit: line.limit ?? 0,
              ...(line.after === null || line.after === undefined ? {} : { after: line.after }),
            }),
          });
          break;
      }

      return settled();
    };
    const told = (
      command: Readonly<{ do: string; list?: string; query?: string; room?: number }>,
    ): Promise<Line> => {
      write(command);

      return settled();
    };
    const encoder = new TextEncoder();

    return {
      follow: async (url) => {
        // How much room the story says the process has is the same whatever this
        // connection holds, so it is asked once and told with the command.
        const room = following.room?.(0, 0);
        const { answered } = await told({
          do: "follow",
          ...(list === undefined ? {} : { list }),
          query: url.split("?")[1] ?? "",
          ...(room === undefined ? {} : { room }),
        });

        if (answered?.status !== 200) {
          throw new Error(`The stories program answered ${JSON.stringify(answered)}.`);
        }

        return {
          status: answered.status,
          events: new ReadableStream<Uint8Array>(
            {
              start: (controller) => {
                controller.enqueue(encoder.encode(answered.first ?? ""));
              },
              pull: async (controller) => {
                const next = await told({ do: "next" });

                if (next.sent !== undefined) controller.enqueue(encoder.encode(next.sent));
                else if (next.over === true) controller.close();
                else controller.error(new Error(next.failed));
              },
              cancel: async () => {
                await told({ do: "hang-up" });
              },
            },
            // Nothing is read before it is asked for.
            { highWaterMark: 0 },
          ),
        };
      },
    };
  };

  return {
    create: (repository, following) => handlersOf(undefined, repository, following),
    createChanged: (repository, following) => handlersOf("gauges", repository, following),
    stop: () => {
      child.stdin.end();
      child.kill();
    },
  };
};
