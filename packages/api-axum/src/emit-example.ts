import type { ExampleBodies } from "@formationjs/resource";

import { jsonConstant, jsonTests, readJson } from "./emit-openapi.js";
import type { RustNames } from "./names.js";

/**
 * The example module: a resource's generated example, as the two request
 * bodies, and a test that the generated reader accepts both.
 *
 * The bodies are the ones the TypeScript output has, value for value: they
 * are made from the schema, before any language is chosen (`exampleOf` in
 * `@formationjs/resource`). What is new here is the test. A Rust model restates
 * the schema's rules in generated code, and an example its own reader refused
 * would mean one of the two was restated wrong. `cargo test` says so.
 *
 * Each body is written as JSON, in text, and read when the example is asked
 * for: the way the description of a resource's routes is held, and for its
 * reason (`emit-openapi.ts`). `json!` reads as well and does not compile for
 * every schema. Each entry of an object costs that macro three levels of
 * recursion (`serde_json` 1.0.154, `src/macros.rs`), and the compiler allows a
 * macro 128, so a record of 42 properties was a module that did not build,
 * and so was a list of some 120 items or a document 32 objects deep.
 * The limit could be raised only at the root of the crate, which is the
 * project's own file and is never written again. Text has no such limit.
 *
 * And it is one way of writing a body for every size of record. `json!` up to
 * some size and text past it would be two, of which every golden example
 * exercises the first and almost nothing the second.
 *
 * What text does have is the depth its reader stops at: `serde_json` takes
 * 127 arrays and objects one inside another and refuses the next, here and
 * in a request alike. No example comes near it. A body is as deep as the
 * record's types and no deeper, and a record whose types go past a hundred
 * is refused before anything is written (`MAX_TYPE_DEPTH` in
 * `emit-model.ts`), for the compiler's sake.
 */

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

export const emitExample = (names: RustNames, bodies: ExampleBodies): string =>
  [
    "use serde_json::Value;",
    "",
    ...jsonConstant(
      "CREATE",
      [
        `A body that creates ${article(names.noun)} ${names.noun}, as the JSON a client would send.`,
      ],
      bodies.create,
    ),
    ...jsonConstant(
      "REPLACE",
      ["A body to replace that one with, which differs wherever the schema allows two values."],
      bodies.replace,
    ),
    ...readJson,
    `/// An example ${names.noun}, as two request bodies \`${names.parse}\` accepts: one to`,
    `/// create ${article(names.noun)} ${names.noun}, and one to replace it with, which differs wherever the`,
    "/// schema allows two values. They are made from the schema: from the examples",
    "/// it states, and from its rules where it states none.",
    "///",
    "/// For tests, for seeding, for trying the API by hand. It is regenerated with",
    "/// the schema, so it goes on being accepted as the",
    "/// schema changes. To choose the values yourself, state them in the schema as",
    "/// its examples.",
    `pub struct ${names.exampleType} {`,
    "pub create: Value,",
    "pub replace: Value,",
    "}",
    "",
    `pub fn ${names.example}() -> ${names.exampleType} {`,
    `${names.exampleType} {`,
    "create: read(CREATE),",
    "replace: read(REPLACE),",
    "}",
    "}",
    "",
    // Before the module of tests and not after it: clippy reports what a file
    // declares after one (`items_after_test_module`).
    ...jsonTests(["CREATE", "REPLACE"]),
    "#[cfg(test)]",
    "mod tests {",
    `use super::super::model::${names.parse};`,
    `use super::${names.example};`,
    "",
    "/// The reader in `model` restates the schema's rules. An example it refused",
    "/// would be a rule restated wrong, here or there.",
    "#[test]",
    "fn the_reader_accepts_both_bodies() {",
    `let example = ${names.example}();`,
    "",
    `assert_eq!(${names.parse}(&example.create).err(), None);`,
    `assert_eq!(${names.parse}(&example.replace).err(), None);`,
    "}",
    "}",
    "",
  ].join("\n");
