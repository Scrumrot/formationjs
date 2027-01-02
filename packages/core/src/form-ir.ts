import type { Diagnostic } from "./diagnostics.js";

/**
 * FormIR is the semantic layer: what the form *means*, independent of any
 * framework, state library, or UI kit. Every ingest adapter produces one; every
 * emitter consumes one.
 *
 * It is deliberately NOT JSON Schema. JSON Schema is the ingest hub (see
 * docs/plan.md §4) but it drops exactly what a form needs — custom error
 * messages, refinement intent, field ordering, branded types. FormIR keeps
 * those, and records what it still couldn't keep.
 */

/** A validation message, carried alongside the constraint that produces it. */
export type Message = Readonly<{
  /** The schema author's own wording, when they supplied one. */
  text: string;
  /** False when we synthesized the wording because the source had none. */
  authored: boolean;
}>;

export type Constraint<T> = Readonly<{
  value: T;
  message?: Message;
}>;

/**
 * A numeric bound. `exclusive` is carried rather than folded into the value
 * (`> 0` is not `>= 1` for a non-integer), because the validator emitter has to
 * choose between `.gt()` and `.min()` and cannot recover the difference later.
 */
export type Bound = Constraint<number> & Readonly<{ exclusive?: boolean }>;

export type EnumOption = Readonly<{
  value: string | number;
  label: string;
}>;

/**
 * Refined string kinds. This is a semantic hint, not a widget name: the UI
 * adapter decides that `multiline` becomes a `<Textarea>` and `email` becomes
 * `<Input type="email">`. Keeping the two separate is what lets one UI adapter
 * serve every framework.
 */
export type StringFormat = "email" | "url" | "uuid" | "password" | "phone" | "multiline" | "color";

/**
 * How a date travels in the user's data. A JSON document carries ISO text; a
 * Zod `z.date()` carries a `Date`. The control is the same either way, but the
 * state adapter has to convert in opposite directions, so the IR cannot leave
 * it to be guessed.
 */
export type DateEncoding = "iso-string" | "date-object";

export type FieldShape =
  | Readonly<{
      kind: "string";
      format?: StringFormat;
      min?: Constraint<number>;
      max?: Constraint<number>;
      pattern?: Constraint<string>;
    }>
  | Readonly<{
      kind: "number";
      integer: boolean;
      min?: Bound;
      max?: Bound;
      step?: number;
    }>
  | Readonly<{ kind: "boolean" }>
  | Readonly<{ kind: "enum"; options: readonly EnumOption[]; message?: Message }>
  | Readonly<{
      kind: "date";
      time: boolean;
      encoding: DateEncoding;
      /**
       * The validator itself turns what it is given into the `Date` it holds
       * (`z.coerce.date()`), so it accepts the ISO text a JSON body carries. A
       * plain `z.date()` accepts a `Date` and nothing else. Only `true` is
       * carried, and only beside `encoding: "date-object"`.
       *
       * A form has no use for it: its control hands the validator a `Date`
       * either way. A server does, because this is the whole difference
       * between a field a request can send and one no request can.
       */
      coerce?: boolean;
      min?: Constraint<string>;
      max?: Constraint<string>;
    }>
  | Readonly<{ kind: "file"; multiple: boolean; accept?: readonly string[] }>
  | Readonly<{
      kind: "array";
      of: FieldShape;
      min?: Constraint<number>;
      max?: Constraint<number>;
      /**
       * The schema says an item may be null: `z.array(z.string().nullable())`,
       * `items: { type: ["string", "null"] }`. Only `true` is carried.
       *
       * Whether a field may be null is said of the field (`FieldNode.nullable`),
       * and an item is no field, so it is said here. Nothing drawn or
       * generated from a list changes for it: rows are non-null, and a
       * validator written from the IR refuses a null item. It is for what
       * reads records somebody else's validator let in. A project that keeps
       * its own Zod schema stores such an item, and a reader that promised
       * there was none (a GraphQL `[String!]`) would fail the whole answer
       * for one record that holds one.
       */
      nullableItems?: boolean;
    }>
  | Readonly<{ kind: "object"; fields: readonly FieldNode[] }>
  | Readonly<{
      kind: "union";
      /** Property name when the source was a discriminated union; absent otherwise. */
      discriminator?: string;
      variants: readonly FieldShape[];
      /**
       * What the source called each variant, in the variants' order, where it
       * called any of them anything (a JSON Schema `title`). A variant is a
       * bare shape with no label of its own, and one that is no object has
       * no property to be named by either: a list a value may be in place of
       * a word is "Named roles" only if this says so.
       */
      labels?: readonly (string | undefined)[];
    }>
  /**
   * Not an error and not a dropped field. A `z.custom()`, an unresolvable
   * `$ref`, a transform with no static shape — the field still exists in the
   * user's data, so it must still exist in the IR. Emitters turn this into a
   * commented stub.
   *
   * Silently omitting it would produce a form that compiles, passes its
   * generated tests, and quietly loses data. That is the worst outcome this
   * whole design is arranged to prevent.
   */
  | Readonly<{ kind: "unsupported"; reason: string }>;

/**
 * Stands in for "any row" in a path that runs through an array:
 * `["contacts", "*", "phone"]`. Ingest refuses a property literally named `*`
 * (see `isAddressable`), so the marker can never collide with real data.
 */
export const INDEX_SEGMENT = "*";

/**
 * A field whose value is the key of a record of another resource.
 *
 * `resource` is the name as the schema wrote it, unchecked: an ingest reads
 * one schema, and which resources there are is only known where several are
 * read together (`@formationjs/resource`, given a project's others).
 *
 * An object and not the name alone, because there is more a schema will come
 * to say here: what becomes of this record when that one is deleted, which
 * today is one thing only (the delete is refused).
 */
export type FieldReference = Readonly<{ resource: string }>;

/**
 * Which caller the server writes into a field: the one word a schema may say
 * under `x-formation-caller`. `creator` is whoever made the record, written
 * once and never changed.
 *
 * A closed word and not `true`, because there is more a schema will come to
 * say here (whoever changed it last), and a flag would have had to become a
 * word then, in every schema that already said it.
 */
export type FieldCaller = "creator";

/** Every word `x-formation-caller` may hold, as a message lists them. */
export const FIELD_CALLERS: readonly FieldCaller[] = ["creator"];

/**
 * One move a field's value may make: from one word of its closed set to
 * another (`x-formation-moves`).
 *
 * A schema writes the moves as an object, each word with the words that may
 * follow it. Here they are a list of pairs and never that object, because the
 * words are the schema author's and `__proto__`, `constructor` and
 * `toString` are legal words of an enum: an object keyed by them is one
 * whose lookups can meet `Object.prototype`, and nothing that reads a list
 * can.
 *
 * Carried as written, in the order written. Whether the words are words of
 * the field at all is asked where a resource is read.
 */
export type FieldMove = Readonly<{ from: string; to: string }>;

/**
 * What a field says of its value being no other record's
 * (`x-formation-unique`).
 *
 * A schema writes `true`, for a value no two records share, or a list of other
 * fields of the record, for a value no two records share that agree on all of
 * those. Here both are the list, empty for `true`: a rule read from it cannot
 * treat the two as different things. An empty list in the schema is not
 * `true` spelled another way, and is refused where the schema is read.
 *
 * Carried as written. Whether the names are fields of the record at all is
 * asked where a resource is read.
 */
export type FieldUnique = Readonly<{ within: readonly string[] }>;

export type FieldNode = Readonly<{
  /**
   * Path as segments, never a joined string. `address.street` vs
   * `address[street]` vs a tuple is a state-library concern, so the state
   * adapter serializes it and FormIR refuses to pick a side.
   */
  path: readonly string[];
  label: string;
  /** The key may be absent from the data. */
  optional: boolean;
  /**
   * The key is always present in what the validator *returns*, although
   * `optional` says it may be absent from what the validator is *given*. A
   * schema has two sides, and they differ where the validator fills a value
   * in: a Zod `.default()` or `.prefault()` is left out on the way in and is
   * there on the way out. `optional` is the side a form collects. This is the
   * other one, which is the side a stored record is typed by.
   *
   * It is not implied by `defaultValue`: `.default(0).optional()` states a
   * default and is still optional on both sides. So an ingest that sets this
   * has asked the validator, and has not inferred it.
   *
   * Only `true` is carried, and only beside `optional: true`; absent, the
   * output side is what `optional` says. It is recorded for a schema's own
   * (top-level) fields, which is where a record's shape is decided, and only
   * by an ingest whose schema has two sides (a JSON Schema document has one).
   */
  requiredInOutput?: boolean;
  /**
   * The value may be `null`. Separate from `optional` because the two blank a
   * control differently — one writes `undefined`, the other `null` — and an
   * API that distinguishes them will reject the wrong one.
   */
  nullable: boolean;
  description?: string;
  defaultValue?: unknown;
  /**
   * Values the schema itself gives as examples of this field (JSON Schema's
   * `examples`, an OpenAPI document's `example`, a Zod `.meta({ examples })`),
   * as the schema spells them and unchecked: an ingest carries what was
   * written, and whoever uses one decides whether the field's rules allow it.
   *
   * A form has no use for them. A resource does: a record that its own
   * validator accepts is what a test of the generated code writes with, and
   * where the rules alone do not say what such a value is (a pattern, a field
   * with no type, a refinement nothing here can see), the author's own
   * example is the one source there is.
   */
  examples?: readonly unknown[];
  /**
   * The server owns this value: it is part of the stored record and of every
   * response, but never of what a client sends (JSON Schema `readOnly`, which
   * is also what a Zod `.readonly()` exports as). A resource leaves such a
   * field out of its input (see `@formationjs/resource`). A form generated
   * straight from the schema still draws a control for it, because a form on
   * its own cannot know whether it is editing an input or showing a record.
   */
  readOnly?: boolean;
  /**
   * The value names a record of another resource (`x-formation-references`
   * in JSON Schema and OpenAPI, and the same key in a Zod `.meta()`). A form
   * generated straight from the schema draws the control its shape asks for:
   * what there is to pick from is a resource's to know.
   */
  references?: FieldReference;
  /**
   * The server fills this field with who is calling
   * (`x-formation-caller` in JSON Schema and OpenAPI, and the same key in a
   * Zod `.meta()`): the subject of the caller, as the project identifies
   * callers. Carried as written. What it takes to be true (a record's own
   * required, read-only, plain text, in a project that knows who is calling)
   * is decided where a resource is read, and a form generated straight from
   * the schema draws the control its shape asks for.
   */
  caller?: FieldCaller;
  /**
   * The field is a record's state, and these are the moves between its words
   * (`x-formation-moves` in JSON Schema and OpenAPI, and the same key in a
   * Zod `.meta()`). Present and empty where the schema says the keyword and
   * lists no move: a record then never leaves the word it starts as, which is
   * a rule too. Carried as written. What it takes of the field (a closed set
   * of text with a default, one of the record's own) is decided where a
   * resource is read, and a form generated straight from the schema draws the
   * control its shape asks for.
   */
  moves?: readonly FieldMove[];
  /**
   * The words the schema gives an empty list (`"approved": []`), in the order
   * written, where it gives any (from 0.8.1). A list of pairs has no place for
   * a word nothing follows, and whether each is a word of the field still has
   * to be asked where a resource is read: left behind where the schema was
   * read, a misspelt one was passed in silence. Only ever beside `moves`, and
   * read for that question alone. Nothing is generated from it, since a word
   * nothing follows is the same left out.
   */
  movesEmpty?: readonly string[];
  /**
   * No two records have the same value of this field, or none that agree on
   * the fields listed (`x-formation-unique` in JSON Schema and OpenAPI, and
   * the same key in a Zod `.meta()`). What it takes of the fields (each held in
   * one column, at the top of the record) is decided where a resource is read.
   * A form generated straight from the schema has nothing to ask: one record
   * does not know the others.
   */
  unique?: FieldUnique;
  shape: FieldShape;
}>;

export type FormIR = Readonly<{
  /** PascalCase base for generated identifiers, derived from the schema name. */
  name: string;
  /**
   * What the schema calls itself, PascalCase too, where a resource's name leaves
   * the end of that off: `OrderSchema`, for an `Order`. Another schema may point
   * at it by either. Absent where the two are one, and where somebody gave it a
   * name, which is then the only one it has.
   */
  titled?: string;
  description?: string;
  fields: readonly FieldNode[];
  /** Whole values the schema gives as examples of itself. See `FieldNode.examples`. */
  examples?: readonly unknown[];
  diagnostics: readonly Diagnostic[];
}>;

/** One thing a schema's own validator has against a value, at the path it is about. */
export type ValidatorIssue = Readonly<{ path: readonly string[]; message: string }>;

/**
 * Asks the validator a schema was read from about a value: the issues it
 * raises, none when it accepts the value, or `undefined` when it could not be
 * asked (a validator that only answers asynchronously, say).
 *
 * The IR is a reading of a schema, and a reading loses things: a refinement
 * is code, and code has no place in it. Where the schema is an authored
 * validator, the validator itself is still in hand while its file is being
 * read, and this is how something downstream puts a question to it without
 * knowing what library it is. A schema read from a document has no such
 * function: its validator is generated from the IR, and knows nothing the IR
 * does not.
 */
export type AskValidator = (value: unknown) => readonly ValidatorIssue[] | undefined;

/**
 * Depth-first walk yielding every field including nested ones, parents before
 * children. Used by both the UI mapper and the test-case deriver, which is the
 * reason it lives in core rather than in either of them.
 */
export const flattenFields = (fields: readonly FieldNode[]): readonly FieldNode[] =>
  fields.flatMap((field) => [field, ...descendants(field.shape)]);

// No `default` arm: adding a variant to FieldShape must fail to compile here
// rather than silently traverse nothing.
const descendants = (shape: FieldShape): readonly FieldNode[] => {
  switch (shape.kind) {
    case "object":
      return flattenFields(shape.fields);
    case "array":
      return descendants(shape.of);
    case "union":
      return shape.variants.flatMap(descendants);
    case "string":
    case "number":
    case "boolean":
    case "enum":
    case "date":
    case "file":
    case "unsupported":
      return [];
  }
};

/** True when any field in the tree could not be fully represented. */
export const hasUnsupportedFields = (form: FormIR): boolean =>
  flattenFields(form.fields).some((field) => field.shape.kind === "unsupported");

/**
 * Whether a property name can be one segment of a dotted path. Generated state
 * code addresses fields as `a.b.0.c`, so a name containing a dot would split in
 * two, an all-digit name would be mistaken for a row index, and `*` is the
 * row marker itself. Ingest degrades such a property to `unsupported` instead
 * of emitting a binding that silently reads the wrong field.
 */
export const isAddressable = (name: string): boolean =>
  name.length > 0 && !name.includes(".") && !/^\d+$/.test(name) && name !== INDEX_SEGMENT;

/**
 * The property names every JavaScript object has before anything is written
 * to it: `constructor`, `toString`, `valueOf`, `hasOwnProperty` and the rest
 * of what `Object.prototype` holds, `__proto__` among them.
 *
 * Asked of the runtime and not listed by hand. The list is whatever the
 * engine that will run the generated TypeScript says it is, and a name added
 * to it one day is a name treated as one that day.
 *
 * A field of such a name is read wrongly wherever it was left out, because
 * leaving it out does not make it absent: `record.constructor` is then the
 * function every object inherits. So the place that reads a schema refuses to
 * keep a rule for one, and the place that writes a validator keeps the
 * inherited value from being taken for a sent one. Both ask here, so that
 * neither has a name the other lacks.
 */
export const INHERITED_NAMES: readonly string[] = Object.getOwnPropertyNames(Object.prototype);
