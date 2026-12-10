import type { DescribedPart } from "@formationjs/server-kit";

import type { RustNames } from "./names.js";
import { isUnseen, rustString } from "./rust.js";

/**
 * A resource's part of an OpenAPI 3.1 document, as a Rust module.
 *
 * A TypeScript resource works its description out when it is asked, from the
 * validators its routes run. A Rust one has no validator to ask: its model
 * module restates the schema's rules as code. So the description is worked
 * out when the module is generated (`describeResource`, which asks the very
 * validator the TypeScript resource would have had) and written down here as
 * what it came to. It is regenerated with the schema, as the model is, and
 * `examples/golden-rust` holds what a running Rust service says of itself to
 * what the TypeScript one says, part for part.
 *
 * It is written as JSON, in text, and read when it is asked for. Not as
 * `json!`: that macro goes one level deeper for every entry of an object, and
 * a record with a few dozen properties is past the depth the compiler allows
 * a macro. Text has no such limit, and reads in a diff as what it is.
 */

/**
 * How deep a description may nest and still be written. The reader a Rust
 * service has (`serde_json`) stops at 128 levels and answers that the text is
 * not JSON. This is a margin under that and not its edge, which nothing
 * written by hand comes near. A property a document deep is two levels here
 * (the document's `properties`, and the property), and what a description
 * puts around a record is six more, so it is a record nested 47 documents
 * deep: the 48th is refused. Where each of them may be null it is four levels
 * to a document, and the 24th is.
 *
 * This is met before the limit on the types themselves (`MAX_TYPE_DEPTH` in
 * `emit-model.ts`, which lets documents go a hundred deep), so a resource
 * that describes its routes generates less deep than one that does not.
 */
export const MAX_JSON_DEPTH = 100;

/** How many arrays and objects deep a value goes: 0 for one that is neither. */
export const jsonDepth = (value: unknown): number =>
  typeof value === "object" && value !== null
    ? 1 +
      Object.values(value).reduce<number>((deepest, held) => Math.max(deepest, jsonDepth(held)), 0)
    : 0;

/** What stands in for text that is no character: U+FFFD. */
const REPLACEMENT = String.fromCodePoint(0xfffd);

/**
 * A value with every half of a surrogate pair that has no other half
 * replaced. JavaScript text can hold one, and writes it into JSON as an
 * escape. Rust text cannot, and its JSON reader refuses the escape, so the
 * whole constant would be read as nothing. What a Rust service could say of
 * such text is what it would hold of it: the replacement character.
 */
const wellFormed = (value: unknown): unknown =>
  typeof value === "string"
    ? value.replace(/\p{Cs}/gu, REPLACEMENT)
    : Array.isArray(value)
      ? value.map(wellFormed)
      : typeof value === "object" && value !== null
        ? Object.fromEntries(
            Object.entries(value).map(([key, held]) => [
              key.replace(/\p{Cs}/gu, REPLACEMENT),
              wellFormed(held),
            ]),
          )
        : value;

/**
 * A character as JSON escapes it. By UTF-16 unit, which is what `\u` counts
 * in: a character past the basic plane is the two escapes of its pair.
 */
export const escaped = (character: string): string =>
  character
    .split("")
    .map((unit) => ["\\", "u", unit.charCodeAt(0).toString(16).padStart(4, "0")].join(""))
    .join("");

/**
 * JSON as the text of a Rust raw string, which holds what it is given and
 * escapes nothing.
 *
 * So what should not stand in a literal as itself is escaped as JSON escapes
 * it, before it gets there: a control character, a separator other than a
 * space, anything that cannot be seen. For a character that changes the
 * direction text is read in, Rust refuses the literal outright (a lint that
 * is an error by default), for the reason that the source would not say what
 * it looks like it says, and that reason holds for the rest. JSON's own
 * structure is spaces and newlines, so any other such character is inside a
 * string, where `\u` spells it.
 *
 * And a long run of `#` after a quote has its first one escaped. A raw
 * string is fenced with more of them than any such run inside it, and Rust
 * allows a fence 255. A quote followed by `#` is only ever inside a string
 * (after the quote that ends one comes a comma, a colon or a bracket), so
 * there too the escape is JSON's.
 */
const jsonText = (value: unknown): string =>
  JSON.stringify(wellFormed(value), null, 2)
    // By code point, and by the one rule every literal here is written by
    // (`isUnseen` in `rust.ts`): the categories Rust's own lints go by, and
    // the characters outside them that still draw nothing.
    .replace(/[^]/gu, (character) =>
      character === "\n" || !isUnseen(character) ? character : escaped(character),
    )
    .replace(/"#{16}/g, (run) => `"${escaped("#")}${run.slice(2)}`);

/**
 * Text as a Rust raw string literal: `r#"…"#`, with one more `#` than any
 * run of them that follows a quote inside, which is the one thing that could
 * end the literal early.
 */
export const rustRawString = (text: string): string => {
  const longest = [...text.matchAll(/"(#*)/g)].reduce(
    (most, [, hashes = ""]) => Math.max(most, hashes.length),
    0,
  );
  const fence = "#".repeat(longest + 1);

  return `r${fence}"${text}"${fence}`;
};

/** A constant that holds a value as JSON text, under a comment that says what it is. */
export const jsonConstant = (
  name: string,
  comment: readonly string[],
  value: unknown,
): readonly string[] => [
  ...comment.map((line) => `/// ${line}`),
  `const ${name}: &str = ${rustRawString(jsonText(value))};`,
  "",
];

/**
 * The function that reads such a constant. What it answers for text that is
 * not JSON is not an answer it gives: the generator wrote the text, refuses
 * to write what the reader would not take (`MAX_JSON_DEPTH`, `wellFormed`),
 * and whatever declares this also tests every constant it is put to
 * (`jsonTests`). It is there so that nothing in a generated service panics,
 * here as everywhere else in one.
 */
export const readJson: readonly string[] = [
  "/// One of the constants above, read. Each is JSON the generator wrote, and a",
  "/// test below reads every one, so the null this answers for text that is not",
  "/// JSON is not an answer it gives. It is there in place of a panic, which",
  "/// nothing generated here can do.",
  "fn read(text: &str) -> Value {",
  "serde_json::from_str(text).unwrap_or(Value::Null)",
  "}",
  "",
];

/**
 * The test that holds `read` to its word, for the constants a module
 * declares. `Value` is in scope wherever `read` is.
 *
 * A function at the top of the module and not a `mod tests`: a project's app
 * module brings every resource's module into scope by name, and a resource
 * may be called `tests`. A function shares no namespace with a module. And a
 * line for each constant and not a loop over them, which a module with one
 * constant would be told off for (`clippy::single_element_loop`).
 */
export const jsonTests = (constants: readonly string[]): readonly string[] => [
  "/// `read` answers null for text that is not JSON. None of what this module",
  "/// holds is such text, and this is what says so.",
  "#[test]",
  "fn every_text_held_here_is_json() {",
  ...constants.map((name) => `assert!(serde_json::from_str::<Value>(${name}).is_ok());`),
  "}",
  "",
];

export const emitOpenApi = (names: RustNames, part: DescribedPart): string => {
  const paths = [
    ...(part.collection === undefined ? [] : ["(mount.to_string(), read(COLLECTION)),"]),
    ...(part.one === undefined
      ? []
      : [`([mount, ${rustString(`/{${part.keyParameter}}`)}].concat(), read(ONE)),`]),
  ];
  const constants = [
    "TAG",
    ...(part.collection === undefined ? [] : ["COLLECTION"]),
    ...(part.one === undefined ? [] : ["ONE"]),
    "SCHEMAS",
  ];

  return [
    "use serde_json::{Map, Value, json};",
    "",
    ...jsonConstant("TAG", [`The tag the ${names.noun} routes are listed under.`], part.tag),
    ...(part.collection === undefined
      ? []
      : jsonConstant(
          "COLLECTION",
          [
            `What can be asked at the path the ${names.noun} routes are mounted under, as an`,
            "OpenAPI Path Item.",
          ],
          part.collection,
        )),
    ...(part.one === undefined
      ? []
      : jsonConstant(
          "ONE",
          [`What can be asked of one ${names.noun}, at its key under that path.`],
          part.one,
        )),
    ...jsonConstant(
      "SCHEMAS",
      ["The schemas those refer to, for the document's `components.schemas`."],
      part.schemas,
    ),
    ...readJson,
    `/// The ${names.noun} routes as their part of an OpenAPI 3.1 document: the tag they`,
    "/// are listed under, the paths, and the schemas the paths refer to.",
    "///",
    "/// It was worked out when this module was generated, from the schema the",
    "/// reader in `model` restates, and is written again whenever that is. So it",
    "/// says what the schema says, and not what this module has been edited to do",
    "/// since. The schemas say what JSON Schema has words for.",
    "///",
    "/// Each object keeps the order it is written in above where `serde_json` has",
    "/// its `preserve_order` feature, and is in the order of its keys without it.",
    "///",
    "/// `mount` is the path the routes are mounted under.",
    `pub fn ${names.openApi}(mount: &str) -> Value {`,
    ...(paths.length === 0
      ? ["let paths: Map<String, Value> = Map::new();"]
      : ["let paths: Map<String, Value> = [", ...paths, "]", ".into_iter()", ".collect();"]),
    "",
    'json!({ "tag": read(TAG), "paths": paths, "schemas": read(SCHEMAS) })',
    "}",
    "",
    ...jsonTests(constants),
  ].join("\n");
};
