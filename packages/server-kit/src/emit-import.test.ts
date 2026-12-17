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
type Row = Readonly<{ row: number; cells: readonly Cell[]; over: number }>;
type Read =
  | Readonly<{ kind: "malformed"; row: number }>
  | Readonly<{ kind: "read"; header: Row | undefined; rows: readonly Row[] }>;
type Issue = Readonly<{ row: number; path: string; message: string }>;

type Reader = Readonly<{
  sendsCsv: (contentType: string | undefined) => boolean;
  csvRead: (bytes: Uint8Array) => Read;
  csvRows: (
    text: string,
    most: number,
    stretch?: number,
  ) => Readonly<{
    row: number;
    header: Row | undefined;
    rows: readonly Row[];
    malformed: number | undefined;
  }>;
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
  }\nreturn { sendsCsv, csvRead, csvRows, unguarded, cellValue, unnamed, csvBody, csvOf };`,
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
      [2, 2],
      [1, 0],
    ]);
  });

  it("holds the first row to the fields a create takes and the issues shown, counting the rest", () => {
    // Six fields and a hundred issues: 106 cells kept of 150, and of 5,000,000.
    const wide = reader.csvRead(bytes(`${"x,".repeat(149)}x\n`));
    const widest = reader.csvRead(bytes(",".repeat(4_999_999)));

    expect(wide.kind === "read" && [wide.header?.cells.length, wide.header?.over]).toEqual([
      106, 44,
    ]);
    expect(widest.kind === "read" && [widest.header?.cells.length, widest.header?.over]).toEqual([
      106, 4_999_894,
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

describe("reading a file a stretch at a time", () => {
  // Every text of up to seven characters over what a file's grammar turns on,
  // and longer ones made by a fixed rule, each read whole and then in stretches
  // of every small size: where a stretch ends must not change what is read.
  const ALPHABET = ['"', ",", "\r", "\n", "a", "'"];
  const texts = (length: number): readonly string[] =>
    length === 0
      ? [""]
      : texts(length - 1).flatMap((text) => ALPHABET.map((letter) => `${text}${letter}`));
  // A generator with a fixed seed, so that a failure is the same one next time.
  const made = (count: number, length: number): readonly string[] =>
    Array.from({ length: count }, (_, which) =>
      Array.from({ length }, (_, at) => {
        const mixed = Math.imul(which * 2_654_435_761 + at * 40_503 + 12_345, 1_103_515_245);

        // Quotes and commas more often than not, which is where reading goes wrong.
        return ['"', '"', ",", "\r", "\n", "a", "'", '"'][(mixed >>> 16) % 8] ?? "a";
      }).join(""),
    );
  const told = (text: string, stretch?: number): unknown => {
    const { row, header, rows, malformed } = reader.csvRows(text, 3, stretch);

    return { row, header, rows, malformed };
  };

  it("reads the same rows whatever the stretch", () => {
    const differing = [...texts(6), ...made(2_000, 40)].flatMap((text) => {
      const whole = JSON.stringify(told(text, 1_000_000));

      return [1, 2, 3, 5, 7, 16].flatMap((stretch) =>
        JSON.stringify(told(text, stretch)) === whole ? [] : [{ text, stretch }],
      );
    });

    expect(differing).toEqual([]);
  });

  it("reads a cell in quotes that is longer than many stretches", () => {
    const long = `a,"${'x""y,\r\n'.repeat(500)}",b\n"c"`;

    expect(told(long, 16)).toEqual(told(long, 1_000_000));
    expect(reader.csvRows(long, 3, 16).header?.cells.map((cell) => cell.text)).toEqual([
      "a",
      'x"y,\r\n'.repeat(500),
      "b",
    ]);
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
    over: 0,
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

  it("count each column past what a first row is kept to, unread", () => {
    const columns = Array.from({ length: 106 }, (_, at) => `c${at}`);

    expect(reader.unnamed({ ...header(columns), over: 9_894 }, columns).total).toBe(10_000);
  });
});

describe("a row as the body of a create", () => {
  const row = (texts: readonly (string | Cell)[], over = 0): Row => ({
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
    expect(reader.csvBody(["name"], row(["a"], 1))).toEqual({
      issues: [{ row: 7, path: "", message: CSV_MESSAGES.overlong }],
    });
  });

  it("holds a row to the bytes a create's body may be, counted as UTF-8", () => {
    const oversize = { issues: [{ row: 7, path: "", message: CSV_MESSAGES.oversize }] };

    // 102,400 bytes is a body's most: as many is a record, and one more is not.
    expect(reader.csvBody(["name", "note"], row(["x".repeat(102_399), "y"]))).toEqual({
      body: { name: "x".repeat(102_399), note: "y" },
    });
    expect(reader.csvBody(["name", "note"], row(["x".repeat(102_399), "yz"]))).toEqual(oversize);
    // Two bytes each, so half as many characters are as many bytes.
    expect(reader.csvBody(["name"], row(["é".repeat(51_200)]))).toHaveProperty("body");
    expect(reader.csvBody(["name"], row([`${"é".repeat(51_200)}x`]))).toEqual(oversize);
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

  it("read back text, and what is not text, in a field that may hold either", () => {
    const loose = (() => {
      const outcome = resourceFromForm(
        {
          name: "Reading",
          fields: [
            field("value", {
              kind: "union",
              variants: [{ kind: "string" }, { kind: "number", integer: false }],
            }),
            field("payload", { kind: "unsupported", reason: "it has no type" }, true),
          ],
          diagnostics: [],
        },
        { operations: ["list", "create"] },
      );

      if (outcome.kind === "failed") throw new Error("resource did not derive");

      return outcome.value;
    })();
    const looseNames = serverNames(loose);
    const both = new Function(
      `${
        ts.transpileModule(
          [
            "const MAX_BODY_BYTES = 102400;",
            "const MAX_DEPTH = 64;",
            ...csvRequestHelpers(),
            ...csvReadHelpers(loose, looseNames),
            ...csvHelpers(loose, looseNames),
          ]
            .join("\n")
            .replace(/^export /gm, ""),
          { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
        ).outputText
      }\nreturn { csvRead, unguarded, csvBody, csvOf };`,
    )() as Pick<Reader, "csvRead" | "unguarded" | "csvBody" | "csvOf">;
    // Text that spells a number, a word, a formula, nothing, and JSON of its
    // own, each of which a bare cell would be read back as something else or
    // refused; then what is not text.
    const records = [
      { value: "5", payload: "true" },
      { value: "open", payload: "=1+1" },
      { value: "", payload: '{"a":1}' },
      { value: "'-1", payload: 'a, "b"\r\nc' },
      { value: -5, payload: { a: [1, "x"] } },
      { value: 1.5, payload: false },
      { value: 0 },
    ];
    const file = both.csvRead(bytes(both.csvOf(records)));

    expect(file.kind).toBe("read");
    if (file.kind !== "read" || file.header === undefined) return;

    const columns = file.header.cells.map((cell) => both.unguarded(cell.text)).slice(1);

    expect(
      file.rows.map((row) => both.csvBody(columns, { ...row, cells: row.cells.slice(1) })),
    ).toEqual(records.map((record) => ({ body: record })));
  });
});
