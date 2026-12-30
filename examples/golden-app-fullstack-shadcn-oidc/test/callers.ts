import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { JWK } from "jose";

import type { Identify } from "../src/app";
import { roles } from "../src/app";
import { identifyWith } from "../src/auth";

// Who is calling, for a test that asks the service over HTTP and is about who
// asked (`test/mcp.test.ts`): the caller is found by the project's own
// `src/auth.ts`, from a token signed here by a provider made for the test.
// What that file believes and does not is held in `test/auth.test.ts`.

const ISSUER = "https://sso.example.test/realms/app";
const AUDIENCE = "this-api";

/**
 * The name the known caller goes by. It is the one the generated examples put
 * in a list that says whose a record is, so that what they make is theirs.
 */
const SUBJECT = "a test";

export type Callers = Readonly<{
  /** How the app is to find out who sent a request. */
  identify: Identify;
  /** The header lines of a request from somebody who holds every role the project names. */
  known: () => Promise<readonly string[]>;
  /** The same from somebody the project must not take for them. */
  mistaken: () => Promise<readonly string[]>;
}>;

/** A provider for one test: the check of its tokens, and a token it signed for somebody. */
export const callers = async (): Promise<Callers> => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const kid = "test-key";
  const published: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };
  const token = (audience: string): Promise<string> =>
    new SignJWT({ sub: SUBJECT, resource_access: { [AUDIENCE]: { roles } } })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuer(ISSUER)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + 300)
      .sign(privateKey);

  return {
    identify: identifyWith({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: createLocalJWKSet({ keys: [published] }),
      rolesClaim: ["resource_access", AUDIENCE, "roles"],
    }),
    known: async () => ["Authorization", `Bearer ${await token(AUDIENCE)}`],
    // Signed by the same provider, for another service: not a token for this one.
    mistaken: async () => ["Authorization", `Bearer ${await token("another-api")}`],
  };
};
