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

export const parseDocument = (path: string, text: string): ParsedDocument => {
  const yaml = /\.ya?ml$/i.test(path);

  try {
    const document = yaml ? (parseYaml(text) as unknown) : (JSON.parse(text) as unknown);
    const loop = yaml ? loopIn(document, [], [], new Set()) : undefined;

    return loop === undefined
      ? { kind: "parsed", document }
      : {
          kind: "invalid",
          message: `the value at "${loop.join(".")}" is one it is itself inside of, by a YAML alias (*name) within what its anchor (&name) marks. A schema that refers to itself does it with "$ref".`,
        };
  } catch (cause) {
    return { kind: "invalid", message: cause instanceof Error ? cause.message : String(cause) };
  }
};
