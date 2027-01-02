import { PGlite } from "@electric-sql/pglite";
import type { FieldNode, FieldShape } from "@formationjs/core";
import type { ResourceOptions } from "@formationjs/resource";
import { referenceTarget, resourceFromForm } from "@formationjs/resource";
import type { MigrationOutput } from "@formationjs/server-kit";
import { afterAll, describe, expect, it } from "vitest";

import { planMigration } from "./emit-migration.js";
import type { TableDefinition } from "./emit-table.js";
import { emitTable, tableDefinition } from "./emit-table.js";

// A migration is right when a database that was migrated ends up exactly like
// one created fresh from the same schema. That is checked here the only way it
// can be: both are built in a real Postgres (PGlite, in process) and their
// catalogs are compared, column by column and constraint by constraint.

type Extra = Partial<
  Pick<FieldNode, "optional" | "nullable" | "readOnly" | "defaultValue" | "references" | "unique">
>;

const field = (name: string, shape: FieldShape, extra: Extra = {}): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

type Version = Readonly<{
  fields: readonly FieldNode[];
  options?: ResourceOptions;
  name?: string;
}>;

const resourceOf = (version: Version) => {
  const outcome = resourceFromForm(
    { name: version.name ?? "Order", fields: version.fields, diagnostics: [] },
    version.options ?? {},
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const tableOf = (version: Version): TableDefinition => tableDefinition(resourceOf(version));

/** The migrations directory as a series of runs left it: each file written, and the snapshot. */
const directoryAfter = (planned: readonly MigrationOutput[]): readonly string[] => [
  ...planned.flatMap((output) => (output.migration === undefined ? [] : [output.migration.path])),
  ...(planned.length === 0 ? [] : ["snapshot.json"]),
];

/** Plans one migration after another, each from the snapshot the last one left. */
const plan = (steps: readonly (readonly Version[])[]): readonly MigrationOutput[] =>
  steps.reduce<readonly MigrationOutput[]>((planned, versions) => {
    const previous = planned[planned.length - 1]?.snapshot?.content;

    return [
      ...planned,
      planMigration({
        previous,
        existing: directoryAfter(planned),
        tables: versions.map(tableOf),
      }),
    ];
  }, []);

const sqlOf = (output: MigrationOutput | undefined): string => output?.migration?.content ?? "";

/** The statements a file runs: every line that is not a comment. */
const liveSql = (output: MigrationOutput | undefined): string =>
  sqlOf(output)
    .split("\n")
    .filter((line) => !line.startsWith("--"))
    .join("\n");

/**
 * The statements a file holds commented out, for a person to run by hand: a
 * rename in place of a drop and an add, or the rest of a change it did not
 * attempt. They are indented under the comment that explains them, which is
 * how they are told from prose here (and, being statements, from the list of
 * what a file destroys, which is indented the same way).
 */
const recipeOf = (output: MigrationOutput | undefined): string =>
  sqlOf(output)
    .split("\n")
    .filter((line) => line.startsWith("--   alter table "))
    .map((line) => line.slice("--   ".length))
    .join("\n");

const codesOf = (output: MigrationOutput | undefined): readonly string[] =>
  (output?.diagnostics ?? []).map((entry) => entry.code);

type Catalog = Readonly<{
  columns: readonly unknown[];
  constraints: readonly unknown[];
  indexes: readonly unknown[];
}>;

/** Everything Postgres knows about the tables, in an order that does not depend on how they got there. */
const catalogOf = async (database: PGlite): Promise<Catalog> => ({
  columns: (
    await database.query(
      `select table_name, column_name, udt_name, is_nullable, column_default, is_identity
       from information_schema.columns where table_schema = 'public'
       order by table_name, column_name`,
    )
  ).rows,
  constraints: (
    await database.query(
      `select conrelid::regclass::text as on_table, conname, pg_get_constraintdef(oid) as definition
       from pg_constraint where connamespace = 'public'::regnamespace
       order by 1, 2`,
    )
  ).rows,
  indexes: (
    await database.query(
      `select tablename, indexname, indexdef from pg_indexes where schemaname = 'public'
       order by 1, 2`,
    )
  ).rows,
});

/**
 * Migrates one database through every step and creates another from the last
 * step's `table.sql`, then hands back both catalogs.
 */
const evolve = async (
  steps: readonly (readonly Version[])[],
  between: readonly string[] = [],
): Promise<Readonly<{ migrated: Catalog; fresh: Catalog }>> => {
  const migrated = new PGlite();
  const fresh = new PGlite();

  try {
    await plan(steps).reduce<Promise<void>>(async (previous, output, index) => {
      await previous;
      await migrated.exec(sqlOf(output));
      // Rows written between two migrations, so the later one meets real data.
      if (between[index] !== undefined) await migrated.exec(between[index]);
    }, Promise.resolve());

    await (steps[steps.length - 1] ?? []).reduce<Promise<void>>(async (previous, version) => {
      await previous;
      await fresh.exec(emitTable(resourceOf(version)).content);
    }, Promise.resolve());

    return { migrated: await catalogOf(migrated), fresh: await catalogOf(fresh) };
  } finally {
    await migrated.close();
    await fresh.close();
  }
};

const v1: Version = {
  fields: [
    field("title", { kind: "string", min: { value: 1 }, max: { value: 80 } }),
    field("quantity", { kind: "number", integer: true, min: { value: 0 }, max: { value: 100 } }),
    field("status", {
      kind: "enum",
      options: [
        { value: "open", label: "Open" },
        { value: "closed", label: "Closed" },
      ],
    }),
    field("notes", text, { optional: true }),
    field("createdAt", instant, { readOnly: true }),
  ],
};

describe("a migrated database is the database a fresh one would be", () => {
  it("after the first migration, which creates every table", async () => {
    const { migrated, fresh } = await evolve([[v1]]);

    expect(migrated).toEqual(fresh);
    expect(migrated.columns.length).toBeGreaterThan(0);
  });

  it("where a uuid is held to a length: created, added, and made of text that was", async () => {
    // A length check on a `uuid` column is one Postgres has no function for
    // (`char_length(uuid) does not exist`), so each of these was a migration
    // that stopped: the first one a project ever ran, for the first.
    const sized: FieldShape = {
      kind: "string",
      format: "uuid",
      min: { value: 1 },
      max: { value: 36 },
    };
    const held: FieldShape = { kind: "string", min: { value: 1 }, max: { value: 36 } };
    const first: Version = { fields: [field("ref", sized), field("code", held)] };
    const second: Version = {
      fields: [
        field("ref", sized),
        field("code", sized),
        field("other", sized, { optional: true }),
      ],
    };
    const { migrated, fresh } = await evolve(
      [[first], [second]],
      [
        `insert into "orders" ("ref", "code") values ('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222')`,
      ],
    );

    expect(migrated).toEqual(fresh);
    expect(migrated.constraints).toEqual([expect.objectContaining({ conname: "orders_pkey" })]);
    expect(sqlOf(plan([[first], [second]])[1])).not.toContain("char_length");
  });

  it("after columns are added, with a default, as optional, and as a list", async () => {
    const v2: Version = {
      fields: [
        ...v1.fields,
        field("priority", whole, { optional: true, defaultValue: 3 }),
        field("reviewer", text, { optional: true }),
        field("tags", { kind: "array", of: text, max: { value: 5 } }, { optional: true }),
        field("express", { kind: "boolean" }, { optional: true, defaultValue: false }),
      ],
    };
    const { migrated, fresh } = await evolve(
      [[v1], [v2]],
      [`insert into "orders" ("title", "quantity", "status") values ('Row', 1, 'open')`],
    );

    expect(migrated).toEqual(fresh);
  });

  it("after rules change: a bound moved, an enum grown, a length dropped", async () => {
    const v2: Version = {
      fields: [
        field("title", { kind: "string", min: { value: 1 } }),
        field("quantity", { kind: "number", integer: true, min: { value: 1 }, max: { value: 50 } }),
        field("status", {
          kind: "enum",
          options: [
            { value: "open", label: "Open" },
            { value: "closed", label: "Closed" },
            { value: "archived", label: "Archived" },
          ],
        }),
        field("notes", { kind: "string", max: { value: 500 } }, { optional: true }),
        field("createdAt", instant, { readOnly: true }),
      ],
    };
    const { migrated, fresh } = await evolve(
      [[v1], [v2]],
      [`insert into "orders" ("title", "quantity", "status") values ('Row', 5, 'open')`],
    );

    expect(migrated).toEqual(fresh);
  });

  it("after a type, a nullability and a default change", async () => {
    const v2: Version = {
      fields: [
        field("title", { kind: "string", min: { value: 1 }, max: { value: 80 } }),
        // The bounds that proved it fit in 32 bits are gone, so it is a bigint now.
        field("quantity", whole, { defaultValue: 1 }),
        field("status", text, { optional: true }),
        // Was optional; every stored row has a value, so it can become required.
        field("notes", text),
        field("createdAt", instant, { readOnly: true }),
      ],
    };
    const { migrated, fresh } = await evolve(
      [[v1], [v2]],
      [
        `insert into "orders" ("title", "quantity", "status", "notes") values ('Row', 5, 'open', 'n')`,
      ],
    );

    expect(migrated).toEqual(fresh);
  });

  it("after a column is dropped, a table is added and a table is dropped", async () => {
    const product: Version = {
      name: "Product",
      fields: [field("sku", text), field("name", text)],
      options: { key: "sku" },
    };
    const customer: Version = { name: "Customer", fields: [field("email", text)] };
    const slimmer: Version = {
      fields: v1.fields.filter((entry) => entry.path[0] !== "notes"),
    };
    const { migrated, fresh } = await evolve([
      [v1, product],
      [slimmer, customer],
    ]);

    expect(migrated).toEqual(fresh);
    expect(JSON.stringify(migrated.columns)).not.toContain('"products"');
  });

  it("across several migrations in a row", async () => {
    const v2: Version = { fields: [...v1.fields, field("reviewer", text, { optional: true })] };
    const v3: Version = {
      fields: [
        ...v2.fields.filter((entry) => entry.path[0] !== "status"),
        field("total", { kind: "number", integer: false, min: { value: 0 } }, { optional: true }),
      ],
    };
    const { migrated, fresh } = await evolve([[v1], [v2], [v3]]);

    expect(migrated).toEqual(fresh);
  });
});

describe("what a migration refuses to paper over", () => {
  it("fails, as a whole, when a required column is added to a table with rows", async () => {
    const v2: Version = {
      fields: [...v1.fields, field("reviewer", text, { optional: true }), field("owner", text)],
    };
    const [create, change] = plan([[v1], [v2]]);
    const database = new PGlite();

    try {
      await database.exec(sqlOf(create));
      await database.exec(
        `insert into "orders" ("title", "quantity", "status") values ('Row', 1, 'open')`,
      );

      const outcome = await database.exec(sqlOf(change)).then(
        () => "applied",
        () => "refused",
      );
      const columns = (await catalogOf(database)).columns as readonly Readonly<{
        column_name: string;
      }>[];

      // Strict on purpose: a migration that added it nullable would succeed
      // and leave the table disagreeing with the schema.
      expect(outcome).toBe("refused");
      // And atomic: the optional column added before the one that failed is
      // not there either. A file is one transaction's worth of change.
      expect(columns.map((column) => column.column_name)).not.toContain("reviewer");
    } finally {
      await database.close();
    }
  });

  it("says in the file what to do about it", () => {
    const v2: Version = { fields: [...v1.fields, field("owner", text)] };

    expect(sqlOf(plan([[v1], [v2]])[1])).toContain(
      '-- Fails if the table has rows: they have no value for this column.\n-- Give it a default here, or add it nullable, fill it, then set not null.\nalter table "orders" add column "owner" text not null;',
    );
  });
});

describe("what a migration says before it runs", () => {
  it("lists, at the top, everything it deletes for good, and warns about each", () => {
    const slimmer: Version = { fields: v1.fields.filter((entry) => entry.path[0] !== "notes") };
    const [, change] = plan([[v1], [slimmer]]);

    expect(sqlOf(change)).toContain(
      "-- DESTROYS DATA:\n--   column orders.notes and everything in it",
    );
    expect(change?.diagnostics.map((entry) => entry.code)).toEqual(["migration/destructive"]);
  });

  it("does not attempt a change of key, and says so in the file and on the run", () => {
    const numbered: Version = { fields: [field("id", whole, { readOnly: true }), ...v1.fields] };
    const [, change] = plan([[v1], [numbered]]);

    expect(sqlOf(change)).toContain("TODO(formation): how orders.id is keyed or numbered changed.");
    expect(change?.diagnostics.map((entry) => entry.code)).toContain("migration/not-attempted");
  });

  it("adds a new key as an ordinary column, since the table still has its old key", async () => {
    const keyed: Version = {
      fields: [field("code", text), ...v1.fields],
      options: { key: "code" },
    };
    const [create, change] = plan([[v1], [keyed]]);
    const database = new PGlite();

    try {
      // `add column "code" text primary key` can never run: a table has one
      // primary key, and the old one is only dropped further down the file.
      expect(liveSql(change)).toContain('alter table "orders" add column "code" text not null;');
      expect(liveSql(change)).not.toContain("primary key");
      expect(sqlOf(change)).toContain("TODO(formation): orders.code is the key now.");
      expect(sqlOf(change)).toContain('alter table "orders" add primary key ("code");');
      expect(codesOf(change)).toContain("migration/not-attempted");

      await database.exec(sqlOf(create));
      await database.exec(sqlOf(change));
    } finally {
      await database.close();
    }
  });
});

describe("a column that may have been renamed", () => {
  const titled = (name: string, max: number): FieldNode =>
    field(name, { kind: "string", min: { value: 1 }, max: { value: max } });

  const withTitleAs = (name: string, max: number, more: readonly FieldNode[] = []): Version => ({
    fields: [
      ...v1.fields.map((entry) => (entry.path[0] === "title" ? titled(name, max) : entry)),
      ...more,
    ],
  });

  /**
   * Runs `create`, a row, then each script, and hands back the catalog beside
   * a fresh database's and the row as it ended up.
   */
  const followed = async (
    create: MigrationOutput | undefined,
    scripts: readonly string[],
    last: Version,
  ): Promise<Readonly<{ migrated: Catalog; fresh: Catalog; rows: readonly unknown[] }>> => {
    const migrated = new PGlite();
    const fresh = new PGlite();

    try {
      await migrated.exec(sqlOf(create));
      await migrated.exec(
        `insert into "orders" ("title", "quantity", "status") values ('Row', 1, 'open')`,
      );
      await scripts.reduce<Promise<void>>(async (previous, script) => {
        await previous;
        await migrated.exec(script);
      }, Promise.resolve());
      await fresh.exec(emitTable(resourceOf(last)).content);

      return {
        migrated: await catalogOf(migrated),
        fresh: await catalogOf(fresh),
        rows: (await migrated.query(`select * from "orders"`)).rows,
      };
    } finally {
      await migrated.close();
      await fresh.close();
    }
  };

  it("is written as a drop and an add, with the whole rename beside them to use instead", () => {
    const [, change] = plan([[v1], [withTitleAs("name", 80)]]);

    expect(liveSql(change)).toContain('alter table "orders" add column "name" text not null');
    expect(liveSql(change)).toContain('alter table "orders" drop column "title";');
    // Every statement of the rename, under its real names: the column, and
    // each check that is named after it.
    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" rename column "title" to "name";',
      'alter table "orders" rename constraint "orders_title_min_length" to "orders_name_min_length";',
      'alter table "orders" rename constraint "orders_title_max_length" to "orders_name_max_length";',
    ]);
  });

  it("renames the column in a check and not the same characters in the text it is compared with", async () => {
    // One value each, and that value is the column's own name in quotes:
    // `"x" in ('"x"')`. Renamed, Postgres has `"y" in ('"x"')`, which is not
    // the check the new column has. Every `"x"` used to be replaced, the
    // text's too, so the two were taken for one check and the recipe renamed
    // it: the old rule stayed, under the new rule's name, refusing every
    // value the API now takes.
    const only = (name: string): Version => ({
      fields: [field(name, { kind: "enum", options: [{ value: `"${name}"`, label: name }] })],
    });
    const [create, change] = plan([[only("x")], [only("y")]]);

    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" rename column "x" to "y";',
      'alter table "orders" drop constraint "orders_x_in";',
      `alter table "orders" add constraint "orders_y_in" check ("y" in ('"y"'));`,
    ]);

    // And run, it leaves the table a new database would have.
    const migrated = new PGlite();
    const fresh = new PGlite();

    try {
      await migrated.exec(sqlOf(create));
      await migrated.exec(recipeOf(change));
      await fresh.exec(emitTable(resourceOf(only("y"))).content);

      expect(await catalogOf(migrated)).toEqual(await catalogOf(fresh));
    } finally {
      await migrated.close();
      await fresh.close();
    }
  });

  it("keeps its data when the rename is run instead, and later migrations still apply", async () => {
    // Renamed, then one of its rules moved, then a new column under the old
    // name: the two things a rename that left the checks under their old
    // names would break.
    const last = withTitleAs("name", 120, [{ ...titled("title", 40), optional: true }]);
    const [create, rename, widen, reuse] = plan([
      [v1],
      [withTitleAs("name", 80)],
      [withTitleAs("name", 120)],
      [last],
    ]);
    const { migrated, fresh, rows } = await followed(
      create,
      [recipeOf(rename), sqlOf(widen), sqlOf(reuse)],
      last,
    );

    expect(rows).toMatchObject([{ name: "Row", title: null }]);
    expect(migrated).toEqual(fresh);
    expect(JSON.stringify(migrated.constraints)).toContain("orders_title_max_length");
  });

  it("covers a rule that changed along with the name", async () => {
    const [create, change] = plan([[v1], [withTitleAs("name", 120)]]);
    const { migrated, fresh, rows } = await followed(
      create,
      [recipeOf(change)],
      withTitleAs("name", 120),
    );

    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" rename column "title" to "name";',
      'alter table "orders" rename constraint "orders_title_min_length" to "orders_name_min_length";',
      'alter table "orders" drop constraint "orders_title_max_length";',
      'alter table "orders" add constraint "orders_name_max_length" check (char_length("name") <= 120);',
    ]);
    expect(rows).toMatchObject([{ name: "Row" }]);
    expect(migrated).toEqual(fresh);
  });

  it("is offered only between columns that hold the same kind of value", () => {
    const [, change] = plan([
      [v1],
      [
        {
          fields: [
            ...v1.fields.filter((entry) => entry.path[0] !== "notes"),
            field("remarks", text, { optional: true }),
            field("weight", { kind: "number", integer: false }, { optional: true }),
          ],
        },
      ],
    ]);

    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" rename column "notes" to "remarks";',
    ]);
  });
});

describe("files and the snapshot", () => {
  it("numbers migrations in order and names each for what it does", () => {
    const product: Version = { name: "Product", fields: [field("name", text)] };
    const outputs = plan([
      [v1, product],
      [{ fields: [...v1.fields, field("reviewer", text, { optional: true })] }, product],
      [
        { fields: v1.fields },
        { name: "Product", fields: [field("name", text), field("price", whole)] },
      ],
    ]);

    expect(outputs.map((output) => output.migration?.path)).toEqual([
      "0001_create_tables.sql",
      "0002_alter_orders.sql",
      "0003_update.sql",
    ]);
  });

  it("writes nothing when nothing changed, and leaves the snapshot as it was", () => {
    const [first, second] = plan([[v1], [v1]]);

    expect(second?.migration).toBeUndefined();
    expect(second?.snapshot?.content).toBe(first?.snapshot?.content);
    expect(second?.diagnostics).toEqual([]);
  });

  it("does not depend on the order resources are listed in", () => {
    const product: Version = { name: "Product", fields: [field("name", text)] };
    const [first] = plan([[v1, product]]);
    const reordered = planMigration({
      previous: first?.snapshot?.content,
      existing: directoryAfter([first].flatMap((output) => (output === undefined ? [] : [output]))),
      tables: [product, v1].map(tableOf),
    });

    expect(reordered.migration).toBeUndefined();
    expect(reordered.snapshot?.content).toBe(first?.snapshot?.content);
  });

  it("refuses a snapshot it cannot read, instead of creating every table again", () => {
    const existing = ["0001_create_orders.sql", "snapshot.json"];
    const broken = planMigration({ previous: "{ not json", existing, tables: [tableOf(v1)] });
    const wrongShape = planMigration({
      previous: '{"version":1}',
      existing,
      tables: [tableOf(v1)],
    });

    expect(broken.migration).toBeUndefined();
    expect(broken.snapshot).toBeUndefined();
    expect(broken.diagnostics[0]).toMatchObject({
      severity: "error",
      code: "migration/snapshot-invalid",
    });
    expect(wrongShape.diagnostics[0]?.code).toBe("migration/snapshot-invalid");
  });

  it("refuses a snapshot that is gone while the migrations it described are there", () => {
    // Read as "never migrated", this would plan 0001 again, from today's
    // tables, over the 0001 that databases have already run.
    const lost = planMigration({
      previous: undefined,
      existing: ["0001_create_orders.sql", "0002_alter_orders.sql"],
      tables: [tableOf(v1)],
    });

    expect(lost.migration).toBeUndefined();
    expect(lost.snapshot).toBeUndefined();
    expect(lost.diagnostics).toHaveLength(1);
    expect(lost.diagnostics[0]).toMatchObject({
      severity: "error",
      code: "migration/snapshot-invalid",
    });
    // It says which file it found, and both ways back.
    expect(lost.diagnostics[0]?.message).toContain("0002_alter_orders.sql");
    expect(lost.diagnostics[0]?.message).toContain("Restore it from version control");
    expect(lost.diagnostics[0]?.message).toContain("If it was never committed");
  });

  it("starts at 0001 when there is no snapshot and nothing numbered beside it", () => {
    const first = planMigration({
      previous: undefined,
      existing: ["README.md", "seed.sql"],
      tables: [tableOf(v1)],
    });

    expect(first.migration?.path).toBe("0001_create_orders.sql");
    expect(first.diagnostics).toEqual([]);
  });

  it("numbers after the highest file in the directory, whatever the snapshot counts", () => {
    const [first] = plan([[v1]]);
    const grown: Version = { fields: [...v1.fields, field("reviewer", text, { optional: true })] };
    // A migration written by hand, one merged in from another branch, and one
    // whose name the runner would not accept: each still holds its number.
    const next = planMigration({
      previous: first?.snapshot?.content,
      existing: [
        "0001_create_orders.sql",
        "0002_add_index.sql",
        "0003_alter_orders.sql",
        "0004_Back-Fill.SQL",
        "snapshot.json",
      ],
      tables: [tableOf(grown)],
    });

    expect(next.migration?.path).toBe("0005_alter_orders.sql");
  });

  it("numbers after the snapshot's highest too, when a file it lists is gone", () => {
    const [, second] = plan([
      [v1],
      [{ fields: [...v1.fields, field("reviewer", text, { optional: true })] }],
    ]);
    const next = planMigration({
      previous: second?.snapshot?.content,
      existing: ["0001_create_orders.sql", "snapshot.json"],
      tables: [tableOf(v1)],
    });

    expect(next.migration?.path).toBe("0003_alter_orders.sql");
  });

  it("never names a migration after a file that is already there", () => {
    const steps: readonly (readonly Version[])[] = [
      [v1],
      [{ fields: [...v1.fields, field("reviewer", text, { optional: true })] }],
      [v1],
      [{ fields: [...v1.fields, field("reviewer", text, { optional: true })] }],
    ];
    const names = plan(steps).map((output) => output.migration?.path);

    // The second and the fourth are the same change to the same table, which
    // is the same name but for the number.
    expect(new Set(names).size).toBe(names.length);
    expect(names[3]).toBe("0004_alter_orders.sql");
  });
});

// ---- Changing a column's type --------------------------------------------------

type Sample = Readonly<{
  /** The column type the table emitter gives it. */
  type: string;
  /** The simplest field that is stored as that type: optional, no default, the fewest rules. */
  plain: FieldNode;
  /** The same type as a required field with every rule and default it can carry. */
  ruled: FieldNode;
}>;

const sample = (
  type: string,
  plain: FieldShape,
  ruled: FieldShape,
  defaultValue?: string | number | boolean,
): Sample => ({
  type,
  plain: field("value", plain, { optional: true }),
  ruled: field("value", ruled, defaultValue === undefined ? {} : { defaultValue }),
});

const small: FieldShape = { kind: "number", integer: true, min: { value: 0 }, max: { value: 100 } };
const decimal: FieldShape = { kind: "number", integer: false };
const flag: FieldShape = { kind: "boolean" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
const nested: FieldShape = { kind: "object", fields: [field("label", text)] };
const listOf = (of: FieldShape, max?: number): FieldShape => ({
  kind: "array",
  of,
  ...(max === undefined ? {} : { min: { value: 1 }, max: { value: max } }),
});

/** Every column type the table emitter can produce: eight scalars, an array of each but the dates, and a document. */
const SAMPLES: readonly Sample[] = [
  sample("text", text, { kind: "string", min: { value: 1 }, max: { value: 80 } }, "3"),
  sample("uuid", uuid, uuid, "00000000-0000-4000-8000-000000000000"),
  sample(
    "integer",
    small,
    {
      kind: "enum",
      options: [
        { value: 1, label: "One" },
        { value: 2, label: "Two" },
      ],
    },
    1,
  ),
  sample("bigint", whole, { kind: "number", integer: true, min: { value: 0 } }, 3),
  sample(
    "double precision",
    decimal,
    { kind: "number", integer: false, min: { value: 0 }, max: { value: 100 } },
    1.5,
  ),
  sample("boolean", flag, flag, true),
  sample("timestamptz", instant, instant),
  sample("date", day, day),
  sample("text[]", listOf(text), listOf(text, 5)),
  sample("uuid[]", listOf(uuid), listOf(uuid, 5)),
  sample("integer[]", listOf(small), listOf(small, 5)),
  sample("bigint[]", listOf(whole), listOf(whole, 5)),
  sample("double precision[]", listOf(decimal), listOf(decimal, 5)),
  sample("boolean[]", listOf(flag), listOf(flag, 5)),
  sample("jsonb", nested, listOf(nested, 5)),
];

const TYPES = SAMPLES.map((entry) => entry.type);

describe("a change of type", () => {
  // One database for the cases that each move one row: starting Postgres costs
  // more than everything a case then asks of it. Each drops its table after.
  const database = new PGlite();

  afterAll(() => database.close());

  /** One row holding `value`, moved from one field to another; what the migration said and what the row holds after. */
  const converting = async (
    from: FieldNode,
    to: FieldNode,
    value: string,
  ): Promise<
    Readonly<{ change: MigrationOutput | undefined; outcome: string; rows: readonly unknown[] }>
  > => {
    const [create, change] = plan([[{ fields: [from] }], [{ fields: [to] }]]);

    try {
      await database.exec(sqlOf(create));
      await database.exec(`insert into "orders" ("value") values (${value})`);

      const outcome = await database.exec(sqlOf(change)).then(
        () => "applied",
        (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
      );

      return {
        change,
        outcome,
        rows: (
          await database.query(`select "value", pg_typeof("value")::text as "type" from "orders"`)
        ).rows,
      };
    } finally {
      await database.exec(`drop table if exists "orders"`);
    }
  };

  it("covers every type a table can hold", () => {
    expect(
      SAMPLES.flatMap((entry) => [entry.plain, entry.ruled]).map(
        (entry) =>
          tableOf({ fields: [entry] }).columns.find((column) => column.name === "value")?.type,
      ),
    ).toEqual(TYPES.flatMap((type) => [type, type]));
  });

  it("runs on an empty table for every pair of types, and ends where a fresh table starts", async () => {
    const variants = SAMPLES.flatMap((entry) => [
      { label: entry.type, field: entry.plain },
      { label: `${entry.type} with rules`, field: entry.ruled },
    ]);
    const pairs = variants.flatMap((from, left) =>
      variants.flatMap((to, right) => {
        if (left === right) return [];

        // A table of its own for each pair, so one database holds them all.
        const options = { plural: `pair_${left}_${right}` };
        const [create, change] = plan([
          [{ fields: [from.field], options }],
          [{ fields: [to.field], options }],
        ]);

        return [
          {
            label: `${from.label} -> ${to.label}`,
            table: `pair_${left}_${right}`,
            create: sqlOf(create),
            change: sqlOf(change),
            // What a person runs after doing what a TODO says. On an empty
            // table any value converts, so `null` stands in for the answer.
            rest: recipeOf(change).split(" using ...;").join(" using null;"),
            fresh: emitTable(resourceOf({ fields: [to.field], options })).content,
          },
        ];
      }),
    );
    const migrated = new PGlite();
    const fresh = new PGlite();

    try {
      await migrated.exec(pairs.map((pair) => pair.create).join("\n"));
      await fresh.exec(pairs.map((pair) => pair.fresh).join("\n"));

      const refused = await pairs.reduce<Promise<readonly string[]>>(async (previous, pair) => {
        const failures = await previous;
        const outcome = await migrated
          .exec(pair.change)
          .then(() => migrated.exec(pair.rest))
          .then(
            () => undefined,
            (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
          );

        return outcome === undefined ? failures : [...failures, `${pair.label}: ${outcome}`];
      }, Promise.resolve([]));
      const tablesOf = (catalog: Catalog): Readonly<Record<string, string>> =>
        Object.fromEntries(
          pairs.map((pair) => [
            pair.label,
            JSON.stringify([
              (catalog.columns as readonly Readonly<{ table_name: string }>[]).filter(
                (row) => row.table_name === pair.table,
              ),
              (catalog.constraints as readonly Readonly<{ on_table: string }>[]).filter(
                (row) => row.on_table === pair.table,
              ),
            ]),
          ]),
        );
      const arrived = tablesOf(await catalogOf(migrated));
      const expected = tablesOf(await catalogOf(fresh));

      expect(refused).toEqual([]);
      expect(pairs.filter((pair) => arrived[pair.label] !== expected[pair.label])).toEqual([]);
      expect(pairs).toHaveLength(variants.length * (variants.length - 1));
    } finally {
      await migrated.close();
      await fresh.close();
    }
  }, 300_000);

  it("is converted only where no stored value can quietly become another", () => {
    const convertedTo = (from: Sample): readonly string[] =>
      SAMPLES.filter(
        (to) =>
          to.type !== from.type &&
          !codesOf(plan([[{ fields: [from.plain] }], [{ fields: [to.plain] }]])[1]).includes(
            "migration/not-attempted",
          ),
      ).map((to) => to.type);
    const scalars = ["uuid", "integer", "bigint", "double precision", "boolean"];
    const arrays = scalars.map((type) => `${type}[]`);

    expect(Object.fromEntries(SAMPLES.map((from) => [from.type, convertedTo(from)]))).toEqual({
      // Text reads as anything but a date, which Postgres reads too generously.
      text: [...scalars, "jsonb"],
      uuid: ["text", "jsonb"],
      integer: ["text", "bigint", "double precision", "boolean", "jsonb"],
      bigint: ["text", "integer", "double precision", "boolean", "jsonb"],
      // Not to a whole number: 1.5 would be rounded, not refused.
      "double precision": ["text", "boolean", "jsonb"],
      boolean: ["text", "integer", "bigint", "double precision", "jsonb"],
      // Not to each other: a date has no time of day, and an instant no one day.
      timestamptz: ["text", "jsonb"],
      date: ["text", "jsonb"],
      // Item by item, as the scalars do, and to a document.
      "text[]": [...arrays, "jsonb"],
      "uuid[]": ["text[]", "jsonb"],
      "integer[]": ["text[]", "bigint[]", "double precision[]", "boolean[]", "jsonb"],
      "bigint[]": ["text[]", "integer[]", "double precision[]", "boolean[]", "jsonb"],
      "double precision[]": ["text[]", "boolean[]", "jsonb"],
      "boolean[]": ["text[]", "integer[]", "bigint[]", "double precision[]", "jsonb"],
      // A document reads as whatever its text reads as, and as a list of that.
      jsonb: ["text", ...scalars, "text[]", ...arrays],
    });
  });

  it("drops the old default before the type changes and sets the new one after", async () => {
    // Postgres refuses to change the type of a column whose default it cannot
    // cast by itself, with or without rows: '3' is not a bigint to it.
    const { change, outcome, rows } = await converting(
      field("value", text, { defaultValue: "3" }),
      field("value", whole, { defaultValue: 3 }),
      "'7'), (default",
    );

    expect(
      liveSql(change)
        .split("\n")
        .filter((line) => line !== ""),
    ).toEqual([
      'alter table "orders" alter column "value" drop default;',
      'alter table "orders" alter column "value" type bigint using "value"::bigint;',
      'alter table "orders" alter column "value" set default 3;',
    ]);
    expect(outcome).toBe("applied");
    expect(rows).toEqual([
      { value: 7, type: "bigint" },
      { value: 3, type: "bigint" },
    ]);
  });

  it("drops a default the new type has none of, such as a text one on what becomes a document", async () => {
    const { outcome } = await converting(
      field("value", text, { defaultValue: "x" }),
      field("value", nested),
      "default",
    );

    expect(outcome).toBe("applied");
  });

  it("turns a list into a document, and a document into a list, item for item", async () => {
    const dates = listOf(instant);
    const out = await converting(
      field("value", listOf(text)),
      field("value", dates),
      `'{a,"b c"}'`,
    );
    const back = await converting(
      field("value", dates),
      field("value", listOf(text)),
      `'["2026-01-02T03:04:05.000Z", "it''s \\"quoted\\""]'`,
    );
    const counted = await converting(
      field("value", dates),
      field("value", listOf(whole)),
      `'[1, 2]'`,
    );

    expect(out.outcome).toBe("applied");
    expect(out.rows).toEqual([{ value: ["a", "b c"], type: "jsonb" }]);
    expect(back.outcome).toBe("applied");
    expect(back.rows).toEqual([
      { value: ["2026-01-02T03:04:05.000Z", 'it\'s "quoted"'], type: "text[]" },
    ]);
    expect(counted.rows).toEqual([{ value: [1, 2], type: "bigint[]" }]);
  });

  it("refuses a document that is not a list, or holds an item the new list cannot", async () => {
    const dates = listOf(instant);
    const object = await converting(
      field("value", dates),
      field("value", listOf(text)),
      `'{"a": 1}'`,
    );
    const fraction = await converting(
      field("value", dates),
      field("value", listOf(whole)),
      `'[1.5]'`,
    );

    expect(object.outcome).toContain("cannot extract elements from an object");
    expect(fraction.outcome).toContain("invalid input syntax for type bigint");
    expect(sqlOf(object.change)).toContain("-- Fails if a stored document is not a list.");
  });

  it("unwraps a document that held text, where a cast would have kept the quotes", async () => {
    const either: FieldShape = {
      kind: "enum",
      options: [
        { value: "a", label: "A" },
        { value: 1, label: "One" },
      ],
    };
    const word = await converting(field("value", either), field("value", text), `'"a"'`);
    const number = await converting(field("value", either), field("value", text), `'1'`);
    const wrapped = await converting(field("value", text), field("value", either), `'123'`);

    expect(word.rows).toEqual([{ value: "a", type: "text" }]);
    expect(number.rows).toEqual([{ value: "1", type: "text" }]);
    // And the other way a string stays a string: '123' is not read as a number.
    expect(wrapped.rows).toEqual([{ value: "123", type: "jsonb" }]);
  });

  // Postgres reads the words NaN, Infinity and inf as numbers. A text column
  // that held one became a number column holding a value no request could
  // have stored: it passed `>= 0`, and a record was read back with the text
  // "NaN" where its type says a number.
  it("refuses, in a text that becomes a number, the words Postgres reads as numbers and no record holds", async () => {
    const words = ["NaN", "Infinity", "-Infinity", "inf", "  nan ", "+INF"];
    const refused = await words.reduce<Promise<readonly (readonly [string, unknown])[]>>(
      async (earlier, word) => {
        const done = await earlier;
        const { outcome, rows } = await converting(
          field("value", text),
          field("value", { kind: "number", integer: false, min: { value: 0 } }),
          `'${word}'`,
        );

        return [...done, [outcome, rows] as const];
      },
      Promise.resolve([]),
    );

    expect(refused).toHaveLength(words.length);
    // Each fails, in words that say why, and the text is still there.
    expect(refused).toEqual(
      words.map((word) => [
        `invalid input syntax for type double precision: "not a number a record can hold: ${word}"`,
        [{ value: word, type: "text" }],
      ]),
    );
  });

  it("goes on reading every other text as the number it spells", async () => {
    const spelled: readonly (readonly [string, number | null])[] = [
      ["'12.5'", 12.5],
      ["'1e3'", 1000],
      ["' .5 '", 0.5],
      ["'-0'", -0],
      ["'1e308'", 1e308],
      ["null", null],
    ];
    const read = await spelled.reduce<Promise<readonly unknown[]>>(async (earlier, [value]) => {
      const done = await earlier;
      const { outcome, rows } = await converting(
        field("value", text, { optional: true }),
        field("value", decimal, { optional: true }),
        value,
      );

      return [...done, [outcome, rows]];
    }, Promise.resolve([]));
    const word = await converting(field("value", text), field("value", decimal), "'twelve'");

    expect(read).toHaveLength(spelled.length);
    expect(read).toEqual(
      spelled.map(([, value]) => ["applied", [{ value, type: "double precision" }]]),
    );
    // What is no number at all fails as it did, in Postgres's own words.
    expect(word.outcome).toBe('invalid input syntax for type double precision: "twelve"');
  });

  it("refuses those words item by item in a list, and in a document that is read as a number", async () => {
    const either: FieldShape = {
      kind: "enum",
      options: [
        { value: "a", label: "A" },
        { value: 1, label: "One" },
      ],
    };
    const list = await converting(
      field("value", listOf(text)),
      field("value", listOf(decimal)),
      `'{1.5,NaN}'`,
    );
    const numbers = await converting(
      field("value", listOf(text)),
      field("value", listOf(decimal)),
      `'{1.5,-0.25,2}'`,
    );
    // An item that is null is no number to refuse: the list is asked whether it
    // holds one of the three, and a null is none of them.
    const gap = await converting(
      field("value", listOf(text)),
      field("value", listOf(decimal)),
      `'{1.5,NULL}'`,
    );
    const document = await converting(
      field("value", either),
      field("value", decimal),
      `'"Infinity"'`,
    );
    const held = await converting(field("value", either), field("value", decimal), `'1.5'`);
    const items = await converting(
      field("value", listOf(instant)),
      field("value", listOf(decimal)),
      `'[1, "-inf"]'`,
    );
    const counted = await converting(
      field("value", listOf(instant)),
      field("value", listOf(decimal)),
      `'[1, 2.5]'`,
    );

    expect(list.outcome).toBe(
      'malformed array literal: "not a number a record can hold: {1.5,NaN}"',
    );
    expect(list.rows).toEqual([{ value: ["1.5", "NaN"], type: "text[]" }]);
    expect(numbers.outcome).toBe("applied");
    expect(numbers.rows).toEqual([{ value: [1.5, -0.25, 2], type: "double precision[]" }]);
    expect(gap.outcome).toBe("applied");
    expect(document.outcome).toBe(
      'invalid input syntax for type double precision: "not a number a record can hold: Infinity"',
    );
    expect(document.rows).toEqual([{ value: "Infinity", type: "jsonb" }]);
    expect(held.rows).toEqual([{ value: 1.5, type: "double precision" }]);
    expect(items.outcome).toBe(
      'malformed array literal: "not a number a record can hold: {1,-inf}"',
    );
    expect(counted.rows).toEqual([{ value: [1, 2.5], type: "double precision[]" }]);
    // And the file says so above the statement, where whoever applies it reads.
    expect(sqlOf(list.change)).toContain(
      [
        "-- Item by item. Fails if a stored value does not read as a number, and on NaN, Infinity and",
        "-- -Infinity: Postgres reads those words as numbers, and no record holds one.",
      ].join("\n"),
    );
  });

  it("goes through integer where Postgres has no direct cast", async () => {
    const { change, outcome, rows } = await converting(
      field("value", flag),
      field("value", whole),
      "true",
    );

    expect(liveSql(change)).toContain('using "value"::integer::bigint;');
    expect(sqlOf(change)).toContain("-- true becomes 1 and false becomes 0.");
    expect(outcome).toBe("applied");
    expect(rows).toEqual([{ value: 1, type: "bigint" }]);
  });

  it("reads only 1 and 0 back as booleans, where Postgres's cast calls every other number true", async () => {
    const one = await converting(field("value", whole), field("value", flag), "1");
    const two = await converting(field("value", whole), field("value", flag), "2");

    expect(liveSql(one.change)).toContain('using "value"::text::boolean;');
    expect(one.rows).toEqual([{ value: true, type: "boolean" }]);
    // Refused, not turned into `true`: the 2 is still there to be decided on.
    expect(two.outcome).toContain("invalid input syntax for type boolean");
    expect(two.rows).toEqual([{ value: 2, type: "bigint" }]);
  });

  it("writes an instant as the text the API returns for it, whatever the session's zone", async () => {
    try {
      // `::text` would have written 2026-11-27 21:00:00.123+09 here.
      await database.exec(`set time zone 'Asia/Tokyo'`);

      const { outcome, rows } = await converting(
        field("value", instant),
        field("value", text),
        `'2026-11-27T12:00:00.123Z'`,
      );

      expect(outcome).toBe("applied");
      expect(rows).toEqual([{ value: "2026-11-27T12:00:00.123Z", type: "text" }]);
    } finally {
      await database.exec("reset time zone");
    }
  });

  it("does not attempt one that would round, and leaves the column as it was", async () => {
    const { change, outcome, rows } = await converting(
      field("value", { kind: "number", integer: false, min: { value: 0 } }, { defaultValue: 1.5 }),
      field("value", { kind: "number", integer: true, min: { value: 1 } }, { defaultValue: 2 }),
      "2.5",
    );

    // Nothing about the column runs: its new rules and default are written
    // for a type it does not have yet.
    expect(liveSql(change).trim()).toBe("");
    expect(sqlOf(change)).toContain(
      "TODO(formation): orders.value changes type, from double precision to bigint",
    );
    expect(sqlOf(change)).toContain("a stored fraction would be rounded, not refused");
    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" drop constraint "orders_value_min";',
      'alter table "orders" alter column "value" drop default;',
      'alter table "orders" alter column "value" type bigint using ...;',
      'alter table "orders" alter column "value" set default 2;',
      'alter table "orders" add constraint "orders_value_min" check ("value" >= 1);',
    ]);
    expect(codesOf(change)).toEqual(["migration/not-attempted"]);
    expect(change?.diagnostics[0]?.message).toContain(
      "the change of orders.value from double precision to bigint",
    );
    expect(outcome).toBe("applied");
    expect(rows).toEqual([{ value: 2.5, type: "double precision" }]);
  });

  it("says, above the statement, what can happen to a stored value", () => {
    const noteFor = (from: FieldShape, to: FieldShape): string =>
      sqlOf(plan([[{ fields: [field("value", from)] }], [{ fields: [field("value", to)] }]])[1]);

    expect(noteFor(text, whole)).toContain(
      "-- Fails if a stored value does not read as a whole number.",
    );
    expect(noteFor(whole, small)).toContain(
      "-- Fails if a stored value does not fit in an integer.",
    );
    expect(noteFor(listOf(text), listOf(whole))).toContain(
      "-- Item by item. Fails if a stored value does not read as a whole number.",
    );
    // The one sentence the old planner wrote for every change of type.
    expect(noteFor(nested, text)).not.toContain("Fails if a stored value cannot be read as");
  });

  it("changes a key's type with the default that mints it", async () => {
    const product = (key: FieldShape): Version => ({
      name: "Product",
      fields: [field("id", key, { readOnly: true }), field("name", text)],
    });
    const { migrated, fresh } = await evolve([[product(uuid)], [product(text)]]);

    expect(migrated).toEqual(fresh);
  });
});

describe("a change of key", () => {
  const code = field("code", text);
  const counted: FieldShape = { kind: "number", integer: true, min: { value: 1 } };
  const short: FieldShape = { kind: "string", min: { value: 1 }, max: { value: 40 } };

  /** Every way a table's key column can be written, and the key on another column altogether. */
  const keys: readonly Readonly<{ label: string; version: Version }>[] = [
    { label: "an added uuid", version: { fields: [code] } },
    { label: "a minted uuid", version: { fields: [field("id", uuid, { readOnly: true }), code] } },
    { label: "a client's uuid", version: { fields: [field("id", uuid), code] } },
    { label: "minted text", version: { fields: [field("id", text, { readOnly: true }), code] } },
    { label: "a client's text", version: { fields: [field("id", short), code] } },
    {
      label: "a number the table counts",
      version: { fields: [field("id", whole, { readOnly: true }), code] },
    },
    { label: "a client's number", version: { fields: [field("id", counted), code] } },
    { label: "another column", version: { fields: [code], options: { key: "code" } } },
    {
      label: "another column, beside an optional id",
      version: { fields: [field("id", uuid, { optional: true }), code], options: { key: "code" } },
    },
    {
      label: "another column, beside a counted id",
      version: { fields: [field("id", counted), code], options: { key: "code" } },
    },
  ];

  it("writes no statement that cannot run, whichever key becomes whichever", async () => {
    const pairs = keys.flatMap((from, left) =>
      keys.flatMap((to, right) => {
        if (left === right) return [];

        const plural = `keyed_${left}_${right}`;
        const [create, change] = plan([
          [{ ...from.version, options: { ...from.version.options, plural } }],
          [{ ...to.version, options: { ...to.version.options, plural } }],
        ]);

        return [{ label: `${from.label} -> ${to.label}`, create: sqlOf(create), change }];
      }),
    );
    const database = new PGlite();

    try {
      await database.exec(pairs.map((pair) => pair.create).join("\n"));

      // Postgres will not drop `not null` from a primary key, nor change the
      // type or the default of a column the table numbers. A key change is
      // not attempted, so until it is done by hand the column is still both.
      const refused = await pairs.reduce<Promise<readonly string[]>>(async (previous, pair) => {
        const failures = await previous;
        const outcome = await database.exec(sqlOf(pair.change)).then(
          () => undefined,
          (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
        );

        return outcome === undefined ? failures : [...failures, `${pair.label}: ${outcome}`];
      }, Promise.resolve([]));

      expect(refused).toEqual([]);
      expect(pairs).toHaveLength(keys.length * (keys.length - 1));
    } finally {
      await database.close();
    }
  }, 120_000);

  it("leaves everything else about the column for after the key, in order", () => {
    // The key moves from a text id the server minted to another column, and
    // the id it leaves behind becomes an optional uuid: a type, a default and
    // `not null` to change on what is, until someone says otherwise, the key.
    const [, change] = plan([
      [{ fields: [field("id", text, { readOnly: true }), code] }],
      [{ fields: [field("id", uuid, { optional: true }), code], options: { key: "code" } }],
    ]);

    expect(liveSql(change).trim()).toBe("");
    expect(sqlOf(change)).toContain("TODO(formation): how orders.id is keyed or numbered changed.");
    expect(sqlOf(change)).toContain("The rest of what changed about orders.id waits for that");
    expect(recipeOf(change).split("\n")).toEqual([
      'alter table "orders" alter column "id" drop default;',
      'alter table "orders" alter column "id" type uuid using "id"::uuid;',
      'alter table "orders" alter column "id" drop not null;',
    ]);
    expect(codesOf(change)).toEqual(["migration/not-attempted", "migration/not-attempted"]);
  });
});

describe("one table held to another", () => {
  const uuid: FieldShape = { kind: "string", format: "uuid" };
  const customer: Version = { name: "Customer", fields: [field("name", text)] };
  const others = [referenceTarget(resourceOf(customer))];
  // An order, whose `customerId` is plain text of a kind, or points at a customer.
  const order = (references?: FieldNode["references"], extra: Extra = {}): Version => ({
    fields: [
      field("title", text),
      field("customerId", uuid, { ...extra, ...(references === undefined ? {} : { references }) }),
    ],
    options: { others },
  });
  const pointing = order({ resource: "Customer" });
  const A_CUSTOMER = "8d8f1b6e-0d4b-4c58-8d0a-3a1f2f6f8a11";
  const NOBODY = "00000000-0000-4000-8000-000000000000";
  const rows = (customerId: string): string =>
    `insert into "customers" ("id", "name") values ('${A_CUSTOMER}', 'Ada');
     insert into "orders" ("title", "customer_id") values ('Row', '${customerId}');`;

  it("is a foreign key and an index, added after every table is created", async () => {
    const [first] = plan([[pointing, customer]]);
    const { migrated, fresh } = await evolve([[customer, pointing]]);

    expect(migrated).toEqual(fresh);
    // Orders sort before customers, and its table is created before the
    // table it points at: the key is what waits, not the table.
    expect(
      liveSql(first)
        .split("\n")
        .filter((line) => /^(create|alter)/.test(line)),
    ).toEqual([
      'create table "customers" (',
      'create table "orders" (',
      'create index "orders_customer_id_idx" on "orders" ("customer_id");',
      'alter table "orders" add constraint "orders_customer_id_fkey" foreign key ("customer_id") references "customers" ("id") on delete restrict;',
    ]);
    expect(migrated.constraints).toContainEqual({
      on_table: "orders",
      conname: "orders_customer_id_fkey",
      definition: "FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE RESTRICT",
    });
  });

  it("is added to a table that has rows, where each points at a row that is there", async () => {
    const { migrated, fresh } = await evolve(
      [
        [customer, order()],
        [customer, pointing],
      ],
      [rows(A_CUSTOMER)],
    );

    expect(migrated).toEqual(fresh);
  });

  it("stops where a row points at nothing, and the file says how to find such rows", async () => {
    const planned = plan([
      [customer, order()],
      [customer, pointing],
    ]);

    expect(sqlOf(planned[1])).toContain(
      [
        "-- Stops where a row of orders holds, in customer_id, the key of no row of customers.",
        "-- Such a row is one the schema now says cannot be. To see them before this runs:",
        '--   select * from "orders" where "customer_id" is not null',
        '--     and "customer_id" not in (select "id" from "customers");',
        'alter table "orders" add constraint "orders_customer_id_fkey"',
      ].join("\n"),
    );
    await expect(
      evolve(
        [
          [customer, order()],
          [customer, pointing],
        ],
        [rows(NOBODY)],
      ),
    ).rejects.toThrow(/orders_customer_id_fkey/);
  });

  it("is dropped and added again when the field comes to point at another table", async () => {
    const agent: Version = { name: "Agent", fields: [field("name", text)] };
    const known = [...others, referenceTarget(resourceOf(agent))];
    const steps = [
      [agent, customer, { ...pointing, options: { others: known } }],
      [agent, customer, { ...order({ resource: "Agent" }), options: { others: known } }],
    ];
    const { migrated, fresh } = await evolve(steps);

    expect(migrated).toEqual(fresh);
    expect(
      liveSql(plan(steps)[1])
        .split("\n")
        .filter((line) => line.includes("fkey")),
    ).toEqual([
      'alter table "orders" drop constraint "orders_customer_id_fkey";',
      'alter table "orders" add constraint "orders_customer_id_fkey" foreign key ("customer_id") references "agents" ("id") on delete restrict;',
    ]);
  });

  it("goes, with its index, when the field stops pointing, and the column stays", async () => {
    const steps = [
      [customer, pointing],
      [customer, order()],
    ];
    const { migrated, fresh } = await evolve(steps, [rows(A_CUSTOMER)]);

    expect(migrated).toEqual(fresh);
    expect(liveSql(plan(steps)[1]).trim().split("\n")).toEqual([
      'alter table "orders" drop constraint "orders_customer_id_fkey";',
      "",
      'drop index "orders_customer_id_idx";',
    ]);
  });

  // A field that points, under a new name. The recipe renamed the column
  // and left the key and the index it had, which stay on a renamed column
  // under their old names: the end of the file then added the new column's
  // beside them, and the column was held twice, once by a key no later
  // migration knew to drop.
  it("is let go of by the recipe for a rename, so the column is held once, under its new name", async () => {
    const renamed: Version = {
      fields: [
        field("title", text),
        field("accountId", uuid, { references: { resource: "Customer" } }),
      ],
      options: { others },
    };
    const [create, change] = plan([
      [customer, pointing],
      [customer, renamed],
    ]);
    const recipe = sqlOf(change)
      .split("\n")
      .filter((line) => line.startsWith("--   alter table ") || line.startsWith("--   drop index "))
      .map((line) => line.slice("--   ".length));

    expect(recipe).toEqual([
      'alter table "orders" rename column "customer_id" to "account_id";',
      'alter table "orders" drop constraint "orders_customer_id_fkey";',
      'drop index "orders_customer_id_idx";',
    ]);
    expect(sqlOf(change)).toContain(
      [
        "-- A key to another table and its index are named after the column as well. They are",
        "-- dropped, and the end of this file makes the new column's under its name.",
      ].join("\n"),
    );

    // The file as its author leaves it: the recipe in place of the add and
    // the drop, and everything else as written.
    const rest = liveSql(change)
      .split("\n")
      .filter((line) => !line.includes(" add column ") && !line.includes(" drop column "));
    const migrated = new PGlite();
    const fresh = new PGlite();

    try {
      await migrated.exec(sqlOf(create));
      await migrated.exec(rows(A_CUSTOMER));
      await migrated.exec([...recipe, ...rest].join("\n"));
      await fresh.exec(emitTable(resourceOf(customer)).content);
      await fresh.exec(emitTable(resourceOf(renamed)).content);

      expect(await catalogOf(migrated)).toEqual(await catalogOf(fresh));
      expect((await migrated.query(`select "account_id" from "orders"`)).rows).toEqual([
        { account_id: A_CUSTOMER },
      ]);
    } finally {
      await migrated.close();
      await fresh.close();
    }
  });

  it("says nothing of keys in the recipe for a column that had none", () => {
    const [, change] = plan([
      [v1],
      [
        {
          fields: v1.fields.map((entry) =>
            entry.path[0] === "notes" ? field("remarks", text, { optional: true }) : entry,
          ),
        },
      ],
    ]);

    expect(sqlOf(change)).toContain('rename column "notes" to "remarks"');
    expect(sqlOf(change)).not.toContain("A key to another table");
  });

  it("goes with its column, before the table it pointed at is dropped", async () => {
    const steps = [[customer, pointing], [{ fields: [field("title", text)] }]];
    const { migrated, fresh } = await evolve(steps, [rows(A_CUSTOMER)]);

    expect(migrated).toEqual(fresh);
    expect(
      liveSql(plan(steps)[1])
        .split("\n")
        .filter((line) => line !== ""),
    ).toEqual(['alter table "orders" drop column "customer_id";', 'drop table "customers";']);
  });

  it("holds two tables that point at each other, and one that points at itself", async () => {
    const employee = (fields: readonly FieldNode[]): Version => ({ name: "Employee", fields });
    const team = (fields: readonly FieldNode[]): Version => ({ name: "Team", fields });
    const known = [
      referenceTarget(resourceOf(employee([field("name", text)]))),
      referenceTarget(resourceOf(team([field("name", text)]))),
    ];
    const versions: readonly Version[] = [
      {
        ...employee([
          field("name", text),
          field("teamId", uuid, { references: { resource: "Team" } }),
          field("managerId", uuid, { nullable: true, references: { resource: "Employee" } }),
        ]),
        options: { others: known },
      },
      {
        ...team([
          field("name", text),
          field("leadId", uuid, { nullable: true, references: { resource: "Employee" } }),
        ]),
        options: { others: known },
      },
    ];
    const database = new PGlite();

    try {
      await database.exec(sqlOf(plan([versions])[0]));

      expect((await catalogOf(database)).constraints).toEqual(
        expect.arrayContaining([
          {
            on_table: "employees",
            conname: "employees_manager_id_fkey",
            definition: "FOREIGN KEY (manager_id) REFERENCES employees(id) ON DELETE RESTRICT",
          },
          {
            on_table: "employees",
            conname: "employees_team_id_fkey",
            definition: "FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE RESTRICT",
          },
          {
            on_table: "teams",
            conname: "teams_lead_id_fkey",
            definition: "FOREIGN KEY (lead_id) REFERENCES employees(id) ON DELETE RESTRICT",
          },
        ]),
      );
    } finally {
      await database.close();
    }
  });

  describe("when tables that are held to each other go in one migration", () => {
    const named = (name: string, fields: readonly FieldNode[]): Version => ({ name, fields });
    // Each pair is two tables whose names sort both ways about, since the
    // tables of a file are dropped in the order of their names: `customers`
    // before the `orders` that point at it was a file Postgres stopped at
    // (`cannot drop table customers because other objects depend on it`).
    const pairs: readonly Readonly<{ label: string; pointed: string; pointer: string }>[] = [
      { label: "the one pointed at first by name", pointed: "Customer", pointer: "Order" },
      { label: "the one that points first by name", pointed: "Zone", pointer: "Order" },
    ];

    it.each(pairs)(
      "drops both where one points at the other, $label",
      async ({ pointed, pointer }) => {
        const target = named(pointed, [field("name", text)]);
        const versions: readonly Version[] = [
          target,
          {
            ...named(pointer, [
              field("title", text),
              field("heldBy", uuid, { references: { resource: pointed } }),
            ]),
            options: { others: [referenceTarget(resourceOf(target))] },
          },
        ];
        const { migrated, fresh } = await evolve([versions, []]);

        expect(migrated).toEqual(fresh);
        expect(migrated.columns).toEqual([]);
      },
    );

    it("drops both where each points at the other, and one that points at itself", async () => {
      const employee = (fields: readonly FieldNode[]): Version => named("Employee", fields);
      const team = (fields: readonly FieldNode[]): Version => named("Team", fields);
      const known = [
        referenceTarget(resourceOf(employee([field("name", text)]))),
        referenceTarget(resourceOf(team([field("name", text)]))),
      ];
      const versions: readonly Version[] = [
        {
          ...employee([
            field("name", text),
            field("teamId", uuid, { nullable: true, references: { resource: "Team" } }),
            field("managerId", uuid, { nullable: true, references: { resource: "Employee" } }),
          ]),
          options: { others: known },
        },
        {
          ...team([
            field("name", text),
            field("leadId", uuid, { nullable: true, references: { resource: "Employee" } }),
          ]),
          options: { others: known },
        },
      ];
      const steps = [versions, []];
      const { migrated, fresh } = await evolve(steps);

      expect(migrated).toEqual(fresh);
      expect(migrated.columns).toEqual([]);
      // What holds one of them to the other is let go of before either goes.
      // What holds a table to itself goes with the table, and is not named.
      expect(
        liveSql(plan(steps)[1])
          .split("\n")
          .filter((line) => line !== ""),
      ).toEqual([
        'alter table "employees" drop constraint "employees_team_id_fkey";',
        'alter table "teams" drop constraint "teams_lead_id_fkey";',
        'drop table "employees";',
        'drop table "teams";',
      ]);
    });

    it("lets go of nothing for a table that goes while the one it points at stays", () => {
      expect(
        liveSql(plan([[customer, pointing], [customer]])[1])
          .split("\n")
          .filter((line) => line !== ""),
      ).toEqual(['drop table "orders";']);
    });
  });

  describe("when a key changes type, and what points at it with it", () => {
    // A customer whose key is the client's, as text and then as a uuid, and
    // an order that points at it and so holds a key of the same type.
    const keyed = (shape: FieldShape): readonly Version[] => {
      const target: Version = {
        name: "Customer",
        fields: [field("id", shape), field("name", text)],
      };

      return [
        target,
        {
          fields: [
            field("title", text),
            field("customerId", shape, { references: { resource: "Customer" } }),
            field("previousId", uuid, { nullable: true, references: { resource: "Order" } }),
          ],
          options: { others: [referenceTarget(resourceOf(target))] },
        },
      ];
    };
    const steps = [keyed(text), keyed(uuid)];

    it("lets go of the key between them first, changes both columns, and holds them again", async () => {
      // With the foreign key in place Postgres changes neither column: `foreign
      // key constraint "orders_customer_id_fkey" cannot be implemented`.
      const { migrated, fresh } = await evolve(steps, [rows(A_CUSTOMER)]);

      expect(migrated).toEqual(fresh);
      expect(
        liveSql(plan(steps)[1])
          .split("\n")
          .filter((line) => line !== ""),
      ).toEqual([
        'alter table "orders" drop constraint "orders_customer_id_fkey";',
        'alter table "customers" alter column "id" type uuid using "id"::uuid;',
        'alter table "orders" alter column "customer_id" type uuid using "customer_id"::uuid;',
        'alter table "orders" add constraint "orders_customer_id_fkey" foreign key ("customer_id") references "customers" ("id") on delete restrict;',
      ]);
      // A key the schema still has is dropped, so the file says why, and where
      // it comes back says what stops it.
      expect(sqlOf(plan(steps)[1])).toContain(
        [
          "-- Added again at the end of this file. orders.customer_id or customers.id changes type,",
          "-- and Postgres changes the type of neither while this key is between them.",
          'alter table "orders" drop constraint "orders_customer_id_fkey";',
        ].join("\n"),
      );
      expect(sqlOf(plan(steps)[1])).toContain(
        [
          "-- The key that was dropped at the top of this file, now that the columns it is between",
          "-- have changed type. Fails while orders.customer_id and customers.id are not of one type:",
          "-- where the change of either is a TODO above, make that change before this runs.",
          'alter table "orders" add constraint "orders_customer_id_fkey"',
        ].join("\n"),
      );
    });

    it("does the same for a table whose key a field of its own points at", async () => {
      const person = (shape: FieldShape): readonly Version[] => [
        {
          name: "Person",
          fields: [
            field("id", shape),
            field("parentId", shape, { nullable: true, references: { resource: "Person" } }),
          ],
          options: { plural: "people" },
        },
      ];
      const { migrated, fresh } = await evolve(
        [person(text), person(uuid)],
        [
          `insert into "people" ("id") values ('${A_CUSTOMER}');
           insert into "people" ("id", "parent_id") values ('${NOBODY}', '${A_CUSTOMER}');`,
        ],
      );

      expect(migrated).toEqual(fresh);
    });

    // The field that points is dropped in the file that changes the key. Its
    // foreign key was left to the drop of its column, which comes after the
    // change of type: Postgres stopped at `alter column "id" type uuid`, on a
    // table with no rows as much as any.
    it("lets go first of a key whose own column is dropped in the same file", async () => {
      const without = keyed(uuid).map((version) => ({
        ...version,
        fields: version.fields.filter((entry) => entry.path[0] !== "customerId"),
      }));
      const steps = [keyed(text), without];
      const { migrated, fresh } = await evolve(steps, [rows(A_CUSTOMER)]);

      expect(migrated).toEqual(fresh);
      expect(
        liveSql(plan(steps)[1])
          .split("\n")
          .filter((line) => line !== ""),
      ).toEqual([
        'alter table "orders" drop constraint "orders_customer_id_fkey";',
        'alter table "customers" alter column "id" type uuid using "id"::uuid;',
        'alter table "orders" drop column "customer_id";',
      ]);
      expect(sqlOf(plan(steps)[1])).toContain(
        [
          "-- orders.customer_id is dropped below. Its key goes first: customers.id changes type before",
          "-- that, and Postgres does not change it while this key points at it.",
          'alter table "orders" drop constraint "orders_customer_id_fkey";',
        ].join("\n"),
      );
    });

    it("does the same for a table that drops the field of its own that pointed at its key", async () => {
      const person = (shape: FieldShape, pointing: boolean): readonly Version[] => [
        {
          name: "Person",
          fields: [
            field("id", shape),
            ...(pointing
              ? [field("parentId", shape, { nullable: true, references: { resource: "Person" } })]
              : []),
          ],
          options: { plural: "people" },
        },
      ];
      const { migrated, fresh } = await evolve(
        [person(text, true), person(uuid, false)],
        [`insert into "people" ("id") values ('${A_CUSTOMER}');`],
      );

      expect(migrated).toEqual(fresh);
    });

    // And the whole table that points is dropped in it: tables go last.
    it("lets go first of a key whose table is dropped in the same file", async () => {
      const [customers] = keyed(uuid);
      const steps = [keyed(text), customers === undefined ? [] : [customers]];
      const { migrated, fresh } = await evolve(steps, [rows(A_CUSTOMER)]);

      expect(migrated).toEqual(fresh);
      expect(
        liveSql(plan(steps)[1])
          .split("\n")
          .filter((line) => line !== ""),
      ).toEqual([
        'alter table "orders" drop constraint "orders_customer_id_fkey";',
        'alter table "customers" alter column "id" type uuid using "id"::uuid;',
        'drop table "orders";',
      ]);
    });

    it("leaves a key alone where neither column it is between changes type", () => {
      const renamed = keyed(text).map((version) => ({
        ...version,
        fields: [...version.fields, field("note", text, { optional: true })],
      }));

      expect(liveSql(plan([keyed(text), renamed])[1])).not.toContain("fkey");
    });
  });

  it("writes a table that points at nothing into the snapshot as it always was", () => {
    const [first] = plan([[customer, pointing]]);
    const tables = (
      JSON.parse(first?.snapshot?.content ?? "{}") as Readonly<{
        tables: readonly Readonly<Record<string, unknown>>[];
      }>
    ).tables;

    expect(tables.map((table) => [table["name"], Object.keys(table)])).toEqual([
      ["customers", ["name", "columns"]],
      ["orders", ["name", "columns", "foreignKeys", "indexes"]],
    ]);
  });

  it("refuses a snapshot whose foreign keys are not foreign keys", () => {
    const [first] = plan([[customer, pointing]]);
    const spoiled = (first?.snapshot?.content ?? "").replace('"table": "customers"', '"table": 3');

    expect(
      planMigration({ previous: spoiled, existing: ["0001_create_tables.sql"], tables: [] })
        .diagnostics[0]?.code,
    ).toBe("migration/snapshot-invalid");
  });
});

describe("a unique constraint", () => {
  const short: FieldShape = { kind: "string", max: { value: 80 } };
  const order = (unique?: FieldNode["unique"], extra: readonly FieldNode[] = []): Version => ({
    fields: [
      field("team", short, { optional: true }),
      field("name", short, unique === undefined ? {} : { unique }),
      ...extra,
    ],
  });
  const alone = { within: [] };
  const row = (name: string, team = "null"): string =>
    `insert into "orders" ("name", "team") values ('${name}', ${team});`;
  const lines = (output: MigrationOutput | undefined): readonly string[] =>
    liveSql(output)
      .split("\n")
      .filter((line) => line !== "");

  it("is added after the table is created, named after its columns, and is in the snapshot", async () => {
    const both = order(alone, [field("seat", whole, { unique: { within: ["team", "name"] } })]);
    const [first] = plan([[both]]);
    const { migrated, fresh } = await evolve([[both]]);

    expect(migrated).toEqual(fresh);
    expect(lines(first).filter((line) => line.startsWith("alter"))).toEqual([
      'alter table "orders" add constraint "orders_name_key" unique ("name");',
      'alter table "orders" add constraint "orders_team__name__seat_key" unique ("team", "name", "seat");',
    ]);
    // A table just made has no rows to stop it.
    expect(sqlOf(first)).not.toContain("Stops where");
    expect(migrated.constraints).toContainEqual({
      on_table: "orders",
      conname: "orders_name_key",
      definition: "UNIQUE (name)",
    });
    expect(
      (
        JSON.parse(first?.snapshot?.content ?? "{}") as Readonly<{
          tables: readonly Readonly<{ uniques?: unknown }>[];
        }>
      ).tables.map((table) => table.uniques),
    ).toEqual([
      [
        { name: "orders_name_key", columns: ["name"] },
        { name: "orders_team__name__seat_key", columns: ["team", "name", "seat"] },
      ],
    ]);
  });

  it("is cut to the sixty-three bytes of a name, and stays apart from another cut there", () => {
    const long = "a_field_with_a_name_as_long_as_a_name_in_postgres_may_be_";
    const names = tableOf({
      fields: [
        field(`${long}one`, short, { unique: alone }),
        field(`${long}two`, short, { unique: alone }),
      ],
    }).uniques?.map(({ name }) => name);

    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names?.every((name) => Buffer.byteLength(name) <= 63)).toBe(true);
  });

  it("is not in the snapshot of a table without one, and a snapshot from before is read", () => {
    const [first] = plan([[order()]]);
    const second = planMigration({
      previous: first?.snapshot?.content,
      existing: directoryAfter(first === undefined ? [] : [first]),
      tables: [tableOf(order(alone))],
    });

    expect(first?.snapshot?.content).not.toContain("uniques");
    expect(second.diagnostics).toEqual([]);
    expect(lines(second)).toEqual([
      'alter table "orders" add constraint "orders_name_key" unique ("name");',
    ]);
  });

  it("refuses a snapshot whose unique constraints are not unique constraints", () => {
    const [first] = plan([[order(alone)]]);
    const spoiled = (first?.snapshot?.content ?? "").replace(
      /"columns": \[\s*"name"\s*\]/,
      '"columns": "name"',
    );

    expect(spoiled).not.toBe(first?.snapshot?.content);
    expect(
      planMigration({
        previous: spoiled,
        existing: ["0001_create_orders.sql", "snapshot.json"],
        tables: [tableOf(order(alone))],
      }).diagnostics[0]?.code,
    ).toBe("migration/snapshot-invalid");
  });

  it("is added to a table with rows, last, where no two have one value", async () => {
    const steps = [
      [order()],
      [order({ within: ["team"] }, [field("note", text, { optional: true })])],
    ];
    const { migrated, fresh } = await evolve(steps, [
      [row("Ada", "'x'"), row("ada", "'x'"), row("Ada", "'y'"), row("Ada"), row("Ada")].join("\n"),
    ]);

    expect(migrated).toEqual(fresh);
    expect(lines(plan(steps)[1])).toEqual([
      'alter table "orders" add column "note" text;',
      'alter table "orders" add constraint "orders_team__name_key" unique ("team", "name");',
    ]);
  });

  it("stops where two rows have one value, and the query in the file finds them and no others", async () => {
    const steps = [[order()], [order({ within: ["team"] })]];
    const rows = [
      row("Ada", "'x'"),
      row("Ada", "'x'"),
      row("Bo", "'x'"),
      row("Bo"),
      row("Bo"),
    ].join("\n");
    const change = sqlOf(plan(steps)[1]);

    expect(change).toContain(
      [
        "-- Stops where two rows of orders have the same team and name.",
        "-- Such rows are ones the schema now says cannot be. To see them before this runs:",
        '--   select "team", "name", count(*) from "orders"',
        '--     where "team" is not null',
        '--     group by "team", "name" having count(*) > 1;',
      ].join("\n"),
    );
    await expect(evolve(steps, [rows])).rejects.toThrow(/orders_team__name_key/);

    const query = change
      .split("\n")
      .filter((line) => line.startsWith("--   "))
      .map((line) => line.slice("--   ".length))
      .join("\n");
    const database = new PGlite();

    try {
      await database.exec(sqlOf(plan(steps)[0]));
      await database.exec(rows);
      expect((await database.query(query)).rows).toEqual([{ team: "x", name: "Ada", count: 2 }]);
    } finally {
      await database.close();
    }
  });

  describe("on a moment", () => {
    const held = (unique?: FieldNode["unique"]): Version => ({
      fields: [
        field("room", short, { optional: true }),
        field("at", instant, {
          optional: true,
          ...(unique === undefined ? {} : { unique }),
        }),
      ],
    });
    const at = (room: string, moment: string): string =>
      `insert into "orders" ("room", "at") values ('${room}', '${moment}');`;
    const steps = [[held()], [held({ within: ["room"] })]];

    it("has the moments of a table with rows cut to the millisecond first, as every write cuts them", async () => {
      const change = plan(steps)[1];

      expect(lines(change)).toEqual([
        `update "orders" set "at" = date_trunc('milliseconds', "at") where "at" <> date_trunc('milliseconds', "at");`,
        'alter table "orders" add constraint "orders_room__at_key" unique ("room", "at");',
      ]);
      expect(sqlOf(change)).toContain(
        [
          "-- A record shows orders.at to the millisecond, and two are compared as they are",
          "-- shown. A moment stored with more is cut to it here, as every write cuts it from now on,",
          "-- or it would be held apart from one that reads the same.",
        ].join("\n"),
      );

      const database = new PGlite();

      try {
        await database.exec(sqlOf(plan(steps)[0]));
        await database.exec(
          [
            at("R1", "2030-01-01T09:00:00.000400Z"),
            at("R1", "2030-01-01T09:00:01Z"),
            'insert into "orders" ("room") values (null);',
          ].join("\n"),
        );
        await database.exec(sqlOf(change));

        // What a write of the same moment sends is now the same value.
        await expect(database.exec(at("R1", "2030-01-01T09:00:00Z"))).rejects.toThrow(
          /orders_room__at_key/,
        );
        expect(
          (
            await database.query(
              `select extract(microseconds from "at")::int as "us" from "orders" order by "at"`,
            )
          ).rows,
        ).toEqual([{ us: 0 }, { us: 1_000_000 }, { us: null }]);
      } finally {
        await database.close();
      }
    });

    it("stops where two are one once cut, and the query in the file finds them", async () => {
      const rows = [
        at("R1", "2030-01-01T09:00:00.000400Z"),
        at("R1", "2030-01-01T09:00:00Z"),
        at("R2", "2030-01-01T09:00:00Z"),
      ].join("\n");
      const query = sqlOf(plan(steps)[1])
        .split("\n")
        .filter((line) => line.startsWith("--   "))
        .map((line) => line.slice("--   ".length))
        .join("\n");

      await expect(evolve(steps, [rows])).rejects.toThrow(/orders_room__at_key/);

      const database = new PGlite();

      try {
        await database.exec(sqlOf(plan(steps)[0]));
        await database.exec(rows);
        expect((await database.query(query)).rows).toEqual([
          expect.objectContaining({ room: "R1", count: 2 }),
        ]);
      } finally {
        await database.close();
      }
    });

    it("cuts nothing in a table that is new, or for a constraint it already has", () => {
      const again = [
        [held({ within: ["room"] })],
        [
          {
            fields: [...held({ within: ["room"] }).fields, field("note", text, { optional: true })],
          },
        ],
      ];

      expect(plan(again).map(liveSql).join("\n")).not.toContain("date_trunc");
    });
  });

  it("is dropped first where the schema no longer says it, and changed by being dropped and added", async () => {
    const gone = [[order(alone)], [order()]];
    const widened = [[order(alone)], [order({ within: ["team"] })]];

    expect(lines(plan(gone)[1])).toEqual([
      'alter table "orders" drop constraint "orders_name_key";',
    ]);
    expect(lines(plan(widened)[1])).toEqual([
      'alter table "orders" drop constraint "orders_name_key";',
      'alter table "orders" add constraint "orders_team__name_key" unique ("team", "name");',
    ]);
    await Promise.all(
      [gone, widened].map(async (steps) => {
        const { migrated, fresh } = await evolve(steps, [row("Ada")]);

        expect(migrated).toEqual(fresh);
      }),
    );
  });

  it("goes with a column it is on, and is not dropped a second time", async () => {
    const steps = [[order({ within: ["team"] })], [{ fields: [field("name", short)] }]];
    const { migrated, fresh } = await evolve(steps, [row("Ada", "'x'")]);

    expect(migrated).toEqual(fresh);
    expect(liveSql(plan(steps)[1])).not.toContain("drop constraint");
  });

  it("is let go of by the recipe for a rename, and added under the column's new name", async () => {
    const renamed: Version = {
      fields: [field("team", short, { optional: true }), field("title", short, { unique: alone })],
    };
    const [create, change] = plan([[order(alone)], [renamed]]);
    const recipe = sqlOf(change)
      .split("\n")
      .filter((line) => line.startsWith("--   alter table "))
      .map((line) => line.slice("--   ".length));

    expect(recipe).toEqual([
      'alter table "orders" rename column "name" to "title";',
      'alter table "orders" drop constraint if exists "orders_name_key";',
      'alter table "orders" rename constraint "orders_name_max_length" to "orders_title_max_length";',
    ]);
    expect(sqlOf(change)).toContain("-- A unique constraint is named after its columns too.");

    const rest = liveSql(change)
      .split("\n")
      .filter((line) => !line.includes(" add column ") && !line.includes(" drop column "));
    const migrated = new PGlite();
    const fresh = new PGlite();

    try {
      await migrated.exec(sqlOf(create));
      await migrated.exec(row("Ada"));
      await migrated.exec([...recipe, ...rest].join("\n"));
      await fresh.exec(emitTable(resourceOf(renamed)).content);

      expect((await catalogOf(migrated)).constraints).toEqual((await catalogOf(fresh)).constraints);
      expect((await migrated.query('select "title" from "orders"')).rows).toEqual([
        { title: "Ada" },
      ]);
    } finally {
      await migrated.close();
      await fresh.close();
    }
  });
});
