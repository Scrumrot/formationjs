import type { FieldNode, FieldShape } from "@formationjs/core";
import { singularize } from "@formationjs/core";
import {
  fieldName,
  inputFields,
  holdsNull,
  isInstant,
  requiredInRecord,
  statedDefault,
} from "@formationjs/resource";
import type { Resource } from "@formationjs/resource";
import {
  DATE_MESSAGE,
  DATE_TIME_MESSAGE,
  FORMAT_MESSAGES,
  NUMBER_MESSAGE,
  WHOLE_NUMBER_MESSAGE,
  lowerBoundMessage,
  maxItemsMessage,
  maxLengthMessage,
  minItemsMessage,
  minLengthMessage,
  optionsMessage,
  patternMessage,
  stepMessage,
  upperBoundMessage,
} from "@formationjs/schema-zod";

import type { Expression } from "./java.js";
import {
  call,
  chain,
  componentName,
  constantName,
  javaDouble,
  javaString,
  typeName,
  uniquely,
} from "./java.js";
import { KIT_CLASSES } from "./kit/index.js";
import { translatePattern } from "./pattern.js";

/**
 * How a resource is held in Java, and the rules a body is read by: decided
 * once here, and written by the emitters.
 *
 * A record's own dates are held as what they are (`Instant`, `LocalDate`),
 * since storage orders and stamps them. A date inside a document stays the
 * text it was sent as, because the document is kept as it is.
 */

export type Component = Readonly<{
  /** The property's name in JSON. */
  name: string;
  /** The record component's name. */
  ident: string;
  type: string;
  description?: string;
  /** Null is a value here, and is written as one. Anywhere else a blank is left out. */
  writesNull: boolean;
}>;

export type Declaration =
  | Readonly<{ kind: "record"; name: string; components: readonly Component[] }>
  | Readonly<{
      kind: "enum";
      name: string;
      options: readonly Readonly<{ constant: string; value: string }>[];
    }>;

type Reading = Readonly<{
  /** The type a value is held as where it is always there. */
  type: string;
  /** The same where it may be missing, or is an item of a list: never a primitive. */
  boxed: string;
  rule: Expression;
  /** The schema's default as the tree holds it. */
  literal: (value: string | number | boolean) => string;
  declarations: readonly Declaration[];
  unsupported: readonly string[];
}>;

type Place = Readonly<{
  /** The path in words, for a message: `lines.sku`. */
  path: string;
  /** What a type declared here is called, before it is told from the others. */
  type: string;
  /** Whether this is one of the record's own fields. */
  top: boolean;
}>;

/** What each type a resource declares is called, by the name asked for at its place. */
type TypeNames = ReadonlyMap<string, string>;

/**
 * Types that a resource's files name and do not declare, which a record of the
 * same name would hide: `java.lang`'s, what is imported, and the kit's.
 */
const TAKEN_TYPES: readonly string[] = [
  "Boolean",
  "Clock",
  "Double",
  "Instant",
  "JdbcClient",
  "JsonInclude",
  "JsonProperty",
  "List",
  "LocalDate",
  "Long",
  "Object",
  "Override",
  "Record",
  "RequestMapping",
  "RestController",
  "Set",
  "String",
  "TransactionOperations",
  "UUID",
  ...KIT_CLASSES,
];

export const isTakenTypeName = (name: string): boolean =>
  TAKEN_TYPES.some((taken) => taken.toLowerCase() === name.toLowerCase());

const literalOf = (value: string | number | boolean): string =>
  typeof value === "string" ? javaString(value) : String(value);

const FORMATS = {
  email: "EMAIL",
  url: "URL",
  uuid: "UUID",
  password: undefined,
  phone: undefined,
  multiline: undefined,
  color: undefined,
} as const satisfies Readonly<
  Record<NonNullable<Extract<FieldShape, { kind: "string" }>["format"]>, string | undefined>
>;

/** A rule with a bound and what is said of a value past it. */
const bound = (rule: string, value: string, message: string): Expression =>
  call(rule, [value, javaString(message)]);

const textReading = (shape: Extract<FieldShape, { kind: "string" }>, place: Place): Reading => {
  const format = shape.format === undefined ? undefined : FORMATS[shape.format];
  const message = shape.format === undefined ? undefined : FORMAT_MESSAGES[shape.format];
  const pattern =
    shape.pattern === undefined
      ? undefined
      : { said: shape.pattern, translated: translatePattern(shape.pattern.value) };

  return {
    type: "String",
    boxed: "String",
    rule: chain("text()", [
      ...(format === undefined || message === undefined
        ? []
        : [bound("format", `Format.${format}`, message)]),
      // A minimum of nothing is no rule, which is how the validator is emitted too.
      ...(shape.min === undefined || shape.min.value <= 0
        ? []
        : [bound("min", String(shape.min.value), minLengthMessage(shape.min))]),
      ...(shape.max === undefined
        ? []
        : [bound("max", String(shape.max.value), maxLengthMessage(shape.max))]),
      ...(pattern === undefined || pattern.translated.kind === "refused"
        ? []
        : [
            call("pattern", [
              call(`TextPattern.${pattern.translated.byUnit ? "byUnit" : "byCharacter"}`, [
                javaString(pattern.translated.expression),
              ]),
              javaString(patternMessage(pattern.said)),
            ]),
          ]),
    ]),
    literal: literalOf,
    declarations: [],
    unsupported:
      pattern?.translated.kind === "refused"
        ? [
            `the pattern of "${place.path}" (${pattern.said.value}), which has no writing that means the same to Java: ${pattern.translated.because}`,
          ]
        : [],
  };
};

const numberReading = (shape: Extract<FieldShape, { kind: "number" }>): Reading => ({
  type: shape.integer ? "long" : "double",
  boxed: shape.integer ? "Long" : "Double",
  rule: chain(`number(${javaString(NUMBER_MESSAGE)})`, [
    ...(shape.integer ? [`whole(${javaString(WHOLE_NUMBER_MESSAGE)})`] : []),
    ...(shape.min === undefined
      ? []
      : [
          bound(
            shape.min.exclusive === true ? "above" : "min",
            javaDouble(shape.min.value),
            lowerBoundMessage(shape.min),
          ),
        ]),
    ...(shape.max === undefined
      ? []
      : [
          bound(
            shape.max.exclusive === true ? "below" : "max",
            javaDouble(shape.max.value),
            upperBoundMessage(shape.max),
          ),
        ]),
    ...(shape.step === undefined
      ? []
      : [bound("step", javaDouble(shape.step), stepMessage(shape.step))]),
  ]),
  literal: (value) =>
    typeof value !== "number" ? literalOf(value) : shape.integer ? `${value}L` : javaDouble(value),
  declarations: [],
  unsupported: [],
});

const enumReading = (
  shape: Extract<FieldShape, { kind: "enum" }>,
  place: Place,
  names: TypeNames,
): Reading => {
  const values = shape.options.map((option) => option.value);
  const texts = values.filter((value) => typeof value === "string");
  const numbers = values.filter((value) => typeof value === "number");
  const whole = numbers.every((value) => Number.isSafeInteger(value));
  const literal = (value: string | number | boolean): string =>
    typeof value !== "number" ? literalOf(value) : whole ? `${value}L` : javaDouble(value);
  const rule = call("oneOf", [
    javaString(shape.message?.text ?? optionsMessage(values)),
    ...values.map(literal),
  ]);
  const name = names.get(place.type) ?? place.type;
  const constants = uniquely(texts.map(constantName));

  // No `Choice` for options that are not all text: a number is what it is,
  // and a mix of the two is held as whichever it was.
  return texts.length === values.length
    ? {
        type: name,
        boxed: name,
        rule,
        literal,
        declarations: [
          {
            kind: "enum",
            name,
            options: texts.map((value, at) => ({ constant: constants[at] ?? value, value })),
          },
        ],
        unsupported: [],
      }
    : {
        type: numbers.length < values.length ? "Object" : whole ? "long" : "double",
        boxed: numbers.length < values.length ? "Object" : whole ? "Long" : "Double",
        rule,
        literal,
        declarations: [],
        unsupported: [],
      };
};

const dateReading = (shape: Extract<FieldShape, { kind: "date" }>, place: Place): Reading => {
  const type = !place.top ? "String" : isInstant(shape) ? "Instant" : "LocalDate";

  return {
    type,
    boxed: type,
    rule: shape.time
      ? `dated(Format.INSTANT, ${javaString(DATE_TIME_MESSAGE)})`
      : `dated(Format.DAY, ${javaString(DATE_MESSAGE)})`,
    literal: literalOf,
    declarations: [],
    unsupported:
      shape.encoding === "date-object" ? [`"${place.path}", a date held as a Date object`] : [],
  };
};

/** Whether a shape is validated as "anything": it has no type for a rule to be about. */
const untyped = (shape: FieldShape): boolean =>
  shape.kind === "unsupported" || shape.kind === "file";

// No `default` arm: a new shape has to say here how Java holds and reads it.
const shapeReading = (shape: FieldShape, place: Place, names: TypeNames): Reading => {
  switch (shape.kind) {
    case "string":
      return textReading(shape, place);
    case "number":
      return numberReading(shape);
    case "boolean":
      return {
        type: "boolean",
        boxed: "Boolean",
        rule: "bool()",
        literal: literalOf,
        declarations: [],
        unsupported: [],
      };
    case "enum":
      return enumReading(shape, place, names);
    case "date":
      return dateReading(shape, place);
    case "array": {
      const of = shapeReading(shape.of, itemPlace(place), names);

      return {
        type: `List<${of.boxed}>`,
        boxed: `List<${of.boxed}>`,
        rule: chain(call("list", [of.rule]), [
          ...(shape.min === undefined || shape.min.value <= 0
            ? []
            : [bound("min", String(shape.min.value), minItemsMessage(shape.min))]),
          ...(shape.max === undefined
            ? []
            : [bound("max", String(shape.max.value), maxItemsMessage(shape.max))]),
        ]),
        literal: literalOf,
        declarations: of.declarations,
        unsupported: [
          ...of.unsupported,
          ...(shape.nullableItems === true
            ? [`"${place.path}", a list whose items may be null`]
            : []),
        ],
      };
    }
    case "object": {
      const name = names.get(place.type) ?? place.type;
      const fields = fieldPlans(shape.fields, place, names);

      return {
        type: name,
        boxed: name,
        rule: call(
          "object",
          fields.map((field) => field.rule),
        ),
        literal: literalOf,
        declarations: [
          { kind: "record", name, components: fields.map((field) => field.component) },
          ...fields.flatMap((field) => field.declarations),
        ],
        unsupported: fields.flatMap((field) => field.unsupported),
      };
    }
    case "union":
      return {
        type: "Object",
        boxed: "Object",
        rule: "anything()",
        literal: literalOf,
        declarations: [],
        unsupported: [`"${place.path}", a value that may be one of several shapes (a union)`],
      };
    case "file":
    case "unsupported":
      return {
        type: "Object",
        boxed: "Object",
        rule: "anything()",
        literal: literalOf,
        declarations: [],
        unsupported: [],
      };
  }
};

export type FieldPlan = Readonly<{
  component: Component;
  /** The property and its rule: `required("sku", text())`. */
  rule: Expression;
  declarations: readonly Declaration[];
  unsupported: readonly string[];
}>;

const itemPlace = (place: Place): Place => ({
  ...place,
  // An item of a list called `lines` is a `Line`, and one of `news` is a `NewsItem`.
  type: itemType(place.type),
  top: false,
});

const itemType = (type: string): string => {
  const single = singularize(type);

  return single === type ? `${type}Item` : single;
};

const placeOf = (field: FieldNode, parent: Place): Place => ({
  path: parent.path === "" ? fieldName(field) : `${parent.path}.${fieldName(field)}`,
  type: `${parent.type}${typeName(fieldName(field))}`,
  top: parent.path === "",
});

const fieldPlans = (
  fields: readonly FieldNode[],
  parent: Place,
  names: TypeNames,
  /** Component names that are spoken for: a key the schema does not have. */
  taken: readonly string[] = [],
): readonly FieldPlan[] => {
  const idents = uniquely(
    fields.map((field) => componentName(fieldName(field))),
    taken,
  );

  return fields.map((field, at): FieldPlan => {
    const name = fieldName(field);
    const place = placeOf(field, parent);
    const reading = shapeReading(field.shape, place, names);
    const open = untyped(field.shape);
    const stated = place.top && field.optional ? statedDefault(field) : undefined;
    const property = (kind: string, ...rest: readonly string[]): Expression =>
      call(kind, [javaString(name), reading.rule, ...rest]);
    const here = !field.optional;

    return {
      component: {
        name,
        ident: idents[at] ?? name,
        type: here && !field.nullable ? reading.type : reading.boxed,
        ...(field.description === undefined ? {} : { description: field.description }),
        writesNull: here && (field.nullable || open),
      },
      rule:
        stated !== undefined
          ? property(field.nullable ? "blankOrDefaulted" : "defaulted", reading.literal(stated))
          : here
            ? property(field.nullable && !open ? "nullable" : "required")
            : // Null in an open value of a record's own is that value left blank,
              // as storage has one blank and not two.
              property(field.nullable || open ? "blank" : "optional"),
      declarations: reading.declarations,
      unsupported: [
        ...reading.unsupported,
        // A Java record holds null for both, and would send back the one for the other.
        ...(!place.top && field.optional && (field.nullable || open)
          ? [
              `"${place.path}", which inside a document may be left out and may be null, and the two are told apart`,
            ]
          : []),
      ],
    };
  });
};

/** Every type a set of fields asks to declare, by the name its place gives it. */
const typesAsked = (shape: FieldShape, place: Place): readonly string[] => {
  switch (shape.kind) {
    case "enum":
      return shape.options.every((option) => typeof option.value === "string") ? [place.type] : [];
    case "array":
      return typesAsked(shape.of, itemPlace(place));
    case "object":
      return [
        place.type,
        ...shape.fields.flatMap((field) => typesAsked(field.shape, placeOf(field, place))),
      ];
    // Only the kinds that declare a type, or hold one that does.
    default:
      return [];
  }
};

export type Names = Readonly<{
  /** The last part of the resource's package: `orders`. */
  folder: string;
  record: string;
  input: string;
  resource: string;
  repository: string;
  memoryRepository: string;
  postgresRepository: string;
  routes: string;
  test: string;
  postgresTest: string;
}>;

export const namesFor = (resource: Resource): Names => {
  const folder = resource.plural.toLowerCase();

  return {
    // Beside the kit, and never in its place.
    folder: folder === "kit" ? "kits" : folder,
    record: resource.name,
    input: `${resource.name}Input`,
    resource: `${resource.name}Resource`,
    repository: `${resource.name}Repository`,
    memoryRepository: `${resource.name}MemoryRepository`,
    postgresRepository: `${resource.name}PostgresRepository`,
    routes: `${resource.name}Routes`,
    test: `${resource.name}RoutesTest`,
    postgresTest: `${resource.name}PostgresTest`,
  };
};

const KEY_TYPES = {
  uuid: { type: "UUID", reads: "KeyType.ID" },
  integer: { type: "long", reads: "KeyType.WHOLE" },
  string: { type: "String", reads: "KeyType.TEXT" },
} as const;

export type ModelPlan = Readonly<{
  /** A stored record's components, the key among them. */
  record: readonly Component[];
  /** What a client sends of them. */
  input: readonly Component[];
  /** The rules of what a client sends, in the same order. */
  rules: readonly Expression[];
  key: Component;
  /** The key as a type argument: `Long` for a `long`. */
  keyType: string;
  /** Which of the kit's key types reads it. */
  keyReads: string;
  declarations: readonly Declaration[];
  unsupported: readonly string[];
}>;

export const planModel = (resource: Resource, names: Names): ModelPlan => {
  const root: Place = { path: "", type: resource.name, top: false };
  const asked = resource.fields.flatMap((field) => typesAsked(field.shape, placeOf(field, root)));
  const told = uniquely(asked, [...Object.values(names), ...TAKEN_TYPES], true);
  const types: TypeNames = new Map(asked.map((name, at) => [name, told[at] ?? name]));
  const key = KEY_TYPES[resource.key.type];
  const added: Component = {
    name: resource.key.name,
    ident: componentName(resource.key.name),
    type: key.type,
    writesNull: false,
  };
  const planned = fieldPlans(
    resource.fields,
    root,
    types,
    resource.key.origin === "added" ? [added.ident] : [],
  ).map((plan, at) => {
    const field = resource.fields[at];

    // A record always has its key, whatever the schema says of the field.
    return plan.component.name === resource.key.name
      ? { ...plan, component: { ...plan.component, type: key.type, writesNull: false } }
      : {
          ...plan,
          component: {
            ...plan.component,
            writesNull: field !== undefined && plan.component.writesNull && requiredInRecord(field),
          },
        };
  });
  const sent = new Set(inputFields(resource).map(fieldName));
  const input = planned.filter((plan) => sent.has(plan.component.name));
  const record = [
    ...(resource.key.origin === "added" ? [added] : []),
    ...planned.map((plan) => plan.component),
  ];

  return {
    record,
    input: input.map((plan) => plan.component),
    rules: input.map((plan) => plan.rule),
    key: record.find((component) => component.name === resource.key.name) ?? added,
    keyType: key.type === "long" ? "Long" : key.type,
    keyReads: key.reads,
    declarations: planned.flatMap((plan) => plan.declarations),
    unsupported: planned.flatMap((plan) => plan.unsupported),
  };
};

/** The fields of a body where null is a value, and not the way to blank one. */
export const nullableFields = (resource: Resource): readonly string[] =>
  inputFields(resource)
    .filter((field) => holdsNull(field) && requiredInRecord(field))
    .map(fieldName);
