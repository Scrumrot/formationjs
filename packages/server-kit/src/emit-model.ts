import type { Diagnostic, FieldNode, FieldShape } from "@formationjs/core";
import { flattenFields, isIdentifier, jsonText, tsString } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { inputFields, statedDefault, supports } from "@formationjs/resource";

import type { ServerKitInput } from "./adapters.js";
import type { ServerNames } from "./names.js";
import { keyText, keyTypeText, nounOf } from "./names.js";

/**
 * The model module: the input validator and the three types everything else
 * on the server is written in.
 *
 * Nothing is validated twice and nothing is described twice. The record's
 * validator is the schema the form already uses; the input validator is that
 * same schema with the server-owned fields left out. So "what a create
 * accepts" cannot drift from "what the form sends", because both are read off
 * one schema.
 */

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

/**
 * `schema.omit({ … })`, or the schema itself when the server owns nothing in it.
 *
 * `.omit()` rather than a second emitted schema: for an authored Zod schema
 * there is no second schema to emit (its refinements and messages have no
 * other form), and for a generated one a copy would be a second thing to keep
 * in step with the first.
 */
const omitted = (resource: Resource, schemaExport: string): string =>
  resource.managed.length === 0
    ? schemaExport
    : `${schemaExport}.omit({ ${resource.managed.map((entry) => `${keyText(entry.name)}: true`).join(", ")} })`;

/**
 * The input fields whose schema states a default a validator can apply: an
 * optional field with a primitive default of its own kind.
 *
 * Optional only, because a default on a *required* field would quietly make it
 * optional, and the schema said required. Top-level only, like everything
 * else a resource decides about its fields.
 */
export const defaulted = (resource: Resource): readonly FieldNode[] =>
  // `statedDefault` is the table's and the repositories' test too, so the
  // value a validator fills in is the one a column declares.
  inputFields(resource).filter((field) => field.optional && statedDefault(field) !== undefined);

/**
 * A document's `default` means "what the server assumes when the field is left
 * out". It is applied here, in the input validator, so that every repository
 * is handed the filled value and none has to know the rule; the table declares
 * the same default for rows written past the API.
 *
 * Only for a generated schema. An authored Zod schema that wants a default
 * says `.default()` itself, and already applies it.
 */
const withDefaults = (input: ServerKitInput, base: string): string => {
  const fields = input.schemaOrigin === "generated" ? defaulted(input.resource) : [];

  return fields.length === 0
    ? base
    : `${base}.extend({ ${fields
        .map((field) => {
          const name = field.path[field.path.length - 1] ?? "";

          return `${keyText(name)}: ${input.schemaExport}.shape${isIdentifier(name) ? `.${name}` : `[${tsString(name)}]`}.default(${jsonText(field.defaultValue)})`;
        })
        .join(", ")} })`;
};

const inputSchemaText = (input: ServerKitInput): string =>
  withDefaults(input, omitted(input.resource, input.schemaExport));

/**
 * A stored record always has its key. The schema may not say so: it may have
 * no key at all (one is added), or declare one the server mints as optional.
 * Intersecting with the key makes it present and required either way, which is
 * what lets `record.id` be read without a guard everywhere else.
 */
const recordTypeText = (resource: Resource, schemaExport: string): string => {
  const schemaType = `z.output<typeof ${schemaExport}>`;

  return resource.key.mintedBy === "server"
    ? `${schemaType} & Readonly<{ ${keyText(resource.key.name)}: ${keyTypeText(resource)} }>`
    : schemaType;
};

export const emitModel = (input: ServerKitInput, names: ServerNames): string => {
  const { resource, schemaExport, schemaModule } = input;
  const noun = nounOf(resource);
  const owned = resource.managed.map((entry) => `\`${entry.name}\``).join(", ");

  return [
    `import type { z } from "zod";`,
    "",
    `import { ${schemaExport} } from "./${schemaModule}";`,
    "",
    "/**",
    ` * What a client sends to create or replace ${article(noun)} ${noun}.`,
    ...(resource.managed.length === 0
      ? [" * The server owns none of the schema's fields, so this is the schema itself."]
      : [` * The schema without the fields the server owns: ${owned}.`]),
    ...(input.schemaOrigin === "generated" && defaulted(resource).length > 0
      ? [" * A field left out takes the default the schema states for it."]
      : []),
    " */",
    `export const ${names.inputSchema} = ${inputSchemaText(input)};`,
    "",
    `export type ${names.inputType} = z.output<typeof ${names.inputSchema}>;`,
    "",
    `/** A stored ${noun}.${resource.key.origin === "added" ? ` The schema has no key, so one is added: \`${resource.key.name}\`.` : ""} */`,
    `export type ${names.recordType} = ${recordTypeText(resource, schemaExport)};`,
    "",
    `/** What identifies ${article(noun)} ${noun}. */`,
    `export type ${names.keyType} = ${keyTypeText(resource)};`,
    "",
  ].join("\n");
};

const notJson = (field: FieldNode, message: string): Diagnostic => ({
  severity: "warning",
  code: "resource/not-json",
  message,
  path: field.path,
});

/**
 * Whether a value of this shape is, or is a list of, a `Date` that only a
 * `Date` satisfies: a plain `z.date()`. A coercing one is left out, because it
 * accepts the ISO text a body carries and a request that sends it succeeds.
 * Warning about it would be false, and its own advice (use `z.coerce.date()`)
 * could never silence it.
 *
 * Lists are looked into here because `flattenFields` yields fields, and a
 * list's items are a shape and not a field; an object's fields it reaches on
 * its own.
 */
const rejectsDateText = (shape: FieldShape): boolean =>
  shape.kind === "array"
    ? rejectsDateText(shape.of)
    : shape.kind === "date" && shape.encoding === "date-object" && shape.coerce !== true;

/**
 * What a request really meets. Text is refused wherever the Date is, but only
 * a record's own field that is the Date itself, required and not nullable,
 * leaves a body no way through: an optional one can be left out, a nullable one
 * sent as null, a list sent empty.
 */
const dateTextMessage = (field: FieldNode, writes: readonly string[]): string => {
  const unavoidable =
    field.path.length === 1 && field.shape.kind === "date" && !field.optional && !field.nullable;

  return `"${field.path.join(".")}" is validated by z.date(), which accepts a Date object and not the text a JSON request body carries a date as. ${
    unavoidable
      ? `The field is required, so ${writes.map((write) => `every ${write}`).join(" and ")} is rejected (422).`
      : "A request that sends a date there is rejected (422)."
  } To accept ISO text and still hold a Date, use z.coerce.date(); to hold the text itself, use z.iso.datetime() or z.iso.date().`;
};

/**
 * A request body is JSON, and two shapes a form handles fine cannot travel in
 * one. A plain `z.date()` accepts a `Date`, which JSON has no way to write, so
 * it rejects whatever a body sends as a date. A file is bytes. Both still
 * compile, and both fail at the first real request, which is the kind of
 * failure worth a sentence now.
 *
 * Only where some operation reads a body. A resource that is only listed and
 * read is sent none, so there is no request for either sentence to be true of.
 */
const transportProblems = (resource: Resource): readonly Diagnostic[] => {
  const writes = [
    ...(supports(resource, "create") ? ["create"] : []),
    ...(supports(resource, "update") ? ["replace"] : []),
  ];

  return writes.length === 0
    ? []
    : flattenFields(inputFields(resource)).flatMap((field) =>
        rejectsDateText(field.shape)
          ? [notJson(field, dateTextMessage(field, writes))]
          : field.shape.kind === "file"
            ? [
                notJson(
                  field,
                  `"${field.path.join(".")}" is a file, which a JSON request body cannot carry. The generated routes accept JSON only.`,
                ),
              ]
            : [],
      );
};

/**
 * Zod refuses `.omit()` on an object schema that carries refinements, and it
 * refuses by throwing when the module loads. Whether an authored schema has
 * any cannot be seen from here (they do not survive the trip through JSON
 * Schema), so the generator says what it did and what would break it.
 */
const derivedInput = (input: ServerKitInput, names: ServerNames): readonly Diagnostic[] =>
  input.schemaOrigin === "authored" && input.resource.managed.length > 0
    ? [
        {
          severity: "warning",
          code: "resource/input-derived",
          message: `${names.inputSchema} is ${input.schemaExport}.omit(…), leaving out ${input.resource.managed.map((entry) => `"${entry.name}"`).join(", ")}. Zod throws on .omit() when the object schema has a .refine() or .superRefine() of its own, and a schema that is an object inside something else (.readonly() on the whole of it, a pipe) has no .omit() at all, which the compiler then says of the model module. If this one is either, write the input schema by hand in the model module.`,
        },
      ]
    : [];

export const modelDiagnostics = (
  input: ServerKitInput,
  names: ServerNames,
): readonly Diagnostic[] => [...derivedInput(input, names), ...transportProblems(input.resource)];
