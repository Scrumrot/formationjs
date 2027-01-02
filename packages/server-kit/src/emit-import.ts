import type { FieldNode } from "@formationjs/core";
import { tsString } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { fieldName, inputFields, supports } from "@formationjs/resource";

import type { ServerNames } from "./names.js";

/**
 * How many records a list answered as CSV holds when it is not told, and the
 * most it will; and the most a file taken in may hold. One number for all
 * three, and far past a page: a file of records is asked for to have all of
 * them, and one cut at 50 would look whole and not be. Bounded all the same,
 * so that one request cannot have a table of any size written out at once,
 * or taken in; a list longer than this says so, with its total, and is had in
 * parts with `offset`.
 */
export const CSV_LIMIT = 10_000;

/**
 * A file of records taken in: what the handlers module reads a CSV file with,
 * and the numbers and the words it answers in.
 *
 * It is the way out (`csvHelpers`, in `emit-handlers.ts`) undone. A file the
 * list wrote is read back as the records it was written from, but for the
 * columns the server writes itself, which a create does not take and which a
 * file is refused for naming: taken back in unchanged, a file of every record
 * would store each a second time.
 *
 * Every rule here is written so that it can be written in Rust too, to the
 * byte: `@formationjs/api-axum` reads a file by the same rules, and
 * `examples/golden-rust` holds the two to each other. That is why a header is
 * read as ASCII or not at all, why a number is read as JSON reads one and not
 * as either language would, and why a cell of JSON is measured for how deep it
 * nests before it is parsed: serde_json gives up at a depth JavaScript does not.
 */

/**
 * The most bytes a file of records may be: 5 MiB. A JSON body stays at
 * `MAX_BODY_BYTES`; a file is a body of its own kind, and each binding reads
 * one up to this and no further. Ten thousand records of a few hundred bytes
 * each fit, and a request cannot have more than this held in memory.
 */
export const MAX_CSV_BYTES = 5 * 1024 * 1024;

/**
 * How many issues a 422 for a file lists, with how many there were in all. A
 * file of ten thousand bad rows is ten thousand issues, which nobody reads and
 * every client has to hold; the first hundred say what is wrong, and the count
 * says how much.
 */
export const CSV_ISSUES_SHOWN = 100;

/** What a file is refused for, in every language alike. */
export const CSV_MESSAGES = {
  noHeader: "Has no row naming the columns",
  unknown: "Not a field a record is created with",
  repeated: "Named more than once",
  tooMany: `Is past the ${CSV_LIMIT} records a file may hold`,
  overlong: "Has more cells than the first row has columns",
  oversize: "Holds more than a record may",
  number: "Must be a number",
  integer: "Must be a whole number",
  boolean: "Must be true or false",
  json: "Must be JSON",
  tooDeep: "Nested more than 64 levels deep",
  taken: "Is the key of a record there is already",
  again: "Is the key of a record before it in the file",
} as const;

/**
 * How a cell is read as its field's value. Text is the cell; a number is the
 * cell as JSON spells one; true or false is either word, in any case; anything
 * else (a group, a list, a field of more than one kind or of none) is the
 * cell's JSON text. It is what the way out wrote of each, read back.
 */
export type CsvKind = "text" | "choice" | "number" | "integer" | "boolean" | "json";

// No `default` arm: a new kind of field has to say how a cell is read as one.
export const csvKind = (field: FieldNode): CsvKind => {
  switch (field.shape.kind) {
    case "string":
    case "date":
      return "text";
    // Options that are numbers are written as numbers, and read back as the
    // option a cell spells. Text alone is text.
    case "enum":
      return field.shape.options.some((option) => typeof option.value === "number")
        ? "choice"
        : "text";
    case "number":
      return field.shape.integer ? "integer" : "number";
    case "boolean":
      return "boolean";
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return "json";
  }
};

/**
 * The columns a file may have: each field a create takes, in the schema's
 * order, with how its cell is read and whether a create may leave it out.
 */
export const csvFields = (
  resource: Resource,
): readonly Readonly<{
  name: string;
  kind: CsvKind;
  optional: boolean;
  /** The options that are numbers, of a field read as a choice among them. */
  choices: readonly number[];
}>[] =>
  inputFields(resource).map((field) => ({
    name: fieldName(field),
    kind: csvKind(field),
    optional: field.optional,
    choices:
      field.shape.kind === "enum"
        ? field.shape.options.flatMap((option) =>
            typeof option.value === "number" ? [option.value] : [],
          )
        : [],
  }));

/**
 * Whether a resource takes a file of records: wherever it has a create, and no
 * two of its records have to differ by more than their key.
 *
 * A file of those is not taken in yet. Each row would have to be held against
 * the records there are and against the rows before it, and told of by its
 * row, and neither repository does that so far. Every row sent as JSON is held
 * to it, so what is missing is the file and not the rule.
 */
export const takesCsv = (resource: Resource): boolean =>
  supports(resource, "create") && (resource.uniques ?? []).length === 0;

/** A backtick, for generated comments written in a raw template below. */
const TICK = "`";

/**
 * What a binding asks of a request before it reads its body, exported from
 * the handlers module: whether the body is a file of records, and how many
 * bytes of one it may read.
 */
export const csvRequestHelpers = (): readonly string[] =>
  String.raw`/**
 * The most bytes a file of records may be (5 MiB), as ${TICK}MAX_BODY_BYTES${TICK} is for a
 * JSON body: a binding reads a body it hands ${TICK}createFromCsv${TICK} up to this and no
 * further, and passes ${TICK}TOO_LARGE${TICK} in place of one that is more.
 */
export const MAX_CSV_BYTES = ${MAX_CSV_BYTES};

/**
 * Whether a request's ${TICK}Content-Type${TICK} says its body is a file of records: whether
 * its type is ${TICK}text/csv${TICK}, in any case and whatever parameters follow it. Any
 * other body is a create's, read as JSON where it says it is JSON (${TICK}sendsJson${TICK}).
 *
 * A header that holds anything but printable ASCII, spaces and tabs is read as
 * none, as an ${TICK}Accept${TICK} is: the Rust output cannot read such a header as text.
 */
export const sendsCsv = (contentType: string | undefined): boolean =>
contentType !== undefined &&
/^[\t\x20-\x7e]*$/.test(contentType) &&
/^[ \t]*text\/csv[ \t]*$/i.test(contentType.split(";")[0] ?? "");
`.split("\n");

/**
 * Reading a file of records, as the handlers module declares it: the bytes to
 * rows, a cell to its field's value, and the header held to the fields a create
 * takes. Exported so that its tests can run it, as no assertion about its text
 * could show what it reads.
 */
export const csvReadHelpers = (resource: Resource, names: ServerNames): readonly string[] =>
  String.raw`/**
 * How many issues a file's 422 lists: the first, in the order of the file,
 * with how many there were in all beside them.
 */
const ISSUES_SHOWN = ${CSV_ISSUES_SHOWN};

/** The most records a file may hold, as a list answered as CSV holds at most. */
const CSV_IMPORT_LIMIT = ${CSV_LIMIT};

/** One cell as it was read: its text, and whether it was in quotes. */
type CsvCell = Readonly<{ text: string; quoted: boolean }>;

/**
 * One row of a file: the row a spreadsheet would show it on, its cells, and
 * how many more cells it had than it may hold (${TICK}over${TICK}), which are counted and
 * not kept. A row after the first may hold as many as the first row has
 * columns, and the first as many as ${TICK}csvRows${TICK} is told.
 */
type CsvRow = Readonly<{ row: number; cells: readonly CsvCell[]; over: number }>;

/** A cell with nothing in it, and no quotes. */
const EMPTY_CELL: CsvCell = { text: "", quoted: false };

/**
 * The pieces a file is read in: a run in quotes, up to the next quote; a quote
 * that opens a run that never closes; a comma; a line ending, CR LF or LF; a CR
 * that no LF follows, with the text after it; and a run of text that is none
 * of those, which may hold a quote after its first character. Every character
 * of a file is in exactly one piece, so nothing is passed over, and where a
 * piece ends is where the next begins.
 *
 * A doubled quote inside quotes is where one run in quotes ends and the next
 * begins, with nothing between them: ${TICK}"a""b"${TICK} is the runs ${TICK}"a"${TICK} and ${TICK}"b"${TICK}, read
 * as one cell with a quote where they meet. So nothing in the pattern repeats
 * a group: each repetition is of one character, read in one pass, holding
 * nothing back for what it reads. A pattern that repeated a group, as
 * ${TICK}"(?:[^"]|"")*"${TICK} does, would hold a place for every turn of it, and five
 * mebibytes of quotes would be more places than there is room for.
 */
const CSV_PIECES = /"[^"]*"|"|,|\r?\n|\r[^,\r\n]*|[^",\r\n][^,\r\n]*/g;

/**
 * How much of a file is cut into pieces at a time. A file is not cut into
 * pieces whole: five mebibytes of commas are five million pieces, held all at
 * once for a file that is refused at its first row. A stretch at a time, they
 * are never more than this many.
 */
const CSV_WINDOW = 262_144;

/** How far a file has been read: see ${TICK}csvRows${TICK}. */
type CsvReading = Readonly<{
  /** How far into the text the pieces read so far reach: where the next begins. */
  at: number;
  /** The row the row being read is on: the header is 1, and an empty line counts. */
  row: number;
  /** The cells of the row being read so far. Pushed into, and a new one for each row. */
  cells: CsvCell[];
  /** Where the cell being read begins in the text, once something of it has been read, and whether it is in quotes. */
  cell: Readonly<{ from: number; quoted: boolean }> | undefined;
  /** Whether the row being read has begun: a line with nothing on it is skipped. */
  open: boolean;
  /** How many cells of the row being read were past what it may hold. */
  over: number;
  /** The first row, once it has been read, and how many columns it names. */
  header: CsvRow | undefined;
  /** The rows after it, up to one past the most a file may hold. Pushed into. */
  rows: CsvRow[];
  /** Where the file stopped being a file, as the row: a quote that never closes, or text after one that does. */
  malformed: number | undefined;
}>;

/**
 * The rows of a file, read piece by piece, one turn each, with nothing that
 * calls itself: a file of five megabytes of commas is five million turns and
 * not five million frames.
 *
 * RFC 4180, read as a spreadsheet writes it. A cell in quotes may hold commas,
 * line breaks and doubled quotes. A row ends with CR LF or LF, and a CR alone
 * is text. A last row with no line ending is a row; a file that ends with one
 * has no empty row after it; a wholly empty line is skipped, and still counts
 * as a row, so that a row is the line a person sees it on. A quote that never
 * closes, and text after one that does, are where the file stops being one.
 *
 * What a hostile file costs is held down three ways. The first row is kept to
 * ${TICK}most${TICK} cells and a row after it to as many as the first has, and the rest
 * are counted. A cell is not put together as its pieces are read, which for a
 * cell of a million doubled quotes is a million texts each holding the last:
 * where it begins is kept, and it is cut out of the file once, where it ends.
 * And the file is cut into pieces a stretch at a time (${TICK}CSV_WINDOW${TICK}).
 *
 * A stretch ends where it ends, which may be part way through a piece. So its
 * last piece is not read until the next stretch, which begins again at it;
 * nor is anything from a quote with no quote after it in the stretch, which
 * may close further on. Only in the last stretch is every piece read, and a
 * quote left open there is open for good. What is read is so the pieces the
 * whole file would be cut into, whatever the stretch.
 */
const csvRows = (text: string, most: number, stretch: number = CSV_WINDOW): CsvReading => {
  // The cell being read, cut out of the file: it ends at ${TICK}to${TICK}. One in quotes is
  // what is between its first quote and its last, with each doubled quote one.
  const taken = (cell: CsvReading["cell"], to: number): CsvCell =>
    cell === undefined
      ? EMPTY_CELL
      : cell.quoted
        ? { text: text.slice(cell.from + 1, to - 1).replace(/""/g, '"'), quoted: true }
        : { text: text.slice(cell.from, to), quoted: false };

  // A row read whole, its last cell ending at ${TICK}to${TICK}: the first is the header, and
  // each after it is kept until one past the most a file may hold, which is
  // enough to say where the file went past it.
  const ended = (state: CsvReading, to: number): CsvReading => {
    const full = state.cells.length >= (state.header?.cells.length ?? most);
    const read: CsvRow = {
      row: state.row,
      cells: full ? state.cells : [...state.cells, taken(state.cell, to)],
      over: state.over + (full ? 1 : 0),
    };

    if (state.header === undefined) return { ...state, header: read };
    if (state.rows.length <= CSV_IMPORT_LIMIT) state.rows.push(read);

    return state;
  };

  // One piece read. It begins at ${TICK}state.at${TICK}, and the next begins at ${TICK}at${TICK}.
  const turn = (state: CsvReading, piece: string): CsvReading => {
    const at = state.at + piece.length;

    // A cell read whole: kept, or counted where the row has had all it may hold.
    if (piece === ",") {
      if (state.cells.length >= (state.header?.cells.length ?? most))
        return { ...state, at, cell: undefined, open: true, over: state.over + 1 };

      state.cells.push(taken(state.cell, state.at));

      return { ...state, at, cell: undefined, open: true };
    }

    // The next line: a new row begun, on the row after the one that ended. A
    // line with nothing on it ends no row.
    if (piece === "\n" || piece === "\r\n")
      return {
        ...(!state.open && state.cell === undefined ? state : ended(state, state.at)),
        at,
        row: state.row + 1,
        cells: [],
        cell: undefined,
        open: false,
        over: 0,
      };

    // A quote that never closes.
    if (piece === '"') return { ...state, malformed: state.row };

    // A run in quotes begins a cell, or is right after another: the doubled
    // quote between them is one. After text with no quotes it is no file.
    if (piece.startsWith('"'))
      return state.cell === undefined
        ? { ...state, at, open: true, cell: { from: state.at, quoted: true } }
        : state.cell.quoted
          ? { ...state, at }
          : { ...state, malformed: state.row };

    // Text begins a cell, or is the text after a CR that no LF follows, which is
    // more of the cell it is in. After a cell that was in quotes, before the
    // comma or the line ending that should follow it, it is no file.
    return state.cell === undefined
      ? { ...state, at, open: true, cell: { from: state.at, quoted: false } }
      : state.cell.quoted
        ? { ...state, malformed: state.row }
        : { ...state, at };
  };

  const start: CsvReading = {
    at: 0,
    row: 1,
    cells: [],
    cell: undefined,
    open: false,
    over: 0,
    header: undefined,
    rows: [],
    malformed: undefined,
  };
  const stretches = Math.max(1, Math.ceil(text.length / stretch));
  const read = Array.from({ length: stretches }, (_, index) => index).reduce<CsvReading>((state, index) => {
    if (state.malformed !== undefined) return state;

    const last = index === stretches - 1;
    const pieces: readonly string[] =
      text.slice(state.at, last ? text.length : (index + 1) * stretch).match(CSV_PIECES) ?? [];
    const open = pieces.indexOf('"');
    // How many of the pieces are read now: all of the last stretch, and of any
    // other all but its last, and none from a quote left open in it.
    const settled = last ? pieces.length : open === -1 ? pieces.length - 1 : open;

    return pieces.reduce<CsvReading>(
      (reading, one, place) => (place < settled && reading.malformed === undefined ? turn(reading, one) : reading),
      state,
    );
  }, start);

  return read.malformed === undefined && (read.open || read.cell !== undefined)
    ? ended(read, text.length)
    : read;
};

/**
 * How many bytes from the start of a file are UTF-8, as Rust's ${TICK}str::from_utf8${TICK}
 * counts them: up to the first byte of the first sequence that is not one. An
 * overlong form, a surrogate, a code point past U+10FFFF and a sequence cut
 * short are none, as the TextDecoder's own fatal mode has them.
 *
 * Asked only of a file the decoder has already refused, to say where.
 */
const validUpTo = (bytes: Uint8Array): number => {
  const scanned = bytes.reduce<
    Readonly<{ start: number; need: number; low: number; high: number; bad: number }>
  >(
    (state, byte, at) => {
      if (state.bad !== -1) return state;
      if (state.need > 0)
        return byte >= state.low && byte <= state.high
          ? { ...state, need: state.need - 1, low: 0x80, high: 0xbf }
          : { ...state, bad: state.start };

      const opens = (need: number, low = 0x80, high = 0xbf) => ({ ...state, start: at, need, low, high });

      return byte < 0x80
        ? { ...state, start: at }
        : byte >= 0xc2 && byte <= 0xdf
          ? opens(1)
          : byte === 0xe0
            ? opens(2, 0xa0)
            : byte === 0xed
              ? opens(2, 0x80, 0x9f)
              : byte >= 0xe1 && byte <= 0xef
                ? opens(2)
                : byte === 0xf0
                  ? opens(3, 0x90)
                  : byte === 0xf4
                    ? opens(3, 0x80, 0x8f)
                    : byte >= 0xf1 && byte <= 0xf3
                      ? opens(3)
                      : { ...state, bad: at };
    },
    { start: 0, need: 0, low: 0x80, high: 0xbf, bad: -1 },
  );

  return scanned.bad !== -1 ? scanned.bad : scanned.need > 0 ? scanned.start : bytes.length;
};

/**
 * A file's bytes as rows, or the row where it stopped being a file. A byte
 * order mark at its start is taken off, and one anywhere else is text. Bytes
 * that are not UTF-8 are such a stop, on the row they are on: what comes
 * before them is read, and the first stop in it, or else the row being read
 * where they begin, is the answer.
 */
const csvRead = (
  bytes: Uint8Array,
): Readonly<{ kind: "malformed"; row: number }> | Readonly<{ kind: "read"; header: CsvRow | undefined; rows: readonly CsvRow[] }> => {
  const body = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
  const whole = (() => {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
    } catch {
      return undefined;
    }
  })();
  const read = csvRows(
    whole ?? new TextDecoder("utf-8", { ignoreBOM: true }).decode(body.subarray(0, validUpTo(body))),
    CSV_COLUMNS,
  );

  return read.malformed !== undefined
    ? { kind: "malformed", row: read.malformed }
    : whole === undefined
      ? { kind: "malformed", row: read.row }
      : { kind: "read", header: read.header, rows: read.rows };
};

/**
 * One quote taken off text that starts with one and then with what the way out
 * guards (${TICK}=${TICK}, ${TICK}+${TICK}, ${TICK}-${TICK}, ${TICK}@${TICK}, a tab or a CR, with quotes of its own before it): the
 * quote the way out put there so that a spreadsheet would not run the text. It
 * is exactly that undone, so ${TICK}'=1${TICK} in a file is ${TICK}=1${TICK}, and ${TICK}''=1${TICK} is ${TICK}'=1${TICK}.
 */
const unguarded = (text: string): string => (/^''*[=+\-@\t\r]/.test(text) ? text.slice(1) : text);

/**
 * A number as JSON spells one, and nothing looser: no sign before it but a
 * minus, no noughts in front, no point without digits on both sides, no
 * blanks, no thousands separators.
 */
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/**
 * How deep a cell's JSON nests, counted before it is parsed, as a body's is
 * held to: a document deeper than a body may be is refused for that, in
 * those words, whatever reads it. Brackets inside a string are not counted.
 */
const nesting = (json: string): number =>
  // Escapes first, so that what is left of a string is quote, text, quote.
  (json.replace(/\\[\s\S]/g, "").replace(/"[^"]*"/g, "").match(/[[\]{}]/g) ?? []).reduce<
    Readonly<{ depth: number; most: number }>
  >(
    (state, bracket) => {
      const depth = bracket === "[" || bracket === "{" ? state.depth + 1 : state.depth - 1;

      return { depth, most: Math.max(state.most, depth) };
    },
    { depth: 0, most: 0 },
  ).most;

/**
 * What one cell is read as: its field's value (${TICK}value${TICK}), its field left out
 * (${TICK}undefined${TICK}), or what is wrong with it (${TICK}message${TICK}).
 *
 * An empty cell with no quotes is nothing: the field left out where a create
 * may leave it out, and null where it may not, which the validator then
 * refuses in its own words unless null is one of the field's values. ${TICK}""${TICK} is
 * empty text. Every other cell has the way out's guard taken off it first, a
 * number's too, so that ${TICK}'-5${TICK} is -5 in a number column.
 *
 * A choice is among options some of which are numbers, and a cell is the
 * option it spells as the way out writes it (${TICK}2${TICK} is the option 2), or else
 * the text it holds, which the validator refuses in its own words.
 */
const cellValue = (
  kind: "text" | "choice" | "number" | "integer" | "boolean" | "json",
  optional: boolean,
  cell: CsvCell,
  choices: readonly number[] = [],
): Readonly<{ value: unknown }> | Readonly<{ message: string }> | undefined => {
  if (cell.text === "" && !cell.quoted) return optional ? undefined : { value: null };

  const text = unguarded(cell.text);

  // No ${TICK}default${TICK}: a new kind of cell has to say how it is read.
  switch (kind) {
    case "text":
      return { value: text };
    case "choice":
      return { value: choices.find((choice) => String(choice) === text) ?? text };
    case "number":
    case "integer": {
      const number: unknown = JSON_NUMBER.test(text) ? JSON.parse(text) : undefined;

      return typeof number !== "number" || !Number.isFinite(number)
        ? { message: ${tsString(CSV_MESSAGES.number)} }
        : kind === "integer" && !Number.isInteger(number)
          ? { message: ${tsString(CSV_MESSAGES.integer)} }
          : { value: number };
    }
    case "boolean":
      return /^(?:true|false)$/i.test(text)
        ? { value: text.toLowerCase() === "true" }
        : { message: ${tsString(CSV_MESSAGES.boolean)} };
    case "json": {
      if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) return { message: ${tsString(CSV_MESSAGES.json)} };
      if (nesting(text) > MAX_DEPTH) return { message: ${tsString(CSV_MESSAGES.tooDeep)} };

      try {
        return { value: JSON.parse(text) as unknown };
      } catch {
        return { message: ${tsString(CSV_MESSAGES.json)} };
      }
    }
  }
};

/**
 * Each column a file may have: a field a create takes, with how its cell is
 * read and whether a create may leave it out. A ${TICK}Map${TICK}, so that a column named
 * ${TICK}constructor${TICK} is looked for among these names and nowhere else.
 */
const CSV_FIELDS: ReadonlyMap<
  string,
  Readonly<{
    kind: "text" | "choice" | "number" | "integer" | "boolean" | "json";
    optional: boolean;
    choices?: readonly number[];
  }>
> = new Map([
${csvFields(resource)
  .map(
    ({ name, kind, optional, choices }) =>
      `[${tsString(name)}, { kind: ${tsString(kind)}, optional: ${String(optional)}${kind === "choice" ? `, choices: [${choices.map(String).join(", ")}]` : ""} }],`,
  )
  .join("\n")}
] as const);

/**
 * How many cells of a file's first row are kept: as many as there are fields
 * a create takes, and as many again as the issues a 422 lists. A first row
 * longer than there are fields names one that is none, or one twice, and is
 * refused; with this many kept, the issues listed are the first there are.
 * Those past it are counted, each as an issue, and not read: a first row can
 * be five million columns long.
 */
const CSV_COLUMNS = CSV_FIELDS.size + ISSUES_SHOWN;

/**
 * What is wrong with a file's first row: each column that is no field a
 * create takes, a key the server mints or a stamp it writes among them, and
 * each named a second time. A file the list wrote has the server's columns,
 * and taken back in as it is would store every record again, so it is refused
 * with the names of the columns to take out.
 *
 * Only the first issues are kept, and the rest counted. A column past the
 * most a first row is kept to (${TICK}CSV_COLUMNS${TICK}) is counted without being read.
 */
const unnamed = (
  header: CsvRow,
  columns: readonly string[],
): Readonly<{ shown: readonly ${names.rowIssueType}[]; total: number }> => {
  const { shown, total } = columns.reduce<Readonly<{ seen: Set<string>; shown: ${names.rowIssueType}[]; total: number }>>(
    (state, column) => {
      const message = !CSV_FIELDS.has(column)
        ? ${tsString(CSV_MESSAGES.unknown)}
        : state.seen.has(column)
          ? ${tsString(CSV_MESSAGES.repeated)}
          : undefined;

      state.seen.add(column);
      if (message === undefined) return state;
      if (state.shown.length < ISSUES_SHOWN) state.shown.push({ row: header.row, path: column, message });

      return { ...state, total: state.total + 1 };
    },
    { seen: new Set<string>(), shown: [], total: 0 },
  );

  return { shown, total: total + header.over };
};

/**
 * One row as the body a create is sent, or what is wrong with its cells: a
 * row with more cells than there are columns, one whose cells are more bytes
 * together than a create's body may be (${TICK}MAX_BODY_BYTES${TICK}), or a cell its
 * field cannot read. A record is held to what a create could have sent of it:
 * a file is many records, and not a way to store one fifty times the size. A field with no column is left out, and so is one whose cell a row
 * does not reach. Built as a ${TICK}Map${TICK} and then an object, so that a column named
 * ${TICK}__proto__${TICK} is a property like any other.
 */
const csvBody = (
  columns: readonly string[],
  row: CsvRow,
): Readonly<{ body: Readonly<Record<string, unknown>> }> | Readonly<{ issues: readonly ${names.rowIssueType}[] }> => {
  if (row.over > 0) return { issues: [{ row: row.row, path: "", message: ${tsString(CSV_MESSAGES.overlong)} }] };
  // In bytes, as UTF-8, which is what a body is counted in and what the Rust output counts.
  if (new TextEncoder().encode(row.cells.map((cell) => cell.text).join("")).length > MAX_BODY_BYTES)
    return { issues: [{ row: row.row, path: "", message: ${tsString(CSV_MESSAGES.oversize)} }] };

  const read = columns.map((column, at) => {
    const field = CSV_FIELDS.get(column);

    return {
      column,
      value: field === undefined ? undefined : cellValue(field.kind, field.optional, row.cells[at] ?? EMPTY_CELL, field.choices),
    };
  });
  const issues = read.flatMap(({ column, value }) =>
    value !== undefined && "message" in value ? [{ row: row.row, path: column, message: value.message }] : [],
  );

  return issues.length > 0
    ? { issues }
    : {
        body: Object.fromEntries(
          new Map(read.flatMap(({ column, value }) => (value !== undefined && "value" in value ? [[column, value.value] as const] : []))),
        ),
      };
};

/** A file refused: the first of its issues, and how many there were. */
const fileRejected = (issues: readonly ${names.rowIssueType}[]): ${names.answerType} => ({
  status: 422,
  body: { error: "invalid", issues: issues.slice(0, ISSUES_SHOWN), total: issues.length },
});
`.split("\n");

/** The declaration of a file's issue, beside a request's own. */
export const rowIssueType = (resource: Resource, names: ServerNames): readonly string[] =>
  takesCsv(resource)
    ? [
        "/**",
        " * One thing wrong with a file of records: what an issue says, and the row of",
        " * the file it is on, as a spreadsheet numbers it. The first row, which names",
        " * the columns, is row 1, and an empty line is a row. A path is a column's",
        " * name, or a field's at its dotted path, or empty where the row is at fault.",
        " */",
        `export type ${names.rowIssueType} = Readonly<{ row: number; path: string; message: string }>;`,
        "",
      ]
    : [];
