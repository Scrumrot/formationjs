import { X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { request } from "node:https";

import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import type {
  FetchImplementation,
  JWTHeaderParameters,
  JWTPayload,
  JWTVerifyGetKey,
  RemoteJWKSetOptions,
} from "jose";

import type { Caller, Identify } from "./app";

// How this service finds out who is calling: every request carries a token
// signed by an identity provider (OpenID Connect), and this file checks it.
//
// The service never sees a password, a session or a smart card. Signing in is
// the provider's business, whatever it takes there (a certificate on a card, a
// second factor). What reaches this service is the provider's signed statement
// of who that was, and all this file decides is whether to believe it:
//
//   - it was signed by one of the provider's own keys (`OIDC_JWKS_URL`)
//   - the provider is the one this service trusts (`OIDC_ISSUER`)
//   - it was issued for this service and not for another (`OIDC_AUDIENCE`)
//   - it has not expired
//   - it is a token for calling a service with, as far as a token says what
//     it is (see `presented` below)
//
// That last one is about the other token a provider signs. When somebody
// signs in to an application, the provider hands the application an ID token:
// its statement to that application of who signed in. It is signed by the
// same keys, and it is not permission to call anything. A service that took
// one would be called by whoever an application showed it to. A service can
// only go by what a token says of itself, and no one mark is on every
// provider's ID token. These are the marks this file knows, and each refuses
// a token here, always:
//
//   - a header that says it is some other kind of token (`typ`)
//   - Keycloak's own word for what a token is, among its claims (`typ`): it
//     writes `Bearer` in a token for calling a service, `ID` in an ID token,
//     and `DPoP` in one that is good only with a proof this service does not
//     check
//   - Amazon Cognito's word for the same, among its claims (`token_use`): it
//     writes `access` in a token for calling a service and `id` in an ID
//     token, and marks its ID token in no other way
//   - `at_hash` or `c_hash`, which OpenID Connect defines for an ID token
//     and for nothing else
//
// And one mark that is not an ID token's: `cnf`, which binds a token to a
// key. Such a token is good only with a proof that its holder has the key (a
// DPoP proof, the certificate a connection was made with). This service
// checks no such proof, so it does not take the token as one that is good by
// itself.
//
// A provider may sign an ID token that carries none of those. What refuses
// that one is `OIDC_AUDIENCE`: an ID token is meant for the application
// that asked for it, and names that application's client id in `aud`. So
// the name this service goes by at the provider has to be its own, and never
// the client id an application signs people in with. Two settings close what
// is left, where the provider allows: `OIDC_TOKEN_TYPE` and
// `OIDC_AUTHORIZED_PARTIES`, below.
//
// Nothing here closes the case where the provider knows the application and
// the service as one thing (one app registration in Entra ID that is both):
// its ID token names this service in `aud`, says `JWT` in its header, and
// carries none of the marks. Register the service on its own there.
//
// Who may do what once a caller is known is not decided here. It is in
// formation.config.json, as each resource's "access", and is enforced by the
// generated handlers (`src/resources/<name>/handlers.ts`).
//
// The settings, read from the environment when the server starts:
//
//   OIDC_ISSUER       required. The provider, exactly as its tokens name it in
//                     `iss`. For Keycloak: https://<host>/realms/<realm>
//   OIDC_AUDIENCE     required. Who a token must be meant for (`aud`): the name
//                     this service goes by at the provider. A name of its
//                     own: not the client id an application signs people in
//                     with, whose ID tokens carry that id as their `aud`.
//   OIDC_JWKS_URL     required. Where the provider publishes its signing keys,
//                     which is an https:// address. For Keycloak:
//                     <issuer>/protocol/openid-connect/certs
//                     An http:// address is taken for a provider on this
//                     machine and for no other (`localhost`, `127.0.0.1`,
//                     `[::1]`), while the service is being written. With one
//                     anywhere else the server does not start: keys that
//                     come unencrypted are keys whoever is on the way can
//                     replace with their own. See `keysAt` below.
//   OIDC_JWKS_UNENCRYPTED
//                     optional, and for development only. The host of an
//                     http:// `OIDC_JWKS_URL` on another machine, exactly as
//                     that address writes it, port included
//                     (`keycloak:8080`), to say that keys are to be fetched
//                     from there unencrypted on purpose: a provider run in
//                     the next container, which has no certificate. The
//                     server warns every time it starts with it. Anything
//                     else in it, or it set when nothing is given up, and
//                     the server does not start. See `keysAt`.
//   OIDC_ROLES_CLAIM  optional. Where in a token the caller's roles are, as a
//                     dotted path. Left unset, they are the roles a caller
//                     has at this service and nowhere else: `roles`, under
//                     the name `OIDC_AUDIENCE` holds, under
//                     `resource_access`, which is where Keycloak puts the
//                     roles of one client. The name is taken whole, dots and
//                     slashes included.
//                     A realm's roles (`realm_access.roles`) are not read
//                     unless this says so. They are every service's at once:
//                     a role somebody was given there for another service
//                     is the same word here. It was the default once, and a
//                     project that goes by it keeps it by setting
//                     OIDC_ROLES_CLAIM=realm_access.roles.
//                     A dotted path cannot name a claim whose own name has
//                     a dot in it (`https://example.com/roles`): each dot
//                     is read as a step down.
//   OIDC_TOKEN_TYPE   optional. `at+jwt`, and nothing else. With it, a token
//                     is taken only when its header says it is an access
//                     token (`typ` of `at+jwt` or `application/at+jwt`, RFC
//                     9068), and one that says `JWT` or nothing is refused.
//                     It closes the door on an ID token for good, and it is
//                     for a provider that issues such tokens: set against
//                     one that does not, every caller is refused. With
//                     anything else in it the server does not start.
//   OIDC_AUTHORIZED_PARTIES
//                     optional. The client ids whose tokens are taken, with
//                     commas between. With it, a token is taken only when it
//                     was issued to one of them: its `azp`, or its
//                     `client_id` where it has no `azp`. One that names
//                     neither is refused. With an entry that is empty the
//                     server does not start.
//   OIDC_CA_FILE      optional. A file of the authorities, as PEM, one after
//                     another, whose word is taken for the provider's own
//                     certificate when its keys are fetched over HTTPS. Left
//                     unset, it is the authorities Node believes: the public
//                     ones it ships with. Set, it is the ones in the file
//                     and no others: a provider inside an organisation is
//                     vouched for by the organisation's own authority, which
//                     no public list holds. It is believed for that one
//                     fetch, and for nothing else this process connects to.
//                     With a file that cannot be read, or one that holds no
//                     certificate, the server does not start. See
//                     `keysBelieving` below.
//
// The keys' address is asked for, and not looked up from the issuer's own
// discovery document. Whose keys this service believes is the whole of what it
// trusts, so it is written down where it is deployed and can be read there.

export type Settings = Readonly<{
  issuer: string;
  audience: string;
  /** The provider's keys, or a way to get the one a token was signed with. */
  keys: JWTVerifyGetKey;
  /** Where in a token the roles are, as the names to go down by. */
  rolesClaim: readonly string[];
  /**
   * `at+jwt` where only a token whose header says it is an access token is
   * taken (`OIDC_TOKEN_TYPE`). Left out, one that says `JWT` or nothing is too.
   */
  tokenType?: "at+jwt";
  /**
   * The clients a token has to have been issued to (`OIDC_AUTHORIZED_PARTIES`).
   * Left out, a token issued to any client is taken.
   */
  authorizedParties?: readonly string[];
  /**
   * Where the reason goes when a token the provider signed is refused for
   * what it is (`presented`). Never the token. Left out, nothing is said,
   * which is for a test of who a token identifies.
   */
  refused?: (why: string) => void;
}>;

/**
 * The signatures accepted: the ones made with a private key the provider
 * keeps to itself. The family that signs and checks with one shared secret
 * (`HS256`) is left out on purpose. A service that accepted it could be handed
 * a token signed with something it publishes.
 *
 * The last three are ML-DSA, the signature NIST standardized against a
 * quantum computer (FIPS 204). Which one a token is signed with is the
 * provider's choice, and no provider has to use them. They are listed so that
 * one which moves to them is believed without a change here, on a Node whose
 * WebCrypto has them. On one that has not, such a token is refused like any
 * other this service cannot check.
 */
const ALGORITHMS: readonly string[] = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
  "ES512",
  "EdDSA",
  "ML-DSA-44",
  "ML-DSA-65",
  "ML-DSA-87",
];

/**
 * How far this machine's clock and the provider's may disagree, in seconds,
 * before a token counts as expired or as not yet valid.
 */
const CLOCK_TOLERANCE_SECONDS = 5;

const ANONYMOUS: Caller = { kind: "anonymous" };

/**
 * What the library says of a token that does not hold: expired, signed by a
 * key the provider does not publish, meant for somebody else, not a token at
 * all. Each is the caller's to fix, and is answered as nobody.
 *
 * Anything else it raises is not about the token. The provider's keys could
 * not be fetched, or what came back was not keys. That is rethrown, and the
 * request fails as it would with the database down: a caller with a good
 * token must not be told it was refused because this service could not check.
 */
const TOKEN_AT_FAULT: readonly string[] = [
  "ERR_JWT_EXPIRED",
  "ERR_JWT_INVALID",
  "ERR_JWT_CLAIM_VALIDATION_FAILED",
  "ERR_JWS_INVALID",
  "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
  "ERR_JOSE_ALG_NOT_ALLOWED",
  "ERR_JOSE_NOT_SUPPORTED",
  "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
];

const tokenAtFault = (cause: unknown): boolean =>
  typeof cause === "object" &&
  cause !== null &&
  "code" in cause &&
  typeof cause.code === "string" &&
  TOKEN_AT_FAULT.includes(cause.code);

/**
 * The token out of an `Authorization: Bearer <token>` header, or `undefined`
 * when it is not one. The spaces and tabs at the header's ends are let go,
 * and nothing else is: `trim()` would also take off a no-break space, which
 * the Rust output of this file does not, and the two must not take one
 * request for two people. (The generated routes hand over no header with
 * such a character in it to begin with.)
 */
const bearerOf = (authorization: string | undefined): string | undefined =>
  /^Bearer +([^ ]+)$/i.exec(
    (authorization ?? "").replace(/^[ \t]+/, "").replace(/([^ \t])[ \t]+$/, "$1"),
  )?.[1];

/**
 * What a token holds at a path, going down by one name at a time.
 *
 * Only by what the token itself holds under that name (`Object.hasOwn`).
 * Every object here also answers to names nobody wrote in it: the ones the
 * language gives every object (`constructor`, `toString`, `__proto__`), and
 * any that something else in this process put on all of them. What the
 * language gives leads to no role as it happens, since none of it is a list
 * or a text. A list put on every object by a library, or by an attack on one
 * (prototype pollution), would be a role every caller has. A name the token
 * does not hold is nothing, on purpose and not by the luck of what was found
 * there.
 */
const at = (payload: JWTPayload, path: readonly string[]): unknown =>
  path.reduce<unknown>(
    (held, name) =>
      typeof held === "object" && held !== null && !Array.isArray(held) && Object.hasOwn(held, name)
        ? (held as Readonly<Record<string, unknown>>)[name]
        : undefined,
    payload,
  );

/**
 * The roles a token says its holder has. A list of names is read as it is,
 * and a single text as names with spaces between, which is how a token spells
 * its `scope`. Anything else is no roles: a caller is never given a role this
 * could not read.
 */
const rolesIn = (payload: JWTPayload, path: readonly string[]): readonly string[] => {
  const held = at(payload, path);

  return Array.isArray(held)
    ? held.filter((role): role is string => typeof role === "string")
    : typeof held === "string"
      ? held.split(" ").filter((role) => role !== "")
      : [];
};

/**
 * Whether a token the provider signed is one to call this service with, or
 * why it is not.
 */
export type Presented = Readonly<{ kind: "taken" }> | Readonly<{ kind: "refused"; why: string }>;

/** What a header says of a token that is for calling a service with (RFC 9068). */
const ACCESS_TOKEN_TYPE = "at+jwt";

/** And what one says that does not tell: every token is a JWT. */
const TOKEN_TYPES: readonly string[] = ["jwt", ACCESS_TOKEN_TYPE];

/**
 * A header's `typ` as it is compared: a media type, read the way RFC 7515
 * (section 4.1.9) says one is written there. Its letters count whatever
 * their case, and a `typ` may leave `application/` off the front, so `JWT`
 * and `application/jwt` are one type and are compared as `jwt`.
 *
 * One `application/` is taken off and no more, and only the letters A to Z
 * are lowered, which is how the Rust output of this file does both.
 * `toLowerCase()` lowers letters outside ASCII as well. None of them comes
 * out as a letter of the names above, so the two would agree today, and this
 * way they do not depend on that staying so.
 */
const kindOf = (typ: string): string => {
  const lowered = typ.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

  return lowered.startsWith("application/") ? lowered.slice("application/".length) : lowered;
};

/** How much of what a token said a line of the log shows, in characters. */
const SHOWN_AT_MOST = 64;

/**
 * One character of what a token said, as a line of the log writes it. The
 * characters a keyboard has (space to `~`) as they are, with a backslash
 * before a quote and before a backslash. Every other one as its number:
 * `\u` and four digits, twice for a character that takes two (an emoji).
 *
 * What a token says is whatever somebody put in it, and it is written to
 * where the server's remarks go. A line end in it would start a second line
 * that reads as the server's own, and there are more of those than `\n`
 * (U+0085, U+2028). A character that turns the writing round (U+202E), or
 * one that moves a terminal's cursor, would have the line read as something
 * it does not say. None of them reaches the output this way.
 */
const written = (character: string): string =>
  character === '"' || character === "\\"
    ? `\\${character}`
    : /^[\x20-\x7e]$/.test(character)
      ? character
      : character
          .split("")
          .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
          .join("");

/**
 * Text a token said, as a line of the log shows it: between quotes, on one
 * line (`written`), and its first `SHOWN_AT_MOST` characters at most, with
 * how many more there were. A token can say something as long as a request
 * may be, and a line of the log is for reading.
 *
 * A character is counted as Unicode counts one (a code point), not as this
 * language stores it: an emoji is one, is kept or left out whole, and is
 * written as its two numbers. The Rust output counts the same way, so the
 * two write the same line.
 */
const quoted = (said: string): string => {
  const characters = Array.from(said);
  const more = characters.length - SHOWN_AT_MOST;
  const text = `"${characters.slice(0, SHOWN_AT_MOST).map(written).join("")}"`;

  return more > 0 ? `${text} (and ${more} more ${more === 1 ? "character" : "characters"})` : text;
};

/**
 * Something a token said, as a line of the log shows it. Anything that is
 * not text is not shown: the two outputs of this file would write a number
 * two ways.
 */
const shown = (said: unknown): string =>
  typeof said === "string" ? quoted(said) : "something that is not text";

const refusedFor = (why: string): Presented => ({
  kind: "refused",
  why: `A token the provider signed was refused: ${why}`,
});

/** What the header's kind has to be where `OIDC_TOKEN_TYPE` says, in a refusal's words. */
const ASKED_OF_TYPE =
  "OIDC_TOKEN_TYPE takes only one that says at+jwt there (or application/at+jwt), as an access token does where the provider follows RFC 9068.";

/**
 * Whether a token is one to call this service with: each mark this file
 * knows of a token that is for something else, looked for one after another,
 * and the first one found is why it is refused.
 *
 * It is asked only of a token that has already held: signed by the provider,
 * for this service, not expired. So the reason it gives is about a token the
 * provider really issued, which is what makes it worth writing down, and
 * nobody without such a token can make the server write anything.
 *
 * The header first, then the claims, then the settings that ask for more.
 * The order is the Rust output's, so that a token with two things wrong is
 * refused for the same one by both.
 *
 * That the two outputs of this file treat a token alike holds for any token
 * a provider issues in practice, and not for every token one could sign. The
 * two read a token's JSON with two libraries, and the Rust one will not read
 * some that this one will: a header member that is not the kind of value
 * that member holds (a `cty` that is a number), a name written twice in one
 * object, a number too large to be one, half of a character that takes two.
 * Such a token is nobody there, whatever it would be here. Neither is fooled
 * by one: it takes the provider's own key to sign it.
 *
 * Exported so a test can ask it about a header and claims with no keys.
 */
export const presented = (
  header: Readonly<Record<string, unknown>>,
  payload: Readonly<Record<string, unknown>>,
  settings: Pick<Settings, "tokenType" | "authorizedParties">,
): Presented => {
  const kind = typeof header["typ"] === "string" ? kindOf(header["typ"]) : undefined;

  // A header that says the token is some other kind: an ID token and a logout
  // token say so where the provider marks them, and neither is `JWT`.
  if (kind !== undefined && !TOKEN_TYPES.includes(kind)) {
    return refusedFor(
      `its header says it is ${shown(header["typ"])} ("typ"), and this service is called with a token that says JWT or at+jwt there (with application/ before it or without), or says nothing. Any other kind is a token for something else.`,
    );
  }

  if (settings.tokenType === "at+jwt" && kind !== ACCESS_TOKEN_TYPE) {
    return refusedFor(
      kind === undefined
        ? `its header does not say what kind of token it is (no "typ"), and ${ASKED_OF_TYPE}`
        : `its header says it is ${shown(header["typ"])} ("typ"), and ${ASKED_OF_TYPE}`,
    );
  }

  // Keycloak's own word, among the claims. Exactly `Bearer`: it is the
  // provider's spelling that is held to, and not a media type to compare.
  if (Object.hasOwn(payload, "typ") && payload["typ"] !== "Bearer") {
    return refusedFor(
      `it says it is ${shown(payload["typ"])} (the "typ" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check.`,
    );
  }

  // Amazon Cognito's own word, among the claims, and the one mark its ID
  // token has: no `typ` in the header or among the claims, and no `at_hash`.
  // Its access token names no audience unless one was asked for, so the name
  // a service is most easily given there is the application's client id,
  // which is the audience of the ID token. This is what refuses that one.
  if (Object.hasOwn(payload, "token_use") && payload["token_use"] !== "access") {
    return refusedFor(
      `it says it is for ${shown(payload["token_use"])} (its "token_use"), and this service is called with a token that says access there, or says nothing. Amazon Cognito says id there for an ID token, and marks one in no other way.`,
    );
  }

  // There at all, whatever it holds: the claim is the mark.
  const hash = ["at_hash", "c_hash"].find((name) => Object.hasOwn(payload, name));

  if (hash !== undefined) {
    return refusedFor(
      `it carries ${hash}, which OpenID Connect puts in an ID token and in nothing else. An ID token tells an application who signed in to it, and is not what a service is called with.`,
    );
  }

  // Bound to a key (RFC 7800), by whatever is in it: the thumbprint of a key
  // a DPoP proof is signed with (`jkt`), or of the certificate the connection
  // has to have been made with (`x5t#S256`). It is the provider saying the
  // token is not enough by itself. Nothing here checks the rest, so taking it
  // would make a token that was stolen as good as one that was not, which is
  // what binding it was for.
  if (Object.hasOwn(payload, "cnf")) {
    return refusedFor(
      'it carries "cnf", which binds a token to a key: it is good only with a proof that whoever sends it has that key (a DPoP proof, or the certificate the connection was made with). This service checks no such proof, and does not take a token that needs one as if it needed none.',
    );
  }

  if (settings.authorizedParties === undefined) return { kind: "taken" };

  // `azp` where the token has one, and `client_id` only where it has none:
  // a token that names two clients is held to the first, and is not let in
  // by whichever of them happens to be on the list.
  const claim = ["azp", "client_id"].find((name) => Object.hasOwn(payload, name));

  if (claim === undefined) {
    return refusedFor(
      'it does not say which client it was issued to (no "azp" and no "client_id"), and OIDC_AUTHORIZED_PARTIES takes only a token issued to one of the clients it lists.',
    );
  }

  const party = payload[claim];

  return typeof party === "string" && settings.authorizedParties.includes(party)
    ? { kind: "taken" }
    : refusedFor(
        `it was issued to ${shown(party)} (its "${claim}"), which is not among OIDC_AUTHORIZED_PARTIES.`,
      );
};

/** How many reasons the server says it refused a signed token for, in one run. */
const REFUSALS_SHOWN = 20;

/** What it says in place of the next one, once, and then nothing. */
export const noMoreRefusals = (shown: number): string =>
  `Tokens the provider signed have been refused for ${shown} different reasons since this server started, and each was said once. Others are still refused, and are no longer shown.`;

/**
 * A way of saying why a signed token was refused that cannot be made to say
 * it without end. Whoever holds one such token (an application's user holds
 * their own ID token) sets it off with every request they care to send. So
 * each reason is said once, and after `most` of them one line says the rest
 * will not be, which is all a request can then add to the output. What it is
 * for needs no more than that: whoever runs the service is looking for why
 * a caller who signed in is told they did not, the first time it happens.
 *
 * A reason is the whole line, with what the token said in it, so a second
 * client that is not on the list is a second line and the same client again
 * is none.
 *
 * This is the one thing in the file that changes after it is made: the
 * reasons already said are remembered here, in a set that is added to and
 * never read from outside. It is kept to this function, which is at the edge
 * (it exists to write to the output), and `identifyWith` stays what it was,
 * a function of its settings and a request. The set holds `most` lines and
 * one more, however many are sent.
 */
export const sayingOnce = (
  say: (line: string) => void,
  most: number = REFUSALS_SHOWN,
): ((why: string) => void) => {
  const told = new Set<string>();

  return (why) => {
    if (told.has(why) || told.size > most) return;

    told.add(why);
    say(told.size > most ? noMoreRefusals(most) : why);
  };
};

/**
 * Whether a header's `typ` is something the Rust output of this file can
 * read: text, or nothing (left out, or `null`, which it reads as left out).
 */
const typed = (header: JWTHeaderParameters): boolean => {
  const said: unknown = header.typ;

  return said === undefined || said === null || typeof said === "string";
};

/**
 * Who sent a request, by the token it carries. Nobody, for a request with no
 * token and for one whose token does not hold. Exported so a test can hand it
 * keys of its own and check what this service believes without a provider.
 *
 * Nobody, too, for a token that holds and is not one to call a service with
 * (`presented`). It is answered as any other token that will not do is, and
 * the caller is told nothing of why: the reason goes to `settings.refused`,
 * for whoever runs the service to read.
 */
export const identifyWith =
  (settings: Settings): Identify =>
  async (header) => {
    const token = bearerOf(header("authorization"));

    if (token === undefined) return ANONYMOUS;

    try {
      const { payload, protectedHeader } = await jwtVerify(token, settings.keys, {
        issuer: settings.issuer,
        audience: settings.audience,
        algorithms: [...ALGORITHMS],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        // A token has to say when it stops being good. One that does not is
        // good for ever to whoever holds a copy, and the library, left to
        // itself, checks an expiry only where there is one.
        requiredClaims: ["exp"],
      });

      // A header whose `typ` is not text is a header the Rust output of this
      // file cannot read at all: it takes such a token for no token, and has
      // nothing to say of it. So nothing is said here either.
      if (!typed(protectedHeader)) return ANONYMOUS;

      const checked = presented(protectedHeader, payload, settings);

      // No `default`: a new way for it to come out has to be answered here.
      switch (checked.kind) {
        case "refused":
          settings.refused?.(checked.why);

          return ANONYMOUS;
        case "taken":
          break;
      }

      // A token that names nobody identifies nobody, however well it is signed.
      return typeof payload.sub === "string" && payload.sub !== ""
        ? {
            kind: "identified",
            subject: payload.sub,
            roles: rolesIn(payload, settings.rolesClaim),
          }
        : ANONYMOUS;
    } catch (cause) {
      if (tokenAtFault(cause)) return ANONYMOUS;

      throw cause;
    }
  };

/**
 * Where the provider's keys are fetched from, or why they will not be fetched
 * from there. `unencrypted` is there when they are fetched over plain HTTP
 * from another machine because `OIDC_JWKS_UNENCRYPTED` says to: the host it
 * names, which the server warns about when it starts.
 */
export type KeysAt =
  | Readonly<{ kind: "taken"; url: URL; unencrypted?: string }>
  | Readonly<{ kind: "refused"; why: string }>;

/**
 * Whether an address is on this machine: `localhost`, anything in 127.0.0.0/8,
 * or `[::1]`. Read from the address as written. A name that resolves to this
 * machine is not known to, and a name that only says it does (`localhost.`
 * with a dot, `app.localhost`) is somebody else's to answer for.
 *
 * The reader of addresses has already written a number its one way: `127.1`
 * and `0x7f.0.0.1` both arrive here as `127.0.0.1`.
 */
const thisMachine = (url: URL): boolean =>
  url.hostname === "localhost" ||
  url.hostname === "[::1]" ||
  /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(url.hostname);

/**
 * The address `OIDC_JWKS_URL` holds, as somewhere keys may be fetched from.
 *
 * The keys are the whole of what this service believes: whoever can answer
 * for that address can sign a token as anybody. Over HTTPS the answer is the
 * provider's, or the connection fails. Over plain HTTP it is whoever is on
 * the way, and nothing would show it. So an http:// address is taken for a
 * provider on this machine, where there is no way to be on, and for no other
 * one. A provider one host over, inside a cluster or a private network, is
 * not an exception: that network is exactly where somebody who is already in
 * would stand.
 *
 * There is one way round that, for one case: a provider run for development
 * in another container or on another host of a machine's own network, which
 * has no certificate to offer. `OIDC_JWKS_UNENCRYPTED` says so, and what it
 * holds is the host of the address, exactly as the address writes it, port
 * included. Not `true`: a switch that is on stays on when the address is
 * changed to somewhere that matters, and nobody reads it again. A host has to
 * be written a second time, by somebody looking at it, and the day the
 * address points anywhere else the two no longer agree and the server stops.
 * For the same reason the setting is refused where nothing is given up (an
 * https:// address, or one on this machine): left behind, it would be
 * waiting. The server warns every time it starts with it (`unencryptedWarning`).
 *
 * The host is compared as text, to what stands in the address between
 * `http://` and the next `/`, `?` or `#`, and not to what the reader of
 * addresses makes of it. The Rust output compares the same text, so the two
 * cannot differ over what a host is. An address with an `@` or a backslash
 * there has no host to name: `http://keycloak:8080@elsewhere/` is a request
 * to `elsewhere`, and the setting is never taken for one.
 *
 * It answers and does not throw, so a test can ask it about any address.
 * `identifyFrom` is what stops the server on a refusal.
 */
export const keysAt = (written: string, unencrypted = ""): KeysAt => {
  const url = URL.canParse(written) ? new URL(written) : undefined;

  if (url === undefined) {
    return { kind: "refused", why: `OIDC_JWKS_URL is not an address: ${written}` };
  }

  // `sso.example.com:8443/certs` is an address to the reader of addresses,
  // with `sso.example.com` for its scheme. Left to start, the server would
  // answer every token with a failure and never say why.
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.hostname === "") {
    return {
      kind: "refused",
      why: `OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: ${written}`,
    };
  }

  // Nothing is given up: the keys come encrypted, or from this machine.
  if (url.protocol === "https:" || thisMachine(url)) {
    return unencrypted === ""
      ? { kind: "taken", url }
      : {
          kind: "refused",
          why: `OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine: its keys come over https://, or from this machine, and nothing is given up. The setting is for a provider run for development and for nothing else, and one left behind is one waiting for the address to change. Remove it. It is: ${unencrypted}`,
        };
  }

  if (unencrypted === "") {
    return {
      kind: "refused",
      why: `OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: ${written}`,
    };
  }

  return /^http:\/\/([^/?#@\\]*)(?=[/?#]|$)/i.exec(written)?.[1] === unencrypted
    ? { kind: "taken", url, unencrypted }
    : {
        kind: "refused",
        why: `OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It has to be that host exactly as the address writes it, port included: what stands between http:// and the next slash. It is ${unencrypted}, and the address is: ${written}`,
      };
};

/**
 * What the server says when it starts fetching keys unencrypted on purpose.
 * Every time, because the setting that allows it is easy to carry from a
 * laptop to somewhere it was never meant for, and this is the one place
 * whoever runs the service there would see it.
 */
export const unencryptedWarning = (host: string): string =>
  `OIDC_JWKS_UNENCRYPTED is in use: the identity provider's keys are fetched from ${host} over plain http://. Whoever is on the network between this service and ${host} can answer with keys of their own and sign tokens this service believes, and nothing would show it. This is for a provider run for development, and for nothing else.`;

/**
 * The authorities a file names, as the certificates in it, or why it names
 * none.
 */
export type Authorities =
  | Readonly<{ kind: "taken"; certificates: readonly string[] }>
  | Readonly<{ kind: "refused"; why: string }>;

/** One certificate as PEM writes it, from its first line to its last. */
const CERTIFICATE = /-----BEGIN CERTIFICATE-----[^-]*-----END CERTIFICATE-----/g;

/**
 * Whether what stands between those two lines is a certificate. Asked of the
 * reader of certificates Node has, which throws at one it cannot read: that
 * is turned into an answer here, where it is expected.
 */
const readable = (certificate: string): boolean => {
  try {
    return new X509Certificate(certificate).raw.length > 0;
  } catch {
    return false;
  }
};

/**
 * The authorities in what `OIDC_CA_FILE` names: every certificate in the
 * text, in the order they stand. Anything between them is passed over, which
 * is where a bundle keeps each authority's name for a reader.
 *
 * Refused when there is none, and when one of them cannot be read. A file
 * somebody damaged is not the list they meant, and the connection would be
 * left to say so, one request at a time, as a certificate nobody vouches
 * for. The Rust output refuses a file in the same words. It reads the text
 * between the two lines and not the certificate itself, so a file of the
 * right letters that is no certificate starts there and stops here.
 *
 * It answers and does not throw, so a test can ask it about any text.
 * `identifyFrom` is what stops the server on a refusal.
 */
export const authoritiesIn = (pem: string): Authorities => {
  const certificates = pem.match(CERTIFICATE) ?? [];

  return certificates.length > 0 && certificates.every(readable)
    ? { kind: "taken", certificates }
    : { kind: "refused", why: "OIDC_CA_FILE holds no certificate that can be read as PEM." };
};

/**
 * The most a provider's answer may hold and still be read, in bytes. A set
 * of keys is a few thousand. An answer far past that is not one, and is not
 * taken into memory to find that out. The Rust output's number.
 */
const LARGEST = 1024 * 1024;

/**
 * An answer's pieces as one, or `undefined` once they come to more than
 * `LARGEST`. A piece at a time, so that an answer with no end is given up on
 * at the limit and not when memory is: what the answer says of its own
 * length is not gone by.
 *
 * It calls itself for the next piece, and waits for each, so nothing here
 * is added to after it is made and the stack is no deeper for a long answer.
 * The pieces held are listed again for each one more, which a sender of very
 * many very small pieces makes dear. Only a server the named authorities
 * signed gets this far, and it has the five seconds the request is given.
 */
const gathered = async (
  pieces: AsyncIterator<Buffer>,
  held: readonly Buffer[] = [],
  size = 0,
): Promise<Buffer | undefined> => {
  const next = await pieces.next();

  if (next.done === true) return Buffer.concat(held);

  return size + next.value.length > LARGEST
    ? undefined
    : gathered(pieces, [...held, next.value], size + next.value.length);
};

/**
 * A way of fetching the provider's keys that believes these authorities
 * about the provider's certificate, and no others: what `OIDC_CA_FILE` comes
 * to. It is handed to the library that keeps the keys in place of the
 * `fetch` it would use, and is asked for the keys when that would be.
 *
 * Why a function of this file's own. The `fetch` Node has takes no list of
 * authorities. It goes by the ones the whole process believes, and the two
 * ways there are of changing those (`NODE_EXTRA_CA_CERTS`, and
 * `tls.setDefaultCACertificates` on a newer Node than this project asks for)
 * change them for every connection the process makes, and the first of them
 * adds to the public ones where this has to stand in their place. A request made with
 * `node:https` takes a list for itself (`ca`), which is believed in place of
 * the public ones, and of whatever `NODE_EXTRA_CA_CERTS` added, for that
 * request alone. So the database's connection, which has an authority of its
 * own to go by, is not touched by this, and nothing else is.
 *
 * What the library's own way of fetching does is kept, since this stands in
 * for it:
 *
 *   - When the keys are asked for is still the library's: on the first
 *     token, again when they are ten minutes old, and again when a token
 *     names a key not among them, at most every thirty seconds. Only how one
 *     request is made is this file's.
 *   - It is given five seconds, by the `signal` the library hands over, and
 *     that covers the whole answer: nothing is handed back until the last
 *     piece has arrived. A request given up on fails with the signal's own
 *     reason, which is how the library knows a timeout from anything else.
 *   - An answer that sends the request somewhere else is not followed there:
 *     `node:https` follows none. It comes back as what it is, an answer
 *     that is not 200, and the library refuses it.
 *   - The address has to be the one the certificate is for, as with any
 *     HTTPS request.
 *
 * And two things are held to that the library's own way leaves to the
 * process. A certificate is checked whatever `NODE_TLS_REJECT_UNAUTHORIZED`
 * says (`rejectUnauthorized`): somebody who named an authority did not mean
 * for one setting elsewhere to have nobody checked against it. And an answer
 * past `LARGEST` is given up on, where the library's own way reads whatever
 * arrives in its five seconds. That limit is this path's alone: with
 * `OIDC_CA_FILE` unset the library fetches as it always has.
 *
 * Each request is a connection of its own (`agent: false`), closed when it
 * has been answered. The keys are asked for once in ten minutes, so there is
 * nothing to keep one open for, and nothing left open when the server stops.
 *
 * No proxy is gone through. The `fetch` it replaces goes through none
 * either, unless Node is told to (`NODE_USE_ENV_PROXY`, on a Node that has
 * it), and told so, that one does and this still does not. So a provider
 * that can only be reached through a proxy is not reached with
 * `OIDC_CA_FILE` set. A project in Rust differs here: its service goes by
 * `HTTPS_PROXY` with the file set or not.
 *
 * Exported so a test can ask it for keys with a time limit of its own.
 */
export const keysBelieving =
  (authorities: readonly string[]): FetchImplementation =>
  async (url, { headers, method, signal }) => {
    try {
      const answer = await new Promise<IncomingMessage>((resolve, reject) => {
        request(
          url,
          {
            method,
            headers: Object.fromEntries(headers),
            signal,
            ca: [...authorities],
            rejectUnauthorized: true,
            agent: false,
          },
          resolve,
        )
          .on("error", reject)
          .end();
      });

      // Not the keys, whatever it holds: the connection is let go with the
      // answer unread, and the library says what it expected. An answer with
      // no status is not one Node hands over, and is never taken for 200.
      if (answer.statusCode !== 200) {
        answer.destroy();

        return new Response(null, { status: answer.statusCode ?? 502 });
      }

      const body = await gathered(answer[Symbol.asyncIterator]());

      if (body === undefined) {
        answer.destroy();

        throw new Error(
          `The identity provider's keys could not be had from ${url}: it answered with more than ${LARGEST} bytes, which is no set of keys`,
        );
      }

      // As text, which is what a set of keys is (JSON is UTF-8), and not as
      // the bytes: a project that also has an app in it is checked against
      // the browser's types, and by those a Response is not made from a
      // Buffer. Bytes that are no text come out as text that is no JSON,
      // and the library refuses that as it would have.
      return new Response(body.toString("utf8"), { status: 200 });
    } catch (cause) {
      // Given up on, the request fails with whatever its connection said as
      // it was closed. The reason it was closed is the signal's, and is what
      // the library looks at.
      throw signal.aborted ? signal.reason : cause;
    }
  };

const SETTINGS = ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"] as const;

/**
 * A setting as it was written, with the spaces, tabs and line ends around it
 * let go: what a ConfigMap or a `.env` file leaves there. Those four and no
 * others, as in the Rust output, so that the two read one setting as one
 * value. `trim()` would also take off a no-break space and a byte-order mark.
 */
const settingIn = (environment: NodeJS.ProcessEnv, name: string): string =>
  (environment[name] ?? "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

/**
 * Where the roles are when nobody says: the roles a caller has at this
 * service, which Keycloak puts under `resource_access`, under the client's
 * own name. The audience is one name to go down by, whatever is in it: a
 * name with a dot or a slash (`https://tasks.example.com`) is still one, so
 * the path is made of its three names and never written out and split.
 *
 * Not `realm_access.roles`, which it once was. A realm's roles are held by
 * people for every reason the realm has, and a service that reads them takes
 * a role granted for another service as its own.
 *
 * A setting that is there and empty is one nobody set: a compose file or a
 * ConfigMap hands on a name with nothing in it.
 */
const rolesClaimFor = (audience: string): readonly string[] => [
  "resource_access",
  audience,
  "roles",
];

/** The one thing `OIDC_TOKEN_TYPE` can hold. */
const AT_JWT = "at+jwt";

/**
 * What `OIDC_AUTHORIZED_PARTIES` lists: client ids with commas between, the
 * spaces around each let go. `undefined` for a list with an entry that is
 * empty, which is what a comma too many leaves and what a setting of nothing
 * but commas is. That is refused and not passed over: a list somebody
 * mistyped is not the list they meant, and the one thing it decides is whose
 * tokens are taken.
 */
const partiesIn = (written: string): readonly string[] | undefined => {
  const parties = written.split(",").map((party) => party.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, ""));

  return parties.includes("") ? undefined : parties;
};

/**
 * What the file `OIDC_CA_FILE` names holds, as text, or `undefined` where the
 * setting names none. It throws when the file cannot be read, with what the
 * system said of it: `identifyFrom` is where the server is stopped, and this
 * is one of its refusals.
 */
const fileNamed = (path: string): string | undefined => {
  if (path === "") return undefined;

  try {
    return readFileSync(path, "utf8");
  } catch (cause) {
    throw new Error(
      `OIDC_CA_FILE names ${path}, which cannot be read (${cause instanceof Error ? cause.message : String(cause)}).`,
    );
  }
};

/**
 * How the library that keeps the keys is told to fetch them: its own way,
 * where `OIDC_CA_FILE` names no file, and `keysBelieving` with the
 * authorities in the file where it names one. It throws when the file holds
 * none (`authoritiesIn`), for `identifyFrom` to stop the server with.
 *
 * A file is looked into whatever the address is, and used only for one that
 * is HTTPS. Keys that come over plain HTTP, from this machine or because
 * `OIDC_JWKS_UNENCRYPTED` says so, come with no certificate for an authority
 * to have signed. The Rust output reads the file there too, and has as
 * little use for it.
 */
const fetchedBy = (url: URL, pem: string | undefined): RemoteJWKSetOptions => {
  if (pem === undefined) return {};

  const authorities = authoritiesIn(pem);

  // No `default`: a new way for it to come out has to be answered here.
  switch (authorities.kind) {
    case "refused":
      throw new Error(authorities.why);
    case "taken":
      return url.protocol === "https:"
        ? { [customFetch]: keysBelieving(authorities.certificates) }
        : {};
  }
};

/**
 * How to find out who sent a request, from the settings the process was
 * started with. It throws when one is missing, and names every one that is:
 * a service that cannot tell who is calling must not start as if it could.
 * And when the keys' address is not one keys may be fetched from (`keysAt`):
 * a service whose keys can be swapped on the way would believe anybody. And
 * when `OIDC_TOKEN_TYPE` or `OIDC_AUTHORIZED_PARTIES` holds something it
 * cannot mean: a setting that narrows whose tokens are taken, misread, is a
 * service that takes more than whoever set it believes. And when
 * `OIDC_CA_FILE` names a file that cannot be read, or one with no certificate
 * in it: started all the same, the service would believe the public
 * authorities, which is not what whoever set it asked for, or nobody.
 *
 * A setting that is there with nothing but spaces in it is one nobody set.
 *
 * One file is read here, when `OIDC_CA_FILE` names one, and it is read
 * once. The authorities believed are the ones it held when the server
 * started: a file changed since is read by a server started since.
 *
 * Nothing is fetched here. The provider's keys are asked for when the first
 * token arrives, kept, and asked for again when a token is signed with a key
 * not among them, which is how a provider's change of keys reaches a running
 * service.
 *
 * `say` is where the server's remarks go: the warning that keys are fetched
 * unencrypted, when `OIDC_JWKS_UNENCRYPTED` says to, and why a token the
 * provider signed was refused, each reason once (`sayingOnce`). The entry
 * point leaves it out, and they go to the output. A test hands one in to
 * read them.
 */
export const identifyFrom = (
  environment: NodeJS.ProcessEnv,
  say: (line: string) => void = console.warn,
): Identify | undefined => {
  const missing = SETTINGS.filter((name) => settingIn(environment, name) === "");

  if (missing.length > 0) {
    throw new Error(
      `This service identifies its callers and was not told how: ${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not set. See src/auth.ts for what each one is.`,
    );
  }

  // The two that narrow whose tokens are taken, before anything else is
  // read: in this order in the Rust output too, so that a service with two
  // settings wrong is told of the same one by both.
  const tokenType = settingIn(environment, "OIDC_TOKEN_TYPE");

  if (tokenType !== "" && tokenType !== AT_JWT) {
    throw new Error(
      `OIDC_TOKEN_TYPE can hold one thing, at+jwt: with it, a token is taken only when its header says it is an access token ("typ" of at+jwt or application/at+jwt, RFC 9068), which the provider has to be set to issue. Set it to at+jwt, or remove it and a token whose header says JWT or says nothing is taken as well. It is: ${tokenType}`,
    );
  }

  const authorized = settingIn(environment, "OIDC_AUTHORIZED_PARTIES");
  const parties = authorized === "" ? [] : partiesIn(authorized);

  if (parties === undefined) {
    throw new Error(
      `OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it. With the setting, a token is taken only when it was issued to one of those clients ("azp", or "client_id" where it has no "azp"), and a list with a gap in it is not the list somebody meant. Write each client id with one comma between, or remove the setting. It is: ${authorized}`,
    );
  }

  const audience = settingIn(environment, "OIDC_AUDIENCE");
  const rolesClaim = settingIn(environment, "OIDC_ROLES_CLAIM");
  // Read before the address is looked at, and looked into after it: the
  // order the Rust output has, so that a service with a file it cannot read
  // and an address that is not one is told of the same one by both.
  const authorities = fileNamed(settingIn(environment, "OIDC_CA_FILE"));
  const keys = keysAt(
    settingIn(environment, "OIDC_JWKS_URL"),
    settingIn(environment, "OIDC_JWKS_UNENCRYPTED"),
  );

  switch (keys.kind) {
    case "refused":
      throw new Error(keys.why);
    case "taken": {
      // Before anything is said: a server that stops over its authorities
      // has not started fetching keys unencrypted, and does not warn that it
      // has.
      const fetched = fetchedBy(keys.url, authorities);

      if (keys.unencrypted !== undefined) say(unencryptedWarning(keys.unencrypted));

      return identifyWith({
        issuer: settingIn(environment, "OIDC_ISSUER"),
        audience,
        keys: createRemoteJWKSet(keys.url, fetched),
        rolesClaim: rolesClaim === "" ? rolesClaimFor(audience) : rolesClaim.split("."),
        ...(tokenType === "" ? {} : { tokenType: AT_JWT }),
        ...(parties.length === 0 ? {} : { authorizedParties: parties }),
        refused: sayingOnce(say),
      });
    }
  }
};
