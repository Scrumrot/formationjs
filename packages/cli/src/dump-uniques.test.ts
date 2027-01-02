import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { Diagnostic } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { heldToFormation } from "./dump-check.js";
import type { UniqueRead } from "./dump-read.js";
import { readDump } from "./dump-read.js";
import { schemasFrom } from "./dump-schema.js";
import { statementsOf } from "./dump-tokens.js";

// The unique constraints and unique indexes of a dump: how each form is read,
// what of it a schema says, and what is said of the rest. uniques.sql is what
// pg_dump 18 printed for uniques.source.sql: see dump-schema.test.ts for how
// it was made. What sync makes of these schemas is schemas.test.ts's.

const dumped = readFileSync(fileURLToPath(new URL("./dumps/uniques.sql", import.meta.url)), "utf8");

type Run = Readonly<{
  /** Each keyword a table's schema carries, by property. */
  carried: (table: string) => Readonly<Record<string, unknown>>;
  /** What is said of unique rules, as the code and what it is about. */
  said: readonly string[];
  messages: (code: string) => readonly string[];
  diagnostics: readonly Diagnostic[];
}>;

const fromDump = (text: string): Run => {
  const read = schemasFrom(readDump(statementsOf(text)), { only: [] });
  const held = heldToFormation(read.schemas);
  const diagnostics = [...read.diagnostics, ...held.diagnostics];

  return {
    carried: (table) => {
      const document = held.schemas.find((each) => each.table === table)?.document;

      if (document === undefined) throw new Error(`no schema is written for ${table}`);

      return Object.fromEntries(
        Object.entries(document["properties"] as Record<string, Record<string, unknown>>).flatMap(
          ([name, schema]) =>
            "x-formation-unique" in schema ? [[name, schema["x-formation-unique"]]] : [],
        ),
      );
    },
    said: diagnostics
      .filter((each) => /unique|not-accepted/.test(each.code))
      .map((each) => `${each.severity} ${each.code} ${(each.path ?? []).join(".")}`),
    messages: (code) =>
      diagnostics.filter((each) => each.code === code).map((each) => each.message),
    diagnostics,
  };
};

/** A table `t` with a key and these columns, and the statements after it. */
const tableOf = (columns: readonly string[], ...after: readonly string[]): string =>
  [`CREATE TABLE t (id uuid PRIMARY KEY, ${columns.join(", ")});`, ...after].join("\n");

const uniquesIn = (text: string): readonly UniqueRead[] =>
  readDump(statementsOf(text)).tables.flatMap((table) => table.uniques);

describe("how a dump states a unique constraint", () => {
  it("reads one written on a column, in the table's list and added after it, as one and the same", () => {
    const alone = { stated: "constraint", nullsNotDistinct: false, deferrable: false };
    const a = { kind: "column", name: "a" };
    const b = { kind: "column", name: "b" };

    expect(
      uniquesIn(
        tableOf(
          ["a integer NOT NULL UNIQUE DEFAULT 1", "b integer", "UNIQUE (a, b)"],
          "ALTER TABLE ONLY public.t ADD CONSTRAINT k UNIQUE (b), ADD UNIQUE NULLS DISTINCT (b, a);",
        ),
      ),
    ).toEqual([
      { ...alone, elements: [a], text: "UNIQUE" },
      { ...alone, elements: [a, b], text: "UNIQUE (a, b)" },
      { ...alone, elements: [b], text: "CONSTRAINT k UNIQUE (b)" },
      { ...alone, elements: [b, a], text: "UNIQUE NULLS DISTINCT (b, a)" },
    ]);
  });

  it("reads what an index says of each column, its condition, and not the columns it only carries", () => {
    expect(
      uniquesIn(
        tableOf(
          ["a text", "b text"],
          "CREATE UNIQUE INDEX CONCURRENTLY i ON ONLY public.t USING btree (a COLLATE pg_catalog.\"C\" text_pattern_ops DESC NULLS LAST, lower(b), ((a || b)), b DESC) INCLUDE (id) NULLS NOT DISTINCT WITH (fillfactor='70') WHERE (a IS NOT NULL);",
          "CREATE INDEX plain ON public.t USING btree (b);",
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        stated: "index",
        elements: [
          {
            kind: "column",
            name: "a",
            collation: { schema: "pg_catalog", name: "C" },
            operators: "text_pattern_ops",
          },
          { kind: "expression", text: "lower(b)" },
          { kind: "expression", text: "((a || b))" },
          { kind: "column", name: "b" },
        ],
        nullsNotDistinct: true,
        where: "(a IS NOT NULL)",
      }),
    ]);
  });

  it("reads DEFERRABLE as the constraint's it stands after, and NOT DEFERRABLE as nothing", () => {
    const uniques = uniquesIn(
      tableOf([
        "a integer UNIQUE DEFERRABLE INITIALLY DEFERRED",
        "b integer UNIQUE REFERENCES t (a) DEFERRABLE",
        "c integer UNIQUE NOT DEFERRABLE NOT NULL",
        "UNIQUE (a, b) INITIALLY DEFERRED",
        "UNIQUE (a, c) NOT DEFERRABLE INITIALLY IMMEDIATE",
      ]),
    );

    expect(uniques.map((unique) => unique.deferrable)).toEqual([true, false, false, true, false]);
  });
});

describe("a dump pg_dump wrote, of every kind of unique rule", () => {
  const run = fromDump(dumped);

  it("carries one column as true, and several on the last that is free, naming the others", () => {
    expect(run.carried("teams")).toEqual({ slug: true });
    expect(run.carried("members")).toEqual({
      email: true,
      // (team_id, name), and the index on (name, team_id) is the same rule.
      name: ["teamId"],
      // (seat, email): email states another already.
      seat: ["email"],
      // An operator class, a collation and an order that change nothing.
      code: true,
      // NULLS NOT DISTINCT, on a column that is never null.
      badge: true,
      locker: true,
    });
    expect(run.carried("shifts")).toEqual({
      slot: ["room"],
      startsOn: ["room"],
      room: ["slot", "startsOn"],
    });
  });

  it("carries none that is another rule, and says each by its own code", () => {
    expect(run.carried("accounts")).toEqual({});
    expect(run.said).toEqual([
      "warning dump/unique-compared accounts.alias",
      "warning dump/unique-column accounts.labels",
      "warning dump/unique-compared accounts.login",
      "warning dump/unique-nulls accounts.nickname",
      // It is on two columns, one of which the server stamps.
      "warning dump/unique-column accounts",
      // An expression names no column.
      "warning dump/unique-expression accounts",
      "warning dump/unique-partial accounts.phone",
      "info dump/unique-deferred members.locker",
      "warning dump/unique-crowded shifts",
      "warning dump/unique-unbounded articles.slug",
      "warning dump/unique-unbounded articles.heading",
    ]);
  });

  it("names the columns in each message, and what to write where the rule can be another", () => {
    expect(run.messages("dump/unique-partial")[0]).toContain(
      'unique index on "phone", CREATE UNIQUE INDEX accounts_open_phone ON public.accounts USING btree (phone) WHERE is_open, holds only the rows where is_open',
    );
    expect(run.messages("dump/unique-partial")[0]).toContain(
      '"x-formation-unique": true on "phone"',
    );
    expect(run.messages("dump/unique-expression")[0]).toContain("lower((email)::text)");
    expect(run.messages("dump/unique-column")[1]).toContain(
      '"created_at" is stamped by the server',
    );
    expect(run.messages("dump/unique-crowded")[0]).toContain('"starts_on", "slot"');
    expect(run.messages("dump/unique-compared")).toEqual([
      expect.stringContaining('the collation "public.no_case"'),
      expect.stringContaining("citext"),
    ]);
  });
});

describe("text in a unique constraint", () => {
  const ofLength = (...lengths: readonly string[]): Run =>
    fromDump(
      tableOf(
        lengths.map((type, at) => `c${at} ${type} NOT NULL`),
        `ALTER TABLE ONLY t ADD CONSTRAINT k UNIQUE (${lengths.map((_, at) => `c${at}`).join(", ")});`,
      ),
    );

  it("is written and asked for a bound where it has none, and the number is formation's", () => {
    const run = ofLength("text");

    expect(run.carried("t")).toEqual({ c0: true });
    // Said once: formation's own refusal is this one, and not a second.
    expect(run.said).toEqual(["warning dump/unique-unbounded t.c0"]);
    expect(run.messages("dump/unique-unbounded")[0]).toContain(
      'Give "c0" a "maxLength" of 650 or less.',
    );
  });

  it("is carried with the bound a varchar has, up to what an index entry fits", () => {
    expect(ofLength("character varying(650)")).toMatchObject({ said: [] });
    expect(ofLength("character varying(651)").said).toEqual(["warning dump/unique-unbounded t.c0"]);
    expect(ofLength("character varying(325)", "character varying(325)").said).toEqual([]);
    expect(ofLength("character varying(325)", "character varying(326)").said).toEqual([
      "warning dump/unique-unbounded t.c1",
    ]);
    // What is not text, or is one of a list, has a size of its own.
    expect(
      ofLength("integer", "uuid", "text CHECK (c2 = ANY (ARRAY['a'::text, 'b'::text]))").said,
    ).toEqual([]);
  });

  it("still says what formation would name otherwise, of a schema that waits for a bound", () => {
    const run = fromDump(
      'CREATE TABLE t (id uuid PRIMARY KEY, "nickName" text, code text UNIQUE);',
    );

    expect(run.diagnostics.map((each) => `${each.code} ${(each.path ?? []).join(".")}`)).toEqual([
      "dump/unique-unbounded t.code",
      "dump/plural-named t",
      "dump/name-changed t.nickName",
    ]);
  });
});

describe("a rule the schema holds without stating it", () => {
  it("leaves out the key again, and the key with more, and says nothing", () => {
    const run = fromDump(
      tableOf(
        ["a integer", "tags text[]"],
        "ALTER TABLE ONLY t ADD CONSTRAINT k UNIQUE (id);",
        "CREATE UNIQUE INDEX i ON t (a, id) NULLS NOT DISTINCT WHERE (a > 1);",
        "CREATE UNIQUE INDEX j ON t (id, tags, lower(a::text));",
      ),
    );

    expect(run.carried("t")).toEqual({});
    expect(run.said).toEqual([]);
  });

  it("says nothing of one that a constraint it carries is enough for, and says the one it is not", () => {
    const run = fromDump(
      tableOf(
        ["a integer NOT NULL", "b integer", "c integer"],
        "ALTER TABLE ONLY t ADD CONSTRAINT one UNIQUE (a), ADD CONSTRAINT two UNIQUE (b);",
        // Both columns are taken, and `a` alone holds the rows to more.
        "ALTER TABLE ONLY t ADD CONSTRAINT both UNIQUE (a, b);",
        "CREATE UNIQUE INDEX some ON t (a, c) WHERE (c > 1);",
        "CREATE UNIQUE INDEX null_a ON t (a, c) NULLS NOT DISTINCT;",
        // Two rows with no `b` are no fault of `two`, and are of this.
        "CREATE UNIQUE INDEX null_b ON t (b, c) NULLS NOT DISTINCT;",
      ),
    );

    expect(run.carried("t")).toEqual({ a: true, b: true });
    expect(run.said).toEqual(["warning dump/unique-nulls t"]);
    expect(run.messages("dump/unique-nulls")[0]).toContain("null_b");
  });

  it("says nothing of DEFERRABLE where the same rule is also stated without it", () => {
    const run = fromDump(
      tableOf(
        ["a integer", "b integer"],
        "ALTER TABLE ONLY t ADD UNIQUE (a, b) DEFERRABLE, ADD UNIQUE (b, a);",
      ),
    );

    expect(run.carried("t")).toEqual({ b: ["a"] });
    expect(run.said).toEqual([]);
  });

  it("gives a rule of one column its one place, whatever the dump writes first", () => {
    const run = fromDump(
      tableOf(
        ["a integer", "b integer"],
        "ALTER TABLE ONLY t ADD CONSTRAINT first UNIQUE (a, b);",
        "ALTER TABLE ONLY t ADD CONSTRAINT second UNIQUE (b);",
      ),
    );

    expect(run.carried("t")).toEqual({ a: ["b"], b: true });
    expect(run.said).toEqual([]);
  });
});

describe("what is compared some other way", () => {
  it("does not take an operator class, a collation or an overlap it does not know for equality", () => {
    const run = fromDump(
      tableOf(
        ["a text", "b varchar(9)", "c varchar(9)", "d varchar(9) COLLATE theirs.odd", "e integer"],
        "CREATE COLLATION public.plain (provider = icu, locale = 'de');",
        "CREATE UNIQUE INDEX a ON t (a theirs.text_ops);",
        'CREATE UNIQUE INDEX b ON t (b COLLATE "en_US" varchar_ops);',
        "CREATE UNIQUE INDEX c ON t (c COLLATE public.plain);",
        "CREATE UNIQUE INDEX d ON t (d);",
        "ALTER TABLE ONLY t ADD CONSTRAINT e UNIQUE (b, e WITHOUT OVERLAPS);",
      ),
    );

    // The last is no loss: `b` alone is unique, which is stricter.
    expect(run.carried("t")).toEqual({ b: true, c: true });
    expect(run.said).toEqual([
      "warning dump/unique-compared t.a",
      "warning dump/unique-compared t.d",
    ]);
    expect(
      fromDump(tableOf(["b varchar(9)", "e integer", "UNIQUE (b, e WITHOUT OVERLAPS)"])).said,
    ).toEqual(["warning dump/unique-compared t"]);
  });

  it("goes by what a domain is: its base type's case, and its collation", () => {
    const run = fromDump(
      [
        "CREATE COLLATION public.loose (provider = icu, deterministic = false, locale = 'und');",
        "CREATE DOMAIN public.login AS public.citext;",
        "CREATE DOMAIN public.label AS character varying(20) COLLATE public.loose;",
        tableOf(["a public.login UNIQUE", "b public.label UNIQUE"]),
      ].join("\n"),
    );

    expect(run.carried("t")).toEqual({});
    expect(run.said).toEqual([
      "warning dump/unique-compared t.a",
      "warning dump/unique-compared t.b",
    ]);
  });
});
