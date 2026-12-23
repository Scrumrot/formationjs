import { generateKeyPairSync, randomBytes, sign as signWith } from "node:crypto";
import type { KeyObject } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { JWK, JWTPayload } from "jose";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { Caller } from "../src/app";
import { callerPath, createApp, grants, listable, memoryRepositories } from "../src/app";
import {
  authoritiesIn,
  identifyFrom,
  identifyWith,
  keysAt,
  keysBelieving,
  noMoreRefusals,
  presented,
  sayingOnce,
  unencryptedWarning,
} from "../src/auth";
import type { Settings } from "../src/auth";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";

// What this service believes about who is calling, checked with keys made
// here: a provider of its own for the length of a test, with no network in it.
// Every case signs a real token and hands it to the same function the server
// uses, so what is tested is the checking itself and not a stand-in for it.

const ISSUER = "https://sso.example.test/realms/app";
const AUDIENCE = "this-api";

type Signed = Readonly<{
  /** Who the token says issued it. */
  issuer?: string;
  audience?: string;
  /** Seconds from now. Negative for a token that has already expired, `null` for one that never says. */
  expiresIn?: number | null;
  claims?: JWTPayload;
  /**
   * What the token's header says it is (`typ`). Left out, the header says
   * nothing of that, and `null` or a number is a header that says it wrongly.
   */
  type?: unknown;
}>;

/** A provider for one test: its published keys, and a way to sign a token as it. */
const provider = async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const kid = "test-key";
  const published: JWK = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };

  return {
    published,
    keys: createLocalJWKSet({ keys: [published] }),
    sign: ({
      issuer = ISSUER,
      audience = AUDIENCE,
      expiresIn = 300,
      claims = { sub: "alice" },
      type,
    }: Signed = {}): Promise<string> => {
      const said = new SignJWT(claims)
        // The library types a `typ` as text. A provider can write anything.
        .setProtectedHeader({
          alg: "RS256",
          kid,
          ...(type === undefined ? {} : { typ: type as string }),
        })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt();

      return (
        expiresIn === null
          ? said
          : said.setExpirationTime(Math.floor(Date.now() / 1000) + expiresIn)
      ).sign(privateKey);
    },
  };
};

/**
 * Who a request with this `Authorization` header is taken to be. The roles
 * are read where a service that is told nothing reads them: this service's
 * own, under its audience.
 */
const callerOf = async (
  keys: Awaited<ReturnType<typeof provider>>["keys"],
  authorization: string | undefined,
  rolesClaim: readonly string[] = ["resource_access", AUDIENCE, "roles"],
  more: Pick<Settings, "tokenType" | "authorizedParties" | "refused"> = {},
): Promise<Caller> =>
  identifyWith({ issuer: ISSUER, audience: AUDIENCE, keys, rolesClaim, ...more })((name) =>
    name.toLowerCase() === "authorization" ? authorization : undefined,
  );

const ANONYMOUS: Caller = { kind: "anonymous" };

describe("who a request is taken to be from", () => {
  it("is whoever a token the provider signed says, with the roles it lists", async () => {
    const { keys, sign } = await provider();
    const token = await sign({
      claims: {
        sub: "alice",
        resource_access: { [AUDIENCE]: { roles: ["maintainer", "viewer"] } },
      },
    });

    expect(await callerOf(keys, `Bearer ${token}`)).toEqual({
      kind: "identified",
      subject: "alice",
      roles: ["maintainer", "viewer"],
    });
  });

  it("is someone with no roles when the token lists none where they are looked for", async () => {
    const { keys, sign } = await provider();

    expect(await callerOf(keys, `Bearer ${await sign()}`)).toEqual({
      kind: "identified",
      subject: "alice",
      roles: [],
    });
  });

  it("reads roles from wherever it is told they are, a list or names with spaces between", async () => {
    const { keys, sign } = await provider();
    const token = await sign({ claims: { sub: "alice", groups: ["a", "b"], scope: "read write" } });

    expect(await callerOf(keys, `Bearer ${token}`, ["groups"])).toMatchObject({
      roles: ["a", "b"],
    });
    expect(await callerOf(keys, `Bearer ${token}`, ["scope"])).toMatchObject({
      roles: ["read", "write"],
    });
  });

  // Every object answers to names nobody wrote in it, and to whatever
  // anything else in the process has put on all of them. Here something has:
  // a list of roles on every object there is, which is what an attack on a
  // library the project uses leaves behind (prototype pollution). A path that
  // went down by a name the token does not hold would find it in every token.
  it("gives no role that the token does not hold, though every object has been given one", async () => {
    const { keys, sign } = await provider();
    const token = await sign({ claims: { sub: "alice", resource_access: {} } });

    Object.defineProperty(Object.prototype, "everybodys", {
      value: ["admin"],
      configurable: true,
    });
    onTestFinished(() => {
      Reflect.deleteProperty(Object.prototype, "everybodys");
    });

    // The test is of something: the list is there, on the token's own claims too.
    expect(({} as Readonly<Record<string, unknown>>)["everybodys"]).toEqual(["admin"]);
    expect(
      await Promise.all(
        [["everybodys"], ["resource_access", "everybodys"]].map((path) =>
          callerOf(keys, `Bearer ${token}`, path),
        ),
      ),
    ).toEqual([
      { kind: "identified", subject: "alice", roles: [] },
      { kind: "identified", subject: "alice", roles: [] },
    ]);
  });

  // And the names the language gives every object lead to no role either.
  it.each([
    [["constructor", "name"]],
    [["__proto__"]],
    [["toString", "name"]],
    [["groups", "length"]],
    [["resource_access", "constructor", "name"]],
    [["resource_access", "hasOwnProperty", "name"]],
  ])("finds no roles at %j, which the token does not hold", async (path) => {
    const { keys, sign } = await provider();
    const token = await sign({
      claims: { sub: "alice", groups: ["a", "b"], resource_access: { [AUDIENCE]: {} } },
    });

    expect(await callerOf(keys, `Bearer ${token}`, path)).toEqual({
      kind: "identified",
      subject: "alice",
      roles: [],
    });
  });

  it("is nobody with no token, and with a header that is not a bearer token", async () => {
    const { keys, sign } = await provider();

    expect(await callerOf(keys, undefined)).toEqual(ANONYMOUS);
    expect(await callerOf(keys, "")).toEqual(ANONYMOUS);
    expect(await callerOf(keys, "Basic YWxpY2U6c2VjcmV0")).toEqual(ANONYMOUS);
    expect(await callerOf(keys, await sign())).toEqual(ANONYMOUS);
    expect(await callerOf(keys, "Bearer not-a-token")).toEqual(ANONYMOUS);
  });

  it("is nobody when the token has expired", async () => {
    const { keys, sign } = await provider();

    expect(await callerOf(keys, `Bearer ${await sign({ expiresIn: -60 })}`)).toEqual(ANONYMOUS);
  });

  it("is nobody when the token does not say when it expires", async () => {
    const { keys, sign } = await provider();

    // Signed by the provider, for this service, and good for ever: refused.
    expect(await callerOf(keys, `Bearer ${await sign({ expiresIn: null })}`)).toEqual(ANONYMOUS);
  });

  it("is nobody when the token was issued for another service, or by another provider", async () => {
    const { keys, sign } = await provider();

    expect(await callerOf(keys, `Bearer ${await sign({ audience: "another-api" })}`)).toEqual(
      ANONYMOUS,
    );
    expect(
      await callerOf(keys, `Bearer ${await sign({ issuer: "https://elsewhere.example.test" })}`),
    ).toEqual(ANONYMOUS);
  });

  it("is nobody when the token was signed with a key the provider does not publish", async () => {
    const trusted = await provider();
    const impostor = await provider();

    expect(await callerOf(trusted.keys, `Bearer ${await impostor.sign()}`)).toEqual(ANONYMOUS);
  });

  it("is nobody when the token has been changed since it was signed", async () => {
    const { keys, sign } = await provider();
    const [head = "", , signature = ""] = (await sign()).split(".");
    // The same token with what it says replaced: another name, and every role asked for.
    const forged = Buffer.from(
      JSON.stringify({
        sub: "mallory",
        iss: ISSUER,
        aud: AUDIENCE,
        exp: Math.floor(Date.now() / 1000) + 300,
        realm_access: { roles: ["maintainer"] },
      }),
    ).toString("base64url");

    expect(await callerOf(keys, `Bearer ${head}.${forged}.${signature}`)).toEqual(ANONYMOUS);
  });

  it("is nobody when the token is signed with nothing at all", async () => {
    const { keys } = await provider();
    const encode = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const unsigned = `${encode({ alg: "none" })}.${encode({
      sub: "mallory",
      iss: ISSUER,
      aud: AUDIENCE,
      exp: Math.floor(Date.now() / 1000) + 300,
    })}.`;

    expect(await callerOf(keys, `Bearer ${unsigned}`)).toEqual(ANONYMOUS);
  });

  it("is nobody when the token names nobody", async () => {
    const { keys, sign } = await provider();

    expect(await callerOf(keys, `Bearer ${await sign({ claims: {} })}`)).toEqual(ANONYMOUS);
  });

  it("fails, and does not answer as nobody, when the provider's keys could not be had", async () => {
    const { sign } = await provider();
    const unreachable = (): Promise<never> => Promise.reject(new Error("no route to the provider"));
    const identify = identifyWith({
      issuer: ISSUER,
      audience: AUDIENCE,
      keys: unreachable,
      rolesClaim: [],
    });
    const token = await sign();

    await expect(identify(() => `Bearer ${token}`)).rejects.toThrow("no route to the provider");
  });
});

// ---- A token for something else ------------------------------------------------
//
// The provider signs more than one kind of token with the same keys. The one
// an application is handed when somebody signs in to it (an ID token) is for
// that application, and is not permission to call anything. Each mark of one
// that `src/auth.ts` knows refuses it, and the caller is answered as with any
// token that will not do. The same table is in the Rust output's tests
// (`tests/auth.rs`), with the same sentences.

const REFUSED = "A token the provider signed was refused: ";
const NOT_THIS_KIND = (said: string): string =>
  `${REFUSED}its header says it is ${said} ("typ"), and this service is called with a token that says JWT or at+jwt there (with application/ before it or without), or says nothing. Any other kind is a token for something else.`;
const ASKED_OF_TYPE =
  "OIDC_TOKEN_TYPE takes only one that says at+jwt there (or application/at+jwt), as an access token does where the provider follows RFC 9068.";
const NOT_BEARER = (said: string): string =>
  `${REFUSED}it says it is ${said} (the "typ" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check.`;
const NOT_FOR_ACCESS = (said: string): string =>
  `${REFUSED}it says it is for ${said} (its "token_use"), and this service is called with a token that says access there, or says nothing. Amazon Cognito says id there for an ID token, and marks one in no other way.`;
const BOUND_TO_A_KEY = `${REFUSED}it carries "cnf", which binds a token to a key: it is good only with a proof that whoever sends it has that key (a DPoP proof, or the certificate the connection was made with). This service checks no such proof, and does not take a token that needs one as if it needed none.`;
const AN_ID_TOKENS = (claim: string): string =>
  `${REFUSED}it carries ${claim}, which OpenID Connect puts in an ID token and in nothing else. An ID token tells an application who signed in to it, and is not what a service is called with.`;
const NOT_AMONG = (said: string, claim: string): string =>
  `${REFUSED}it was issued to ${said} (its "${claim}"), which is not among OIDC_AUTHORIZED_PARTIES.`;
const ISSUED_TO_NOBODY = `${REFUSED}it does not say which client it was issued to (no "azp" and no "client_id"), and OIDC_AUTHORIZED_PARTIES takes only a token issued to one of the clients it lists.`;

describe("a token the provider signed for something else", () => {
  const ALICE: Caller = { kind: "identified", subject: "alice", roles: [] };

  /**
   * Who a token is taken to be from, and everything said of why it was
   * refused, by a service started with these settings.
   */
  const taken = async (
    signed: Signed,
    more: Pick<Settings, "tokenType" | "authorizedParties"> = {},
  ): Promise<Readonly<{ caller: Caller; said: readonly string[]; token: string }>> => {
    const { keys, sign } = await provider();
    const refused = vi.fn<(why: string) => void>();
    const token = await sign(signed);
    const caller = await callerOf(keys, `Bearer ${token}`, [], { ...more, refused });

    return { caller, said: refused.mock.calls.map(([why]) => why), token };
  };

  it.each([
    "JWT",
    "jwt",
    "Jwt",
    "at+jwt",
    "AT+JWT",
    "application/at+jwt",
    "Application/AT+jwt",
    // The same type as `JWT`, written whole: a `typ` may leave `application/`
    // off, and one with it there says no more (RFC 7515, section 4.1.9).
    "application/jwt",
    "APPLICATION/JWT",
  ])("takes one whose header says it is %s", async (type) => {
    expect(await taken({ type })).toMatchObject({ caller: ALICE, said: [] });
  });

  it("takes one whose header does not say what it is, which is most of them", async () => {
    expect(await taken({})).toMatchObject({ caller: ALICE, said: [] });
    // Said to be nothing is not said: the Rust output reads it that way.
    expect(await taken({ type: null })).toMatchObject({ caller: ALICE, said: [] });
  });

  it.each([
    "logout+jwt",
    "dpop+jwt",
    "id_token+jwt",
    "application/logout+jwt",
    // One `application/` is what a `typ` may leave off, and not two.
    "application/application/jwt",
    "application/",
    "text/jwt",
    "JWS",
    "at+jwt ",
    "",
  ])("is nobody when its header says it is %j, and says why", async (type) => {
    expect(await taken({ type })).toMatchObject({
      caller: ANONYMOUS,
      said: [NOT_THIS_KIND(`"${type}"`)],
    });
  });

  // What a refusal shows of what a token said: on one line, in the characters
  // a keyboard has, and no more than 64 of them. The same table, with the
  // same lines expected, is in the Rust output's tests.
  it.each([
    ["id+jwt", '"id+jwt"'],
    // A quote and a backslash, so that where the text ends cannot be forged.
    ['a"b\\c', '"a\\"b\\\\c"'],
    // Every way there is to end a line, and to turn the writing round.
    ["one\ntwo\rthree\tfour", '"one\\u000atwo\\u000dthree\\u0009four"'],
    [
      "\u0085\u2028\u2029\u202e\u007f\u009b\u001b[2J",
      '"\\u0085\\u2028\\u2029\\u202e\\u007f\\u009b\\u001b[2J"',
    ],
    // A letter that is not one of the 95, and a character that takes two.
    ["café \u{1f600}", '"caf\\u00e9 \\ud83d\\ude00"'],
    // Exactly as many as are shown, and one more.
    ["a".repeat(64), `"${"a".repeat(64)}"`],
    [`${"a".repeat(64)}b`, `"${"a".repeat(64)}" (and 1 more character)`],
    // A character that takes two, at the cut: the last one shown, whole.
    [`${"a".repeat(63)}\u{1f600}tail`, `"${"a".repeat(63)}\\ud83d\\ude00" (and 4 more characters)`],
    // And the first one left out, whole: it is one character more.
    [`${"a".repeat(64)}\u{1f600}`, `"${"a".repeat(64)}" (and 1 more character)`],
    ["x".repeat(300), `"${"x".repeat(64)}" (and 236 more characters)`],
  ])(
    "shows what a token said on one line, in plain characters, and no more than 64 of them: %j",
    (typ, shown) => {
      const checked = presented({ alg: "RS256", typ }, { sub: "alice" }, {});

      expect(checked).toEqual({ kind: "refused", why: NOT_THIS_KIND(shown) });
      // Whatever it said, the line is one line of plain characters.
      expect(checked).toMatchObject({ why: expect.stringMatching(/^[\x20-\x7e]*$/) });
    },
  );

  // A header the Rust output cannot read at all, which it takes for no token.
  it("is nobody, with nothing said, when its header's type is not text", async () => {
    expect(await taken({ type: 7 })).toMatchObject({ caller: ANONYMOUS, said: [] });
    expect(await taken({ type: ["JWT"] })).toMatchObject({ caller: ANONYMOUS, said: [] });
  });

  it("takes one that says it is Bearer among its claims, as Keycloak's do", async () => {
    expect(await taken({ claims: { sub: "alice", typ: "Bearer" } })).toMatchObject({
      caller: ALICE,
      said: [],
    });
  });

  it.each([
    ["ID", '"ID"'],
    ["Refresh", '"Refresh"'],
    ["Offline", '"Offline"'],
    // Good only with a proof of possession, which nothing here checks.
    ["DPoP", '"DPoP"'],
    // The provider's spelling, and no other.
    ["bearer", '"bearer"'],
    ["", '""'],
    [7, "something that is not text"],
    [null, "something that is not text"],
  ])("is nobody when it says it is %j among its claims, and says why", async (typ, said) => {
    expect(await taken({ claims: { sub: "alice", typ } })).toMatchObject({
      caller: ANONYMOUS,
      said: [NOT_BEARER(said)],
    });
  });

  it.each(["at_hash", "c_hash"])(
    "is nobody when it carries %s, which only an ID token does",
    async (claim) => {
      expect(
        await taken({ claims: { sub: "alice", [claim]: "LDktKdoQak3Pk0cnXxCltA" } }),
      ).toMatchObject({
        caller: ANONYMOUS,
        said: [AN_ID_TOKENS(claim)],
      });
      // There at all is the mark, whatever it holds.
      expect(await taken({ claims: { sub: "alice", [claim]: null } })).toMatchObject({
        caller: ANONYMOUS,
        said: [AN_ID_TOKENS(claim)],
      });
    },
  );

  // Amazon Cognito's ID token says what it is in one place, and nowhere else.
  it("takes one that says it is for access, as Amazon Cognito's do", async () => {
    expect(await taken({ claims: { sub: "alice", token_use: "access" } })).toMatchObject({
      caller: ALICE,
      said: [],
    });
  });

  it.each([
    ["id", '"id"'],
    // The provider's spelling, and no other.
    ["Access", '"Access"'],
    ["access ", '"access "'],
    ["", '""'],
    [7, "something that is not text"],
    [["access"], "something that is not text"],
    [null, "something that is not text"],
  ])("is nobody when it says it is for %j, and says why", async (use, said) => {
    expect(await taken({ claims: { sub: "alice", token_use: use } })).toMatchObject({
      caller: ANONYMOUS,
      said: [NOT_FOR_ACCESS(said)],
    });
  });

  // A token bound to a key is good only with a proof nothing here checks.
  it.each([
    // To the key a DPoP proof is signed with (RFC 9449).
    [{ jkt: "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" }],
    // To the certificate the connection was made with (RFC 8705).
    [{ "x5t#S256": "bwcK0esc3ACC3DB2Y5_lESsXE8o9ltc05O89jdN-dg2" }],
    [{}],
    ["anything"],
    // There at all is the mark, whatever it holds.
    [null],
  ])("is nobody when it is bound to a key (cnf of %j), and says why", async (cnf) => {
    expect(await taken({ claims: { sub: "alice", cnf } })).toMatchObject({
      caller: ANONYMOUS,
      said: [BOUND_TO_A_KEY],
    });
  });

  // An ID token as Keycloak signs one: more than one mark at once. It is
  // refused for the first, in the order the Rust output looks for them too.
  it("is nobody for an ID token as a provider signs one, and gives the first reason there is", async () => {
    const claims = { sub: "alice", typ: "ID", azp: "web-app", at_hash: "LDktKdoQak3Pk0cnXxCltA" };

    expect(await taken({ claims })).toMatchObject({
      caller: ANONYMOUS,
      said: [NOT_BEARER('"ID"')],
    });
    expect(await taken({ claims, type: "id+jwt" })).toMatchObject({
      caller: ANONYMOUS,
      said: [NOT_THIS_KIND('"id+jwt"')],
    });
  });

  // The marks among the claims, each before the next: what the token says it
  // is, what it says it is for, what only an ID token carries, and then what
  // binds it to a key. And only then whose it is.
  it("gives the reasons there are in one order, whose token it is last", () => {
    const every = { sub: "alice", typ: "ID", token_use: "id", at_hash: "x", cnf: {} };
    const without = (names: readonly string[]): unknown =>
      presented(
        { alg: "RS256" },
        Object.fromEntries(Object.entries(every).filter(([name]) => !names.includes(name))),
        { authorizedParties: ["web-app"] },
      );

    expect(without([])).toEqual({ kind: "refused", why: NOT_BEARER('"ID"') });
    expect(without(["typ"])).toEqual({ kind: "refused", why: NOT_FOR_ACCESS('"id"') });
    expect(without(["typ", "token_use"])).toEqual({
      kind: "refused",
      why: AN_ID_TOKENS("at_hash"),
    });
    expect(without(["typ", "token_use", "at_hash"])).toEqual({
      kind: "refused",
      why: BOUND_TO_A_KEY,
    });
    expect(without(["typ", "token_use", "at_hash", "cnf"])).toEqual({
      kind: "refused",
      why: ISSUED_TO_NOBODY,
    });
  });

  it("never says the token itself, or who it names", async () => {
    const { said, token } = await taken({
      claims: { sub: "alice", typ: "ID", azp: "web-app", at_hash: "x" },
      type: "id+jwt",
    });

    expect(said).toHaveLength(1);
    expect(said.join("\n")).not.toContain(token);
    expect(token.split(".").filter((part) => said.join("\n").includes(part))).toEqual([]);
    expect(said.join("\n")).not.toContain("alice");
  });

  describe("told to take only what says it is an access token (OIDC_TOKEN_TYPE)", () => {
    const strict = { tokenType: "at+jwt" } as const;

    it.each(["at+jwt", "AT+JWT", "application/at+jwt"])("takes one that says %s", async (type) => {
      expect(await taken({ type }, strict)).toMatchObject({ caller: ALICE, said: [] });
    });

    it("is nobody for one that says JWT, and for one that says nothing", async () => {
      expect(await taken({ type: "JWT" }, strict)).toMatchObject({
        caller: ANONYMOUS,
        said: [`${REFUSED}its header says it is "JWT" ("typ"), and ${ASKED_OF_TYPE}`],
      });
      expect(await taken({}, strict)).toMatchObject({
        caller: ANONYMOUS,
        said: [
          `${REFUSED}its header does not say what kind of token it is (no "typ"), and ${ASKED_OF_TYPE}`,
        ],
      });
    });

    // The marks of an ID token still refuse one that says it is an access token.
    it("still refuses what an access token never carries", async () => {
      expect(
        await taken({ type: "at+jwt", claims: { sub: "alice", at_hash: "x" } }, strict),
      ).toMatchObject({ caller: ANONYMOUS, said: [AN_ID_TOKENS("at_hash")] });
    });
  });

  describe("told whose tokens to take (OIDC_AUTHORIZED_PARTIES)", () => {
    const listed = { authorizedParties: ["web-app", "cli"] } as const;

    it("takes one issued to a client on the list, by its azp or by its client_id where it has no azp", async () => {
      expect(await taken({ claims: { sub: "alice", azp: "cli" } }, listed)).toMatchObject({
        caller: ALICE,
        said: [],
      });
      expect(await taken({ claims: { sub: "alice", client_id: "web-app" } }, listed)).toMatchObject(
        {
          caller: ALICE,
          said: [],
        },
      );
    });

    it("is nobody for one issued to a client that is not on it", async () => {
      expect(await taken({ claims: { sub: "alice", azp: "another" } }, listed)).toMatchObject({
        caller: ANONYMOUS,
        said: [NOT_AMONG('"another"', "azp")],
      });
      expect(await taken({ claims: { sub: "alice", client_id: "another" } }, listed)).toMatchObject(
        {
          caller: ANONYMOUS,
          said: [NOT_AMONG('"another"', "client_id")],
        },
      );
      // As it is written: a list of names is not matched loosely.
      expect(await taken({ claims: { sub: "alice", azp: "Web-App" } }, listed)).toMatchObject({
        caller: ANONYMOUS,
        said: [NOT_AMONG('"Web-App"', "azp")],
      });
    });

    // The azp is the one held to. A client_id beside it does not let it in.
    it("goes by the azp where there is one, whatever the client_id says", async () => {
      expect(
        await taken({ claims: { sub: "alice", azp: "another", client_id: "web-app" } }, listed),
      ).toMatchObject({ caller: ANONYMOUS, said: [NOT_AMONG('"another"', "azp")] });
      expect(
        await taken({ claims: { sub: "alice", azp: ["web-app"], client_id: "web-app" } }, listed),
      ).toMatchObject({
        caller: ANONYMOUS,
        said: [NOT_AMONG("something that is not text", "azp")],
      });
    });

    it("is nobody for one that does not say which client it was issued to", async () => {
      expect(await taken({}, listed)).toMatchObject({
        caller: ANONYMOUS,
        said: [ISSUED_TO_NOBODY],
      });
    });

    it("takes a token issued to any client when it is told nothing", async () => {
      expect(await taken({ claims: { sub: "alice", azp: "another" } })).toMatchObject({
        caller: ALICE,
        said: [],
      });
    });
  });

  // What looks at a header and claims, asked with no keys and no token.
  it("says the same of a header and claims handed to it directly", () => {
    expect(presented({ alg: "RS256", typ: "JWT" }, { sub: "alice", typ: "Bearer" }, {})).toEqual({
      kind: "taken",
    });
    expect(presented({ alg: "RS256" }, { sub: "alice", c_hash: "x" }, {})).toEqual({
      kind: "refused",
      why: AN_ID_TOKENS("c_hash"),
    });
  });

  describe("why one was refused, where the server's remarks go", () => {
    it("is said once for each reason, and not again", () => {
      const said = vi.fn<(line: string) => void>();
      const refused = sayingOnce(said);

      refused(NOT_BEARER('"ID"'));
      refused(NOT_BEARER('"ID"'));
      refused(AN_ID_TOKENS("at_hash"));
      refused(NOT_BEARER('"ID"'));

      expect(said.mock.calls).toEqual([[NOT_BEARER('"ID"')], [AN_ID_TOKENS("at_hash")]]);
    });

    // Whoever holds one signed token can send it for ever, and can hold many.
    it("stops after twenty reasons, says so once, and says nothing after", () => {
      const said = vi.fn<(line: string) => void>();
      const refused = sayingOnce(said);
      const reasons = Array.from({ length: 30 }, (_, index) =>
        NOT_AMONG(`"client-${index}"`, "azp"),
      );

      reasons.forEach(refused);
      reasons.forEach(refused);

      expect(said.mock.calls.map(([line]) => line)).toEqual([
        ...reasons.slice(0, 20),
        "Tokens the provider signed have been refused for 20 different reasons since this server started, and each was said once. Others are still refused, and are no longer shown.",
      ]);
      expect(noMoreRefusals(20)).toBe(said.mock.calls.at(-1)?.[0]);
    });
  });
});

/**
 * A provider's keys at an address on this machine, for one test: what a
 * service started from its settings fetches them from.
 */
const publishedAt = async (keys: readonly JWK[]): Promise<string> => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ keys }));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );

  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/certs`;
};

// ---- Started from its settings ---------------------------------------------------
//
// Everything above hands the checker its settings already read. These start
// it the way the server does, from the environment, with the provider's keys
// published at an address on this machine: what is tested is what the
// settings come to mean, and what a setting left out comes to mean.

describe("a service started from its settings", () => {
  // A name with dots and slashes in it, as an audience that is an address
  // has: one name to go down by, and not five.
  const AN_ADDRESS = "https://tasks.example.test/api";

  const started = async (
    environment: Readonly<Record<string, string>>,
    say: (line: string) => void = () => {},
  ) => {
    const { published, sign } = await provider();
    const identify = identifyFrom(
      {
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AN_ADDRESS,
        OIDC_JWKS_URL: await publishedAt([published]),
        ...environment,
      },
      say,
    );

    return {
      caller: async (claims: JWTPayload, type?: string): Promise<Caller | undefined> => {
        const token = await sign({
          audience: AN_ADDRESS,
          claims,
          ...(type === undefined ? {} : { type }),
        });

        return identify?.((name) => (name === "authorization" ? `Bearer ${token}` : undefined));
      },
    };
  };

  const ROLES = {
    sub: "alice",
    realm_access: { roles: ["of-the-realm"] },
    resource_access: {
      [AN_ADDRESS]: { roles: ["maintainer"] },
      "another-api": { roles: ["of-another-service"] },
    },
  };

  it("reads the roles a caller has at this service, and no others, when it is told nothing", async () => {
    const { caller } = await started({});

    expect(await caller(ROLES)).toEqual({
      kind: "identified",
      subject: "alice",
      roles: ["maintainer"],
    });
    // A role held in the realm, or at another service, is not one held here.
    expect(await caller({ sub: "alice", realm_access: { roles: ["maintainer"] } })).toEqual({
      kind: "identified",
      subject: "alice",
      roles: [],
    });
  });

  it("reads them from the realm when OIDC_ROLES_CLAIM says so, as it once did unasked", async () => {
    const { caller } = await started({ OIDC_ROLES_CLAIM: "realm_access.roles" });

    expect(await caller(ROLES)).toMatchObject({ roles: ["of-the-realm"] });
  });

  it("reads OIDC_ROLES_CLAIM as a dotted path, and an empty one as nobody having set it", async () => {
    expect(
      await (
        await started({ OIDC_ROLES_CLAIM: "resource_access.another-api.roles" })
      ).caller(ROLES),
    ).toMatchObject({ roles: ["of-another-service"] });
    expect(await (await started({ OIDC_ROLES_CLAIM: " " })).caller(ROLES)).toMatchObject({
      roles: ["maintainer"],
    });
    // Each dot is a step down, so a claim whose own name has one is out of
    // its reach: said in src/auth.ts, and held to here.
    expect(
      await (
        await started({ OIDC_ROLES_CLAIM: "https://tasks.example.test/roles" })
      ).caller({
        sub: "alice",
        "https://tasks.example.test/roles": ["maintainer"],
      }),
    ).toMatchObject({ roles: [] });
  });

  it("refuses an ID token, and says why once where the server's remarks go", async () => {
    const said = vi.fn<(line: string) => void>();
    const { caller } = await started({}, said);
    const signedIn = { sub: "alice", typ: "ID", azp: "web-app", at_hash: "x" };

    expect(await caller(signedIn)).toEqual(ANONYMOUS);
    expect(await caller(signedIn)).toEqual(ANONYMOUS);
    expect(said.mock.calls).toEqual([[NOT_BEARER('"ID"')]]);
  });

  it("takes only what says it is an access token when OIDC_TOKEN_TYPE is at+jwt", async () => {
    const said = vi.fn<(line: string) => void>();
    const { caller } = await started({ OIDC_TOKEN_TYPE: " at+jwt\n" }, said);

    expect(await caller({ sub: "alice" }, "at+jwt")).toMatchObject({ subject: "alice" });
    expect(await caller({ sub: "alice" }, "JWT")).toEqual(ANONYMOUS);
    expect(said.mock.calls).toEqual([
      [`${REFUSED}its header says it is "JWT" ("typ"), and ${ASKED_OF_TYPE}`],
    ]);
  });

  it("takes only tokens issued to the clients OIDC_AUTHORIZED_PARTIES lists", async () => {
    const said = vi.fn<(line: string) => void>();
    const { caller } = await started({ OIDC_AUTHORIZED_PARTIES: " web-app , cli\n" }, said);

    expect(await caller({ sub: "alice", azp: "cli" })).toMatchObject({ subject: "alice" });
    expect(await caller({ sub: "alice", azp: "another" })).toEqual(ANONYMOUS);
    expect(await caller({ sub: "alice" })).toEqual(ANONYMOUS);
    expect(said.mock.calls).toEqual([[NOT_AMONG('"another"', "azp")], [ISSUED_TO_NOBODY]]);
  });
});

describe("the settings the server starts with", () => {
  const told = (more: Readonly<Record<string, string>>) => () =>
    identifyFrom({
      OIDC_ISSUER: ISSUER,
      OIDC_AUDIENCE: AUDIENCE,
      OIDC_JWKS_URL: `${ISSUER}/protocol/openid-connect/certs`,
      ...more,
    });

  it.each(["JWT", "at+JWT", "application/at+jwt", "true", "access"])(
    "does not start when OIDC_TOKEN_TYPE is %s, and says the one thing it can hold",
    (type) => {
      expect(told({ OIDC_TOKEN_TYPE: type })).toThrow(
        new Error(
          `OIDC_TOKEN_TYPE can hold one thing, at+jwt: with it, a token is taken only when its header says it is an access token ("typ" of at+jwt or application/at+jwt, RFC 9068), which the provider has to be set to issue. Set it to at+jwt, or remove it and a token whose header says JWT or says nothing is taken as well. It is: ${type}`,
        ),
      );
    },
  );

  it("starts with OIDC_TOKEN_TYPE of at+jwt, and with it there and empty", () => {
    expect(told({ OIDC_TOKEN_TYPE: "at+jwt" })()).toBeTypeOf("function");
    expect(told({ OIDC_TOKEN_TYPE: " " })()).toBeTypeOf("function");
  });

  it.each([",", "web-app,", ",web-app", "web-app,,cli", "web-app, ,cli", " , "])(
    "does not start when OIDC_AUTHORIZED_PARTIES is %j, which has an entry with nothing in it",
    (parties) => {
      expect(told({ OIDC_AUTHORIZED_PARTIES: parties })).toThrow(
        new Error(
          `OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it. With the setting, a token is taken only when it was issued to one of those clients ("azp", or "client_id" where it has no "azp"), and a list with a gap in it is not the list somebody meant. Write each client id with one comma between, or remove the setting. It is: ${parties.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "")}`,
        ),
      );
    },
  );

  it("starts with OIDC_AUTHORIZED_PARTIES naming clients, and with it there and empty", () => {
    expect(told({ OIDC_AUTHORIZED_PARTIES: "web-app" })()).toBeTypeOf("function");
    expect(told({ OIDC_AUTHORIZED_PARTIES: "web-app, cli" })()).toBeTypeOf("function");
    expect(told({ OIDC_AUTHORIZED_PARTIES: "" })()).toBeTypeOf("function");
  });

  // In the order the Rust output reads them, so that a service with several
  // settings wrong is told of the same one by both.
  it("says what is missing first, then the token's type, then the clients, then a file of authorities it cannot read, then the keys' address, then a file with no authority in it", () => {
    const wrong = {
      OIDC_TOKEN_TYPE: "JWT",
      OIDC_AUTHORIZED_PARTIES: ",",
      OIDC_JWKS_URL: "not an address",
      OIDC_CA_FILE: "/nowhere/authorities.pem",
    };
    const unheld = {
      ...wrong,
      OIDC_TOKEN_TYPE: "",
      OIDC_AUTHORIZED_PARTIES: "",
      OIDC_CA_FILE: fileHolding("no authority"),
    };

    expect(told({ ...wrong, OIDC_ISSUER: "" })).toThrow("told how: OIDC_ISSUER is not set");
    expect(told(wrong)).toThrow("OIDC_TOKEN_TYPE can hold one thing");
    expect(told({ ...wrong, OIDC_TOKEN_TYPE: "" })).toThrow("OIDC_AUTHORIZED_PARTIES is a list");
    expect(told({ ...wrong, OIDC_TOKEN_TYPE: "", OIDC_AUTHORIZED_PARTIES: "" })).toThrow(
      "OIDC_CA_FILE names /nowhere/authorities.pem, which cannot be read",
    );
    // A file that can be read is looked into only once the address is one.
    expect(told(unheld)).toThrow("OIDC_JWKS_URL is not an address");
    expect(told({ ...unheld, OIDC_JWKS_URL: `${ISSUER}/certs` })).toThrow(
      "OIDC_CA_FILE holds no certificate",
    );
  });

  it("names every setting that is missing, and does not start without them", () => {
    expect(() => identifyFrom({})).toThrow("OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL are not set");
    expect(() =>
      identifyFrom({ OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: "" }),
    ).toThrow("OIDC_JWKS_URL is not set");
  });

  it("gives a way to identify callers once it has all three", () => {
    expect(
      identifyFrom({
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: `${ISSUER}/protocol/openid-connect/certs`,
      }),
    ).toBeTypeOf("function");
  });

  // One that is there with nothing in it but spaces is one nobody set.
  it("counts a setting of nothing but spaces as missing", () => {
    expect(() =>
      identifyFrom({ OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: " " }),
    ).toThrow("told how: OIDC_JWKS_URL is not set");
  });

  const startedWith = (address: string) => () =>
    identifyFrom({ OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: address });

  it("does not start with an address that is not one", () => {
    expect(startedWith("sso.example.test/certs")).toThrow(
      "OIDC_JWKS_URL is not an address: sso.example.test/certs",
    );
    // An address with its scheme left off reads as one, with the host for a
    // scheme. And keys are not fetched by anything but HTTP.
    expect(startedWith("sso.example.test:8443/certs")).toThrow(
      "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: sso.example.test:8443/certs",
    );
    expect(startedWith("ftp://sso.example.test/certs")).toThrow(
      "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: ftp://sso.example.test/certs",
    );
  });

  // The keys are the whole of what is believed. Fetched unencrypted, they are
  // whoever's is on the way.
  it("does not start when the keys would come unencrypted from another machine, and says why", () => {
    expect(startedWith("http://sso.example.test/certs")).toThrow(
      "OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: http://sso.example.test/certs",
    );
  });

  it("starts with an http:// address on this machine, as a provider run beside the service has", () => {
    expect(startedWith("http://localhost:8080/certs")()).toBeTypeOf("function");
    expect(startedWith(" http://127.0.0.1:8080/certs ")()).toBeTypeOf("function");
    expect(startedWith("http://[::1]:8080/certs")()).toBeTypeOf("function");
  });

  // A provider in the next container, which has no certificate: said on
  // purpose, by naming its host a second time, and warned about every time.
  describe("told that a development provider's keys come unencrypted", () => {
    const KEYCLOAK = "http://keycloak:8080/realms/app/protocol/openid-connect/certs";
    const told = (address: string, unencrypted: string, say: (line: string) => void) =>
      identifyFrom(
        {
          OIDC_ISSUER: ISSUER,
          OIDC_AUDIENCE: AUDIENCE,
          OIDC_JWKS_URL: address,
          OIDC_JWKS_UNENCRYPTED: unencrypted,
        },
        say,
      );

    it("starts, and warns each time it does, naming the host and what is given up", () => {
      const said = vi.fn<(line: string) => void>();

      expect(told(KEYCLOAK, "keycloak:8080", said)).toBeTypeOf("function");
      expect(told(KEYCLOAK, " keycloak:8080\n", said)).toBeTypeOf("function");
      expect(said.mock.calls).toEqual([
        [
          "OIDC_JWKS_UNENCRYPTED is in use: the identity provider's keys are fetched from keycloak:8080 over plain http://. Whoever is on the network between this service and keycloak:8080 can answer with keys of their own and sign tokens this service believes, and nothing would show it. This is for a provider run for development, and for nothing else.",
        ],
        [unencryptedWarning("keycloak:8080")],
      ]);
    });

    it("warns on the server's own output, unless handed somewhere else", () => {
      const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

      onTestFinished(() => warned.mockRestore());
      identifyFrom({
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: KEYCLOAK,
        OIDC_JWKS_UNENCRYPTED: "keycloak:8080",
      });

      expect(warned.mock.calls).toEqual([[unencryptedWarning("keycloak:8080")]]);
    });

    it("says nothing when it starts with nothing given up", () => {
      const said = vi.fn<(line: string) => void>();

      told(`${ISSUER}/protocol/openid-connect/certs`, "", said);
      told("http://localhost:8080/certs", " ", said);

      expect(said).not.toHaveBeenCalled();
    });

    // Not a switch: anything that is not the host, as the address has it.
    it.each(["true", "1", "yes", "keycloak", "keycloak:8081", "KEYCLOAK:8080", "*"])(
      "does not start when what it is told is %s and not the host",
      (unencrypted) => {
        const said = vi.fn<(line: string) => void>();

        expect(() => told(KEYCLOAK, unencrypted, said)).toThrow(
          new Error(
            `OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It has to be that host exactly as the address writes it, port included: what stands between http:// and the next slash. It is ${unencrypted}, and the address is: ${KEYCLOAK}`,
          ),
        );
        expect(said).not.toHaveBeenCalled();
      },
    );

    // The address changed and the setting came along: it stops, as it would
    // have with no setting at all.
    it("does not start once the address points at another host", () => {
      expect(() => told("http://sso.example.test:8080/certs", "keycloak:8080", () => {})).toThrow(
        "OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL.",
      );
    });

    // Left behind where nothing is given up, it is waiting for the day the
    // address changes.
    it.each([`${ISSUER}/protocol/openid-connect/certs`, "http://localhost:8080/certs"])(
      "does not start when it is set and %s needs no such thing",
      (address) => {
        expect(() => told(address, "keycloak:8080", () => {})).toThrow(
          new Error(
            "OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine: its keys come over https://, or from this machine, and nothing is given up. The setting is for a provider run for development and for nothing else, and one left behind is one waiting for the address to change. Remove it. It is: keycloak:8080",
          ),
        );
      },
    );

    it("still does not start with an address that is not one, whatever it is told", () => {
      expect(() => told("keycloak:8080/certs", "keycloak:8080", () => {})).toThrow(
        "OIDC_JWKS_URL is not an address keys can be fetched from.",
      );
    });
  });

  // The Rust output reads a setting with the spaces, tabs and line ends
  // around it let go and no other character, and so does this.
  it("counts a no-break space as something a setting holds, and a line end as nothing", () => {
    expect(startedWith("\thttps://sso.example.test/certs\r\n")()).toBeTypeOf("function");
    expect(startedWith("\u00a0https://sso.example.test/certs")).toThrow(
      "OIDC_JWKS_URL is not an address",
    );
    expect(() =>
      identifyFrom({ OIDC_ISSUER: "\n", OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: ISSUER }),
    ).toThrow("told how: OIDC_ISSUER is not set");
  });
});

describe("where the provider's keys may be fetched from", () => {
  const taken = (address: string): boolean => keysAt(address).kind === "taken";

  it("is anywhere over HTTPS", () => {
    expect(taken("https://sso.example.test/certs")).toBe(true);
    expect(taken("https://10.0.0.7:8443/certs")).toBe(true);
    expect(taken("HTTPS://sso.example.test/certs")).toBe(true);
  });

  it("is this machine and nowhere else over plain HTTP", () => {
    const here: readonly string[] = [
      "http://localhost/certs",
      "http://localhost:8080/certs",
      "http://LOCALHOST:8080/certs",
      "http://127.0.0.1:8080/certs",
      // All of 127.0.0.0/8 is this machine, however the number is written.
      "http://127.8.9.10/certs",
      "http://127.1/certs",
      "http://[::1]:8080/certs",
    ];
    const elsewhere: readonly string[] = [
      "http://sso.example.test/certs",
      "http://10.0.0.7:8080/certs",
      "http://192.168.1.5/certs",
      "http://128.0.0.1/certs",
      "http://0.0.0.0:8080/certs",
      "http://[::]/certs",
      "http://[fe80::1]/certs",
      // An address inside the cluster is another machine like any other.
      "http://keycloak.identity.svc.cluster.local:8080/certs",
      "http://keycloak:8080/certs",
      // Names that only look like this machine's.
      "http://localhost.example.test/certs",
      "http://app.localhost/certs",
      "http://127.0.0.1.example.test/certs",
      // This machine named as the user of somewhere else.
      "http://localhost@sso.example.test/certs",
      "http://127.0.0.1:80@sso.example.test/certs",
    ];

    expect(here.filter((address) => !taken(address))).toEqual([]);
    expect(elsewhere.filter(taken)).toEqual([]);
  });

  it("says why of every address it refuses, with the address as it was written", () => {
    expect(keysAt("http://10.0.0.7:8080/certs")).toEqual({
      kind: "refused",
      why: "OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: http://10.0.0.7:8080/certs",
    });
    expect(keysAt("not an address")).toEqual({
      kind: "refused",
      why: "OIDC_JWKS_URL is not an address: not an address",
    });
    expect(keysAt("file:///etc/keys.json")).toEqual({
      kind: "refused",
      why: "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: file:///etc/keys.json",
    });
  });

  // The one way round, for a provider run for development: its host, said
  // again. The same table is in the Rust output's tests (`tests/auth.rs`).
  describe("unencrypted from another machine, on purpose", () => {
    const MISMATCH = (unencrypted: string, written: string): string =>
      `OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It has to be that host exactly as the address writes it, port included: what stands between http:// and the next slash. It is ${unencrypted}, and the address is: ${written}`;
    const LEFTOVER = (unencrypted: string): string =>
      `OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine: its keys come over https://, or from this machine, and nothing is given up. The setting is for a provider run for development and for nothing else, and one left behind is one waiting for the address to change. Remove it. It is: ${unencrypted}`;

    it.each([
      ["http://keycloak:8080/certs", "keycloak:8080"],
      ["http://keycloak/certs", "keycloak"],
      ["http://keycloak", "keycloak"],
      ["http://keycloak:8080?realm=app", "keycloak:8080"],
      ["http://keycloak:8080#keys", "keycloak:8080"],
      ["http://10.0.0.7:8080/certs", "10.0.0.7:8080"],
      ["http://[fe80::1]:8080/certs", "[fe80::1]:8080"],
      // As the address writes it: its case, and a port it need not have said.
      ["http://Keycloak:8080/certs", "Keycloak:8080"],
      ["http://keycloak:80/certs", "keycloak:80"],
      ["HTTP://keycloak:8080/certs", "keycloak:8080"],
    ])("takes %s when told %s, and says which host", (written, unencrypted) => {
      expect(keysAt(written, unencrypted)).toMatchObject({ kind: "taken", unencrypted });
    });

    it.each([
      ["http://keycloak:8080/certs", "true"],
      ["http://keycloak:8080/certs", "keycloak"],
      ["http://keycloak:8080/certs", "keycloak:8080/"],
      ["http://keycloak:8080/certs", "http://keycloak:8080"],
      ["http://keycloak:8080/certs", "KEYCLOAK:8080"],
      ["http://Keycloak:8080/certs", "keycloak:8080"],
      // The port the address did not say is not part of how it writes its host.
      ["http://keycloak/certs", "keycloak:80"],
      ["http://keycloak:80/certs", "keycloak"],
      ["http://sso.example.test/certs", "keycloak:8080"],
      // Somebody else's host, with this one for a user's name.
      ["http://keycloak:8080@sso.example.test/certs", "keycloak:8080"],
      ["http://keycloak:8080@sso.example.test/certs", "sso.example.test"],
      ["http://keycloak:8080@sso.example.test/certs", "keycloak:8080@sso.example.test"],
      // A backslash ends a host to the reader of addresses, and not to the eye.
      ["http://keycloak:8080\\@sso.example.test/certs", "keycloak:8080\\@sso.example.test"],
      ["http://keycloak:8080\\certs", "keycloak:8080"],
      // Two slashes are what an address is written with here.
      ["http:/keycloak:8080/certs", "keycloak:8080"],
      ["http:keycloak:8080/certs", "keycloak:8080"],
    ])("refuses %s when told %s", (written, unencrypted) => {
      expect(keysAt(written, unencrypted)).toEqual({
        kind: "refused",
        why: MISMATCH(unencrypted, written),
      });
    });

    it.each([
      "https://sso.example.test/certs",
      "https://keycloak:8080/certs",
      "http://localhost:8080/certs",
      "http://127.0.0.1:8080/certs",
      "http://[::1]:8080/certs",
    ])("refuses the setting itself for %s, which gives nothing up", (written) => {
      expect(keysAt(written, "keycloak:8080")).toEqual({
        kind: "refused",
        why: LEFTOVER("keycloak:8080"),
      });
      // Even naming that address's own host.
      expect(keysAt(written, "localhost:8080")).toEqual({
        kind: "refused",
        why: LEFTOVER("localhost:8080"),
      });
    });

    it("says the address is not one before anything about the setting", () => {
      expect(keysAt("not an address", "keycloak:8080")).toEqual({
        kind: "refused",
        why: "OIDC_JWKS_URL is not an address: not an address",
      });
      expect(keysAt("ftp://keycloak:8080/certs", "keycloak:8080")).toEqual({
        kind: "refused",
        why: "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: ftp://keycloak:8080/certs",
      });
    });

    it("takes nothing unencrypted that it was not told to", () => {
      expect(keysAt("https://sso.example.test/certs")).toEqual({
        kind: "taken",
        url: new URL("https://sso.example.test/certs"),
      });
      expect(keysAt("http://keycloak:8080/certs", "")).toMatchObject({ kind: "refused" });
    });
  });

  it("hands on the address it took", () => {
    const answer = keysAt("http://127.0.0.1:8080/realms/app/certs");

    expect(answer.kind === "taken" ? answer.url.href : answer.why).toBe(
      "http://127.0.0.1:8080/realms/app/certs",
    );
  });
});

// ---- A provider behind an authority of its own ---------------------------------
//
// A provider inside an organisation answers with a certificate the
// organisation's own authority signed, which no public list holds. The
// service fetches such a provider's keys only once it is told which authority
// to believe (`OIDC_CA_FILE`), and then believes that one in place of the
// public ones, for that fetch and for nothing else.
//
// So these need an authority, and a certificate it signed for a server on
// this machine. Both are made here, for the length of a run, and neither is
// kept in a file: a certificate kept in this folder would come with its
// private key, in every project there is, and would stop being good on a
// date. Node makes keys and signs with them, and has nothing that writes a
// certificate, so the few fields of one are written out below (X.509, as
// DER). What reads them is what reads a real provider's: Node's own TLS,
// which takes nothing that is not well made. No program is asked to make
// them (`openssl`), which a machine these tests run on may not have.

/** One value as DER writes it: what kind it is, how long it is, and what it holds. */
const der = (kind: number, ...held: readonly Uint8Array[]): Buffer => {
  const body = Buffer.concat(held);
  // A length under 128 is one byte. A longer one says first how many bytes
  // it is written in, and nothing here comes to more than two.
  const length =
    body.length < 0x80
      ? [body.length]
      : body.length < 0x100
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 0xff];

  return Buffer.concat([Buffer.from([kind, ...length]), body]);
};

const sequence = (...held: readonly Uint8Array[]): Buffer => der(0x30, ...held);

/** The name of a field, by its number as the standards give it, already encoded. */
const field = (encoded: string): Buffer => der(0x06, Buffer.from(encoded, "hex"));

/** Who a certificate is, or who signed it: one name, a common name (2.5.4.3). */
const called = (name: string): Buffer =>
  sequence(der(0x31, sequence(field("550403"), der(0x0c, Buffer.from(name)))));

/** A moment, as a certificate writes one that is before 2050: to the second, in UTC. */
const moment = (date: Date): Buffer =>
  der(0x17, Buffer.from(`${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));

/** How every certificate here is signed: ECDSA with SHA-256 (1.2.840.10045.4.3.2). */
const SIGNED_WITH = sequence(field("2a8648ce3d040302"));

const YES = der(0x01, Buffer.from([0xff]));

/** One extension: its name, whether a reader must understand it, and what it says. */
const extension = (name: string, critical: boolean, said: Buffer): Buffer =>
  sequence(field(name), ...(critical ? [YES] : []), der(0x04, said));

/** That a certificate is an authority's, and may sign others (basicConstraints, 2.5.29.19). */
const AN_AUTHORITY = extension("551d13", true, sequence(YES));

/** The address a certificate is for (subjectAltName, 2.5.29.17), as four numbers. */
const forAddress = (address: readonly number[]): Buffer =>
  extension("551d11", false, sequence(der(0x87, Buffer.from(address))));

const DAY = 24 * 60 * 60 * 1000;

/**
 * A certificate, as PEM: this key is this name's, says whoever holds
 * `signedBy`, from yesterday until tomorrow.
 */
const certificate = (
  said: Readonly<{
    subject: string;
    issuer: string;
    key: KeyObject;
    signedBy: KeyObject;
    extensions: readonly Buffer[];
  }>,
): string => {
  const body = sequence(
    // Version 3, which is the one that has extensions.
    der(0xa0, der(0x02, Buffer.from([2]))),
    // A number of its own. The 1 in front keeps it above zero.
    der(0x02, Buffer.from([1]), randomBytes(8)),
    SIGNED_WITH,
    called(said.issuer),
    sequence(moment(new Date(Date.now() - DAY)), moment(new Date(Date.now() + DAY))),
    called(said.subject),
    said.key.export({ type: "spki", format: "der" }),
    der(0xa3, sequence(...said.extensions)),
  );
  const whole = sequence(
    body,
    SIGNED_WITH,
    der(0x03, Buffer.from([0]), signWith("sha256", body, said.signedBy)),
  );

  return `-----BEGIN CERTIFICATE-----\n${whole.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END CERTIFICATE-----\n`;
};

type Authority = Readonly<{
  name: string;
  /** Its certificate, signed by itself: what `OIDC_CA_FILE` holds. */
  pem: string;
  /** The key it signs with, which never leaves this file. */
  signs: KeyObject;
}>;

const authorityCalled = (name: string): Authority => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });

  return {
    name,
    signs: privateKey,
    pem: certificate({
      subject: name,
      issuer: name,
      key: publicKey,
      signedBy: privateKey,
      extensions: [AN_AUTHORITY],
    }),
  };
};

/** What an HTTPS server is started with: its certificate, and the key that goes with it. */
type Certified = Readonly<{ cert: string; key: string }>;

/** A server's certificate for an address, signed by an authority, and the server's key. */
const certifiedFor = (address: readonly number[], by: Authority): Certified => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });

  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    cert: certificate({
      subject: "a provider made for a test",
      issuer: by.name,
      key: publicKey,
      signedBy: by.signs,
      extensions: [forAddress(address)],
    }),
  };
};

/** The organisation's own authority, as far as these tests go, and one that is somebody else's. */
const AUTHORITY = authorityCalled("An authority made for a test");
const ANOTHER = authorityCalled("Another authority made for a test");

const THIS_MACHINE = [127, 0, 0, 1];

/** A file holding this text, for one test, in a folder of its own that goes when the test does. */
const fileHolding = (held: string): string => {
  const folder = mkdtempSync(join(tmpdir(), "authorities-"));

  onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(join(folder, "authorities.pem"), held);

  return join(folder, "authorities.pem");
};

/** An HTTPS server on this machine, for one test, and the address its keys would be at. */
const servedOver = async (certified: Certified, answer: RequestListener): Promise<string> => {
  const server = createSecureServer(certified, answer);

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        // With whatever is still connected: some of these never answer.
        server.closeAllConnections();
      }),
  );

  return `https://127.0.0.1:${(server.address() as AddressInfo).port}/certs`;
};

describe("the keys of a provider whose certificate an authority of its own signed", () => {
  /**
   * A service started from its settings, with its provider's keys behind a
   * certificate (`AUTHORITY`'s, for this machine, unless another is handed
   * in) and answered as `answer` says (with the keys, unless it says
   * otherwise). `caller` is who a token the provider signed is taken for,
   * and `answered` is what the provider was asked.
   */
  const behind = async (
    environment: Readonly<Record<string, string>>,
    {
      certified = certifiedFor(THIS_MACHINE, AUTHORITY),
      answer,
    }: Readonly<{ certified?: Certified; answer?: RequestListener }> = {},
  ) => {
    const { published, sign } = await provider();
    const answered = vi.fn<RequestListener>(
      answer ??
        ((_request, response) => {
          response
            .writeHead(200, { "content-type": "application/json" })
            .end(JSON.stringify({ keys: [published] }));
        }),
    );
    const identify = identifyFrom(
      {
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: await servedOver(certified, answered),
        ...environment,
      },
      () => {},
    );

    return {
      answered,
      caller: async (): Promise<Caller | undefined> => {
        const token = await sign();

        return identify?.((name) => (name === "authorization" ? `Bearer ${token}` : undefined));
      },
    };
  };

  const ALICE: Caller = { kind: "identified", subject: "alice", roles: [] };

  // The fault is not the token's, so the caller is not told they were
  // refused: the request fails, as it does with the provider out of reach.
  // What it fails with is the connection's own word for a certificate nobody
  // it believes has signed.
  it("are not fetched while nobody has named the authority, and the caller is failed and not refused", async () => {
    const { caller, answered } = await behind({});

    await expect(caller()).rejects.toMatchObject({
      cause: { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" },
    });
    expect(answered).not.toHaveBeenCalled();
  });

  it("are fetched once OIDC_CA_FILE names the authority, and once for two tokens", async () => {
    const { caller, answered } = await behind({ OIDC_CA_FILE: fileHolding(AUTHORITY.pem) });

    expect(await caller()).toEqual(ALICE);
    expect(await caller()).toEqual(ALICE);
    // Kept, as the library keeps what its own way of fetching brings.
    expect(answered).toHaveBeenCalledTimes(1);
  });

  // An authority that is good for something else is not good for this.
  // That the file stands in place of the public authorities, and is not one
  // more list beside them, is what Node says of `ca` and is not shown
  // here: no public list holds either of these two, so this would pass
  // either way.
  it("are not fetched when the file names another authority", async () => {
    const { caller, answered } = await behind({ OIDC_CA_FILE: fileHolding(ANOTHER.pem) });

    await expect(caller()).rejects.toMatchObject({ code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
    expect(answered).not.toHaveBeenCalled();
  });

  it("are fetched when the authority is one of several in the file, with their names between", async () => {
    const { caller } = await behind({
      OIDC_CA_FILE: fileHolding(
        `# Somebody else's\n${ANOTHER.pem}\n# The organisation's own\n${AUTHORITY.pem}`,
      ),
    });

    expect(await caller()).toEqual(ALICE);
  });

  // The authority vouches for a certificate, and the certificate is for an
  // address. One the authority signed for another address is another
  // server's, whoever is holding it.
  it("are not fetched from a server whose certificate is for another address", async () => {
    const { caller, answered } = await behind(
      { OIDC_CA_FILE: fileHolding(AUTHORITY.pem) },
      { certified: certifiedFor([127, 0, 0, 2], AUTHORITY) },
    );

    await expect(caller()).rejects.toMatchObject({ code: "ERR_TLS_CERT_ALTNAME_INVALID" });
    expect(answered).not.toHaveBeenCalled();
  });

  // What the library's own way of fetching refuses, this way still does.
  it("are not looked for where an answer sends the request", async () => {
    const { caller, answered } = await behind(
      { OIDC_CA_FILE: fileHolding(AUTHORITY.pem) },
      {
        answer: (request, response) => {
          response.writeHead(302, { location: `${request.url ?? ""}-moved` }).end();
        },
      },
    );

    await expect(caller()).rejects.toThrow("Expected 200 OK");
    expect(answered).toHaveBeenCalledTimes(1);
  });

  it("are given up on when the answer is longer than any set of keys", async () => {
    const { caller } = await behind(
      { OIDC_CA_FILE: fileHolding(AUTHORITY.pem) },
      {
        answer: (_request, response) => {
          response.writeHead(200).end(Buffer.alloc(2 * 1024 * 1024, " "));
        },
      },
    );

    await expect(caller()).rejects.toThrow(
      "it answered with more than 1048576 bytes, which is no set of keys",
    );
  });

  // The library hands its own clock to whatever fetches for it, set to five
  // seconds. Asked here with one set to a moment, so that what is held is
  // that the clock is obeyed, for the whole of an answer, and is failed with
  // the clock's own reason: the library knows a timeout by it.
  it.each<[string, RequestListener]>([
    ["never answers", () => {}],
    [
      "starts to answer and does not finish",
      (_request, response) => {
        response.writeHead(200).write('{ "keys": [');
      },
    ],
  ])("are given up on when the provider %s in the time allowed", async (_how, answer) => {
    const url = await servedOver(certifiedFor(THIS_MACHINE, AUTHORITY), answer);

    await expect(
      keysBelieving([AUTHORITY.pem])(url, {
        headers: new Headers(),
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(300),
      }),
    ).rejects.toMatchObject({ name: "TimeoutError" });
  });

  // Keys from this machine come over plain HTTP, with no certificate for an
  // authority to have signed. The file is still read, so that one that is
  // wrong is found when the server starts and not on the day the address
  // changes.
  it("come from this machine over plain HTTP as they did, with a file that is not used for them", async () => {
    const { published, sign } = await provider();
    const told = async (file: string) =>
      identifyFrom({
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: await publishedAt([published]),
        OIDC_CA_FILE: file,
      });
    const identify = await told(fileHolding(ANOTHER.pem));
    const token = await sign();

    expect(await identify?.(() => `Bearer ${token}`)).toEqual(ALICE);
    await expect(told(fileHolding("no authority"))).rejects.toThrow(
      "OIDC_CA_FILE holds no certificate",
    );
  });

  describe("named in a file (OIDC_CA_FILE)", () => {
    const told = (more: Readonly<Record<string, string>>) => () =>
      identifyFrom({
        OIDC_ISSUER: ISSUER,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: `${ISSUER}/protocol/openid-connect/certs`,
        ...more,
      });
    const NO_CERTIFICATE = new Error("OIDC_CA_FILE holds no certificate that can be read as PEM.");
    /** The right first and last lines, around letters that are no certificate. */
    const DAMAGED = AUTHORITY.pem.replace(
      /\n[^-]+\n-----END/,
      "\nbm90IGEgY2VydGlmaWNhdGU=\n-----END",
    );

    it("start the server when the file holds one, and when the setting is there and empty", () => {
      expect(told({ OIDC_CA_FILE: fileHolding(AUTHORITY.pem) })()).toBeTypeOf("function");
      expect(told({ OIDC_CA_FILE: ` ${fileHolding(AUTHORITY.pem)}\n` })()).toBeTypeOf("function");
      expect(told({ OIDC_CA_FILE: " " })()).toBeTypeOf("function");
    });

    // The Rust output says both in the same words, up to what the system
    // said of the file.
    it("do not, when the file cannot be read, and say which file", () => {
      expect(told({ OIDC_CA_FILE: "no-such-file.pem" })).toThrow(
        /^OIDC_CA_FILE names no-such-file\.pem, which cannot be read \(.+\)\.$/,
      );
      // A folder is there, and is not a file.
      expect(told({ OIDC_CA_FILE: tmpdir() })).toThrow("which cannot be read (");
    });

    it.each([
      ["nothing", ""],
      ["something that is not PEM", '{ "name": "a project" }\n'],
      [
        "a key and no certificate",
        generateKeyPairSync("ec", { namedCurve: "P-256" })
          .privateKey.export({ type: "pkcs8", format: "pem" })
          .toString(),
      ],
      ["a certificate that cannot be read", DAMAGED],
      ["one that can be read and one that cannot", `${AUTHORITY.pem}${DAMAGED}`],
    ])("do not, when the file holds %s", (_what, held) => {
      expect(told({ OIDC_CA_FILE: fileHolding(held) })).toThrow(NO_CERTIFICATE);
      expect(authoritiesIn(held)).toEqual({ kind: "refused", why: NO_CERTIFICATE.message });
    });

    it("are every certificate in the file, in the order they stand", () => {
      expect(authoritiesIn(`one\n${AUTHORITY.pem}two\n${ANOTHER.pem}`)).toEqual({
        kind: "taken",
        certificates: [AUTHORITY.pem.trimEnd(), ANOTHER.pem.trimEnd()],
      });
    });

    // A server that stops over its authorities has not started fetching
    // keys unencrypted, and does not warn that it has.
    it("stop the server before it warns of anything", () => {
      const said = vi.fn<(line: string) => void>();

      expect(() =>
        identifyFrom(
          {
            OIDC_ISSUER: ISSUER,
            OIDC_AUDIENCE: AUDIENCE,
            OIDC_JWKS_URL: "http://keycloak:8080/certs",
            OIDC_JWKS_UNENCRYPTED: "keycloak:8080",
            OIDC_CA_FILE: fileHolding("no authority"),
          },
          said,
        ),
      ).toThrow(NO_CERTIFICATE);
      expect(said).not.toHaveBeenCalled();
    });
  });
});

// ---- Over a socket ------------------------------------------------------------
//
// Everything above hands this file's function a way to read a header. In a
// running server that way is the app's own, made by its routes out of the
// web framework, and one thing about it is this file's business: a request
// with two `Authorization` headers. Something in front that adds a token
// beside the caller's own, where it should have written over it, hands on
// two, and a framework left to itself reads the first: the caller's. The app
// reads a header that arrives twice as one that did not arrive. So the app is
// started and asked over a socket, with the header lines written out one by
// one: `fetch` would join two into one before they left.

type Answer = Readonly<{ status: number; body: unknown }>;

/**
 * Starts the app behind this file's way of identifying callers, for one test,
 * and returns a way to ask it with header lines exactly as given (a name, its
 * value, the next name), and a token of somebody the app would let in.
 */
const withTokens = async (): Promise<
  Readonly<{
    ask: (path: string, lines: readonly string[]) => Promise<Answer>;
    token: string;
    /** A token the same provider signed for an application, about the same caller. */
    idToken: string;
  }>
> => {
  const { keys, sign } = await provider();
  const identify = identifyWith({ issuer: ISSUER, audience: AUDIENCE, keys, rolesClaim: [] });
  // No record is kept of what these ask: left out, the app would print each entry.
  const service = await listen(
    createApp(memoryRepositories(), undefined, identify, () => {}),
    LOCAL,
  );

  onTestFinished(() => service.close());

  return {
    token: await sign(),
    idToken: await sign({ claims: { sub: "alice", typ: "ID", at_hash: "LDktKdoQak3Pk0cnXxCltA" } }),
    ask: (path, lines) =>
      new Promise<Answer>((resolve, reject) => {
        request(
          {
            host: "127.0.0.1",
            port: service.port,
            path,
            agent: false,
            // Given as lines, nothing is added to them: the one header a
            // server will not do without is written here.
            headers: ["Host", `127.0.0.1:${service.port}`, ...lines],
          },
          (response) => {
            text(response).then(
              (body) =>
                resolve({ status: response.statusCode ?? 0, body: JSON.parse(body) as unknown }),
              reject,
            );
          },
        )
          .once("error", reject)
          .end();
      }),
  };
};

/**
 * A list handed to whoever is signed in and to nobody else, where the project
 * has one. Not one that takes a role: the callers here hold none, and would be
 * refused it for that.
 */
const guarded = listable.find((resource) => grants[resource]?.list === "signed-in");

// For as long as the service asks who is calling. A project whose config
// stops asking (`"auth": "none"`) has an app that reads no header.
describe.runIf(callerPath !== undefined)("a token, over a socket", () => {
  it("is whoever the token names, sent once", async () => {
    const { ask, token } = await withTokens();

    expect(await ask(callerPath ?? "", ["Authorization", `Bearer ${token}`])).toEqual({
      status: 200,
      body: { kind: "identified", subject: "alice", roles: [] },
    });
  });

  it.each([
    ["a token of the caller's own before it", "Authorization", "Bearer theirs"],
    ["the same token again", "Authorization", undefined],
    ["another under a name cased another way", "AUTHORIZATION", "Bearer theirs"],
    ["the same again under a name in small letters", "authorization", undefined],
  ] as const)("is nobody when the token arrives with %s", async (_what, name, other) => {
    const { ask, token } = await withTokens();
    const good = `Bearer ${token}`;

    expect(await ask(callerPath ?? "", [name, other ?? good, "Authorization", good])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
    // And the other way round: neither place makes one of them the one to read.
    expect(await ask(callerPath ?? "", ["Authorization", good, name, other ?? good])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
  });

  // Answered as with any token that will not do: the caller is not told that
  // this one was signed, or what is wrong with it.
  it("is nobody when the token is one the provider signed for an application", async () => {
    const { ask, idToken } = await withTokens();

    expect(await ask(callerPath ?? "", ["Authorization", `Bearer ${idToken}`])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
  });

  it.skipIf(guarded === undefined)(
    "is refused what is not open to anyone with an ID token, as with a token that is not one",
    async () => {
      const { ask, idToken } = await withTokens();
      const refused = { status: 401, body: { error: "unauthenticated" } };

      expect(await ask(`/${guarded ?? ""}`, ["Authorization", `Bearer ${idToken}`])).toEqual(
        refused,
      );
      expect(await ask(`/${guarded ?? ""}`, ["Authorization", "Bearer not-a-token"])).toEqual(
        refused,
      );
    },
  );

  it.skipIf(guarded === undefined)(
    "is refused what is not open to anyone when the token arrives twice, and let in when once",
    async () => {
      const { ask, token } = await withTokens();
      const good = ["Authorization", `Bearer ${token}`];

      expect((await ask(`/${guarded ?? ""}`, good)).status).toBe(200);
      expect(await ask(`/${guarded ?? ""}`, [...good, ...good])).toEqual({
        status: 401,
        body: { error: "unauthenticated" },
      });
      expect(await ask(`/${guarded ?? ""}`, ["authorization", "Bearer theirs", ...good])).toEqual({
        status: 401,
        body: { error: "unauthenticated" },
      });
    },
  );
});
