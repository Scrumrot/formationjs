import { collectBindings, flattenFields, hasErrors } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { describe, expect, it } from "vitest";

import { holds } from "./kit.js";
import { anyJson, anySchema, propertyNames } from "./schemas.js";

/**
 * Reading a schema: the step everything else is built on, and the one that
 * meets what nobody here wrote.
 *
 * Its promise is in `form-ir.ts`: a field that cannot be represented is still
 * a field, carried as `unsupported` and said out loud, because a form that
 * quietly lacks a field compiles, passes its tests and loses data. These laws
 * are that promise, held against schemas made at random and not against the
 * handful somebody thought to write down.
 */

const MANY = 300;

describe("reading a schema", () => {
  it("answers for anything a file might hold, and never by throwing", async () => {
    await holds(
      anyJson,
      (document) => {
        expect(["ok", "failed"]).toContain(fromJsonSchema(document).kind);
      },
      MANY,
    );
  });

  it("is a function: the same schema is read the same way every time", async () => {
    await holds(
      anySchema,
      (schema) => {
        expect(fromJsonSchema(schema)).toEqual(fromJsonSchema(schema));
      },
      MANY,
    );
  });

  it("says what is wrong when it does not read, and has nothing wrong to say when it does", async () => {
    // The two halves of an outcome. One that failed with no error has refused
    // without a reason. One that read and carries an error has gone on past
    // something it called fatal.
    await holds(
      anyJson,
      (document) => {
        const outcome = fromJsonSchema(document);

        expect(hasErrors(outcome.diagnostics)).toBe(outcome.kind === "failed");
      },
      MANY,
    );
  });

  it("has a field for every property the schema has, in the schema's order", async () => {
    await holds(
      anySchema,
      (schema) => {
        const outcome = fromJsonSchema(schema);

        // A name no path can hold (a dot in it, digits alone, the row marker)
        // is still a field: one that says it could not be read.
        expect(
          outcome.kind === "ok" ? outcome.value.fields.map((field) => field.path[0]) : [],
        ).toEqual(outcome.kind === "ok" ? propertyNames(schema) : []);
      },
      MANY,
    );
  });

  it("says so, at its path, for every field it could not make sense of", async () => {
    await holds(
      anySchema,
      (schema) => {
        const outcome = fromJsonSchema(schema);
        const unread =
          outcome.kind === "ok"
            ? flattenFields(outcome.value.fields).filter(
                (field) => field.shape.kind === "unsupported",
              )
            : [];
        const said = outcome.diagnostics.map((diagnostic) =>
          (diagnostic.path ?? []).join("\u0000"),
        );

        expect(unread.filter((field) => !said.includes(field.path.join("\u0000")))).toEqual([]);
      },
      MANY,
    );
  });

  it("binds every field once: to a control, a list, a choice of branches, or to nothing and by name", async () => {
    // What a form draws and what its state holds are both read off these
    // bindings. A field in none of them is in neither; a field in two is
    // drawn twice and written to from two places.
    await holds(
      anySchema,
      (schema) => {
        const outcome = fromJsonSchema(schema);
        const fields = outcome.kind === "ok" ? outcome.value.fields : [];
        const bindings = collectBindings(fields);
        const bound = [
          ...bindings.controls.map((control) => control.field),
          ...bindings.lists,
          ...bindings.variants.map((variant) => variant.field),
          ...bindings.unbound,
        ].map((field) => field.path.join("\u0000"));
        const held = flattenFields(fields)
          // A group is not bound: what is in it is.
          .filter((field) => field.shape.kind !== "object")
          .map((field) => field.path.join("\u0000"));

        expect(bound.filter((path, at) => bound.indexOf(path) !== at)).toEqual([]);
        expect(held.filter((path) => !bound.includes(path))).toEqual([]);
      },
      MANY,
    );
  });
});
