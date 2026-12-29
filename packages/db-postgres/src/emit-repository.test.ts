import { PGlite } from "@electric-sql/pglite";
import type { FieldNode, FieldShape } from "@formationjs/core";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { referenceTarget, resourceFromForm } from "@formationjs/resource";
import { emitServerKit } from "@formationjs/server-kit";
import { afterAll, describe, expect, it } from "vitest";

import { hiddenWithin } from "../../framework-react/src/said-twice.test-kit.js";
import { createAllSql, emitTable, postgresAdapter } from "./index.js";

// The statements and conversions the golden project's resources do not
// reach. That the statements *run*, and that the routes cannot tell this
// repository from the in-memory one, is asserted there (examples/golden-api
// runs one route spec against both).

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<
      FieldNode,
      "optional" | "nullable" | "readOnly" | "defaultValue" | "requiredInOutput" | "references"
    >
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
// A Zod `z.date()` or `z.coerce.date()`, exactly as its ingest writes it: a
// `Date`, with `time` false because that flag picks the form control.
const heldAsDate: FieldShape = { kind: "date", time: false, encoding: "date-object" };
// What that ingest writes for a field the validator fills in (`.default()`):
// optional to send, and in every value the validator returns.
const filled = { optional: true, requiredInOutput: true } as const;

const repository = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  name = "Order",
): string => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  const kit = emitServerKit({
    resource: outcome.value,
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
  });
  const output = postgresAdapter({ resource: outcome.value, server: kit.binding });

  return output.files.find((file) => file.path === "repository.postgres.ts")?.content ?? "";
};

describe("when the repository is written at all", () => {
  it("is not, without an API to give it a model to be written in terms of", () => {
    const outcome = resourceFromForm({
      name: "Order",
      fields: [field("total", whole)],
      diagnostics: [],
    });
    const output = outcome.kind === "ok" ? postgresAdapter({ resource: outcome.value }) : undefined;

    expect(output?.files.map((file) => file.path)).toEqual(["table.sql"]);
    expect(output?.exports).toBeUndefined();
  });

  it("is, beside the table, when there is one, and says what the index re-exports", () => {
    const outcome = resourceFromForm({
      name: "Order",
      fields: [field("total", whole)],
      diagnostics: [],
    });

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const kit = emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
    });
    const output = postgresAdapter({ resource: outcome.value, server: kit.binding });

    expect(output.files.map((file) => file.path)).toEqual(["table.sql", "repository.postgres.ts"]);
    expect(output.exports).toEqual({
      module: "repository.postgres",
      values: ["createPostgresOrderRepository"],
      types: ["SqlClient"],
    });
  });
});

/** One `.contains` as the `where` writes it: the column's text and the asked text, A to Z folded. */
const containing = (column: string, at: number): string =>
  `($${at}::text is null or strpos(translate(${column}, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), translate($${at}::text, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')) > 0)`;

/** What a place holds in a field, as a statement reads it out of the one parameter a place is. */
const placed = (at: number, field: string, cast: string): string =>
  `($${at}::jsonb->>'${field}')::${cast}`;

/**
 * The rows after a place, as the `where` writes it for a uuid key called
 * `id`: every row where no place was given, and otherwise the rows past it in
 * the column, or level with it there and past it by key. `column` and `held`
 * are the two sides as the `order by` spells the column, and left out the
 * order is the key's alone.
 */
const following = (at: number, sign: ">" | "<" = ">", column?: string, held?: string): string => {
  const key = `"id" ${column === undefined ? sign : ">"} ${placed(at, "id", "uuid")}`;

  return column === undefined || held === undefined
    ? `($${at}::jsonb is null or ${key})`
    : `($${at}::jsonb is null or (${column} ${sign} ${held} or (${column} = ${held} and ${key})))`;
};

/** The same where a row may hold nothing in the column: such rows come last, both ways. */
const followingBlanks = (at: number, sign: ">" | "<", column: string, held: string): string =>
  `($${at}::jsonb is null or (${column} ${sign} ${held} or (${column} is null and ${held} is not null) or (${column} is not distinct from ${held} and "id" > ${placed(at, "id", "uuid")})))`;

describe("statements", () => {
  it("lets the table mint the key: an insert names only what a client sent", () => {
    const source = repository([field("total", whole), field("note", text, { optional: true })]);

    expect(source).toContain('insert into "orders" ("total", "note")\nvalues ($1, $2)');
    expect(source).not.toContain("on conflict");
    expect(source).toContain("rows(CREATE, [input.total, plain(input.note)])");
  });

  it("turns a taken client-minted key into a result rather than an error", () => {
    const source = repository([field("sku", text), field("name", text)], { key: "sku" });

    expect(source).toContain('on conflict ("sku") do nothing');
    // A replace never rewrites the key, even though the input carries it.
    expect(source).toContain('update "orders"\nset "name" = $2\nwhere "sku" = $1');
    expect(source).toContain("rows(UPDATE, [id, input.name])");
  });

  it("inserts defaults alone when a client has nothing to send", () => {
    const source = repository([field("createdAt", instant, { readOnly: true })]);

    expect(source).toContain('insert into "orders" default values');
    expect(source).toContain("rows(CREATE, [])");
  });

  it("reads instead of updating when a replace has nothing to set", () => {
    const source = repository([field("createdAt", instant, { readOnly: true })]);

    expect(source).not.toContain("const UPDATE");
    expect(source).toContain("update: async (id) => {");
    expect(source).toContain("const READ = ");
  });

  it("does not name an input it has no value to take from", () => {
    // Every field is the server's: the insert is `default values`, and the
    // update sets a stamp and nothing a client sent. Each still declared
    // `input`, which a project compiled with noUnusedParameters refuses.
    const source = repository([
      field("createdAt", instant, { readOnly: true }),
      field("updatedAt", instant, { readOnly: true }),
    ]);

    expect(source).toContain("create: async () => {");
    expect(source).toContain("rows(CREATE, [])");
    expect(source).toContain('set "updated_at" = now()');
    expect(source).toContain("update: async (id) => {");
    expect(source).toContain("rows(UPDATE, [id])");
    expect(source).not.toMatch(/\binput\b/);
  });

  it("still names the input the app's own function is handed, with nothing else to write", () => {
    // A required field only the app can fill: nothing of the client's is
    // written, but `managed(input)` reads the parameter.
    const source = repository([field("status", text, { readOnly: true })]);

    expect(source).toContain("create: async (input) => {");
    expect(source).toContain("const supplied = options.managed(input);");
  });

  it("stamps an updated-at column in the statement, in the column's own precision", () => {
    const source = repository([
      field("total", whole),
      field("updatedAt", instant, { readOnly: true }),
      field(
        "modifiedOn",
        { kind: "date", time: false, encoding: "iso-string" },
        { readOnly: true },
      ),
    ]);

    // Today in UTC, as the repositories that keep records in memory stamp
    // it: `current_date` is the day in the session's own time zone.
    expect(source).toContain(
      `set "total" = $2, "updated_at" = now(), "modified_on" = (now() at time zone 'UTC')::date`,
    );
    expect(source).not.toContain("current_date");
  });

  it("stamps a Date with the instant on update too, as its column and its default are", () => {
    // The column is timestamptz and defaults to now(). Stamped with a day
    // here, a replace would have reset its time to midnight.
    const source = repository([
      field("total", whole),
      field("updatedAt", heldAsDate, { readOnly: true }),
    ]);

    expect(source).toContain('set "total" = $2, "updated_at" = now()');
    expect(source).not.toContain("::date");
  });

  it("leaves a server-owned field with a default to the column that states it", () => {
    const source = repository([
      field("total", whole),
      field("state", text, { optional: true, readOnly: true, defaultValue: "open" }),
      field("status", text, { ...filled, readOnly: true, defaultValue: "open" }),
    ]);

    expect(source).toContain('insert into "orders" ("total")\nvalues ($1)');
    expect(source).not.toContain("options.managed");
    expect(source).not.toContain("supplied");
  });

  it("leaves one whose default is null to the column too, which is null until written", () => {
    const source = repository([
      field("total", whole),
      field("closedBy", text, { ...filled, readOnly: true, nullable: true, defaultValue: null }),
    ]);

    expect(source).toContain('insert into "orders" ("total")\nvalues ($1)');
    expect(source).not.toContain("options.managed");
    // Read back as the null the in-memory repository writes for it.
    expect(source).toContain(
      'closedBy: typed<Order["closedBy"]>(row["closed_by"] === null ? null : row["closed_by"]),',
    );
  });

  it("writes what only the app can give, a field no stated default fills included", () => {
    const source = repository([
      field("total", whole),
      field("owner", text, { readOnly: true }),
      field("tags", { kind: "array", of: text }, { ...filled, readOnly: true, defaultValue: [] }),
    ]);

    expect(source).toContain(
      'insert into "orders" ("total", "owner", "tags")\nvalues ($1, $2, $3)',
    );
    expect(source).toContain("rows(CREATE, [input.total, supplied.owner, supplied.tags])");
  });

  it("orders a list by creation where the table records it, and always by key", () => {
    // After the two ends of the stamp's own range, which come first.
    expect(repository([field("createdAt", instant, { readOnly: true })])).toContain(
      `order by date_trunc('milliseconds', "created_at"), "id" limit $3 offset $4`,
    );
    // The page's two parameters, and the place the list is read on from after them.
    expect(repository([field("lines", { kind: "array", of: text })])).toContain(
      `from "orders" where ${following(3)} order by "id" limit $1 offset $2`,
    );
  });

  it("reads a list on from a place by the expressions its order is built from", () => {
    const stamped = repository([field("createdAt", instant, { readOnly: true })]);
    const moment = `date_trunc('milliseconds', "created_at")`;
    const held = `date_trunc('milliseconds', ${placed(5, "createdAt", "timestamptz")})`;

    // The list's own order is by the stamp and then by key, and so is what
    // follows a place: past it by the stamp, or level and past it by key. The
    // stamp is cut to the millisecond on both sides, as the order cuts it, so
    // a row is never both after a place and before it in the list.
    expect(stamped).toContain(
      `and ${following(5, ">", moment, held)} order by ${moment}, "id" limit $3 offset $4`,
    );
    // One parameter, whatever the order: the place as JSON, and null from the start.
    expect(stamped).toContain("const from = after === undefined ? null : JSON.stringify(after);");
    expect(stamped).toContain("[...narrowed, limit, offset, from]");
    // The total is of the whole list, wherever the page starts.
    expect(stamped).toContain("rows(COUNT, narrowed),");
    expect(stamped.match(/const COUNT = .*/)?.[0]).not.toContain("jsonb");
  });

  it("orders by the stored stamp to the millisecond, however the statement selects it", () => {
    // A bare `order by "created_at"` means the column a statement selects
    // under that name where there is one. A stamp held as ISO text is selected
    // as that text, and one held as a Date as it is stored: the same clause
    // was the text to the millisecond for the first and the column to the
    // microsecond for the second, and for a repository in Rust, which selects
    // one document. Two records made within a millisecond then listed by key
    // in one service and by which came first in another, of one schema.
    const asText = repository([
      field("createdAt", { ...instant, encoding: "iso-string" }, { readOnly: true }),
    ]);
    const asDate = repository([
      field("createdAt", { ...instant, encoding: "date-object" }, { readOnly: true }),
    ]);
    const order = `order by date_trunc('milliseconds', "created_at"), "id" limit $3 offset $4`;

    expect(asText).toContain(' as "created_at"');
    expect(asText).toContain(order);
    expect(asDate).not.toContain(' as "created_at"');
    expect(asDate).toContain(order);
    expect(`${asText}${asDate}`).not.toMatch(/order by "created_at"/);

    // A `z.date()` stamp says no time, because that is what picks a date
    // picker, and is a point in time all the same. A stamp of the day is a day.
    expect(
      repository([
        field(
          "createdAt",
          { kind: "date", time: false, encoding: "date-object" },
          { readOnly: true },
        ),
      ]),
    ).toContain(order);
    expect(
      repository([
        field(
          "createdAt",
          { kind: "date", time: false, encoding: "iso-string" },
          { readOnly: true },
        ),
      ]),
    ).toContain(`order by "created_at"::date, "id" limit $3 offset $4`);
  });

  it("writes a statement for every order a list can be asked for, both ways", () => {
    const source = repository([
      field("status", text),
      field("lineCount", {
        kind: "enum",
        options: [1, 2].map((value) => ({ value, label: `${value}` })),
      }),
      field("createdAt", instant, { readOnly: true }),
    ]);

    expect(source).toContain(
      'const SORTED: Readonly<Record<OrderSort["by"], readonly [ascending: string, descending: string]>> = {',
    );
    // The key is the whole order. Everything else is then by key, smallest
    // first both ways, which is what makes a page a stable slice.
    // Each order with what follows a place in it: the same expressions, and
    // the comparison turned round with the order.
    const pair = (name: string, column: string, held: string): string =>
      `${name}: [sorted(\`${following(7, ">", column, held)}\`, \`${column}, "id"\`), sorted(\`${following(7, "<", column, held)}\`, \`${column} desc, "id"\`)],`;

    expect(source).toContain(
      `id: [sorted(\`${following(7)}\`, \`"id"\`), sorted(\`${following(7, "<")}\`, \`"id" desc\`)],`,
    );
    // Text by code point, as the in-memory list has it.
    expect(source).toContain(
      pair("status", '"status" collate "C"', `${placed(7, "status", "text")} collate "C"`),
    );
    expect(source).toContain(
      pair("lineCount", '"line_count"', placed(7, "lineCount", "double precision")),
    );
    // A point in time to the millisecond, which is as fine as a record shows one.
    expect(source).toContain(
      pair(
        "createdAt",
        `date_trunc('milliseconds', "created_at")`,
        `date_trunc('milliseconds', ${placed(7, "createdAt", "timestamptz")})`,
      ),
    );
    // The same select and the same slice as the list's own statement.
    expect(source).toContain(
      `[\`select \${COLUMNS} from "orders" where ($1::text is null or "status" = $1) and ($2::timestamptz is null or date_trunc('milliseconds', "created_at") >= date_trunc('milliseconds', $2::timestamptz)) and ($3::timestamptz is null or date_trunc('milliseconds', "created_at") <= date_trunc('milliseconds', $3::timestamptz)) and ${containing('"status"', 4)} and\`, after, "order by", order, \`limit $5 offset $6\`].join(" ");`,
    );
    // Named beside whatever else the operations need from the repository.
    expect(source).toMatch(/^import type \{ [^}]*\bOrderSort \} from "\.\/repository";$/m);
  });

  it("puts a row that holds nothing in the column last both ways, and says so", () => {
    const source = repository([
      field("note", text, { optional: true }),
      field("dueOn", { kind: "date", time: false, encoding: "iso-string" }, { nullable: true }),
    ]);

    // Left to itself Postgres puts them first when the rest are descending.
    // And what follows a place says it too: a row that holds nothing is after
    // every place that holds something, and level with one that holds nothing.
    const pair = (name: string, column: string, held: string): string =>
      `${name}: [sorted(\`${followingBlanks(7, ">", column, held)}\`, \`${column} nulls last, "id"\`), sorted(\`${followingBlanks(7, "<", column, held)}\`, \`${column} desc nulls last, "id"\`)],`;

    expect(source).toContain(
      pair("note", '"note" collate "C"', `${placed(7, "note", "text")} collate "C"`),
    );
    // A day as an expression, so that it is the stored column and not the
    // text the statement selects under the same name.
    expect(source).toContain(
      pair("dueOn", '"due_on"::date', `${placed(7, "dueOn", "date")}::date`),
    );
  });

  it("breaks a tie by a text key in the order of its code points", () => {
    const source = repository([field("sku", text), field("total", whole)], { key: "sku" });

    const sku = `${placed(8, "sku", "text")} collate "C"`;
    const total = placed(8, "total", "double precision");
    const past = (sign: string): string =>
      `($8::jsonb is null or ("total" ${sign} ${total} or ("total" = ${total} and "sku" collate "C" > ${sku})))`;

    expect(source).toContain(
      `sku: [sorted(\`($8::jsonb is null or "sku" collate "C" > ${sku})\`, \`"sku" collate "C"\`), sorted(\`($8::jsonb is null or "sku" collate "C" < ${sku})\`, \`"sku" collate "C" desc\`)],`,
    );
    expect(source).toContain(
      `total: [sorted(\`${past(">")}\`, \`"total", "sku" collate "C"\`), sorted(\`${past("<")}\`, \`"total" desc, "sku" collate "C"\`)],`,
    );
  });

  it("writes no order where nothing is listed", () => {
    const source = repository([field("status", text)], { operations: ["read", "create"] });

    expect(source).not.toContain("SORTED");
    expect(source).not.toContain("OrderSort");
  });

  it("narrows a list with one parameter for each filter, null where it is not asked", () => {
    const source = repository([
      field("status", text),
      field("gift", { kind: "boolean" }, { optional: true }),
      field("order-ref", text),
    ]);
    const where = [
      'where ($1::text is null or "status" = $1) and ($2::boolean is null or "gift" = $2) and ($3::text is null or "order_ref" = $3)',
      containing('"status"', 4),
      containing('"order_ref"', 5),
    ].join(" and ");

    // The filters come first, so that the count takes the same parameters
    // under the same numbers; the page comes after them, and the place a list
    // is read on from after the page, which the count does not take.
    expect(source).toContain(
      `from "orders" ${where} and ${following(8)} order by "id" limit $6 offset $7`,
    );
    expect(source).toContain(`select count(*) as "total" from "orders" ${where}\`;`);
    expect(source).toContain(
      'const narrowed = [filter.status ?? null, filter.gift ?? null, filter["order-ref"] ?? null, filter["status.contains"] ?? null, filter["order-ref.contains"] ?? null];',
    );
    expect(source).toContain(
      "rows(sort === undefined ? LIST : SORTED[sort.by][sort.descending === true ? 1 : 0], [...narrowed, limit, offset, from]),",
    );
    expect(source).toContain("rows(COUNT, narrowed),");
  });

  it("narrows a list to a range with two parameters, each cast to its column's own type", () => {
    const source = repository([
      field("status", text),
      field("price", { kind: "number", integer: false }),
      field("dueOn", { kind: "date", time: false, encoding: "iso-string" }, { nullable: true }),
      field("placedAt", instant),
    ]);
    const where = [
      'where ($1::text is null or "status" = $1)',
      // A fraction as the column's own type, where 10 is above 9.5, which as
      // text it is not. The cast stands at both places the parameter does.
      '($2::double precision is null or "price" >= $2::double precision)',
      '($3::double precision is null or "price" <= $3::double precision)',
      '($4::date is null or "due_on" >= $4::date)',
      '($5::date is null or "due_on" <= $5::date)',
      // To the millisecond on both sides, as a sort by it is.
      `($6::timestamptz is null or date_trunc('milliseconds', "placed_at") >= date_trunc('milliseconds', $6::timestamptz))`,
      `($7::timestamptz is null or date_trunc('milliseconds', "placed_at") <= date_trunc('milliseconds', $7::timestamptz))`,
      // And what the text contains, after every range.
      containing('"status"', 8),
    ].join(" and ");

    // After the filters, the least of each range before its most; the page
    // after all of them, and the count under the same numbers.
    expect(source).toContain(
      `from "orders" ${where} and ${following(11)} order by "id" limit $9 offset $10`,
    );
    expect(source).toContain(`select count(*) as "total" from "orders" ${where}\`;`);
    // A fixed text: one value for each end, and null where it was not asked.
    expect(source).toContain(
      'const narrowed = [filter.status ?? null, filter["price.from"] ?? null, filter["price.to"] ?? null, filter["dueOn.from"] ?? null, filter["dueOn.to"] ?? null, filter["placedAt.from"] ?? null, filter["placedAt.to"] ?? null, filter["status.contains"] ?? null];',
    );
    expect(source).toContain("rows(COUNT, narrowed),");
  });

  it("holds a whole number to a range as bigint, whatever the column is", () => {
    const bounded: FieldShape = {
      kind: "number",
      integer: true,
      min: { value: 0 },
      max: { value: 100 },
    };

    // The filter first, and then the two ends: any safe integer is a fair
    // least or most, and cast to `integer` one past 32 bits would be an error.
    expect(repository([field("stock", bounded)])).toContain(
      `where ($1::bigint is null or "stock" = $1) and ($2::bigint is null or "stock" >= $2::bigint) and ($3::bigint is null or "stock" <= $3::bigint) and ${following(6)} order by "id" limit $4 offset $5`,
    );
  });

  it("narrows by a range alone, of a field the server owns too", () => {
    const source = repository([field("createdAt", instant, { readOnly: true })]);

    expect(source).toContain("list: async ({ limit, offset, after, filter = {}, sort }) => {");
    expect(source).toContain(
      'const narrowed = [filter["createdAt.from"] ?? null, filter["createdAt.to"] ?? null];',
    );
    expect(source).toContain(
      `where ($1::timestamptz is null or date_trunc('milliseconds', "created_at") >= date_trunc('milliseconds', $1::timestamptz))`,
    );
  });

  it("gives a range no parameter where a filter already has its name", () => {
    const source = repository([field("total", whole), field("total.from", text)]);

    // `total` and `total.from` are filters; `total` has no range.
    expect(source).toContain(
      `where ($1::bigint is null or "total" = $1) and ($2::text is null or "total_from" = $2) and ${containing('"total_from"', 3)} and ${following(6)} order by "id" limit $4 offset $5`,
    );
  });

  it("asks what a field's text contains with A to Z folded, by strpos, and says what it costs", () => {
    const source = repository([field("title", text, { optional: true })]);

    expect(source).toContain(
      `where ($1::text is null or "title" = $1) and ($2::text is null or strpos(translate("title", 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), translate($2::text, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')) > 0) and ${following(5)} order by "id" limit $3 offset $4`,
    );
    expect(source).toContain(
      'const narrowed = [filter.title ?? null, filter["title.contains"] ?? null];',
    );
    // No pattern, and no folding a database does by rules of its own.
    expect(source).not.toMatch(/\b(like|ilike|lower)\b/i);
    expect(source).toContain("which no index serves: it reads every row the other tests");
  });

  it("narrows by a uuid as the column's own type, so that either case finds the record", () => {
    const source = repository([
      field("thread", { kind: "string", format: "uuid" }, { optional: true }),
    ]);

    // The cast at both places the parameter stands: Postgres then compares
    // two uuids, which are numbers, and not the text one was spelled as. No
    // `.contains` beside it, which is of text.
    expect(source).toContain(
      `where ($1::uuid is null or "thread" = $1::uuid) and ${following(4)} order by "id" limit $2 offset $3`,
    );
    expect(source).toContain("const narrowed = [filter.thread ?? null];");
  });

  it("compares a whole number as bigint, whatever the column is", () => {
    // Bounds that prove 32 bits make the column `integer`. A query can still
    // ask for any safe integer, and cast to `integer` that would be an error.
    const bounded: FieldShape = {
      kind: "number",
      integer: true,
      min: { value: 0 },
      max: { value: 100 },
    };

    expect(repository([field("stock", bounded)])).toContain('($1::bigint is null or "stock" = $1)');
  });

  it("orders a text key by code point, the one order that is the same in every database", () => {
    // A database's own collation is not: the in-memory repository sorts by the
    // rule this states, and can only agree with a rule it can reproduce.
    expect(repository([field("sku", text)], { key: "sku" })).toContain(
      'order by "sku" collate "C" limit $3 offset $4',
    );
    expect(
      repository([field("sku", text), field("createdAt", instant, { readOnly: true })], {
        key: "sku",
      }),
    ).toContain(
      `order by date_trunc('milliseconds', "created_at"), "sku" collate "C" limit $5 offset $6`,
    );
    // A number and a uuid have one order already.
    expect(repository([field("id", whole, { readOnly: true })])).not.toContain("collate");
    expect(repository([field("total", whole)])).not.toContain("collate");
  });

  it("declares a statement only for an operation that exists", () => {
    const source = repository([field("total", whole)], { operations: ["list"] });

    expect(source).toContain("const LIST = ");
    expect(source).not.toContain("const CREATE");
    expect(source).not.toContain("const READ");
    expect(source).not.toContain("const REMOVE");
    // Nothing is written, so neither writing helper is emitted to go unused.
    expect(source).not.toContain("const plain");
    expect(source).not.toContain("const json");
  });

  it("reads a row for a remove that is asked whether it may, where nothing else reads one", () => {
    const source = repository([field("total", whole)], { operations: ["delete"] });

    // With nothing to ask, a delete is one statement that returns only the
    // key. Asked whether it may, it is shown the record it is about to
    // remove, so a resource that can only be deleted from reads rows too: by
    // the version a revise goes by, and with a statement of its own to read
    // one, there being no revise to share it with.
    expect(source).toContain(
      'return (await rows(REMOVE, [id])).length > 0 ? { kind: "removed" } : { kind: "missing" };',
    );
    expect(source).toContain(
      'const HELD = `select ${COLUMNS}, xmin::text as "xmin" from "orders" where "id" = $1`;',
    );
    expect(source).toContain(
      'const REMOVE_HELD = `delete from "orders" where "id" = $1 and xmin::text = $2 returning "id"`;',
    );
    expect(source).toContain("const parted = await parting(toRecord(held));");
    expect(source).toContain('const [gone] = await rows(REMOVE_HELD, [id, held["xmin"]]);');
    expect(source).toContain('return left > 1 ? attempt(left - 1) : { kind: "contended" };');
    expect(source).toContain("const ATTEMPTS = 5;");
    expect(source).toContain('import type { Order, OrderKey } from "./model";');
    expect(source).toContain(
      'import type { OrderParting, OrderRemoval, OrderRepository } from "./repository";',
    );
  });

  it("reads a row for a remove with the statement a revise reads one with", () => {
    const source = repository([field("total", whole)]);

    expect(source.split("const HELD = ").length).toBe(2);
  });

  it("declares all of it as soon as one does", () => {
    const source = repository([field("total", whole)], { operations: ["read", "delete"] });

    expect(source).toContain("const COLUMNS = ");
    expect(source).toContain("const toRecord = (row: Row): Order => ({");
    expect(source).toContain('import type { Order, OrderKey } from "./model";');
  });
});

describe("writing values", () => {
  it("writes a nested value as text cast to jsonb, so a list is not taken for a Postgres array", () => {
    const source = repository([
      field("lines", { kind: "array", of: { kind: "object", fields: [] } }),
      field("tags", { kind: "array", of: text }),
    ]);

    expect(source).toContain("values ($1::jsonb, $2)");
    expect(source).toContain("rows(CREATE, [json(input.lines), input.tags])");
  });

  it("stores a list of dates as a document, since each would need converting on the way out", () => {
    const source = repository([field("holidays", { kind: "array", of: instant })]);

    expect(source).toContain("values ($1::jsonb)");
  });

  describe("null in a field with no type", () => {
    const anything: FieldShape = { kind: "unsupported", reason: "the schema sets no type" };

    it("is written as JSON's own null where every record has the field", () => {
      // The column is `jsonb not null`, and the validator takes null like
      // anything else. Written as SQL NULL, it was a body the API accepted and
      // the table refused.
      const source = repository([field("payload", anything), field("total", whole)]);

      expect(source).toContain(
        "const anyJson = (value: unknown): string => JSON.stringify(value ?? null);",
      );
      expect(source).toContain("rows(CREATE, [anyJson(input.payload), input.total])");
      expect(source).toContain("rows(UPDATE, [id, anyJson(input.payload), input.total])");
      // Nothing else here is a document, so the other helper would go unused.
      expect(source).not.toContain("const json =");
      // And it is read back as the null it is: the column has no blank to mean.
      expect(source).toContain('payload: typed<Order["payload"]>(row["payload"]),');
    });

    it("stays the column's blank where a record may lack the field, or the field is nullable", () => {
      const source = repository([
        field("metadata", anything, { optional: true }),
        field("extra", anything, { nullable: true }),
        // A typed document never arrives as null: the validator refuses it.
        field("customer", { kind: "object", fields: [] }),
      ]);

      expect(source).toContain(
        "rows(CREATE, [json(input.metadata), json(input.extra), json(input.customer)])",
      );
      expect(source).not.toContain("anyJson");
    });

    it("declares the helper only where something is written", () => {
      expect(
        repository([field("payload", anything)], { operations: ["list", "read"] }),
      ).not.toContain("anyJson");
    });
  });
});

describe("reading values", () => {
  it("selects a date a record holds as text as that text, whatever the driver would return", () => {
    const source = repository([
      field("placedAt", instant),
      field("deliverBy", { kind: "date", time: false, encoding: "iso-string" }),
    ]);

    expect(source).toContain(
      `to_char("placed_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "placed_at"`,
    );
    expect(source).toContain(`to_char("deliver_by", 'YYYY-MM-DD') as "deliver_by"`);
  });

  it("builds a Date for a record that holds one", () => {
    const source = repository([
      field("due", { kind: "date", time: true, encoding: "date-object" }),
    ]);

    expect(source).toContain('"due"');
    expect(source).toContain('due: typed<Order["due"]>(new Date(row["due"] as string | Date)),');
  });

  it("builds a Date the same way for the shape a Zod schema really has", () => {
    const source = repository([
      field("startsAt", heldAsDate),
      field("endsAt", heldAsDate, { optional: true }),
    ]);

    // Selected as the column itself (a timestamptz), not rendered to text.
    expect(source).toContain('const COLUMNS = `"id", "starts_at", "ends_at"`;');
    expect(source).toContain(
      'startsAt: typed<Order["startsAt"]>(new Date(row["starts_at"] as string | Date)),',
    );
    expect(source).toContain(
      '...(row["ends_at"] === null ? {} : { endsAt: typed<NonNullable<Order["endsAt"]>>(new Date(row["ends_at"] as string | Date)) }),',
    );
  });

  it("converts a bigint, alone or in a list, to the number the record holds", () => {
    const source = repository([
      field("total", whole),
      field("counts", { kind: "array", of: whole }),
    ]);

    expect(source).toContain('total: typed<Order["total"]>(Number(row["total"])),');
    expect(source).toContain(
      'counts: typed<Order["counts"]>((row["counts"] as readonly unknown[]).map(Number)),',
    );
  });

  it("reads a null column as whichever blank the field allows", () => {
    const source = repository([
      field("note", text, { optional: true }),
      field("closedAt", text, { nullable: true }),
      field("alias", text, { optional: true, nullable: true }),
    ]);

    // Optional: the key is left out. Only nullable: the value is null.
    expect(source).toContain(
      '...(row["note"] === null ? {} : { note: typed<NonNullable<Order["note"]>>(row["note"]) }),',
    );
    expect(source).toContain(
      'closedAt: typed<Order["closedAt"]>(row["closed_at"] === null ? null : row["closed_at"]),',
    );
    // Both: left out, the one blank the repository contract settles on.
    expect(source).toContain('...(row["alias"] === null ? {} :');
  });

  it("reads a field the validator always fills as the record's type requires it: there", () => {
    const source = repository([
      field("done", { kind: "boolean" }, { ...filled, defaultValue: false }),
      field("room", text, { ...filled, nullable: true, defaultValue: null }),
      field("status", text, { ...filled, readOnly: true, defaultValue: "open" }),
    ]);

    // Spread in conditionally, each would be optional in a type that requires
    // it, and the module would not compile.
    expect(source).toContain('done: typed<Order["done"]>(row["done"]),');
    expect(source).toContain('status: typed<Order["status"]>(row["status"]),');
    // Its one blank is null, which the column allows and the type includes.
    expect(source).toContain(
      'room: typed<Order["room"]>(row["room"] === null ? null : row["room"]),',
    );
    expect(source).not.toContain("=== null ? {}");
    // And the input arrives with them filled, so no blank is written for them.
    expect(source).toContain("rows(CREATE, [input.done, input.room])");
    expect(source).not.toContain("const plain");
  });

  it("always reads the key, even one the schema declares optional", () => {
    const source = repository([field("id", whole, { optional: true }), field("name", text)]);

    expect(source).toContain('id: typed<Order["id"]>(Number(row["id"])),');
  });
});

describe("a revise", () => {
  const uuid: FieldShape = { kind: "string", format: "uuid" };
  const itself = field("refusalId", uuid, { references: { resource: "Refusal" } });

  it("reads a row with its version and writes only over that version", () => {
    const source = repository([field("total", whole), field("note", text)]);

    expect(source).toContain(
      'const HELD = `select ${COLUMNS}, xmin::text as "xmin" from "orders" where "id" = $1`;',
    );
    // The version is the last parameter, after the values a replace writes.
    expect(source).toContain(
      'const REVISE = `update "orders"\nset "total" = $2, "note" = $3\nwhere "id" = $1 and xmin::text = $4\nreturning ${COLUMNS}`;',
    );
    expect(source).toContain(
      'const [row] = await rows(REVISE, [id, input.total, input.note, held["xmin"]]);',
    );
    expect(source).toContain('return left > 1 ? attempt(left - 1) : { kind: "contended" };');
    expect(source).toContain("const ATTEMPTS = 5;");
  });

  it("reads the version beside a field called xmin without either being taken for the other", () => {
    // The row carries the version under `xmin`. A field of that name has a
    // column of another, since Postgres allows none called `xmin`, so the
    // row holds the two under two names.
    const source = repository([field("xmin", text), field("note", text)]);
    const named = source.match(/"xmin_[0-9a-f]{8}"/)?.[0] ?? "";

    expect(named).toMatch(/^"xmin_[0-9a-f]{8}"$/);
    expect(source).toContain(`const COLUMNS = \`"id", ${named}, "note"\`;`);
    expect(source).toContain(
      'const HELD = `select ${COLUMNS}, xmin::text as "xmin" from "orders" where "id" = $1`;',
    );
    expect(source).toContain(
      `const REVISE = \`update "orders"\nset ${named} = $2, "note" = $3\nwhere "id" = $1 and xmin::text = $4\nreturning \${COLUMNS}\`;`,
    );
    // The field is read from its own column, and the version from the alias.
    expect(source).toContain(`xmin: typed<Order["xmin"]>(row[${named}]),`);
    expect(source).toContain(
      'const [row] = await rows(REVISE, [id, input.xmin, input.note, held["xmin"]]);',
    );
    expect(source).not.toContain('row["xmin"]');
  });

  it("has nothing to write over where no field is a client's, and still asks what is refused", () => {
    // Without a delete: a remove that is asked whether it may reads a row by
    // its version whatever a revise does.
    const source = repository(
      [field("id", { kind: "string", format: "uuid" }, { readOnly: true })],
      { operations: ["list", "read", "create", "update"] },
    );

    expect(source).not.toContain("HELD");
    expect(source).not.toContain("REVISE");
    expect(source).not.toContain("OrderRevision");
    expect(source).toContain("const changed = await change(record);");
  });

  // What it is refused with is a type parameter, whose name is the kit's to
  // give (`ServerNames`). Each way a revise and a remove are written is asked:
  // where a write can point at nothing, where nothing is written, and neither.
  it.each<readonly [string, readonly FieldNode[], string]>([
    ["that points at its own kind", [field("total", whole), itself], "releasing<RefusalRemoval<"],
    ["that points at nothing", [field("total", whole)], "rows(REVISE, "],
    ["a client can write nothing of", [field("id", uuid, { readOnly: true })], "change(record)"],
  ])("can say the record of a resource called Refusal %s", (_, fields, written) => {
    const source = repository(fields, {}, "Refusal");

    expect(source).toContain(written);
    expect(source).toContain(
      "revise: async <Refused>(id: RefusalKey, change: RefusalChange<Refused>)",
    );
    expect(source).toContain("remove: async <Refused>(");
    expect(hiddenWithin(source, "repository.postgres.ts")).toEqual([]);
  });

  it("is not there without an update", () => {
    const source = repository([field("total", whole)], { operations: ["list", "read", "create"] });

    expect(source).not.toContain("revise");
    expect(source).not.toContain("xmin");
    expect(source).not.toContain("OrderChange");
  });
});

// ---- A file of records, in a real Postgres ----------------------------------
//
// The one statement that stores a file is asked here of a database (PGlite, in
// process), because what it gets wrong does not show in its text: a name the
// statement makes up for itself is a table's name to Postgres as soon as some
// table has it, and a word it answers with is a field's name as soon as some
// field has it.

const database = new PGlite();

afterAll(() => database.close());

const derived = (
  name: string,
  fields: readonly FieldNode[],
  options: ResourceOptions,
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return outcome.value;
};

/** What the statement answers with, for records keyed by column. */
const stored = async (
  resource: Resource,
  records: readonly Readonly<Record<string, unknown>>[],
): Promise<unknown> =>
  (await database.query(createAllSql(resource), [JSON.stringify(records)])).rows[0];

describe("the statement that stores a file of records", () => {
  it("reads the table a resource is held in, though the table has a name the statement uses", async () => {
    // `with "sent" as (...)` and then `from "sent" as "held"`: the second was
    // the first to Postgres, so every key was "taken" by the file itself.
    const sent = derived("Sent", [field("code", text)], { key: "code", plural: "sent" });

    await database.exec(emitTable(sent).content);

    expect(createAllSql(sent)).toContain('from "sent" as "held"');
    expect(await stored(sent, [{ code: "a" }, { code: "b" }])).toEqual({ created: 2, refused: [] });
    expect(await stored(sent, [{ code: "c" }, { code: "a" }, { code: "c" }])).toEqual({
      created: 0,
      refused: [
        [1, "taken", null],
        [2, "repeated", null],
      ],
    });
  });

  it.each(["sent", "refused", "stored"])(
    "reads a table called %s that a field points at",
    async (plural) => {
      const target = derived("Target", [field("code", text)], { key: "code", plural });
      const pointer = derived(
        "Pointer",
        [field("code", text), field("to", text, { references: { resource: "Target" } })],
        { key: "code", plural: `pointers_at_${plural}`, others: [referenceTarget(target)] },
      );

      // Each test's tables are its own: `drop` first, since `sent` was made above.
      await database.exec(`drop table if exists "${plural}" cascade;`);
      await database.exec(emitTable(target).content);
      await database.exec(emitTable(pointer).content);
      await database.query(`insert into "${plural}" ("code") values ('there')`);

      expect(await stored(pointer, [{ code: "p", to: "there" }])).toEqual({
        created: 1,
        refused: [],
      });
      expect(await stored(pointer, [{ code: "q", to: "nowhere" }])).toEqual({
        created: 0,
        refused: [[0, "dangling", "to"]],
      });
    },
  );

  it.each(["text", "date", "name", "record"])(
    "makes rows of the table's own type where the table is called %s, which a type of Postgres's is too",
    async (plural) => {
      // `null::"text"` is a blank of the type `text`, and not of the table's rows.
      const thing = derived(
        "Thing",
        [field("code", text), field("count", whole), field("made", instant)],
        { key: "code", plural },
      );

      await database.exec(emitTable(thing).content);

      expect(
        await stored(thing, [{ code: "a", count: 3, made: "2026-12-18T10:00:00.000Z" }]),
      ).toEqual({ created: 1, refused: [] });
      expect(
        (
          await database.query(
            `select "code", "count"::int as "count", "made" = '2026-12-18T10:00:00Z' as "made" from "${plural}"`,
          )
        ).rows,
      ).toEqual([{ code: "a", count: 3, made: true }]);
    },
  );

  it("makes up no name that a table it reads has, whichever of them it is", () => {
    const names = (plural: string): readonly string[] =>
      [
        ...createAllSql(derived("Thing", [field("code", text)], { key: "code", plural })).matchAll(
          /(?:^with |^)("[a-z_]+") as \(/gm,
        ),
      ].map((match) => match[1] ?? "");

    expect(names("things")).toEqual(['"sent"', '"refused"', '"stored"']);
    expect(names("sent")).toEqual(['"sent_"', '"refused"', '"stored"']);
    expect(names("refused")).toEqual(['"sent"', '"refused_"', '"stored"']);
    expect(names("stored")).toEqual(['"sent"', '"refused"', '"stored_"']);
  });

  it.each(["taken", "repeated", "dangling"])(
    "says a field called %s points at nothing, and never takes its name for the kind of refusal",
    async (name) => {
      const target = derived("Shelf", [field("code", text)], {
        key: "code",
        plural: `shelves_for_${name}`,
      });
      const book = derived(
        "Book",
        [field("code", text), field(name, text, { references: { resource: "Shelf" } })],
        { key: "code", plural: `books_with_${name}`, others: [referenceTarget(target)] },
      );

      await database.exec(emitTable(target).content);
      await database.exec(emitTable(book).content);
      await database.query(`insert into "shelves_for_${name}" ("code") values ('there')`);

      expect(await stored(book, [{ code: "a", [name]: "there" }])).toEqual({
        created: 1,
        refused: [],
      });
      // In one file: a key that is held, one that is in the file twice, and a
      // field that names a record there is not. Three kinds, and the field's
      // name is no part of which.
      expect(
        await stored(book, [
          { code: "a", [name]: "there" },
          { code: "b", [name]: "nowhere" },
          { code: "c", [name]: "there" },
          { code: "c", [name]: "there" },
        ]),
      ).toEqual({
        created: 0,
        refused: [
          [0, "taken", null],
          [1, "dangling", name],
          [3, "repeated", null],
        ],
      });
    },
  );

  it("reads which kind of refusal it is from the kind, and never from a field's name", () => {
    const shelf = derived("Shelf", [field("code", text)], { key: "code" });
    const fields = [
      field("code", text),
      field("taken", text, { references: { resource: "Shelf" } }),
    ];
    const both = repository(fields, { key: "code", others: [referenceTarget(shelf)] });

    expect(both).toContain(
      "refusals: refused.map(([index, why, field]) =>\n" +
        '(why === "taken" ? { index, kind: "taken" as const } : why === "repeated" ? { index, kind: "repeated" as const } : { index, kind: "dangling" as const, field: field as OrderReference }),',
    );
    // Where only one can refuse, only what says which is read.
    expect(repository([field("code", text)], { key: "code" })).toContain(
      "refusals: refused.map(([index, why]) =>\n" +
        '(why === "taken" ? { index, kind: "taken" as const } : { index, kind: "repeated" as const }),',
    );
    expect(
      repository([field("taken", text, { references: { resource: "Shelf" } })], {
        others: [referenceTarget(shelf)],
      }),
    ).toContain(
      "refusals: refused.map(([index, , field]) =>\n" +
        '({ index, kind: "dangling" as const, field: field as OrderReference }),',
    );
  });
});

describe("a resource whose state has moves", () => {
  // Whether a write is a move is asked of the word the record holds. So no
  // statement here puts a body over a record that nothing was shown: the
  // replace is a revise, which reads the record under a lock and writes it
  // with its version named (server-kit's `replaces`). That it holds against a
  // real Postgres, with two moves of one record at once, is asserted in
  // `examples/golden-api/src/moved.test.ts`.
  const status: FieldNode = {
    ...field("status", {
      kind: "enum",
      options: ["draft", "submitted", "approved"].map((value) => ({ value, label: value })),
    }),
    defaultValue: "draft",
  };
  const moves = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "approved" },
  ];

  it("has no statement and no method that replaces a record unseen", () => {
    const source = repository([field("title", text), { ...status, moves }]);

    expect(source).not.toContain("const UPDATE =");
    expect(source).not.toContain("update: async (");
    expect(source).toContain("revise: async <Refusal>(");
  });

  it("has both for the same fields with no moves", () => {
    const source = repository([field("title", text), status]);

    expect(source).toContain("const UPDATE =");
    expect(source).toContain("update: async (id, input)");
  });
});
