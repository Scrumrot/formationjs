import type { FieldNode, FieldShape } from "@formationjs/core";
import { resourceFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { csvHelpers, csvSpelled } from "./emit-handlers.js";
import { serverNames } from "./names.js";

// What a generated handlers module writes for a list asked for as CSV, run.
//
// The helpers are emitted as text, and what they have to get right is the
// bytes of a file, which no assertion about text can show. So the text is
// compiled the way the project it lands in would compile it, and called. That
// each framework sends those bytes with the right headers, and that the Rust
// output writes the same ones, is checked where they are: examples/golden-api
// and examples/golden-rust/spec/agreement.test.ts.

const field = (name: string, shape: FieldShape, optional = false): FieldNode => ({
  path: [name],
  label: name,
  optional,
  nullable: optional,
  shape,
});

const resource = (() => {
  const outcome = resourceFromForm(
    {
      name: "Part",
      fields: [
        field("name", { kind: "string" }),
        field("price", { kind: "number", integer: false }),
        field("tags", { kind: "array", of: { kind: "string" } }),
        field("note", { kind: "string" }, true),
        field("live", { kind: "boolean" }),
      ],
      diagnostics: [],
    },
    { operations: ["list"] },
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return outcome.value;
})();

type Csv = Readonly<{
  asksForCsv: (accept: string | undefined) => boolean;
  csvOf: (records: readonly Readonly<Record<string, unknown>>[]) => string;
}>;

const { asksForCsv, csvOf } = new Function(
  `${
    ts.transpileModule(csvHelpers(resource, serverNames(resource)).join("\n"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText
  }\nreturn { asksForCsv, csvOf };`,
)() as Csv;

const BOM = "\uFEFF";
const HEADER = "id,name,price,tags,note,live\r\n";
const part = (overrides: Readonly<Record<string, unknown>>) => ({
  id: "p-1",
  name: "Widget",
  price: 2,
  tags: [],
  live: true,
  ...overrides,
});
/** The one row a record is written as, without the BOM and the header before it. */
const row = (overrides: Readonly<Record<string, unknown>>): string =>
  csvOf([part(overrides)]).slice(BOM.length + HEADER.length);

describe("a list as CSV", () => {
  it("starts with a BOM and a row of the columns, and ends every row with CR LF", () => {
    expect(csvOf([])).toBe(`${BOM}${HEADER}`);
    expect(csvOf([part({}), part({ id: "p-2" })])).toBe(
      `${BOM}${HEADER}p-1,Widget,2,[],,true\r\np-2,Widget,2,[],,true\r\n`,
    );
  });

  it("quotes text that holds a quote, a comma or a line break, and doubles its quotes", () => {
    expect(row({ name: "a,b" })).toBe('p-1,"a,b",2,[],,true\r\n');
    expect(row({ name: '5" bolt' })).toBe('p-1,"5"" bolt",2,[],,true\r\n');
    expect(row({ name: "one\r\ntwo" })).toBe('p-1,"one\r\ntwo",2,[],,true\r\n');
    expect(row({ name: "one\ntwo" })).toBe('p-1,"one\ntwo",2,[],,true\r\n');
    expect(row({ name: " lead" })).toBe('p-1," lead",2,[],,true\r\n');
    expect(row({ name: "trail " })).toBe('p-1,"trail ",2,[],,true\r\n');
    expect(row({ name: "Café ☕ 😀" })).toBe("p-1,Café ☕ 😀,2,[],,true\r\n");
  });

  it("tells null and a value left out from empty text", () => {
    expect(row({ note: null })).toBe("p-1,Widget,2,[],,true\r\n");
    expect(row({ note: undefined })).toBe("p-1,Widget,2,[],,true\r\n");
    expect(row({ note: "" })).toBe('p-1,Widget,2,[],"",true\r\n');
  });

  it("writes a number and a true or false as the JSON does, a negative one unguarded", () => {
    expect(row({ price: -5 })).toBe("p-1,Widget,-5,[],,true\r\n");
    expect(row({ price: 0.1 })).toBe("p-1,Widget,0.1,[],,true\r\n");
    expect(row({ price: 1e21 })).toBe("p-1,Widget,1e+21,[],,true\r\n");
    expect(row({ price: 1e-7 })).toBe("p-1,Widget,1e-7,[],,true\r\n");
    expect(row({ price: 9007199254740991 })).toBe("p-1,Widget,9007199254740991,[],,true\r\n");
    expect(row({ live: false })).toBe("p-1,Widget,2,[],,false\r\n");
  });

  // OWASP's CSV injection: a cell a spreadsheet would run.
  it("puts a quote before text a spreadsheet would take for a formula, and quotes it", () => {
    expect(row({ name: "=1+1" })).toBe('p-1,"\'=1+1",2,[],,true\r\n');
    expect(row({ name: "+1" })).toBe('p-1,"\'+1",2,[],,true\r\n');
    expect(row({ name: "-1" })).toBe('p-1,"\'-1",2,[],,true\r\n');
    expect(row({ name: "@SUM(A1)" })).toBe('p-1,"\'@SUM(A1)",2,[],,true\r\n');
    expect(row({ name: "\t=1" })).toBe('p-1,"\'\t=1",2,[],,true\r\n');
    expect(row({ name: "\r=1" })).toBe('p-1,"\'\r=1",2,[],,true\r\n');
    expect(row({ name: '=HYPERLINK("x")' })).toBe('p-1,"\'=HYPERLINK(""x"")",2,[],,true\r\n');
    // Only at the start.
    expect(row({ name: "a=b" })).toBe("p-1,a=b,2,[],,true\r\n");
  });

  // What reads a file back takes one quote off a guarded cell. Text written
  // with quotes of its own before a formula has to come back with all of them.
  it("puts one more quote before text that has its own before a formula, and before no other", () => {
    expect(row({ name: "'=1" })).toBe("p-1,\"''=1\",2,[],,true\r\n");
    expect(row({ name: "''-1" })).toBe("p-1,\"'''-1\",2,[],,true\r\n");
    expect(row({ name: "'a" })).toBe("p-1,'a,2,[],,true\r\n");
    expect(row({ name: "'" })).toBe("p-1,',2,[],,true\r\n");
  });

  it("writes a list or an object as its JSON, quoted like any text", () => {
    expect(row({ tags: ["a", "b,c"] })).toBe('p-1,Widget,2,"[""a"",""b,c""]",,true\r\n');
    expect(row({ tags: [{ n: -1.5, at: null }] })).toBe(
      'p-1,Widget,2,"[{""n"":-1.5,""at"":null}]",,true\r\n',
    );
  });

  it("has no cell for a value that is not one of its columns", () => {
    expect(row({ constructor: "x", extra: 1 })).toBe("p-1,Widget,2,[],,true\r\n");
  });
});

describe("a column that may hold text or something else", () => {
  // A field of several types, one of none that is known, and a file: each is
  // read back as JSON by a file taken in, and so is written as JSON.
  const loose = (() => {
    const outcome = resourceFromForm(
      {
        name: "Reading",
        fields: [
          field("name", { kind: "string" }),
          field("value", {
            kind: "union",
            variants: [{ kind: "string" }, { kind: "number", integer: false }],
          }),
          field("payload", { kind: "unsupported", reason: "it has no type" }, true),
          field("tags", { kind: "array", of: { kind: "string" } }),
        ],
        diagnostics: [],
      },
      { operations: ["list"] },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return outcome.value;
  })();
  const text = csvHelpers(loose, serverNames(loose)).join("\n");
  const written = (
    new Function(
      `${
        ts.transpileModule(text, {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText
      }\nreturn { csvOf };`,
    )() as Pick<Csv, "csvOf">
  ).csvOf;
  const cells = (record: Readonly<Record<string, unknown>>): string =>
    written([{ id: "r-1", name: "n", tags: [], ...record }]).split("\r\n")[1] ?? "";

  it("is named, and no other column is", () => {
    expect(csvSpelled(loose)).toEqual(["value", "payload"]);
    expect(text).toContain('const AS_JSON: readonly string[] = ["value", "payload"];');
    // A group or a list is its JSON already, and text is text.
    expect(csvSpelled(resource)).toEqual([]);
    expect(csvHelpers(resource, serverNames(resource)).join("\n")).not.toContain("AS_JSON");
  });

  it("has text written as its JSON, in quotes, with no guard before it", () => {
    expect(cells({ value: "open" })).toBe('r-1,n,"""open""",,[]');
    expect(cells({ value: "5" })).toBe('r-1,n,"""5""",,[]');
    expect(cells({ value: "=1+1", payload: "" })).toBe('r-1,n,"""=1+1""","""""",[]');
    expect(cells({ value: 'a"b\n' })).toBe('r-1,n,"""a\\""b\\n""",,[]');
  });

  it("has anything else written as it is in any column", () => {
    expect(cells({ value: -5, payload: true })).toBe("r-1,n,-5,true,[]");
    expect(cells({ value: 0.5, payload: null })).toBe("r-1,n,0.5,,[]");
    expect(cells({ value: 1, payload: { a: ["x"] } })).toBe('r-1,n,1,"{""a"":[""x""]}",[]');
    // Text in a column that only ever holds text is bare, as it always was.
    expect(cells({ name: "open", value: 1 })).toBe("r-1,open,1,,[]");
  });
});

describe("whether a list is asked for as CSV", () => {
  it("is, where an entry of Accept names text/csv, in any case and with any parameters", () => {
    expect(asksForCsv("text/csv")).toBe(true);
    expect(asksForCsv("TEXT/CSV")).toBe(true);
    expect(asksForCsv("text/csv; charset=utf-8")).toBe(true);
    expect(asksForCsv("application/json;q=0.9, text/csv")).toBe(true);
    expect(asksForCsv("text/csv;q=0.1")).toBe(true);
    expect(asksForCsv(" \ttext/csv \t")).toBe(true);
  });

  it("is not, for an entry with q=0, a wildcard, another type or none", () => {
    expect(asksForCsv(undefined)).toBe(false);
    expect(asksForCsv("")).toBe(false);
    expect(asksForCsv("*/*")).toBe(false);
    expect(asksForCsv("text/*")).toBe(false);
    expect(asksForCsv("application/json")).toBe(false);
    expect(asksForCsv("text/csv;q=0")).toBe(false);
    expect(asksForCsv("text/csv; Q=0.000")).toBe(false);
    expect(asksForCsv("text/csvx")).toBe(false);
  });

  it("is not, where the header holds anything but printable ASCII", () => {
    expect(asksForCsv("text/csv, café")).toBe(false);
  });

  it("is not, where JSON is weighed more than CSV: a client that would sooner have it gets it", () => {
    // Every entry that named text/csv with a weight above nothing was a
    // request for CSV, whatever else the header preferred to it.
    expect(asksForCsv("application/json, text/csv;q=0.1")).toBe(false);
    expect(asksForCsv("text/csv;q=0.8, application/json;q=0.9")).toBe(false);
    expect(asksForCsv("text/csv;q=0.001, application/json;q=0.002")).toBe(false);
    // JSON is what "anything" is answered with, so a wildcard weighs for it,
    // the nearer one first: `application/*` before `*/*`.
    expect(asksForCsv("text/csv;q=0.5, */*")).toBe(false);
    expect(asksForCsv("text/csv;q=0.5, application/*;q=0.6, */*;q=0.1")).toBe(false);
  });

  it("is, where CSV is weighed as much as JSON or more: it was named, and JSON was not preferred", () => {
    expect(asksForCsv("application/json, text/csv")).toBe(true);
    expect(asksForCsv("text/csv, */*")).toBe(true);
    expect(asksForCsv("text/csv, */*;q=0.8")).toBe(true);
    expect(asksForCsv("text/csv;q=0.5, application/json;q=0.5")).toBe(true);
    expect(asksForCsv("text/csv;q=0.5, application/*;q=0.1, */*")).toBe(true);
    expect(asksForCsv("text/csv;q=0.5, application/json;q=0.4, */*")).toBe(true);
    expect(asksForCsv("text/csv;q=1.000, application/json;q=1")).toBe(true);
    // Nothing else these routes answer with is weighed: only JSON is.
    expect(asksForCsv("text/html, text/csv;q=0.1")).toBe(true);
    // A weight HTTP does not write is no weight: the entry is taken whole.
    expect(asksForCsv("application/json;q=0.5, text/csv;q=2")).toBe(true);
    expect(asksForCsv("application/json, text/csv;q=0.1234")).toBe(true);
  });

  it("answers the headers the Rust output's own tests hold as it does: one table for the two", () => {
    // Every header in this file is asked of the Rust output too, by the tests
    // it is generated with (`reads_accept_as_the_typescript_output_does`, in
    // `packages/api-axum`). These are the ones written for it first.
    [
      "text/csv",
      "TEXT/CSV",
      "text/csv; charset=utf-8",
      "application/json;q=0.9, text/csv",
      "text/csv;q=0.1",
      " \ttext/csv \t",
      "text/csv, application/json",
      "text/csv;q=0.5, application/json;q=0.5",
      "text/csv, */*;q=0.8",
      'text/csv; ext="a,b"',
      'text/csv; ext="a\\"b;q=0"',
      "text/csv;q=1.000;q=1",
      "text/csv;q=0.5000, application/json;q=0.9",
      "text/csv;",
      "text/csv;;q=0.5",
      "text/csv;q=0.5,;application/json",
      "text/csv;q=0.5, ;application/json",
    ].forEach((accept) => {
      expect(asksForCsv(accept), accept).toBe(true);
    });
    [
      "",
      "*/*",
      "text/*",
      "application/json",
      "text/csv;q=0",
      "text/csv; Q=0.000",
      "text/csvx",
      "application/json, text/csv;q=0.1",
      "text/csv;q=0.5, */*",
      "text/csv;q=0.5, application/*;q=0.6",
      "text/csv;q=0.8, */*;q=0.1, application/json",
      'text/csv; ext="a,b"; q=0',
      'text/csv; ext="a',
      "text/csv;q=1;q=0",
      "text/csv;q=0., text/csv;q=0.000",
      // What is before an entry's first semicolon is its type, and nothing
      // there is no type: `;text/csv` is a parameter, and its type is none.
      // Two lines of the header are one list, whether joined with `,` or `, `.
      ";text/csv",
      " ;text/csv",
      ";;text/csv",
      "text/html,;text/csv",
      "text/html, ;text/csv",
    ].forEach((accept) => {
      expect(asksForCsv(accept), accept).toBe(false);
    });
  });

  it("is, where text/csv is named twice and once with a weight: the most it was given", () => {
    expect(asksForCsv("text/csv;q=0, text/csv")).toBe(true);
    expect(asksForCsv("text/csv;q=0.2, application/json;q=0.5, text/csv;q=0.9")).toBe(true);
    expect(asksForCsv("text/csv, application/json;q=0.5, application/json")).toBe(true);
    expect(asksForCsv("text/csv;q=0.7, application/json;q=0.5, application/json")).toBe(false);
  });

  it("takes the less of two weights one entry states: a weight of nothing among them is still nothing", () => {
    // As it was before weights were compared, and as the Rust routes answer.
    expect(asksForCsv("text/csv;q=1;q=0")).toBe(false);
    expect(asksForCsv("text/csv;q=0;q=1")).toBe(false);
    expect(asksForCsv("text/csv;q=0.9;q=0.2, application/json;q=0.5")).toBe(false);
    expect(asksForCsv("text/csv;q=0.9;q=0.6, application/json;q=0.5")).toBe(true);
    expect(asksForCsv("text/csv, application/json;q=1;q=0")).toBe(true);
  });

  it("reads a comma or a semicolon inside quotes as part of a parameter, and not as the end of one", () => {
    // Cut at every comma, `ext="a,b"; q=0` was two entries, and the weight of
    // nothing was the second one's: the first asked for CSV.
    expect(asksForCsv('text/csv; ext="a,b"; q=0')).toBe(false);
    expect(asksForCsv('text/csv; ext="a;b"; q=0')).toBe(false);
    expect(asksForCsv('text/csv; ext="a\\",b"; q=0')).toBe(false);
    expect(asksForCsv('application/json; ext=", text/csv"')).toBe(false);
    expect(asksForCsv('application/json; ext="; q=0", text/csv;q=0.5')).toBe(false);
    // And one that is only text in quotes is no weight.
    expect(asksForCsv('text/csv; ext="q=0"')).toBe(true);
    expect(asksForCsv('text/csv; ext="a,b"')).toBe(true);
    expect(asksForCsv('text/csv; ext="a,b", application/json;q=0.5')).toBe(true);
  });

  it("is not, where a quote is opened and never closed: there is no telling where an entry ends", () => {
    expect(asksForCsv('text/csv; ext="a')).toBe(false);
    expect(asksForCsv('application/json; ext=", text/csv')).toBe(false);
  });
});
