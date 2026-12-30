import type { Identify } from "../src/app";
import { roles } from "../src/app";
import { identifyWith } from "../src/auth";

// Who is calling, for a test that asks the service over HTTP and is about who
// asked (`test/mcp.test.ts`): the caller is found by the project's own
// `src/auth.ts`, from the headers a proxy in front would have written. No
// proxy and no certificate is here. What that file makes of such headers is
// held in `test/auth.test.ts`.

const SUBJECT_HEADER = "x-client-subject";
const ISSUER_HEADER = "x-client-issuer";

/**
 * The name the known caller's certificate is in. It is the one the generated
 * examples put in a list that says whose a record is, so that what they make
 * is theirs. A real subject is longer, and is compared whole just the same.
 */
const SUBJECT = "a test";

// The authority whose certificates count, and one a proxy might trust beside it.
const LISTED = "CN=TEST ID CA-1,O=Example Agency,C=US";
const UNLISTED = "CN=TEST EMAIL CA-1,O=Example Agency,C=US";

export type Callers = Readonly<{
  /** How the app is to find out who sent a request. */
  identify: Identify;
  /** The header lines of a request from somebody who holds every role the project names. */
  known: () => Promise<readonly string[]>;
  /** The same from somebody the project must not take for them. */
  mistaken: () => Promise<readonly string[]>;
}>;

/** What a proxy writes of a certificate: whose it is, and who issued it. */
const certified = (issuer: string): readonly string[] => [
  SUBJECT_HEADER,
  SUBJECT,
  ISSUER_HEADER,
  issuer,
];

/** The check of a proxy's headers for one test, and what each of two callers arrives with. */
export const callers = async (): Promise<Callers> => ({
  identify: identifyWith({
    subjectHeader: SUBJECT_HEADER,
    issuers: { header: ISSUER_HEADER, listed: [LISTED] },
    roles: { [SUBJECT]: roles },
  }),
  known: async () => certified(LISTED),
  // The same name, on a certificate from an authority that is not listed.
  mistaken: async () => certified(UNLISTED),
});
