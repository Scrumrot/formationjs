import type { FieldNode, FieldShape } from "@formationjs/core";
import { ZOD_DATE, ZOD_DATE_TIME } from "@formationjs/core";
import type { Audited, Resource, ResourceOptions, SortField } from "@formationjs/resource";
import {
  CURSOR_TEXT_MAX,
  cursorOrders,
  readOnByCursor,
  resourceFromForm,
  sortFields,
} from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { Guard, ServerKitOutput } from "./adapters.js";
import { MAX_BODY_BYTES, WHOLE_PATTERN, unsupportedMessage } from "./emit-handlers.js";
import { emitServerKit } from "./emit-server-kit.js";
import { serverNames } from "./names.js";

// The branches of the handlers module the golden project's resources do not
// reach. That the handlers *answer correctly* is asserted there, through
// every API adapter's routes (examples/golden-api).

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "readOnly">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
const price: FieldShape = { kind: "number", integer: false };
// A list of text: a field no list is narrowed by, to a value or to a range.
const lines: FieldShape = { kind: "array", of: text };

const emit = (fields: readonly FieldNode[], options: ResourceOptions = {}): ServerKitOutput => {
  const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return emitServerKit({
    resource: outcome.value,
    schemaModule: "schema",
    schemaExport: "orderSchema",
    schemaOrigin: "generated",
  });
};

const handlers = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  emit(fields, options).files.find((file) => file.path === "handlers.ts")?.content ?? "";

describe("the operations decide what is emitted", () => {
  it("emits a handler per operation and nothing for the rest", () => {
    const readOnly = handlers([field("total", text)], { operations: ["list", "read"] });

    expect(readOnly).toContain("list: async (url, accept) => {");
    expect(readOnly).toContain("read: async (raw) => {");
    expect(readOnly).not.toContain("create: async");
    expect(readOnly).not.toContain("update: async");
    expect(readOnly).not.toContain("remove: async");
  });

  it("imports the validator only where a body is read", () => {
    const readOnly = handlers([field("total", text)], { operations: ["list", "read"] });

    expect(readOnly).not.toContain('from "zod"');
    expect(readOnly).not.toContain("orderInputSchema");
    expect(readOnly).not.toContain("MALFORMED");
  });

  it("narrows the problem type to the failures that can happen", () => {
    const listOnly = handlers([field("total", text)], { operations: ["list"] });
    const noCreate = handlers([field("total", text)], { operations: ["read", "update"] });

    // A list fails one way of its own: a query it cannot read.
    expect(listOnly).toContain(
      'export type OrderProblem =\n  | Readonly<{ error: "invalid"; issues: readonly OrderIssue[] }>\n;',
    );
    expect(listOnly).not.toContain("malformed");
    expect(noCreate).not.toContain("\n  never\n");
    expect(noCreate).toContain('Readonly<{ error: "not_found" }>');
    // A revise can find its record written to each time it was about to write.
    expect(noCreate).toContain('Readonly<{ error: "conflict" }>');
    // And so can a remove that is asked whether it may.
    expect(handlers([field("total", text)], { operations: ["delete"] })).toContain(
      'Readonly<{ error: "conflict" }>',
    );
    expect(handlers([field("total", text)], { operations: ["list", "read"] })).not.toContain(
      "conflict",
    );
    // What is told which version it may write over can find another there.
    expect(noCreate).toContain('Readonly<{ error: "changed" }>');
    expect(handlers([field("total", text)], { operations: ["read", "create"] })).not.toContain(
      'error: "changed"',
    );
  });
});

describe("the answer type", () => {
  // A binding compares `answer.status` with 201 and 204. In the project the
  // code lands in, comparing with a status the type does not have is a compile
  // error, so the type has to say exactly what the operations can answer.
  it("has one variant per kind of answer when every operation is there", () => {
    const all = handlers([field("total", text)]);

    // A record and a page are both a 200, and two variants: only a record has
    // a version to send with it.
    expect(all).toContain("| Readonly<{ status: 200; body: Order; etag: string }>");
    expect(all).toContain("| Readonly<{ status: 200; body: OrderPage }>");
    expect(all).toContain(
      "| Readonly<{ status: 201; body: Order; location: string; etag: string }>",
    );
    expect(all).toContain(
      "| Readonly<{ status: 400 | 404 | 408 | 409 | 412 | 413 | 415 | 422; body: OrderProblem }>",
    );
    expect(all).toContain("| Readonly<{ status: 204 }>");
  });

  it("declares only the answers its operations can give", () => {
    const listOnly = handlers([field("total", text)], { operations: ["list"] });
    const readOnly = handlers([field("total", text)], { operations: ["read"] });
    const createOnly = handlers([field("total", text)], { operations: ["create"] });
    const deleteOnly = handlers([field("total", text)], { operations: ["delete"] });

    // A page, the same list as CSV, and the refusal of a query: and no other.
    expect(listOnly).toContain(
      "export type OrderAnswer =\n  | Readonly<{ status: 200; body: OrderPage }>\n",
    );
    expect(listOnly).toContain(
      "  | Readonly<{ status: 200; csv: string; filename: string; rows: number; total: number }>\n  | Readonly<{ status: 422; body: OrderProblem }>\n;",
    );
    expect(readOnly).toContain("| Readonly<{ status: 200; body: Order; etag: string }>");
    expect(readOnly).toContain("| Readonly<{ status: 404; body: OrderProblem }>");
    expect(readOnly).not.toContain("status: 201");
    expect(readOnly).not.toContain("status: 204");
    expect(createOnly).not.toContain("status: 200");
    expect(createOnly).toContain(
      "| Readonly<{ status: 400 | 408 | 409 | 413 | 415 | 422; body: OrderProblem }>",
    );
    expect(deleteOnly).not.toContain("status: 200");
    expect(deleteOnly).toContain("| Readonly<{ status: 404 | 409 | 412; body: OrderProblem }>");
  });

  it("imports only the types those answers name", () => {
    const listOnly = handlers([field("total", text)], { operations: ["list"] });
    const deleteOnly = handlers([field("total", text)], { operations: ["delete"] });

    const unnarrowed = handlers([field("total", lines)], { operations: ["list"] });
    const ranged = handlers([field("total", price)], { operations: ["list"] });

    expect(listOnly).toContain(
      'import type { OrderFilter, OrderPage, OrderPlace, OrderSort, OrderRepository } from "./repository";',
    );
    // Where no field narrows the list, there is no filter to name.
    expect(unnarrowed).toContain(
      'import type { OrderPage, OrderPlace, OrderSort, OrderRepository } from "./repository";',
    );
    // A list that only a range narrows has a filter to name too.
    expect(ranged).toContain(
      'import type { OrderFilter, OrderPage, OrderPlace, OrderSort, OrderRepository } from "./repository";',
    );
    // A list names a record only for the rows of its CSV.
    expect(listOnly).toContain('import type { Order } from "./model";');
    // A delete answers with no record, but reads a key out of the URL, and is
    // held to a version of the record it removes.
    expect(deleteOnly).toContain('import type { Order, OrderKey } from "./model";');
  });
});

describe("a list's query", () => {
  const listed = (fields: readonly FieldNode[]): string =>
    handlers(fields, { operations: ["list"] });

  it("is read from the URL by the handlers, and by no framework", () => {
    const source = listed([field("total", text)]);

    expect(source).toContain(
      "list: (url: string, accept: string | undefined) => Promise<OrderAnswer>;",
    );
    // Behind an `&`: the reader drops a `?` a query starts with, and
    // `??limit=1` would be read as `limit`, which no other generator's routes
    // do. An empty pair is read as nothing.
    expect(source).toContain("const query = new URLSearchParams(`&${queryOf(url)}`);");
    expect(source).not.toContain("new URLSearchParams(queryOf(url))");
    // Given twice, a paging parameter still means its first value.
    // As much as CSV_LIMIT for a list asked for as CSV.
    expect(source).toContain(
      "const [fallback, most] = csv ? [CSV_LIMIT, CSV_LIMIT] : [DEFAULT_LIMIT, MAX_LIMIT];",
    );
    expect(source).toContain('wholeNumber(query.get("limit"), fallback)');
    expect(source).toContain('offset: wholeNumber(query.get("offset"), 0),');
  });

  it("reads each kind of filter from text in its own way", () => {
    const source = listed([
      field("status", text),
      field("gift", { kind: "boolean" }),
      field("quantity", whole),
      field("order-ref", text),
    ]);

    expect(source).toContain('["status", (raw) => ({ filter: { status: raw } })],');
    expect(source).toContain(
      '(raw) => raw === "true" || raw === "false" ? { filter: { gift: raw === "true" } } : { message: "Must be true or false" }',
    );
    expect(source).toContain(
      '(raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? { filter: { quantity: Number(raw) } } : { message: "Must be a whole number" }',
    );
    // A name that is no identifier is quoted where it is a property.
    expect(source).toContain('["order-ref", (raw) => ({ filter: { "order-ref": raw } })],');
    expect(source).toContain("const WHOLE = /^-?\\d+$/;");
    // Written from the pattern as it is exported, which is what a page that
    // asks these routes holds its own controls to: one statement of it.
    expect(source).toContain(`const WHOLE = /${WHOLE_PATTERN}/;`);
    // Looked up in a map: `?constructor=` is not a filter because an object has one.
    expect(source).toContain("const FILTERS: ReadonlyMap<");
  });

  it("declares the pattern for a whole number only where one is read", () => {
    expect(listed([field("status", text)])).not.toContain("WHOLE");
  });

  it("refuses every parameter but the ones the list reads for itself, where nothing narrows it", () => {
    const source = listed([field("total", lines)]);

    expect(source).toContain("const unread = unanswerable(query);");
    expect(source).toContain(
      '.map((name) => ({ path: name, message: "Not something this list can be narrowed by" }));',
    );
    expect(source).toContain(
      '.filter((name) => name !== "limit" && name !== "offset" && name !== "after" && name !== "sort")',
    );
    expect(source).not.toContain("FILTERS");
    expect(source).not.toContain("OrderFilter");
    expect(source).not.toContain("filter,");
  });

  it("refuses before the repository is asked, and hands it the filter with the page", () => {
    const source = listed([field("total", text)]);
    const at = (text: string): number => source.indexOf(text);

    expect(at("const { filter, issues: unread } = narrowed(query);")).toBeGreaterThan(-1);
    expect(at("if (issues.length > 0) return rejected(issues);")).toBeLessThan(
      at("await repository.list({"),
    );
    expect(source).toContain("filter,\n");
  });

  it("reads what order was asked for, against the fields the list can be sorted by", () => {
    const source = listed([
      field("status", text),
      field("lines", { kind: "array", of: text }),
      field("order-ref", text),
    ]);

    expect(source).toContain(
      'const SORTS: readonly OrderSort["by"][] = ["id", "status", "order-ref"];',
    );
    expect(source).toContain('const values = query.getAll("sort");');
    // As spelled first: a field's own name may start with the sign.
    expect(source).toContain("const upward = SORTS.find((name) => name === value);");
    expect(source).toContain(
      [
        'const downward = value.startsWith("-")',
        "  ? SORTS.find((name) => name === value.slice(1))",
        "  : undefined;",
      ].join("\n"),
    );
    expect(source).toContain("{ sort: { by, descending: upward === undefined }, issues: [] }");
    // Found among the list's own names and nowhere else: `?sort=constructor`
    // is one more name that is not there.
    expect(source).toContain("const by = upward ?? downward;");
    expect(source).toContain('? { issues: [{ path: "sort", message: "Given more than once" }] }');
    expect(source).toContain(
      '? { issues: [{ path: "sort", message: "Not something this list can be sorted by" }] }',
    );
  });

  it("says what is wrong with the order after the rest, and hands an order over only if asked", () => {
    const source = listed([field("total", text)]);
    const at = (text: string): number => source.indexOf(text);

    expect(at("const { sort, issues: unsorted } = sortOf(query);")).toBeGreaterThan(-1);
    // What is wrong with where the list is read on from comes last, and not at
    // all where the order was refused: a place is a place in an order.
    const issues =
      "const issues = [...unread, ...unsorted, ...(unsorted.length > 0 ? [] : unplaced)];";

    expect(at(issues)).toBeGreaterThan(-1);
    expect(at(issues)).toBeLessThan(at("if (issues.length > 0) return rejected(issues);"));
    // A list with no `sort` is told nothing about order: it has its own.
    expect(source).toContain("...(sort === undefined ? {} : { sort }),");
  });

  it("reads an order for a list nothing narrows too", () => {
    // A uuid the server writes: no client sends it, so no list is narrowed by
    // it, and a list is sorted by it all the same.
    const source = listed([field("total", lines), field("customer", uuid, { readOnly: true })]);

    expect(source).toContain("const unread = unanswerable(query);");
    expect(source).toContain('const SORTS: readonly OrderSort["by"][] = ["id", "customer"];');
    expect(source).toContain("const { sort, issues: unsorted } = sortOf(query);");
  });

  it("is not read at all where there is no list", () => {
    const source = handlers([field("total", text), field("price", price)], {
      operations: ["read", "create"],
    });

    expect(source).not.toContain("URLSearchParams");
    expect(source).not.toContain("queryOf");
    expect(source).not.toContain("FILTERS");
    expect(source).not.toContain("DECIMAL_NUMBER");
  });
});

describe("a list narrowed by a uuid", () => {
  const listed = (fields: readonly FieldNode[]): string =>
    handlers(fields, { operations: ["list"] });

  it("reads the parameter as a uuid or refuses it, and hands it on in one spelling", () => {
    const source = listed([field("thread", uuid, { optional: true })]);

    // Before any repository is asked: a database handed text that is no uuid
    // answers with an error, where the routes owe a 422 at the parameter.
    expect(source).toContain(
      '["thread", (raw) => UUID.test(raw) ? { filter: { thread: raw.toLowerCase() } } : { message: "Must be a uuid" }],',
    );
    // The key is read by the same pattern, which is written once.
    expect(source.match(/^const UUID = /gm)).toHaveLength(1);
  });

  it("is not read for the key, which is a record's address and not what narrows a list", () => {
    expect(listed([field("total", lines)])).not.toContain('["id", (raw) =>');
  });
});

describe("a list read on from a cursor", () => {
  const listed = (fields: readonly FieldNode[]): string =>
    handlers(fields, { operations: ["list"] });
  // Text held to a length, so that a list sorted by it has a cursor.
  const short: FieldShape = { kind: "string", max: { value: 80 } };
  const source = listed([
    field("status", short),
    field("thread", uuid, { optional: true }),
    field("price", price, { optional: true }),
    field("createdAt", instant, { readOnly: true }),
  ]);

  it("asks the repository for one record more than the page, and says `next` where it came", () => {
    // A file has nowhere to say `next`, and asks for what it shows.
    expect(source).toContain("limit: csv ? limit : limit + 1,");
    expect(source).toContain("...(after === undefined ? {} : { after }),");
    expect(source).toContain("const last = page.items[limit - 1];");
    expect(source).toContain("items: page.items.slice(0, limit),");
    expect(source).toContain(
      [
        "...(page.items.length > limit && last !== undefined",
        "  ? { next: cursorOf(sort, last) }",
        "  : {}),",
      ].join("\n"),
    );
  });

  it("makes a cursor of the order, the key and what the order reads of the record", () => {
    // The list's own order reads the stamp, and a sort the one field it is by.
    expect(source).toContain('const OWN_ORDER: readonly (keyof OrderPlace)[] = ["createdAt"];');
    expect(source).toContain('sort === undefined ? OWN_ORDER : sort.by === "id" ? [] : [sort.by];');
    // As `sort` spells it, and null for the list's own: what a cursor is good for.
    expect(source).toContain(
      'sort === undefined ? null : `${sort.descending === true ? "-" : ""}${sort.by}`;',
    );
    expect(source).toContain("...heldIn(sort).map((name) => record[name] ?? null),");
    expect(source).toContain('(byte) => byte.toString(16).padStart(2, "0"),');
  });

  it("holds every value of a cursor to what a record could hold there", () => {
    expect(source).toContain(
      [
        "const PLACED: Readonly<Record<keyof OrderPlace, (value: unknown) => unknown>> = {",
        'id: (value) => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : undefined),',
        'createdAt: (value) => (typeof value === "string" && dated(ISO_INSTANT, value) ? toTheMillisecond(value) : undefined),',
        'status: (value) => (typeof value === "string" && !value.includes("\\u0000") ? value : undefined),',
        'thread: (value) => (typeof value === "string" && UUID.test(value) ? value.toLowerCase() : undefined),',
        'price: (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined),',
        "};",
      ].join("\n"),
    );
    // And the cursor itself to lower-case hexadecimal of UTF-8 of a JSON list
    // of plain values, which is what a reader of JSON in Rust takes too.
    expect(source).toContain("if (!/^(?:[0-9a-f]{2})+$/.test(text)) return undefined;");
    expect(source).toContain('new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(');
    expect(source).toContain('(typeof value === "string" && !/\\p{Cs}/u.test(value));');
  });

  it("refuses a cursor with an offset, one it cannot read, and one made under another order", () => {
    const at = (text: string): number => source.indexOf(text);
    const said = (message: string): string =>
      `{ issues: [{ path: "after", message: "${message}" }] }`;

    expect(at(said("Given more than once"))).toBeGreaterThan(-1);
    expect(at(said("Given more than once"))).toBeLessThan(at(said("Cannot be given with offset")));
    expect(at(said("Cannot be given with offset"))).toBeLessThan(
      at(said("Not a cursor this list gave")),
    );
    expect(source).toContain('message: "Made for another order than the one asked for"');
    expect(source).toContain("const made = read !== undefined && read[0] === orderOf(sort);");
  });

  it("says where it is read that a cursor is not signed, and why", () => {
    expect(source).toContain(" * A cursor is not signed, and that is deliberate. It names a place");
  });

  it("says what a list read from `next` to `next` shows, and promises no more", () => {
    expect(source).toContain(
      [
        " * What reading on promises is this much. A list read from `next` to `next`",
        " * shows once every record that was there when the reading began and is still",
        " * there. A record written meanwhile may be shown or not: under a `sort` by a",
      ].join("\n"),
    );
    expect(source).not.toContain("whatever was written");
  });

  it("says where a new record lands in the list's own order, by what stamps a record", () => {
    const usually = " * a new record is usually after the place reached and not always, since two";
    const again = [
      " * the largest. So this list is watched for new records by reading it again,",
      " * and not by reading on from a place that was kept.",
    ].join("\n");
    const unstamped = listed([field("status", short)]);
    const byDay = listed([field("status", short), field("createdOn", day, { readOnly: true })]);

    // Stamped with the moment it was made, a new record is last, usually.
    expect(source).toContain(usually);
    expect(source).not.toContain("lands anywhere");
    // With no stamp the list is in the order of its keys, and a new key is
    // as likely before a place as after it. The sentence was once the same
    // for every list, and a client that read on from a place it kept was
    // never shown about three new records in four.
    expect(unstamped).toContain(
      " * a new record lands anywhere. That order is the key alone, since no record",
    );
    expect(unstamped).toContain(again);
    expect(unstamped).not.toContain(usually);
    // Stamped with a day only, it is so among the records of its day.
    expect(byDay).toContain(
      " * a new record is anywhere among those of its day. That order goes by the day",
    );
    expect(byDay).toContain(again);
    expect(byDay).not.toContain(usually);
  });

  it("makes no cursor for a list sorted by text with no small maximum, and refuses one there", () => {
    const long = listed([field("status", short), field("notes", text), field("body", text)]);
    const at = (found: string): number => long.indexOf(found);

    expect(long).toContain(
      [
        "const offsetOnly = (sort: OrderSort | undefined): boolean =>",
        '  sort !== undefined && (sort.by === "notes" || sort.by === "body");',
      ].join("\n"),
    );
    // No `next` there, whether or not a record follows the page.
    expect(long).toContain(
      [
        "...(page.items.length > limit && last !== undefined && !offsetOnly(sort)",
        "  ? { next: cursorOf(sort, last) }",
        "  : {}),",
      ].join("\n"),
    );
    // Nor a record more than the page asked for there: it would be read and
    // dropped. Where every order has a cursor nothing asks which this is.
    expect(long).toContain("limit: csv || offsetOnly(sort) ? limit : limit + 1,");
    expect(long).not.toContain("limit: csv ? limit : limit + 1,");
    // And any `after` refused: after one given twice or beside an `offset`,
    // and before it is read as a cursor at all.
    expect(long).toContain(
      [
        "      : offsetOnly(sort)",
        '      ? { issues: [{ path: "after", message: "Cannot be given in this order, which is read on by offset" }] }',
        "      : read === undefined",
      ].join("\n"),
    );
    expect(at('message: "Cannot be given with offset"')).toBeLessThan(
      at("      : offsetOnly(sort)"),
    );
    expect(long).toContain(
      " * one over 256 characters, would make a `next` longer than a request's head",
    );
    // Nothing asks where every order has a cursor.
    expect(source).not.toContain("offsetOnly");
    expect(source).not.toContain("which is read on by offset");
  });

  it("writes and reads no cursor where the key is text with no small maximum, and refuses `after`", () => {
    const keyed = handlers(
      [
        field("slug", text),
        field("status", short),
        field("createdAt", instant, { readOnly: true }),
      ],
      { key: "slug", operations: ["list"] },
    );

    // All that is left of reading on: `after` refused, in the words and the
    // order every list with no cursor refuses it in.
    expect(keyed).toContain(
      [
        "const afterOf = (query: URLSearchParams): readonly OrderIssue[] => {",
        'const values = query.getAll("after");',
        "",
        "return values.length === 0",
        "  ? []",
        "  : values.length > 1",
        '    ? [{ path: "after", message: "Given more than once" }]',
        '    : query.has("offset")',
        '      ? [{ path: "after", message: "Cannot be given with offset" }]',
        '      : [{ path: "after", message: "Cannot be given in this order, which is read on by offset" }];',
        "};",
      ].join("\n"),
    );
    expect(keyed).toContain("const unplaced = afterOf(query);");
    // The page a caller asked for and no record more, and no `next` on it.
    expect(keyed).toContain(["limit,", 'offset: wholeNumber(query.get("offset"), 0),'].join("\n"));
    expect(keyed).toContain("body: { items: page.items, total: page.total },");
    expect(keyed).not.toContain("limit + 1");
    expect(keyed).not.toContain("next:");
    // Nothing that makes a cursor or takes one apart, and nothing they alone
    // called: a function nobody calls is one somebody has to read.
    [
      "cursorOf",
      "cursorIn",
      "placeIn",
      "heldIn",
      "orderOf",
      "offsetOnly",
      "OWN_ORDER",
      "PLACED",
      "OrderPlace",
    ].forEach((name) => expect(keyed, name).not.toContain(name));
    expect(keyed).toContain(
      " * key is text of no length a cursor has room for (`afterOf`). So a page says",
    );
    expect(keyed).toContain(
      "list     200 with a page: limit (1 to 200, default 50), from an offset, narrowed by",
    );
    expect(keyed).not.toContain("after a cursor");
    // A key held to the cap is a key with a cursor, as it was.
    const capped = handlers(
      [field("slug", { kind: "string", max: { value: CURSOR_TEXT_MAX } }), field("status", short)],
      { key: "slug", operations: ["list"] },
    );

    expect(capped).toContain("const cursorOf = (sort: OrderSort | undefined, record: Order)");
    expect(capped).not.toContain("offsetOnly");
    expect(capped).toContain("from an offset or after a cursor");
  });

  it("is there for a list that nothing narrows and no record stamps", () => {
    const bare = listed([field("total", lines)]);

    expect(bare).toContain("const OWN_ORDER: readonly (keyof OrderPlace)[] = [];");
    expect(bare).toContain("const { after, issues: unplaced } = afterOf(query, sort);");
  });

  it("is not there where there is no list", () => {
    const unlisted = handlers([field("status", text)], { operations: ["read", "create"] });

    expect(unlisted).not.toContain("cursorOf");
    expect(unlisted).not.toContain("afterOf");
    expect(unlisted).not.toContain("OrderPlace");
  });
});

describe("how long a cursor can be", () => {
  // What a `next` has to stay under to be sent back as `after`. Node refuses
  // a request whose head is over 16,384 bytes, and 8,192 is the limit of many
  // a proxy in front of it. The rest of the head (a path, a cookie, a token)
  // comes out of the same allowance, which is why this is not 16,384.
  const BOUND = 8_192;
  // Text with no maximum is as long as whoever writes it likes. This stands
  // for that: long enough that a cursor holding it is over any limit there
  // is, so an order whose place holds such text fails here if it is offered a
  // cursor. Round one of the cursor offered one under a sort by such a field,
  // and round two for such a key: each is this test failing.
  const UNBOUNDED = 2_000;
  const upTo = (most: number): FieldShape => ({ kind: "string", max: { value: most } });
  const choice: FieldShape = {
    kind: "enum",
    options: ["open", "\u0001".repeat(CURSOR_TEXT_MAX)].map((value) => ({ value, label: "one" })),
  };

  /**
   * The longest thing a field of this shape can hold in a cursor: every
   * character of text one that JSON writes as six (`\u0001`), which
   * hexadecimal then doubles.
   */
  const worst = (shape: FieldShape): unknown => {
    // Only the shapes a top-level field of these resources has: a subset on
    // purpose, and a shape that is none of them is a test to be written.
    switch (shape.kind) {
      case "string":
        return shape.format === "uuid"
          ? "ffffffff-ffff-4fff-bfff-ffffffffffff"
          : "\u0001".repeat(shape.max?.value ?? UNBOUNDED);
      case "enum":
        return [...shape.options].sort(
          (left, right) => String(right.value).length - String(left.value).length,
        )[0]?.value;
      case "number":
        return shape.integer ? Number.MIN_SAFE_INTEGER : -Number.MAX_VALUE;
      case "boolean":
        return false;
      case "date":
        return shape.time ? "2030-12-31T23:59:59.999Z" : "2030-12-31";
      default:
        throw new Error(`no worst value is known for a ${shape.kind}`);
    }
  };

  type Sort = Readonly<{ by: string; descending?: boolean }>;
  type Made = Readonly<{
    resource: Resource;
    source: string;
    record: Readonly<Record<string, unknown>>;
  }>;

  const made = (fields: readonly FieldNode[], options: ResourceOptions = {}): Made => {
    const outcome = resourceFromForm({ name: "Order", fields, diagnostics: [] }, options);

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return {
      resource: outcome.value,
      source: handlers(fields, { ...options, operations: ["list"] }),
      // The worst record the schema allows. A key the schema does not declare
      // is a uuid the server mints.
      record: {
        [outcome.value.key.name]: worst(uuid),
        ...Object.fromEntries(fields.map((each) => [each.path[0], worst(each.shape)])),
      },
    };
  };

  /**
   * The `cursorOf` these handlers were written with, run: the lines from the
   * list's own order to the cursor's writer, which lean on nothing else in
   * the module, with their types taken off. Not a second writing of the
   * layout in this file, which would be held to itself.
   */
  const cursorOfIn = (source: string): ((sort: Sort | undefined, record: unknown) => string) =>
    new Function(
      `${
        ts.transpileModule(
          source.slice(source.indexOf("const OWN_ORDER"), source.indexOf("const cursorIn = ")),
          { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
        ).outputText
      }\nreturn cursorOf;`,
    )() as (sort: Sort | undefined, record: unknown) => string;

  /** Every order the list can be in, both ways, with the field each is by. */
  const ordersOf = (
    resource: Resource,
  ): readonly Readonly<{ field: SortField | undefined; sort: Sort | undefined }>[] => [
    { field: undefined, sort: undefined },
    ...sortFields(resource).flatMap((sorted) => [
      { field: sorted, sort: { by: sorted.name } },
      { field: sorted, sort: { by: sorted.name, descending: true } },
    ]),
  ];

  /** How long a cursor is in each order the model says has one. */
  const lengths = ({
    resource,
    source,
    record,
  }: Made): readonly Readonly<{ order: string; length: number }>[] => {
    const cursorOf = cursorOfIn(source);

    return ordersOf(resource)
      .filter(({ field: sorted }) => readOnByCursor(resource, sorted))
      .map(({ sort }) => ({
        order: sort === undefined ? "its own" : `${sort.descending === true ? "-" : ""}${sort.by}`,
        length: cursorOf(sort, record).length,
      }));
  };

  const others = [
    field("name", upTo(CURSOR_TEXT_MAX)),
    field("status", choice),
    field("owner", uuid, { optional: true }),
    field("total", whole),
    field("price", price, { optional: true }),
    field("gift", { kind: "boolean" }),
    field("dueOn", day, { optional: true }),
    // Text with no maximum, and text a character over the cap: sorted by
    // these a list has no cursor, and so neither is measured below.
    field("notes", text),
    field("essay", upTo(CURSOR_TEXT_MAX + 1)),
    field("createdAt", instant, { readOnly: true }),
  ];
  const keyedByText = made([field("sku", upTo(CURSOR_TEXT_MAX)), ...others], { key: "sku" });
  const keyedByUuid = made(others);
  const keyedByNumber = made([field("id", whole), ...others]);

  it.each([
    ["text at the cap", keyedByText],
    ["a uuid", keyedByUuid],
    ["a whole number", keyedByNumber],
  ])(
    "stays short enough to send back in every order that has one, for a key of %s",
    (_key, each) => {
      const measured = lengths(each);

      expect(measured.filter(({ length }) => length > BOUND)).toEqual([]);
      // Every order but the four by long text was measured, the list's own
      // among them.
      expect(measured.map(({ order }) => order)).toEqual(
        ordersOf(each.resource)
          .map(({ sort }) =>
            sort === undefined ? "its own" : `${sort.descending === true ? "-" : ""}${sort.by}`,
          )
          .filter((order) => !/^-?(notes|essay)$/.test(order)),
      );
      expect(measured.length).toBeGreaterThan(10);
    },
  );

  it("is at its longest for a key of text and a sort by text, both at the cap", () => {
    // Twelve of a cursor's characters for each of the 512, and the order's
    // name and the list's own punctuation beside: the case the cap is set by.
    const longest = Math.max(...lengths(keyedByText).map(({ length }) => length));

    expect(longest).toBeGreaterThan(2 * CURSOR_TEXT_MAX * 12);
    expect(longest).toBeLessThan(2 * CURSOR_TEXT_MAX * 12 + 100);
  });

  it("would not be, under a sort by text with no small maximum, which is why there is none", () => {
    const cursorOf = cursorOfIn(keyedByText.source);

    // The writer writes what it is handed: it is the handlers that never ask
    // it in these orders, because the model says not to.
    expect(cursorOf({ by: "notes" }, keyedByText.record).length).toBeGreaterThan(16_384);
    expect(cursorOf({ by: "essay" }, keyedByText.record).length).toBeGreaterThan(
      (2 * CURSOR_TEXT_MAX + 1) * 12,
    );
    expect(cursorOrders(keyedByText.resource)).toEqual(
      expect.objectContaining({
        kind: "some",
        byOffset: [
          expect.objectContaining({ name: "notes" }),
          expect.objectContaining({ name: "essay" }),
        ],
      }),
    );
  });

  it("is not written at all for a key of text with no small maximum, which every cursor would hold", () => {
    // In every order, the list's own included, so there is no order to
    // measure and nothing to measure it with.
    [text, upTo(CURSOR_TEXT_MAX + 1)].forEach((key) => {
      const unkeyed = made([field("sku", key), ...others], { key: "sku" });

      expect(cursorOrders(unkeyed.resource)).toEqual({ kind: "none" });
      expect(lengths({ ...unkeyed, source: keyedByText.source })).toEqual([]);
      expect(unkeyed.source).not.toContain("cursorOf");
    });
  });
});

describe("the two ends of a range in a list's query", () => {
  const listed = (fields: readonly FieldNode[]): string =>
    handlers(fields, { operations: ["list"] });

  it("reads each end under its own parameter, as the field's own kind of value", () => {
    const source = listed([
      field("quantity", whole),
      field("price", price),
      field("dueOn", day),
      field("placedAt", instant),
    ]);

    // A whole number, as the filter two lines above it reads one.
    expect(source).toContain(
      '["quantity", (raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? { filter: { quantity: Number(raw) } } : { message: "Must be a whole number" }],',
    );
    expect(source).toContain(
      '["quantity.from", (raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? { filter: { "quantity.from": Number(raw) } } : { message: "Must be a whole number" }],',
    );
    expect(source).toContain(
      '["quantity.to", (raw) => WHOLE.test(raw) && Number.isSafeInteger(Number(raw)) ? { filter: { "quantity.to": Number(raw) } } : { message: "Must be a whole number" }],',
    );
    expect(source).toContain(
      '["price.from", (raw) => DECIMAL_NUMBER.test(raw) && Number.isFinite(Number(raw)) ? { filter: { "price.from": Number(raw) } } : { message: "Must be a number" }],',
    );
    expect(source).toContain(
      '["dueOn.to", (raw) => dated(ISO_DAY, raw) ? { filter: { "dueOn.to": raw } } : { message: "Must be a day, as YYYY-MM-DD" }],',
    );
    expect(source).toContain(
      '["placedAt.from", (raw) => dated(ISO_INSTANT, raw) ? { filter: { "placedAt.from": toTheMillisecond(raw) } } : { message: "Must be a date and time in UTC, as 2030-01-21T09:30:00Z" }],',
    );
    // In the one map a filter is looked up in, so that one given twice, one
    // that holds U+0000 and one this list does not have are refused the way a
    // filter's are, by the same lines.
    expect(source.split("const FILTERS: ReadonlyMap<").length).toBe(2);
    expect(source).toContain("const reader = FILTERS.get(name);");
  });

  it("puts the least before the most, after the filters, in schema order", () => {
    const source = listed([field("price", price), field("status", text), field("dueOn", day)]);

    expect([...source.matchAll(/^\[("[^"]+"), \(raw\) =>/gm)].map((match) => match[1])).toEqual([
      '"status"',
      '"price.from"',
      '"price.to"',
      '"dueOn.from"',
      '"dueOn.to"',
      // And what a field's text contains after them all.
      '"status.contains"',
    ]);
  });

  it("reads what a field's text contains as it was sent, up to 200 code points", () => {
    const source = listed([field("title", text), field("id", { kind: "string", format: "uuid" })]);

    expect(source).toContain(
      '["title.contains", (raw) => [...raw].length <= 200 ? { filter: { "title.contains": raw } } : { message: "Must be at most 200 characters" }],',
    );
    // A uuid is no text to look in.
    expect(source).not.toContain('"id.contains"');
  });

  it("takes a number as a query spells one, and nothing a double cannot hold", () => {
    const source = listed([field("price", price)]);
    const pattern = /^const DECIMAL_NUMBER = \/(.*)\/;$/m.exec(source)?.[1] ?? "";
    const decimal = new RegExp(pattern);
    const read = (raw: string): boolean => decimal.test(raw) && Number.isFinite(Number(raw));

    expect(pattern).toBe("^-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?$");
    expect(["0", "-0", "9.5", "-12.25", "1e3", "1E-3", "1e+21", "007"].filter(read)).toEqual([
      "0",
      "-0",
      "9.5",
      "-12.25",
      "1e3",
      "1E-3",
      "1e+21",
      "007",
    ]);
    // What `Number` alone would take, or a double would overflow on.
    expect(
      [
        "",
        " ",
        "NaN",
        "Infinity",
        "-Infinity",
        "1e999",
        "0x10",
        ".5",
        "5.",
        "+5",
        " 5",
        "5 ",
        "1,5",
      ].filter(read),
    ).toEqual([]);
  });

  it("takes a day a calendar has and a time in UTC, by the patterns a record's own are held to", () => {
    const source = listed([field("dueOn", day), field("placedAt", instant)]);
    const sourceOf = (name: string): string =>
      new RegExp(`^const ${name} = /(.*)/;$`, "m").exec(source)?.[1] ?? "";
    const dated =
      (name: string) =>
      (raw: string): boolean =>
        new RegExp(sourceOf(name)).test(raw) && !raw.startsWith("0000-");

    expect(sourceOf("ISO_DAY")).toBe(ZOD_DATE);
    expect(sourceOf("ISO_INSTANT")).toBe(ZOD_DATE_TIME);
    expect(
      [
        "2030-01-21",
        "2028-02-29",
        "2030-02-30",
        "2030-1-21",
        "0000-01-01",
        "",
        "21/01/2030",
      ].filter(dated("ISO_DAY")),
    ).toEqual(["2030-01-21", "2028-02-29"]);
    expect(
      [
        "2030-01-21T09:30:00Z",
        "2030-01-21T09:30:00.5Z",
        "2030-01-21T09:30:00.123456Z",
        "2030-01-21T09:30:00+01:00",
        "2030-01-21T09:30:00",
        "2030-01-21T09:30Z",
        "2030-01-21",
        "0000-01-01T00:00:00Z",
        "",
      ].filter(dated("ISO_INSTANT")),
    ).toEqual(["2030-01-21T09:30:00Z", "2030-01-21T09:30:00.5Z", "2030-01-21T09:30:00.123456Z"]);
    // The year no calendar a database keeps has: refused here, where a
    // database asked about it would answer with an error.
    expect(source).toContain('pattern.test(raw) && !raw.startsWith("0000-");');
  });

  it("reads an end of a range of points in time as a record's own is stored", () => {
    const source = listed([field("placedAt", instant)]);

    expect(source).toContain(
      [
        'const micros = Math.round(Number(`0.${raw.slice(20, -1) || "0"}`) * 1_000_000);',
        "const rounded = new Date(",
        "  Date.parse(`${raw.slice(0, 19)}Z`) + Math.floor(micros / 1000),",
        ");",
        'const spelled = Number.isNaN(rounded.getTime()) ? "" : rounded.toISOString();',
        "",
        "return spelled.length === 24 ? spelled : `${raw.slice(0, 19)}.999Z`;",
      ].join("\n"),
    );

    // Those lines written out again, to run them. It is a copy, and the
    // expectation above is all that holds it to what is emitted.
    const toTheMillisecond = (raw: string): string => {
      const micros = Math.round(Number(`0.${raw.slice(20, -1) || "0"}`) * 1_000_000);
      const rounded = new Date(Date.parse(`${raw.slice(0, 19)}Z`) + Math.floor(micros / 1000));
      const spelled = Number.isNaN(rounded.getTime()) ? "" : rounded.toISOString();

      return spelled.length === 24 ? spelled : `${raw.slice(0, 19)}.999Z`;
    };

    expect(toTheMillisecond("2030-01-21T09:30:00Z")).toBe("2030-01-21T09:30:00.000Z");
    expect(toTheMillisecond("2030-01-21T09:30:00.5Z")).toBe("2030-01-21T09:30:00.500Z");
    // Past the third digit is no part of an end, until it rounds into one.
    expect(toTheMillisecond("2030-01-21T09:30:00.1239Z")).toBe("2030-01-21T09:30:00.123Z");
    expect(toTheMillisecond("2030-01-21T09:30:00.123456789012Z")).toBe("2030-01-21T09:30:00.123Z");
    // Rounded to the microsecond first, as what a record holds is: the end a
    // record sent as this text is found by.
    expect(toTheMillisecond("2030-01-21T09:30:00.1239995Z")).toBe("2030-01-21T09:30:00.124Z");
    // Half a microsecond that a double holds as a little less, which is how a
    // database rounds it too.
    expect(toTheMillisecond("2030-01-21T09:30:00.1259995Z")).toBe("2030-01-21T09:30:00.125Z");
    // Into the next second, and the next year.
    expect(toTheMillisecond("2030-12-31T23:59:59.9999996Z")).toBe("2031-01-01T00:00:00.000Z");
    // Out of the last year a spelling has, it stays in it.
    expect(toTheMillisecond("9999-12-31T23:59:59.9999996Z")).toBe("9999-12-31T23:59:59.999Z");
    expect(toTheMillisecond("0001-01-01T00:00:00Z")).toBe("0001-01-01T00:00:00.000Z");
  });

  it("declares what reads an end for the kinds this list has, and for no others", () => {
    const wholes = listed([field("quantity", whole)]);
    const days = listed([field("dueOn", day)]);
    const fractions = listed([field("price", price)]);

    expect(wholes).toContain("const WHOLE = ");
    expect(wholes).not.toContain("DECIMAL_NUMBER");
    expect(wholes).not.toContain("const dated");
    expect(days).toContain("const ISO_DAY = ");
    expect(days).toContain("const dated = ");
    expect(days).not.toContain("ISO_INSTANT");
    expect(days).not.toContain("toTheMillisecond");
    expect(days).not.toContain("WHOLE");
    expect(fractions).toContain("const DECIMAL_NUMBER = ");
    expect(fractions).not.toContain("WHOLE");
    expect(fractions).not.toContain("const dated");
  });

  it("is read for a list only a range narrows, and handed over as its filter", () => {
    const source = listed([field("price", price)]);

    expect(source).toContain("const { filter, issues: unread } = narrowed(query);");
    expect(source).toContain("filter,\n");
    expect(source).not.toContain("unanswerable");
    expect(source).toContain(
      " * Each parameter in `FILTERS` is an end of a range: one that ends `.from` or `.to`",
    );
  });

  it("has no parameter for a field with no range, so one sent is a name the list does not have", () => {
    const source = listed([field("status", text), field("price", price)]);

    expect(source).not.toContain('"status.from"');
    expect(source).not.toContain('"status.to"');
    // The one refusal for every name that is not in the map.
    expect(source).toContain('{ message: "Not something this list can be narrowed by" }');
  });

  it("gives way to a filter that already has the name", () => {
    const source = listed([field("total", whole), field("total.from", text)]);

    expect(source).toContain('["total.from", (raw) => ({ filter: { "total.from": raw } })],');
    expect(source.split('["total.from", ').length).toBe(2);
    expect(source).not.toContain('"total.to"');
  });
});

describe("the key decides how a URL is read", () => {
  it("answers 404 for a text key no text column holds, before storage is asked", () => {
    // This case used to pin the opposite: a text key "taken as it comes, with
    // nothing to check". A key with U+0000 in it then reached the query, and a
    // database answers that with an encoding error, which was a 500.
    const source = handlers([field("slug", text)], { key: "slug" });

    expect(source).toContain("const keyOf = (raw: string): OrderKey | undefined =>");
    // And half of a surrogate pair, which a key in a body can hold: a database's
    // driver sends a whole character for it, which is the key of another record.
    expect(source).toContain("/\\u0000|\\p{Cs}/u.test(raw) ? undefined : raw;");
    expect(source).toContain("read: async (raw) => {");
    expect(source).toContain("remove: async (raw, ifMatch) => {");
    expect(source).toContain('import type { Order, OrderKey } from "./model";');
    // Written as an escape. A real U+0000 in a source file is its own problem.
    expect(source).not.toContain("\u0000");
  });

  it("answers 404 for text that cannot be a uuid before storage is asked", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain("const keyOf = (raw: string): OrderKey | undefined =>");
    expect(source).toContain("if (id === undefined) return NOT_FOUND;");
  });

  it("reads a uuid in lower case, the one spelling a database compares and returns", () => {
    // As sent, an upper-cased key was a miss in a map and a hit in a uuid column.
    expect(handlers([field("total", text)])).toContain(
      "UUID.test(raw) ? raw.toLowerCase() : undefined;",
    );
  });

  it("reads a numbered key as a whole number and nothing looser", () => {
    const source = handlers([field("id", whole, { readOnly: true })]);

    expect(source).toContain("const parsed = /^\\d+$/.test(raw) ? Number(raw) : Number.NaN;");
  });

  it("says a create can answer 409 only where the client mints the key", () => {
    // What the API's description says, too. A key the server mints is never
    // found taken, and a comment that promised a 409 there promised an answer
    // nothing gives.
    const minted = handlers([field("total", text)]);
    const sent = handlers([field("slug", text)], { key: "slug" });

    expect(minted).toContain("create   201 with the record and its location, or 422 with issues");
    expect(minted).not.toContain("its location, 422 with issues, or 409");
    expect(sent).toContain(
      "create   201 with the record and its location, 422 with issues, or 409",
    );
    // A revise can come to one whoever mints the key.
    expect(minted).toContain("422 with issues, 404, 409, or 412");
  });

  it("writes a client-minted key into the body from the URL before validating a replace", () => {
    const source = handlers([field("slug", text)], { key: "slug" });

    expect(source).toContain("isRecord(body) ? { ...body, slug: id } : body,");
    expect(source).toContain("encodeURIComponent(String(result.record.slug))");
  });

  it("names the choices to whoever sent none of them, wherever a choice is, and has nothing to say it with elsewhere", () => {
    const choices = (message?: string): FieldShape => ({
      kind: "enum",
      options: ["low", "high"].map((value) => ({ value, label: value })),
      ...(message === undefined ? {} : { message: { text: message, authored: true } }),
    });
    const list: FieldShape = { kind: "array", of: choices() };

    [choices(), list].forEach((shape) => {
      const source = handlers([field("priority", shape)]);

      expect(source).toContain("message: optionSaid(issue),");
      expect(source).toContain('issue.message === "Select an option"');
    });
    // The schema's own sentence is its author's, and is left as it is.
    [text, choices("Pick a size")].forEach((shape) => {
      const source = handlers([field("priority", shape)]);

      expect(source).toContain("message: issue.message,");
      expect(source).not.toContain("optionSaid");
    });
  });

  it("does not rewrite the body for a key the server mints", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain("const parsed = await orderInputSchema.safeParseAsync(body);");
    expect(source).not.toContain("...body, id");
  });
});

const before = (source: string, first: string, second: string): boolean =>
  source.indexOf(first) !== -1 && source.indexOf(first) < source.indexOf(second);

describe("a body a binding could not hand over", () => {
  // One binding had a limit and answered past it with its framework's own
  // page; the other had none and parsed thirty megabytes. What a body over the
  // limit is answered with is an answer like any other, so it is decided here.
  it("is answered from a marker the binding passes in the body's place, as a 413", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain('export const TOO_LARGE = Symbol("too_large");');
    expect(source).toContain(
      'const OVER_LIMIT: OrderAnswer = { status: 413, body: { error: "too_large" } };',
    );
    expect(source).toContain('| Readonly<{ error: "too_large" }>');
    // On create and on replace, and before the body is looked at as JSON: a
    // marker is not a body the validator has anything to say about.
    // A revise as well: three operations read a body.
    expect(source.match(/if \(body === TOO_LARGE\) return OVER_LIMIT;/g)).toHaveLength(3);
    expect(before(source, "body === TOO_LARGE", "body === MALFORMED")).toBe(true);
  });

  // A body the request ran out of time before reading. Whoever sent it was
  // answered 408 by whatever keeps the time, and the record of who changed
  // what said the body was malformed (or, in Rust, too large): two accounts of
  // one request. The answer made here goes nowhere but onto that record.
  it("is answered from a marker for a body that was cut off by time, as a 408", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain('export const TIMED_OUT = Symbol("timed_out");');
    expect(source).toContain(
      'const OUT_OF_TIME: OrderAnswer = { status: 408, body: { error: "timed_out" } };',
    );
    expect(source).toContain('| Readonly<{ error: "timed_out" }>');
    // Wherever a body is read, and first: nothing else is known of a body
    // that was not read.
    expect(source.match(/if \(body === TIMED_OUT\) return OUT_OF_TIME;/g)).toHaveLength(3);
    expect(before(source, "body === TIMED_OUT", "body === TOO_LARGE")).toBe(true);
  });

  // A body was read as JSON whatever the request called it. A page of
  // another site can have a browser send text that reads as JSON, with a
  // certificate or a cookie beside it, as long as it is called one of three
  // types that are not JSON. So a body is read only where it is called JSON,
  // and what one that is not is answered with is decided here, as the rest are.
  it("is answered from a marker for a body the request did not call JSON, as a 415 with a sentence", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain('export const UNSUPPORTED = Symbol("unsupported_media_type");');
    expect(source).toContain('| Readonly<{ error: "unsupported_media_type"; message: string }>');
    expect(source).toContain(
      [
        "const NOT_SAID_JSON: OrderAnswer = {",
        "status: 415,",
        "body: {",
        'error: "unsupported_media_type",',
        `message: ${JSON.stringify(unsupportedMessage(true))},`,
        "},",
        "};",
      ].join("\n"),
    );
    // Wherever a body is read, and ahead of every other thing said of one:
    // of such a body nothing was read.
    expect(source.match(/if \(body === UNSUPPORTED\) return NOT_SAID_JSON;/g)).toHaveLength(3);
    expect(before(source, "body === UNSUPPORTED", "body === TIMED_OUT")).toBe(true);
    // And behind who is calling and which record: neither needs the body.
    expect(before(source, "if (id === undefined) return NOT_FOUND;", "body === UNSUPPORTED")).toBe(
      true,
    );
  });

  it("names a file of records in that sentence only where a create takes one", () => {
    const replacing = handlers([field("total", text)], { operations: ["update"] });

    expect(unsupportedMessage(true)).toBe(
      "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json, or a file of records, with Content-Type: text/csv.",
    );
    expect(unsupportedMessage(false)).toBe(
      "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json.",
    );
    expect(replacing).toContain(JSON.stringify(unsupportedMessage(false)));
    expect(replacing).not.toContain("text/csv");
  });

  it("calls a body JSON under application/json alone, in any case and with any parameters", () => {
    const source = handlers([field("total", text)]);
    const starts = source.indexOf("export const sendsJson = ");
    // To the comment of what is declared next.
    const declared = starts < 0 ? "" : source.slice(starts, source.indexOf("/**", starts));
    const sendsJson = new Function(
      `${
        ts.transpileModule(declared.replace(/^export /, ""), {
          compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
        }).outputText
      }\nreturn sendsJson;`,
    )() as (contentType: string | undefined) => boolean;

    expect(declared).not.toBe("");
    [
      "application/json",
      "Application/JSON",
      "application/json; charset=utf-8",
      "application/json;charset=UTF-8",
      " \tapplication/json \t; charset=utf-8",
    ].forEach((type) => expect(sendsJson(type), type).toBe(true));
    [
      undefined,
      "",
      // What a browser sends for a page of another site without asking first.
      "text/plain",
      "text/plain;charset=UTF-8",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      // Another format's name for itself, and names that only look like it.
      "application/merge-patch+json",
      "application/problem+json",
      "application/jsonx",
      "application/json5",
      "text/json",
      "json",
      "application/json, text/plain",
      "text/plain; application/json",
      "text/csv",
      // Not ASCII: read as no header at all, as the Rust output reads it.
      "application/json; charset=\u00fctf-8",
    ].forEach((type) => expect(sendsJson(type), String(type)).toBe(false));
  });

  it("states the limit once, for every binding to read a body up to", () => {
    const source = handlers([field("total", text)]);

    // 100 kB, where Express's own parser already drew the line.
    expect(MAX_BODY_BYTES).toBe(102_400);
    expect(source).toContain(`export const MAX_BODY_BYTES = ${MAX_BODY_BYTES};`);
  });

  it("looks at the key first on a replace: text that cannot be a key names no record", () => {
    const source = handlers([field("total", text)], { operations: ["update"] });

    expect(before(source, "if (id === undefined) return NOT_FOUND;", "body === TOO_LARGE")).toBe(
      true,
    );
  });

  it("declares none of it where no operation reads a body", () => {
    const readOnly = handlers([field("total", text)], { operations: ["list", "read", "delete"] });

    // Declared and never used would not compile under `noUnusedLocals`, and a
    // status no handler answers with would let a binding compare against it.
    expect(readOnly).not.toContain("TOO_LARGE");
    expect(readOnly).not.toContain("MAX_BODY_BYTES");
    expect(readOnly).not.toContain("too_large");
    expect(readOnly).not.toContain("413");
    expect(readOnly).not.toContain("415");
    expect(readOnly).not.toContain("UNSUPPORTED");
    expect(readOnly).not.toContain("sendsJson");
    expect(readOnly).not.toContain("TIMED_OUT");
    expect(readOnly).not.toContain("408");
  });
});

describe("what storage cannot hold is refused before a repository is asked", () => {
  it("checks a validated body on create and on replace, and never without one", () => {
    const all = handlers([field("total", text)]);
    const readOnly = handlers([field("total", text)], { operations: ["list", "read", "delete"] });

    // And on a revise, which hands its refusal to the repository to hand back,
    // and on each record of a file taken in.
    expect(all.match(/const refused = unstorable\(parsed\.data\);/g)).toHaveLength(4);
    expect(all.match(/if \(refused\.length > 0\) return rejected\(refused\);/g)).toHaveLength(2);
    expect(all).toContain('? { kind: "refuse", refusal: rejected(refused) }');
    expect(before(all, "unstorable(parsed.data)", "await repository.create(parsed.data)")).toBe(
      true,
    );
    expect(
      before(all, "repository.create(parsed.data)", "repository.update(id, parsed.data)"),
    ).toBe(true);
    // No body is read, so there is nothing to walk and nothing to declare:
    // an unused helper is a compile error where this code lands.
    expect(readOnly).not.toContain("unstorable");
    expect(readOnly).not.toContain("MAX_DEPTH");
    // What refuses is still declared: a list refuses a query it cannot read.
    expect(readOnly.match(/const rejected = /g)).toHaveLength(1);
    expect(all.match(/const rejected = /g)).toHaveLength(1);
    expect(handlers([field("total", text)], { operations: ["read", "delete"] })).not.toContain(
      "rejected",
    );
  });

  it("walks by counting levels, with nothing that calls itself", () => {
    const source = handlers([field("total", text)]);
    const walk = source.slice(
      source.indexOf("const unstorable ="),
      // Where the handlers begin: they call it, and nothing before them may.
      source.indexOf("const answering ="),
    );

    expect(source).toContain("const MAX_DEPTH = 64;");
    expect(source).toContain("Array.from({ length: MAX_DEPTH }).reduce<");
    // A recursive walk overflows the stack on the very body it has to refuse.
    expect(walk.match(/unstorable\(/g)).toBeNull();
    expect(source.match(/contents\(/g)).toBeNull();
    // U+0000, and half a surrogate pair: written as escapes, not as the characters.
    expect(source).toContain("const UNSTORABLE_TEXT = /\\u0000|\\p{Cs}/u;");
  });

  it("refuses year 0000 in a field a table holds as a date, and only where there is one", () => {
    const dated = handlers([
      field("placedAt", instant),
      field("due-by", day, { optional: true }),
      // The server's own stamp is never read from a body.
      field("createdAt", instant, { readOnly: true }),
      field("heldAt", { kind: "date", time: false, encoding: "date-object", coerce: true }),
    ]);
    const undated = handlers([field("total", text)]);

    expect(dated).toContain('{ path: "placedAt", value: input.placedAt },');
    expect(dated).toContain('{ path: "due-by", value: input["due-by"] },');
    expect(dated).not.toContain('path: "createdAt"');
    // Made of what was sent, so in whatever year that said.
    expect(dated).toContain('{ path: "heldAt", value: input.heldAt },');
    expect(dated).toContain("value.getUTCFullYear() < 1 || value.getUTCFullYear() > 9999");
    // And no question about text is asked where no date is text.
    const moments = handlers([
      field("heldAt", { kind: "date", time: false, encoding: "date-object", coerce: true }),
    ]);

    expect(moments).toContain("value instanceof Date &&");
    expect(moments).not.toContain('value.startsWith("0000-")');
    expect(dated).toContain(
      "const refused = [...unstorable(parsed.data), ...undatable(parsed.data)];",
    );
    expect(dated).toContain('import type { Order, OrderInput, OrderKey } from "./model";');
    expect(undated).not.toContain("undatable");
    expect(undated).not.toContain("OrderInput");
  });

  it("refuses a text key no URL can end in, on create alone", () => {
    const source = handlers([field("slug", text)], { key: "slug" });

    expect(source).toContain('key === "" || key === "." || key === ".."');
    expect(source).toContain('? [{ path: "slug", message: "Cannot be the last part of a URL" }]');
    expect(source).toContain(
      "const refused = [...unaddressable(parsed.data.slug), ...unstorable(parsed.data)];",
    );
    // A replace takes its key from the URL, which addressed something. A
    // file's records are each a create.
    expect(source.match(/unaddressable\(parsed/g)).toHaveLength(2);
  });

  it("refuses a negative number as a key, which the URL reader would never read back", () => {
    const source = handlers([field("order-no", whole)], { key: "order-no" });

    expect(source).toContain("const unaddressable = (key: number): readonly OrderIssue[] =>");
    expect(source).toContain('key < 0 ? [{ path: "order-no", message: "Must not be negative" }]');
    expect(source).toContain('...unaddressable(parsed.data["order-no"]),');
  });

  it("has no key to check where the server mints it, a client's uuid is one, or nothing is created", () => {
    const minted = handlers([field("id", whole, { readOnly: true })]);
    const clientUuid = handlers([field("id", uuid)]);
    const neverCreated = handlers([field("slug", text)], {
      key: "slug",
      operations: ["read", "update"],
    });

    expect(minted).not.toContain("unaddressable");
    expect(clientUuid).not.toContain("unaddressable");
    // Declared and never called would not compile under `noUnusedLocals`.
    expect(neverCreated).not.toContain("unaddressable");
    expect(neverCreated).toContain("const refused = unstorable(parsed.data);");
  });
});

describe("what the folder's index re-exports", () => {
  it("is the factory and the types, and not the marker a binding passes for a bad body", () => {
    const { binding } = emit([field("total", text)]);

    expect(binding.handlersModule).toBe("handlers");
    expect(binding.publicValues["handlers"]).toEqual(["createOrderHandlers"]);
    expect(binding.publicTypes["handlers"]).toEqual([
      "OrderIssue",
      // An issue of a file taken in, at its row: there is a create.
      "OrderRowIssue",
      "OrderProblem",
      "OrderAnswer",
      // How a request arrived, which whatever calls a handler hands it.
      "Arrived",
      "AuditEntry",
      "Audit",
      "OrderHandlers",
    ]);
  });

  it("leaves out the issue type when no operation can refuse a request", () => {
    const { binding } = emit([field("total", text)], { operations: ["read", "delete"] });

    expect(
      emit([field("total", text)], { operations: ["list"] }).binding.publicTypes["handlers"],
    ).toContain("OrderIssue");
    expect(binding.publicTypes["handlers"]).toEqual([
      "OrderProblem",
      "OrderAnswer",
      // It deletes, and so has something to put on record.
      "Arrived",
      "AuditEntry",
      "Audit",
      "OrderHandlers",
    ]);
  });

  it("names the routes factory itself, so every API adapter exports the same one", () => {
    expect(emit([field("total", text)]).binding.names.routesFactory).toBe("createOrderRoutes");
  });

  it("names the route parameter a key is read from after the resource, never `id`", () => {
    const purchase = resourceFromForm(
      { name: "PurchaseOrder", fields: [field("total", text)], diagnostics: [] },
      {},
    );

    // Every binding and the description spell this one name. `id` is what a
    // parent route calls its own parameter, and Hono hands a route both.
    expect(emit([field("total", text)]).binding.names.keyParameter).toBe("orderKey");
    expect(purchase.kind === "ok" ? serverNames(purchase.value).keyParameter : "").toBe(
      "purchaseOrderKey",
    );
  });
});

describe("a revise", () => {
  it("validates the record's own fields with the body's put in their place", () => {
    const source = handlers([
      field("total", text),
      field("createdAt", instant, { readOnly: true }),
    ]);

    // The key the schema does not declare, and the stamp, are not a body's to set.
    expect(source).toContain('const OWNED: readonly string[] = ["id","createdAt"];');
    expect(source).toContain(
      "...Object.entries(current).filter(([name]) => !OWNED.includes(name)),",
    );
    expect(source).toContain("...Object.entries(body),");
    expect(source).toContain(").filter(([, value]) => value !== null),");
    expect(source).toContain("isRecord(body) ? revisedBy(current, body) : body,");
  });

  it("keeps null where every record has the field and null is one of its values", () => {
    const nullable: FieldNode = { ...field("room", text), nullable: true };
    const blank: FieldNode = { ...field("note", text, { optional: true }), nullable: true };
    const source = handlers([nullable, blank]);

    // `room` is required and may be null: null is what was asked for. `note`
    // may be left out, so null is its blank and it is left out.
    expect(source).toContain('.filter(([name, value]) => value !== null || name === "room"),');
  });

  it("writes the key from the URL over whatever a body names, where a client mints it", () => {
    const source = handlers([field("slug", text), field("total", text)], { key: "slug" });

    expect(source).toContain("isRecord(body) ? { ...revisedBy(current, body), slug: id } : body,");
    // Nothing is the server's here, so nothing is taken out of the record.
    expect(source).not.toContain("OWNED");
    expect(source).toContain("...Object.entries(current),");
  });

  it("is decided by the repository's answer, with no way for one to go unanswered", () => {
    const source = handlers([field("total", text)]);

    expect(source).toContain(
      "revise: (id: string, sent: () => Promise<unknown>, ifMatch: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    expect(source).toContain("await repository.revise(id, async (current) => {");
    expect(source).toContain(
      "const revisedAs = (revision: OrderRevision<OrderAnswer>): OrderAnswer => {",
    );
    expect(source).toContain(
      ['case "missing":', "return NOT_FOUND;", 'case "contended":', "return CONTENDED;"].join("\n"),
    );
    expect(source).toContain(
      'const CONTENDED: OrderAnswer = { status: 409, body: { error: "conflict" } };',
    );
    expect(source).toContain(
      "| Readonly<{ status: 400 | 404 | 408 | 409 | 412 | 413 | 415 | 422; body: OrderProblem }>",
    );
  });

  it("is not there without an update", () => {
    const source = handlers([field("total", text)], { operations: ["list", "read", "create"] });

    expect(source).not.toContain("revise");
    expect(source).not.toContain("revisedBy");
    expect(source).not.toContain("CONTENDED");
    expect(source).not.toContain("isRecord");
  });
});

describe("who may", () => {
  // That a guarded resource *refuses* the right callers is asserted where the
  // handlers run: a created project's own tests, through every framework's
  // routes. Here it is what is emitted, and that nothing is where no rule is.

  const guardedKit = (guard: Guard, options: ResourceOptions = {}): ServerKitOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", text)], diagnostics: [] },
      options,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      guard,
    });
  };
  const handlersOf = (kit: ServerKitOutput): string =>
    kit.files.find((file) => file.path === "handlers.ts")?.content ?? "";
  const signedIn = { kind: "signed-in" } as const;
  const anyone = { kind: "anyone" } as const;
  const maintainers = { kind: "roles", roles: ["maintainer"] } as const;
  const everyOperation = (grant: NonNullable<Guard["access"]["list"]>): Guard["access"] => ({
    list: grant,
    read: grant,
    create: grant,
    update: grant,
    delete: grant,
  });

  it("emits the module a project with no rules gets, to the character, when every rule is open", () => {
    const open = guardedKit({ access: everyOperation(anyone), challenge: "Bearer" });

    expect(handlersOf(open)).toBe(handlers([field("total", text)]));
    expect(open.binding.guard).toBeUndefined();
  });

  it("puts the caller first in every handler, and asks whether they may before anything else", () => {
    const emitted = handlersOf(
      guardedKit({
        access: { ...everyOperation(signedIn), delete: maintainers },
        challenge: "Bearer",
      }),
    );

    expect(emitted).toContain(
      "list: (caller: Caller, url: string, accept: string | undefined) => Promise<OrderAnswer>;",
    );
    // And how the request arrived last, where the operation is put on record.
    expect(emitted).toContain(
      "revise: (caller: Caller, id: string, sent: () => Promise<unknown>, ifMatch: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    expect(emitted).toContain("create: async (caller, sent) => {");
    // Before the body is read at all, and not only before it is looked at: a
    // caller who may not is told so with what they sent still on the wire. A
    // handler is handed a way of reading the body, and the first call of it
    // in the module is the create's, after the create has asked.
    expect(emitted.indexOf("const denied = refusal(caller, MAY.create);")).toBeLessThan(
      emitted.indexOf("const body = await sent();"),
    );
    expect(emitted.indexOf("const body = await sent();")).toBeLessThan(
      emitted.indexOf("if (body === TOO_LARGE) return OVER_LIMIT;"),
    );
    // Every operation that takes a body asks first, and a replace and a revise
    // also know their key could be one, before any of the three reads it.
    expect(
      emitted
        .split("const body = await sent();")
        .slice(0, -1)
        .map((ahead) => ahead.slice(ahead.lastIndexOf("async (caller, ")))
        .map((ahead) => [
          ahead.includes("if (denied !== undefined) return denied;"),
          ahead.includes("if (id === undefined) return NOT_FOUND;"),
        ]),
    ).toEqual([
      [true, false],
      [true, true],
      [true, true],
    ]);
    // A revise is an update, to whoever wrote the rules.
    expect(emitted.split("refusal(caller, MAY.update)")).toHaveLength(3);
    expect(emitted).toContain("refusal(caller, MAY.delete)");
  });

  it("writes the rules out as a table, in the config's own words", () => {
    const emitted = handlersOf(
      guardedKit({
        access: {
          list: anyone,
          read: signedIn,
          create: maintainers,
          update: maintainers,
          delete: { kind: "roles", roles: ["admin", "owner"] },
        },
        challenge: "Bearer",
      }),
    );

    expect(emitted).toContain('list: "anyone",');
    expect(emitted).toContain('read: "signed-in",');
    expect(emitted).toContain('create: ["maintainer"],');
    expect(emitted).toContain('delete: ["admin", "owner"],');
    expect(emitted).toContain('challenge: "Bearer",');
  });

  it("declares a 403 only where some operation asks for a role", () => {
    const withoutRoles = handlersOf(
      guardedKit({ access: everyOperation(signedIn), challenge: "Bearer" }),
    );
    const withRoles = handlersOf(
      guardedKit({
        access: { ...everyOperation(signedIn), delete: maintainers },
        challenge: "Bearer",
      }),
    );

    expect(withoutRoles).toContain('Readonly<{ error: "unauthenticated" }>');
    expect(withoutRoles).not.toContain("forbidden");
    expect(withoutRoles).not.toContain("403");
    expect(withRoles).toContain('Readonly<{ error: "forbidden" }>');
    expect(withRoles).toContain("status: 400 | 403 | 404");
  });

  it("gives a 401 a challenge of its own to carry, which the other problems do not", () => {
    const emitted = handlersOf(
      guardedKit({ access: everyOperation(signedIn), challenge: "Bearer" }),
    );

    expect(emitted).toContain("| Readonly<{ status: 401; body: OrderProblem; challenge: string }>");
  });

  it("exports the two types an app's `identify` is written against, and tells the adapters", () => {
    const kit = guardedKit({ access: everyOperation(signedIn), challenge: "Bearer" });

    expect(kit.binding.publicTypes["handlers"]).toEqual(
      expect.arrayContaining(["Caller", "Identify"]),
    );
    expect(kit.binding.guard?.challenge).toBe("Bearer");
    expect(emit([field("total", text)]).binding.publicTypes["handlers"]).not.toContain("Caller");
  });

  it("shuts an operation its rules leave out, to everybody, and does not open it", () => {
    // The commands never hand over rules with a gap: they stop at one. This
    // is what whoever calls the emitter with one gets, and it used to be an
    // open route in a resource that otherwise asked who was calling.
    const kit = guardedKit({ access: { list: signedIn, read: signedIn }, challenge: "Bearer" });
    const emitted = handlersOf(kit);

    expect(emitted).toContain('read: "signed-in",');
    expect(emitted).toContain("create: [],");
    expect(emitted).toContain("update: [],");
    expect(emitted).toContain("delete: [],");
    expect(emitted).not.toContain('"anyone",');
    // Shut means 403 to a caller who is known, so the answer is declared.
    expect(emitted).toContain('Readonly<{ error: "forbidden" }>');
    expect(kit.binding.guard?.access.delete).toEqual({ kind: "roles", roles: [] });
  });

  it("asks of a resource whose only stated rules are open ones, because the rest are shut", () => {
    const kit = guardedKit({ access: { list: anyone }, challenge: "Bearer" });

    expect(kit.binding.guard).toBeDefined();
    expect(handlersOf(kit)).toContain("refusal(caller, MAY.create)");
  });

  it("asks only about the operations the resource has", () => {
    const emitted = handlersOf(
      guardedKit(
        { access: { list: signedIn, read: signedIn }, challenge: "Bearer" },
        { operations: ["list", "read"] },
      ),
    );

    expect(emitted).not.toContain("create:");
    expect(emitted).toContain("refusal(caller, MAY.read)");
  });

  it("puts who tried on record, where the resource asks who is calling", () => {
    const emitted = handlersOf(
      guardedKit({ access: everyOperation(signedIn), challenge: "Bearer" }),
    );

    // Required in every entry made of an answer, and not optional: a guarded
    // resource's write with nobody named against it does not compile.
    expect(emitted).toContain(
      "const entry = (which: string | undefined, status: number, created?: number): AuditEntry & Readonly<{ caller: Caller }> => ({",
    );
    // Optional in the type, for the one entry that has none: of an attempt
    // whose sender could not be found out, which no handler is asked.
    expect(emitted).toContain(
      [
        "  /**",
        "   * Who tried, as the app identified them. Absent where it could not find out",
        "   * (`Identify` rejected), which is this service's failure: the request is",
        "   * answered 500, and is on record by nobody named.",
        "   */",
        "  caller?: Caller;",
      ].join("\n"),
    );
    expect(emitted).toContain(
      [
        'export const unidentified = (operation: AuditEntry["operation"], key: string | undefined, arrived: Arrived): AuditEntry => ({',
        'resource: "orders",',
        "operation,",
        "...(key === undefined ? {} : { key }),",
        "status: 500,",
        "...arrived,",
        "});",
      ].join("\n"),
    );
    // And none for a resource that asks nobody who they are: every request
    // of its is one a handler answers.
    expect(handlers([field("total", text)])).not.toContain("unidentified");
    expect(emitted).toContain(
      'recorded("create", caller, undefined, arrived, handlers.create(caller, sent, arrived))',
    );
    expect(emitted).toContain(
      'recorded("remove", caller, raw, arrived, handlers.remove(caller, raw, ifMatch, arrived))',
    );
  });
});

describe("what is put on record", () => {
  it("is every attempt to change a record, and nothing of a read", () => {
    const all = handlers([field("total", text)]);

    expect(all).toContain(
      "export const createOrderHandlers = (repository: OrderRepository, audit?: Audit): OrderHandlers => {",
    );
    expect(all).toContain('operation: "create" | "update" | "revise" | "remove";');
    expect(all).toContain(
      'create: (sent, arrived) => recorded("create", undefined, arrived, handlers.create(sent, arrived)),',
    );
    expect(all).toContain(
      'recorded("update", raw, arrived, handlers.update(raw, sent, ifMatch, arrived)),',
    );
    expect(all).toContain(
      'recorded("revise", raw, arrived, handlers.revise(raw, sent, ifMatch, arrived)),',
    );
    expect(all).toContain(
      'recorded("remove", raw, arrived, handlers.remove(raw, ifMatch, arrived)),',
    );
    expect(all).not.toContain('recorded("list"');
    expect(all).not.toContain('recorded("read"');
    // Nobody is asked who they are, so nobody is named: no handler takes a
    // caller, and no entry has one. (The word itself is in the module: what a
    // request's headers said is the caller's word, and a comment says so.)
    expect(all).not.toContain("Caller");
    expect(all).not.toContain("(caller");
    expect(all).not.toContain("caller,\n");
  });

  it("goes around the handlers, whose own text is what it was", () => {
    const all = handlers([field("total", text)]);

    // What an operation means is one object, the same whether or not anything
    // is listening. An entry is read off what it answered.
    expect(all).toContain("const answering = (repository: OrderRepository): OrderHandlers => ({");
    expect(all).toContain("const handlers = answering(repository);");
    expect(all).toContain("if (audit === undefined) return handlers;");
    expect(all).toContain("answer.status,\n");
    // And how many records a file stored, off the one 201 with no location.
    expect(all).toContain(
      'answer.status === 201 && !("location" in answer) ? answer.body.created : undefined,\n),\n);',
    );
    // And off what it failed with, when it did not answer at all.
    expect(all).toContain("await audit(entry(key, 500));");
    expect(all).toContain("throw failure;");
  });

  it("reads the key of a created record off the answer, only where records are created", () => {
    const creating = handlers([field("total", text)], { operations: ["read", "create"] });
    const deleting = handlers([field("total", text)], { operations: ["read", "delete"] });

    expect(creating).toContain('operation: "create";');
    // Off the answer that has a location: a file taken in is a 201 too, and
    // names no one record.
    expect(creating).toContain('"location" in answer ? decodeURIComponent(answer.location) : key,');
    expect(deleting).toContain('operation: "remove";');
    // No answer of its handlers is a 201: comparing with one would not compile.
    expect(deleting).not.toContain("answer.status === 201");
    expect(deleting).not.toContain('"location" in answer');
  });

  it("is nothing at all for a resource that changes nothing", () => {
    const readOnly = handlers([field("total", text)], { operations: ["list", "read"] });

    expect(readOnly).not.toContain("Audit");
    expect(readOnly).not.toContain("answering");
    expect(readOnly).toContain(
      "export const createOrderHandlers = (repository: OrderRepository): OrderHandlers => ({",
    );
    expect(
      emit([field("total", text)], { operations: ["list", "read"] }).binding.publicTypes[
        "handlers"
      ],
    ).not.toContain("Audit");
  });
});

// The same, in a project that says reads are kept too (`"audit":
// "reads-and-writes"` under `"server"`). What is said above is what a project
// gets that leaves the setting out, and that must stay so to the character:
// a project regenerated by a newer formation has not asked for anything.
describe("what is put on record where the project keeps reads too", () => {
  const kit = (
    audited: Audited | undefined,
    options: ResourceOptions = {},
    guard?: Guard,
  ): ServerKitOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", text)], diagnostics: [] },
      options,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      ...(guard === undefined ? {} : { guard }),
      ...(audited === undefined ? {} : { audited }),
    });
  };
  const handlersOf = (output: ServerKitOutput): string =>
    output.files.find((file) => file.path === "handlers.ts")?.content ?? "";
  const signedIn = { kind: "signed-in" } as const;
  const asking: Guard = {
    access: {
      list: signedIn,
      read: signedIn,
      create: signedIn,
      update: signedIn,
      delete: signedIn,
    },
    challenge: "Bearer",
  };
  /** Every set of operations a case below is about, with and without a caller. */
  const SHAPES: readonly ResourceOptions[] = [
    {},
    { operations: ["list", "read"] },
    { operations: ["read", "create"] },
    { operations: ["list", "delete"] },
    { operations: ["create"] },
  ];

  it("is every read beside every attempt to change a record", () => {
    const all = handlersOf(kit("reads-and-writes"));

    expect(all).toContain(
      'operation: "list" | "read" | "create" | "update" | "revise" | "remove";',
    );
    // A list names no record. A read names the one its address did.
    expect(all).toContain(
      'list: (url, accept, arrived) => recorded("list", undefined, arrived, handlers.list(url, accept, arrived)),',
    );
    expect(all).toContain(
      'read: (raw, arrived) => recorded("read", raw, arrived, handlers.read(raw, arrived)),',
    );
    // The writes are put on record as they were.
    expect(all).toContain(
      'create: (sent, arrived) => recorded("create", undefined, arrived, handlers.create(sent, arrived)),',
    );
    expect(all).toContain(
      'recorded("remove", raw, arrived, handlers.remove(raw, ifMatch, arrived)),',
    );
    // Read off the answer, like any other: a refused read is on record as refused.
    expect(all).toContain("answer.status,");
  });

  it("says who asked, where the resource asks who is calling", () => {
    const all = handlersOf(kit("reads-and-writes", {}, asking));

    expect(all).toContain(
      'list: (caller, url, accept, arrived) => recorded("list", caller, undefined, arrived, handlers.list(caller, url, accept, arrived)),',
    );
    expect(all).toContain(
      'read: (caller, raw, arrived) => recorded("read", caller, raw, arrived, handlers.read(caller, raw, arrived)),',
    );
    expect(all).toContain(
      "   * Who asked, as the app identified them. Absent where it could not find out",
    );
    expect(all).toContain("  caller?: Caller;");
    expect(all).toContain(
      " * What goes on record of a request whose sender could not be found out",
    );
  });

  it("is on record for a resource that changes nothing, which then takes somewhere to put it", () => {
    const readOnly = kit("reads-and-writes", { operations: ["list", "read"] });
    const emitted = handlersOf(readOnly);

    expect(emitted).toContain(
      "export const createOrderHandlers = (repository: OrderRepository, audit?: Audit): OrderHandlers => {",
    );
    expect(emitted).toContain('operation: "list" | "read";');
    expect(emitted).toContain(
      'list: (url, accept, arrived) => recorded("list", undefined, arrived, handlers.list(url, accept, arrived)),',
    );
    // No answer of its handlers is a 201: comparing with one would not compile.
    expect(emitted).not.toContain("answer.status === 201");
    expect(readOnly.binding.publicTypes["handlers"]).toContain("Audit");
  });

  it("puts on record only the reads a resource has", () => {
    const emitted = handlersOf(kit("reads-and-writes", { operations: ["read", "create"] }));

    expect(emitted).toContain('operation: "read" | "create";');
    expect(emitted).not.toContain('recorded("list"');
  });

  it("says in the module that reads are kept, and not that they are not", () => {
    const emitted = handlersOf(kit("reads-and-writes"));

    expect(emitted).toContain("What is put on record of one request about an order");
    expect(emitted).not.toContain("attempt to change an order");
    // And the module that keeps none says the other thing, as it always did.
    expect(handlersOf(kit(undefined))).toContain("attempt to change an order");
  });

  it("says of the one function that puts things on record what it puts there", () => {
    const kept = handlersOf(kit("reads-and-writes"));
    const leftOut = handlersOf(kit(undefined));

    // Over a function that records a read, "an attempt" reads as the changes alone.
    expect(kept).toContain(
      "Puts a request on record, one that only reads as much as an attempt to",
    );
    expect(kept).not.toContain("Puts an attempt on record");
    expect(kept).toContain("A request that failed here, and not for anything that was sent");
    expect(kept).not.toContain("An attempt that failed here");
    expect(leftOut).toContain("Puts an attempt on record");
    expect(leftOut).toContain("An attempt that failed here, and not for anything that was sent");
  });

  it.each(SHAPES)(
    "writes what it always wrote where the setting is left out, or says writes: %j",
    (options) => {
      [undefined, asking].forEach((guard) => {
        const leftOut = kit(undefined, options, guard);

        const written = kit("writes", options, guard);
        const { audited: _audited, ...binding } = written.binding;

        // Every file, to the character. And everything a web framework's
        // adapter is handed, but the setting itself, which it is handed as
        // it was given.
        expect(written.files).toEqual(leftOut.files);
        expect(binding).toEqual(leftOut.binding);
        expect(handlersOf(leftOut)).not.toContain('recorded("list"');
        expect(handlersOf(leftOut)).not.toContain('recorded("read"');
      });
    },
  );

  it.each(SHAPES)("changes nothing but the handlers and what they export: %j", (options) => {
    const leftOut = kit(undefined, options);
    const kept = kit("reads-and-writes", options);
    const others = (output: ServerKitOutput): ServerKitOutput["files"] =>
      output.files.filter((file) => file.path !== "handlers.ts" && file.path !== "index.ts");

    expect(others(kept)).toEqual(others(leftOut));
  });
});

// How a request arrived (`emit-arrival.ts`): which request it was and where it
// came from, handed to a handler by whatever binds it to a web framework, and
// written into the entry. What `arrivalOf` keeps of a request's headers is
// tested where it is run (`emit-arrival.test.ts`). What is tested here is the
// seam: which handlers take one, and what an entry is made of.
describe("how a request arrived, in what is put on record", () => {
  const kit = (
    audited: Audited | undefined,
    options: ResourceOptions = {},
    guard?: Guard,
  ): ServerKitOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", text)], diagnostics: [] },
      options,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      ...(guard === undefined ? {} : { guard }),
      ...(audited === undefined ? {} : { audited }),
    });
  };
  const handlersOf = (output: ServerKitOutput): string =>
    output.files.find((file) => file.path === "handlers.ts")?.content ?? "";
  const signedIn = { kind: "signed-in" } as const;
  const asking: Guard = {
    access: {
      list: signedIn,
      read: signedIn,
      create: signedIn,
      update: signedIn,
      delete: signedIn,
    },
    challenge: "Bearer",
  };
  /** The text of the function that makes an entry, in a handlers module. */
  const entryOf = (source: string): string =>
    source.slice(
      source.indexOf("const entry = ("),
      source.indexOf("});", source.indexOf("const entry = (")),
    );

  it("is taken last by each handler that is put on record, and by no other", () => {
    const writes = handlersOf(kit(undefined));
    const reads = handlersOf(kit("reads-and-writes"));

    // A project that keeps its writes: a read is not put on record, and its
    // handler is the handler it was. One written by hand against it compiles
    // as it stands.
    expect(writes).toContain(
      "list: (url: string, accept: string | undefined) => Promise<OrderAnswer>;",
    );
    expect(writes).toContain("read: (id: string) => Promise<OrderAnswer>;");
    expect(writes).toContain(
      "create: (sent: () => Promise<unknown>, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    expect(writes).toContain(
      "update: (id: string, sent: () => Promise<unknown>, ifMatch: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    expect(writes).toContain(
      "remove: (id: string, ifMatch: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    // And one that keeps its reads too.
    expect(reads).toContain(
      "list: (url: string, accept: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
    expect(reads).toContain("read: (id: string, arrived: Arrived) => Promise<OrderAnswer>;");
  });

  it("comes after the caller and everything else, where the resource asks who is calling", () => {
    expect(handlersOf(kit(undefined, {}, asking))).toContain(
      "remove: (caller: Caller, id: string, ifMatch: string | undefined, arrived: Arrived) => Promise<OrderAnswer>;",
    );
  });

  it("is declared with the entry it goes into, and exported with it", () => {
    const recording = kit(undefined);
    const source = handlersOf(recording);

    expect(source.split("export type Arrived = Readonly<{").length).toBe(2);
    expect(source.indexOf("export type Arrived = ")).toBeLessThan(
      source.indexOf("export type AuditEntry = "),
    );
    // An entry is what it was, and how the request arrived.
    expect(source).toContain("}> & Arrived;");
    expect(recording.binding.publicTypes["handlers"]).toContain("Arrived");
  });

  it("is nothing at all in a resource with nothing to put on record", () => {
    const readOnly = kit(undefined, { operations: ["list", "read"] });

    expect(handlersOf(readOnly)).not.toContain("Arrived");
    expect(handlersOf(readOnly)).not.toContain("arrived");
    expect(readOnly.binding.publicTypes["handlers"]).not.toContain("Arrived");
  });

  // One order, which is the order the Rust output declares an entry's fields
  // in: a line is then the same line whichever service wrote it, and the two
  // are held to that where both are run (the golden Rust example's spec).
  it("goes into an entry after everything else, in the one order every entry is written in", () => {
    const parts = [
      'resource: "orders",',
      "operation,",
      "...(which === undefined ? {} : { key: which }),",
      "caller,",
      "status,",
      "...(returned === undefined ? {} : { returned }),",
      "...arrived,",
    ];
    const written = entryOf(handlersOf(kit("reads-and-writes", {}, asking)));
    const places = parts.map((part) => written.indexOf(part));

    expect(places.filter((place) => place === -1)).toEqual([]);
    expect([...places].sort((left, right) => left - right)).toEqual(places);
  });

  it("is in the entry of a request that failed as much as of one that was answered", () => {
    const source = handlersOf(kit(undefined));

    // One function makes both, so neither can leave out what the other has.
    expect(source).toContain("await audit(entry(key, 500));");
    expect(source.split("...arrived,").length).toBe(2);
  });

  it("has a created record's key where a key is, and not after who created it", () => {
    const source = handlersOf(kit(undefined, {}, asking));

    expect(source).toContain('"location" in answer ? decodeURIComponent(answer.location) : key,');
    expect(entryOf(source).indexOf("{ key: which }")).toBeLessThan(
      entryOf(source).indexOf("caller,"),
    );
  });
});

// How many records a list handed over: the one thing an entry says of what a
// read was answered with. Only where lists are put on record at all.
describe("how many records a list handed over, in what is put on record", () => {
  const handlersOf = (audited: Audited | undefined, options: ResourceOptions = {}): string => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("total", text)], diagnostics: [] },
      options,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return (
      emitServerKit({
        resource: outcome.value,
        schemaModule: "schema",
        schemaExport: "orderSchema",
        schemaOrigin: "generated",
        ...(audited === undefined ? {} : { audited }),
      }).files.find((file) => file.path === "handlers.ts")?.content ?? ""
    );
  };

  it("is read off the page a list was answered with, and off nothing else", () => {
    const source = handlersOf("reads-and-writes");

    expect(source).toContain("  returned?: number;");
    expect(source).toContain(
      'operation === "list" && answer.status === 200 ? ("csv" in answer ? answer.rows : (answer.body as OrderPage).items.length) : undefined,',
    );
  });

  it("is not in a project that keeps no reads, which puts no list on record", () => {
    const source = handlersOf(undefined);

    expect(source).not.toContain("returned");
    expect(source).not.toContain("OrderPage).items.length");
  });

  it("is not in a resource with no list, though its reads are kept", () => {
    const source = handlersOf("reads-and-writes", { operations: ["read", "create"] });

    expect(source).toContain('recorded("read"');
    expect(source).not.toContain("returned");
  });

  it("says nothing of what a list was asked for: a filter's value is a record's value", () => {
    const source = handlersOf("reads-and-writes");
    const entry = source.slice(
      source.indexOf("const entry = ("),
      source.indexOf("const answer = await attempt"),
    );

    // The URL is the handler's, and an entry is made without it.
    expect(entry).not.toContain("url");
    expect(entry).not.toContain("query");
  });
});

describe("whether If-Match names the record as it is held", () => {
  // The emitted `matches`, run, over a `versionOf` that counts how often it
  // is asked: a record's version is its JSON written out and hashed, which is
  // the whole cost of the question.
  const matching = (): Readonly<{
    matches: (ifMatch: string, record: unknown) => boolean;
    asked: () => number;
  }> => {
    const source = handlers([field("total", text)]);
    const declared = source.slice(
      source.indexOf("const matches = "),
      source.indexOf("// The record is not the one the request says was read"),
    );
    const count = { asked: 0 };
    const matches = new Function(
      "versionOf",
      `${ts.transpileModule(declared, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}\nreturn matches;`,
    )(() => {
      count.asked += 1;

      return '"held"';
    }) as (ifMatch: string, record: unknown) => boolean;

    return { matches, asked: () => count.asked };
  };

  it("works the record's version out once, however many tags the header lists", () => {
    // Once for each tag, it was: a header of a thousand tags had the record
    // written out and hashed a thousand times before it was refused.
    const { matches, asked } = matching();
    const tags = Array.from({ length: 1000 }, (_, at) => `"tag-${at}"`).join(", ");

    expect(matches(tags, {})).toBe(false);
    expect(asked()).toBe(1);
  });

  it("is written so that it compiles, which a shorter way to ask once did not", () => {
    // `(ifMatch.match(...) ?? []).includes(versionOf(record))` asks once too,
    // and is refused by the compiler: the empty list is a list of nothing, and
    // `includes` over "tags or nothing" takes an argument of no type at all.
    // Transpiled, as the tests above run it, that is not seen.
    const source = handlers([field("total", text)]);
    const declared = source.slice(
      source.indexOf("const matches = "),
      source.indexOf("// The record is not the one the request says was read"),
    );
    const faultsOf = (text: string): readonly string[] => {
      const name = "matches.ts";
      const host = ts.createCompilerHost({});
      const program = ts.createProgram({
        rootNames: [name],
        options: {
          strict: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          noEmit: true,
          types: [],
          target: ts.ScriptTarget.ES2022,
        },
        host: {
          ...host,
          fileExists: (path) => path === name || host.fileExists(path),
          readFile: (path) => (path === name ? text : host.readFile(path)),
          getSourceFile: (path, languageVersion) =>
            path === name
              ? ts.createSourceFile(path, text, languageVersion, true)
              : host.getSourceFile(path, languageVersion),
        },
      });

      return ts
        .getPreEmitDiagnostics(program)
        .map((fault) => ts.flattenDiagnosticMessageText(fault.messageText, " "));
    };
    const around = (body: string): string =>
      `type Order = Readonly<{ total: string }>;\ndeclare const versionOf: (record: Order) => string;\n${body}\nexport { matches };\n`;

    expect(faultsOf(around(declared))).toEqual([]);
    // And the check can fail: the shorter way, held to the same.
    expect(
      faultsOf(
        around(
          'const matches = (ifMatch: string, record: Order): boolean => (ifMatch.match(/"[^"]*"/g) ?? []).includes(versionOf(record));',
        ),
      ),
    ).toEqual(["Argument of type 'string' is not assignable to parameter of type 'never'."]);
  }, 60_000);

  it("says the type of a remove's refusal, and does not leave it to be worked out", () => {
    // Worked out from the function handed over, it was the answer's type in a
    // project with `exactOptionalPropertyTypes` and "the answer, or nothing"
    // in one without: the handler then returned what is no answer, and the
    // file did not compile. Both examples compile their output a second time
    // under `strict` alone (tsconfig.plain.json), which is where this is held
    // for real; this says which line does it.
    const source = handlers([field("total", text)]);

    expect(source).toContain("await repository.remove<OrderAnswer>(");
    expect(source).not.toContain("await repository.remove(");
  });

  it("does not work it out at all for a header that needs none", () => {
    const { matches, asked } = matching();

    expect(matches("*", {})).toBe(true);
    expect(matches(" * ", {})).toBe(true);
    // Not a list of tags: read as nothing, with nothing to compare.
    expect(matches("held", {})).toBe(false);
    expect(matches('"a", *', {})).toBe(false);
    expect(asked()).toBe(0);
  });

  it("answers as it did: any tag of the list, weak or not, and a comma inside one is part of it", () => {
    const { matches } = matching();

    expect(matches('"held"', {})).toBe(true);
    expect(matches('W/"held"', {})).toBe(true);
    expect(matches('"other", W/"held" , "third"', {})).toBe(true);
    expect(matches('"other", "third"', {})).toBe(false);
    expect(matches('"a,held,b"', {})).toBe(false);
    expect(matches('"a,*,b"', {})).toBe(false);
    expect(matches("", {})).toBe(false);
  });

  it("reads a header that is not printable ASCII as naming nothing, as the Rust output does", () => {
    // Node hands a byte past ASCII over as the character of that number, and
    // \xa0 is a blank to `trim`: `\xa0*` was the `*` that names any
    // record, where the Rust output cannot read the header as text at all
    // and holds the write to a version no record is.
    const { matches } = matching();

    expect(matches("\xa0*", {})).toBe(false);
    expect(matches("*\xa0", {})).toBe(false);
    expect(matches("\u2003*", {})).toBe(false);
    expect(matches('"held"\xa0', {})).toBe(false);
    expect(matches('"held", "\xe9"', {})).toBe(false);
    expect(matches("*\x7f", {})).toBe(false);
    // Spaces and tabs about it are still the blanks HTTP allows.
    expect(matches(" \t* \t", {})).toBe(true);
    expect(matches('\t"held" ', {})).toBe(true);
  });

  it("reads a long run of blanks in the time it takes to pass over it once", () => {
    // The blanks were taken off the header's ends by a pattern that was tried
    // from every blank of a run: a seventh of a second for the sixteen
    // thousand characters a header may be, of one request, before anything
    // was known of its sender. Ten times that length took the old lines a
    // quarter of a minute, and takes these no time anybody can measure.
    const { matches } = matching();
    const blanks = " ".repeat(160_000);
    const from = performance.now();

    expect(matches(`x${blanks}x`, {})).toBe(false);
    expect(matches(`${blanks}x${blanks}x`, {})).toBe(false);
    expect(matches(`"other"${blanks},${blanks}"held"${blanks}`, {})).toBe(true);
    expect(matches(`${blanks}*${blanks}`, {})).toBe(true);
    expect(performance.now() - from).toBeLessThan(2_000);
  });
});

describe("a resource whose state has moves", () => {
  // That the handlers *answer* as the moves say is asserted where they run:
  // `examples/golden-api/src/moved.test.ts`, through every framework's routes,
  // and `laws/moving.test.ts`, for resources made at random. Here it is what
  // is emitted, where, in which order, and that nothing is where no schema
  // lists a move.

  const words = (...values: readonly string[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: value })),
  });
  const FLOW = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "approved" },
    { from: "submitted", to: "rejected" },
    { from: "rejected", to: "draft" },
  ];
  const stateOf = (name: string, values: readonly string[], moves: typeof FLOW): FieldNode => ({
    ...field(name, words(...values)),
    defaultValue: values[0] ?? "",
    moves,
  });
  const status = stateOf("status", ["draft", "submitted", "approved", "rejected"], FLOW);
  const moved = (
    fields: readonly FieldNode[],
    guard?: Guard,
    options: ResourceOptions = {},
  ): string => {
    const outcome = resourceFromForm({ name: "Claim", fields, diagnostics: [] }, options);

    if (outcome.kind === "failed") throw new Error(JSON.stringify(outcome.diagnostics));

    return (
      emitServerKit({
        resource: outcome.value,
        schemaModule: "schema",
        schemaExport: "claimSchema",
        schemaOrigin: "generated",
        ...(guard === undefined ? {} : { guard }),
      }).files.find((file) => file.path === "handlers.ts")?.content ?? ""
    );
  };
  const plain = [field("title", text), status];
  const signedIn = { kind: "signed-in" } as const;
  const guarded = (moves: NonNullable<Guard["moves"]>): Guard => ({
    access: {
      list: signedIn,
      read: signedIn,
      create: signedIn,
      update: signedIn,
      delete: signedIn,
    },
    challenge: "Bearer",
    moves,
  });
  const approvers = [{ to: "approved", grant: { kind: "roles", roles: ["approver"] } }] as const;
  /** How many times a module holds some text. */
  const count = (module: string, part: string): number => module.split(part).length - 1;
  /** One handler's text: from where it opens to where the next one does. */
  const handler = (module: string, name: string, next: string): string =>
    module.slice(module.indexOf(`\n${name}: async (`), module.indexOf(`\n${next}: async (`));

  it("writes the moves as a map of the schema's words, and where a record starts", () => {
    const emitted = moved(plain);

    expect(emitted).toContain('const STARTS_AS = "draft";');
    expect(emitted).toContain(
      '["draft", ["submitted"]],\n["submitted", ["approved", "rejected"]],\n["rejected", ["draft"]],\n]);',
    );
    // A word nothing follows is not there: asked of the map, it has no moves.
    expect(emitted).not.toContain('["approved", [');
    expect(emitted).toContain("const moves = MOVES_FROM.get(from) ?? [];");
  });

  it("looks a word up as text, so that a name every object has is a word like any other", () => {
    const emitted = moved([
      field("title", text),
      stateOf(
        "state",
        ["__proto__", "constructor", "toString"],
        [
          { from: "__proto__", to: "constructor" },
          { from: "constructor", to: "toString" },
        ],
      ),
    ]);

    expect(emitted).toContain("[]> = new Map<string, readonly (");
    expect(emitted).toContain(
      '["__proto__", ["constructor"]],\n["constructor", ["toString"]],\n]);',
    );
    // And never as a key of an object, where `__proto__` is no key at all
    // and `toString` is found on every object.
    expect(emitted).not.toMatch(/\{\s*(?:"__proto__"|__proto__|constructor|"constructor"):\s*\[/);
    expect(emitted).toContain('const STARTS_AS = "__proto__";');
  });

  it("asks a create and each row of a file where a record starts", () => {
    const emitted = moved(plain);

    expect(count(emitted, "[...unstorable(parsed.data), ...unstarted(parsed.data)]")).toBe(2);
    expect(emitted).toContain(
      '[{ path: "status", message: "A new record starts as \\"draft\\"" }]',
    );
    // Only where a record is made.
    expect(moved(plain, undefined, { operations: ["list", "read", "update"] })).not.toContain(
      "unstarted",
    );
  });

  it("asks a replace and a revise whether the change is a move, of the record as it is held", () => {
    const emitted = moved(plain);

    expect(count(emitted, "const stopped = unmoved(current, parsed.data);")).toBe(2);
    expect(handler(emitted, "update", "revise")).toContain("unmoved(current, parsed.data)");
    expect(handler(emitted, "revise", "remove")).toContain("unmoved(current, parsed.data)");
    // Only where a record is changed.
    expect(moved(plain, undefined, { operations: ["list", "read", "create"] })).not.toContain(
      "unmoved",
    );
  });

  it("has no replace that is shown nothing, with a version named or without", () => {
    // What a resource with no moves does with a PUT that names no version.
    expect(handlers([field("title", text)])).toContain("await repository.update(id, parsed.data)");
    expect(moved(plain)).not.toContain("repository.update(");
    expect(handler(moved(plain), "update", "revise")).toContain(
      "await repository.revise(id, async (current) => {",
    );
  });

  it("asks the move after the version and the body, and before what storage cannot hold", () => {
    const revise = handler(moved(plain), "revise", "remove");
    const at = (part: string): number => revise.indexOf(part);

    expect(at("if (ifMatch !== undefined && !matches(ifMatch, current))")).toBeGreaterThan(-1);
    expect(at("if (ifMatch !== undefined && !matches(ifMatch, current))")).toBeLessThan(
      at("claimInputSchema.safeParseAsync("),
    );
    expect(at("claimInputSchema.safeParseAsync(")).toBeLessThan(
      at("unmoved(current, parsed.data)"),
    );
    expect(at("unmoved(current, parsed.data)")).toBeLessThan(
      at("const refused = unstorable(parsed.data);"),
    );
  });

  it("asks a listed move who may make it, by the word moved to, and only after it was found to be listed", () => {
    const emitted = moved(plain, guarded(approvers));
    const unmoved = emitted.slice(emitted.indexOf("const unmoved = ("));

    expect(emitted).toContain('["approved", ["approver"]],\n]);');
    expect(count(emitted, "const stopped = unmoved(current, parsed.data, caller);")).toBe(2);
    expect(unmoved.indexOf("if (!moves.includes(to))")).toBeGreaterThan(-1);
    expect(unmoved.indexOf("if (!moves.includes(to))")).toBeLessThan(
      unmoved.indexOf("const grant = MOVE_MAY.get(to);"),
    );
    expect(unmoved).toContain("return grant === undefined ? undefined : refusal(caller, grant);");
  });

  it("declares no table of grants where the config names none, and hands the question no caller", () => {
    const emitted = moved(plain, guarded([]));

    expect(emitted).not.toContain("MOVE_MAY");
    expect(count(emitted, "const stopped = unmoved(current, parsed.data);")).toBe(2);
  });

  it("can answer 403 where only a move asks a role", () => {
    // Every operation is open to whoever is signed in, so without the move
    // nothing here would ever answer that somebody may not.
    expect(moved(plain, guarded([]))).not.toContain("status: 403");
    expect(moved(plain, guarded(approvers))).toContain(
      'const FORBIDDEN: ClaimAnswer = { status: 403, body: { error: "forbidden" } };',
    );
  });

  it("says the 409 in the type of what a route may answer, with the field and its words", () => {
    expect(moved(plain)).toContain(
      '| Readonly<{ error: "not_a_move"; field: "status"; from: string; moves: readonly ("draft" | "submitted" | "approved" | "rejected")[] }>',
    );
  });

  it("writes nothing of moves for a resource whose schema lists none", () => {
    const { moves: _moves, ...unmoving } = status;
    const emitted = moved([field("title", text), unmoving]);

    expect(
      [
        "unmoved",
        "unstarted",
        "STARTS_AS",
        "MOVES_FROM",
        "MOVE_MAY",
        "not_a_move",
        "stateOf",
      ].filter((name) => emitted.includes(name)),
    ).toEqual([]);
    // And is the module it was: the keyword is the only thing that asks.
    expect(emitted).toContain("await repository.update(id, parsed.data)");
  });

  it("is TypeScript a compiler reads, with a guard and without", () => {
    const unread = [moved(plain), moved(plain, guarded(approvers))].flatMap((module) => {
      const source = ts.createSourceFile("handlers.ts", module, ts.ScriptTarget.ES2022, true);

      return (
        (source as unknown as Readonly<{ parseDiagnostics: readonly ts.Diagnostic[] }>)
          .parseDiagnostics ?? []
      ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
    });

    expect(unread).toEqual([]);
  });
});
