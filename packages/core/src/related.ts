import type { UiAdapter } from "./adapters.js";
import { absent } from "./cell.js";
import type { ComponentIR, ElementNode, Expr, PropDecl } from "./component-ir.js";
import {
  call,
  element,
  exprNode,
  exprProp,
  isDefined,
  member,
  object,
  ref,
  when,
} from "./component-ir.js";
import { isIdentifier } from "./casing.js";
import type { FieldNode } from "./form-ir.js";

/**
 * A field whose value is the key of another resource's record, as a table and
 * a record read on its own show it: by what that record is called, and as a
 * link to its own page where there is one.
 *
 * Neither component knows where those come from. Each is handed one function
 * per such field, `related`, that answers for a key, and draws the key as it
 * always did where it was handed none or the field holds nothing. Whoever draws
 * them (a page, which asks the other resource) decides what is known.
 */

/** The prop each is handed, keyed by field name. */
export const RELATED = "related";

/** Name of the one prop of the component that draws one record pointed at. */
const SHOWN = "shown";

/**
 * What a function of `related` answers for a key: the record's label (the key
 * itself until it is known, and where it cannot be), and a link to its page.
 * The link is the shape an app's navigation hands out (`linkTo`), so that one
 * can be handed on as it is.
 */
export const RELATED_SHOWN_TYPE =
  "Readonly<{ label: string; link?: Readonly<{ href: string; onClick: (event: MouseEvent<HTMLElement>) => void }> | undefined }>";

/** A property's name as a type writes it: bare where it can be. */
const keyed = (name: string): string => (isIdentifier(name) ? name : JSON.stringify(name));

/**
 * The key a field holds, as TypeScript has it on the wire: a whole number, or
 * text (a UUID is text there). Only a key reaches here, and a key is one of
 * those two.
 */
const keyType = (field: FieldNode): string => (field.shape.kind === "number" ? "number" : "string");

const nameOf = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/** The fields among `fields` that `names` says are shown as a record, in the order of `fields`. */
export const relatedFields = (
  fields: readonly FieldNode[],
  names: readonly string[] | undefined,
): readonly FieldNode[] =>
  names === undefined
    ? []
    : fields.filter((field) => field.path.length === 1 && names.includes(nameOf(field)));

/**
 * The `related` prop. Optional and empty by default, so that a component
 * drawn by something that knows of no other resource is drawn as it was:
 * every key as itself.
 */
export const relatedProp = (fields: readonly FieldNode[], noun: string): PropDecl => ({
  name: RELATED,
  type: `Readonly<{ ${fields
    .map(
      (field) =>
        `${keyed(nameOf(field))}?: ((key: ${keyType(field)}) => ${RELATED_SHOWN_TYPE}) | undefined`,
    )
    .join("; ")} }>`,
  uses: ["MouseEvent"],
  optional: true,
  defaultValue: object({}),
  doc: `For each field of the ${noun} that points at another record: what that record is shown as, asked with its key. Its label in place of the key, and a link to its own page where the answer has one. Left out, or with no entry for a field, the key is shown as it is.`,
});

/** The component that draws one record pointed at, which the cells of `fields` are drawn with. */
export const pointedComponent = (name: string, ui: UiAdapter): ComponentIR => ({
  name,
  doc: "One record that another points at: what it is called, and a link to it where there is one.",
  props: [{ name: SHOWN, type: RELATED_SHOWN_TYPE, uses: ["MouseEvent"], optional: false }],
  setup: [],
  root: ui.pointed({ label: member(ref(SHOWN), "label"), link: member(ref(SHOWN), "link") }),
});

/**
 * What a cell of one such field holds: the record it points at, where there is
 * a function to ask and a key to ask it with, and otherwise `cell`, the line of
 * text the field has always had. The test that there is a function is the one
 * that lets it be called: `related.customerId` is narrowed by it.
 */
export const relatedContent = (
  field: FieldNode,
  access: Expr,
  cell: Expr,
  component: string,
): ElementNode => {
  const ask = member(ref(RELATED), nameOf(field));
  const shown = when(
    isDefined(ask),
    element(component, [exprProp(SHOWN, call(ask, [access]))]),
    exprNode(cell),
  );
  // A field that holds nothing points at nothing: what it always showed then
  // (a blank) is shown, and only a key is asked about.
  const missing = absent(field, access);

  return missing === undefined ? shown : when(missing, exprNode(cell), shown);
};
