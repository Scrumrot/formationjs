import type { FieldNode, FieldShape } from "@formationjs/core";
import { resourceFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { csvHelpers } from "./emit-handlers.js";
import { CSV_MESSAGES, csvReadHelpers, csvRequestHelpers } from "./emit-import.js";
import { serverNames } from "./names.js";

// What a generated handlers module reads a file of records with, run.
//
// As with the way out (`emit-csv.test.ts`), what has to be right is what a
// file's bytes are read as, which no assertion about the emitted text can
// show. So the text is compiled and called. That each framework hands it the
// bytes, and that the Rust output reads every file the same way, is checked
// where those are: examples/golden-api and examples/golden-rust.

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
        field("count", { kind: "number", integer: true }, true),
        field("tags", { kind: "array", of: { kind: "string" } }, true),
        field("note", { kind: "string" }, true),
        field("live", { kind: "boolean" }, true),
      ],
      diagnostics: [],
    },
    { operations: ["list", "create"] },
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return outcome.value;
})();

type Cell = Readonly<{ text: string; quoted: boolean }>;
type Row = Readonly<{ row: number; cells: readonly Cell[]; over: boolean }>;
type Read =
  | Readonly<{ kind: "malformed"; row: number }>
  | Readonly<{ kind: "read"; header: Row | undefined; rows: readonly Row[] }>;
type Issue = Readonly<{ row: number; path: string; message: string }>;

type Reader = Readonly<{
  sendsCsv: (contentType: string | undefined) => boolean;
  csvRead: (bytes: Uint8Array) => Read;
  unguarded: (text: string) => string;
  cellValue: (
    kind: string,
    optional: boolean,
    cell: Cell,
    choices?: readonly number[],
  ) => Readonly<{ value: unknown }> | Readonly<{ message: string }> | undefined;
  unnamed: (
    header: Row,
    columns: readonly string[],
  ) => Readonly<{ shown: readonly Issue[]; total: number }>;
  csvBody: (
    columns: readonly string[],
    row: Row,
  ) =>
    Readonly<{ body: Readonly<Record<string, unknown>> }> | Readonly<{ issues: readonly Issue[] }>;
  csvOf: (records: readonly Readonly<Record<string, unknown>>[]) => string;
}>;

const names = serverNames(resource);
const source = [
  // What the reader stands on in a handlers module, declared there by others.
  "const MAX_BODY_BYTES = 102400;",
  "const MAX_DEPTH = 64;",
  ...csvRequestHelpers(),
  ...csvReadHelpers(resource, names),
  ...csvHelpers(resource, names),
].join("\n");

const reader = new Function(
  `${
    ts.transpileModule(source.replace(/^export /gm, ""), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText
  }\nreturn { sendsCsv, csvRead, unguarded, cellValue, unnamed, csvBody, csvOf };`,
)() as Reader;

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** A file read, as its header's texts and each row's, with its row. */
const read = (file: string | Uint8Array): unknown => {
  const result = reader.csvRead(typeof file === "string" ? bytes(file) : file);

  return result.kind === "malformed"
    ? result
    : {
        header: result.header?.cells.map((cell) => cell.text),
        rows: result.rows.map((row) => [row.row, ...row.cells.map((cell) => cell.text)]),
      };
};

describe("which requests send a file of records", () => {
  it("is text/csv in any case and with any parameters, and nothing else", () => {
    ["text/csv", "TEXT/CSV", "text/csv; charset=utf-8", " \ttext/csv \t;header=present"].forEach(
      (type) => expect(reader.sendsCsv(type), type).toBe(true),
    );
    [undefined, "", "application/json", "text/plain", "text/csvx", "text/csv "].forEach((type) =>
      expect(reader.sendsCsv(type), String(type)).toBe(false),
    );
  });
});

describe("reading a file into rows", () => {
  it("takes CR LF and LF, quotes, and a last row with no line ending", () => {
    expect(read('name,price\r\n"a, ""b""",1\nc,2')).toEqual({
      header: ["name", "price"],
      rows: [
        [2, 'a, "b"', "1"],
        [3, "c", "2"],
      ],
    });
  });

  it("holds a line break in quotes in one row, and numbers rows as a spreadsheet does", () => {
    expect(read('name\n"one\r\ntwo"\n\nthree\n')).toEqual({
      header: ["name"],
      rows: [
        [2, "one\r\ntwo"],
        // The empty line is skipped, and counted.
        [4, "three"],
      ],
    });
  });

  it("takes a byte order mark off the start, and keeps one anywhere else", () => {
    expect(read("﻿name\n﻿a\n")).toEqual({ header: ["name"], rows: [[2, "﻿a"]] });
  });

  it("reads a CR alone as text, and a quote inside text as a quote", () => {
    expect(read('name,note\na\rb,c"d\n')).toEqual({
      header: ["name", "note"],
      rows: [[2, "a\rb", 'c"d']],
    });
  });

  it("tells an empty cell from empty text", () => {
    const result = reader.csvRead(bytes('a,b,c\n,"",x\n'));

    expect(result.kind === "read" && result.rows[0]?.cells).toEqual([
      { text: "", quoted: false },
      { text: "", quoted: true },
      { text: "x", quoted: false },
    ]);
  });

  it("refuses a quote that never closes, and text after one that does, on its row", () => {
    expect(read('name\na\n"b\nc\n')).toEqual({ kind: "malformed", row: 3 });
    expect(read('name\na\n\n"b"c\n')).toEqual({ kind: "malformed", row: 4 });
    expect(read('name\n"b" \n')).toEqual({ kind: "malformed", row: 2 });
    expect(read('name\n"b"\r')).toEqual({ kind: "malformed", row: 2 });
  });

  it("refuses bytes that are not UTF-8 on the row they are on", () => {
    const file = (tail: readonly number[]): Uint8Array =>
      new Uint8Array([...bytes("name\na\n"), ...bytes('"b\n'), ...tail, ...bytes('"\nc\n')]);

    // A byte that starts nothing, an overlong form, half a surrogate, and a
    // sequence cut short by the end of the file.
    expect(read(file([0xff]))).toEqual({ kind: "malformed", row: 3 });
    expect(read(file([0xc0, 0x80]))).toEqual({ kind: "malformed", row: 3 });
    expect(read(file([0xed, 0xa0, 0x80]))).toEqual({ kind: "malformed", row: 3 });
    expect(read(new Uint8Array([...bytes("name\na\n"), 0xe2, 0x82]))).toEqual({
      kind: "malformed",
      row: 3,
    });
    // An earlier stop is the one answered.
    expect(read(new Uint8Array([...bytes('name\n"a"x\nb\n'), 0xff]))).toEqual({
      kind: "malformed",
      row: 2,
    });
  });

  it("keeps a NUL as text, for the checks a create's body goes through to refuse", () => {
    expect(read("name\na\u0000b\n")).toEqual({ header: ["name"], rows: [[2, "a\u0000b"]] });
  });

  it("holds a row to as many cells as the header has columns, counting the rest", () => {
    const result = reader.csvRead(bytes("a,b\n1,2,3,4\n1\n"));

    expect(
      result.kind === "read" && result.rows.map((row) => [row.cells.length, row.over]),
    ).toEqual([
      [2, true],
      [1, false],
    ]);
  });

  it("has no header in an empty file, or one of empty lines", () => {
    expect(read("")).toEqual({ header: undefined, rows: [] });
    expect(read("﻿\r\n\n")).toEqual({ header: undefined, rows: [] });
  });

  it("keeps one row past the most a file may hold, and no more", () => {
    const result = reader.csvRead(bytes(`name\n${"a\n".repeat(10_050)}`));

    expect(result.kind === "read" && result.rows.length).toBe(10_001);
    expect(result.kind === "read" && result.rows[10_000]?.row).toBe(10_002);
  });
});

describe("reading what a hostile file is made of, in linear time", () => {
  const MIB = 5 * 1024 * 1024;
  // Far over what a linear read takes, even beside a whole suite at once
  // (about a second alone), and far under what a quadratic one would: five
  // mebibytes read once for each byte is hours.
  const LINEAR = 30_000;
  const timed = (file: string): number => {
    const started = performance.now();

    reader.csvRead(bytes(file));

    return performance.now() - started;
  };

  it("reads five mebibytes of one cell, quoted and not", () => {
    expect(timed(`name\n"${"x".repeat(MIB - 8)}"\n`)).toBeLessThan(LINEAR);
    expect(timed(`name\n${"x".repeat(MIB - 8)}\n`)).toBeLessThan(LINEAR);
    expect(read(`name\n"${"x".repeat(MIB)}`)).toEqual({ kind: "malformed", row: 2 });
  });

  it("reads five mebibytes of commas, in a header and in a row", () => {
    expect(timed(",".repeat(MIB))).toBeLessThan(LINEAR);
    expect(timed(`a,b\n${",".repeat(MIB)}`)).toBeLessThan(LINEAR);
  });

  it("reads five mebibytes of quotes and of line endings", () => {
    expect(timed('"'.repeat(MIB))).toBeLessThan(LINEAR);
    expect(timed(`name\n${"\n".repeat(MIB)}`)).toBeLessThan(LINEAR);
    expect(timed(`name\n${"\r".repeat(MIB)}`)).toBeLessThan(LINEAR);
  });

  it("finds the first byte that is not UTF-8 in five mebibytes that are", () => {
    const file = new Uint8Array(MIB + 1).fill(0x61);

    file[MIB] = 0xff;
    expect(reader.csvRead(file)).toEqual({ kind: "malformed", row: 1 });
  });
});

describe("a cell as its field's value", () => {
  const cell = (text: string, quoted = false): Cell => ({ text, quoted });

  it("leaves an empty cell out where it may be, and makes it null where it may not", () => {
    expect(reader.cellValue("text", true, cell(""))).toBeUndefined();
    expect(reader.cellValue("number", false, cell(""))).toEqual({ value: null });
    expect(reader.cellValue("text", true, cell("", true))).toEqual({ value: "" });
    expect(reader.cellValue("choice", false, cell("2"), [1, 2])).toEqual({ value: 2 });
    expect(reader.cellValue("choice", false, cell("low"), [1, 2])).toEqual({ value: "low" });
  });

  it("takes the way out's guard off text, and off a number", () => {
    expect(reader.unguarded("'=1+1")).toBe("=1+1");
    expect(reader.unguarded("''=1")).toBe("'=1");
    expect(reader.unguarded("'''-1")).toBe("''-1");
    expect(reader.unguarded("'a")).toBe("'a");
    expect(reader.unguarded("'")).toBe("'");
    expect(reader.unguarded("-5")).toBe("-5");
    expect(reader.cellValue("number", false, cell("'-5"))).toEqual({ value: -5 });
  });

  it("reads a number as JSON spells one and nothing else", () => {
    expect(reader.cellValue("number", false, cell("-0.5e3"))).toEqual({ value: -500 });
    expect(reader.cellValue("integer", false, cell("12.0"))).toEqual({ value: 12 });
    [
      "+1",
      "1,000",
      "0x10",
      " 1",
      "1 ",
      ".5",
      "5.",
      "007",
      "Infinity",
      "NaN",
      "1e999",
      '"1"',
    ].forEach((text) =>
      expect(reader.cellValue("number", false, cell(text)), text).toEqual({
        message: CSV_MESSAGES.number,
      }),
    );
    expect(reader.cellValue("integer", false, cell("1.5"))).toEqual({
      message: CSV_MESSAGES.integer,
    });
  });

  it("reads true and false in any case", () => {
    expect(reader.cellValue("boolean", false, cell("TRUE"))).toEqual({ value: true });
    expect(reader.cellValue("boolean", false, cell("False"))).toEqual({ value: false });
    expect(reader.cellValue("boolean", false, cell("yes"))).toEqual({
      message: CSV_MESSAGES.boolean,
    });
  });

  it("reads a group or a list as its JSON, held to a body's bounds", () => {
    expect(reader.cellValue("json", false, cell('["a","]"]'))).toEqual({ value: ["a", "]"] });
    expect(reader.cellValue("json", false, cell("[a]"))).toEqual({ message: CSV_MESSAGES.json });
    expect(reader.cellValue("json", false, cell(`${"[".repeat(65)}${"]".repeat(65)}`))).toEqual({
      message: CSV_MESSAGES.tooDeep,
    });
    expect(reader.cellValue("json", false, cell(`"${"x".repeat(102_400)}"`))).toEqual({
      message: CSV_MESSAGES.json,
    });
  });
});

describe("the columns of a file", () => {
  const header = (texts: readonly string[]): Row => ({
    row: 1,
    cells: texts.map((text) => ({ text, quoted: false })),
    over: false,
  });

  it("are fields a create takes, each once", () => {
    expect(reader.unnamed(header(["name", "price"]), ["name", "price"])).toEqual({
      shown: [],
      total: 0,
    });
    expect(
      reader.unnamed(header(["id", "name", "name", "constructor"]), [
        "id",
        "name",
        "name",
        "constructor",
      ]),
    ).toEqual({
      shown: [
        { row: 1, path: "id", message: CSV_MESSAGES.unknown },
        { row: 1, path: "name", message: CSV_MESSAGES.repeated },
        { row: 1, path: "constructor", message: CSV_MESSAGES.unknown },
      ],
      total: 3,
    });
  });

  it("are counted past the issues shown, however many there are", () => {
    const columns = Array.from({ length: 10_000 }, (_, at) => `c${at}`);
    const refused = reader.unnamed(header(columns), columns);

    expect(refused.shown).toHaveLength(100);
    expect(refused.total).toBe(10_000);
  });
});

describe("a row as the body of a create", () => {
  const row = (texts: readonly (string | Cell)[], over = false): Row => ({
    row: 7,
    cells: texts.map((text) => (typeof text === "string" ? { text, quoted: false } : text)),
    over,
  });

  it("is what the cells hold, leaving out what may be left out", () => {
    expect(
      reader.csvBody(
        ["name", "price", "tags", "note", "live"],
        row(["a", "'-1.5", '["x"]', "", "TRUE"]),
      ),
    ).toEqual({ body: { name: "a", price: -1.5, tags: ["x"], live: true } });
    // Fewer cells than columns: the rest are empty.
    expect(reader.csvBody(["name", "price", "note"], row(["a", "1"]))).toEqual({
      body: { name: "a", price: 1 },
    });
  });

  it("says what is wrong with each cell, and with a row of too many", () => {
    expect(reader.csvBody(["name", "price", "count"], row(["a", "x", "1.5"]))).toEqual({
      issues: [
        { row: 7, path: "price", message: CSV_MESSAGES.number },
        { row: 7, path: "count", message: CSV_MESSAGES.integer },
      ],
    });
    expect(reader.csvBody(["name"], row(["a"], true))).toEqual({
      issues: [{ row: 7, path: "", message: CSV_MESSAGES.overlong }],
    });
  });
});

describe("the way out and the way in", () => {
  it("read back what was written, cell for cell", () => {
    const records = [
      { name: "=1+1", price: -5, note: "'=1", tags: ["a,b", 'c"d'] },
      { name: "''-1", price: 0.1, note: "-5", live: false },
      { name: 'a, "b"\r\nc', price: 1e21, note: " lead" },
      { name: "", price: 2, note: "" },
    ];
    const file = reader.csvRead(bytes(reader.csvOf(records)));

    expect(file.kind).toBe("read");
    if (file.kind !== "read" || file.header === undefined) return;

    // The key the list writes is the server's, and not taken back in.
    const columns = file.header.cells.map((cell) => reader.unguarded(cell.text)).slice(1);
    const bodies = file.rows.map((row) =>
      reader.csvBody(columns, { ...row, cells: row.cells.slice(1) }),
    );

    expect(bodies).toEqual(records.map((record) => ({ body: record })));
  });
});
