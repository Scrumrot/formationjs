import { PGlite } from "@electric-sql/pglite";
import type { FieldNode, FieldShape } from "@formationjs/core";
import { LINE_FEED, unseenIn } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { afterAll, describe, expect, it } from "vitest";

import { planMigration } from "./emit-migration.js";
import { columnsOf, emitTable, sameSql, tableDefinition, tableName } from "./emit-table.js";

// A schema's text, in a real Postgres (PGlite, in process).
//
// `emit-table.test.ts` reads the SQL that is written. That a literal looks
// right is not that it is right: a quote doubled where it should not be, or a
// backslash in a string that reads backslashes, is a table that builds and
// holds a different value from the schema's. So here the table is built, and
// the database is asked what it took each literal to be.
//
// The text is what a schema should never be trusted not to hold: what ends a
// SQL string or a comment, what other languages read as their own, and the
// characters nobody can see, which SQL can only write as escapes (`E'...'`),
// in a kind of string where the backslash means something.

const at = (point: number): string => String.fromCodePoint(point);

// Put together from its parts so that no tool between an editor and this file
// can take the text of an escape for the character it names.
const BACKSLASH = "\\";

/** What the probes of the generator were made of, and what an escape string could get wrong. */
const AWKWARD: readonly string[] = [
  "ok",
  "a'); DROP TABLE things;--",
  "</option><script>",
  "${x}",
  "*/",
  "/* never closed",
  "-- to the end",
  `he said "hi" ${BACKSLASH} \`\${1}\``,
  "it's",
  "''",
  `a${BACKSLASH}b`,
  `ends in one ${BACKSLASH}`,
  `${BACKSLASH}'`,
  "E'x'",
  "$$ body $$",
  "one\ntwo",
];

/**
 * The same with a character nobody can see, each of which makes the literal
 * an escape string. The last is the six characters of an escape, as text,
 * beside such a character: in an escape string it must still be those six.
 */
const UNSEEN: readonly string[] = [
  "a\rb",
  // Of the kinds a list of known characters missed: a blank braille cell, a
  // private-use character, the object replacement character, a code point
  // that is not assigned.
  `br${at(0x2800)}l`,
  `pr${at(0xe000)}v`,
  `ob${at(0xfffc)}j`,
  `un${at(0x378)}a`,
  `x${at(0x202e)}y`,
  `z${at(0x200b)}w`,
  `n${at(0xa0)}b`,
  `l${at(0x2028)}s`,
  `e${at(0x1b)}c`,
  `t${at(0xe0001)}g`,
  `it's${at(0x200d)} ${BACKSLASH}' quoted`,
  `${BACKSLASH}u0041${at(0x200b)}${BACKSLASH}t`,
];

/** With a tab, which SQL holds as itself: see `SQL_KEEPS` in `emit-table.ts`. */
const TABBED: readonly string[] = ["a\tb", `t\t${at(0x200b)}`];

const VALUES: readonly string[] = [...AWKWARD, ...UNSEEN, ...TABBED];

const text: FieldShape = { kind: "string" };

const field = (name: string, shape: FieldShape, extra: Partial<FieldNode> = {}): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const resourceOf = (name: string, fields: readonly FieldNode[], description?: string): Resource => {
  const outcome = resourceFromForm({
    name,
    fields,
    diagnostics: [],
    ...(description === undefined ? {} : { description }),
  });

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((entry) => entry.message).join("\n"));
  }

  return outcome.value;
};

// One database for the file: starting one takes longer than everything asked
// of it here, and each test builds a table of its own name.
const database = new PGlite();

afterAll(() => database.close());

const rowsOf = async (sql: string, values: readonly unknown[] = []): Promise<readonly unknown[]> =>
  (await database.query(sql, [...values])).rows;

describe("text a schema holds, in a real Postgres", () => {
  it("writes none of what cannot be seen into the table as itself", () => {
    const sql = emitTable(
      resourceOf(
        "Plain",
        [
          field("status", {
            kind: "enum",
            options: VALUES.map((value) => ({ value, label: value })),
          }),
        ],
        UNSEEN.join(" "),
      ),
    ).content;

    expect(unseenIn(sql, [LINE_FEED, "\t"])).toEqual([]);
  });

  it("writes text with nothing to escape as it always did, a tab and a line break included", () => {
    // To the byte: a table written before anything was escaped has these
    // literals, and a run over the same schema must not spell them anew.
    const plain = [...AWKWARD, "a\tb", "one\n\ttwo"];
    const sql = emitTable(
      resourceOf(
        "Same",
        plain.map((value, index) =>
          field(`d${index}`, text, { optional: true, requiredInOutput: true, defaultValue: value }),
        ),
      ),
    ).content;

    expect(
      plain.filter((value) => !sql.includes(`default '${value.replace(/'/g, "''")}'`)),
    ).toEqual([]);
    expect(sql).not.toMatch(/default E'/);
  });

  it("keeps each option exactly: the table takes every one of them, and nothing near one", async () => {
    const resource = resourceOf("Choice", [
      field("status", { kind: "enum", options: VALUES.map((value) => ({ value, label: value })) }),
    ]);
    const table = tableName(resource);

    await database.exec(emitTable(resource).content);

    const taken = await Promise.all(
      VALUES.map((value) =>
        rowsOf(`insert into "${table}" ("status") values ($1) returning "status"`, [value]).then(
          (rows) => (rows[0] as { status: string } | undefined)?.status,
          () => "refused",
        ),
      ),
    );

    expect(taken).toEqual(VALUES);

    // What each would be had its literal been read differently: without the
    // character nobody sees, with the backslash taken as an escape, with the
    // quote not doubled back. None of them is an option.
    const near = [
      "xy",
      "zw",
      "n b",
      "a b",
      "ab",
      "it''s",
      `a${BACKSLASH}${BACKSLASH}b`,
      `A${at(0x200b)}\t`,
      "OK",
      "",
    ];
    const refused = await Promise.all(
      near.map((value) =>
        rowsOf(`insert into "${table}" ("status") values ($1)`, [value]).then(
          () => `took ${JSON.stringify(value)}`,
          () => "refused",
        ),
      ),
    );

    expect(refused).toEqual(near.map(() => "refused"));
  });

  it("keeps each default exactly: a row written with none of them holds every one", async () => {
    const resource = resourceOf(
      "Preset",
      VALUES.map((value, index) =>
        field(`d${index}`, text, { optional: true, requiredInOutput: true, defaultValue: value }),
      ),
    );
    const table = tableName(resource);

    await database.exec(emitTable(resource).content);
    await database.exec(`insert into "${table}" default values`);

    const [row] = (await rowsOf(`select * from "${table}"`)) as readonly Record<string, unknown>[];

    expect(VALUES.map((_, index) => row?.[`d${index}`])).toEqual(VALUES);
  });

  it("keeps a default held as a document: the JSON is the value's, whatever text is in it", async () => {
    // A mixed enum has no column type to share, so its column is jsonb and
    // its default is JSON inside a SQL literal: two languages' quoting, one
    // within the other.
    const options = [1, ...VALUES].map((value) => ({ value, label: String(value) }));
    const resource = resourceOf(
      "Mixed",
      VALUES.map((value, index) =>
        field(
          `d${index}`,
          { kind: "enum", options },
          { optional: true, requiredInOutput: true, defaultValue: value },
        ),
      ),
    );
    const table = tableName(resource);

    await database.exec(emitTable(resource).content);
    await database.exec(`insert into "${table}" default values`);

    const [row] = (await rowsOf(`select * from "${table}"`)) as readonly Record<string, unknown>[];

    expect(VALUES.map((_, index) => row?.[`d${index}`])).toEqual(VALUES);
  });

  it("names a column for a property called anything, and builds only the table", async () => {
    const names = [
      'x"; DROP TABLE things;--',
      "`${x}`",
      "*/",
      "</script>",
      "select",
      "class",
      "fn",
      "due date",
      "table",
      "user",
      "it's",
    ];
    const resource = resourceOf(
      "Named",
      names.map((name) => field(name, text)),
      // A description is a comment in the table, and a comment ends at the
      // end of its line: one that carried a line of the schema's past that
      // would be SQL the schema wrote.
      `said */ and\n); drop table "nameds"; --\r\ncreate table "planted" ("a" text);${at(0x2028)}create table "planted2" ("a" text);`,
    );
    const table = tableName(resource);

    await database.exec(emitTable(resource).content);

    const columns = (
      (await rowsOf(
        "select column_name from information_schema.columns where table_name = $1 order by ordinal_position",
        [table],
      )) as readonly { column_name: string }[]
    ).map((row) => row.column_name);
    const planted = (
      (await rowsOf(
        "select table_name from information_schema.tables where table_name like 'planted%'",
      )) as readonly { table_name: string }[]
    ).map((row) => row.table_name);

    expect(columns).toEqual(columnsOf(resource).map((column) => column.name));
    expect(planted).toEqual([]);
  });
});

describe("one text, spelled two ways", () => {
  const NO_BREAK = at(0xa0);

  it("is the same SQL, and text that differs is not", () => {
    const same: readonly (readonly [string, string])[] = [
      [`'a${NO_BREAK}b'`, `E'a${BACKSLASH}u00A0b'`],
      [`'a${at(0xe0001)}b'`, `E'a${BACKSLASH}U000E0001b'`],
      ["'c\rd'", `E'c${BACKSLASH}rd'`],
      [`'it''s ${BACKSLASH} ${NO_BREAK}'`, `E'it''s ${BACKSLASH}${BACKSLASH} ${BACKSLASH}u00A0'`],
      [
        `"status" in ('open', 'clo${at(0x200c)}sed')`,
        `"status" in ('open', E'clo${BACKSLASH}u200Csed')`,
      ],
      [`'{"a":"${NO_BREAK}"}'::jsonb`, `E'{"a":"${BACKSLASH}u00A0"}'::jsonb`],
      ["'plain'", "'plain'"],
    ];
    const different: readonly (readonly [string, string])[] = [
      [`'a${NO_BREAK}b'`, "'a b'"],
      // The six characters of an escape, as text, are not the character.
      [`'${BACKSLASH}u00A0'`, `E'${BACKSLASH}u00A0'`],
      [`'a${NO_BREAK}b'`, `E'a${BACKSLASH}u00A1b'`],
      // A quote inside a column's name starts no literal.
      [`"it's" = E'${BACKSLASH}u00A0'`, `"its" = '${NO_BREAK}'`],
    ];

    expect(same.filter(([left, right]) => !sameSql(left, right) || !sameSql(right, left))).toEqual(
      [],
    );
    expect(different.filter(([left, right]) => sameSql(left, right))).toEqual([]);
  });

  it("is judged only where both are written as this writes them, and letter for letter where either is not", () => {
    // Each pair is one value to Postgres, or looks as if it might be. None
    // of the left-hand spellings is one this generator writes, so none is
    // one it can be sure of the meaning of, and each is "different": a
    // migration too many, and never one too few. The first is the pair that
    // was called the same when it is not: an escape this did not know was
    // read as the letter after the backslash.
    const unknown: readonly (readonly [string, string])[] = [
      [`E'${BACKSLASH}x41'`, "'x41'"],
      [`E'${BACKSLASH}x41'`, "'A'"],
      [`E'${BACKSLASH}101'`, "'A'"],
      [`E'${BACKSLASH}101'`, "'101'"],
      [`E'${BACKSLASH}v'`, "'v'"],
      [`E'${BACKSLASH}t'`, "'\t'"],
      [`E'${BACKSLASH}n'`, "'\n'"],
      [`E'${BACKSLASH}''`, "''''"],
      [`E'${BACKSLASH}u00a0'`, `'${NO_BREAK}'`],
      [`e'${BACKSLASH}u00A0'`, `'${NO_BREAK}'`],
      [`E'${BACKSLASH}uD83D${BACKSLASH}uDE00'`, `'${at(0x1f600)}'`],
      [`E'${BACKSLASH}u0000'`, "''"],
      [`E'${BACKSLASH}U00110000'`, "''"],
      [`U&'${BACKSLASH}00A0'`, `'${NO_BREAK}'`],
      [`U&'${BACKSLASH}0041'`, "'A'"],
      [`u&'d!0041' UESCAPE '!'`, "'dA'"],
      ["$$A$$", "'A'"],
      ["$tag$A$tag$", "'A'"],
      ["N'A'", "'A'"],
      ["B'01'", "'01'"],
      ["X'41'", "'A'"],
      [`'a' -- E'${BACKSLASH}u00A0'`, `'a' -- '${NO_BREAK}'`],
      [`'a' /* E'${BACKSLASH}u00A0' */`, `'a' /* '${NO_BREAK}' */`],
      [`U&"d${BACKSLASH}0061t" = E'${BACKSLASH}u00A0'`, `U&"d${BACKSLASH}0061t" = '${NO_BREAK}'`],
      [`E'${BACKSLASH}u00A0`, `'${NO_BREAK}`],
      // A string that goes on over a line break is read by the rules of
      // its first piece, so the second line here is the letter A after the
      // escape string and seven characters after the standard one. Each
      // piece is one this writes, and the two were called the same.
      [`E'a'\n'${BACKSLASH}u0041'`, `'a'\n'${BACKSLASH}u0041'`],
      [`E'${BACKSLASH}u0041'\n'${BACKSLASH}u0041'`, `'A'\n'${BACKSLASH}u0041'`],
      [`E'a${BACKSLASH}u00A0'\n  'b'`, `'a${NO_BREAK}'\n  'b'`],
      [`'a'\nE'${BACKSLASH}u00A0'`, `'a'\n'${NO_BREAK}'`],
      [`'a' E'${BACKSLASH}u00A0'`, `'a' '${NO_BREAK}'`],
    ];

    expect(unknown.filter(([left, right]) => sameSql(left, right) || sameSql(right, left))).toEqual(
      [],
    );
    // Letter for letter, each is still itself.
    expect(unknown.flat().filter((one) => !sameSql(one, one))).toEqual([]);
  });

  it("is still judged where strings stand apart: a list of them, with something between each two", () => {
    // What a check on an enum is, and what a record of one written before
    // anything was escaped holds.
    expect(
      sameSql(
        `"status" in ('open', 'a${NO_BREAK}b',\n  'c${at(0x200b)}d')`,
        `"status" in ('open', E'a${BACKSLASH}u00A0b',\n  E'c${BACKSLASH}u200Bd')`,
      ),
    ).toBe(true);
    expect(sameSql(`'a${NO_BREAK}' || 'b'`, `E'a${BACKSLASH}u00A0' || 'b'`)).toBe(true);
  });

  it("plans nothing for a table whose record spells its text the old way", () => {
    // What a project written before anything was escaped has in its
    // snapshot: every literal a standard one, with the character as itself.
    const held = [
      `a${NO_BREAK}b`,
      "c\rd",
      `it's${at(0x200b)}`,
      `back${BACKSLASH}slash${at(0x2800)}`,
    ];
    const mixed = [1, ...held].map((value) => ({ value, label: String(value) }));
    const resource = resourceOf("Kept", [
      field("status", { kind: "enum", options: held.map((value) => ({ value, label: value })) }),
      ...held.map((value, index) =>
        field(`d${index}`, text, { optional: true, requiredInOutput: true, defaultValue: value }),
      ),
      field(
        "doc",
        { kind: "enum", options: mixed },
        { optional: true, requiredInOutput: true, defaultValue: held[0] },
      ),
    ]);
    const tables = [tableDefinition(resource)];
    const first = planMigration({ previous: undefined, existing: [], tables });
    const existing = [first.migration?.path ?? "", "snapshot.json"];
    const oldSpelling = (value: unknown): unknown =>
      typeof value === "string"
        ? value.replace(
            /E'((?:[^'\\]|''|\\[\s\S])*)'/g,
            (_whole, body: string) =>
              // An escape string as the standard literal of the same text, by
              // way of the JavaScript literal the same escapes spell.
              `'${(
                JSON.parse(
                  `"${body
                    .replace(/''/g, "'")
                    .replace(/\\U000([0-9A-F]{5})/g, (_all, digits: string) =>
                      String.fromCodePoint(Number.parseInt(digits, 16)),
                    )
                    .replace(/"/g, '\\"')}"`,
                ) as string
              ).replace(/'/g, "''")}'`,
          )
        : Array.isArray(value)
          ? (value as readonly unknown[]).map(oldSpelling)
          : typeof value === "object" && value !== null
            ? Object.fromEntries(
                Object.entries(value).map(([key, inner]) => [key, oldSpelling(inner)]),
              )
            : value;
    const snapshot = first.snapshot?.content ?? "";
    const before = JSON.stringify(oldSpelling(JSON.parse(snapshot)));

    // The record is spelled the new way now, and the old way differs.
    expect(snapshot).toContain("E'");
    expect(before).not.toContain("E'");
    expect(planMigration({ previous: before, existing, tables }).migration).toBeUndefined();
    // A value that did change is still a migration.
    expect(
      planMigration({
        previous: before.split(NO_BREAK).join(" "),
        existing,
        tables,
      }).migration?.content,
    ).toContain("set default");
  });
});
