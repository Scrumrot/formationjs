import type { Identify } from "../src/app";
import { roles } from "../src/app";

// Who is calling, for a test that asks the service over HTTP and is about who
// asked (`test/mcp.test.ts`). In a project created asking nobody,
// `src/auth.ts` checks nothing, so there is no check of the project's own to
// go through: the app is handed a way to find a caller that takes them at
// their word, as `test/app.test.ts` hands it one, and what is asked is that a
// route passes it on and is answered by it. A project created checking a
// token or a certificate has this file written for that check.
//
// It goes on standing when such a project is told to start asking (`"auth"`
// under "server", and an `"access"` for every resource): that changes what the
// routes are handed, and not this. Once `src/auth.ts` has a check of its own,
// have `identify` below be that check, and the lines what it reads.

/**
 * The name the known caller goes by. It is the one the generated examples put
 * in a list that says whose a record is, so that what they make is theirs.
 */
const SUBJECT = "a test";

/** What a request says to be taken for them. */
const KNOWN = `Named ${SUBJECT}`;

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
      ? { kind: "identified", subject: SUBJECT, roles }
      : { kind: "anonymous" },
  known: async () => ["Authorization", KNOWN],
  mistaken: async () => ["Authorization", "Named somebody else"],
});
