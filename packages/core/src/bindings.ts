import { singularize } from "./casing.js";
import type { EnumOption, FieldNode, FieldShape } from "./form-ir.js";
import { INDEX_SEGMENT } from "./form-ir.js";
import { tsString } from "./characters.js";

/**
 * The handful of ways a scalar field meets a control. Narrower than FieldShape
 * on purpose: a state adapter exposes one hook per kind and a UI adapter one
 * control per kind, and this union is the vocabulary the two agree on without
 * knowing about each other.
 */
export type ControlKind = "text" | "number" | "boolean" | "choice" | "date";

export const controlKinds: readonly ControlKind[] = ["text", "number", "boolean", "choice", "date"];

// No `default` arm: a new FieldShape must decide here whether it binds a
// control, rather than silently falling into "not bindable".
export const controlKindOf = (shape: FieldShape): ControlKind | undefined => {
  switch (shape.kind) {
    case "string":
      return "text";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "enum":
      return "choice";
    case "date":
      return "date";
    case "file":
    case "array":
    case "object":
    case "union":
    case "unsupported":
      return undefined;
  }
};

export type ListField = FieldNode & Readonly<{ shape: Extract<FieldShape, { kind: "array" }> }>;

export const isListField = (field: FieldNode): field is ListField => field.shape.kind === "array";

/**
 * The node standing for one row of a list. An array's `of` is a bare shape with
 * no label or path of its own, but a list of strings still needs a control per
 * row — so the row gets a synthetic node addressed at `list.*`.
 */
export const rowField = (list: ListField): FieldNode => ({
  path: [...list.path, INDEX_SEGMENT],
  label: singularize(list.label),
  optional: false,
  nullable: false,
  shape: list.shape.of,
});

export type ControlBinding = Readonly<{ kind: ControlKind; field: FieldNode }>;

/** One branch of a discriminated union, with the discriminator itself taken out. */
export type Variant = Readonly<{
  /** The value the discriminator holds for this branch. */
  tag: string | number;
  label: string;
  /**
   * What the discriminator itself is called in this branch. A form has no use
   * for it, since the picker goes by the union's own name; a record read on
   * its own says it beside `label`.
   */
  discriminatorLabel: string;
  /** The branch's other fields. The discriminator is bound by the union, not as a field. */
  fields: readonly FieldNode[];
}>;

export type VariantField = Readonly<{
  field: FieldNode;
  /** Name of the property that tells the branches apart. */
  discriminator: string;
  variants: readonly Variant[];
}>;

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/**
 * Reads a union as "a choice of branches", or `undefined` when it cannot be
 * one. A choice needs a discriminator, and every branch has to be an object
 * that pins that property to a single value distinct from the others — without
 * that there is nothing to put in the select, or two options that mean the
 * same thing.
 */
export const variantFieldOf = (field: FieldNode): VariantField | undefined => {
  const shape = field.shape;

  if (shape.kind !== "union" || shape.discriminator === undefined) return undefined;

  const discriminator = shape.discriminator;
  const variants = shape.variants.flatMap((variant): readonly Variant[] => {
    const fields = variant.kind === "object" ? variant.fields : [];
    const pin = fields.find((child) => lastSegment(child) === discriminator);
    const option =
      pin?.shape.kind === "enum" && pin.shape.options.length === 1
        ? pin.shape.options[0]
        : undefined;

    return pin === undefined || option === undefined
      ? []
      : [
          {
            tag: option.value,
            label: option.label,
            discriminatorLabel: pin.label,
            fields: fields.filter((child) => child !== pin),
          },
        ];
  });
  // Tags are compared as text because that is how the select will carry them.
  const distinct = new Set(variants.map((variant) => String(variant.tag))).size;

  // And "" is what the select holds while nothing is chosen.
  return variants.length === shape.variants.length &&
    distinct === variants.length &&
    variants.every((variant) => variant.tag !== "")
    ? { field, discriminator, variants }
    : undefined;
};

/**
 * A union whose branches no property tells apart and the value itself does:
 * one of some words, or a list. `"read": "anyone"` or
 * `"read": ["editor", "admin"]`.
 *
 * It is drawn as a discriminated union is, with one picker: an option for
 * each word, which is the whole of that branch, and one more for the list,
 * whose rows then stand under it. What it holds is what it sends. The word or
 * the list sits at the union's own path, with no wrapper to say which, since
 * `Array.isArray` says.
 */
export type AlternativeField = Readonly<{
  field: FieldNode;
  /** The values it may hold as they are, each a branch of the picker. */
  words: readonly EnumOption[];
  /** The list it may hold in their place, as a field at the union's own path. */
  list: ListField;
  /** What the picker calls the list's branch. Never the text of a word. */
  listTag: string;
  listLabel: string;
}>;

/** What the list's branch is called where the schema gave it no title. */
const LIST_LABEL = "A list";

/** The tags tried for the list's branch, in order: the first no word is spelled as. */
const LIST_TAGS: readonly string[] = ["list", "a list", "the list", "list of values"];

type UnionShape = Extract<FieldShape, { kind: "union" }>;
type ArrayShape = Extract<FieldShape, { kind: "array" }>;

/** A union's shape read as some words or a list: the words, the list, and what the source called the list. */
export type WordsOrList = Readonly<{
  words: readonly EnumOption[];
  list: ArrayShape;
  listLabel: string | undefined;
}>;

/**
 * Reads a union's shape as "one of these words, or a list", or `undefined`
 * when it is not one: every branch a set of options but one, and that one an
 * array.
 *
 * Narrow on purpose. Two branches a form could not tell apart by looking at
 * the value (two lists, text beside options, an object beside an object)
 * would need a picker that remembers what was chosen, which is a value the
 * form holds and the schema has no place for.
 *
 * Asked of the shape, and not only of a field, because the validator is
 * written from shapes and has to agree on which unions these are: it is what
 * gives one the message an unpicked select has.
 */
export const wordsOrListOf = (shape: FieldShape): WordsOrList | undefined => {
  if (shape.kind !== "union" || shape.discriminator !== undefined) return undefined;

  const union: UnionShape = shape;
  const lists = union.variants.flatMap((variant, index) =>
    variant.kind === "array" ? [{ variant, label: union.labels?.[index] }] : [],
  );
  const words = union.variants.flatMap((variant) =>
    variant.kind === "enum" ? variant.options : [],
  );
  const [list] = lists;

  return list === undefined ||
    lists.length !== 1 ||
    words.length === 0 ||
    union.variants.some((variant) => variant.kind !== "array" && variant.kind !== "enum") ||
    // Compared as text because that is how the picker carries them, and how
    // the generated code looks a word up again.
    new Set(words.map((word) => String(word.value))).size !== words.length ||
    // And "" is what the picker holds while nothing is chosen, as it is for a
    // union a property tells apart (`variantFieldOf`). A word that is "" was
    // a menu item with no value, which one kit throws at as it is drawn.
    words.some((word) => word.value === "")
    ? undefined
    : { words, list: list.variant, listLabel: list.label };
};

/** A field read as some words or a list, or `undefined` when it is not one (see `wordsOrListOf`). */
export const alternativeFieldOf = (field: FieldNode): AlternativeField | undefined => {
  const read = wordsOrListOf(field.shape);
  const spelled = new Set((read?.words ?? []).map((word) => String(word.value)));
  const listTag = LIST_TAGS.find((tag) => !spelled.has(tag));

  return read === undefined || listTag === undefined
    ? undefined
    : {
        field,
        words: read.words,
        list: {
          path: field.path,
          // The list's own name where it has one: it heads the rows and names
          // what "Add" adds. Without one the field's name is the only one there is.
          label: read.listLabel ?? field.label,
          // Never blank by its own leave. Whether the field may be left out is
          // the union's to say, and it says so by holding no branch at all.
          optional: false,
          nullable: false,
          shape: read.list,
        },
        listTag,
        listLabel: read.listLabel ?? LIST_LABEL,
      };
};

/** Everything in a form that generated code addresses by path, sorted by how it binds. */
export type FormBindings = Readonly<{
  controls: readonly ControlBinding[];
  lists: readonly ListField[];
  /** Discriminated unions: a choice of branch, then that branch's fields. */
  variants: readonly VariantField[];
  /** Unions told apart by the value: a word, or a list at the union's own path. */
  alternatives: readonly AlternativeField[];
  /** Fields with no control: files, unions nothing tells apart, and whatever ingest could not represent. */
  unbound: readonly FieldNode[];
}>;

const none: FormBindings = { controls: [], lists: [], variants: [], alternatives: [], unbound: [] };

const merge = (parts: readonly FormBindings[]): FormBindings => ({
  controls: parts.flatMap((part) => part.controls),
  lists: parts.flatMap((part) => part.lists),
  variants: parts.flatMap((part) => part.variants),
  alternatives: parts.flatMap((part) => part.alternatives),
  unbound: parts.flatMap((part) => part.unbound),
});

const bindingsOf = (field: FieldNode): FormBindings => {
  const kind = controlKindOf(field.shape);
  const variantField = variantFieldOf(field);
  const alternative = alternativeFieldOf(field);

  return kind !== undefined
    ? { ...none, controls: [{ kind, field }] }
    : field.shape.kind === "object"
      ? merge(field.shape.fields.map(bindingsOf))
      : isListField(field)
        ? merge([{ ...none, lists: [field] }, bindingsOf(rowField(field))])
        : variantField !== undefined
          ? merge([
              { ...none, variants: [variantField] },
              // Branch fields live at ordinary paths under the union, so they
              // bind exactly like any other field once their branch is active.
              ...variantField.variants.flatMap((variant) => variant.fields.map(bindingsOf)),
            ])
          : alternative !== undefined
            ? merge([
                { ...none, alternatives: [alternative] },
                // The list binds as any list does, rows and all. It shares the
                // union's path, which is what makes the picker and the rows
                // two views of one value.
                bindingsOf(alternative.list),
              ])
            : { ...none, unbound: [field] };
};

/**
 * One walk that both the state adapter and the component assembler read. They
 * must agree exactly on which paths exist and how each binds — the state
 * adapter types a hook's `path` parameter from this, and the assembler passes
 * paths to that hook — so neither gets its own traversal to drift.
 */
export const collectBindings = (fields: readonly FieldNode[]): FormBindings =>
  merge(fields.map(bindingsOf));

/** The row-agnostic spelling of a path, used as a lookup key: `contacts.*.phone`. */
export const pathPattern = (path: readonly string[]): string => path.join(".");

/**
 * A path as a TypeScript type: `"address.street"`, or a template literal type
 * (`` `contacts.${number}.phone` ``) when it runs through a list. Typing rows
 * as `${number}` is what lets generated code pass `` `${path}.${index}.phone` ``
 * to a hook and still have a typo'd field name fail to compile.
 */
export const pathTypeText = (path: readonly string[]): string =>
  path.includes(INDEX_SEGMENT)
    ? `\`${path.map((segment) => (segment === INDEX_SEGMENT ? "${number}" : escapeTemplate(segment))).join(".")}\``
    : tsString(path.join("."));

const escapeTemplate = (segment: string): string =>
  segment.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

/**
 * Whether a blank control would fail validation, i.e. whether the UI should
 * mark the field required. A required *string* with no minimum length accepts
 * `""`, so marking it with an asterisk would promise an error that never comes.
 */
/** A string the schema lets run to this length is prose, not a value. */
const PROSE_FROM = 256;

/**
 * Whether a text field holds prose: several lines, or room for a paragraph.
 * A form gives one a multi-line input, and a list has no control to narrow
 * itself by one, since nobody types a paragraph and expects it to be a stored
 * value to the letter. Asked by both, here, so that a field one of them treats
 * as prose is prose to the other.
 */
export const isProse = (shape: Extract<FieldShape, { kind: "string" }>): boolean =>
  shape.format === "multiline" || (shape.max?.value ?? 0) >= PROSE_FROM;

export const mustBeFilled = (field: FieldNode): boolean => {
  if (field.optional || field.nullable) return false;

  switch (field.shape.kind) {
    case "string":
      // "" is not an email, a URL or a UUID, so those formats are as good as a
      // minimum length even when the schema states none.
      return (
        (field.shape.min?.value ?? 0) > 0 ||
        field.shape.format === "email" ||
        field.shape.format === "url" ||
        field.shape.format === "uuid"
      );
    case "number":
    case "enum":
    case "date":
    // A union with no branch chosen is as blank as an unpicked select.
    case "union":
      return true;
    case "array":
      return (field.shape.min?.value ?? 0) > 0;
    // A switch is never "blank" (off is a value), and the rest bind no control.
    case "boolean":
    case "file":
    case "object":
    case "unsupported":
      return false;
  }
};
