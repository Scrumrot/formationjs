import type { Identify } from "../src/app";
import { roles } from "../src/app";

// Who is calling, for `test/graphql.test.ts`, in a project that was created
// asking nobody. Its `src/auth.ts` checks nothing, so there is no check of the
// project's own to go through: the app is handed a way to find a caller that
// takes them at their word, as the project's own tests hand it one, and what
// is asked is that the route passes it on and is answered by it.
// `scripts/golden-app.mjs` puts this beside that test as
// `test/graphql-callers.ts`. A project created checking a token gets
// `scripts/graphql-callers-by-token.ts` there instead.
//
// It is the one that is there when such a project is told to start asking
// (`"auth"` under "server", and an `"access"` for every resource), which
// changes what the routes are handed and not the file that finds a caller.

/** What a request says to be taken for the caller the tests know. */
const KNOWN = "Named alice";

export type Callers = Readonly<{
  /** How the app is to find out who sent a request. */
  identify: Identify;
  /** The header lines of a request from somebody who holds every role the project names. */
  known: () => Promise<readonly string[]>;
  /** The same from somebody the project must not take for them. */
  mistaken: () => Promise<readonly string[]>;
}>;

/** A way to find a caller for one test, and what each of two callers sends. */
export const callers = async (): Promise<Callers> => ({
  identify: async (header) =>
    header("authorization") === KNOWN
      ? { kind: "identified", subject: "alice", roles }
      : { kind: "anonymous" },
  known: async () => ["Authorization", KNOWN],
  mistaken: async () => ["Authorization", "Named mallory"],
});
