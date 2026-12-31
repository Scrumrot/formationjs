import type { FieldNode, FieldShape } from "@formationjs/core";
import type { ReferenceTarget, ResourceOptions } from "@formationjs/resource";
import { referenceTarget, resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { AxumOutput } from "./index.js";
import { emitAxumResource } from "./index.js";

// The branches of the Postgres module, as text. Whether the statements *mean
// what the in-memory repository means* is asserted where there is a Postgres
// server to ask: `examples/golden-rust` runs the service on one and holds its
// answers to the TypeScript service's, and compiles every subset of the
// operations with this module among them.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<FieldNode, "optional" | "nullable" | "readOnly" | "defaultValue" | "references">
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const untyped: FieldShape = { kind: "unsupported", reason: "no type" };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

const emit = (fields: readonly FieldNode[], options: ResourceOptions = {}): AxumOutput => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return emitAxumResource({
    resource: outcome.value,
    schemaOrigin: "generated",
    database: "postgres",
  });
};

const postgres = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  emit(fields, options).files.find((file) => file.path === "postgres.rs")?.content ?? "";

describe("the files, with a database", () => {
  it("adds the table and the repository on it, and names the module", () => {
    const output = emit([field("total", whole)]);

    expect(output.files.map((file) => file.path)).toEqual([
      "mod.rs",
      "model.rs",
      "repository.rs",
      "handlers.rs",
      "routes.rs",
      "example.rs",
      "table.sql",
      "postgres.rs",
    ]);
    expect(output.files.find((file) => file.path === "mod.rs")?.content).toContain(
      "pub mod model;\npub mod postgres;\npub mod repository;",
    );
  });

  it("writes the table the TypeScript output has: it is SQL, and is in neither language", () => {
    const table = emit([field("total", whole)]).files.find((file) => file.path === "table.sql");

    expect(table?.content).toContain('create table "orders" (');
    expect(table?.content).toContain('"id" uuid primary key default gen_random_uuid()');
  });

  it("writes neither without one", () => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", whole)], diagnostics: [] },
      {},
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const paths = emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
    }).files.map((file) => file.path);

    expect(paths).not.toContain("table.sql");
    expect(paths).not.toContain("postgres.rs");
  });
});

describe("a row as the record it is", () => {
  it("selects one JSON document, each property under its name on the wire", () => {
    const source = postgres([field("placedAt", instant), field("total", whole)]);

    // The column is `placed_at`; the property a client reads is `placedAt`.
    expect(source).toContain(
      `  'placedAt', to_char("placed_at" at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),`,
    );
    expect(source).toContain(`  'total', "total"`);
    expect(source).toContain("let row: Option<Json<Order>> = sqlx::query_scalar(READ)");
  });

  it("joins several objects where there are more properties than one takes", () => {
    const many = Array.from({ length: 51 }, (_, index) => field(`f${index}`, whole));
    const source = postgres(many);

    // `jsonb_build_object` takes a hundred arguments. The key, then fifty-one
    // fields: fifty in the first object, and two in a second.
    expect(source).toContain(") || jsonb_build_object(");
    expect(source.match(/'f49', "f49"/g)?.length).toBeGreaterThan(0);
  });

  it("escapes a property name as the SQL text it is", () => {
    expect(postgres([field("it's", whole)])).toContain(`'it''s', `);
  });
});

describe("the input, taken out of the JSON it is bound as", () => {
  it("casts text to the column's type", () => {
    const source = postgres([field("total", whole), field("note", text, { optional: true })]);

    expect(source).toContain("($1->>'total')::bigint,");
    expect(source).toContain("($1->>'note')::text");
    expect(source).toContain(".bind(Json(&input))");
  });

  it("unpacks a list in the order it was sent", () => {
    const source = postgres([field("tags", { kind: "array", of: text })]);

    expect(source).toContain(
      `case when jsonb_typeof($1->'tags') = 'array' then array(select "item" from jsonb_array_elements_text($1->'tags') with ordinality as "items"("item", "at") order by "at")::text[] end`,
    );
  });

  it("stores a document as it is, and its null as the column's blank unless null is a value", () => {
    const source = postgres([
      field("reading", untyped),
      field("metadata", untyped, { optional: true }),
    ]);

    // Required and of no type: null is a value, and is stored as one.
    expect(source).toContain("    $1->'reading',");
    // May be left out: null is the blank, and the column is left empty.
    expect(source).toContain("    nullif($1->'metadata', 'null'::jsonb)");
  });

  it("binds a key as text and says so where the column is a uuid", () => {
    expect(postgres([field("total", whole)])).toContain('where "id" = $1::uuid');
    expect(postgres([field("sku", text), field("total", whole)], { key: "sku" })).toContain(
      'where "sku" = $1"#',
    );
  });
});

describe("what a statement is bound", () => {
  it("binds nothing to a create that inserts no value, and does not read its input", () => {
    const source = postgres([
      field("id", whole, { readOnly: true }),
      field("createdAt", instant, { readOnly: true }),
      field("updatedAt", instant, { readOnly: true }),
    ]);

    expect(source).toContain('insert into "orders" default values');
    // Postgres refuses a parameter the statement does not name.
    expect(source).toContain("async fn create(&self, _input: OrderInput)");
    // As emitted, before rustfmt has laid it out: the statement, and then
    // straight to fetching, with no bind between.
    expect(source).toContain(
      "let Json(record): Json<Order> = sqlx::query_scalar(CREATE)\n.fetch_one(&self.pool)",
    );
    // A replace sets the stamp and nothing of the input's.
    expect(source).toContain('"updated_at" = now()');
    expect(source).toContain("async fn update(&self, key: OrderKey, _input: OrderInput)");
    expect(source).not.toContain("Json(&input)");
  });

  it("answers a replace with a read where there is nothing to set at all", () => {
    const source = postgres([field("id", { kind: "string", format: "uuid" }, { readOnly: true })]);

    expect(source).not.toContain("const UPDATE");
    expect(source).toContain("// A replace has nothing to set: every field is the server's.");
    expect(source).toContain("sqlx::query_scalar(READ)");
  });

  it("expects a taken key only where a client mints it", () => {
    const minted = postgres([field("total", whole)]);
    const sent = postgres([field("sku", text), field("total", whole)], { key: "sku" });

    expect(minted).not.toContain("on conflict");
    expect(minted).toContain(".fetch_one(&self.pool)");
    expect(sent).toContain('on conflict ("sku") do nothing');
    expect(sent).toContain("None => OrderCreated::Conflict,");
  });
});

describe("the operations decide what is emitted", () => {
  it("declares a statement per operation and imports only what those name", () => {
    const listed = postgres([field("total", whole)], { operations: ["list"] });
    const removed = postgres([field("total", whole)], { operations: ["delete"] });

    expect(listed).toContain("const LIST: &str");
    expect(listed).toContain("const COUNT: &str");
    expect(listed).not.toContain("const READ");
    expect(listed).toContain("use super::model::{Order};");

    // A delete returns no record, and reads one all the same: a remove that is
    // asked about first is shown the record it would remove.
    expect(removed).toContain("use super::model::{Order, OrderKey};");
    expect(removed).toContain("use sqlx::types::Json;");
    expect(removed).toContain(
      "use super::repository::{OrderRemoved, OrderRepository, OrderStorageError};",
    );
    expect(removed).toContain('returning 1"#');
  });
});

describe("SQL as a Rust raw string", () => {
  it("takes as many # as it needs for nothing inside to end it", () => {
    // A property's name is written into a statement as SQL text, and a name
    // can hold the very `"#` an ordinary raw string ends at.
    const source = postgres([field('a"#b', whole)]);

    expect(source).toContain('const READ: &str = r##"');
    expect(source).toContain('"##;');
  });
});

/** What a place holds in a field, as a statement reads it out of the one parameter a place is. */
const placed = (at: number, field: string, cast: string): string =>
  `($${at}::jsonb->>'${field}')::${cast}`;

/**
 * The rows after a place, for a uuid key called `id`: `listAfter` and the
 * `after` of `sortOrders` in @formationjs/db-postgres, whose own tests say
 * why each side is what the `order by` compares. Every row where no place was
 * given, and otherwise the rows past it in the column, or level with it there
 * and past it by key. Left out, the column is the key itself.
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

describe("a list that is narrowed", () => {
  it("binds one parameter for each filter, to the list and to the count alike", () => {
    const source = postgres([
      field("status", { kind: "string" }),
      field("gift", { kind: "boolean" }),
    ]);
    const where = [
      'where ($1::text is null or "status" = $1) and ($2::boolean is null or "gift" = $2)',
      // What the text contains after every filter: `listWhere`'s, whose own
      // tests say why it is `strpos` over A to Z folded.
      `($3::text is null or strpos(translate("status", 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), translate($3::text, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')) > 0)`,
    ].join(" and ");

    // The filters first, so that the count takes the same parameters under
    // the same numbers; the page after them, on the far side of the order, and
    // last the place the list is read on from, which the count does not take.
    expect(source).toContain(`from "orders"\n${where} and\n  "#,\n            $after,`);
    expect(source).toContain('$order,\n            r#"\nlimit $4 offset $5"#');
    expect(source).toContain(`const LIST: &str = listed!(r#"${following(6)}"#, r#""id""#);`);
    expect(source).toContain(`select count(*) from "orders" ${where}`);
    expect(source.match(/\.bind\(query\.filter\.status\.as_deref\(\)\)/g)).toHaveLength(2);
    expect(source.match(/\.bind\(query\.filter\.gift\)/g)).toHaveLength(2);
    // The asked text as the `&str` it is read through, last of all.
    expect(source).toContain(
      ".bind(query.filter.gift)\n.bind(query.contains.status.as_deref())\n.bind(i64::try_from(query.limit)",
    );
    // The place after the page, to the list alone: as JSON, with the key put in
    // under the name the record has it by, and null where there is no place.
    expect(source).toContain(
      [
        "let from = query.after.map(|place| {",
        "let mut held = place.held;",
        "",
        'held.insert("id".to_string(), serde_json::Value::from(place.key));',
        "Json(held)",
        "});",
      ].join("\n"),
    );
    expect(source).toContain(
      ".bind(i64::try_from(query.offset).unwrap_or(i64::MAX))\n.bind(from)\n.fetch_all(&self.pool)",
    );
    expect(source.match(/\.bind\(from\)/g)).toHaveLength(1);
    // A page from a repository says nothing of the one after it: the handlers do.
    expect(source).toContain("next: None,");
    expect(source).toContain("which no index serves: it reads every row the other tests");
  });

  it("answers a page with no `next` to leave empty where the list has no cursor", () => {
    // A key of text with no maximum: no order has a cursor, so the page
    // struct has no such member, and naming one here would not compile.
    const keyed = postgres([field("slug", text), field("total", whole)], { key: "slug" });

    expect(keyed).toContain("total: usize::try_from(total).unwrap_or_default(),\n})");
    expect(keyed).not.toContain("next: None,");
    // It reads on from a place all the same, for code that calls it.
    expect(keyed).toContain(".bind(from)");
  });

  it("binds nothing more where no field narrows the list", () => {
    const source = postgres([field("lines", { kind: "array", of: text })]);

    // The place all the same: a list nothing narrows is read on from one too.
    expect(source).toContain('from "orders"\nwhere\n  "#,\n            $after,');
    expect(source).toContain('r#"\nlimit $1 offset $2"#');
    expect(source).toContain(`const LIST: &str = listed!(r#"${following(3)}"#, r#""id""#);`);
    expect(source).toContain("sqlx::query_scalar(COUNT).fetch_one(&self.pool).await?;");
    expect(source).not.toContain("query.filter");
    expect(source).not.toContain("query.ranges");
  });
});

describe("a list that is narrowed to a range", () => {
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const source = postgres([
    field("status", text),
    field("lineCount", whole),
    field("price", { kind: "number", integer: false }),
    field("dueOn", day, { optional: true }),
    field("createdAt", instant, { readOnly: true }),
  ]);
  // `listWhere` in @formationjs/db-postgres, whose own tests say why each
  // term is what it is: the clause the TypeScript repository runs.
  const where = [
    'where ($1::text is null or "status" = $1)',
    '($2::bigint is null or "line_count" = $2)',
    '($3::bigint is null or "line_count" >= $3::bigint)',
    '($4::bigint is null or "line_count" <= $4::bigint)',
    '($5::double precision is null or "price" >= $5::double precision)',
    '($6::double precision is null or "price" <= $6::double precision)',
    '($7::date is null or "due_on" >= $7::date)',
    '($8::date is null or "due_on" <= $8::date)',
    `($9::timestamptz is null or date_trunc('milliseconds', "created_at") >= date_trunc('milliseconds', $9::timestamptz))`,
    `($10::timestamptz is null or date_trunc('milliseconds', "created_at") <= date_trunc('milliseconds', $10::timestamptz))`,
    `($11::text is null or strpos(translate("status", 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), translate($11::text, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')) > 0)`,
  ].join(" and ");

  it("takes two parameters for each range after the filters', and the page after them all", () => {
    expect(source).toContain(`from "orders"\n${where} and\n  "#,`);
    expect(source).toContain('r#"\nlimit $12 offset $13"#');
    expect(source).toContain(`select count(*) from "orders" ${where}`);
  });

  it("binds the two ends of each range in that order, to the list and to the count alike", () => {
    const binds = [
      ".bind(query.filter.status.as_deref())",
      ".bind(query.filter.line_count)",
      ".bind(query.ranges.line_count.from)",
      ".bind(query.ranges.line_count.to)",
      ".bind(query.ranges.price.from)",
      ".bind(query.ranges.price.to)",
      // A day and a point in time as the text they are held as: the
      // statement casts each to its column's type.
      ".bind(query.ranges.due_on.from.as_deref())",
      ".bind(query.ranges.due_on.to.as_deref())",
      // The server's own stamp, by the name the record has it by.
      ".bind(query.ranges.created_at.from.as_deref())",
      ".bind(query.ranges.created_at.to.as_deref())",
      ".bind(query.contains.status.as_deref())",
    ].join("\n");

    expect(source).toContain(
      `sqlx::query_scalar(listing(query.sort))\n${binds}\n.bind(i64::try_from(query.limit).unwrap_or(i64::MAX))`,
    );
    expect(source).toContain(`sqlx::query_scalar(COUNT)\n${binds}\n.fetch_one(&self.pool)`);
  });

  it("binds the ranges alone where no field is a filter", () => {
    const only = postgres([field("price", { kind: "number", integer: false })]);

    expect(only).toContain('r#"\nlimit $3 offset $4"#');
    expect(only.match(/\.bind\(query\.ranges\.price\.from\)/g)).toHaveLength(2);
    expect(only.match(/\.bind\(query\.ranges\.price\.to\)/g)).toHaveLength(2);
    expect(only).not.toContain("query.filter");
  });
});

describe("a list in the order it is asked for", () => {
  // Whether the orders *are the ones the in-memory repository gives* is asked
  // of a Postgres server, where there is one (examples/golden-rust). What
  // follows `order by` is `sortOrders` in @formationjs/db-postgres, whose own
  // tests hold it to its rules; these are what this module does with it.
  const source = postgres([
    field("status", text),
    field("lineCount", whole, { optional: true }),
    field("placedAt", instant),
    field("tags", { kind: "array", of: text }),
  ]);

  it("writes the statement once, and joins each order to it where the program is compiled", () => {
    expect(source).toContain(
      [
        "macro_rules! listed {",
        "    ($after:literal, $order:literal) => {",
        "        concat!(",
      ].join("\n"),
    );
    // The long part is in the macro and nowhere else: eight orders and the
    // list's own, and one statement's worth of text. An order brings two
    // pieces: what follows `order by`, and before it the rows that follow a
    // place in that order.
    expect(source).toContain(
      ["            $after,", '            "\\norder by ",', "            $order,"].join("\n"),
    );
    expect(source.match(/order by ",\n/g)).toHaveLength(1);
    expect(source.match(/\nlimit \$/g)).toHaveLength(1);
    expect(source.match(/listed!\(r#"/g)).toHaveLength(9);
    expect(source).toContain("sqlx::query_scalar(listing(query.sort))");
    // The count is of the same records whatever order they are in.
    expect(source).toContain("let total: i64 = sqlx::query_scalar(COUNT)");
  });

  it("picks the statement by a match with an arm for every field, both ways", () => {
    const status = '"status" collate "C"';
    const statusHeld = `${placed(10, "status", "text")} collate "C"`;
    const countHeld = placed(10, "lineCount", "double precision");
    const moment = `date_trunc('milliseconds', "placed_at")`;
    const momentHeld = `date_trunc('milliseconds', ${placed(10, "placedAt", "timestamptz")})`;

    expect(source).toContain(
      [
        "fn listing(sort: Option<OrderSort>) -> &'static str {",
        "let Some(OrderSort { by, descending }) = sort else {",
        "return LIST;",
        "};",
        "",
        "match (by, descending) {",
        // Each with the rows that follow a place in it: the comparison turned
        // round with the order, and the key smallest first both ways.
        `(OrderSortBy::Id, false) => listed!(r#"${following(10)}"#, r#""id""#),`,
        `(OrderSortBy::Id, true) => listed!(r#"${following(10, "<")}"#, r#""id" desc"#),`,
        `(OrderSortBy::Status, false) => listed!(r#"${following(10, ">", status, statusHeld)}"#, r#""status" collate "C", "id""#),`,
        `(OrderSortBy::Status, true) => listed!(r#"${following(10, "<", status, statusHeld)}"#, r#""status" collate "C" desc, "id""#),`,
        `(OrderSortBy::LineCount, false) => listed!(r#"${followingBlanks(10, ">", '"line_count"', countHeld)}"#, r#""line_count" nulls last, "id""#),`,
        `(OrderSortBy::LineCount, true) => listed!(r#"${followingBlanks(10, "<", '"line_count"', countHeld)}"#, r#""line_count" desc nulls last, "id""#),`,
        `(OrderSortBy::PlacedAt, false) => listed!(r#"${following(10, ">", moment, momentHeld)}"#, r#"date_trunc('milliseconds', "placed_at"), "id""#),`,
        `(OrderSortBy::PlacedAt, true) => listed!(r#"${following(10, "<", moment, momentHeld)}"#, r#"date_trunc('milliseconds', "placed_at") desc, "id""#),`,
        // No arm that takes whatever is left: a field the repository's enum
        // gains and this does not is then a program that does not compile.
        "}",
        "}",
      ].join("\n"),
    );
    expect(source).toContain(
      "OrderRepository, OrderRevised, OrderSort, OrderSortBy, OrderStorageError};",
    );
  });

  it("keeps the list's own order for when none is asked for", () => {
    const stamped = postgres([
      field("status", text),
      field("createdAt", instant, { readOnly: true }),
    ]);

    // Oldest first, to the millisecond as a record shows it, and by the stored
    // column: it is `listOrder` in `@formationjs/db-postgres`, the clause the
    // TypeScript repository runs, so the two list one schema alike.
    // And what follows a place in it is what follows one in a sort by the
    // stamp, smallest first: `listAfter`, from the same pieces.
    const moment = `date_trunc('milliseconds', "created_at")`;
    // The seventh parameter: after the filter, the two ends of the stamp's
    // range, what the text contains, and the page's two.
    const after = following(
      7,
      ">",
      moment,
      `date_trunc('milliseconds', ${placed(7, "createdAt", "timestamptz")})`,
    );

    expect(stamped).toContain(`const LIST: &str = listed!(r#"${after}"#, r#"${moment}, "id""#);`);
    expect(stamped).toContain(
      `(OrderSortBy::CreatedAt, false) => listed!(r#"${after}"#, r#"${moment}, "id""#),`,
    );
  });

  it("closes each piece of a statement with as many # as that piece needs", () => {
    const awkward = postgres([field('a"#b', whole)], { operations: ["list"] });

    // The name is in the select, as SQL text. The column it orders by is not
    // called that, and the page holds no name at all.
    expect(awkward).toContain('            r##"select jsonb_build_object(');
    expect(awkward).toContain('<= $3::bigint) and\n  "##,');
    // After the filter by it and the two ends of its range.
    expect(awkward).toContain('            r#"\nlimit $4 offset $5"#');
    // The name is in what follows a place too, as the member of the place it
    // is read from, and that piece is closed as it needs.
    const held = placed(6, 'a"#b', "double precision");

    expect(awkward).toContain(
      `(OrderSortBy::AB, true) => listed!(r##"${following(6, "<", '"a_b"', held)}"##, r#""a_b" desc, "id""#),`,
    );
  });

  it("has none of it where nothing is listed", () => {
    const unlisted = postgres([field("status", text)], { operations: ["read", "create"] });

    expect(unlisted).not.toContain("macro_rules!");
    expect(unlisted).not.toContain("fn listing");
    expect(unlisted).not.toContain("Sort");
  });
});

describe("a revise in Postgres", () => {
  const status = field("status", { kind: "string" });
  /** What a source says from one text to the next after it. */
  const between = (source: string, from: string, to: string): string => {
    const start = source.indexOf(from);

    expect(start).toBeGreaterThan(-1);
    expect(source.indexOf(to, start)).toBeGreaterThan(start);

    return source.slice(start, source.indexOf(to, start));
  };

  it("locks the row it reads for all but its key, until it has written over it", () => {
    const source = postgres([status]);

    expect(between(source, "const HELD_TO_REVISE: &str", "#;")).toMatch(
      /where "id" = \$1::uuid\nfor no key update"$/,
    );
    expect(source).toContain("let mut transaction = self.pool.begin().await?;");
    expect(source).toContain("match self.held(HELD_TO_REVISE, key.clone()).await {");
    expect(between(source, "async fn written", "\n}\n")).toContain(
      [".fetch_optional(&mut *transaction)", ".await?;", "", "transaction.commit().await?;"].join(
        "\n",
      ),
    );
  });

  it("locks the row a remove is asked about, and its key, until it is removed, with no update at all", () => {
    const source = postgres([status], { operations: ["delete"] });

    // Each lock is declared by what takes it, and by nothing else: Rust reports
    // a constant nothing reads.
    expect(between(source, "const HELD_TO_REMOVE: &str", "#;")).toMatch(
      /where "id" = \$1::uuid\nfor update"$/,
    );
    expect(source).not.toContain("HELD_TO_REVISE");
    expect(postgres([status], { operations: ["update"] })).not.toContain("HELD_TO_REMOVE");
    expect(source).toContain("let parted = parting(&current);");
    expect(source).toContain("Err(refusal) => Ok(OrderRemoved::Refused(refusal)),");
    // In the transaction the row was read in, so that what was shown is what goes.
    expect(between(source, "async fn removed", "\n}\n")).toContain(
      [
        "let _removed: Option<i32> = sqlx::query_scalar(REMOVE)",
        ".bind(&key)",
        ".fetch_optional(&mut *transaction)",
      ].join("\n"),
    );
  });

  it("makes a write the database ended again, twice at most, and no other", () => {
    const again = [
      "match answered {",
      "Err(error) if left > 0 && ended(&error) => left -= 1,",
      "answered => return answered,",
      "}",
    ].join("\n");
    const source = postgres([status]);

    expect(source).toContain("const AGAIN: usize = 2;");
    expect(between(source, "fn ended(", "\n}\n")).toContain(
      `.is_some_and(|code| code == "40P01" || code == "40001")`,
    );
    // A revise, and a remove that is asked first. The remove that is not asks for
    // no other row where nothing points at the record.
    expect(source.split(again)).toHaveLength(3);
    expect(between(source, "async fn revise<", again)).toContain("let mut left = AGAIN;");
    expect(between(source, "async fn remove_if<", again)).toContain("let mut left = AGAIN;");
    // A file of records waits for the keys another file has written, and is
    // stored again for that as for a key that was taken.
    expect(source).toContain(`["23505", "23503", "40P01", "40001"].contains(&code.as_ref())`);
  });

  it("has no lock to take without an update", () => {
    const source = postgres([status], { operations: ["list", "read", "create"] });

    expect(source).not.toContain("for update");
    expect(source).not.toContain("for no key update");
    expect(source).not.toContain("transaction");
    expect(source).not.toContain("fn ended");
  });
});

describe("a statement as a literal", () => {
  const at = (point: number): string => String.fromCodePoint(point);

  it("is a raw string, which SQL reads in as it is", () => {
    const source = postgres([field("status", text)]);

    // A list's statement is put together by a macro, from pieces that are
    // each a literal: the long one, and the order it is in.
    expect(source).toContain('            r#"select jsonb_build_object(\n  \'id\', "id",');
    expect(source).toContain('const LIST: &str = listed!(r#"');
    expect(source).toContain('const COUNT: &str = r#"select count(*)');
    expect(source).not.toMatch(/(concat!\(\n\s+|listed!\(|&str = )"/);
  });

  it("is an ordinary string where a property's name is text a raw one cannot hold", () => {
    // A raw string may not hold a carriage return on its own, and drops one
    // before a newline without a word: the statement would not be the one
    // the table was made for.
    const returned = postgres([field("a\rb", text)]);

    // The piece of the list's statement that names the property, in the macro
    // that joins it to an order: `concat!` takes the two kinds together.
    expect(returned).toContain(
      '            "select jsonb_build_object(\\n  \'id\', \\"id\\",\\n  \'a\\rb\', \\"a_b\\"\\n)',
    );
    expect(returned).not.toContain("\r");
    // An order names a column, and a column's name is made of plain letters.
    expect(returned).toContain('const LIST: &str = listed!(r#"');
    // A statement with no such name in it is still written to be read.
    expect(returned).toContain('const REMOVE: &str = r#"delete from "orders"');

    // Rust refuses a literal that turns its own text round, raw or not.
    const turned = postgres([field(`a${at(0x202e)}b`, text)]);

    expect(turned).toContain("'a\\u{202e}b', \\\"a_b\\\"");
    expect(turned).not.toContain(at(0x202e));
  });

  it("is not written at all for a property named with half a surrogate pair", () => {
    // No column could be read back under that name by a Rust service, and one
    // read under U+FFFD in its place would be another property's.
    expect(postgres([field(`a${String.fromCharCode(0xd83d)}b`, text)])).toBe("");
  });
});

describe("the statement that stores a file of records", () => {
  const targetOf = (plural: string): ReferenceTarget => {
    const outcome = resourceFromForm(
      { name: "Shelf", fields: [field("code", text)], diagnostics: [] },
      { key: "code", plural },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return referenceTarget(outcome.value);
  };

  /** The statement, out of the raw string that holds it. */
  const createAll = (source: string): string =>
    /const CREATE_ALL: &str = r#"([^]*?)"#;/.exec(source)?.[1] ?? "";

  /** What it names its steps, in the order it takes them. */
  const steps = (statement: string): readonly string[] =>
    [...statement.matchAll(/(?:^with |^)("[a-z_]+") as \(/gm)].map((match) => match[1] ?? "");

  it("takes each value out of the row it was sent in by its own name, a `$1` in it and all", () => {
    // The statement's parameter was written and then replaced by the row
    // each value is read from, and a `$1` in a property's name, which is
    // the name's text, was replaced with it.
    const statement = createAll(
      postgres([field("price$1", text), field("cost$12", whole)], { key: "price$1" }),
    );

    expect(statement).toContain(`("sent"."value"->>'price$1')::text`);
    expect(statement).toContain(`("sent"."value"->>'cost$12')::bigint`);
    expect(statement).not.toContain(`'price"sent"`);
  });

  it("names its steps sent, refused and stored where no table it reads is called that", () => {
    const statement = createAll(postgres([field("code", text)], { key: "code" }));

    expect(steps(statement)).toEqual(['"sent"', '"refused"', '"stored"']);
    expect(statement).toContain(
      `case when exists (select from "orders" as "held" where "held"."code" = ("sent"."value"->>'code')::text) then array['taken', null] when row_number() over (partition by ("sent"."value"->>'code')::text order by "sent"."at") > 1 then array['repeated', null] end as "found" from "sent") as "asked" where "found" is not null`,
    );
  });

  it.each(["sent", "refused", "stored"])(
    "gives a step another name where the resource's own table is called %s",
    (plural) => {
      // `with "sent" as (...)` and then `from "sent" as "held"`: to Postgres the
      // second is the first, and every key in a file was taken by the file.
      const statement = createAll(postgres([field("code", text)], { key: "code", plural }));

      expect(steps(statement)).toEqual(
        ["sent", "refused", "stored"].map((step) => (step === plural ? `"${step}_"` : `"${step}"`)),
      );
      expect(statement).toContain(`(select from "${plural}" as "held" where`);
      expect(statement).toContain(`insert into "${plural}" (`);
      // And nothing of the statement still goes by the name the table has, but
      // what reads or writes the table.
      expect(
        statement
          .replaceAll(`from "${plural}" as "held"`, "")
          .replaceAll(`insert into "${plural}" (`, "")
          // What it answers with is a column, and is `"refused"` whatever a table is called.
          .replace(/ as "refused"$/, ""),
      ).not.toContain(`"${plural}"`);
    },
  );

  it.each(["sent", "refused", "stored"])(
    "gives a step another name where a field points at a table called %s",
    (plural) => {
      const statement = createAll(
        postgres([field("shelf", text, { references: { resource: "Shelf" } })], {
          others: [targetOf(plural)],
        }),
      );

      expect(steps(statement)).toEqual(
        ["sent", "refused", "stored"].map((step) => (step === plural ? `"${step}_"` : `"${step}"`)),
      );
      expect(statement).toContain(
        `and not exists (select from "${plural}" as "held" where "held"."code" = (${plural === "sent" ? '"sent_"' : '"sent"'}."value"->>'shelf')::text) then array['dangling', 'shelf']`,
      );
    },
  );

  it("reads why a record was refused apart from the field, so that a field may be called anything", () => {
    // One text for both was two `"taken"` arms in one `match` here: an
    // unreachable pattern, which the crate's `#![deny(warnings)]` refuses.
    const source = postgres(
      [
        field("code", text),
        field("taken", text, { references: { resource: "Shelf" } }),
        field("repeated", text, { references: { resource: "Shelf" } }),
        field("dangling", text, { references: { resource: "Shelf" } }),
      ],
      { key: "code", others: [targetOf("shelves")] },
    );
    const from = source.indexOf(".filter_map(|(index, why, field)|");
    const arms = source.slice(from, source.indexOf(".collect(),", from)).split("\n");

    expect(arms).toEqual([
      ".filter_map(|(index, why, field)| match (why.as_str(), field.as_deref()) {",
      '("taken", _) => Some(OrderImportRefusal::Taken(index)),',
      '("repeated", _) => Some(OrderImportRefusal::Repeated(index)),',
      '("dangling", Some("taken")) => Some(OrderImportRefusal::Dangling(index, OrderReference::Taken)),',
      '("dangling", Some("repeated")) => Some(OrderImportRefusal::Dangling(index, OrderReference::Repeated)),',
      '("dangling", Some("dangling")) => Some(OrderImportRefusal::Dangling(index, OrderReference::Dangling)),',
      "_ => None,",
      "})",
      "",
    ]);
    // No pattern is there twice, whatever the fields are called.
    expect(new Set(arms).size).toBe(arms.length);
    expect(source).toContain(
      "let row: Result<(i64, Json<Vec<(usize, String, Option<String>)>>), sqlx::Error> = sqlx::query_as(CREATE_ALL)",
    );
    expect(createAll(source)).toContain(
      `(select coalesce(jsonb_agg(jsonb_build_array("index", "why", "field") order by "index"), '[]'::jsonb) from "refused") as "refused"`,
    );
  });
});
