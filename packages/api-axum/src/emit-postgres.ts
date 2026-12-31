import { article } from "@formationjs/core";
import type { MappedColumn } from "@formationjs/db-postgres";
import {
  IMPORT_REFUSALS,
  constraintsFrom,
  createAllNames,
  foreignKeyFields,
  ident,
  isKey,
  listAfter,
  listOrder,
  listWhere,
  listWhereBefore,
  mappedColumns,
  narrowingParameters,
  pointingColumns,
  recordJson,
  sentValue,
  sortOrders,
  stampExpression,
  tableName,
} from "@formationjs/db-postgres";
import type { Operation, Resource } from "@formationjs/resource";
import {
  containsFields,
  fieldName,
  filterFields,
  inputFields,
  rangeFields,
  supports,
} from "@formationjs/resource";

import type { ModelPlan } from "./emit-model.js";
import { readsBody } from "./emit-model.js";
import { followNames, followPostgresMethod, followed } from "./emit-follow.js";
import { addressesOne, conflicts } from "./emit-handlers.js";
import { refusesImport } from "./emit-import.js";
import { pageNext } from "./emit-repository.js";
import type { RustNames } from "./names.js";
import { referenceVariants, sortVariants } from "./names.js";
import { dangles, pinned, updateDangles } from "./references.js";
import { docLines, firstOf, isUnseen, rustString } from "./rust.js";

/**
 * The Postgres module: the repository trait, implemented on the table
 * `table.sql` creates, with sqlx.
 *
 * There is very little Rust in it, on purpose. A record crosses between a
 * table and a struct in two directions, and both crossings are made in SQL.
 *
 * - **Out of the table**, a statement selects one JSON document per row,
 *   built with the expressions the TypeScript repository selects with
 *   (`recordExpression` in `@formationjs/db-postgres`): a date as the text a
 *   record holds it as, a number as a number. The struct is read from that
 *   document by the same `serde` attributes that write it to a response, so
 *   what Postgres hands back is, by construction, the body a client is sent.
 * - **Into the table**, the input is bound once, as the JSON it serializes
 *   to, and the statement takes each column's value out of it with the cast
 *   that column's type asks for.
 *
 * The alternative is a typed bind and a typed decode per column, which is
 * what sqlx's own macros do. It would mean a second mapping from the schema
 * to Rust types (uuid, timestamps, arrays, each behind a feature flag) beside
 * the one the model already is, and a second place for a date to be spelled.
 * Here Postgres does the conversions, and it is the same Postgres, doing the
 * same conversions, whichever language asked.
 *
 * sqlx takes a statement as a `&'static str` and refuses one built at run
 * time, so every statement is written out whole. A list has one for its own
 * order and one for each order it can be asked for, and the one that runs is
 * picked from those by a `match`. They differ only in what follows
 * `order by`, so the rest is written once, in a macro that joins it to an
 * order where the program is compiled: the statements are as fixed as if
 * each had been written out, and the long part cannot differ between two.
 *
 * What follows `order by` is not decided here. It is `sortOrders` in
 * `@formationjs/db-postgres`, the clause the TypeScript repository runs, so a
 * rule about order (which collation, where the blanks go, what breaks a tie)
 * has one place to be right or wrong in.
 */

/** The module's name, and its file's, beside the others in a resource's folder. */
export const POSTGRES_MODULE = "postgres";

const literal = (text: string): string => `'${text.replace(/'/g, "''")}'`;

/**
 * SQL as a Rust raw string, with as many `#` as it takes for nothing inside
 * to end it. SQL is full of double quotes, and escaping each would leave a
 * statement nobody could read or paste into a console.
 */
const rawString = (sql: string): string => {
  const hashes = "#".repeat(hashesFor(sql));

  return `r${hashes}"${sql}"${hashes}`;
};

const hashesFor = (sql: string): number =>
  1 + Math.max(0, ...[...sql.matchAll(/"(#*)/g)].map((match) => (match[1] ?? "").length));

/** The most `#` Rust reads around a raw string. */
const MOST_HASHES = 255;

/**
 * Whether a statement holds a character that cannot stand in Rust source as
 * itself. A statement is the generator's own words and a schema's names, and
 * a name is whatever JSON allows: a carriage return, which a raw string may
 * not hold alone and silently drops before a newline; a character that
 * changes the direction of the text, which Rust refuses in any literal; half
 * a surrogate pair, which no Rust text holds. And the reason the last two are
 * refused holds for whatever else cannot be seen. So: any control, format or
 * separator character but the space and the newline a statement is laid out
 * with, which is the line `rustString` and the description's text draw
 * (`jsonText` in `emit-openapi.ts`).
 */
const holdsUnseen = (sql: string): boolean =>
  [...sql].some((character) => character !== "\n" && isUnseen(character));

/**
 * A statement as the literal that holds it. Raw wherever raw can hold it,
 * which is every schema anybody means to write. A raw string has no escapes,
 * so a statement it cannot hold is written as an ordinary one, with every
 * such character spelled out. That statement is one long line nobody would
 * paste anywhere, and it is the same statement: the alternative is a module
 * that does not compile, for a name the table itself was made with.
 */
const sqlLiteral = (sql: string): string =>
  holdsUnseen(sql) || hashesFor(sql) > MOST_HASHES ? rustString(sql) : rawString(sql);

/** The key as a statement's first parameter. Text is what is bound, so a uuid column is told so. */
const keyParameter = (resource: Resource): string =>
  resource.key.type === "uuid" ? "$1::uuid" : "$1";

type Statements = Readonly<{
  /**
   * The list's statement but for what depends on its order: what comes before
   * the test for the rows that follow a place, and what comes after what
   * follows `order by`.
   */
  listed: Readonly<{ before: string; after: string }>;
  /** What follows `order by` where no order was asked for. */
  listOrder: string;
  /** The test for the rows that follow a place in that order. */
  listAfter: string;
  /**
   * What follows it for each order that can be asked for: every sortable
   * field, both ways. Typed as what `sortOrders` returns, whose own type the
   * package does not export.
   */
  sorted: ReturnType<typeof sortOrders>;
  count: string;
  read: string;
  create: string;
  /** Whether the create takes anything from the input. Where a client sends nothing, it does not. */
  createBinds: boolean;
  /** Absent where a replace has nothing to set, and is then a read. */
  update: string | undefined;
  /** Whether the update takes anything from the input, or only stamps the record. */
  updateBinds: boolean;
  remove: string;
}>;

const statementsFor = (resource: Resource): Statements => {
  const columns = mappedColumns(resource);
  const table = ident(tableName(resource));
  const record = recordJson(columns);
  const keyColumn = ident(columns.find((mapped) => isKey(resource, mapped))?.column.name ?? "id");
  const key = keyParameter(resource);
  const writable = inputFields(resource).map(fieldName);
  const written = columns.filter((mapped) => writable.includes(mapped.column.field));
  const replaced = written.filter((mapped) => !isKey(resource, mapped));
  const assignments = [
    ...replaced.map((mapped) => `${ident(mapped.column.name)} = ${sentValue(mapped, "$2")}`),
    ...columns
      .filter((mapped) => mapped.role === "updated-at")
      .map((mapped) => `${ident(mapped.column.name)} = ${stampExpression(mapped)}`),
  ];
  const fromRow = (statement: readonly string[]): string =>
    [
      `with "row" as (`,
      ...statement.map((line) => `  ${line}`),
      ")",
      `select ${record}`,
      `from "row"`,
    ].join("\n");

  return {
    listed: {
      // Up to the last test of its `where`, which is where the list is read
      // on from and is the order's to say (`listAfter`, `sortOrders`).
      before: `select ${record}\nfrom ${table}${listWhereBefore(resource, columns).replace(/^ /, "\n")}\n  `,
      // What narrows the list comes first, so that the statement that counts
      // takes the same parameters under the same numbers.
      after: `\nlimit $${narrowingParameters(resource) + 1} offset $${narrowingParameters(resource) + 2}`,
    },
    listOrder: listOrder(resource, columns),
    listAfter: listAfter(resource, columns),
    sorted: sortOrders(resource, columns),
    count: `select count(*) from ${table}${listWhere(resource, columns)}`,
    read: `select ${record}\nfrom ${table}\nwhere ${keyColumn} = ${key}`,
    create: fromRow([
      ...(written.length === 0
        ? [`insert into ${table} default values`]
        : [
            `insert into ${table} (${written.map((mapped) => ident(mapped.column.name)).join(", ")})`,
            "values (",
            ...written.map(
              (mapped, index) =>
                `  ${sentValue(mapped, "$1")}${index === written.length - 1 ? "" : ","}`,
            ),
            ")",
          ]),
      ...(resource.key.mintedBy === "client" ? [`on conflict (${keyColumn}) do nothing`] : []),
      "returning *",
    ]),
    createBinds: written.length > 0,
    updateBinds: replaced.length > 0,
    update:
      assignments.length === 0
        ? undefined
        : fromRow([
            `update ${table}`,
            "set",
            ...assignments.map(
              (assignment, index) =>
                `  ${assignment}${index === assignments.length - 1 ? "" : ","}`,
            ),
            `where ${keyColumn} = ${key}`,
            "returning *",
          ]),
    remove: `delete from ${table} where ${keyColumn} = ${key} returning 1`,
  };
};

/**
 * The one statement that stores a file of records: every one of them, or
 * none. One statement, so that it needs no transaction and is all or nothing
 * by itself; the TypeScript repository runs its twin (`createAllSql` in
 * `@formationjs/db-postgres`), which differs in how a value is taken out of
 * what was sent: each column out of the record's JSON as a create takes it.
 *
 * Each record is asked, in order, what would refuse it: a key the client
 * mints that is held already, or by a record before it in the file; a field
 * that names a record there is not, unless it is the record itself. Only where
 * none is refused is any stored, in the order of the file. It answers with how
 * many, and with what was refused, each as its place in the file, why
 * (`IMPORT_REFUSALS`) and the field where it is a field's doing.
 *
 * Why and the field are a value each. As one text, a kind or else a field's
 * name, a field called `taken` was a second `"taken"` arm in the `match`
 * that reads the answer, which a crate that denies warnings does not compile.
 *
 * What the statement calls its own steps is `createAllNames`, which the
 * TypeScript statement goes by too: `"sent"` unless a table it reads is
 * called that, since to Postgres the step would then be that table.
 */
const createAllStatement = (resource: Resource): string => {
  const columns = mappedColumns(resource);
  const table = ident(tableName(resource));
  const keyMapped = columns.find((mapped) => isKey(resource, mapped));
  const keyColumn = ident(keyMapped?.column.name ?? "id");
  const writable = inputFields(resource).map(fieldName);
  const written = columns.filter((mapped) => writable.includes(mapped.column.field));
  const { sent, refused, stored } = createAllNames(resource);
  const from = (mapped: MappedColumn): string => sentValue(mapped, `${sent}."value"`);
  const refusal = (kind: keyof typeof IMPORT_REFUSALS, field?: string): string =>
    `array[${literal(IMPORT_REFUSALS[kind])}, ${field === undefined ? "null" : literal(field)}]`;
  const client = resource.key.mintedBy === "client" && keyMapped !== undefined;
  const sentKey = client && keyMapped !== undefined ? from(keyMapped) : "";
  const pointing = pointingColumns(resource).filter((entry) =>
    resource.references.some((reference) => reference.field === entry.field),
  );
  const reasons = [
    ...(client
      ? [
          `when exists (select from ${table} as "held" where "held".${keyColumn} = ${sentKey}) then ${refusal("taken")}`,
          `when row_number() over (partition by ${sentKey} order by ${sent}."at") > 1 then ${refusal("repeated")}`,
        ]
      : []),
    ...pointing.flatMap((entry) => {
      const mapped = columns.find((candidate) => candidate.column.name === entry.column);
      const own = client && entry.table === tableName(resource);

      return mapped === undefined
        ? []
        : [
            `when ${from(mapped)} is not null${own ? ` and ${from(mapped)} is distinct from ${sentKey}` : ""} and not exists (select from ${ident(entry.table)} as "held" where "held".${ident(entry.key)} = ${from(mapped)}) then ${refusal("dangling", entry.field)}`,
          ];
    }),
  ];

  return [
    `with ${sent} as (select "row"."at", "row"."value" from jsonb_array_elements($1::jsonb) with ordinality as "row"("value", "at")),`,
    reasons.length === 0
      ? `${refused} as (select 0 as "index", '' as "why", '' as "field" where false),`
      : // What a `case` answers is one value, so the kind and the field are an
        // array of two there, and a column each by the time they are read.
        `${refused} as (select "index", "found"[1] as "why", "found"[2] as "field" from (select ${sent}."at" - 1 as "index", case ${reasons.join(" ")} end as "found" from ${sent}) as "asked" where "found" is not null),`,
    written.length === 0
      ? `${stored} as (insert into ${table} select from ${sent} where not exists (select from ${refused}) returning 1)`
      : `${stored} as (insert into ${table} (${written.map((mapped) => ident(mapped.column.name)).join(", ")}) select ${written.map(from).join(", ")} from ${sent} where not exists (select from ${refused}) order by "at" returning 1)`,
    `select (select count(*) from ${stored}) as "created", (select coalesce(jsonb_agg(jsonb_build_array("index", "why", "field") order by "index"), '[]'::jsonb) from ${refused}) as "refused"`,
  ].join("\n");
};

/**
 * Storing a file of records: the one statement, asked again where a write of
 * somebody else's came between what it asked and what it stored, and the
 * table refused the statement whole (a key taken, a record pointed at gone).
 * So it is where the database ended it for that write's sake: two files with
 * the same keys, one the other way round, each wait for the other's row.
 * Nothing was stored then, and asked again it finds what that write did.
 */
const createAllMethod = (resource: Resource, names: RustNames): readonly string[] => {
  const refuses = refusesImport(resource);
  const variants = referenceVariants(resource);

  return [
    "// The row it answers with is how many, and what was refused, as JSON.",
    "#[allow(clippy::type_complexity)]",
    `async fn create_all(&self, inputs: Vec<${names.input}>) -> Result<${refuses ? names.imported : "usize"}, ${names.storageError}> {`,
    "/// How many times the statement is run before a write that keeps coming",
    "/// between is passed on as the error it is.",
    "const ATTEMPTS: usize = 3;",
    "",
    "let mut attempt = 1;",
    "",
    "loop {",
    // Each refusal is its place in the file, why, and the field where it is a
    // field's doing: three values, so that no field's name is read as why.
    "let row: Result<(i64, Json<Vec<(usize, String, Option<String>)>>), sqlx::Error> = sqlx::query_as(CREATE_ALL)",
    ".bind(Json(&inputs))",
    ".fetch_one(&self.pool)",
    ".await;",
    "",
    "match row {",
    refuses ? "Ok((created, Json(refused))) => {" : "Ok((created, _)) => {",
    ...(refuses
      ? [
          "if refused.is_empty() {",
          `return Ok(${names.imported}::Created(usize::try_from(created).unwrap_or_default()));`,
          "}",
          "",
          `return Ok(${names.imported}::Refused(`,
          "refused",
          ".into_iter()",
          // Matched as the pair they are. A field is only looked at beside
          // the kind that has one, so one called `taken` is no second arm for
          // a key that is: that was an unreachable pattern, and no crate.
          ".filter_map(|(index, why, field)| match (why.as_str(), field.as_deref()) {",
          ...(resource.key.mintedBy === "client"
            ? [
                `(${rustString(IMPORT_REFUSALS.taken)}, _) => Some(${names.importRefusal}::Taken(index)),`,
                `(${rustString(IMPORT_REFUSALS.repeated)}, _) => Some(${names.importRefusal}::Repeated(index)),`,
              ]
            : []),
          ...(dangles(resource)
            ? variants.map(
                ({ field, variant }) =>
                  `(${rustString(IMPORT_REFUSALS.dangling)}, Some(${rustString(field)})) => Some(${names.importRefusal}::Dangling(index, ${names.reference}::${variant})),`,
              )
            : []),
          "_ => None,",
          "})",
          ".collect(),",
          "));",
        ]
      : ["return Ok(usize::try_from(created).unwrap_or_default());"]),
    "}",
    "Err(error)",
    "if attempt < ATTEMPTS",
    "&& error",
    ".as_database_error()",
    ".and_then(|refusal| refusal.code())",
    `.is_some_and(|code| ["23505", "23503", "40P01", "40001"].contains(&code.as_ref())) =>`,
    "{",
    "attempt += 1;",
    "}",
    "Err(error) => return Err(error.into()),",
    "}",
    "}",
    "}",
    "",
  ];
};

const constant = (name: string, sql: string): readonly string[] => [
  `const ${name}: &str = ${sqlLiteral(sql)};`,
  "",
];

/**
 * The statements a list runs, and the function that picks one.
 *
 * The arms of that function are every sortable field both ways, and Rust
 * holds them to it: a field added to the repository's enum with no arm here
 * does not compile. Each arm is a literal, so no statement can be reached
 * that is not one of these, whatever a request says.
 *
 * The orders are written into the arms and not each into a constant of its
 * own. A constant would need a name, two fields can fold to one name
 * (`x` descending beside a field called `xDescending`), and nothing would
 * read the names but the arms.
 */
const listing = (
  resource: Resource,
  names: RustNames,
  statements: Statements,
): readonly string[] => [
  "// A list's statement, whole but for what depends on the order it is in: what",
  "// follows `order by`, and before that the test for the rows that follow a place",
  "// in that order, which is where the list is read on from. A statement has to",
  "// be a `&'static str`, so each order a list can be in is joined to the rest",
  "// where the program is compiled. That takes a macro: `concat!` joins literals,",
  "// and a constant that holds one is not one.",
  "//",
  "// The place is one parameter, as JSON, the last, and null where the list is",
  "// read from its start. Each side of each comparison is what `order by`",
  "// compares, the place's put through the same expression as the column's, so a",
  "// page starts where the order says it does.",
  // Indented here: rustfmt leaves what a macro is defined as the way it finds
  // it. The statement's own lines are SQL inside a raw string, and stay at
  // the margin like every other statement's.
  //
  // Each piece is the literal that can hold it (`sqlLiteral`): a property's
  // name is in the first, and `concat!` joins a raw string to an ordinary one
  // as readily as two of a kind.
  "macro_rules! listed {",
  "    ($after:literal, $order:literal) => {",
  "        concat!(",
  `            ${sqlLiteral(statements.listed.before)},`,
  "            $after,",
  `            "\\norder by ",`,
  "            $order,",
  `            ${sqlLiteral(statements.listed.after)}`,
  "        )",
  "    };",
  "}",
  "",
  "// The list in its own order, which is the one it is in when none is asked for.",
  `const LIST: &str = listed!(${sqlLiteral(statements.listAfter)}, ${sqlLiteral(statements.listOrder)});`,
  "",
  ...constant("COUNT", statements.count),
  "/// The statement a list runs: its own, or the one for the order that was asked",
  "/// for. Each order it can be asked for is here, smallest first and then largest",
  "/// first: see the repository's sort type for the rules. Every one is a whole",
  "/// statement, made where the program is compiled, so that the statement that",
  "/// runs is picked from these and never put together from what a request said.",
  `fn listing(sort: Option<${names.sort}>) -> &'static str {`,
  `let Some(${names.sort} { by, descending }) = sort else {`,
  "return LIST;",
  "};",
  "",
  "match (by, descending) {",
  ...sortVariants(resource).flatMap(({ name, variant }) =>
    statements.sorted
      .filter((entry) => entry.name === name)
      .map(
        (entry) =>
          `(${names.sortBy}::${variant}, ${String(entry.descending)}) => listed!(${sqlLiteral(entry.after)}, ${sqlLiteral(entry.order)}),`,
      ),
  ),
  "}",
  "}",
  "",
];

/**
 * What reads, off an error sqlx hands back, which foreign key refused a
 * statement, and what turns that into the answer a repository gives: the
 * field of a write that names a record there is not, and what points at a
 * record that was to be removed. Each where a statement here can be refused
 * so.
 *
 * By the key's name, as the TypeScript repository reads it, and the names are
 * the ones the table and the migrations give the keys (`foreignKeyFields`,
 * `constraintsFrom` in `@formationjs/db-postgres`): the same SQL, whichever
 * language asks.
 */
const refusals = (resource: Resource, names: RustNames): readonly string[] => {
  const variants = referenceVariants(resource);
  const keys = foreignKeyFields(resource).flatMap((key) =>
    variants
      .filter((variant) => variant.field === key.field)
      .map((variant) => ({ name: key.name, variant: variant.variant })),
  );
  const held = resource.referencedBy.flatMap((referrer) =>
    constraintsFrom(referrer).map((name) => ({ name, referrer })),
  );

  return dangles(resource) || pinned(resource)
    ? [
        "/// The name of the foreign key that refused a statement, or `None` where the",
        "/// error is anything else. A database says which with a code and the key's",
        "/// name. `23503` is a key that no row has. A row that is still pointed at is",
        "/// `23001` from Postgres 18, and `23503` before it.",
        "fn refused_by(error: &sqlx::Error) -> Option<&str> {",
        "let sqlx::Error::Database(said) = error else {",
        "return None;",
        "};",
        "",
        `matches!(said.code().as_deref(), Some("23503" | "23001"))`,
        ".then(|| said.constraint())",
        ".flatten()",
        "}",
        "",
        ...(dangles(resource)
          ? [
              "/// This table's foreign keys, by name, and the field each is on.",
              `const FOREIGN_KEYS: [(&str, ${names.reference}); ${keys.length}] = [`,
              ...keys.map(
                ({ name, variant }) => `(${rustString(name)}, ${names.reference}::${variant}),`,
              ),
              "];",
              "",
              "/// A write that a foreign key of this table refused, as the field that names",
              "/// a record there is not, or went while this was writing. Anything else is",
              "/// passed on as it came.",
              `fn dangling(error: sqlx::Error) -> Result<${names.reference}, ${names.storageError}> {`,
              "let refused = refused_by(&error);",
              "let field = FOREIGN_KEYS",
              ".iter()",
              ".find(|(name, _)| refused == Some(*name))",
              ".map(|(_, field)| *field);",
              "",
              "field.ok_or_else(|| error.into())",
              "}",
              "",
            ]
          : []),
        ...(pinned(resource)
          ? [
              "/// The foreign keys that point at this table, by name, and what each is the",
              "/// key of. A field's key has one of two names, by whether another field of",
              "/// its table folds to the same column: both are here.",
              `const HELD_BY: [(&str, ${names.referrer}); ${held.length}] = [`,
              ...held.map(
                ({ name, referrer }) =>
                  `(${rustString(name)}, ${names.referrer} { resource: ${rustString(referrer.from.name)}, field: ${rustString(referrer.field)} }),`,
              ),
              "];",
              "",
              "/// A remove that a foreign key refused, as what points at the record: the row",
              "/// is still there. Anything else is passed on as it came.",
              `fn referenced(error: sqlx::Error) -> Result<${names.referrer}, ${names.storageError}> {`,
              "let refused = refused_by(&error);",
              "let by = HELD_BY",
              ".iter()",
              ".find(|(name, _)| refused == Some(*name))",
              ".map(|(_, by)| *by);",
              "",
              "by.ok_or_else(|| error.into())",
              "}",
              "",
            ]
          : []),
      ]
    : [];
};

/** Whether a replace has anything to set, and so a revise anything to hold a row for. */
const replaces = (resource: Resource, statements: Statements): boolean =>
  supports(resource, "update") && statements.update !== undefined;

/** What says that a write was ended for another's sake, and how often it is made again. */
const ended = (names: RustNames): readonly string[] => [
  "/// How often a write the database ended is made again before the error is passed on.",
  "const AGAIN: usize = 2;",
  "",
  "/// Whether the database ended a write for the sake of one beside it, and not for",
  "/// anything it said: `40P01`, each held a row the other waited for, or `40001`, it",
  "/// read what another had changed by then. Two removes of records that point at",
  "/// each other are the first. Nothing of the write was kept, so it is made again",
  "/// from its read, and is answered as if it had come second.",
  `fn ended(error: &${names.storageError}) -> bool {`,
  "error",
  ".downcast_ref::<sqlx::Error>()",
  ".and_then(sqlx::Error::as_database_error)",
  ".and_then(|said| said.code())",
  `.is_some_and(|code| code == "40P01" || code == "40001")`,
  "}",
  "",
];

/**
 * A write that is made again where the database ended it. `attempt` is the
 * statements that make it once, and leave what came of it in `answered`.
 *
 * In the method and not in a function that is handed the attempt: `change`
 * and `parting` would then be borrowed while the database is waited for, and
 * so have to be `Sync`, which the trait has not asked of anybody's.
 */
const triedAgain = (attempt: readonly string[]): readonly string[] => [
  "let mut left = AGAIN;",
  "",
  "loop {",
  ...attempt,
  "",
  "match answered {",
  "Err(error) if left > 0 && ended(&error) => left -= 1,",
  "answered => return answered,",
  "}",
  "}",
];

export const emitPostgres = (resource: Resource, names: RustNames, plan: ModelPlan): string => {
  const statements = statementsFor(resource);
  const error = names.storageError;
  const record = `Json<${names.record}>`;
  const reads =
    supports(resource, "read") || (supports(resource, "update") && statements.update === undefined);
  // A key is bound as what it is in Rust: text, or a whole number.
  const key = resource.key.type === "integer" ? "key" : "&key";
  // And handed to a step that may be taken again, so that there is one left.
  const again = resource.key.type === "integer" ? "key" : "key.clone()";
  const writes = readsBody(resource);
  // A statement is bound exactly the parameters it names: Postgres refuses one
  // too many. Where nothing of the input is written, it is not bound, and the
  // method says it does not read it.
  const createBinds = supports(resource, "create") && statements.createBinds;
  const updateBinds =
    supports(resource, "update") && statements.update !== undefined && statements.updateBinds;
  const boundInput = (binds: boolean): readonly string[] => (binds ? [".bind(Json(&input))"] : []);
  const taken = (binds: boolean): string => (binds ? "input" : "_input");
  const updated = updateDangles(resource) ? names.updated : `Option<${names.record}>`;
  const holds = replaces(resource, statements) || supports(resource, "delete");

  // Text is bound as the `&str` it is read through; the rest are `Copy`. The
  // filters first, then the two ends of each range, its least before its
  // most, then the text each `.contains` asks for: the order `listWhere`
  // numbers their parameters in.
  const narrowing = [
    ...filterFields(resource).map(({ name, kind }) => {
      const field = plan.input.find((entry) => entry.name === name)?.ident ?? name;

      // A uuid is held as text too, and the statement casts it to its column's type.
      return kind === "text" || kind === "uuid"
        ? `.bind(query.filter.${field}.as_deref())`
        : `.bind(query.filter.${field})`;
    }),
    ...rangeFields(resource).flatMap(({ name, kind }) => {
      const field = plan.record.find((entry) => entry.name === name)?.ident ?? name;
      // A day and a point in time are bound as the text they are held as, and
      // the statement casts each to its column's type.
      const read = kind === "date" || kind === "instant" ? ".as_deref()" : "";

      return ["from", "to"].map((end) => `.bind(query.ranges.${field}.${end}${read})`);
    }),
    ...containsFields(resource).map(({ name }) => {
      const field = plan.input.find((entry) => entry.name === name)?.ident ?? name;

      return `.bind(query.contains.${field}.as_deref())`;
    }),
  ];

  const methods: Readonly<Record<Operation, readonly string[]>> = {
    list: [
      `async fn list(&self, query: ${names.listQuery}) -> Result<${names.page}, ${error}> {`,
      ...(narrowing.length === 0
        ? []
        : [
            ...(rangeFields(resource).length === 0 && containsFields(resource).length === 0
              ? ["// One value for each filter, and none where the list is not narrowed by it:"]
              : containsFields(resource).length === 0
                ? [
                    "// One value for each filter and each end of a range, and none where the list",
                    "// is not narrowed by it:",
                  ]
                : [
                    "// One value for each filter, each end of a range and each `.contains`, and",
                    "// none where the list is not narrowed by it:",
                  ]),
            "// the statement is the same text whatever was asked.",
            ...(containsFields(resource).length === 0
              ? []
              : [
                  "// What a field contains is asked with `strpos` over text with A to Z folded",
                  "// (`translate`), which no index serves: it reads every row the other tests",
                  "// leave, and no index is written for it. One that would, a trigram index on",
                  "// the folded column, needs an extension this database may not have.",
                ]),
          ]),
      "// Where the list is read on from, as JSON, and null from its start: every",
      "// statement of the list takes it, whichever order it is in. The key goes in",
      "// under its own name, beside what the place holds. The total is of every row",
      "// the list has, wherever the page starts.",
      "let from = query.after.map(|place| {",
      "let mut held = place.held;",
      "",
      `held.insert(${rustString(resource.key.name)}.to_string(), serde_json::Value::from(place.key));`,
      "Json(held)",
      "});",
      `let items: Vec<${record}> = sqlx::query_scalar(listing(query.sort))`,
      ...narrowing,
      ".bind(i64::try_from(query.limit).unwrap_or(i64::MAX))",
      ".bind(i64::try_from(query.offset).unwrap_or(i64::MAX))",
      ".bind(from)",
      ".fetch_all(&self.pool)",
      ".await?;",
      ...(narrowing.length === 0
        ? ["let total: i64 = sqlx::query_scalar(COUNT).fetch_one(&self.pool).await?;"]
        : [
            "let total: i64 = sqlx::query_scalar(COUNT)",
            ...narrowing,
            ".fetch_one(&self.pool)",
            ".await?;",
          ]),
      "",
      `Ok(${names.page} {`,
      "items: items.into_iter().map(|Json(record)| record).collect(),",
      "total: usize::try_from(total).unwrap_or_default(),",
      ...pageNext(resource),
      "})",
      "}",
      "",
    ],
    read: [
      `async fn read(&self, key: ${names.key}) -> Result<Option<${names.record}>, ${error}> {`,
      `let row: Option<${record}> = sqlx::query_scalar(READ)`,
      `.bind(${key})`,
      ".fetch_optional(&self.pool)",
      ".await?;",
      "",
      "Ok(row.map(|Json(record)| record))",
      "}",
      "",
    ],
    create: dangles(resource)
      ? [
          `async fn create(&self, ${taken(createBinds)}: ${names.input}) -> Result<${names.created}, ${error}> {`,
          ...(conflicts(resource)
            ? ["// A key that is already taken inserts nothing, and so returns no row."]
            : []),
          `let row: Result<${conflicts(resource) ? `Option<${record}>` : record}, sqlx::Error> = sqlx::query_scalar(CREATE)`,
          ...boundInput(createBinds),
          conflicts(resource) ? ".fetch_optional(&self.pool)" : ".fetch_one(&self.pool)",
          ".await;",
          "",
          "Ok(match row {",
          ...(conflicts(resource)
            ? [
                `Ok(Some(Json(record))) => ${names.created}::Created(record),`,
                `Ok(None) => ${names.created}::Conflict,`,
              ]
            : [`Ok(Json(record)) => ${names.created}::Created(record),`]),
          `Err(error) => ${names.created}::Dangling(dangling(error)?),`,
          "})",
          "}",
          "",
        ]
      : conflicts(resource)
        ? [
            `async fn create(&self, ${taken(createBinds)}: ${names.input}) -> Result<${names.created}, ${error}> {`,
            "// A key that is already taken inserts nothing, and so returns no row.",
            `let row: Option<${record}> = sqlx::query_scalar(CREATE)`,
            ...boundInput(createBinds),
            ".fetch_optional(&self.pool)",
            ".await?;",
            "",
            "Ok(match row {",
            `Some(Json(record)) => ${names.created}::Created(record),`,
            `None => ${names.created}::Conflict,`,
            "})",
            "}",
            "",
          ]
        : [
            `async fn create(&self, ${taken(createBinds)}: ${names.input}) -> Result<${names.created}, ${error}> {`,
            `let Json(record): ${record} = sqlx::query_scalar(CREATE)`,
            ...boundInput(createBinds),
            ".fetch_one(&self.pool)",
            ".await?;",
            "",
            `Ok(${names.created}::Created(record))`,
            "}",
            "",
          ],
    update:
      statements.update === undefined
        ? [
            "// A replace has nothing to set: every field is the server's. So it",
            "// answers with the record as it is, or with nothing where there is none.",
            `async fn update(&self, key: ${names.key}, _input: ${names.input}) -> Result<${updated}, ${error}> {`,
            `let row: Option<${record}> = sqlx::query_scalar(READ)`,
            `.bind(${key})`,
            ".fetch_optional(&self.pool)",
            ".await?;",
            "",
            updateDangles(resource)
              ? `Ok(row.map_or(${names.updated}::Missing, |Json(record)| ${names.updated}::Updated(record)))`
              : "Ok(row.map(|Json(record)| record))",
            "}",
            "",
            "// And a revise has nothing to write over, so nothing can come between:",
            "// `change` is still asked, because what it refuses is still refused.",
            `async fn revise<E: Send, F: Fn(&${names.record}) -> Result<${names.input}, E> + Send>(&self, key: ${names.key}, change: F) -> Result<${names.revised}<E>, ${error}> {`,
            `let row: Option<${record}> = sqlx::query_scalar(READ)`,
            `.bind(${key})`,
            ".fetch_optional(&self.pool)",
            ".await?;",
            "let Some(Json(current)) = row else {",
            `return Ok(${names.revised}::Missing);`,
            "};",
            "",
            "Ok(match change(&current) {",
            `Ok(_) => ${names.revised}::Revised(current),`,
            `Err(refusal) => ${names.revised}::Refused(refusal),`,
            "})",
            "}",
            "",
          ]
        : [
            ...(updateDangles(resource)
              ? [
                  `async fn update(&self, key: ${names.key}, ${taken(updateBinds)}: ${names.input}) -> Result<${updated}, ${error}> {`,
                  `let row: Result<Option<${record}>, sqlx::Error> = sqlx::query_scalar(UPDATE)`,
                  `.bind(${key})`,
                  ...boundInput(updateBinds),
                  ".fetch_optional(&self.pool)",
                  ".await;",
                  "",
                  "Ok(match row {",
                  `Ok(Some(Json(record))) => ${names.updated}::Updated(record),`,
                  `Ok(None) => ${names.updated}::Missing,`,
                  `Err(error) => ${names.updated}::Dangling(dangling(error)?),`,
                  "})",
                  "}",
                ]
              : [
                  `async fn update(&self, key: ${names.key}, ${taken(updateBinds)}: ${names.input}) -> Result<Option<${names.record}>, ${error}> {`,
                  `let row: Option<${record}> = sqlx::query_scalar(UPDATE)`,
                  `.bind(${key})`,
                  ...boundInput(updateBinds),
                  ".fetch_optional(&self.pool)",
                  ".await?;",
                  "",
                  "Ok(row.map(|Json(record)| record))",
                  "}",
                ]),
            "",
            `async fn revise<E: Send, F: Fn(&${names.record}) -> Result<${names.input}, E> + Send>(&self, key: ${names.key}, change: F) -> Result<${names.revised}<E>, ${error}> {`,
            "// One transaction, and the row locked in it from the read to the write: what",
            "// `change` is shown is what is written over. A revise of the same record",
            "// that arrives meanwhile waits here, and is shown what this one wrote.",
            ...triedAgain([
              `let answered = match self.held(HELD_TO_REVISE, ${again}).await {`,
              "Ok(Some((transaction, current))) => {",
              "let changed = change(&current);",
              "",
              "match changed {",
              `Ok(input) => written(transaction, ${again}, input).await,`,
              `Err(refusal) => Ok(${names.revised}::Refused(refusal)),`,
              "}",
              "}",
              `Ok(None) => Ok(${names.revised}::Missing),`,
              "Err(error) => Err(error.into()),",
              "};",
            ]),
            "}",
            "",
          ],
    delete: [
      ...(pinned(resource)
        ? [
            `async fn remove<E: Send>(&self, key: ${names.key}) -> Result<${names.removed}<E>, ${error}> {`,
            "// One statement, and still one that can wait for another: it holds the row",
            "// it removes while it asks what points at that row.",
            ...triedAgain([
              "let removed: Result<Option<i32>, sqlx::Error> = sqlx::query_scalar(REMOVE)",
              `.bind(${key})`,
              ".fetch_optional(&self.pool)",
              ".await;",
              "let answered = match removed {",
              `Ok(Some(_)) => Ok(${names.removed}::Removed),`,
              `Ok(None) => Ok(${names.removed}::Missing),`,
              `Err(error) => referenced(error).map(${names.removed}::Referenced),`,
              "};",
            ]),
            "}",
            "",
          ]
        : [
            `async fn remove(&self, key: ${names.key}) -> Result<bool, ${error}> {`,
            "let removed: Option<i32> = sqlx::query_scalar(REMOVE)",
            `.bind(${key})`,
            ".fetch_optional(&self.pool)",
            ".await?;",
            "",
            "Ok(removed.is_some())",
            "}",
            "",
          ]),
      `async fn remove_if<E: Send, F: Fn(&${names.record}) -> Result<(), E> + Send>(&self, key: ${names.key}, parting: F) -> Result<${names.removed}<E>, ${error}> {`,
      "// One transaction, and the row locked in it from the read to the delete: what",
      "// `parting` is shown is what is removed. A write to the same record that",
      "// arrives meanwhile waits here, and finds it gone.",
      ...triedAgain([
        `let answered = match self.held(HELD_TO_REMOVE, ${again}).await {`,
        "Ok(Some((transaction, current))) => {",
        "let parted = parting(&current);",
        "",
        "match parted {",
        `Ok(()) => removed(transaction, ${again}).await,`,
        `Err(refusal) => Ok(${names.removed}::Refused(refusal)),`,
        "}",
        "}",
        `Ok(None) => Ok(${names.removed}::Missing),`,
        "Err(error) => Err(error.into()),",
        "};",
      ]),
      "}",
      "",
    ],
  };
  // A delete answers with no record, and reads one to ask about it first.
  const returnsRecord = resource.operations.length > 0;

  return [
    "use sqlx::PgPool;",
    ...(returnsRecord || createBinds || updateBinds ? ["use sqlx::types::Json;"] : []),
    "",
    // Only what the operations there are name: Rust reports an import nothing uses.
    `use super::model::{${[
      ...(returnsRecord ? [names.record] : []),
      ...(writes ? [names.input] : []),
      ...(addressesOne(resource) ? [names.key] : []),
    ].join(", ")}};`,
    `use super::repository::{${[
      ...(supports(resource, "create") ? [names.created] : []),
      ...(followed(resource) ? [followNames(names).query] : []),
      ...(refusesImport(resource) ? [names.importRefusal, names.imported] : []),
      ...(supports(resource, "list") ? [names.listQuery, names.page] : []),
      ...(dangles(resource) ? [names.reference] : []),
      ...(pinned(resource) ? [names.referrer] : []),
      ...(supports(resource, "delete") ? [names.removed] : []),
      names.repository,
      ...(supports(resource, "update") ? [names.revised] : []),
      ...(supports(resource, "list") ? [names.sort, names.sortBy] : []),
      names.storageError,
      ...(updateDangles(resource) ? [names.updated] : []),
    ].join(", ")}};`,
    "",
    "// Every statement reads a row as one JSON document, built in SQL with the name",
    "// each property has on the wire, and takes what it writes out of the input",
    "// bound as JSON. So what a column holds becomes what a record says, and back,",
    "// in one place: these statements.",
    "",
    ...(supports(resource, "list") ? listing(resource, names, statements) : []),
    ...(reads ? constant("READ", statements.read) : []),
    ...(supports(resource, "create") ? constant("CREATE", statements.create) : []),
    ...(supports(resource, "create") ? constant("CREATE_ALL", createAllStatement(resource)) : []),
    ...(supports(resource, "update") && statements.update !== undefined
      ? constant("UPDATE", statements.update)
      : []),
    // The row as a revise reads it, and a remove that is asked about first:
    // locked until its transaction ends, and each for no more than it does.
    ...(replaces(resource, statements)
      ? [
          "// Locked for all but its key, which a revise does not change. So another",
          "// record may be pointed at this one meanwhile: with the whole row locked, two",
          "// revises that point at each other's records would each wait for the other.",
          ...constant("HELD_TO_REVISE", `${statements.read}\nfor no key update`),
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          "// Locked with its key, which is about to go.",
          ...constant("HELD_TO_REMOVE", `${statements.read}\nfor update`),
        ]
      : []),
    ...(supports(resource, "delete") ? constant("REMOVE", statements.remove) : []),
    ...refusals(resource, names),
    ...(holds ? ended(names) : []),
    ...(replaces(resource, statements)
      ? [
          "/// What a revise does with the row it holds: writes over it, and lets it go.",
          `async fn written<E: Send>(mut transaction: sqlx::Transaction<'static, sqlx::Postgres>, key: ${names.key}, ${taken(updateBinds)}: ${names.input}) -> Result<${names.revised}<E>, ${error}> {`,
          ...(dangles(resource)
            ? [
                `let row: Result<Option<${record}>, sqlx::Error> = sqlx::query_scalar(UPDATE)`,
                `.bind(${key})`,
                ...boundInput(updateBinds),
                ".fetch_optional(&mut *transaction)",
                ".await;",
                "let row = match row {",
                "Ok(row) => row,",
                "// Refused by a foreign key: nothing was written, and the transaction",
                "// is rolled back as it is dropped.",
                `Err(error) => return Ok(${names.revised}::Dangling(dangling(error)?)),`,
                "};",
              ]
            : [
                `let row: Option<${record}> = sqlx::query_scalar(UPDATE)`,
                `.bind(${key})`,
                ...boundInput(updateBinds),
                ".fetch_optional(&mut *transaction)",
                ".await?;",
              ]),
          "",
          "transaction.commit().await?;",
          `Ok(row.map_or(${names.revised}::Missing, |Json(record)| ${names.revised}::Revised(record)))`,
          "}",
          "",
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          "/// What a remove does with the row it holds: removes it.",
          `async fn removed<E: Send>(mut transaction: sqlx::Transaction<'static, sqlx::Postgres>, key: ${names.key}) -> Result<${names.removed}<E>, ${error}> {`,
          ...(pinned(resource)
            ? [
                "let removed: Result<Option<i32>, sqlx::Error> = sqlx::query_scalar(REMOVE)",
                `.bind(${key})`,
                ".fetch_optional(&mut *transaction)",
                ".await;",
                "",
                "// Refused by a foreign key: the row is still there, and the transaction",
                "// is rolled back as it is dropped.",
                "if let Err(error) = removed {",
                `return Ok(${names.removed}::Referenced(referenced(error)?));`,
                "}",
                "",
              ]
            : [
                "let _removed: Option<i32> = sqlx::query_scalar(REMOVE)",
                `.bind(${key})`,
                ".fetch_optional(&mut *transaction)",
                ".await?;",
                "",
              ]),
          "transaction.commit().await?;",
          `Ok(${names.removed}::Removed)`,
          "}",
          "",
        ]
      : []),
    // The plural is whatever `--plural` was given: somebody else's prose,
    // which crosses into a comment the way a description does.
    ...docLines(
      `${capitalized(pluralNoun(resource))} in Postgres, in the table \`table.sql\` creates.`,
    ),
    "///",
    `/// It is handed a pool and keeps nothing else: ${article(names.noun)} ${names.noun} is whatever the table says`,
    "/// it is. An error from any method is the database's, passed on as it came.",
    "#[derive(Debug, Clone)]",
    `pub struct ${names.postgresRepository} {`,
    "pool: PgPool,",
    "}",
    "",
    `impl ${names.postgresRepository} {`,
    "pub fn new(pool: PgPool) -> Self {",
    "Self { pool }",
    "}",
    ...(holds
      ? [
          "",
          "/// The record as it is held, read by one of the two statements that lock it,",
          "/// and the transaction it is locked in. Dropped, the transaction is rolled back",
          "/// and the row let go.",
          `async fn held(&self, statement: &'static str, key: ${names.key}) -> Result<Option<(sqlx::Transaction<'static, sqlx::Postgres>, ${names.record})>, sqlx::Error> {`,
          "let mut transaction = self.pool.begin().await?;",
          `let row: Option<${record}> = sqlx::query_scalar(statement)`,
          `.bind(${key})`,
          ".fetch_optional(&mut *transaction)",
          ".await?;",
          "",
          "Ok(row.map(|Json(record)| (transaction, record)))",
          "}",
        ]
      : []),
    "}",
    "",
    `impl ${names.repository} for ${names.postgresRepository} {`,
    ...resource.operations.flatMap((operation) =>
      operation === "create"
        ? [...methods.create, ...createAllMethod(resource, names)]
        : operation === "list" && followed(resource)
          ? [...methods.list, ...followPostgresMethod(resource, names, narrowing)]
          : methods[operation],
    ),
    "}",
    "",
  ].join("\n");
};

// By code point, as every capital here is made: see `capitalized` in `rust.ts`.
const capitalized = (text: string): string => {
  const first = firstOf(text);

  return first.toUpperCase() + text.slice(first.length);
};

/** The resource's plural as words in prose: `purchase orders`. */
const pluralNoun = (resource: Resource): string =>
  resource.plural
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
