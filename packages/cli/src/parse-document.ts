import { parse as parseYaml } from "yaml";

/**
 * A schema file's text as the document it is, or what is wrong with it.
 *
 * YAML is a superset of JSON, but `JSON.parse` gives the better message for a
 * `.json` file, so each extension gets its own parser.
 *
 * And YAML can say what JSON cannot: a value that holds itself, through an
 * anchor (`&node`) and an alias inside it (`*node`). Everything that reads a
 * schema walks it, and a walk of such a one does not end: it ended as a full
 * stack, reported as a bug in formation. A schema that refers to itself is
 * written with `$ref`, which is followed by name and knows where it has been.
 */

export type ParsedDocument =
  Readonly<{ kind: "parsed"; document: unknown }> | Readonly<{ kind: "invalid"; message: string }>;

/**
 * The path of names to a value inside itself, or nothing. `clear` holds what
 * has been looked through: an anchor used in many places is one object, and
 * looked through once for each would take forever in a document built to.
 */
const loopIn = (
  value: unknown,
  above: readonly object[],
  at: readonly string[],
  clear: Set<object>,
): readonly string[] | undefined => {
  if (typeof value !== "object" || value === null || clear.has(value)) return undefined;
  if (above.includes(value)) return at;

  const found = Object.entries(value).reduce<readonly string[] | undefined>(
    (loop, [name, member]) => loop ?? loopIn(member, [...above, value], [...at, name], clear),
    undefined,
  );

  clear.add(value);

  return found;
};

/** A text as some parser reads it, or what the parser said in refusing it. */
const readBy = (parse: () => unknown): ParsedDocument => {
  try {
    return { kind: "parsed", document: parse() };
  } catch (cause) {
    return { kind: "invalid", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

/** A YAML document as it was read, or the refusal of one that holds itself. */
const withoutLoop = (document: unknown): ParsedDocument => {
  const loop = loopIn(document, [], [], new Set());

  return loop === undefined
    ? { kind: "parsed", document }
    : {
        kind: "invalid",
        message: `the value at "${loop.join(".")}" is one it is itself inside of, by a YAML alias (*name) within what its anchor (&name) marks. A schema that refers to itself does it with "$ref".`,
      };
};

/**
 * A YAML text, with its merge keys read as merges.
 *
 * `<<: *base` in a map is YAML's way to say "everything that one has, and
 * these", and schemas written by hand in YAML use it for the properties two
 * types share. It belongs to YAML 1.1, and the parser reads 1.2 unless told,
 * where `<<` is a key like any other: the map lost everything the base
 * holds and gained a property called `<<`, which went on to be a field of
 * the form, with nothing said. So the one option is turned on, and the rest
 * of the reading stays 1.2 (`yes` is still text). A key written `"<<"`, in
 * quotes, is still a property of that name, which is also every key of a
 * JSON document saved as YAML.
 *
 * What a merge names is counted against the parser's limit on aliases as any
 * alias is, so a document built to grow without end is still refused. And a
 * map merged into itself, or into something inside itself, has no end to
 * its merging: the parser gives up on it at that same limit, in words about
 * an attack. Such a text is read once more with merges off, where the same
 * alias is a value that holds itself, so that it is refused as any other
 * document that holds itself is, with where. A text refused for anything
 * else has no such loop, and the parser's own words stand.
 */
const yamlDocument = (text: string): ParsedDocument => {
  const merged = readBy(() => parseYaml(text, { merge: true }) as unknown);

  if (merged.kind === "parsed") return withoutLoop(merged.document);

  const plain = readBy(() => parseYaml(text) as unknown);
  const looped = plain.kind === "parsed" ? withoutLoop(plain.document) : plain;

  return plain.kind === "parsed" && looped.kind === "invalid" ? looped : merged;
};

export const parseDocument = (path: string, text: string): ParsedDocument =>
  /\.ya?ml$/i.test(path) ? yamlDocument(text) : readBy(() => JSON.parse(text) as unknown);
