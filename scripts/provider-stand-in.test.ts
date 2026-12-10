import { createPublicKey, verify } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  AUDIENCE,
  ISSUER,
  KEYS_PATH,
  WHO,
  keysOnThisMachine,
  standInProvider,
} from "./provider-stand-in.mjs";

// The journey that uses this holds a program to turning tokens away, and a
// token is turned away for any reason at all. So a stand-in that made its
// tokens badly would have the journey pass for the wrong reason: one "meant
// for another service" whose signature was also broken is refused by a
// program that never looks at who a token is for.
//
// What is held here is that each token is what the journey says it is and
// nothing else: the provider's own signature on every one but the one that
// is another key's, and one claim apart from the token that is believed.

type Claims = Readonly<Record<string, unknown>>;

const partsOf = (token: string): readonly [string, string, string] => {
  const [head = "", claims = "", signature = ""] = token.split(".");

  return [head, claims, signature];
};

const read = (part: string): Claims =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Claims;

const claimsOf = (token: string): Claims => read(partsOf(token)[1]);

/** Whether the one key the stand-in publishes signed this token. */
const signedByPublished = (jwks: string, token: string): boolean => {
  const [head, claims, signature] = partsOf(token);
  const { keys } = JSON.parse(jwks) as { keys: readonly Record<string, string>[] };
  const [published] = keys;

  return (
    published !== undefined &&
    verify(
      "RSA-SHA256",
      Buffer.from(`${head}.${claims}`),
      createPublicKey({ key: published, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    )
  );
};

/** The claims two tokens differ in, by name. */
const differing = (one: Claims, other: Claims): readonly string[] =>
  [...new Set([...Object.keys(one), ...Object.keys(other)])]
    .filter((name) => JSON.stringify(one[name]) !== JSON.stringify(other[name]))
    .sort();

describe("the stand-in for an identity provider", () => {
  const provider = standInProvider();
  const refused = Object.fromEntries(provider.refused.map(({ what, token }) => [what, token]));

  it("publishes one key, public and named, for the signature its tokens say they carry", () => {
    const { keys } = JSON.parse(provider.jwks) as { keys: readonly Record<string, string>[] };

    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ kty: "RSA", alg: "RS256", use: "sig" });
    // The private half is these, and a file of keys that held them would
    // hand whoever fetched it the means to sign as anybody.
    expect(Object.keys(keys[0] ?? {}).sort()).toEqual(["alg", "e", "kid", "kty", "n", "use"]);
    expect(read(partsOf(provider.good)[0])).toEqual({
      alg: "RS256",
      typ: "JWT",
      kid: keys[0]?.kid,
    });
  });

  it("signs a token to be believed: its own key, its own name, for the service, naming somebody, not yet expired", () => {
    const claims = claimsOf(provider.good);
    const now = Date.now() / 1000;

    expect(signedByPublished(provider.jwks, provider.good)).toBe(true);
    expect(claims).toMatchObject({ iss: ISSUER, aud: AUDIENCE, sub: WHO });
    expect(claims.exp as number).toBeGreaterThan(now + 60 * 60);
    expect(claims.iat as number).toBeLessThanOrEqual(now);
  });

  it("makes each token to be turned away wrong in the one thing it is named for", () => {
    const good = claimsOf(provider.good);

    expect(Object.keys(refused)).toEqual([
      "a token signed with a key that is not the provider's",
      "a token the provider signed for another service",
      "a token that says another provider issued it",
      "a token that expired an hour ago",
    ]);

    // Another key's, and otherwise the token that is believed, word for word.
    const forged = refused["a token signed with a key that is not the provider's"] ?? "";

    expect(signedByPublished(provider.jwks, forged)).toBe(false);
    expect(partsOf(forged).slice(0, 2)).toEqual(partsOf(provider.good).slice(0, 2));

    // The provider's own signature on the rest: what is wrong with each is
    // what it says, and a program has to read it to find out.
    const others = [
      ["a token the provider signed for another service", ["aud"]],
      ["a token that says another provider issued it", ["iss"]],
      ["a token that expired an hour ago", ["exp", "iat"]],
    ] as const;

    others.forEach(([what, apart]) => {
      const token = refused[what] ?? "";

      expect(signedByPublished(provider.jwks, token), what).toBe(true);
      expect(differing(good, claimsOf(token)), what).toEqual(apart);
    });

    // Past any allowance for a clock that is slow.
    expect(claimsOf(refused["a token that expired an hour ago"] ?? "").exp as number).toBeLessThan(
      Date.now() / 1000 - 30 * 60,
    );
  });

  it("makes keys of its own each time it is asked, so that one run's tokens are nothing to the next", () => {
    const another = standInProvider();

    expect(another.jwks).not.toBe(provider.jwks);
    expect(signedByPublished(another.jwks, provider.good)).toBe(false);
  });

  it("serves the keys on this machine alone, at the one path, until it is told to stop", async () => {
    const keys = await keysOnThisMachine(provider.jwks);

    try {
      const served = await fetch(keys.url);

      expect(keys.url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:\\d+${KEYS_PATH}$`));
      expect(served.status).toBe(200);
      expect(await served.text()).toBe(provider.jwks);
      expect((await fetch(keys.url.replace(KEYS_PATH, "/"))).status).toBe(404);
      expect((await fetch(keys.url, { method: "POST" })).status).toBe(404);
    } finally {
      keys.close();
    }

    await expect(fetch(keys.url)).rejects.toThrow();
  });
});
