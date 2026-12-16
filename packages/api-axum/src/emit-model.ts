import type { Diagnostic, FieldNode, FieldShape } from "@formationjs/core";
import { patternFlags } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { fieldName, inputFields, statedDefault, supports } from "@formationjs/resource";
import {
  DATE_MESSAGE,
  DATE_TIME_MESSAGE,
  FORMAT_MESSAGES,
  NUMBER_MESSAGE,
  OPTION_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
  lowerBoundMessage,
  maxItemsMessage,
  maxLengthMessage,
  minItemsMessage,
  minLengthMessage,
  patternMessage,
  stepMessage,
  upperBoundMessage,
} from "@formationjs/schema-zod";

import { escaped } from "./emit-openapi.js";
import type { HelperId } from "./helpers.js";
import { helperFieldCount, helperSource, usesPatterns } from "./helpers.js";
import type { Place, PlaceNames, RustNames } from "./names.js";
import { placeNames, variantsOf } from "./names.js";
import {
  asIdentifier,
  docLines,
  rustFloat,
  rustString,
  snakeName,
  snakeWords,
  uniquely,
} from "./rust.js";

/**
 * The model module: a resource's types, and the function that reads a request
 * body as one of them or says everything that is wrong with it.
 *
 * In the TypeScript a resource is generated as, the schema is a Zod object and
 * the types are inferred from it. Rust has no Zod, so both halves are stated
 * here: a struct per object, an enum per list of options, and a reader per
 * struct that checks each property against the rules the schema gives it.
 *
 * The readers are written to be read. Each property is one statement, and the
 * rules it is held to are named beside it, in the order the schema's own
 * validator applies them:
 *
 *     let sku = text(
 *         fields.get("sku"),
 *         &under(path, "sku"),
 *         issues,
 *         &Text {
 *             min: Some((3, "Must be at least 3 characters")),
 *             pattern: Some((&ORDER_LINE_SKU, "Invalid format")),
 *             ..Text::ANY
 *         },
 *     );
 *
 * What `text` and the rest do is in `helpers.ts`, with why they do it that way.
 */

/** Whether any operation reads a request body. */
export const readsBody = (resource: Resource): boolean =>
  supports(resource, "create") || supports(resource, "update");

/**
 * Whether any operation can answer 422 with issues: one that reads a body, and
 * a list, which refuses a query parameter it does not have.
 */
export const refusesRequests = (resource: Resource): boolean =>
  readsBody(resource) || supports(resource, "list");

type Declaration =
  | Readonly<{ kind: "struct"; name: string; reader: string; fields: readonly FieldPlan[] }>
  | Readonly<{
      kind: "enum";
      name: string;
      variants: readonly Readonly<{ value: string; variant: string }>[];
    }>
  | Readonly<{ kind: "pattern"; name: string; source: string }>;

/** How a value of some shape is held and read. */
type Reading = Readonly<{
  /** The Rust type a struct holds it as. */
  type: string;
  /** Whether Rust copies a value of that type, so that taking one out of a record is not a `clone`. */
  copied: boolean;
  /** A Rust expression that reads it, as `Option<type>`, from a value at a path. */
  read: (value: string, path: string) => string;
  /** The function that reads it, where it is one that can be handed over by name. */
  reader?: string;
  /** The value as a Rust expression, for a default the schema states. */
  literal: (value: string | number | boolean) => string | undefined;
  uses: readonly HelperId[];
  declarations: readonly Declaration[];
  /** What this target cannot generate yet, said rather than emitted wrong. */
  unsupported: readonly string[];
}>;

export type FieldPlan = Readonly<{
  /** The property's name in JSON. */
  name: string;
  /** The struct field's name. */
  ident: string;
  type: string;
  /** Whether Rust copies a value of that type. An `Option` of one is copied too. */
  copied: boolean;
  /** Arguments of the field's `#[serde(...)]`. */
  serde: readonly string[];
  /** Lines of doc comment. */
  doc: readonly string[];
  /** The statement that reads it out of `fields`, for a struct a body is read into. */
  read: string;
  /** How the struct literal takes what was read: `name?`, or `name` when reading cannot fail. */
  take: string;
  /** A value the schema states for the field, as an expression of the type it is held as. */
  literal: (value: string | number | boolean) => string | undefined;
  uses: readonly HelperId[];
  declarations: readonly Declaration[];
  unsupported: readonly string[];
}>;

type Context = Readonly<{ names: RustNames; places: PlaceNames }>;

const quoted = (text: string): string => rustString(text);

/**
 * The rules a value is held to, as the struct a helper reads them from: the
 * ones the schema states, and the rest from the struct with none (`..Text::ANY`).
 *
 * Unless the schema states every one, which a list with both a least and a
 * most number of items does. Then there is no rest, and clippy reports a
 * struct that says there is (`needless_update`), which a project that denies
 * warnings does not build with.
 */
const rules = (struct: string, base: string, entries: readonly string[]): string =>
  entries.length === 0
    ? `&${base}`
    : `&${struct} { ${entries.join(", ")}${statesAll(struct, entries) ? "" : `, ..${base}`} }`;

/**
 * Whether the rules stated are every rule the struct has. A reader of such a
 * value does not name the struct's `ANY`, and so does not ask the helpers to
 * declare it: a module whose only list has both its bounds would otherwise
 * declare a constant nothing reads, which the compiler reports.
 */
const statesAll = (struct: string, entries: readonly string[]): boolean =>
  entries.length === helperFieldCount(struct);

// Exhaustive on purpose: a format has to say here which helper checks it.
// `undefined` is a format that changes a form's control and not what is valid.
const FORMAT_HELPERS = {
  email: "email",
  url: "url",
  uuid: "uuid",
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
} as const satisfies Readonly<
  Record<NonNullable<Extract<FieldShape, { kind: "string" }>["format"]>, HelperId | undefined>
>;

const noLiteral = (): undefined => undefined;

const textReading = (
  shape: Extract<FieldShape, { kind: "string" }>,
  place: Place,
  context: Context,
): Reading => {
  const helper = shape.format === undefined ? undefined : FORMAT_HELPERS[shape.format];
  const message = shape.format === undefined ? undefined : FORMAT_MESSAGES[shape.format];
  const format = helper === undefined || message === undefined ? undefined : { helper, message };
  const pattern = shape.pattern;
  const statik = context.places.patternAt(place);
  const entries = [
    ...(format === undefined
      ? []
      : [`format: Some((${format.helper}, ${quoted(format.message)}))`]),
    // A minimum of nothing is no rule, which is how the validator is emitted too.
    ...(shape.min === undefined || shape.min.value <= 0
      ? []
      : [`min: Some((${shape.min.value}, ${quoted(minLengthMessage(shape.min))}))`]),
    ...(shape.max === undefined
      ? []
      : [`max: Some((${shape.max.value}, ${quoted(maxLengthMessage(shape.max))}))`]),
    ...(pattern === undefined
      ? []
      : [`pattern: Some((&${statik}, ${quoted(patternMessage(pattern))}))`]),
  ];

  return {
    type: "String",
    copied: false,
    read: (value, path) =>
      `text(${value}, ${path}, issues, ${rules("Text", "Text::ANY", entries)})`,
    literal: (value) => (typeof value === "string" ? `${quoted(value)}.to_string()` : undefined),
    uses: [
      "text",
      ...(statesAll("Text", entries) ? [] : ["anyText" as const]),
      ...(format === undefined ? [] : [format.helper]),
    ],
    declarations:
      pattern === undefined ? [] : [{ kind: "pattern", name: statik, source: pattern.value }],
    unsupported: [],
  };
};

const numberReading = (shape: Extract<FieldShape, { kind: "number" }>): Reading => {
  const entries = [
    ...(shape.integer ? [`whole: Some(${quoted(WHOLE_NUMBER_MESSAGE)})`] : []),
    ...(shape.min === undefined
      ? []
      : [
          `${shape.min.exclusive === true ? "above" : "min"}: Some((${rustFloat(shape.min.value)}, ${quoted(lowerBoundMessage(shape.min))}))`,
        ]),
    ...(shape.max === undefined
      ? []
      : [
          `${shape.max.exclusive === true ? "below" : "max"}: Some((${rustFloat(shape.max.value)}, ${quoted(upperBoundMessage(shape.max))}))`,
        ]),
    ...(shape.step === undefined
      ? []
      : [`step: Some((${rustFloat(shape.step)}, ${quoted(stepMessage(shape.step))}))`]),
  ];
  const held = rules("Number", `Number::of(${quoted(NUMBER_MESSAGE)})`, entries);

  return shape.integer
    ? {
        type: "i64",
        copied: true,
        read: (value, path) => `whole(${value}, ${path}, issues, ${held})`,
        literal: (value) =>
          typeof value === "number" && Number.isSafeInteger(value) ? String(value) : undefined,
        uses: ["whole"],
        declarations: [],
        unsupported: [],
      }
    : {
        type: "f64",
        copied: true,
        read: (value, path) => `number(${value}, ${path}, issues, ${held})`,
        literal: (value) => (typeof value === "number" ? rustFloat(value) : undefined),
        uses: ["number"],
        declarations: [],
        unsupported: [],
      };
};

const enumReading = (
  shape: Extract<FieldShape, { kind: "enum" }>,
  place: Place,
  context: Context,
): Reading => {
  const message = quoted(shape.message?.text ?? OPTION_MESSAGE);
  const variants = variantsOf(shape);
  const values = shape.options.map((option) => option.value);
  const texts = values.filter((value): value is string => typeof value === "string");
  const numbers = values.filter((value): value is number => typeof value === "number");

  // An enum of its own: the options are text, and each names a variant.
  if (variants !== undefined) {
    const name = context.places.typeAt(place);

    return {
      type: name,
      copied: true,
      read: (value, path) =>
        `named(${value}, ${path}, issues, &[${variants.map((entry) => `(${quoted(entry.value)}, ${name}::${entry.variant})`).join(", ")}], ${message})`,
      literal: (value) => {
        const chosen = variants.find((entry) => entry.value === value);

        return chosen === undefined ? undefined : `${name}::${chosen.variant}`;
      },
      uses: ["named"],
      declarations: [{ kind: "enum", name, variants }],
      unsupported: [],
    };
  }

  // Text that makes no variant names ("in-progress" beside "in_progress"): held as text.
  if (texts.length === values.length) {
    return {
      type: "String",
      copied: false,
      read: (value, path) =>
        `named(${value}, ${path}, issues, &[${texts.map((text) => `(${quoted(text)}, ${quoted(text)})`).join(", ")}], ${message}).map(String::from)`,
      literal: (value) => (typeof value === "string" ? `${quoted(value)}.to_string()` : undefined),
      uses: ["named"],
      declarations: [],
      unsupported: [],
    };
  }

  if (numbers.length === values.length) {
    const whole = numbers.every((value) => Number.isSafeInteger(value));

    return {
      type: whole ? "i64" : "f64",
      copied: true,
      read: (value, path) =>
        `numbered(${value}, ${path}, issues, &[${numbers.map((option) => `(${rustFloat(option)}, ${whole ? String(option) : rustFloat(option)})`).join(", ")}], ${message})`,
      literal: (value) =>
        typeof value === "number" ? (whole ? String(value) : rustFloat(value)) : undefined,
      uses: ["numbered"],
      declarations: [],
      unsupported: [],
    };
  }

  // Text and numbers in one list: held as the JSON it is.
  return {
    type: "Value",
    copied: false,
    read: (value, path) =>
      `listed(${value}, ${path}, issues, &[${values.map((option) => `Value::from(${typeof option === "string" ? quoted(option) : Number.isSafeInteger(option) ? `${option}_i64` : rustFloat(option)})`).join(", ")}], ${message})`,
    literal: noLiteral,
    uses: ["listed"],
    declarations: [],
    unsupported: [],
  };
};

// No `default` arm: a new shape has to say here how Rust holds and reads it,
// or fail to compile.
const shapeReading = (shape: FieldShape, place: Place, context: Context): Reading => {
  switch (shape.kind) {
    case "string":
      return textReading(shape, place, context);
    case "number":
      return numberReading(shape);
    case "boolean":
      return {
        type: "bool",
        copied: true,
        read: (value, path) => `boolean(${value}, ${path}, issues)`,
        reader: "boolean",
        literal: (value) => (typeof value === "boolean" ? String(value) : undefined),
        uses: ["boolean"],
        declarations: [],
        unsupported: [],
      };
    case "enum":
      return enumReading(shape, place, context);
    case "date":
      return {
        type: "String",
        copied: false,
        read: (value, path) =>
          shape.time
            ? `date_time(${value}, ${path}, issues, ${quoted(DATE_TIME_MESSAGE)})`
            : `date(${value}, ${path}, issues, ${quoted(DATE_MESSAGE)})`,
        literal: noLiteral,
        uses: [shape.time ? "dateTime" : "date"],
        declarations: [],
        // A `Date` object is something only an authored validator holds, and
        // this target does not take one: see `index.ts`.
        unsupported: shape.encoding === "date-object" ? ["a date held as a Date object"] : [],
      };
    case "array": {
      const of = shapeReading(shape.of, [...place, "*"], context);
      const entries = [
        ...(shape.min === undefined || shape.min.value <= 0
          ? []
          : [`min: Some((${shape.min.value}, ${quoted(minItemsMessage(shape.min))}))`]),
        ...(shape.max === undefined
          ? []
          : [`max: Some((${shape.max.value}, ${quoted(maxItemsMessage(shape.max))}))`]),
      ];
      const item = of.reader ?? `|value, path, issues| ${of.read("value", "path")}`;

      return {
        type: `Vec<${of.type}>`,
        copied: false,
        read: (value, path) =>
          `list(${value}, ${path}, issues, ${rules("List", "List::ANY", entries)}, ${item})`,
        literal: noLiteral,
        uses: ["list", ...(statesAll("List", entries) ? [] : ["anyList" as const]), ...of.uses],
        declarations: of.declarations,
        unsupported: of.unsupported,
      };
    }
    case "object": {
      const name = context.places.typeAt(place);
      const reader = context.places.readerAt(place);
      const fields = fieldPlans(shape.fields, place, context, false);

      return {
        type: name,
        copied: false,
        read: (value, path) => `${reader}(${value}, ${path}, issues)`,
        reader,
        literal: noLiteral,
        uses: ["object", "under", ...fields.flatMap((field) => field.uses)],
        declarations: [
          { kind: "struct", name, reader, fields },
          ...fields.flatMap((field) => field.declarations),
        ],
        unsupported: fields.flatMap((field) => field.unsupported),
      };
    }
    case "union":
      return {
        type: "Value",
        copied: false,
        read: (value, path) => `something(${value}, ${path}, issues)`,
        literal: noLiteral,
        uses: ["something"],
        declarations: [],
        unsupported: ["a value that may be one of several shapes (a union)"],
      };
    // The value is still part of the record, so it is still held: as the JSON
    // it is, since nothing says what else it could be.
    case "file":
    case "unsupported":
      return {
        type: "Value",
        copied: false,
        read: (value, path) => `something(${value}, ${path}, issues)`,
        reader: "something",
        literal: noLiteral,
        uses: ["something"],
        declarations: [],
        unsupported: [],
      };
  }
};

/** Whether a shape is validated as "anything": it has no type for a rule to be about. */
const untyped = (shape: FieldShape): boolean =>
  shape.kind === "unsupported" || shape.kind === "file";

/** The names a reader function already uses: its three parameters, and the object it reads out of. */
const READER_LOCALS = ["value", "path", "issues", "fields"];

/**
 * What each field is read into, in a reader: a local of the field's own name,
 * unless the reader means something else by that name.
 *
 * It means something by its own four (`READER_LOCALS`) and by every function
 * the module declares, because each statement after the first calls some of
 * them by name. A schema with `text` and then `title` reads the second with
 * `text(...)`, and by then `text` was the first field's value: "expected
 * function, found `Option<String>`". The same for `date`, `email`, `url`,
 * `list`, `under`, which every later field calls, and for a struct's own
 * reader. Those names are common ones for a property to have.
 *
 * So such a local gets an underscore, and the struct's field keeps its name
 * (`text: text_?`). Every function the module has is ruled out, and not only
 * the ones this reader happens to call: which of them it calls changes with
 * the next field added to the schema, and a local should not be renamed by
 * that.
 *
 * One underscore is always enough, and the name it makes is nobody else's. A
 * field's own name is words joined by underscores (`snakeName`), so it ends
 * in one only where it is a word Rust keeps and cannot write raw (`self_`),
 * and two fields that fold to one name are told apart by a number
 * (`text_2`). No function is called by a word Rust keeps, so no field is
 * already named what a renamed local becomes.
 */
const localsFor = (idents: readonly string[], functions: readonly string[]): readonly string[] => {
  const meant = new Set([...READER_LOCALS, ...functions]);

  return idents.map((ident) => {
    const own = ident.replace(/^r#/, "");

    return meant.has(own) ? `${own}_` : ident;
  });
};

const docOf = (description: string | undefined): readonly string[] =>
  description === undefined ? [] : docLines(description);

/**
 * A struct's fields, each with how it is held and how it is read.
 *
 * `top` is whether these are a record's own fields. Two things are true of
 * those alone: a default the schema states is filled in, and null in a field
 * that may also be left out is that field left out, because a column has one
 * blank. Deeper down a value is part of a document, which keeps null as null.
 */
export const fieldPlans = (
  fields: readonly FieldNode[],
  place: Place,
  context: Context,
  top: boolean,
  /** Names the struct has already: a key the schema does not have, where one is added. */
  taken: readonly string[] = [],
): readonly FieldPlan[] => {
  // Told apart first and made into identifiers after, so that `self` beside
  // `Self` is `self_` and `self_2`, not an underscore on an underscore.
  // And told apart once more: `_` is made into `__`, which another may be.
  const idents = uniquely(
    uniquely(
      fields.map((field, index) => snakeWords(fieldName(field), `field_${index + 1}`)),
      taken,
    ).map(asIdentifier),
  );
  const locals = localsFor(idents, context.places.functions);

  return fields.map((field, index): FieldPlan => {
    const name = fieldName(field);
    const ident = idents[index] ?? `field_${index + 1}`;
    const bare = ident.replace(/^r#/, "");
    const local = locals[index] ?? ident;
    const reading = shapeReading(field.shape, [...place, name], context);
    const get = `fields.get(${quoted(name)})`;
    const at = `&under(path, ${quoted(name)})`;
    const inner = reading.read("value", at);
    const stated = top && field.optional ? statedDefault(field) : undefined;
    const filled = stated === undefined ? undefined : reading.literal(stated);
    const serde = [
      ...(bare === name ? [] : [`rename = ${quoted(name)}`]),
      ...(field.optional ? [`skip_serializing_if = "Option::is_none"`] : []),
    ];
    const common = {
      name,
      ident,
      serde,
      copied: reading.copied,
      literal: reading.literal,
      doc: docOf(field.description),
      declarations: reading.declarations,
      unsupported: reading.unsupported,
    };
    const fallible = (type: string, expression: string, uses: readonly HelperId[]): FieldPlan => ({
      ...common,
      type,
      read: `let ${local} = ${expression};`,
      // Spelled out even where the two names are one: `name?` alone is not a field.
      take: `${ident}: ${local}?`,
      uses: ["under", ...reading.uses, ...uses],
    });

    if (untyped(field.shape)) {
      // Anything at all, null included. All a required one has to do is be
      // there; an optional one is held as it was sent, or as nothing.
      return !field.optional
        ? fallible("Value", reading.read(get, at), [])
        : {
            ...common,
            // Deeper down, null is kept as the value it is, and is read back
            // as one: see `present`.
            ...(top ? {} : { serde: [...serde, "default", `deserialize_with = "present"`] }),
            type: "Option<Value>",
            read: `let ${local} = ${top ? `anything(${get})` : `${get}.cloned()`};`,
            take: ident === local ? local : `${ident}: ${local}`,
            uses: top ? ["anything"] : [],
          };
    }

    if (!field.optional) {
      return field.nullable
        ? fallible(`Option<${reading.type}>`, `nullable(${get}, |value| ${inner})`, ["nullable"])
        : fallible(reading.type, reading.read(get, at), []);
    }

    if (filled !== undefined) {
      return fallible(
        `Option<${reading.type}>`,
        field.nullable
          ? `defaulted(${get}, ${filled}, |value| nullable(value, |value| ${inner}))`
          : `defaulted(${get}, ${filled}, |value| ${inner}.map(Some))`,
        ["defaulted", ...(field.nullable ? (["nullable"] as const) : [])],
      );
    }

    if (!field.nullable) {
      return fallible(`Option<${reading.type}>`, `optional(${get}, |value| ${inner})`, [
        "optional",
      ]);
    }

    return top
      ? fallible(`Option<${reading.type}>`, `blank(${get}, |value| ${inner})`, ["blank"])
      : {
          ...fallible(
            `Option<Option<${reading.type}>>`,
            `optional(${get}, |value| nullable(value, |value| ${inner}))`,
            ["optional", "nullable"],
          ),
          // Read back with null kept apart from left out: see `present`.
          serde: [...serde, "default", `deserialize_with = "present"`],
        };
  });
};

const KEY_TYPES = { uuid: "String", string: "String", integer: "i64" } as const;

/** The Rust type a key is held as. */
export const keyTypeOf = (resource: Resource): string => KEY_TYPES[resource.key.type];

export type ModelPlan = Readonly<{
  /** A stored record's fields, the key among them. */
  record: readonly FieldPlan[];
  /** What a client sends: the record's fields the server does not own. */
  input: readonly FieldPlan[];
  /** The record field that is the key. */
  key: FieldPlan;
  /** The function that reads what a client sends: `order_input`. */
  reader: string;
  unsupported: readonly string[];
}>;

/**
 * How a resource's record and input are held. The repository and the handlers
 * are emitted from this too, so that they name each field as the model does.
 */
export const planModel = (resource: Resource, names: RustNames): ModelPlan => {
  const context: Context = { names, places: placeNames(resource, names) };
  // `ID` in a schema whose key is an `id` formation adds is a second `id` in
  // snake case, and a struct holds one field of a name.
  const planned = fieldPlans(
    resource.fields,
    [],
    context,
    true,
    resource.key.origin === "added" ? [snakeWords(resource.key.name, "key")] : [],
  );
  const keyType = keyTypeOf(resource);
  // A record always has its key, whatever the schema says of the field: a key
  // the server mints may be declared optional, and one the schema lacks is added.
  const keyed = planned.map((field) =>
    field.name === resource.key.name
      ? { ...field, type: keyType, serde: field.serde.filter((entry) => !entry.startsWith("skip")) }
      : field,
  );
  const added: FieldPlan = {
    name: resource.key.name,
    ident: snakeName(resource.key.name, "key"),
    type: keyType,
    copied: keyType === "i64",
    serde: [],
    doc: [],
    read: "",
    take: "",
    literal: noLiteral,
    uses: [],
    declarations: [],
    unsupported: [],
  };
  const record = resource.key.origin === "added" ? [added, ...keyed] : keyed;
  const sent = new Set(inputFields(resource).map(fieldName));
  const input = keyed.filter((field) => sent.has(field.name));

  return {
    record,
    input,
    key: record.find((field) => field.name === resource.key.name) ?? added,
    reader: context.places.reader,
    unsupported: [...new Set(planned.flatMap((field) => field.unsupported))],
  };
};

const attribute = (field: FieldPlan): readonly string[] =>
  field.serde.length === 0 ? [] : [`#[serde(${field.serde.join(", ")})]`];

/**
 * How many types one inside another clippy takes in a field before it calls
 * the type "very complex" (`type_complexity`), which a project that denies
 * warnings does not build with. It scores a type ten for each type in it,
 * times how deep that type stands, and reports past 250: five wrappers round
 * a value come to 210, and six to 280.
 */
const WRAPPERS_CLIPPY_TAKES = 5;

/**
 * The attribute that tells clippy a field's type is meant, where it would
 * report it. A schema's lists of lists are held as what they are
 * (`Vec<Vec<…>>`), and a schema may nest more of them than clippy takes:
 * the coordinates of a set of polygons are four deep before the field may be
 * left out or null. Its advice is a `type` for part of it, which would be a
 * name for something the schema has no name for. Each `<` is one wrapper,
 * because every type here that takes a parameter takes one.
 */
const complexity = (field: FieldPlan): readonly string[] =>
  (field.type.match(/</g) ?? []).length > WRAPPERS_CLIPPY_TAKES
    ? ["#[allow(clippy::type_complexity)]"]
    : [];

/**
 * A struct, as something to send, and where `read` says so as something to
 * read back: a record, and whatever a record holds, is read out of the JSON a
 * database hands over. What a client sends is read by the reader instead,
 * which says what is wrong with it, so that struct is not.
 */
const structSource = (
  name: string,
  doc: readonly string[],
  fields: readonly FieldPlan[],
  read: boolean,
): readonly string[] => [
  ...doc,
  `#[derive(Debug, Clone, PartialEq, Serialize${read ? ", Deserialize" : ""})]`,
  `pub struct ${name} {`,
  ...fields.flatMap((field) => [
    ...field.doc,
    ...attribute(field),
    ...complexity(field),
    `pub ${field.ident}: ${field.type},`,
  ]),
  "}",
  "",
];

const readerSource = (
  reader: string,
  type: string,
  fields: readonly FieldPlan[],
  names: RustNames,
): readonly string[] => [
  `fn ${reader}(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>) -> Option<${type}> {`,
  // With nothing to read out of it, a body still has to be an object, and
  // what it holds is not given a name nothing would use.
  fields.length === 0
    ? "object(value, path, issues)?;"
    : "let fields = object(value, path, issues)?;",
  ...fields.map((field) => field.read),
  "",
  `Some(${type} {`,
  ...fields.map((field) => `${field.take},`),
  "})",
  "}",
  "",
];

/** Every declaration under a set of fields, each once and in the order it is first met. */
const declared = (fields: readonly FieldPlan[]): readonly Declaration[] =>
  fields
    .flatMap((field) => field.declarations)
    .filter(
      (declaration, index, all) =>
        all.findIndex(
          (other) => other.kind === declaration.kind && other.name === declaration.name,
        ) === index,
    );

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

export const emitModel = (resource: Resource, names: RustNames, plan: ModelPlan): string => {
  const reads = readsBody(resource);
  const noun = names.noun;
  const types = declared(plan.record);
  // A reader, and the pattern it tests, only for what a body is read into: a
  // type only the server fills is declared and never read from a request.
  const readable = reads ? declared(plan.input) : [];
  const used: readonly HelperId[] = reads
    ? ["object", ...plan.input.flatMap((field) => field.uses)]
    : [];
  const helpers = helperSource(used, names);
  const patterns = readable.flatMap((declaration) =>
    declaration.kind === "pattern" ? [declaration] : [],
  );
  // Whether any field is held as JSON, by the types its type is made of
  // (`Option<Vec<Value>>` is `Option`, `Vec` and `Value`) and not by its
  // spelling: a resource called `Stock` holds a document `value` as a
  // `StockValue`, which is no JSON value, and a module that imported `Value`
  // for it would be told the import is unused. No type of the module's own is
  // called `Value` alone: it is a name the modules use (`isTakenTypeName`).
  const holdsValue = [
    ...plan.record,
    ...types.flatMap((type) => (type.kind === "struct" ? type.fields : [])),
  ].some((field) => field.type.split(/[<>, ]+/).includes("Value"));
  const owned = resource.managed.map((entry) => `\`${entry.name}\``).join(", ");
  const described = docOf(resource.description);
  // Whether any field is one that may be left out or null, kept apart.
  const twice = [
    ...plan.record,
    ...types.flatMap((type) => (type.kind === "struct" ? type.fields : [])),
  ].some((field) => field.serde.some((entry) => entry.startsWith("deserialize_with")));

  return [
    ...(reads && usesPatterns(used) ? ["use std::sync::LazyLock;", "", "use regress::Regex;"] : []),
    `use serde::{${["Deserialize", ...(twice ? ["Deserializer"] : []), "Serialize"].join(", ")}};`,
    ...(reads ? ["use serde_json::{Map, Value};"] : holdsValue ? ["use serde_json::Value;"] : []),
    "",
    ...(refusesRequests(resource)
      ? [
          "/// One thing wrong with a request: a value in its body, at the dotted path a",
          "/// form field is bound by, or a parameter in a list's query, by its name.",
          "#[derive(Debug, Clone, PartialEq, Eq, Serialize)]",
          `pub struct ${names.issue} {`,
          "pub path: String,",
          "pub message: String,",
          "}",
          "",
        ]
      : []),
    ...structSource(
      names.record,
      [
        `/// A stored ${noun}.${resource.key.origin === "added" ? ` The schema has no key, so one is added: \`${resource.key.name}\`.` : ""}`,
        // Set apart from the line above only where it says something: a
        // description of nothing but spaces has no lines.
        ...(described.length === 0 ? [] : ["///", ...described]),
      ],
      plan.record,
      true,
    ),
    ...(reads
      ? structSource(
          names.input,
          [
            `/// What a client sends to create or replace ${article(noun)} ${noun}.`,
            ...(resource.managed.length === 0
              ? ["/// The server owns none of the schema's fields, so this is every one of them."]
              : // A property's name is the schema's text, as much as a description is.
                docLines(`The schema without the fields the server owns: ${owned}.`)),
          ],
          plan.input,
          false,
        )
      : []),
    ...types.flatMap((declaration) => {
      // A subset on purpose: a pattern is declared beside the reader that tests it.
      switch (declaration.kind) {
        case "struct":
          return structSource(declaration.name, [], declaration.fields, true);
        case "enum":
          return [
            "#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]",
            `pub enum ${declaration.name} {`,
            ...declaration.variants.flatMap((entry) => [
              ...(entry.variant === entry.value
                ? []
                : [`#[serde(rename = ${quoted(entry.value)})]`]),
              `${entry.variant},`,
            ]),
            "}",
            "",
          ];
        case "pattern":
          return [];
      }
    }),
    `/// What identifies ${article(noun)} ${noun}.`,
    `pub type ${names.key} = ${keyTypeOf(resource)};`,
    "",
    ...(twice
      ? [
          "/// Reads a property that is there as `Some`, null included. Left to itself,",
          "/// serde reads null as the property not being there at all, and inside a",
          "/// document the two are different things: one was sent, the other was not.",
          "fn present<'de, T, D>(deserializer: D) -> Result<Option<T>, D::Error>",
          "where",
          "T: Deserialize<'de>,",
          "D: Deserializer<'de>,",
          "{",
          "T::deserialize(deserializer).map(Some)",
          "}",
          "",
        ]
      : []),
    ...(reads
      ? [
          `/// Reads a request body as ${article(noun)} ${noun}'s input, or says everything that is`,
          "/// wrong with it: each issue at the dotted path of the value it is about.",
          "///",
          "/// A property the schema does not name is left out, not refused.",
          `pub fn ${names.parse}(body: &Value) -> Result<${names.input}, Vec<${names.issue}>> {`,
          "let mut issues = Vec::new();",
          "",
          `match ${plan.reader}(Some(body), "", &mut issues) {`,
          "Some(input) if issues.is_empty() => Ok(input),",
          "_ => Err(issues),",
          "}",
          "}",
          "",
          ...readerSource(plan.reader, names.input, plan.input, names),
          ...readable.flatMap((declaration) => {
            // A subset on purpose: an enum has no reader of its own, it is
            // one of the options its field lists.
            switch (declaration.kind) {
              case "struct":
                return readerSource(
                  declaration.reader,
                  declaration.name,
                  declaration.fields,
                  names,
                );
              case "enum":
                return [];
              case "pattern":
                return [];
            }
          }),
          ...patterns.flatMap((declaration) => [
            // `regress` reads a pattern as JavaScript does, flags and all.
            `static ${declaration.name}: Pattern = LazyLock::new(|| ${patternFlags(declaration.source) === "" ? `Regex::new(${quoted(declaration.source)})` : `Regex::with_flags(${quoted(declaration.source)}, ${quoted(patternFlags(declaration.source))})`}.ok());`,
            "",
          ]),
          "// ---- What the readers above are written in ------------------------------------",
          "//",
          "// Each takes a value where it was looked for (`None` when the body has no such",
          "// property), the dotted path it was looked for at, and the list every issue is",
          "// added to. Each gives back the value as its type, or `None` when it added an",
          "// issue. None of them stops at the first thing wrong: a body is answered with",
          "// everything that is wrong with it.",
          "",
          ...helpers,
        ]
      : []),
  ].join("\n");
};

/**
 * How deep a record's types may go, as `typeDepth` counts, and still be
 * generated.
 *
 * A record that holds a document that holds a list is a type inside a type,
 * and the compiler follows them down to say whether a record may cross
 * threads, which every route asks, and how one is dropped. It follows 128
 * levels and then stops the build ("overflow evaluating the requirement
 * `…: Send`", "reached the recursion limit"). Only the root of a crate can
 * raise that, and the root is the project's own file.
 *
 * Measured with the compiler the golden example pins: a count of 113 builds
 * and 114 does not, for documents alone, for lists alone and for the two
 * mixed. This is a margin under that and not its edge, because the edge is
 * the compiler's and the standard library's to move, and nothing written by
 * hand comes near either: it is a document a hundred documents deep.
 *
 * It is the limit of the types, and not the first one every deep schema
 * meets. A resource that is also to describe its routes (`--openapi`) is
 * refused sooner, by how deep the description nests (`MAX_JSON_DEPTH` in
 * `emit-openapi.ts`): a document inside a document is two levels of that, so
 * documents alone are described 47 deep and refused at 48, and at half that
 * where each may be null. And a running service answers 422 to a body nested
 * more than 64 levels, whatever its types would hold (`MAX_DEPTH` in
 * `emit-handlers.ts`). So this is how deep the generator writes types that
 * compile, and says nothing of how deep a request may go.
 */
export const MAX_TYPE_DEPTH = 100;

/**
 * What a list costs the compiler in levels: `Vec` is a type inside two more
 * of the standard library's before it reaches what it holds.
 */
const LIST_LEVELS = 3;

const shapeDepth = (shape: FieldShape): number => {
  switch (shape.kind) {
    case "object":
      return 1 + fieldsDepth(shape.fields);
    case "array":
      return LIST_LEVELS + shapeDepth(shape.of);
    // Only the two kinds that hold others. Every other kind is held as a
    // type that ends there, whatever the schema says of it.
    default:
      return 0;
  }
};

/**
 * A level for a field that may be left out and one for a field that may be
 * null, each of which is an `Option` where it is held as one. A record's own
 * field that is both is held as a single `Option`, so this counts one too
 * many for it, once: the count is never under what the compiler will find.
 */
const fieldsDepth = (fields: readonly FieldNode[]): number =>
  fields.reduce(
    (deepest, field) =>
      Math.max(
        deepest,
        (field.optional ? 1 : 0) + (field.nullable ? 1 : 0) + shapeDepth(field.shape),
      ),
    0,
  );

/** How many types deep a resource's record goes under the record itself: see `MAX_TYPE_DEPTH`. */
export const typeDepth = (resource: Resource): number => fieldsDepth(resource.fields);

/** Half of a surrogate pair with no other half. Read by code point, a whole pair is one character and is not this. */
const HALF = /\p{Cs}/u;

/** Whether a value holds such a half anywhere: in text, in a list's items, in an object's keys or what they hold. */
const holdsHalf = (value: unknown): boolean =>
  typeof value === "string"
    ? HALF.test(value)
    : Array.isArray(value)
      ? value.some(holdsHalf)
      : typeof value === "object" && value !== null
        ? Object.entries(value).some(([key, held]) => HALF.test(key) || holdsHalf(held))
        : false;

/** A name as a message can say it: each half as the escape JSON writes it by, since no terminal prints one. */
const shown = (name: string): string =>
  `"${[...name].map((character) => (HALF.test(character) ? escaped(character) : character)).join("")}"`;

/**
 * What of a shape is data and holds a half, as words for a refusal. `of` is
 * the property the shape is the value of.
 *
 * Every kind is answered, and none by a `default`: a kind added to the IR
 * that holds text of its own does not compile here until somebody has said
 * whether that text is data.
 */
const halvesInShape = (shape: FieldShape, of: string): readonly string[] => {
  switch (shape.kind) {
    case "string":
      // What a value is matched against. A pattern that asks for a half asks
      // for what no request to a Rust service can hold.
      return holdsHalf(shape.pattern?.value) ? [`the pattern of ${of}`] : [];
    case "enum":
      return [
        ...(shape.options.some((option) => holdsHalf(option.value)) ? [`an option of ${of}`] : []),
        // The one message of the schema's own that the model writes out: it
        // is what a client is told when it sends none of the options.
        ...(holdsHalf(shape.message?.text) ? [`the message of ${of}`] : []),
      ];
    case "array":
      return halvesInShape(shape.of, of);
    case "object":
      return halvesIn(shape.fields);
    case "union":
      return shape.variants.flatMap((variant) => halvesInShape(variant, of));
    // No text of the schema's own that this target writes: a number's bounds
    // are numbers, a date's are read as dates before anything is generated,
    // and the other messages a schema states are not the ones a Rust service
    // answers with.
    case "number":
    case "boolean":
    case "date":
    case "file":
    case "unsupported":
      return [];
  }
};

const halvesIn = (fields: readonly FieldNode[]): readonly string[] =>
  fields.flatMap((field) => {
    const of = shown(fieldName(field));

    return [
      ...(HALF.test(fieldName(field)) ? [`the name of the property ${of}`] : []),
      ...(holdsHalf(field.defaultValue) ? [`the default of ${of}`] : []),
      ...(holdsHalf(field.examples) ? [`an example of ${of}`] : []),
      ...halvesInShape(field.shape, of),
    ];
  });

/**
 * Everything in a resource's schema that is data and holds half of a
 * surrogate pair: a property's name at any depth, an option (a `const` is an
 * enum of one), a default, a pattern, the message an enum states, and an
 * example the schema gives, which is what the generated example is made
 * from. Each as words for a refusal, so that it says where to look.
 *
 * A description is not among them. It is said and never matched, in a
 * comment and in the document that describes the routes, and is written
 * there with the half replaced.
 */
export const halfPairs = (resource: Resource): readonly string[] => [
  ...halvesIn(resource.fields),
  ...(holdsHalf(resource.examples) ? ["an example of the schema"] : []),
];

/** What this target cannot generate for a resource yet, as errors: said, rather than emitted wrong. */
export const modelDiagnostics = (plan: ModelPlan): readonly Diagnostic[] =>
  plan.unsupported.map((what) => ({
    severity: "error",
    code: "emit/capability-unsupported",
    message: `The axum target cannot generate ${what} yet.`,
  }));
