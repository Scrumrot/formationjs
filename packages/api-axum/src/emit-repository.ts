import { article } from "@formationjs/core";
import type { FieldNode } from "@formationjs/core";
import type {
  FilterKind,
  KeyType,
  Operation,
  RangeField,
  RangeKind,
  Resource,
  SortKind,
} from "@formationjs/resource";
import {
  defaultedFields,
  fieldName,
  containsFields,
  cursorOrders,
  filterFields,
  inputFields,
  managedWith,
  narrowsList,
  ownOrderFields,
  placeHeldFields,
  rangeFields,
  supports,
} from "@formationjs/resource";

import { followMemoryMethod, followQueryType, followTraitMember, followed } from "./emit-follow.js";
import type { FieldPlan, ModelPlan } from "./emit-model.js";
import { refusesImport } from "./emit-import.js";
import { readsBody } from "./emit-model.js";
import type { RustNames } from "./names.js";
import { sortVariants } from "./names.js";
import {
  asking,
  dangles,
  danglingCall,
  gated,
  memoryMethods,
  pinned,
  referenceDeclarations,
  referenceFunctions,
  referrerCall,
  shared,
  updateDangles,
} from "./references.js";
import { docLines, firstOf, rustString } from "./rust.js";

/**
 * The repository module: the trait everything the routes ask of storage is
 * written against, and an implementation of it that holds records in memory.
 *
 * It is the same contract the TypeScript output has, restated as a trait. The
 * handlers are generic over it, so they cannot tell which implementation they
 * were given, and the in-memory one behaves as a database would wherever the
 * two could honestly differ: one blank for a field left out or sent as null,
 * a date-time held in the spelling a database reads it back in, a key that is
 * never handed out twice, a list in the order a query would give it, whether
 * that is the list's own order or one a request asked for.
 *
 * One thing is said here that the TypeScript leaves to a rejected promise:
 * every method returns a `Result`, and the error is storage itself failing.
 * Nothing a client sends is one.
 */

/** The client's own date-times: a record's own fields, held as the instant and not the text. */
const instants = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter(
    (field) =>
      field.shape.kind === "date" && field.shape.encoding === "iso-string" && field.shape.time,
  );

/**
 * The client's own fields a record holds as a uuid, or as a list of them, the
 * key apart. A database keeps a uuid as the number it is and hands it back in
 * lower case, so a record in memory holds it that way too.
 */
const uuids = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter(
    (field) =>
      fieldName(field) !== resource.key.name &&
      ((field.shape.kind === "string" && field.shape.format === "uuid") ||
        (field.shape.kind === "array" &&
          field.shape.of.kind === "string" &&
          field.shape.of.format === "uuid")),
  );

const writes = (resource: Resource): boolean => readsBody(resource);

/** Whether the server makes up the key of a record it creates. */
const mints = (resource: Resource): boolean =>
  supports(resource, "create") && resource.key.mintedBy === "server";

const numbers = (resource: Resource): boolean => mints(resource) && resource.key.type === "integer";

const stampedOnCreate = (resource: Resource): boolean =>
  supports(resource, "create") &&
  managedWith(resource, "created-at").length + managedWith(resource, "updated-at").length > 0;

const stampedOnUpdate = (resource: Resource): boolean =>
  supports(resource, "update") && managedWith(resource, "updated-at").length > 0;

const stamps = (resource: Resource): boolean =>
  stampedOnCreate(resource) || stampedOnUpdate(resource);

const respells = (resource: Resource): boolean => writes(resource) && instants(resource).length > 0;

/**
 * A value a schema states as a default, as an expression of a field's type:
 * an enum's variant, a float with its point. `None` where the field has no
 * way to hold it, which is also what a default of null is: the field's blank.
 */
const literalOf = (field: FieldPlan, value: string | number | boolean | null): string => {
  const literal = value === null ? undefined : field.literal(value);

  return literal === undefined
    ? "None"
    : field.type.startsWith("Option<")
      ? `Some(${literal})`
      : literal;
};

type Source = "create" | "update";

/**
 * What a write calls the input it is handed: `input`, or `_input` where a
 * client sends nothing and there is no field of it to read. The trait still
 * hands one over, so that every repository has one signature.
 */
const taken = (plan: ModelPlan): string => (plan.input.length === 0 ? "_input" : "input");

/** A field a replace keeps as the record being replaced has it. */
const carried = (field: FieldPlan): string =>
  field.copied ? `existing.${field.ident}` : `existing.${field.ident}.clone()`;

/**
 * A record's fields as a struct literal: each from the input, from the key,
 * from the clock, from the schema's default, or carried over from the record
 * being replaced.
 */
const recordLiteral = (
  resource: Resource,
  plan: ModelPlan,
  names: RustNames,
  source: Source,
): readonly string[] => {
  const sent = new Set(plan.input.map((field) => field.name));
  const respelled = new Set(instants(resource).map(fieldName));
  const numbers = new Map(uuids(resource).map((field) => [fieldName(field), field]));
  // A uuid, or each of a list of them, in the case a database returns it in.
  const lowered = (field: FieldPlan, shape: FieldNode["shape"]): string => {
    const taken = `input.${field.ident}`;
    const one = "|value| value.to_ascii_lowercase()";
    const each = `|values| values.iter().map(${one}).collect()`;

    // A field that may be blank is lowered where it is not, and left blank
    // where it is.
    return field.type.startsWith("Option<")
      ? `${taken}.as_ref().map(${shape.kind === "array" ? each : one})`
      : shape.kind === "array"
        ? `${taken}.iter().map(${one}).collect()`
        : `${taken}.to_ascii_lowercase()`;
  };
  const created = new Set(managedWith(resource, "created-at").map((entry) => entry.name));
  const updated = new Set(managedWith(resource, "updated-at").map((entry) => entry.name));
  const defaults = new Map(defaultedFields(resource).map((entry) => [entry.name, entry.value]));
  const dateOnly = (name: string): boolean => {
    const shape = resource.fields.find((field) => fieldName(field) === name)?.shape;

    return shape?.kind === "date" && !shape.time;
  };
  const stamp = (field: FieldPlan): string => {
    const text = dateOnly(field.name) ? "now[..10].to_string()" : "now.clone()";

    return field.type.startsWith("Option<") ? `Some(${text})` : text;
  };

  return [
    `${names.record} {`,
    ...plan.record.map((field) => {
      const value = ((): string => {
        if (field.name === resource.key.name) return "key";
        if (sent.has(field.name)) {
          const number = numbers.get(field.name);

          if (number !== undefined) return lowered(field, number.shape);

          return !respelled.has(field.name)
            ? `input.${field.ident}`
            : field.type.startsWith("Option<")
              ? `input.${field.ident}.as_deref().map(as_stored)`
              : `as_stored(&input.${field.ident})`;
        }
        if (updated.has(field.name)) return stamp(field);
        if (created.has(field.name)) {
          return source === "create" ? stamp(field) : carried(field);
        }
        if (source === "update") return carried(field);

        const stated = defaults.get(field.name);

        // A field the server owns and nothing fills: every record lacks it.
        return stated === undefined ? "None" : literalOf(field, stated);
      })();

      return value === field.ident ? `${field.ident},` : `${field.ident}: ${value},`;
    }),
    "}",
  ];
};

/**
 * What a replace comes to: the record or nothing, and where it can be refused
 * for pointing at nothing, an enum that says that too. Only there, so that a
 * resource that points at nothing has the trait it always had.
 */
const updatedType = (resource: Resource, names: RustNames): string =>
  updateDangles(resource) ? names.updated : `Option<${names.record}>`;

/**
 * What a remove with nothing to ask comes to: whether there was a record, and
 * where one can be pointed at, what a remove that was asked about comes to,
 * which can say what points. Its refusal is never made, and is whatever the
 * caller matches it as.
 */
const removeSignature = (
  resource: Resource,
  names: RustNames,
): Readonly<{
  generic: string;
  result: string;
}> =>
  pinned(resource)
    ? { generic: "<E: Send>", result: `${names.removed}<E>` }
    : { generic: "", result: "bool" };

const traitMembers = (
  resource: Resource,
  names: RustNames,
): Readonly<Record<Operation, readonly string[]>> => {
  const result = (type: string): string =>
    `impl Future<Output = Result<${type}, ${names.storageError}>> + Send`;
  const removal = removeSignature(resource, names);

  return {
    list: [`fn list(&self, query: ${names.listQuery}) -> ${result(names.page)};`],
    read: [`fn read(&self, key: ${names.key}) -> ${result(`Option<${names.record}>`)};`],
    create: [
      `fn create(&self, input: ${names.input}) -> ${result(names.created)};`,
      "/// Every record of a file of them, or none: each is asked what a create",
      "/// asks of it, and of the ones before it in the file, before any is stored.",
      `fn create_all(&self, inputs: Vec<${names.input}>) -> ${result(refusesImport(resource) ? names.imported : "usize")};`,
    ],
    update: [
      `fn update(&self, key: ${names.key}, input: ${names.input}) -> ${result(updatedType(resource, names))};`,
      `fn revise<E: Send, F: Fn(&${names.record}) -> Result<${names.input}, E> + Send>(&self, key: ${names.key}, change: F) -> ${result(`${names.revised}<E>`)};`,
    ],
    delete: [
      `fn remove${removal.generic}(&self, key: ${names.key}) -> ${result(removal.result)};`,
      `fn remove_if<E: Send, F: Fn(&${names.record}) -> Result<(), E> + Send>(&self, key: ${names.key}, parting: F) -> ${result(`${names.removed}<E>`)};`,
    ],
  };
};

// Exhaustive on purpose: a new kind of filter has to say what Rust holds it as.
const FILTER_TYPES: Readonly<Record<FilterKind, string>> = {
  text: "String",
  boolean: "bool",
  integer: "i64",
  uuid: "String",
};

/**
 * Whether a record holds the value a filter asks for: an expression over
 * `held`, the record as the JSON it is sent as, and `value`, what was asked.
 * `name` is the field's name there, as Rust spells a string and not as JSON
 * does: the two escape a control character differently, and Rust refuses
 * JSON's way.
 *
 * Equal as JSON for three kinds. A uuid is equal in either case: a database
 * compares the number it is, so the same uuid in capitals finds the record
 * there, and has to find it here.
 */
// Exhaustive on purpose: a new kind of filter has to say what "holds" means for it.
const FILTER_HOLDS: Readonly<Record<FilterKind, (name: string) => string>> = {
  text: (name) => `held.get(${name}) == Some(&Value::from(value.as_str()))`,
  boolean: (name) => `held.get(${name}) == Some(&Value::from(*value))`,
  integer: (name) => `held.get(${name}) == Some(&Value::from(*value))`,
  uuid: (name) =>
    `held.get(${name}).and_then(Value::as_str).is_some_and(|held| held.eq_ignore_ascii_case(value))`,
};

/** The filter's declaration, beside the list query that carries it. */
const filterType = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const filters = filterFields(resource);

  return filters.length === 0
    ? []
    : [
        "/// What a list is narrowed to: the records that hold exactly these values. A",
        "/// field that is `None` narrows nothing.",
        ...(filters.some(({ kind }) => kind === "uuid")
          ? ["/// A uuid is the same value in any case: it is compared as the number it is."]
          : []),
        "#[derive(Debug, Clone, Default, PartialEq, Eq)]",
        `pub struct ${names.filter} {`,
        ...filters.map(
          ({ name, kind }) =>
            `pub ${plan.input.find((field) => field.name === name)?.ident ?? name}: Option<${FILTER_TYPES[kind]}>,`,
        ),
        "}",
        "",
      ];
};

/**
 * What an end of a range is held as. A day and a point in time are their ISO
 * text: the text a query carries, and what a record holds of its own.
 */
// Exhaustive on purpose: a new kind of range has to say what Rust holds an end of one as.
const RANGE_TYPES: Readonly<Record<RangeKind, string>> = {
  integer: "i64",
  number: "f64",
  date: "String",
  instant: "String",
};

/** Whether every end of every range is a value Rust calls `Eq`: a fraction is not, for NaN. */
const rangesAreEq = (resource: Resource): boolean =>
  rangeFields(resource).every(({ kind }) => RANGE_TYPES[kind] !== "f64");

/** A field as the record's own struct names it, the server's fields and the key among them. */
const recordIdent = (plan: ModelPlan, name: string): string =>
  plan.record.find((field) => field.name === name)?.ident ?? name;

/**
 * The ranges' declarations, beside the list query that carries them. Nothing
 * for a resource whose list has no range.
 *
 * They are a member of the list query of their own, and not more fields of
 * the filter. A query calls the two ends of a range `total.from` and
 * `total.to`, which no Rust field can be called, and `total_from` in a struct
 * that also has the schema's own `totalFrom` under that name is two fields of
 * one name. So a range is a value of its own, under the name its field has in
 * the record, and its ends are `from` and `to` in it: `ranges.total.from`. No
 * name here is made by putting two together, so none can meet another.
 */
const rangeTypes = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const ranges = rangeFields(resource);
  const timed = ranges.some(({ kind }) => kind === "instant");
  const dated = ranges.some(({ kind }) => kind === "date");

  return ranges.length === 0
    ? []
    : [
        "/// The least and the most a field may hold, both of them in the range. An end",
        "/// that is `None` is no end at all, and a least above its most is not an",
        "/// error: it is the range nothing is in.",
        "#[derive(Debug, Clone, Default, PartialEq, Eq)]",
        `pub struct ${names.range}<T> {`,
        "pub from: Option<T>,",
        "pub to: Option<T>,",
        "}",
        "",
        "/// The ranges a list is narrowed to, one for each field that has one. A record",
        "/// that holds nothing in a field is in no range of it.",
        ...(dated || timed
          ? [
              "///",
              ...(dated ? ["/// A day is its ISO text: `2030-01-21`."] : []),
              ...(timed
                ? [
                    "/// A point in time is its ISO text in the one spelling a record holds one in,",
                    "/// in UTC and to the millisecond: `2030-01-21T09:30:00.000Z`. The handlers",
                    "/// read a query's into that spelling, and it is by that spelling the two are",
                    "/// compared.",
                  ]
                : []),
            ]
          : []),
        // A fraction is not `Eq`, so neither is what holds one.
        `#[derive(Debug, Clone, Default, PartialEq${rangesAreEq(resource) ? ", Eq" : ""})]`,
        `pub struct ${names.ranges} {`,
        ...ranges.map(
          ({ name, kind }) =>
            `pub ${recordIdent(plan, name)}: ${names.range}<${RANGE_TYPES[kind]}>,`,
        ),
        "}",
        "",
      ];
};

/**
 * What a list is asked to find in each field's text, beside the list query
 * that carries it. Nothing for a resource whose list has no `.contains`.
 *
 * A member of the list query of its own, as the ranges are and for their
 * reason: the parameter is `name.contains`, which no Rust field can be called,
 * and `name_contains` beside the schema's own `nameContains` is two fields of
 * one name. Each is under the name its field has in the input.
 */
const containsType = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const searched = containsFields(resource);

  return searched.length === 0
    ? []
    : [
        "/// The text a list is narrowed to the records that contain it, one for each",
        "/// field that can be asked. The letters A to Z match in either case and nothing",
        "/// else is folded; a record that holds nothing in the field contains nothing,",
        "/// and empty text is in every record that holds some. A field that is `None`",
        "/// narrows nothing.",
        "#[derive(Debug, Clone, Default, PartialEq, Eq)]",
        `pub struct ${names.contains} {`,
        ...searched.map(
          ({ name }) =>
            `pub ${plan.input.find((field) => field.name === name)?.ident ?? name}: Option<String>,`,
        ),
        "}",
        "",
      ];
};

/**
 * Whether a record is in one range, as an expression over `held`, the JSON a
 * record is sent as, and `ranges`. Each kind by the rule `RangeKind` states,
 * which a database's `>=` and the TypeScript repository's `within` restate.
 */
const inRange = ({ name, kind }: RangeField, ident: string): string => {
  const held = `held.get(${rustString(name)})`;
  const range = `ranges.${ident}`;

  // No `default` arm: a new kind of range has to say what it is compared by.
  switch (kind) {
    case "integer":
      return `within(${held}.and_then(Value::as_i64), ${range}.from, ${range}.to)`;
    case "number":
      return `within(${held}.and_then(Value::as_f64), ${range}.from, ${range}.to)`;
    case "date":
      // A day, by its ISO text, which is in the calendar's order.
      return `within(${held}.and_then(Value::as_str), ${range}.from.as_deref(), ${range}.to.as_deref())`;
    case "instant":
      // A point in time, as a sort compares one: see `moment`. A null is
      // taken out first, since `moment` reads anything that is not an instant
      // as one past them all, and a blank is in no range.
      return `within(${held}.filter(|value| !value.is_null()).map(moment), ${range}.from.as_deref().map(|from| (false, from)), ${range}.to.as_deref().map(|to| (false, to)))`;
  }
};

/**
 * The sort's declarations, beside the list query that carries it: the fields
 * a list can be put in order of, and one of them with a direction.
 *
 * The fields are an enum, where the TypeScript output has each field's name
 * as text. A union of string literals is a closed set there, and here only an
 * enum is one: whatever matches on it (the comparison below, the Postgres
 * module's choice of statement) stops compiling the day a field is added,
 * where a match on text would have fallen through to its last arm.
 *
 * The enum hands back the name each field has in a record as it is sent, and
 * that is the one tie between a variant and its field: a request's `sort` is
 * read by it, and what a record holds is looked up by it.
 */
const sortTypes = (resource: Resource, names: RustNames): readonly string[] => {
  const sorts = sortVariants(resource);

  return [
    "/// A field a list can be put in order of.",
    "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
    `pub enum ${names.sortBy} {`,
    ...sorts.map(({ variant }) => `${variant},`),
    "}",
    "",
    `impl ${names.sortBy} {`,
    "/// Every one of them, in the order the schema has its fields in.",
    `pub const ALL: [Self; ${sorts.length}] = [${sorts.map(({ variant }) => `Self::${variant}`).join(", ")}];`,
    "",
    "/// The field's name in a record as it is sent, which is the name `sort` asks",
    "/// for it by.",
    "pub fn name(self) -> &'static str {",
    "match self {",
    ...sorts.map(({ name, variant }) => `Self::${variant} => ${rustString(name)},`),
    "}",
    "}",
    "}",
    "",
    "/// What a list is in order of: one field, smallest first, or largest first with",
    "/// `descending`. Records that are equal in it come in the order of their keys,",
    "/// and a record that holds nothing in it comes after every record that does,",
    "/// whichever way the rest are going.",
    "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
    `pub struct ${names.sort} {`,
    `pub by: ${names.sortBy},`,
    "pub descending: bool,",
    "}",
    "",
    "/// A place in a list: the record a page ended at, cut down to what the list's",
    "/// order reads of it. Its key, and in `held` what it holds in the field the list",
    ...(ownOrderFields(resource).length === 0
      ? ["/// is sorted by, as the JSON it is sent as and under the name it is sent by. A"]
      : [
          "/// is sorted by, or for the list's own order in each stamp of when it was made,",
          "/// as the JSON it is sent as and under the name it is sent by. A",
        ]),
    "/// field that is not there is one the record holds nothing in, or one the order",
    "/// does not read.",
    "///",
    "/// The records that follow a place are the ones the order puts after it, and",
    "/// the record it was cut from need not still be there: a place is compared as",
    "/// a record is. So a list read from one place to the next shows once every",
    "/// record that was there throughout. One written meanwhile is shown where the",
    "/// order puts it after the place reached, and not where it puts it before.",
    "#[derive(Debug, Clone, PartialEq)]",
    `pub struct ${names.place} {`,
    `pub key: ${names.key},`,
    "pub held: serde_json::Map<String, Value>,",
    "}",
    "",
  ];
};

/**
 * How long an instant is in the one spelling a record holds it in:
 * `2030-01-21T09:30:00.000Z`. It is what `spelled` below writes, counted.
 */
const SPELLED_LENGTH = "2030-01-21T09:30:00.000Z".length;

/**
 * How two values of each kind of sort are compared, and the comment that says
 * why above the arm that does it. The values are the JSON a record is sent
 * as, and each rule is the one `SortKind` states, which a database's
 * `order by` and the TypeScript repository's comparison restate too.
 */
type Comparison = Readonly<{ why: readonly string[]; compared: string }>;

const AS_TEXT = "left.as_str().cmp(&right.as_str())";

// Exhaustive on purpose: a new kind of sort has to say how Rust compares it.
const SORT_COMPARISONS: Readonly<Record<SortKind, Comparison>> = {
  text: {
    why: [
      "// Text, by code point: a `str` is compared byte by byte, and in UTF-8 that is",
      "// the order of the code points. Never by a language's alphabet.",
    ],
    compared: AS_TEXT,
  },
  uuid: {
    why: [
      "// A uuid, by its text in lower case, where the order of the text is the order",
      "// of the number a database compares. A record holds one so, and the list puts",
      "// a place's in lower case before any is compared.",
    ],
    compared: AS_TEXT,
  },
  number: {
    why: [
      "// A number, by value. Not `total_cmp`, which tells -0 from 0, and they are",
      "// one value. JSON holds no number that is not finite, so two always compare.",
    ],
    compared: "left.as_f64().partial_cmp(&right.as_f64()).unwrap_or(Ordering::Equal)",
  },
  boolean: {
    why: ["// False before true."],
    compared: "left.as_bool().cmp(&right.as_bool())",
  },
  date: {
    why: ["// A day, by its ISO text, which is in the calendar's order."],
    compared: AS_TEXT,
  },
  instant: {
    why: ["// A point in time, to the millisecond: see `moment`."],
    compared: "moment(left).cmp(&moment(right))",
  },
};

/**
 * What puts a list in an order that was asked for.
 *
 * It is the database's `order by`, restated (`sortOrders` in
 * `@formationjs/db-postgres`), and the TypeScript repository's `sortedBy`: the
 * golden project asks all three for every field both ways and compares the
 * keys they list.
 *
 * A record is compared as the JSON it is sent as, the way `holds` compares
 * one to a filter. The alternative is a comparison per field on the struct,
 * and a struct holds one kind of value several ways: a choice among words is
 * an enum of its own or a `String`, a field that may be blank is an `Option`,
 * one that is required and may be null is an `Option` that is always written.
 * As JSON each is the value a client reads, and a blank is one thing: not
 * there, or null.
 *
 * A point in time is the one kind that is not compared as it is held: see the
 * emitted `moment`, which says what it relies on.
 */
const sortFunctions = (
  resource: Resource,
  plan: ModelPlan,
  names: RustNames,
): readonly string[] => {
  const sorts = sortVariants(resource);
  const stamps = ownStamps(resource, plan);
  // One arm for each kind this resource has, in the order its fields first
  // need one: a comparison of text in a module with no text to sort would be
  // an arm nothing reaches.
  const kinds = [...new Set(sorts.map(({ kind }) => kind))];

  return [
    "/// What a record holds in a field, as the JSON it is sent as, and `None` where",
    "/// it holds nothing: the field left out, or null.",
    `fn held_in(record: &${names.record}, name: &str) -> Option<Value> {`,
    "match serde_json::to_value(record) {",
    "Ok(Value::Object(held)) => held.get(name).filter(|value| !value.is_null()).cloned(),",
    "_ => None,",
    "}",
    "}",
    "",
    // Read by a sort and by a range alike, so declared for either: a field a
    // list has a range of is not always one it can be sorted by.
    ...(kinds.includes("instant") || rangeFields(resource).some(({ kind }) => kind === "instant")
      ? [
          "/// How long a point in time is in the spelling a record holds one in:",
          "/// `2030-01-21T09:30:00.000Z`.",
          `const SPELLED: usize = ${SPELLED_LENGTH};`,
          "",
          "/// A point in time as what two of them are compared by: to the millisecond,",
          "/// which is as fine as a record shows one.",
          "///",
          "/// A record holds one in a single spelling, in UTC and to the millisecond, and",
          "/// in that spelling the order of the text is the order of the instants.",
          ...(respells(resource)
            ? [
                "/// The one instant held any other way is one that rounds up past the year",
                "/// 9999, which `as_stored` leaves as it was sent. As text it would come before",
                "/// the last millisecond of that year. It is the first millisecond of the year",
                "/// 10000 whatever digits it was sent with, so it comes after every instant",
                "/// that is spelled and is equal to every other such.",
              ]
            : [
                "/// Nothing here writes one any other way. Text spelled otherwise comes after",
                "/// every instant that is, and is equal to every other such, so that whatever",
                "/// a record holds the order is still one order.",
              ]),
          "fn moment(held: &Value) -> (bool, &str) {",
          "match held.as_str() {",
          "Some(text) if text.len() == SPELLED => (false, text),",
          `_ => (true, ""),`,
          "}",
          "}",
          "",
        ]
      : []),
    "/// Two values of one field, smallest first, each kind by the rule a database's",
    "/// `order by` has for it. They are what two records hold, as JSON.",
    `fn compared(by: ${names.sortBy}, left: &Value, right: &Value) -> Ordering {`,
    "match by {",
    ...kinds.flatMap((kind) => [
      ...SORT_COMPARISONS[kind].why,
      `${sorts
        .filter((sort) => sort.kind === kind)
        .map(({ variant }) => `${names.sortBy}::${variant}`)
        .join(" | ")} => ${SORT_COMPARISONS[kind].compared},`,
    ]),
    "}",
    "}",
    "",
    "/// Records in the order a list was asked for. It is the order a database is",
    "/// asked for, rule for rule:",
    "///",
    "/// - each kind of value by the rule `compared` has for it;",
    "/// - a record that holds nothing in the field comes after every one that does,",
    "///   whichever way the rest are going;",
    "/// - records that are equal in the field come in the order of their keys, smallest",
    "///   first both ways. A key is unique, so the order is total, and a list read a",
    "///   page at a time neither repeats a record nor skips one.",
    "///",
    "/// What a record holds is read off the JSON it is sent as, so that it is one",
    "/// comparison whatever type holds the field, and it is read once for each",
    "/// record and not once for each comparison.",
    `fn sorted(records: Vec<&${names.record}>, sort: ${names.sort}) -> Vec<&${names.record}> {`,
    `let mut keyed: Vec<(Option<Value>, &${names.record})> = records`,
    ".into_iter()",
    ".map(|record| (held_in(record, sort.by.name()), record))",
    ".collect();",
    "",
    "// The records arrive in key order, and this sort leaves what it calls equal in",
    "// the order it found them.",
    "keyed.sort_by(|(left, _), (right, _)| in_order(sort, left.as_ref(), right.as_ref()));",
    "keyed.into_iter().map(|(_, record)| record).collect()",
    "}",
    "",
    "/// What two records hold in the field a list is sorted by, in the order asked",
    "/// for: one that holds nothing after one that does, both ways.",
    "///",
    "/// For the largest first it is the comparison of two values that is turned",
    "/// round and never a list: turned round whole, the blanks would come first and",
    "/// equal records in the order of their keys backwards.",
    `fn in_order(sort: ${names.sort}, left: Option<&Value>, right: Option<&Value>) -> Ordering {`,
    "match (left, right) {",
    "(Some(left), Some(right)) if sort.descending => compared(sort.by, right, left),",
    "(Some(left), Some(right)) => compared(sort.by, left, right),",
    "_ => left.is_none().cmp(&right.is_none()),",
    "}",
    "}",
    "",
    ...(stamps.length === 0
      ? []
      : [
          "/// What the list's own order reads of a record before its key: each stamp of",
          "/// when it was made, oldest first. A stamp is text in one spelling, so it orders",
          "/// as the instant it is, and a record with none sorts last, as a null column",
          "/// does.",
          `fn made(record: &${names.record}) -> [(bool, Option<&str>); ${stamps.length}] {`,
          "[",
          ...stamps.map(({ ident, optional }) =>
            optional
              ? `(record.${ident}.is_none(), record.${ident}.as_deref()),`
              : `(false, Some(record.${ident}.as_str())),`,
          ),
          "]",
          "}",
          "",
          "/// The same of a place, which holds each stamp of the record it was cut from",
          "/// under the name a record is sent with it by.",
          `fn made_at(place: &${names.place}) -> [(bool, Option<&str>); ${stamps.length}] {`,
          `[${stamps.map(({ name }) => rustString(name)).join(", ")}].map(|name| {`,
          "let held = place.held.get(name).and_then(Value::as_str);",
          "",
          "(held.is_none(), held)",
          "})",
          "}",
          "",
        ]),
    "/// What a place holds in a field, read as `held_in` reads a record: its key",
    "/// under the key's name, and `None` where it holds nothing.",
    `fn placed_in(place: &${names.place}, name: &str) -> Option<Value> {`,
    `if name == ${rustString(resource.key.name)} {`,
    // A whole number is `Copy`, and text is read through a `&str`.
    resource.key.type === "integer"
      ? "Some(Value::from(place.key))"
      : "Some(Value::from(place.key.as_str()))",
    "} else {",
    "place.held.get(name).filter(|value| !value.is_null()).cloned()",
    "}",
    "}",
    "",
    "/// Whether a record follows a place in the order a list is in: whether the",
    "/// order puts the place before it. By the comparisons the list is sorted by, the",
    "/// place standing where a record would, so that where a page starts cannot",
    "/// disagree with the order the pages are in. Then by key, smallest first",
    "/// whichever way the rest are going, which is the order the map holds its",
    "/// records in.",
    `fn follows(place: &${names.place}, record: &${names.record}, sort: Option<${names.sort}>) -> bool {`,
    "let before = match sort {",
    "Some(sort) => in_order(",
    "sort,",
    "placed_in(place, sort.by.name()).as_ref(),",
    "held_in(record, sort.by.name()).as_ref(),",
    "),",
    ...(stamps.length === 0
      ? ["// The list's own order is the order of its keys.", "None => Ordering::Equal,"]
      : ["None => made_at(place).cmp(&made(record)),"]),
    "};",
    "",
    `before.then_with(|| place.key.cmp(&record.${plan.key.ident})) == Ordering::Less`,
    "}",
    "",
  ];
};

/**
 * The stamps the list's own order reads before the key (`ownOrderFields`), as
 * the record's struct holds them: text, or text that may not be there.
 */
const ownStamps = (
  resource: Resource,
  plan: ModelPlan,
): readonly Readonly<{ name: string; ident: string; optional: boolean }>[] =>
  ownOrderFields(resource).flatMap(({ name }) =>
    plan.record
      .filter((field) => field.name === name)
      .map((field) => ({ name, ident: field.ident, optional: field.type.startsWith("Option<") })),
  );

/**
 * What a list query's parts are said to be when they narrow nothing, for the
 * parts this list has: one sentence for each set of them, written out whole.
 * A list with a `.contains` always has a filter, which is of the same text.
 */
const defaults = (resource: Resource): string => {
  const exact = filterFields(resource).length > 0;
  const ranged = rangeFields(resource).length > 0;
  const searched = containsFields(resource).length > 0;

  return exact && ranged && searched
    ? "the filter, the ranges and `contains` are their defaults"
    : exact && searched
      ? "the filter and `contains` are their defaults"
      : exact && ranged
        ? "the filter and the ranges are their defaults"
        : exact
          ? "the filter is its default"
          : "the ranges are their default";
};

/**
 * The question the in-memory list asks of each record. A record is compared
 * as the JSON it is sent as, by the name each field has there: whatever type
 * holds a field (text, a choice among words, one that may be left out), "equal"
 * is then one comparison, and the one a client sees.
 */
const holdsFunction = (
  resource: Resource,
  plan: ModelPlan,
  names: RustNames,
): readonly string[] => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource);
  const searched = containsFields(resource);
  // What the question is asked with: the filter, the ranges, what is to be
  // contained, each where the list has any.
  const parts = [
    ...(filters.length > 0 ? [{ local: "filter", type: names.filter }] : []),
    ...(ranges.length > 0 ? [{ local: "ranges", type: names.ranges }] : []),
    ...(searched.length > 0 ? [{ local: "contains", type: names.contains }] : []),
  ];

  return !narrowsList(resource)
    ? []
    : [
        ...(ranges.length === 0
          ? []
          : [
              "/// Whether what a record holds is in a range: at least `from` and at most `to`,",
              "/// each of them where it was given, and both of them in the range. A record",
              "/// that holds nothing there is in no range, as in a database, where nothing is",
              "/// at least or at most a blank.",
              // By its whole path: the bare name would be whatever this
              // module's record is called, for a resource called `PartialOrd`.
              "fn within<T: std::cmp::PartialOrd>(held: Option<T>, from: Option<T>, to: Option<T>) -> bool {",
              "match held {",
              "Some(held) => from.is_none_or(|from| held >= from) && to.is_none_or(|to| held <= to),",
              "None => from.is_none() && to.is_none(),",
              "}",
              "}",
              "",
            ]),
        ...(searched.length === 0
          ? []
          : [
              "/// Whether what a record holds contains the text asked, the letters A to Z in",
              "/// either case and nothing else folded: a run of the same code points, anywhere",
              "/// in it. A record that holds nothing there contains nothing, and empty text is",
              "/// in every text. Nothing in the asked text is a pattern.",
              "///",
              "/// `to_ascii_lowercase` and not `to_lowercase`, which folds far more than A to",
              "/// Z, and not as the TypeScript repository or a database would fold either:",
              "/// A to Z is the part all of them agree on.",
              "fn found_in(held: Option<&str>, asked: Option<&str>) -> bool {",
              "asked.is_none_or(|asked| {",
              "held.is_some_and(|held| held.to_ascii_lowercase().contains(&asked.to_ascii_lowercase()))",
              "})",
              "}",
              "",
            ]),
        ...(filters.length === 0
          ? [
              "/// Whether a record is in every range a list was narrowed to. Read off the JSON",
              "/// a record is sent as, so that it is one comparison whatever type holds the",
              "/// field.",
            ]
          : [
              "/// Whether a record holds every value a list was narrowed to. Exactly that",
              "/// value: a record that leaves the field out holds none, as in a database, where",
              "/// nothing is equal to a blank. Compared as the JSON a record is sent as, so",
              "/// that it is one comparison whatever type holds the field.",
              ...(filters.some(({ kind }) => kind === "uuid")
                ? [
                    "/// A uuid is equal to the same uuid in any case, as in a database, which",
                    "/// compares the number it is.",
                  ]
                : []),
              ...(ranges.length === 0
                ? []
                : [
                    "///",
                    "/// And whether it is in every range the list was narrowed to, read off the",
                    "/// same JSON.",
                  ]),
              ...(searched.length === 0
                ? []
                : [
                    "///",
                    "/// And whether its text contains what each `.contains` asks, read off the",
                    "/// same JSON.",
                  ]),
            ]),
        `fn holds(${parts.map(({ local, type }) => `${local}: &${type}, `).join("")}record: &${names.record}) -> bool {`,
        `if ${parts.map(({ local, type }) => `*${local} == ${type}::default()`).join(" && ")} {`,
        "return true;",
        "}",
        "",
        "let Ok(Value::Object(held)) = serde_json::to_value(record) else {",
        "return false;",
        "};",
        "",
        [
          ...filters.map(({ name, kind }) => {
            const ident = plan.input.find((field) => field.name === name)?.ident ?? name;

            return `filter.${ident}.as_ref().is_none_or(|value| ${FILTER_HOLDS[kind](rustString(name))})`;
          }),
          ...ranges.map((range) => inRange(range, recordIdent(plan, range.name))),
          ...searched.map(({ name }) => {
            const ident = plan.input.find((field) => field.name === name)?.ident ?? name;

            return `found_in(held.get(${rustString(name)}).and_then(Value::as_str), contains.${ident}.as_deref())`;
          }),
        ].join("\n&& "),
        "}",
        "",
      ];
};

/**
 * What a repository answers as a page's `next`: `None`, which the handlers
 * fill in, where the page has one to fill. A list with no cursor in any
 * order (`cursorOrders`) has a page with no such member.
 */
export const pageNext = (resource: Resource): readonly string[] =>
  cursorOrders(resource).kind === "none" ? [] : ["next: None,"];

/**
 * What the list query's comment says of `limit` and of who asks with a
 * place: the handlers ask for a record more than a page where the list has a
 * cursor, and never with a place where it has none.
 */
const limitNote = (resource: Resource): readonly string[] =>
  cursorOrders(resource).kind === "none"
    ? [
        "/// `limit` is how many records to return. The handlers never ask with `after`",
        "/// here: this list has no cursor, since its key is text of no length one has",
        "/// room for. A place is for code that calls this itself.",
      ]
    : [
        "/// `limit` is how many records to return, which is not always the page a caller",
        "/// asked for: the handlers ask for one more than a page shows, and that it came",
        "/// back is how they know a page follows.",
      ];

/**
 * A place's key as the list compares it, for each type a key has: a uuid in
 * lower case, and text and a whole number as they came. A whole number is
 * `Copy` and text is not, which is the only difference between those two.
 */
const PLACE_KEYS: Readonly<Record<KeyType, string>> = {
  uuid: "key: place.key.to_ascii_lowercase(),",
  string: "key: place.key.clone(),",
  integer: "key: place.key,",
};

/**
 * The records that follow a place, kept: the place first put in the spelling
 * the records are held in, which for a uuid is lower case, and then compared
 * (`follows`).
 *
 * Every uuid a place holds is folded, the key where it is one and each field
 * a list can be sorted by that is one, whatever the key's type. Once only the
 * key was, and only where the key was a uuid. A list sorted by another uuid
 * then compared a caller's capitals as text, where the TypeScript list and
 * both Postgres ones compare the number, and answered records the other
 * three did not. Folded once for the list, and not in `placed_in`, which is
 * asked for every record.
 */
const following = (resource: Resource, names: RustNames): readonly string[] => {
  const uuids = placeHeldFields(resource)
    .filter(({ kind }) => kind === "uuid")
    .map(({ name }) => name);

  return resource.key.type !== "uuid" && uuids.length === 0
    ? ["all.retain(|record| follows(place, record, query.sort));"]
    : [
        "// Every uuid in it in lower case first, as every record here holds its own:",
        "// the key where it is one, and one held in the field the list is sorted by.",
        "// A place is whatever the caller wrote, and a uuid in capitals is the same",
        "// uuid: a database compares the number, and text compared as it came would",
        "// put every capital before every small letter.",
        ...(uuids.length === 0
          ? []
          : [
              "let mut held = place.held.clone();",
              "",
              ...uuids.flatMap((name) => [
                `if let Some(Value::String(text)) = held.get_mut(${rustString(name)}) {`,
                "text.make_ascii_lowercase();",
                "}",
              ]),
              "",
            ]),
        `let place = ${names.place} {`,
        PLACE_KEYS[resource.key.type],
        uuids.length === 0 ? "held: place.held.clone()," : "held,",
        "};",
        "",
        "all.retain(|record| follows(&place, record, query.sort));",
      ];
};

/**
 * The in-memory list, in three steps whatever the resource: the records the
 * filter leaves, put in order, cut to the page. The count is of what the
 * filter left, before the page is cut. Where the list is read on from a place,
 * the page is cut from the records that follow it (`follows`, in what is
 * written), and the count is still of them all.
 *
 * The order is the list's own where none was asked for, and that is the only
 * step that differs from one resource to the next. The map holds its records
 * in key order, so a resource with no stamp has its own order already; one
 * with a stamp is sorted by it, and the sort keeps records with equal stamps
 * in the order the map had them.
 */
const listMethod = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const stamped = ownStamps(resource, plan).length > 0;
  const narrows = narrowsList(resource);
  // What `holds` is asked with: the filter, the ranges, what is to be
  // contained, each where the list has any.
  const narrowedBy = [
    ...(filterFields(resource).length > 0 ? ["&query.filter"] : []),
    ...(rangeFields(resource).length > 0 ? ["&query.ranges"] : []),
    ...(containsFields(resource).length > 0 ? ["&query.contains"] : []),
  ];

  return [
    `async fn list(&self, query: ${names.listQuery}) -> Result<${names.page}, ${names.storageError}> {`,
    "let held = self.held();",
    ...(narrows
      ? [
          `let mut all: Vec<&${names.record}> = held`,
          ".records",
          ".values()",
          `.filter(|record| holds(${narrowedBy.join(", ")}, record))`,
          ".collect();",
        ]
      : [`let mut all: Vec<&${names.record}> = held.records.values().collect();`]),
    "let total = all.len();",
    "",
    ...(!stamped
      ? [
          "// With no order asked for the list is in the order of its keys, which is the",
          "// order the map already has them in.",
          "if let Some(sort) = query.sort {",
          "all = sorted(all, sort);",
          "}",
        ]
      : [
          "match query.sort {",
          "// The list's own order: oldest first (`made`). Records made in the same",
          "// millisecond stay in key order, which is the order the map already has them",
          "// in.",
          "None => all.sort_by(|left, right| made(left).cmp(&made(right))),",
          "Some(sort) => all = sorted(all, sort),",
          "}",
        ]),
    "",
    "// What follows a place is what the list's own comparisons put after it.",
    "if let Some(place) = &query.after {",
    ...following(resource, names),
    "}",
    "",
    `Ok(${names.page} {`,
    "items: all.into_iter().skip(query.offset).take(query.limit).cloned().collect(),",
    "total,",
    ...pageNext(resource),
    "})",
    "}",
    "",
  ];
};

/**
 * Storing a file of records in memory: each is asked what a create asks of it
 * (a key held already, a field that names a record there is not), and of the
 * records before it in the file (the same key), all under the one lock that
 * then stores them. So nothing is stored unless all of them are, and nothing
 * comes between what was asked and what was stored.
 *
 * A record may point at itself, where its key is the client's, as a create's
 * may; not at another record of the same file, which is not there yet.
 */
const createAllMethod = (
  resource: Resource,
  plan: ModelPlan,
  names: RustNames,
): readonly string[] => {
  const key = resource.key;
  const client = key.mintedBy === "client";
  const refuses = refusesImport(resource);
  const keyOf = (input: string): string =>
    key.type === "uuid"
      ? `${input}.${plan.key.ident}.to_ascii_lowercase()`
      : `${input}.${plan.key.ident}${key.type === "string" ? ".clone()" : ""}`;

  return [
    `async fn create_all(&self, inputs: Vec<${names.input}>) -> Result<${refuses ? names.imported : "usize"}, ${names.storageError}> {`,
    ...gated(resource, "write"),
    "let mut held = self.held();",
    ...(refuses
      ? [
          ...(client ? ["let mut seen = std::collections::HashSet::new();"] : []),
          "let mut refused = Vec::new();",
          "",
          "for (index, input) in inputs.iter().enumerate() {",
          ...(client
            ? [
                `let key = ${keyOf("input")};`,
                "",
                "if held.records.contains_key(&key) {",
                `refused.push(${names.importRefusal}::Taken(index));`,
                `} else if !seen.insert(${key.type === "integer" ? "key" : "key.clone()"}) {`,
                `refused.push(${names.importRefusal}::Repeated(index));`,
                "}",
                ...(dangles(resource)
                  ? [
                      `else if let Some(field) = ${danglingCall(resource, "Some(&key)").replace("&input", "input")} {`,
                      `refused.push(${names.importRefusal}::Dangling(index, field));`,
                      "}",
                    ]
                  : []),
              ]
            : [
                `if let Some(field) = ${danglingCall(resource, undefined).replace("&input", "input")} {`,
                `refused.push(${names.importRefusal}::Dangling(index, field));`,
                "}",
              ]),
          "}",
          "",
          "if !refused.is_empty() {",
          `return Ok(${names.imported}::Refused(refused));`,
          "}",
          "",
        ]
      : []),
    "let count = inputs.len();",
    "",
    `for ${taken(plan)} in inputs {`,
    ...(client
      ? [`let key = ${keyOf("input")};`]
      : key.type === "integer"
        ? ["held.last += 1;", "", "let key = held.last;"]
        : ["let key = uuid::Uuid::new_v4().to_string();"]),
    ...(stampedOnCreate(resource) ? ["let now = now();"] : []),
    `let record = ${recordLiteral(resource, plan, names, "create").join("\n")};`,
    "",
    `held.records.insert(${key.type === "integer" ? "key" : "record." + plan.key.ident + ".clone()"}, record);`,
    "}",
    "",
    refuses ? `Ok(${names.imported}::Created(count))` : "Ok(count)",
    "}",
    "",
  ];
};

const createMethod = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const key = resource.key;
  const sentKey = `input.${plan.key.ident}`;
  const client = key.mintedBy === "client";

  // A write that names, in a field which holds another record's key, a record
  // there is not ends here, after a key already taken and before anything is
  // counted: as the TypeScript repository does. The record's own key, where
  // the client chose it, is a record a field may point at.
  const astray = dangles(resource)
    ? [
        `if let Some(field) = ${danglingCall(resource, client ? "Some(&key)" : undefined)} {`,
        `return Ok(${names.created}::Dangling(field));`,
        "}",
        "",
      ]
    : [];

  return [
    `async fn create(&self, ${taken(plan)}: ${names.input}) -> Result<${names.created}, ${names.storageError}> {`,
    ...gated(resource, "write"),
    "let mut held = self.held();",
    ...(client
      ? [
          ...(key.type === "uuid"
            ? [
                "// In lower case, as a database holds a uuid: sent again in another case, it",
                "// is the same key, and the second create is a conflict.",
                `let key = ${sentKey}.to_ascii_lowercase();`,
              ]
            : [`let key = ${sentKey}${key.type === "string" ? ".clone()" : ""};`]),
          "",
          "if held.records.contains_key(&key) {",
          `return Ok(${names.created}::Conflict);`,
          "}",
          "",
          ...astray,
        ]
      : key.type === "integer"
        ? ["", ...astray, "held.last += 1;", "", "let key = held.last;"]
        : [
            ...(astray.length > 0 ? ["", ...astray] : []),
            "let key = uuid::Uuid::new_v4().to_string();",
          ]),
    ...(stampedOnCreate(resource) ? ["let now = now();"] : []),
    `let record = ${recordLiteral(resource, plan, names, "create").join("\n")};`,
    "",
    `held.records.insert(${key.type === "integer" ? "key" : "record." + plan.key.ident + ".clone()"}, record.clone());`,
    `Ok(${names.created}::Created(record))`,
    "}",
    "",
  ];
};

const updateMethod = (resource: Resource, plan: ModelPlan, names: RustNames): readonly string[] => {
  const carried = plan.record.some(
    (field) =>
      field.name !== resource.key.name &&
      !plan.input.some((sent) => sent.name === field.name) &&
      !managedWith(resource, "updated-at").some((entry) => entry.name === field.name),
  );

  const dangling = updateDangles(resource);
  const missing = dangling ? `${names.updated}::Missing` : "None";

  return [
    `async fn update(&self, key: ${names.key}, ${taken(plan)}: ${names.input}) -> Result<${updatedType(resource, names)}, ${names.storageError}> {`,
    ...gated(resource, "write"),
    "let mut held = self.held();",
    ...(carried
      ? ["let Some(existing) = held.records.get(&key) else {", `return Ok(${missing});`, "};"]
      : ["", "if !held.records.contains_key(&key) {", `return Ok(${missing});`, "}", ""]),
    // A record that is not there first, as the TypeScript repository and a
    // database answer: an update of no row checks no key.
    ...(dangling
      ? [
          `if let Some(field) = ${danglingCall(resource, undefined)} {`,
          `return Ok(${names.updated}::Dangling(field));`,
          "}",
          "",
        ]
      : []),
    ...(stampedOnUpdate(resource) ? ["let now = now();"] : []),
    `let record = ${recordLiteral(resource, plan, names, "update").join("\n")};`,
    "",
    `held.records.insert(${resource.key.type === "integer" ? "key" : `record.${plan.key.ident}.clone()`}, record.clone());`,
    dangling ? `Ok(${names.updated}::Updated(record))` : "Ok(Some(record))",
    "}",
    "",
    // The same replace, with `change` asked between finding the record and
    // writing over it. The lock is held from one to the other, and `change`
    // is a plain function, so nothing can come between.
    `async fn revise<E: Send, F: Fn(&${names.record}) -> Result<${names.input}, E> + Send>(&self, key: ${names.key}, change: F) -> Result<${names.revised}<E>, ${names.storageError}> {`,
    "// Held for all of it: `change` is shown the record, and what it makes is",
    "// written over that record with nothing between.",
    ...gated(resource, "write"),
    "let mut held = self.held();",
    "let Some(existing) = held.records.get(&key) else {",
    `return Ok(${names.revised}::Missing);`,
    "};",
    `let ${taken(plan)} = match change(existing) {`,
    "Ok(input) => input,",
    `Err(refusal) => return Ok(${names.revised}::Refused(refusal)),`,
    "};",
    ...(dangling
      ? [
          "",
          `if let Some(field) = ${danglingCall(resource, undefined)} {`,
          `return Ok(${names.revised}::Dangling(field));`,
          "}",
          "",
        ]
      : []),
    ...(stampedOnUpdate(resource) ? ["let now = now();"] : []),
    `let record = ${recordLiteral(resource, plan, names, "update").join("\n")};`,
    "",
    `held.records.insert(${resource.key.type === "integer" ? "key" : `record.${plan.key.ident}.clone()`}, record.clone());`,
    `Ok(${names.revised}::Revised(record))`,
    "}",
    "",
  ];
};

/**
 * What a remove asks last, where something can point at the record: a
 * remove that was refused for another reason is answered with that one, as a
 * database answers.
 */
const referenced = (resource: Resource, names: RustNames): readonly string[] =>
  pinned(resource)
    ? [
        "",
        `if let Some(by) = ${referrerCall(resource)} {`,
        `return Ok(${names.removed}::Referenced(by));`,
        "}",
        "",
      ]
    : [];

const methods = (
  resource: Resource,
  plan: ModelPlan,
  names: RustNames,
): Readonly<Record<Operation, readonly string[]>> => ({
  list: listMethod(resource, plan, names),
  read: [
    `async fn read(&self, key: ${names.key}) -> Result<Option<${names.record}>, ${names.storageError}> {`,
    "Ok(self.held().records.get(&key).cloned())",
    "}",
    "",
  ],
  create: [...createMethod(resource, plan, names), ...createAllMethod(resource, plan, names)],
  update: updateMethod(resource, plan, names),
  delete: [
    ...(pinned(resource)
      ? [
          `async fn remove<E: Send>(&self, key: ${names.key}) -> Result<${names.removed}<E>, ${names.storageError}> {`,
          ...gated(resource, "remove"),
          "let mut held = self.held();",
          "",
          "if !held.records.contains_key(&key) {",
          `return Ok(${names.removed}::Missing);`,
          "}",
          ...referenced(resource, names),
          "held.records.remove(&key);",
          `Ok(${names.removed}::Removed)`,
          "}",
          "",
        ]
      : [
          `async fn remove(&self, key: ${names.key}) -> Result<bool, ${names.storageError}> {`,
          "Ok(self.held().records.remove(&key).is_some())",
          "}",
          "",
        ]),
    // The same remove, with `parting` asked between finding the record and
    // removing it, under the one lock.
    `async fn remove_if<E: Send, F: Fn(&${names.record}) -> Result<(), E> + Send>(&self, key: ${names.key}, parting: F) -> Result<${names.removed}<E>, ${names.storageError}> {`,
    "// Held for all of it: `parting` is shown the record, and that record is",
    "// the one removed, with nothing between.",
    ...gated(resource, "remove"),
    "let mut held = self.held();",
    "let Some(existing) = held.records.get(&key) else {",
    `return Ok(${names.removed}::Missing);`,
    "};",
    "",
    "if let Err(refusal) = parting(existing) {",
    `return Ok(${names.removed}::Refused(refusal));`,
    "}",
    ...referenced(resource, names),
    "",
    "held.records.remove(&key);",
    `Ok(${names.removed}::Removed)`,
    "}",
    "",
  ],
});

const clock: readonly string[] = [
  "/// This moment as ISO text in UTC, to the millisecond: the spelling every",
  "/// stamp and every stored date-time is held in.",
  "fn now() -> String {",
  "spelled(OffsetDateTime::now_utc())",
  "}",
  "",
];

const spelled: readonly string[] = [
  "fn spelled(instant: OffsetDateTime) -> String {",
  "instant",
  ".format(format_description!(",
  '"[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"',
  "))",
  // The description above names only fields every instant has, so there is
  // nothing for formatting to fail on.
  ".unwrap_or_default()",
  "}",
  "",
];

const asStored: readonly string[] = [
  "/// A date-time as a database reads it back: in UTC, to the millisecond,",
  "/// however many digits it was sent with (`10:00:00Z`, `.123456Z`).",
  "///",
  "/// Postgres keeps microseconds, rounding to them, and its repository selects",
  "/// the first three digits of what was kept. So the fraction is rounded to",
  "/// microseconds here too, before the milliseconds are taken: cutting at the",
  "/// third digit would part ways with a database on `.1239995`.",
  "///",
  "/// Rounded through a double, which is how a database reads a fraction of a",
  "/// second. Rounding the digits themselves is the better arithmetic and",
  "/// another answer: `.1259995` is a little under the half as a double, and a",
  "/// database keeps it as `.125999`.",
  "///",
  "/// Text that is no date-time is left as it is.",
  "fn as_stored(text: &str) -> String {",
  "let (whole, fraction) = match text.split_once('.') {",
  "Some((whole, fraction)) => (format!(\"{whole}Z\"), fraction.trim_end_matches('Z')),",
  'None => (text.to_string(), ""),',
  "};",
  'let micros = format!("0.{fraction}0")',
  ".parse::<f64>()",
  ".map_or(0.0, |part| (part * 1_000_000.0).round());",
  "",
  "OffsetDateTime::parse(&whole, &Rfc3339)",
  ".ok()",
  // A whole number from nought to a thousand by now, so the cast loses
  // nothing; `Duration` has no way to be made of a double's milliseconds
  // that does not round them again.
  ".and_then(|instant| instant.checked_add(Duration::milliseconds((micros / 1000.0).floor() as i64)))",
  ".map_or_else(|| text.to_string(), spelled)",
  "}",
  "",
];

export const emitRepository = (resource: Resource, names: RustNames, plan: ModelPlan): string => {
  const noun = names.noun;
  const client = supports(resource, "create") && resource.key.mintedBy === "client";
  const implemented = methods(resource, plan, names);
  const members = traitMembers(resource, names);
  const timeTypes = [
    ...(respells(resource) ? ["Duration"] : []),
    ...(stamps(resource) || respells(resource) ? ["OffsetDateTime"] : []),
  ];
  // An enum is named where a create fills a field of that type from the
  // schema's default, which is the one place this module spells a variant out.
  const filled = supports(resource, "create")
    ? defaultedFields(resource).flatMap((entry) =>
        plan.record
          .filter((field) => field.name === entry.name && entry.value !== null)
          .flatMap((field) => field.declarations)
          .flatMap((declaration) => (declaration.kind === "enum" ? [declaration.name] : [])),
      )
    : [];
  const modelTypes = [
    names.record,
    ...(writes(resource) ? [names.input] : []),
    names.key,
    ...new Set(filled),
  ];

  return [
    // What two values of a field come to when a list is sorted by it.
    ...(supports(resource, "list") ? ["use std::cmp::Ordering;"] : []),
    "use std::collections::BTreeMap;",
    "use std::future::Future;",
    "use std::sync::{Mutex, MutexGuard, PoisonError};",
    "",
    // Every list is sorted by what a record holds as JSON, whether or not it
    // is also narrowed by it.
    ...(supports(resource, "list") ? ["use serde::Serialize;", "use serde_json::Value;"] : []),
    ...(respells(resource) ? ["use time::format_description::well_known::Rfc3339;"] : []),
    ...(timeTypes.length > 0
      ? ["use time::macros::format_description;", `use time::{${timeTypes.join(", ")}};`]
      : []),
    "",
    `use super::model::{${modelTypes.join(", ")}};`,
    "",
    ...(supports(resource, "list")
      ? [
          ...filterType(resource, plan, names),
          ...rangeTypes(resource, plan, names),
          ...containsType(resource, plan, names),
          ...sortTypes(resource, names),
          ...(!narrowsList(resource)
            ? [
                "/// Which slice of the records a list returns, and in what order: the list's",
                "/// own, when `sort` is `None`.",
                "///",
                "/// `after` is a place in that order, and the slice is then of the records that",
                "/// follow it: `offset` counts from there, and the page's `total` is still of",
                "/// every record.",
                "///",
                ...limitNote(resource),
                // Not `Copy`: a place holds what a record does, which may be text.
                "#[derive(Debug, Clone, PartialEq)]",
                `pub struct ${names.listQuery} {`,
                "pub limit: usize,",
                "pub offset: usize,",
                `pub after: Option<${names.place}>,`,
                `pub sort: Option<${names.sort}>,`,
                "}",
              ]
            : [
                "/// Which slice a list returns, of which records and in what order: all of them",
                `/// when ${defaults(resource)}, and in the list's own order when \`sort\` is`,
                "/// `None`.",
                "///",
                "/// `after` is a place in that order, and the slice is then of the records that",
                "/// follow it: `offset` counts from there, and the page's `total` is still of",
                "/// every record the list was narrowed to.",
                "///",
                ...limitNote(resource),
                // Not `Copy`: a filter holds text, and so may a range and a place.
                "#[derive(Debug, Clone, PartialEq)]",
                `pub struct ${names.listQuery} {`,
                "pub limit: usize,",
                "pub offset: usize,",
                `pub after: Option<${names.place}>,`,
                ...(filterFields(resource).length === 0 ? [] : [`pub filter: ${names.filter},`]),
                ...(rangeFields(resource).length === 0 ? [] : [`pub ranges: ${names.ranges},`]),
                ...(containsFields(resource).length === 0
                  ? []
                  : [`pub contains: ${names.contains},`]),
                `pub sort: Option<${names.sort}>,`,
                "}",
              ]),
          "",
          "/// One slice, with the count of the records it was taken from, so a caller can",
          "/// page. A repository may read the two apart, and the Postgres one does, in two",
          "/// statements: a record stored or deleted between them is counted and not",
          "/// listed, or listed and not counted. The total says how far a list goes, and",
          "/// is not a number to settle anything by.",
          "///",
          ...(cursorOrders(resource).kind === "none"
            ? [
                "/// There is no `next`: this list has no cursor, since a cursor holds the key",
                "/// and the key is text of no length a cursor has room for. It is read on by",
                "/// `offset`, as far as `total`.",
                "#[derive(Debug, Clone, PartialEq, Serialize)]",
                `pub struct ${names.page} {`,
                `pub items: Vec<${names.record}>,`,
                "pub total: usize,",
                "}",
              ]
            : [
                "/// `next`, where there is one, is a cursor: where the page after this one",
                "/// starts, to be handed back as `after`. The handlers make it, from the last",
                "/// record of a page that a record follows, and a repository answers `None`.",
                "#[derive(Debug, Clone, PartialEq, Serialize)]",
                `pub struct ${names.page} {`,
                `pub items: Vec<${names.record}>,`,
                "pub total: usize,",
                // Left out of the JSON where there is none, as the TypeScript routes
                // leave it out: a client reads "no more" as the member not being there.
                `#[serde(skip_serializing_if = "Option::is_none")]`,
                "pub next: Option<String>,",
                "}",
              ]),
          "",
          ...(followed(resource) ? followQueryType(resource, names) : []),
        ]
      : []),
    ...(supports(resource, "create")
      ? [
          ...(client
            ? [
                "/// What a create came to. A key that is already taken is an ordinary answer,",
                "/// not an error: callers match on it.",
              ]
            : [
                "/// What a create came to. The server mints the key, so there is one answer",
                "/// today; it is an enum so that a second (a key already taken, where a client",
                "/// mints it) is a variant to add and not a signature to change.",
              ]),
          ...(dangles(resource)
            ? [
                "///",
                "/// A create that names, in a field which holds another record's key, a",
                "/// record there is not is not made, and ends `Dangling`, with the field.",
              ]
            : []),
          // Said for the variant that holds nothing, beside the one that holds
          // a record: see the answer enum in the handlers, which says why.
          ...(client || dangles(resource) ? ["#[allow(clippy::large_enum_variant)]"] : []),
          "#[derive(Debug, Clone, PartialEq)]",
          `pub enum ${names.created} {`,
          `Created(${names.record}),`,
          ...(client ? ["Conflict,"] : []),
          ...(dangles(resource) ? [`Dangling(${names.reference}),`] : []),
          "}",
          "",
          ...(refusesImport(resource)
            ? [
                "/// Why a record of a file of them was not stored, with its place in the",
                "/// file, from 0: its key held already, or by a record before it in the",
                "/// file, or a field naming a record there is not.",
                "#[derive(Debug, Clone, PartialEq)]",
                `pub enum ${names.importRefusal} {`,
                ...(client ? ["Taken(usize),", "Repeated(usize),"] : []),
                ...(dangles(resource) ? [`Dangling(usize, ${names.reference}),`] : []),
                "}",
                "",
                "/// What storing a file of records came to: all of them, or, for what was",
                "/// refused, none.",
                "#[derive(Debug, Clone, PartialEq)]",
                `pub enum ${names.imported} {`,
                "Created(usize),",
                `Refused(Vec<${names.importRefusal}>),`,
                "}",
                "",
              ]
            : []),
        ]
      : []),
    ...(updateDangles(resource)
      ? [
          "/// What a replace came to. No record with that key is an ordinary answer, and",
          "/// so is a field that names a record there is not, which writes nothing:",
          "/// callers match on it.",
          "#[allow(clippy::large_enum_variant)]",
          "#[derive(Debug, Clone, PartialEq)]",
          `pub enum ${names.updated} {`,
          `Updated(${names.record}),`,
          "Missing,",
          `Dangling(${names.reference}),`,
          "}",
          "",
        ]
      : []),
    ...(supports(resource, "update")
      ? [
          "/// What a revise came to. `E` is whatever `change` refuses with: the repository",
          "/// hands it back and does not look at it.",
          "#[allow(clippy::large_enum_variant)]",
          "#[derive(Debug, Clone, PartialEq)]",
          `pub enum ${names.revised}<E> {`,
          `Revised(${names.record}),`,
          "Refused(E),",
          "Missing,",
          ...(dangles(resource) ? [`Dangling(${names.reference}),`] : []),
          "}",
          "",
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          "/// What a remove that was asked about first came to. `E` is whatever `parting`",
          "/// refuses with: the repository hands it back and does not look at it.",
          "#[derive(Debug, Clone, PartialEq)]",
          `pub enum ${names.removed}<E> {`,
          "Removed,",
          "Refused(E),",
          "Missing,",
          ...(pinned(resource)
            ? [
                "/// Another record still points at it, and it is still there: what points.",
                `Referenced(${names.referrer}),`,
              ]
            : []),
          "}",
          "",
        ]
      : []),
    ...referenceDeclarations(resource, names, plan),
    "/// What storage itself got wrong: a database that is down, a query it refused.",
    "/// Never something a client sent. The routes answer it with a 500.",
    `pub type ${names.storageError} = Box<dyn std::error::Error + Send + Sync>;`,
    "",
    "/// Everything the routes ask of storage. A database adapter implements this",
    "/// trait; the routes never learn which one they were given.",
    ...(supports(resource, "update")
      ? [
          "///",
          ...(updateDangles(resource)
            ? [
                `/// \`update\` replaces the whole ${noun}, and says so when there is none with`,
                "/// that key.",
              ]
            : [
                `/// \`update\` replaces the whole ${noun} and resolves \`None\` when there is none`,
                "/// with that key.",
              ]),
          "/// `revise` shows `change` the record as it is held, and writes what it makes",
          "/// over that record and no other. It may be asked more than once, where a",
          "/// database had to begin again, so it decides and does nothing else.",
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          "///",
          `/// \`remove\` resolves whether there was ${article(noun)} ${noun} to remove. \`remove_if\` shows`,
          "/// `parting` the record as it is held, and removes that record and no other",
          "/// unless it refuses. It may be asked more than once, where a database had to",
          "/// begin again, so it decides and does nothing else.",
        ]
      : []),
    ...(dangles(resource)
      ? [
          "///",
          "/// A write that names, in a field which holds another record's key, a record",
          "/// there is not, is not made: it ends `Dangling`, with the field.",
        ]
      : []),
    ...(pinned(resource)
      ? [
          "///",
          `/// ${capitalize(article(noun))} ${noun} that another record points at is not removed: the remove`,
          "/// ends `Referenced`, with what points.",
        ]
      : []),
    `pub trait ${names.repository}: Send + Sync + 'static {`,
    ...resource.operations.flatMap((operation) =>
      operation === "list" && followed(resource)
        ? [...members.list, ...followTraitMember(resource, names)]
        : members[operation],
    ),
    "}",
    "",
    ...(stamps(resource) ? clock : []),
    ...(stamps(resource) || respells(resource) ? spelled : []),
    ...(respells(resource) ? asStored : []),
    "/// What the repository below holds. Kept in key order, which is the order a",
    "/// database is asked for.",
    "#[derive(Debug, Default)]",
    "struct Held {",
    `records: BTreeMap<${names.key}, ${names.record}>,`,
    ...(numbers(resource)
      ? [
          "/// The last number handed out. Counted, and not worked out from the records",
          "/// held, because a database never hands a number out twice: delete the",
          "/// newest record and the next one still gets a new number.",
          "last: i64,",
        ]
      : []),
    "}",
    "",
    ...holdsFunction(resource, plan, names),
    ...referenceFunctions(resource, names, plan),
    ...(supports(resource, "list") ? sortFunctions(resource, plan, names) : []),
    // The plural is whatever `--plural` was given: somebody else's prose,
    // which crosses into a comment the way a description does.
    ...docLines(
      `${capitalize(pluralNoun(resource))} held in memory: for tests, and for running the routes before a`,
    ),
    "/// database is chosen. Nothing here survives a restart.",
    // Of every resource and not only of one the others ask: each would else be
    // handed to its routes and gone, and GraphQL beside them could be handed
    // nothing that holds the same records.
    "///",
    ...(shared(resource)
      ? [
          "/// A copy is the same records: the app's other repositories ask it what they",
          "/// would ask its table's foreign keys, through copies of it.",
        ]
      : [
          "/// A copy is the same records, as a copy of a pool is the same database: what",
          "/// is handed one reads what is written through another.",
        ]),
    "#[derive(Debug, Default, Clone)]",
    `pub struct ${names.memoryRepository} {`,
    "held: std::sync::Arc<Mutex<Held>>,",
    ...(asking(resource) ? [`asks: ${names.asks},`] : []),
    "}",
    "",
    `impl ${names.memoryRepository} {`,
    "pub fn new() -> Self {",
    "Self::default()",
    "}",
    "",
    "/// What is held, whatever a thread that panicked while holding it left: every",
    "/// change below is made in one step, so there is no state in between for it",
    "/// to have left behind.",
    "fn held(&self) -> MutexGuard<'_, Held> {",
    "self.held.lock().unwrap_or_else(PoisonError::into_inner)",
    "}",
    ...(memoryMethods(resource, names).length > 0 ? ["", ...memoryMethods(resource, names)] : []),
    "}",
    "",
    `impl ${names.repository} for ${names.memoryRepository} {`,
    ...resource.operations.flatMap((operation) =>
      operation === "list" && followed(resource)
        ? [...implemented.list, ...followMemoryMethod(resource, names)]
        : implemented[operation],
    ),
    "}",
    "",
  ].join("\n");
};

// By code point, as every capital here is made: see `capitalized` in `rust.ts`.
const capitalize = (text: string): string => {
  const first = firstOf(text);

  return first.toUpperCase() + text.slice(first.length);
};

/** The resource's plural as words in prose: `purchase orders`. */
const pluralNoun = (resource: Resource): string =>
  resource.plural
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase();
