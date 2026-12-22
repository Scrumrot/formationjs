import { request } from "node:http";
import { text } from "node:stream/consumers";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { Audit, Caller } from "../src/app";
import { callerPath, createApp, grants, listable, memoryRepositories, resources } from "../src/app";
import {
  ANY_ISSUER,
  identifyFrom,
  identifyWith,
  issuersIn,
  noMoreTurnedAway,
  rolesIn,
  saidAtStart,
  tellingOnce,
  turnedAwayLine,
} from "../src/auth";
import { listen } from "../src/listen";
import { LOCAL } from "../src/settings";

// What this service believes about who is calling, given what a proxy in
// front of it wrote. No proxy and no certificate is here: the checking of a
// certificate is the proxy's, and what is this service's own is what it makes
// of the proxy's headers. Each case says what those were.

const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
const SAM = "CN=ROE.SAM.T.0987654321,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

// Two authorities as a proxy might name them: the one that issues to people,
// and one under the same root that issues to something else. They are made
// up, like the subjects.
const PEOPLE = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";
const REISSUED = "CN=TEST ID CA-2,OU=PKI,OU=Example,O=Example Agency,C=US";
const EMAIL = "CN=TEST EMAIL CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

const ANONYMOUS: Caller = { kind: "anonymous" };

/** Somewhere for the server's own remarks to go, in a case that is not about them. */
const unheard = (): void => {};

/** A request's headers as a server hands them on: read by name, in any case. */
const sent =
  (headers: Readonly<Record<string, string>>) =>
  (name: string): string | undefined =>
    Object.entries(headers).find(([held]) => held.toLowerCase() === name.toLowerCase())?.[1];

/** Who a request with these headers is taken to be, behind an nginx set to say whether a certificate held. */
const callerOf = (
  headers: Readonly<Record<string, string>>,
  roles: Readonly<Record<string, readonly string[]>> = {},
): Promise<Caller> =>
  identifyWith({
    subjectHeader: "ssl-client-subject-dn",
    verified: { header: "ssl-client-verify", value: "SUCCESS" },
    roles,
  })(sent(headers));

describe("who a request is taken to be from", () => {
  it("is whoever the proxy says the certificate was, with the roles written down for them", async () => {
    expect(
      await callerOf(
        { "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": JANE },
        { [JANE]: ["maintainer"], [SAM]: ["maintainer", "auditor"] },
      ),
    ).toEqual({ kind: "identified", subject: JANE, roles: ["maintainer"] });
  });

  it("is someone with no roles when nothing is written down for them", async () => {
    expect(
      await callerOf(
        { "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": JANE },
        { [SAM]: ["maintainer"] },
      ),
    ).toEqual({ kind: "identified", subject: JANE, roles: [] });
  });

  it("reads the headers under whatever case they arrive in", async () => {
    expect(
      await callerOf({ "SSL-Client-Verify": "SUCCESS", "SSL-Client-Subject-DN": JANE }),
    ).toMatchObject({ kind: "identified", subject: JANE });
  });

  it("is nobody when the proxy passed the request on without a certificate", async () => {
    expect(await callerOf({})).toEqual(ANONYMOUS);
    expect(await callerOf({ "ssl-client-verify": "NONE" })).toEqual(ANONYMOUS);
    expect(await callerOf({ "ssl-client-verify": "SUCCESS" })).toEqual(ANONYMOUS);
    expect(
      await callerOf({ "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": " " }),
    ).toEqual(ANONYMOUS);
  });

  // The subject of a certificate that did not hold is still a subject, and
  // the proxy passes it on. Believing it would let anybody be anybody with a
  // certificate they signed themselves.
  it("is nobody when the proxy says the certificate did not hold, whoever it names", async () => {
    expect(
      await callerOf(
        { "ssl-client-verify": "FAILED:self signed certificate", "ssl-client-subject-dn": JANE },
        { [JANE]: ["maintainer"] },
      ),
    ).toEqual(ANONYMOUS);
    // And when it was asked for its verdict and gave none.
    expect(await callerOf({ "ssl-client-subject-dn": JANE }, { [JANE]: ["maintainer"] })).toEqual(
      ANONYMOUS,
    );
  });

  it("takes the subject whole: a part of somebody else's is not theirs", async () => {
    const roles = { [JANE]: ["maintainer"] };

    expect(
      await callerOf(
        { "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": `${JANE},X=1` },
        roles,
      ),
    ).toMatchObject({ roles: [] });
    expect(
      await callerOf(
        { "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": "CN=DOE.JANE.Q.1234567890" },
        roles,
      ),
    ).toMatchObject({ roles: [] });
  });

  // The roles are looked up in an object, and an object answers to names
  // nobody wrote in it.
  it("gives nobody the roles of a name every object has", async () => {
    expect(
      await callerOf(
        { "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": "constructor" },
        { [JANE]: ["maintainer"] },
      ),
    ).toEqual({ kind: "identified", subject: "constructor", roles: [] });
    expect(
      await callerOf({ "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": "__proto__" }),
    ).toEqual({ kind: "identified", subject: "__proto__", roles: [] });
  });

  it("believes the subject alone, behind a proxy that passes on nothing it did not check", async () => {
    const identify = identifyWith({ subjectHeader: "X-Amzn-Mtls-Clientcert-Subject", roles: {} });

    expect(await identify(sent({ "x-amzn-mtls-clientcert-subject": JANE }))).toEqual({
      kind: "identified",
      subject: JANE,
      roles: [],
    });
    expect(await identify(sent({}))).toEqual(ANONYMOUS);
  });
});

// A subject is a name, and any authority the proxy trusts can write any name.
// Each case says who the proxy said issued the certificate, to a service told
// that `PEOPLE` and `REISSUED` are the issuers whose certificates count.
describe("whose certificates sign people in", () => {
  const issuedTo = (
    headers: Readonly<Record<string, string>>,
    roles: Readonly<Record<string, readonly string[]>> = {},
    turnedAway?: (issuer: string) => void,
  ): Promise<Caller> =>
    identifyWith({
      subjectHeader: "ssl-client-subject-dn",
      verified: { header: "ssl-client-verify", value: "SUCCESS" },
      issuers: {
        header: "ssl-client-issuer-dn",
        listed: [PEOPLE, REISSUED],
        ...(turnedAway === undefined ? {} : { turnedAway }),
      },
      roles,
    })(sent(headers));
  const from = (issuer: string, subject = JANE): Readonly<Record<string, string>> => ({
    "ssl-client-verify": "SUCCESS",
    "ssl-client-subject-dn": subject,
    "ssl-client-issuer-dn": issuer,
  });

  it("is somebody whose certificate a listed issuer signed, and says which", async () => {
    expect(await issuedTo(from(PEOPLE), { [JANE]: ["maintainer"] })).toEqual({
      kind: "identified",
      subject: JANE,
      roles: ["maintainer"],
      issuer: PEOPLE,
    });
  });

  // The case all of this is for: Jane's subject, on a certificate from an
  // authority the proxy trusts for something else.
  it("is nobody whose certificate another issuer signed, whoever it names", async () => {
    expect(await issuedTo(from(EMAIL), { [JANE]: ["maintainer"] })).toEqual(ANONYMOUS);
  });

  it("is nobody when the proxy names no issuer", async () => {
    const { "ssl-client-issuer-dn": _issuer, ...unnamed } = from(PEOPLE);

    expect(await issuedTo(unnamed, { [JANE]: ["maintainer"] })).toEqual(ANONYMOUS);
    expect(await issuedTo(from(""), { [JANE]: ["maintainer"] })).toEqual(ANONYMOUS);
    expect(await issuedTo(from("  "), { [JANE]: ["maintainer"] })).toEqual(ANONYMOUS);
  });

  it("takes the issuer whole and as written: nothing like a listed name is one", async () => {
    const near: readonly string[] = [
      `${PEOPLE},X=1`,
      "CN=TEST ID CA-1",
      PEOPLE.toLowerCase(),
      PEOPLE.replaceAll(",", ", "),
      `${PEOPLE}, ${REISSUED}`,
    ];

    expect(await Promise.all(near.map((issuer) => issuedTo(from(issuer))))).toEqual(
      near.map(() => ANONYMOUS),
    );
    // Spaces at either end are the one thing let go, as they are of a subject.
    expect(await issuedTo(from(` ${PEOPLE} `))).toMatchObject({ issuer: PEOPLE });
  });

  // Spaces and tabs, which is what a proxy pads a header with, and nothing
  // else that some language or other calls a space. The app's own reader
  // never hands over a value with such a character in it (the Rust output's
  // refuses the whole header, and the two must agree); this is what the file
  // makes of one if something else did.
  it("lets go of spaces and tabs at a value's ends, and of nothing else", async () => {
    const roles = { [JANE]: ["maintainer"] };

    expect(await issuedTo(from(`\t ${PEOPLE} \t`, ` \t${JANE}\t `), roles)).toEqual({
      kind: "identified",
      subject: JANE,
      roles: ["maintainer"],
      issuer: PEOPLE,
    });
    expect(
      await issuedTo({ ...from(PEOPLE), "ssl-client-verify": "\tSUCCESS " }, roles),
    ).toMatchObject({ subject: JANE });

    // A no-break space, a next-line character, a byte-order mark, a line feed.
    const padded = ["\u00a0", "\u0085", "\ufeff", "\n"];

    expect(
      await Promise.all(padded.map((pad) => issuedTo(from(`${PEOPLE}${pad}`), roles))),
    ).toEqual(padded.map(() => ANONYMOUS));
    expect(
      await Promise.all(padded.map((pad) => issuedTo(from(`${pad}${PEOPLE}`), roles))),
    ).toEqual(padded.map(() => ANONYMOUS));
    expect(
      await Promise.all(
        padded.map((pad) =>
          issuedTo({ ...from(PEOPLE), "ssl-client-verify": `SUCCESS${pad}` }, roles),
        ),
      ),
    ).toEqual(padded.map(() => ANONYMOUS));
    // And a subject padded with one is not Jane: it is somebody with that
    // name and no roles, which is nobody anybody wrote a rule for.
    expect(
      await Promise.all(padded.map((pad) => issuedTo(from(PEOPLE, `${JANE}${pad}`), roles))),
    ).toEqual(
      padded.map((pad) => ({
        kind: "identified",
        subject: `${JANE}${pad}`,
        roles: [],
        issuer: PEOPLE,
      })),
    );
  });

  // A verdict that is not asked for is not read. One that is asked for and
  // not given has not been given, whatever word was expected.
  it("takes no verdict for the word it was told to expect, even an empty one", async () => {
    expect(
      await identifyWith({
        subjectHeader: "ssl-client-subject-dn",
        verified: { header: "ssl-client-verify", value: "" },
        roles: {},
      })(sent({ "ssl-client-subject-dn": JANE })),
    ).toEqual(ANONYMOUS);
  });

  // Who somebody is, and what they may do, does not change with the card.
  it("keeps a person's subject and roles when another listed issuer signs for them", async () => {
    const roles = { [JANE]: ["maintainer"] };
    const before = await issuedTo(from(PEOPLE), roles);
    const after = await issuedTo(from(REISSUED), roles);

    expect(before).toEqual({
      kind: "identified",
      subject: JANE,
      roles: ["maintainer"],
      issuer: PEOPLE,
    });
    expect(after).toEqual({
      kind: "identified",
      subject: JANE,
      roles: ["maintainer"],
      issuer: REISSUED,
    });
  });

  it("still asks the proxy for its verdict: a listed issuer on a certificate that did not hold is nobody's", async () => {
    expect(await issuedTo({ ...from(PEOPLE), "ssl-client-verify": "FAILED" })).toEqual(ANONYMOUS);
  });

  // How whoever runs the service learns the name to list: the proxy's own
  // spelling of an issuer that was turned away.
  it("says which issuer it turned a certificate away for, and nothing of one it let in", async () => {
    const turnedAway = vi.fn<(issuer: string) => void>();

    await issuedTo(from(PEOPLE), {}, turnedAway);
    expect(turnedAway).not.toHaveBeenCalled();

    await issuedTo(from(EMAIL), {}, turnedAway);
    await issuedTo(from(""), {}, turnedAway);
    expect(turnedAway.mock.calls).toEqual([[EMAIL], [""]]);

    // A request with no certificate at all is not one that was turned away.
    await issuedTo({ "ssl-client-issuer-dn": EMAIL }, {}, turnedAway);
    await issuedTo({ ...from(EMAIL), "ssl-client-verify": "NONE" }, {}, turnedAway);
    expect(turnedAway).toHaveBeenCalledTimes(2);
  });

  it("says of a certificate it turned away what the proxy wrote, or every way it can have written nothing", () => {
    expect(turnedAwayLine(EMAIL)).toBe(
      'A certificate the proxy vouched for was turned away: its issuer is not one of CLIENT_CERT_ISSUERS. The proxy wrote it as "CN=TEST EMAIL CA-1,OU=PKI,OU=Example,O=Example Agency,C=US".',
    );
    // Quoted, so that a name with a line end in it is still one line.
    expect(turnedAwayLine('CN="A"\nB')).toBe(
      'A certificate the proxy vouched for was turned away: its issuer is not one of CLIENT_CERT_ISSUERS. The proxy wrote it as "CN=\\"A\\"\\nB".',
    );
    // Not "named none, or named one twice" alone: a header with a byte this
    // service does not read is a third way to the same place.
    expect(turnedAwayLine("")).toBe(
      "A certificate the proxy vouched for was turned away: no issuer could be read for it from CLIENT_CERT_ISSUER_HEADER. The proxy named none, named one twice, or wrote one with a character that is not printable ASCII, which this service does not read.",
    );
  });

  // Anybody with a certificate from an authority in the bundle that is not
  // on the list sets the line off, with every request they send.
  describe("what it says of the ones it turns away, however many times it is asked", () => {
    const issuer = (at: number): string => `CN=TEST OTHER CA-${at}`;

    it("says each issuer once", () => {
      const said = vi.fn<(line: string) => void>();
      const tell = tellingOnce(said);

      [EMAIL, EMAIL, "", EMAIL, "", issuer(1), EMAIL].forEach((turnedAway) => tell(turnedAway));

      expect(said.mock.calls).toEqual([
        [turnedAwayLine(EMAIL)],
        [turnedAwayLine("")],
        [turnedAwayLine(issuer(1))],
      ]);
    });

    it("says twenty of them, then once that it will say no more, then nothing", () => {
      const said = vi.fn<(line: string) => void>();
      const tell = tellingOnce(said);

      Array.from({ length: 1000 }, (_, at) => issuer(at)).forEach((turnedAway) => tell(turnedAway));
      // The ones it said are not said again either.
      Array.from({ length: 30 }, (_, at) => issuer(at)).forEach((turnedAway) => tell(turnedAway));

      expect(said.mock.calls).toEqual([
        ...Array.from({ length: 20 }, (_, at) => [turnedAwayLine(issuer(at))]),
        [
          "Certificates from 20 issuers that are not among CLIENT_CERT_ISSUERS have been turned away since this server started, and each was said once. Others are still turned away, and are no longer shown.",
        ],
      ]);
      expect(noMoreTurnedAway(20)).toBe(said.mock.calls[20]?.[0]);
    });

    it("keeps to whatever bound it is given", () => {
      const said = vi.fn<(line: string) => void>();
      const tell = tellingOnce(said, 2);

      [issuer(1), issuer(2), issuer(3), issuer(4), issuer(1), issuer(5)].forEach((turnedAway) =>
        tell(turnedAway),
      );

      expect(said.mock.calls).toEqual([
        [turnedAwayLine(issuer(1))],
        [turnedAwayLine(issuer(2))],
        [noMoreTurnedAway(2)],
      ]);
    });

    // Each server keeps its own count: two of them in one process (two
    // tests, say) do not use up one another's lines.
    it("counts for itself alone", () => {
      const first = vi.fn<(line: string) => void>();
      const second = vi.fn<(line: string) => void>();

      tellingOnce(first, 1)(EMAIL);
      tellingOnce(second, 1)(EMAIL);

      expect([first.mock.calls, second.mock.calls]).toEqual([
        [[turnedAwayLine(EMAIL)]],
        [[turnedAwayLine(EMAIL)]],
      ]);
    });
  });

  // The header an issuer is in is not read at all where no issuers are
  // listed: what it says, or that it says nothing, changes nothing.
  it("goes by the subject alone, and names no issuer, where none are listed", async () => {
    expect(await callerOf(from(EMAIL), { [JANE]: ["maintainer"] })).toEqual({
      kind: "identified",
      subject: JANE,
      roles: ["maintainer"],
    });
  });
});

describe("the issuers whose certificates count, as written down", () => {
  it("is each name, with the spaces at its ends let go", () => {
    expect(issuersIn(JSON.stringify([PEOPLE, ` ${REISSUED} `]))).toEqual([PEOPLE, REISSUED]);
  });

  it("stops on what is not JSON, is not a list of names, or lists none", () => {
    const refused: readonly (readonly [string, string])[] = [
      ["CN=TEST ID CA-1", "CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts."],
      ["{", "CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts."],
      [
        JSON.stringify(PEOPLE),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
      ],
      [
        JSON.stringify({ [PEOPLE]: true }),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
      ],
      [
        JSON.stringify([PEOPLE, 7]),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
      ],
      [
        JSON.stringify([PEOPLE, ""]),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
      ],
      [
        JSON.stringify([" "]),
        "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
      ],
      [
        "[]",
        "CLIENT_CERT_ISSUERS lists no issuer, and a certificate from none of them is nobody's: no one could sign in. See src/auth.ts.",
      ],
    ];

    refused.forEach(([written, why]) => expect(() => issuersIn(written), written).toThrow(why));
  });

  // An issuer is read from a header in printable ASCII and nothing else, so a
  // name with any other character in it can never match. Left to start, the
  // service would turn away everybody that name was written for.
  //
  // This table is in the Rust output's tests too (`tests/auth.rs`), verdict
  // for verdict: the two readers of JSON differ at the edges, and a setting
  // one language starts on and the other refuses is a service that changes
  // whom it lets in when it is rewritten. Each row is written as the text the
  // setting would hold.
  describe("held to what a header can say, the same as the Rust output holds it", () => {
    const NOT_JSON = "CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts.";
    const NOT_A_LIST =
      "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.";
    /** `name` as the message shows it: in quotes, as JSON writes it. */
    const unmatchable = (name: string): string =>
      `CLIENT_CERT_ISSUERS lists ${name}, which holds a character that is not printable ASCII. An issuer is read from the proxy's header in those characters alone, so this name would never match and nobody it was written for could sign in. See src/auth.ts.`;

    it.each([
      ["a next-line character, written as an escape", '["\\u0085"]', unmatchable('"\u0085"')],
      ["a next-line character, written as itself", '["\u0085"]', unmatchable('"\u0085"')],
      ["a byte-order mark for a name", '["\ufeff"]', unmatchable('"\ufeff"')],
      ["a byte-order mark for a name, as an escape", '["\\ufeff"]', unmatchable('"\ufeff"')],
      ["a byte-order mark before the list", `\ufeff${JSON.stringify([PEOPLE])}`, NOT_JSON],
      ["half of a pair of characters", '["\\ud800"]', NOT_JSON],
      ["half of a pair, among good names", `["${PEOPLE}", "CN=\\udc00"]`, NOT_JSON],
      ["a number too large to be one", "[1e400]", NOT_JSON],
      ["a number too large, below zero", "[-1e400]", NOT_JSON],
      ["a number too large, inside a name's place", `["${PEOPLE}", [1e999]]`, NOT_JSON],
      ["a number that is one", "[1e300]", NOT_A_LIST],
      ["a tab inside a name", '["CN=A\\tB"]', unmatchable('"CN=A\\tB"')],
      ["a tab at a name's end", '["CN=A\\t"]', unmatchable('"CN=A\\t"')],
      ["a line end inside a name", '["CN=A\\nB"]', unmatchable('"CN=A\\nB"')],
      ["a letter with an accent", '["CN=JOS\u00c9"]', unmatchable('"CN=JOS\u00c9"')],
      ["a no-break space before a name", '["\u00a0CN=A"]', unmatchable('"\u00a0CN=A"')],
      ["a delete", '["CN=A\u007f"]', unmatchable('"CN=A\u007f"')],
      ["a nothing", '["CN=A\\u0000"]', unmatchable('"CN=A\\u0000"')],
      [
        "a pair of characters that stand for one",
        '["CN=\\ud83d\\ude00"]',
        unmatchable('"CN=\ud83d\ude00"'),
      ],
      // Which of two things wrong is said: what is not a name before what a
      // name holds, and that before a name that is empty.
      ["a name that cannot match and a number", '["\u00e9", 7]', NOT_A_LIST],
      ["a name that cannot match and an empty one", '["", "\u00e9"]', unmatchable('"\u00e9"')],
      ["two names that cannot match", '["CN=\u00e9", "CN=\u00e8"]', unmatchable('"CN=\u00e9"')],
      ["only spaces", '["   "]', NOT_A_LIST],
    ])("stops on %s", (_, written, why) => {
      expect(() => issuersIn(written)).toThrow(new Error(why));
    });

    it.each([
      ["spaces around a name", '[" CN=A  "]', ["CN=A"]],
      ["spaces and line ends around the list", ' \n["CN=A"]\r\n\t', ["CN=A"]],
      [
        "every printable character",
        '[" !#$%&\'()*+,-./0-9:;<=>?@A-Z[]^_`a-z{|}~"]',
        ["!#$%&'()*+,-./0-9:;<=>?@A-Z[]^_`a-z{|}~"],
      ],
      ["an escape for a printable character", '["CN=\\u0041"]', ["CN=A"]],
      ["a quote and a backslash, escaped", '["CN=\\"A\\\\B\\""]', ['CN="A\\B"']],
    ])("takes %s", (_, written, names) => {
      expect(issuersIn(written)).toEqual(names);
    });
  });
});

describe("who has which roles, as written down", () => {
  it("is each subject's list", () => {
    expect(rolesIn(JSON.stringify({ [JANE]: ["maintainer"], [SAM]: [] }))).toEqual({
      [JANE]: ["maintainer"],
      [SAM]: [],
    });
  });

  it("stops on what is not JSON, or is not subjects with lists of names", () => {
    const refused: readonly (readonly [string, RegExp])[] = [
      ["{", /CLIENT_CERT_ROLES is not JSON/],
      ['["maintainer"]', /is not an object of subjects/],
      ["null", /is not an object of subjects/],
      [JSON.stringify({ [JANE]: "maintainer" }), /not a list of role names/],
      [JSON.stringify({ [JANE]: ["maintainer", 7] }), /not a list of role names/],
      // What the Rust output's reader of JSON stops on, this one stops on.
      ['{"CN=A": [1e400]}', /CLIENT_CERT_ROLES is not JSON/],
      ['{"CN=A": ["\\ud800"]}', /CLIENT_CERT_ROLES is not JSON/],
      ['{"CN=\\udc00": []}', /CLIENT_CERT_ROLES is not JSON/],
      [`\ufeff${JSON.stringify({ [JANE]: [] })}`, /CLIENT_CERT_ROLES is not JSON/],
    ];

    refused.forEach(([text, why]) => expect(() => rolesIn(text)).toThrow(why));
  });
});

describe("the settings a server is started with", () => {
  it("stops when it is not told which header the subject is in", () => {
    expect(() => identifyFrom({})).toThrow(/CLIENT_CERT_SUBJECT_HEADER is not set/);
    expect(() => identifyFrom({ CLIENT_CERT_SUBJECT_HEADER: "" })).toThrow(
      /CLIENT_CERT_SUBJECT_HEADER is not set/,
    );
  });

  it("asks the proxy for its verdict when told where that is, in nginx's word unless told another", async () => {
    const asked = identifyFrom(
      {
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_VERIFIED_HEADER: "ssl-client-verify",
      },
      unheard,
    );
    const another = identifyFrom(
      {
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_VERIFIED_HEADER: "x-verified",
        CLIENT_CERT_VERIFIED_VALUE: "yes",
      },
      unheard,
    );

    expect(
      await asked?.(sent({ "ssl-client-verify": "SUCCESS", "ssl-client-subject-dn": JANE })),
    ).toMatchObject({ kind: "identified" });
    expect(
      await asked?.(sent({ "ssl-client-verify": "FAILED", "ssl-client-subject-dn": JANE })),
    ).toEqual(ANONYMOUS);
    expect(
      await another?.(sent({ "x-verified": "yes", "ssl-client-subject-dn": JANE })),
    ).toMatchObject({ kind: "identified" });
    expect(
      await another?.(sent({ "x-verified": "SUCCESS", "ssl-client-subject-dn": JANE })),
    ).toEqual(ANONYMOUS);
  });

  it("lets go of what a file leaves around the proxy's word, as around every other setting", async () => {
    const told = (word: string): ReturnType<typeof identifyFrom> =>
      identifyFrom(
        {
          CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
          CLIENT_CERT_VERIFIED_HEADER: "x-verified",
          CLIENT_CERT_VERIFIED_VALUE: word,
        },
        unheard,
      );
    const fromFile = told(" yes\r\n");

    expect(
      await fromFile?.(sent({ "x-verified": "yes", "ssl-client-subject-dn": JANE })),
    ).toMatchObject({ kind: "identified" });
    expect(await fromFile?.(sent({ "x-verified": "no", "ssl-client-subject-dn": JANE }))).toEqual(
      ANONYMOUS,
    );
    // And one with nothing but that in it is one nobody set: nginx's word.
    expect(
      await told(" \n")?.(sent({ "x-verified": "SUCCESS", "ssl-client-subject-dn": JANE })),
    ).toMatchObject({ kind: "identified" });
  });

  it("reads the roles it is told, and gives nobody any when told none", async () => {
    const headers = sent({ "ssl-client-subject-dn": JANE });

    expect(
      await identifyFrom(
        {
          CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
          CLIENT_CERT_ROLES: JSON.stringify({ [JANE]: ["maintainer"] }),
        },
        unheard,
      )?.(headers),
    ).toEqual({ kind: "identified", subject: JANE, roles: ["maintainer"] });
    expect(
      await identifyFrom(
        { CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn", CLIENT_CERT_ROLES: "" },
        unheard,
      )?.(headers),
    ).toEqual({ kind: "identified", subject: JANE, roles: [] });
  });

  it("stops when the roles it is told are not roles", () => {
    expect(() =>
      identifyFrom({
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ROLES: "maintainer",
      }),
    ).toThrow(/CLIENT_CERT_ROLES is not JSON/);
  });

  it("holds a caller to the issuers it is told, by the header it is told", async () => {
    // What it says of the one it turns away goes to the server's own output,
    // unless it is handed somewhere else to say it.
    const said = vi.spyOn(console, "warn").mockImplementation(() => {});

    onTestFinished(() => said.mockRestore());

    const identify = identifyFrom({
      CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
      CLIENT_CERT_ISSUER_HEADER: "ssl-client-issuer-dn",
      CLIENT_CERT_ISSUERS: JSON.stringify([PEOPLE]),
      CLIENT_CERT_ROLES: JSON.stringify({ [JANE]: ["maintainer"] }),
    });

    expect(
      await identify?.(sent({ "ssl-client-subject-dn": JANE, "ssl-client-issuer-dn": PEOPLE })),
    ).toEqual({ kind: "identified", subject: JANE, roles: ["maintainer"], issuer: PEOPLE });
    // Nothing at start either: the issuers are listed, and that is the check on.
    expect(said).not.toHaveBeenCalled();

    const fromEmail = sent({ "ssl-client-subject-dn": JANE, "ssl-client-issuer-dn": EMAIL });

    expect(await identify?.(fromEmail)).toEqual(ANONYMOUS);
    expect(await identify?.(sent({ "ssl-client-subject-dn": JANE }))).toEqual(ANONYMOUS);
    // Asked again and again, it is turned away each time and said the once.
    expect(await Promise.all(Array.from({ length: 50 }, () => identify?.(fromEmail)))).toEqual(
      Array.from({ length: 50 }, () => ANONYMOUS),
    );
    expect(said.mock.calls).toEqual([[turnedAwayLine(EMAIL)], [turnedAwayLine("")]]);
  });

  // Leaving the issuers out is allowed, and is a decision about the proxy
  // that nothing in the service can check. So the server says what it is then
  // doing every time it starts, where whoever runs it will read it.
  it("says when it starts that every certificate signs in, where it is told no issuers", () => {
    const said = vi.fn<(line: string) => void>();

    identifyFrom({ CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn" }, said);

    expect(said.mock.calls).toEqual([
      [
        "CLIENT_CERT_ISSUERS is not set: every certificate the proxy vouches for signs its holder in, whichever authority issued it. That is right only behind a proxy that trusts one authority, which issues to nobody but the people meant to sign in. To name the authorities whose certificates count, set CLIENT_CERT_ISSUER_HEADER and CLIENT_CERT_ISSUERS. See src/auth.ts.",
      ],
    ]);
    expect(ANY_ISSUER).toBe(said.mock.calls[0]?.[0]);
  });

  it("says it to the server's own output, unless handed somewhere else", () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});

    onTestFinished(() => warned.mockRestore());
    identifyFrom({ CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn" });

    expect(warned.mock.calls).toEqual([[ANY_ISSUER]]);
  });

  it("says nothing when it starts, where it is told the issuers", () => {
    const said = vi.fn<(line: string) => void>();

    identifyFrom(
      {
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ISSUER_HEADER: "ssl-client-issuer-dn",
        CLIENT_CERT_ISSUERS: JSON.stringify([PEOPLE]),
      },
      said,
    );

    expect(said).not.toHaveBeenCalled();
    expect(
      saidAtStart({
        subjectHeader: "ssl-client-subject-dn",
        issuers: { header: "ssl-client-issuer-dn", listed: [PEOPLE] },
        roles: {},
      }),
    ).toEqual([]);
    expect(saidAtStart({ subjectHeader: "ssl-client-subject-dn", roles: {} })).toEqual([
      ANY_ISSUER,
    ]);
  });

  // What is around a setting is let go when it is spaces, tabs and line ends,
  // which is what a file leaves there, and nothing else is: the Rust output
  // reads a setting the same way, and a byte-order mark in front of a list is
  // not JSON to either.
  it("reads a setting without the spaces and line ends around it, and with anything else there", async () => {
    const told = (issuers: string): ReturnType<typeof identifyFrom> =>
      identifyFrom(
        {
          CLIENT_CERT_SUBJECT_HEADER: " ssl-client-subject-dn\n",
          CLIENT_CERT_ISSUER_HEADER: "\tssl-client-issuer-dn\r\n",
          CLIENT_CERT_ISSUERS: issuers,
        },
        unheard,
      );

    expect(
      await told(` \n${JSON.stringify([PEOPLE])}\r\n`)?.(
        sent({ "ssl-client-subject-dn": JANE, "ssl-client-issuer-dn": PEOPLE }),
      ),
    ).toMatchObject({ subject: JANE, issuer: PEOPLE });
    expect(() => told(`\ufeff${JSON.stringify([PEOPLE])}`)).toThrow(
      "CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts.",
    );
    expect(() => told(`\u00a0${JSON.stringify([PEOPLE])}`)).toThrow(
      "CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts.",
    );
    // A no-break space is not nothing: this is a setting somebody set.
    expect(() =>
      identifyFrom(
        {
          CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
          CLIENT_CERT_ISSUERS: "\u00a0",
        },
        unheard,
      ),
    ).toThrow(/CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not/);
  });

  // With neither set it is as it was before there was a list: the subject
  // alone, for a proxy that trusts one authority and no other.
  it("reads no issuer when it is told neither the header nor the issuers", async () => {
    const identify = identifyFrom(
      {
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ISSUER_HEADER: "",
        CLIENT_CERT_ISSUERS: " ",
      },
      unheard,
    );

    expect(
      await identify?.(sent({ "ssl-client-subject-dn": JANE, "ssl-client-issuer-dn": EMAIL })),
    ).toEqual({ kind: "identified", subject: JANE, roles: [] });
    expect(await identify?.(sent({ "ssl-client-subject-dn": JANE }))).toEqual({
      kind: "identified",
      subject: JANE,
      roles: [],
    });
  });

  // Half of it reads, to whoever set it, as a check that is on.
  it("stops when it is told the issuers and not their header, or the header and not the issuers", () => {
    expect(() =>
      identifyFrom({
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ISSUERS: JSON.stringify([PEOPLE]),
      }),
    ).toThrow(
      "CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.ts.",
    );
    expect(() =>
      identifyFrom({
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ISSUER_HEADER: "ssl-client-issuer-dn",
        CLIENT_CERT_ISSUERS: "",
      }),
    ).toThrow(
      "CLIENT_CERT_ISSUER_HEADER is set and CLIENT_CERT_ISSUERS is not. The two go together: CLIENT_CERT_ISSUER_HEADER says where the proxy names a certificate's issuer, and CLIENT_CERT_ISSUERS which issuers sign people in. Set both, or neither. See src/auth.ts.",
    );
  });

  // The value with no header turned nothing on: a header's name misspelt, and
  // every request was let in unasked.
  it("stops when it is told what a certificate that held is said to be, and not the header that says it", () => {
    expect(() =>
      identifyFrom({
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_VERIFIED_VALUE: "SUCCESS",
      }),
    ).toThrow(
      "CLIENT_CERT_VERIFIED_VALUE is set and CLIENT_CERT_VERIFIED_HEADER is not. The two go together: CLIENT_CERT_VERIFIED_HEADER says where the proxy writes whether a certificate held, and CLIENT_CERT_VERIFIED_VALUE what it writes when one did. With no header named nothing is asked of a request, and whoever a subject is named for is let in as if the proxy had checked. Set CLIENT_CERT_VERIFIED_HEADER, or take CLIENT_CERT_VERIFIED_VALUE out.",
    );
    // Empty is not set, and the header alone takes the word nginx writes.
    expect(
      identifyFrom(
        { CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn", CLIENT_CERT_VERIFIED_VALUE: " " },
        () => undefined,
      ),
    ).toBeDefined();
    expect(
      identifyFrom(
        {
          CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
          CLIENT_CERT_VERIFIED_HEADER: "ssl-client-verify",
        },
        () => undefined,
      ),
    ).toBeDefined();
  });

  it("stops when the issuers it is told are not a list of names, or are none", () => {
    const told = (issuers: string) => () =>
      identifyFrom({
        CLIENT_CERT_SUBJECT_HEADER: "ssl-client-subject-dn",
        CLIENT_CERT_ISSUER_HEADER: "ssl-client-issuer-dn",
        CLIENT_CERT_ISSUERS: issuers,
      });

    expect(told(PEOPLE)).toThrow("CLIENT_CERT_ISSUERS is not JSON. See src/auth.ts.");
    expect(told(JSON.stringify(PEOPLE))).toThrow(
      "CLIENT_CERT_ISSUERS is not a list of issuers, each a name in quotes. See src/auth.ts.",
    );
    expect(told("[]")).toThrow("CLIENT_CERT_ISSUERS lists no issuer");
    expect(told('["CN=JOS\u00c9"]')).toThrow(
      'CLIENT_CERT_ISSUERS lists "CN=JOS\u00c9", which holds a character that is not printable ASCII.',
    );
  });
});

// ---- Over a socket ------------------------------------------------------------
//
// Everything above hands this file's function a way to read a header. In a
// running server that way is the app's own, made by its routes out of the
// web framework, and one thing about it is this file's business: a header
// the proxy did not write alone. A proxy that adds its header where it should
// have written over the caller's hands on two, one of them whatever the
// caller chose, and the app reads a header that arrives twice as one that
// did not arrive. So the app is started and asked over a socket, with the
// header lines written out one by one: `fetch` would join two into one
// before they left.

const SUBJECT_HEADER = "x-test-client-subject";
const VERIFIED_HEADER = "x-test-client-verified";
const ISSUER_HEADER = "x-test-client-issuer";

type Answer = Readonly<{ status: number; body: unknown }>;

/**
 * Starts the app behind this file's way of identifying callers, for one test,
 * and returns a way to ask it with header lines exactly as given: a name, its
 * value, the next name.
 */
const behindAProxy = async (
  // No record is kept of what most of these ask: left out, the app would
  // print each entry.
  audit: Audit = () => {},
): Promise<(path: string, lines: readonly string[], method?: string) => Promise<Answer>> => {
  const identify = identifyWith({
    subjectHeader: SUBJECT_HEADER,
    verified: { header: VERIFIED_HEADER, value: "SUCCESS" },
    issuers: { header: ISSUER_HEADER, listed: [PEOPLE] },
    roles: {},
  });
  const service = await listen(createApp(memoryRepositories(), undefined, identify, audit), LOCAL);

  onTestFinished(() => service.close());

  return (path, lines, method = "GET") =>
    new Promise<Answer>((resolve, reject) => {
      request(
        {
          host: "127.0.0.1",
          port: service.port,
          path,
          method,
          agent: false,
          // Given as lines, nothing is added to them: the one header a
          // server will not do without is written here.
          headers: ["Host", `127.0.0.1:${service.port}`, ...lines],
        },
        (response) => {
          text(response).then(
            (body) =>
              resolve({
                status: response.statusCode ?? 0,
                // A 204 has no body to read.
                body: body === "" ? undefined : (JSON.parse(body) as unknown),
              }),
            reject,
          );
        },
      )
        .once("error", reject)
        .end();
    });
};

/** What a proxy that can be believed writes for Jane: each header, once. */
const WRITTEN: readonly string[] = [
  SUBJECT_HEADER,
  JANE,
  VERIFIED_HEADER,
  "SUCCESS",
  ISSUER_HEADER,
  PEOPLE,
];

/**
 * A list handed to whoever is signed in and to nobody else, where the project
 * has one. Not one that takes a role: the callers here hold none, and would be
 * refused it for that.
 */
const guarded = listable.find((resource) => grants[resource]?.list === "signed-in");

/** A resource whose records whoever is signed in may delete, where the project has one. */
const removable = resources.find((resource) => grants[resource]?.delete === "signed-in");

// For as long as the service asks who is calling. A project whose config
// stops asking (`"auth": "none"`) has an app that reads no header.
describe.runIf(callerPath !== undefined)("behind a proxy, over a socket", () => {
  it("is whoever the proxy's headers say, each sent once", async () => {
    const ask = await behindAProxy();

    expect(await ask(callerPath ?? "", WRITTEN)).toEqual({
      status: 200,
      body: { kind: "identified", subject: JANE, roles: [], issuer: PEOPLE },
    });
  });

  it.each([
    ["the subject", [SUBJECT_HEADER, SAM]],
    ["the subject, as the same one again", [SUBJECT_HEADER, JANE]],
    ["the proxy's verdict", [VERIFIED_HEADER, "SUCCESS"]],
    ["the issuer", [ISSUER_HEADER, PEOPLE]],
    ["the subject, under a name cased another way", [SUBJECT_HEADER.toUpperCase(), SAM]],
    ["the proxy's verdict, under a name cased another way", ["X-Test-Client-Verified", "SUCCESS"]],
    ["the issuer, under a name cased another way", ["X-Test-Client-Issuer", PEOPLE]],
  ] as const)("is nobody when %s arrives twice", async (_what, added) => {
    const ask = await behindAProxy();

    // The caller's own line first, and then what the proxy wrote.
    expect(await ask(callerPath ?? "", [...added, ...WRITTEN])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
    // And the other way round: neither place makes one of them the proxy's.
    expect(await ask(callerPath ?? "", [...WRITTEN, ...added])).toEqual({
      status: 200,
      body: { kind: "anonymous" },
    });
  });

  it.skipIf(guarded === undefined)(
    "is refused what is not open to anyone when a header arrives twice, and let in when once",
    async () => {
      const ask = await behindAProxy();

      expect((await ask(`/${guarded ?? ""}`, WRITTEN)).status).toBe(200);
      expect(await ask(`/${guarded ?? ""}`, [SUBJECT_HEADER, SAM, ...WRITTEN])).toEqual({
        status: 401,
        body: { error: "unauthenticated" },
      });
      expect(await ask(`/${guarded ?? ""}`, [...WRITTEN, ISSUER_HEADER, PEOPLE])).toEqual({
        status: 401,
        body: { error: "unauthenticated" },
      });
    },
  );

  // The request that got past all of the above before the app counted a
  // request's header lines. A caller behind a proxy that adds its headers
  // after the caller's own writes all three themselves, as Sam, then a
  // thousand lines of nothing. A Node that keeps so many lines and drops the
  // rest without a word (22.14 does) drops the proxy's three among them, so
  // each header is there once and every one is the caller's. The app now
  // believes no header of a request that long (`HEADER_LINES` in the
  // generated routes). A later Node (22.23, 26.13) refuses a request of more
  // than a thousand lines itself (`431`, which the app never answers, and after
  // it whatever the framework writes), and the app is never asked. Either way
  // the caller is not Sam, and which of the two it is belongs to the Node.
  it("is nobody when what the proxy wrote comes after more lines than the server keeps", async () => {
    const ask = await behindAProxy();
    const chosen = [SUBJECT_HEADER, SAM, VERIFIED_HEADER, "SUCCESS", ISSUER_HEADER, PEOPLE];
    const filler = Array.from({ length: 1100 }, () => ["F", "1"]).flat();

    const nobody = { status: 200, body: { kind: "anonymous" } };
    const unlessUnread = <A extends { status: number }>(answer: A): A | typeof nobody =>
      answer.status === 431 ? nobody : answer;

    expect(unlessUnread(await ask(callerPath ?? "", [...chosen, ...filler, ...WRITTEN]))).toEqual(
      nobody,
    );
    // And with no proxy's lines at all, which is what the server made of it.
    expect(unlessUnread(await ask(callerPath ?? "", [...chosen, ...filler]))).toEqual(nobody);
    // A hundred lines is enough: the one the server asks for, the three,
    // ninety-five of nothing, and one that says to close, so that none is
    // added to these for want of it.
    expect(
      await ask(callerPath ?? "", [
        ...WRITTEN,
        ...Array.from({ length: 95 }, () => ["F", "1"]).flat(),
        "Connection",
        "close",
      ]),
    ).toEqual({ status: 200, body: { kind: "anonymous" } });
    // And one fewer is still Jane.
    expect(
      await ask(callerPath ?? "", [
        ...WRITTEN,
        ...Array.from({ length: 94 }, () => ["F", "1"]).flat(),
        "Connection",
        "close",
      ]),
    ).toEqual({
      status: 200,
      body: { kind: "identified", subject: JANE, roles: [], issuer: PEOPLE },
    });
  });

  // A byte above ASCII arrives as a character of its own, and 0xA0 is one
  // that trimming would take off: Jane's subject with one after it, or a
  // listed issuer with one before it, would be read as Jane and as listed.
  // The Rust output refuses such a header whole, and so does the app here.
  it.each([
    [
      "the subject",
      [SUBJECT_HEADER, `${JANE}\u00a0`, VERIFIED_HEADER, "SUCCESS", ISSUER_HEADER, PEOPLE],
    ],
    [
      "the issuer",
      [SUBJECT_HEADER, JANE, VERIFIED_HEADER, "SUCCESS", ISSUER_HEADER, `\u00a0${PEOPLE}`],
    ],
    [
      "the proxy's verdict",
      [SUBJECT_HEADER, JANE, VERIFIED_HEADER, "SUCCESS\u00a0", ISSUER_HEADER, PEOPLE],
    ],
  ] as const)(
    "is nobody when %s comes with a byte that is not plain text",
    async (_what, lines) => {
      const ask = await behindAProxy();

      expect(await ask(callerPath ?? "", lines)).toEqual({
        status: 200,
        body: { kind: "anonymous" },
      });
    },
  );

  it("is still somebody when the proxy pads what it writes with spaces and tabs", async () => {
    const ask = await behindAProxy();

    expect(
      await ask(callerPath ?? "", [
        SUBJECT_HEADER,
        `  ${JANE}\t`,
        VERIFIED_HEADER,
        "SUCCESS \t",
        ISSUER_HEADER,
        `\t${PEOPLE} `,
      ]),
    ).toEqual({
      status: 200,
      body: { kind: "identified", subject: JANE, roles: [], issuer: PEOPLE },
    });
  });

  // The same name under another authority is not the same proof of who
  // somebody is, so what is put on record of a change says under which.
  it.skipIf(removable === undefined)(
    "puts who issued a caller's certificate on record with what they tried to change",
    async () => {
      const audit = vi.fn<Audit>();
      const ask = await behindAProxy(audit);
      // A key that names no record: the attempt is on record all the same.
      const key = "00000000-0000-4000-8000-000000000000";

      await ask(`/${removable ?? ""}/${key}`, WRITTEN, "DELETE");

      expect(audit.mock.calls.map(([entry]) => entry.caller)).toEqual([
        { kind: "identified", subject: JANE, roles: [], issuer: PEOPLE },
      ]);
    },
  );
});
