import type { RelatedKey, RelatedTarget } from "./list-page.js";
import { quoted } from "./sayings.js";

/**
 * What a page's hook writes to ask another resource about the records a field
 * of its own points at: the types it is handed that resource by, and how it
 * reads one of that resource's records. Shared by the list's page and the page
 * for one record, which are handed the same thing by the same app.
 *
 * The other resource is typed by what it answers and not by its name. A page
 * imports nothing of another resource's folder: the client generated for it
 * answers as these say, and so does anything else that does, which is what
 * keeps a page the file it is wherever the other resource is written.
 */

/** One field that points at another resource's records, as both hooks are told of it. */
export type RelatedField = Readonly<{ field: string; key: RelatedKey; to: RelatedTarget }>;

/** `record.id`, or `record["order-id"]` where the key is not a name. */
export const at = (object: string, key: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${quoted(key)}]`;

/** A property's name as an object literal or a type writes it: bare where it can be. */
export const keyed = (name: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(name) ? name : quoted(name);

/**
 * The types a hook that asks other resources declares: a link, what a record
 * pointed at is shown as, and another resource as the page is handed it.
 */
export const RELATED_TYPES = `
/**
 * Where a link to a record of another resource leads, and what a click on it
 * does: what an app's navigation hands out (\`linkTo\`), so that one can be
 * handed on as it is.
 */
export type RelatedLink = Readonly<{
  href: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
}>;

/**
 * A record another one points at, as the page shows it: what it is called
 * (its key until that is known, and where it cannot be), and a link to it
 * where the page was given one.
 */
export type RelatedShown = Readonly<{ label: string; link: RelatedLink | undefined }>;

/**
 * Another resource, as a page asks it about the records a field points at.
 *
 * \`client\` is what asks: nothing of it is called but \`list\`, for the first
 * page of its records, and \`read\`, for one by its key. Typed by what they
 * answer and not by the client's name, so that the client generated for that
 * resource is one as it is, and so is anything else that answers the same: a
 * reply that holds a \`page\` is the records, one that holds a \`record\` is the
 * record, and any other is something that is not.
 *
 * \`Filter\` is what the list is narrowed by where a form's pick asks it for
 * the records whose label holds what was typed: \`never\`, and so never
 * given, where the label cannot be asked about. \`By\` is the field the list
 * is put in order by for the order of what its records are called, and
 * \`never\` where it has no such order.
 *
 * \`linkTo\`, given, makes a record's label a link to its own page.
 */
export type Related<Key, Item, Filter = never, By extends string = never> = Readonly<{
  client: Readonly<{
    list: (
      query: Readonly<{
        limit: number;
        offset: number;
        filter?: Filter;
        sort?: Readonly<{ by: By }>;
      }>,
    ) => Promise<
      Readonly<{ kind: string; page?: Readonly<{ items: readonly Item[]; total: number }> }>
    >;
    read?: (key: Key) => Promise<Readonly<{ kind: string; record?: Item }>>;
  }>;
  linkTo?: ((key: Key) => RelatedLink) | undefined;
}>;
`;

/** One of the other resource's records, as a type: its key, and what it is known by. */
const itemType = (related: RelatedField): string => {
  const { key, label } = related.to;

  return `Readonly<{ ${keyed(key)}: ${related.key}${
    label === undefined || label === key ? "" : `; ${keyed(label)}?: string | number | null`
  } }>`;
};

/**
 * What the other resource's list is asked, as the third and fourth arguments
 * of \`Related\`: the member of its filter that holds the text its label is to
 * contain, where a pick asks it as somebody types, and the field it is put in
 * order by. Each is left to its default where the list cannot be asked that,
 * and the third is said (\`never\`) only where the fourth has to come after it.
 */
const askedTypes = (related: RelatedField): string => {
  const { contains, sort } = related.to;
  const filter = contains === undefined ? "never" : `Readonly<{ ${keyed(contains)}?: string }>`;

  return sort !== undefined
    ? `, ${filter}, ${JSON.stringify(sort)}`
    : contains !== undefined
      ? `, ${filter}`
      : "";
};

/**
 * The type of what a page is handed for the fields that point at other
 * resources: one entry for each, each optional, so that an app hands only the
 * resources it has.
 */
export const relatedOptionsType = (
  name: string,
  noun: string,
  fields: readonly RelatedField[],
): string => `/**
 * What the page is handed for each field of a ${noun} that points at another
 * resource's record. Each is optional: a field with none is shown and typed
 * as the key it holds.
 */
export type ${name} = Readonly<{
${fields
  .map(
    (related) =>
      `  /** The ${related.to.noun} a ${noun}'s ${quoted(related.field)} points at. */
  ${keyed(related.field)}?: Related<${related.key}, ${itemType(related)}${askedTypes(related)}> | undefined;`,
  )
  .join("\n")}
}>;
`;

/** How one of the other resource's records is read as its key, as the body of `(item) => ...`. */
export const keyOf = (related: RelatedField): string => at("item", related.to.key);

/**
 * How one of the other resource's records is read as what it is called, as the
 * body of `(item) => ...`: its label where it has one, and its key where it
 * has none or holds nothing in it.
 */
export const labelOf = (related: RelatedField): string => {
  const { key, label } = related.to;

  return label === undefined || label === key
    ? `String(${at("item", key)})`
    : `${at("item", label)} === undefined || ${at("item", label)} === null ? String(${at("item", key)}) : String(${at("item", label)})`;
};
