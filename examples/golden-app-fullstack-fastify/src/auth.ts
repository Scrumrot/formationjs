import type { Caller, Identify } from "./app";

// How this service finds out who is calling: by the certificate the caller's
// connection was made with (a smart card's, for one), as the proxy in front
// of this service reports it.
//
// This service never sees the certificate. A proxy does: a gateway, an
// Ingress controller, a cloud's load balancer. It ends the TLS connection,
// asks the client for a certificate, checks that an authority it trusts
// signed it and that it has not expired or been revoked, and passes the
// request on with headers that say whose certificate it was and who issued
// it. All this file does is read those headers.
//
// So this service believes headers, and whoever can put one in front of it
// is whoever they say they are. Two things have to be true where it runs, and
// neither can be checked from in here:
//
//   - Nothing but that proxy reaches this service. On Kubernetes that is
//     `deploy/kubernetes/base/network.yaml`, which lets nothing in, and one
//     policy that lets the proxy in and names nothing wider
//     (`deploy/kubernetes/base/identity.yaml`). It is also a cluster that
//     enforces policies: the README has the line that tells.
//   - The proxy writes these headers itself on every request, over whatever
//     a client sent under the same names. Not every proxy says that it does,
//     so find out, for each header this file is told to read. Send a request
//     through the proxy with the subject's header already set to somebody
//     else, and ask `/whoami` who it took you for. Then send one with the
//     issuer's header set to an issuer on your list, from a certificate that
//     issuer did not sign: a proxy that writes the subject and no issuer
//     leaves the issuer for the caller to choose, and the list checks
//     nothing. The same for the verdict's header, where one is read. A proxy
//     that passes a client's header through unchanged lets a client name
//     itself. One that adds its own beside the client's is caught here: a
//     header that arrives twice is read as one that did not arrive (the
//     generated routes see to that, in `src/resources/<name>/routes.ts`),
//     and the caller is nobody.
//
// What the generated routes hand this file is a header's value only when it
// arrived once, in a request of fewer than a hundred header lines, and holds
// nothing but printable ASCII, spaces and tabs. Anything else is a header
// that was not sent. The spaces and tabs at its ends are let go here, and
// nothing else is: what is left is compared whole.
//
// Who may do what once a caller is known is not decided here. It is in
// formation.config.json, as each resource's "access", and is enforced by the
// generated handlers (`src/resources/<name>/handlers.ts`).
//
// The settings, read from the environment when the server starts:
//
//   CLIENT_CERT_SUBJECT_HEADER   required. The header the proxy puts the
//                                certificate's subject in. For an AWS
//                                Application Load Balancer that verifies:
//                                X-Amzn-Mtls-Clientcert-Subject
//                                For nginx as an Ingress controller:
//                                ssl-client-subject-dn
//   CLIENT_CERT_ISSUER_HEADER    with the next, or not at all. The header the
//                                proxy puts the certificate's issuer in: the
//                                authority that signed it. For an AWS
//                                Application Load Balancer that verifies:
//                                X-Amzn-Mtls-Clientcert-Issuer
//                                For nginx as an Ingress controller:
//                                ssl-client-issuer-dn
//   CLIENT_CERT_ISSUERS          with the one before, or not at all. The
//                                issuers whose certificates sign people in,
//                                as a JSON list of their names. See
//                                `issuersIn` below, and "Who issued it".
//   CLIENT_CERT_VERIFIED_HEADER  optional. The header in which the proxy says
//                                whether the certificate held, for a proxy
//                                that can pass a request on either way. For
//                                nginx: ssl-client-verify
//   CLIENT_CERT_VERIFIED_VALUE   optional. What that header says of a
//                                certificate that held. Default `SUCCESS`,
//                                which is nginx's word for it.
//   CLIENT_CERT_ROLES            optional. Who has which roles, as JSON. See
//                                `rolesIn` below.
//
// The subject is taken whole, exactly as the proxy wrote it, and is who the
// caller is from then on: in the record of who changed what, and in the
// roles. On a smart card it may look like
//
//   CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US
//
// It is not taken apart to find a name or a number in it. How a subject is
// written out differs from one proxy to the next (which end it starts from,
// what separates the parts, how a comma inside a part is escaped), and a
// reader that gets one of those wrong takes one person for another. It also
// means the roles are written for one proxy: change the proxy, and look at
// what `/whoami` says before trusting that they still match.
//
// Who issued it
//
// A subject is only a name, and it is the issuer that makes it somebody's.
// The proxy lets through every certificate signed by any authority in its
// trust bundle, and anybody an authority signs for can be given any subject
// that authority cares to write. So a bundle of more than one authority (an
// organisation's and a partner's, or the authorities for people beside the ones for
// email, devices and software under the same root) is a bundle in which a
// certificate from the wrong one, carrying Jane's subject, is Jane, with
// Jane's roles. Take it that the proxy does not tell the difference: what a
// certificate is for is written in it, and nothing here has seen a load
// balancer read that. It checks the signature.
//
// `CLIENT_CERT_ISSUERS` is what tells it here. With it set, a caller is
// somebody only when the issuer the proxy names is one of the names listed,
// compared whole and exactly, spaces and tabs at either end aside. A
// certificate from any other issuer, or a request that names none, is
// nobody's, whatever subject it carries. The issuer a caller was let in
// under is then part of who they are: `/whoami` answers with it, and it is
// on the record of everything they change.
//
// Who somebody is stays the subject, and the roles are still written against
// the subject alone. A person keeps their subject when their card is issued
// again by another of the listed authorities, which is how an organisation with several
// authorities for people works, and their roles must not lapse the day it is.
//
// A name on the list is the issuer exactly as this proxy writes it, for the
// reason a subject is. To find it: list what you expect, sign in with a real
// certificate, and ask `/whoami`. An answer that names you has the issuer in
// it, as it matched. An answer of nobody means the name as listed is not the
// name as written, and the server has said so in its output, with the name
// as the proxy wrote it, to be copied from there. It says so once for each
// name, and for the first twenty names: somebody with a certificate from
// another authority cannot fill the output by asking again. A name that
// never matches signs nobody in. It never signs everybody in.
//
// What it is not is a second check of the signature. The issuer is a name the
// proxy read off the certificate it verified, so an authority in the bundle
// that signs for a subordinate under one of the listed names is believed as
// that name. Keep the bundle to authorities that would not.
//
// With both settings left unset the issuer is not read, and a caller is
// whoever the subject says. That is right for exactly one arrangement: a
// proxy whose trust bundle holds one authority, which signs for nothing but
// the people meant to sign in. It is an assumption about the proxy that
// nothing here can check, so say whose certificates count wherever the
// bundle is, or could come to be, more than that. The server says which of
// the two it is doing when it starts (`saidAtStart`), so that the assumption
// is in its output and not only in this comment.
//
// What this does not read: Envoy's `x-forwarded-client-cert`, which holds
// several things in one header. Behind Envoy, either have it set headers of
// the subject and the issuer alone, or take that header apart here.

export type Settings = Readonly<{
  /** The header the certificate's subject is in. */
  subjectHeader: string;
  /** The header that says whether the certificate held, and what it says of one that did. */
  verified?: Readonly<{ header: string; value: string }>;
  /**
   * Whose certificates sign people in: the header the certificate's issuer is
   * in, and the issuers taken, each exactly as the proxy writes it. Left out,
   * the issuer is not read at all, which is for a proxy that trusts one
   * authority and no other: see "Who issued it" above.
   */
  issuers?: Readonly<{
    header: string;
    listed: readonly string[];
    /**
     * Told of each certificate the proxy vouched for that was turned away
     * here for its issuer, with the issuer as the proxy wrote it (empty when
     * it named none). It is how whoever runs the service finds the name to
     * list. Left out, nothing is said, which is what a test wants.
     */
    turnedAway?: (issuer: string) => void;
  }>;
  /** Who has which roles, by subject. Nobody who is not listed has any. */
  roles: Readonly<Record<string, readonly string[]>>;
}>;

const ANONYMOUS: Caller = { kind: "anonymous" };

/**
 * A header's value with the spaces and tabs at its ends let go, which is all
 * a proxy pads one with. Not `trim()`: that also takes off a no-break space
 * and a dozen other characters, and what counts as one differs from one
 * language to the next. The Rust output of this file lets go of these two
 * and nothing else, and the two must not take one request for two people.
 */
const trimmed = (value: string): string =>
  value.replace(/^[ \t]+/, "").replace(/([^ \t])[ \t]+$/, "$1");

/** What is known of who issued a certificate the proxy vouched for. */
type Issued =
  /** Nobody asked: the settings name no issuers. */
  | Readonly<{ kind: "unasked" }>
  /** The proxy named an issuer, and it is one of those listed. */
  | Readonly<{ kind: "listed"; issuer: string }>
  /** The proxy named one that is not listed, or none that could be read (`issuer` is then empty). */
  | Readonly<{ kind: "unlisted"; issuer: string }>;

/** Who issued the certificate a request came with, as the proxy says, held to the list. */
const issuedBy = (
  issuers: Settings["issuers"],
  header: (name: string) => string | undefined,
): Issued => {
  if (issuers === undefined) return { kind: "unasked" };

  const issuer = trimmed(header(issuers.header) ?? "");

  // Compared whole. A name that is part of a listed one, or holds one, is
  // another authority's.
  return issuer !== "" && issuers.listed.includes(issuer)
    ? { kind: "listed", issuer }
    : { kind: "unlisted", issuer };
};

/**
 * Who sent a request, by the certificate the proxy says it came with. Nobody,
 * for a request the proxy passed on without one, for one whose certificate
 * the proxy says did not hold, and for one whose certificate was issued by
 * an authority that is not among those the settings list. Exported so a test
 * can say what the proxy wrote and check what this service makes of it.
 */
export const identifyWith =
  (settings: Settings): Identify =>
  (header) => {
    const { verified, issuers } = settings;
    // A proxy that is asked for its verdict and gives none has not said yes.
    const said = verified === undefined ? undefined : header(verified.header);
    const held = verified === undefined || (said !== undefined && trimmed(said) === verified.value);
    const subject = trimmed(header(settings.subjectHeader) ?? "");

    if (!held || subject === "") return Promise.resolve(ANONYMOUS);

    // Looked up by a name of its own: a subject called `constructor` has no
    // roles, and is not handed something every object has. And by the subject
    // alone, whoever issued the certificate: see "Who issued it".
    const roles = Object.hasOwn(settings.roles, subject) ? (settings.roles[subject] ?? []) : [];
    const issued = issuedBy(issuers, header);

    switch (issued.kind) {
      case "unasked":
        return Promise.resolve({ kind: "identified", subject, roles });
      case "listed":
        return Promise.resolve({ kind: "identified", subject, roles, issuer: issued.issuer });
      case "unlisted":
        // Said, because nothing else would: the caller is told only that
        // they are nobody, and whoever listed the issuers has no other way
        // to learn how the proxy spells the one that was turned away.
        issuers?.turnedAway?.(issued.issuer);

        return Promise.resolve(ANONYMOUS);
    }
  };

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Half of a pair of characters that stand for one, on its own: not text. */
const HALF = /\p{Surrogate}/u;

/**
 * Whether JSON that JavaScript reads holds something the Rust output's reader
 * stops on: a number too large to be one (`1e400`, which arrives here as
 * `Infinity`), or text with half a character in it (`"\ud800"`).
 */
const unreadElsewhere = (value: unknown): boolean =>
  typeof value === "string"
    ? HALF.test(value)
    : typeof value === "number"
      ? !Number.isFinite(value)
      : Array.isArray(value)
        ? value.some(unreadElsewhere)
        : isRecord(value) &&
          Object.entries(value).some(([name, held]) => HALF.test(name) || unreadElsewhere(held));

/**
 * A setting's JSON, or `undefined` for text that is not JSON.
 *
 * Read so that this file and the Rust output of it agree on which text is
 * JSON, since a service in one language must not start on a setting the
 * other refuses. The two readers differ at the edges, and each difference is
 * settled as a refusal: see `unreadElsewhere`. A byte-order mark before the
 * text is not JSON to either.
 *
 * `undefined` is not a value JSON has, so it can stand for "not JSON" here.
 */
const jsonIn = (text: string): unknown => {
  try {
    const value = JSON.parse(text) as unknown;

    return unreadElsewhere(value) ? undefined : value;
  } catch {
    return undefined;
  }
};

/**
 * Who has which roles, out of the JSON `CLIENT_CERT_ROLES` holds. A
 * certificate says who somebody is and nothing about what they may do here,
 * so that is written down where the service is deployed, by whoever runs it:
 *
 *   {
 *     "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US": ["maintainer"],
 *     "CN=ROE.SAM.T.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US": ["maintainer", "auditor"]
 *   }
 *
 * Each name is a subject exactly as the proxy writes it: copy it from what
 * `/whoami` answers. Somebody who is not listed is still signed in, with no
 * roles, and can do what is open to "signed-in".
 *
 * It is a setting and not a file so that it arrives the way the others do:
 * on Kubernetes, one more key of the ConfigMap the rest are in, with nothing
 * to mount. It is read once, when the server starts, and a change reaches the
 * service when the service is started again. That suits a few people and a
 * prototype. Past that, this is the function to replace, with a table or a
 * directory asked per request.
 *
 * It throws on anything that is not this shape: a service that guessed at who
 * may do what would be guessing in somebody's favour.
 */
export const rolesIn = (text: string): Settings["roles"] => {
  const told = (why: string): never => {
    throw new Error(`CLIENT_CERT_ROLES ${why}. See src/auth.ts.`);
  };
  const parsed = jsonIn(text);

  if (parsed === undefined) return told("is not JSON");
  if (!isRecord(parsed)) return told("is not an object of subjects, each with a list of roles");

  const wrong = Object.entries(parsed).find(
    ([, roles]) => !Array.isArray(roles) || roles.some((role) => typeof role !== "string"),
  );

  return wrong === undefined
    ? (parsed as Settings["roles"])
    : told(`gives ${JSON.stringify(wrong[0])} something that is not a list of role names`);
};

/**
 * The issuers whose certificates sign people in, out of the JSON
 * `CLIENT_CERT_ISSUERS` holds: a list of names, each an issuer exactly as the
 * proxy writes it.
 *
 *   [
 *     "CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US",
 *     "CN=EXAMPLE ID CA-63,OU=PKI,OU=Example,O=Example Agency,C=US"
 *   ]
 *
 * Those two are examples of the form and not a list to copy: which
 * authorities issue to the people who sign in here, and how this proxy
 * spells them, is found out where the service runs (see "Who issued it" at
 * the top of this file). A name is kept as written, spaces at either end
 * aside, and a certificate's issuer has to be one of them exactly.
 *
 * It throws on anything that is not this shape, and on a list with nothing
 * in it. A list that could not be read must not be taken for no list, which
 * would let every issuer in, and an empty one would let in nobody at all.
 *
 * And on a name with a character that is not printable ASCII: a letter with
 * an accent, a tab, a no-break space pasted in from a document. An issuer is
 * read from a header in those characters and no others, so such a name
 * matches nothing, ever, and the people it was written for would be turned
 * away with no word of why. Said when the server starts, it is a line to fix.
 *
 * The checks are made in this order, and the Rust output makes them in the
 * same one, so that a setting with two things wrong is refused for the same
 * one by both.
 */
export const issuersIn = (text: string): readonly string[] => {
  const told = (why: string): never => {
    throw new Error(`CLIENT_CERT_ISSUERS ${why}. See src/auth.ts.`);
  };
  const parsed = jsonIn(text);

  if (parsed === undefined) return told("is not JSON");

  const written =
    Array.isArray(parsed) && parsed.every((issuer): issuer is string => typeof issuer === "string")
      ? parsed
      : told("is not a list of issuers, each a name in quotes");
  const unmatchable = written.find((issuer) => !/^[\x20-\x7e]*$/.test(issuer));

  if (unmatchable !== undefined) {
    return told(
      `lists ${JSON.stringify(unmatchable)}, which holds a character that is not printable ASCII. An issuer is read from the proxy's header in those characters alone, so this name would never match and nobody it was written for could sign in`,
    );
  }

  const names = written.map((issuer) => issuer.replace(/^ +| +$/g, ""));

  if (names.includes("")) return told("is not a list of issuers, each a name in quotes");

  return names.length === 0
    ? told("lists no issuer, and a certificate from none of them is nobody's: no one could sign in")
    : names;
};

/** What the proxy says of a certificate that held, when nobody says otherwise: nginx's word. */
const VERIFIED = "SUCCESS";

/**
 * What the server says of a certificate it turned away for its issuer. The
 * issuer is written as JSON: it is text a caller's certificate carried, and
 * quoted it stays on one line and reads as what it is.
 *
 * With no issuer to show, it says every way that comes about, because from
 * here they are one: a header the generated routes would not hand over is a
 * header that was not sent, whether it was missing, there twice, or there
 * with a byte in it that is not plain text.
 */
export const turnedAwayLine = (issuer: string): string =>
  issuer === ""
    ? "A certificate the proxy vouched for was turned away: no issuer could be read for it from CLIENT_CERT_ISSUER_HEADER. The proxy named none, named one twice, or wrote one with a character that is not printable ASCII, which this service does not read."
    : `A certificate the proxy vouched for was turned away: its issuer is not one of CLIENT_CERT_ISSUERS. The proxy wrote it as ${JSON.stringify(issuer)}.`;

/** How many issuers the server says it turned a certificate away for, in one run. */
const TURNED_AWAY_SHOWN = 20;

/** What it says in place of the next one, once, and then nothing. */
export const noMoreTurnedAway = (shown: number): string =>
  `Certificates from ${shown} issuers that are not among CLIENT_CERT_ISSUERS have been turned away since this server started, and each was said once. Others are still turned away, and are no longer shown.`;

/**
 * A way of saying which issuer a certificate was turned away for that cannot
 * be made to say it without end. Anybody holding a certificate from an
 * authority in the proxy's bundle that is not on the list sets it off, with
 * every request they care to send, and the proxy has vouched for them. So
 * each issuer is said once, and after `most` of them one line says the rest
 * will not be, which is all a request can then add to the output. What it is
 * for needs no more than that: whoever runs the service is looking for one
 * name, the first time it turns up.
 *
 * This is the one thing in the file that changes after it is made: the
 * issuers already said are remembered here, in a set that is added to and
 * never read from outside. It is kept to this function, which is at the edge
 * (it exists to write to the output), and `identifyWith` stays what it was, a
 * function of its settings and a request. The set holds `most` names and one
 * more, however many are sent.
 */
export const tellingOnce = (
  say: (line: string) => void,
  most: number = TURNED_AWAY_SHOWN,
): ((issuer: string) => void) => {
  const told = new Set<string>();

  return (issuer) => {
    if (told.has(issuer) || told.size > most) return;

    told.add(issuer);
    say(told.size > most ? noMoreTurnedAway(most) : turnedAwayLine(issuer));
  };
};

/**
 * What the server says when it starts and no issuers are listed: what it is
 * then doing, in so many words. Leaving the two settings out is allowed, and
 * is a decision about the proxy that nothing here can check, so it is said
 * every time the server starts and not left to be remembered.
 */
export const ANY_ISSUER =
  "CLIENT_CERT_ISSUERS is not set: every certificate the proxy vouches for signs its holder in, whichever authority issued it. That is right only behind a proxy that trusts one authority, which issues to nobody but the people meant to sign in. To name the authorities whose certificates count, set CLIENT_CERT_ISSUER_HEADER and CLIENT_CERT_ISSUERS. See src/auth.ts.";

/** What a server with these settings says when it starts: nothing, where the issuers are listed. */
export const saidAtStart = (settings: Settings): readonly string[] =>
  settings.issuers === undefined ? [ANY_ISSUER] : [];

/**
 * A setting as it was written, with the spaces, tabs and line ends around it
 * let go: what a ConfigMap or a `.env` file leaves there. Those four and no
 * others, as in the Rust output. `trim()` would also take off a byte-order
 * mark, and a list of issuers with one in front would then be read here and
 * refused there.
 */
const settingIn = (environment: NodeJS.ProcessEnv, name: string): string =>
  (environment[name] ?? "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");

/**
 * How to find out who sent a request, from the settings the process was
 * started with. It throws when it is not told which header the subject is
 * in: a service that cannot tell who is calling must not start as if it
 * could.
 *
 * And when it is told half of whose certificates count: the header an issuer
 * is in with no issuers, or issuers with no header to find one in. Either
 * reads as a check that is on, to whoever set it, and would be a check of
 * nothing. The same goes for what the proxy says of a certificate that held
 * with no header to find it in: the value alone turned nothing on, and a
 * header's name misspelt left every request unasked.
 *
 * A setting that is there and empty is one nobody set: a compose file or a
 * ConfigMap hands on a name with nothing in it.
 *
 * `say` is where the server's own remarks go: what it is doing about issuers
 * when none are listed (`saidAtStart`), and later each issuer it turns a
 * certificate away for (`tellingOnce`). The entry point leaves it out, and
 * they go to the output. A test hands one in to read them.
 */
export const identifyFrom = (
  environment: NodeJS.ProcessEnv,
  say: (line: string) => void = console.warn,
): Identify | undefined => {
  const subjectHeader = settingIn(environment, "CLIENT_CERT_SUBJECT_HEADER");
  const issuerHeader = settingIn(environment, "CLIENT_CERT_ISSUER_HEADER");
  const issuers = settingIn(environment, "CLIENT_CERT_ISSUERS");
  const verifiedHeader = settingIn(environment, "CLIENT_CERT_VERIFIED_HEADER");
  const verifiedValue = settingIn(environment, "CLIENT_CERT_VERIFIED_VALUE");
  const roles = settingIn(environment, "CLIENT_CERT_ROLES");

  if (subjectHeader === "") {
    throw new Error(
      "This service identifies its callers and was not told how: CLIENT_CERT_SUBJECT_HEADER is not set. See src/auth.ts.",
    );
  }

  if ((issuerHeader === "") !== (issuers === "")) {
    const [set, unset] =
      issuers === ""
        ? ["CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_ISSUERS"]
        : ["CLIENT_CERT_ISSUERS", "CLIENT_CERT_ISSUER_HEADER"];

    throw new Error(
      `${set} is set and ${unset} is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.ts.`,
    );
  }

  if (verifiedValue !== "" && verifiedHeader === "") {
    throw new Error(
      "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not. The two go together: CLIENT_CERT_VERIFIED_HEADER says where the proxy writes whether a certificate held, and CLIENT_CERT_VERIFIED_VALUE what it writes when one did. With no header named nothing is asked of a request, and whoever a subject is named for is let in as if the proxy had checked. Set CLIENT_CERT_VERIFIED_HEADER, or take CLIENT_CERT_VERIFIED_VALUE out.",
    );
  }

  const settings: Settings = {
    subjectHeader,
    ...(issuers === ""
      ? {}
      : {
          issuers: {
            header: issuerHeader,
            listed: issuersIn(issuers),
            turnedAway: tellingOnce(say),
          },
        }),
    ...(verifiedHeader === ""
      ? {}
      : {
          verified: {
            header: verifiedHeader,
            // Read as every other setting is, with what a file leaves around
            // it let go. As it was written, a line end after the word (a
            // secret kept in a file has one) was part of what the header had
            // to say, no proxy says it, and every caller was nobody.
            value: verifiedValue || VERIFIED,
          },
        }),
    roles: roles === "" ? {} : rolesIn(roles),
  };

  saidAtStart(settings).forEach((line) => say(line));

  return identifyWith(settings);
};
