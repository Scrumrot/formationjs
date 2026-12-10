import ts from "typescript";
import { describe, expect, it } from "vitest";

import { HEADER_LINES, SENT_ONCE, sentOnce } from "./emit-headers.js";

// What a generated module makes of a header that says who is calling, run.
//
// `sentOnce` is emitted as text, and what it has to get right is what it
// answers for a request, which no assertion about text can show. So the text
// is compiled the way the project it lands in would compile it, and called
// with header lines as Node hands them over: a name, its value, the next
// name. That a web framework hands it those lines, from a real socket, is
// checked where a framework is: a created project's own tests
// (`test/app.test.ts` in the service template).

type SentOnce = (raw: readonly string[], name: string) => string | undefined;

const read = new Function(
  `${
    ts.transpileModule(sentOnce.join("\n"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText
  }\nreturn ${SENT_ONCE};`,
)() as SentOnce;

const JANE = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";

describe("a header that says who is calling", () => {
  it("is what it says, when it was sent once", () => {
    const raw = ["Host", "example.test", "X-Client-Subject", JANE, "Accept", "*/*"];

    expect(read(raw, "x-client-subject")).toBe(JANE);
    expect(read(raw, "accept")).toBe("*/*");
  });

  it("is read by its name in whatever case either side wrote it", () => {
    expect(read(["X-CLIENT-SUBJECT", JANE], "x-client-subject")).toBe(JANE);
    expect(read(["x-client-subject", JANE], "X-Client-Subject")).toBe(JANE);
  });

  it("is nothing, when it was not sent", () => {
    expect(read(["Host", "example.test"], "x-client-subject")).toBeUndefined();
    expect(read([], "authorization")).toBeUndefined();
  });

  // The case this exists for. Node would hand over "CN=SOMEBODY.ELSE, CN=DOE..."
  // for the first, and the caller's own token alone for the second.
  it("is nothing, when it was sent twice", () => {
    expect(
      read(["X-Client-Subject", "CN=SOMEBODY.ELSE", "X-Client-Subject", JANE], "x-client-subject"),
    ).toBeUndefined();
    expect(
      read(["Authorization", "Bearer theirs", "Authorization", "Bearer ours"], "authorization"),
    ).toBeUndefined();
    // The same value twice is still two: nothing is believed for being repeated.
    expect(read(["X-Client-Subject", JANE, "X-Client-Subject", JANE], "x-client-subject")).toBe(
      undefined,
    );
  });

  it("is nothing, when it was sent twice under names cased differently", () => {
    expect(
      read(["X-Client-Subject", JANE, "x-client-subject", "CN=SOMEBODY.ELSE"], "X-Client-Subject"),
    ).toBeUndefined();
    expect(
      read(["authorization", "Bearer a", "AUTHORIZATION", "Bearer b"], "authorization"),
    ).toBeUndefined();
  });

  // A subject is one value with commas in it. Read from the joined form, it
  // could not be told from several.
  it("takes one value whole, commas and all", () => {
    expect(read(["x-client-subject", `${JANE}, CN=SOMEBODY.ELSE`], "x-client-subject")).toBe(
      `${JANE}, CN=SOMEBODY.ELSE`,
    );
  });

  // Names and values alternate. A value that happens to spell a header's name
  // is not that header.
  it("does not take a value for a name", () => {
    expect(read(["X-Note", "x-client-subject", "X-Client-Subject", JANE], "x-client-subject")).toBe(
      JANE,
    );
    expect(read(["X-Note", "x-client-subject"], "x-client-subject")).toBeUndefined();
  });

  it("answers an empty header as empty, which whoever asked reads as nobody", () => {
    expect(read(["X-Client-Subject", ""], "x-client-subject")).toBe("");
  });
});

// Node keeps so many header lines of a request and drops the rest without a
// word, so past some length the lines here are not the request. A caller
// sends their own subject first and filler after it, and what the proxy adds
// at the end is among what was dropped: the name is here once, and it is the
// caller's. Nothing in the lines shows it, which is why the count decides.
describe("a request with too many header lines to be believed", () => {
  const filler = (lines: number): readonly string[] =>
    Array.from({ length: lines }, (_, at) => [`X-Filler-${at}`, "1"]).flat();
  /** A request of so many header lines, the subject first among them. */
  const of = (lines: number): readonly string[] => ["X-Client-Subject", JANE, ...filler(lines - 1)];

  it("is read, one line short of the limit", () => {
    expect(of(HEADER_LINES - 1).length).toBe(2 * (HEADER_LINES - 1));
    expect(read(of(HEADER_LINES - 1), "x-client-subject")).toBe(JANE);
  });

  it("names nobody at the limit, and far past it", () => {
    expect(read(of(HEADER_LINES), "x-client-subject")).toBeUndefined();
    expect(read(of(HEADER_LINES + 1), "x-client-subject")).toBeUndefined();
    expect(read(of(1023), "x-client-subject")).toBeUndefined();
  });

  // Every header, and not only the one a caller might have repeated: which
  // lines were dropped is not known, so nothing the request says of its
  // sender stands.
  it("names nobody by any header of such a request", () => {
    const raw = [...of(HEADER_LINES - 1), "Authorization", "Bearer token"];

    expect(raw.length).toBe(2 * HEADER_LINES);
    expect(read(raw, "authorization")).toBeUndefined();
    expect(read(raw, "x-filler-0")).toBeUndefined();
  });

  it("is a hundred lines, which is where the Rust output's server refuses a request", () => {
    expect(HEADER_LINES).toBe(100);
    expect(sentOnce.join("\n")).toContain(`const HEADER_LINES = ${HEADER_LINES};`);
  });
});

// Node hands over a header's bytes as one character each. A byte above ASCII
// is then a character JavaScript has opinions about: 0xA0 is a no-break space,
// which `trim()` takes off and the Rust output's reader refuses the whole
// header for. So that the two cannot take one request for two people, a value
// that holds one is not read here either.
describe("a header whose value is not plain text", () => {
  it.each([
    ["a no-break space at its end", `${JANE} `],
    ["a no-break space at its start", ` ${JANE}`],
    ["a letter above ASCII", "CN=DOE.JOSÉ"],
    ["a next-line character", `${JANE}\u0085`],
    ["a delete", `${JANE}\u007f`],
  ])("is not read, with %s", (_, value) => {
    expect(read(["X-Client-Subject", value], "x-client-subject")).toBeUndefined();
  });

  it("is read with the spaces and tabs it came with, which are whoever asked's to take off", () => {
    expect(read(["X-Client-Subject", ` \t${JANE}\t `], "x-client-subject")).toBe(` \t${JANE}\t `);
    expect(read(["X-Client-Subject", "~ !"], "x-client-subject")).toBe("~ !");
  });
});
