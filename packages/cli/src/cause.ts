/**
 * What a rejected promise carries is `unknown`, and everything that touches
 * the file system or runs somebody else's code (Prettier, a plugin) rejects.
 * These read such a value, and turn the rejection itself into a value, so the
 * code around them can branch on what happened instead of wrapping itself in
 * `try`.
 */

export const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Node's error code (`ENOENT`, `EPERM`), when the failure has one. */
export const codeOf = (cause: unknown): string | undefined =>
  typeof cause === "object" && cause !== null && "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;

export type Attempt<T> =
  Readonly<{ kind: "returned"; value: T }> | Readonly<{ kind: "threw"; cause: unknown }>;

/** Runs `body` and reports a rejection, or a throw before its first `await`, as a value. */
export const attempt = <T>(body: () => Promise<T>): Promise<Attempt<T>> =>
  // Called inside `then`, so a synchronous throw is caught like a rejection.
  Promise.resolve()
    .then(body)
    .then(
      (value): Attempt<T> => ({ kind: "returned", value }),
      (cause: unknown): Attempt<T> => ({ kind: "threw", cause }),
    );

export const sleep = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
