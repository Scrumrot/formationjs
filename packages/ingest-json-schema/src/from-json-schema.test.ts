import type { FieldNode, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import type { JsonSchemaIngestOptions } from "./from-json-schema.js";
import { fromJsonSchema } from "./from-json-schema.js";

const ingest = (document: unknown, select?: string): FormIR => {
  const outcome = fromJsonSchema(document, select === undefined ? {} : { select });

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

const fieldAt = (form: FormIR, name: string): FieldNode => {
  const found = form.fields.find((field) => field.path.join(".") === name);

  if (found === undefined) throw new Error(`no field "${name}"`);
  return found;
};

const object = (properties: Record<string, unknown>, required: readonly string[] = []) => ({
  type: "object",
  properties,
  required,
});

describe("scalars and constraints", () => {
  const form = ingest(
    object(
      {
        name: { type: "string", minLength: 2, maxLength: 40, title: "Full name" },
        email: { type: "string", format: "email", description: "Work address." },
        age: { type: "integer", minimum: 18 },
        score: { type: "number", exclusiveMinimum: 0, maximum: 10, multipleOf: 0.5 },
        legacy: { type: "number", minimum: 1, exclusiveMinimum: true },
        active: { type: "boolean", default: true },
        born: { type: "string", format: "date" },
        seen: { type: "string", format: "date-time" },
      },
      ["name"],
    ),
  );

  it("keeps property order, since that is the order the form renders in", () => {
    expect(form.fields.map((field) => field.path[0])).toEqual([
      "name",
      "email",
      "age",
      "score",
      "legacy",
      "active",
      "born",
      "seen",
    ]);
  });

  it("derives optionality from `required`, and labels from `title` then the key", () => {
    expect(fieldAt(form, "name")).toMatchObject({ optional: false, label: "Full name" });
    expect(fieldAt(form, "email")).toMatchObject({
      optional: true,
      label: "Email",
      description: "Work address.",
    });
  });

  it("carries string and number bounds", () => {
    expect(fieldAt(form, "name").shape).toEqual({
      kind: "string",
      min: { value: 2 },
      max: { value: 40 },
    });
    expect(fieldAt(form, "age").shape).toEqual({
      kind: "number",
      integer: true,
      min: { value: 18 },
    });
  });

  it("keeps an exclusive bound exclusive, in both the 2020-12 and draft-04 spellings", () => {
    expect(fieldAt(form, "score").shape).toEqual({
      kind: "number",
      integer: false,
      min: { value: 0, exclusive: true },
      max: { value: 10 },
      step: 0.5,
    });
    expect(fieldAt(form, "legacy").shape).toMatchObject({ min: { value: 1, exclusive: true } });
  });

  it("reads date formats as dates stored as ISO text", () => {
    expect(fieldAt(form, "born").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "iso-string",
    });
    expect(fieldAt(form, "seen").shape).toMatchObject({ kind: "date", time: true });
  });

  it("reads the Zod ingest's markers: a date held as a Date, and whether it converts text", () => {
    const marked = ingest(
      object({
        plain: { type: "string", format: "date", "x-formation-date": "object" },
        coerced: {
          type: "string",
          format: "date",
          "x-formation-date": "object",
          "x-formation-coerce": true,
        },
        // A document's own date is text already: there is nothing to coerce,
        // and the marker on its own claims nothing.
        text: { type: "string", format: "date", "x-formation-coerce": true },
      }),
    );

    expect(fieldAt(marked, "plain").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "date-object",
    });
    expect(fieldAt(marked, "coerced").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "date-object",
      coerce: true,
    });
    expect(fieldAt(marked, "text").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "iso-string",
    });
  });

  it("carries readOnly, including one written beside a $ref", () => {
    const record = ingest({
      type: "object",
      required: ["id", "owner", "name"],
      properties: {
        id: { type: "string", format: "uuid", readOnly: true },
        owner: { $ref: "#/$defs/Owner", readOnly: true },
        name: { type: "string", readOnly: false },
      },
      $defs: { Owner: { type: "object", properties: { name: { type: "string" } } } },
    });

    expect(fieldAt(record, "id").readOnly).toBe(true);
    expect(fieldAt(record, "owner").readOnly).toBe(true);
    expect(fieldAt(record, "name").readOnly).toBeUndefined();
  });

  it("keeps a schema default", () => {
    expect(fieldAt(form, "active").defaultValue).toBe(true);
  });
});

describe("nullable, in every dialect's spelling", () => {
  const form = ingest(
    object({
      a: { type: ["string", "null"] },
      b: { type: "string", nullable: true },
      c: { anyOf: [{ type: "number" }, { type: "null" }] },
      d: { oneOf: [{ $ref: "#/$defs/Tag" }, { type: "null" }], description: "On the use." },
      e: { type: "string", enum: ["x", "y", null] },
      f: { type: "string" },
    }),
  );

  it("takes a null branch beside a type that leaves null out as it was meant", () => {
    // To the letter this takes no null: the `type` refuses what the branch
    // allows. It is read as the null in `e`'s options is, and for the same
    // reason. Being strict here and not there would be two readings of one
    // habit.
    const beside = ingest(
      object({ a: { type: "string", anyOf: [{ minLength: 1 }, { type: "null" }] } }),
    );

    expect(fieldAt(beside, "a")).toMatchObject({ nullable: true, shape: { kind: "string" } });
    expect(beside.diagnostics).toEqual([]);
  });

  it("recognises all five", () => {
    const withDefs = ingest({
      ...object({
        a: { type: ["string", "null"] },
        b: { type: "string", nullable: true },
        c: { anyOf: [{ type: "number" }, { type: "null" }] },
        d: { oneOf: [{ $ref: "#/$defs/Tag" }, { type: "null" }], description: "On the use." },
        e: { type: "string", enum: ["x", "y", null] },
        f: { type: "string" },
      }),
      $defs: { Tag: { type: "string", description: "On the target." } },
    });

    expect(withDefs.fields.map((field) => field.nullable)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
    // A keyword beside the reference describes this use, so it wins.
    expect(fieldAt(withDefs, "d")).toMatchObject({
      description: "On the use.",
      shape: { kind: "string" },
    });
    // The null is the nullability, not one of the choices.
    expect(fieldAt(withDefs, "e").shape).toMatchObject({
      kind: "enum",
      options: [{ value: "x" }, { value: "y" }],
    });
  });

  it("does not read a list of no values as null", () => {
    // `enum: []` allows nothing, null included: every one of no values is
    // null only vacuously. Read as null, it made the field beside it nullable.
    const empty = ingest(
      object({
        a: { anyOf: [{ type: "string" }, { enum: [] }] },
        b: { oneOf: [{ type: "string" }, { type: "null" }, { enum: [] }] },
      }),
    );

    expect(fieldAt(empty, "a").nullable).toBe(false);
    expect(fieldAt(empty, "b").nullable).toBe(true);
  });

  it("follows a JSON Pointer to an empty name, and no fragment that is not a pointer", () => {
    // `#/$defs/` is the schema named "" under `$defs`, not `$defs` itself;
    // `#foo` is a plain-name fragment (an `$anchor`), which formation does not
    // follow, not the property `foo` of the document.
    const pointed = ingest({
      ...object({
        empty: { $ref: "#/$defs/" },
        anchor: { $ref: "#foo" },
      }),
      $defs: { "": { type: "string" }, A: { $anchor: "foo", type: "string" } },
      foo: { type: "integer" },
    });

    expect(fieldAt(pointed, "empty").shape.kind).toBe("string");
    expect(fieldAt(pointed, "anchor").shape.kind).toBe("unsupported");
  });

  it("degrades a reference that points at nothing instead of dropping the field", () => {
    expect(fieldAt(form, "d").shape.kind).toBe("unsupported");
    expect(form.diagnostics.some((entry) => entry.code === "schema/ref-unresolved")).toBe(true);
  });

  describe("where a schema is used", () => {
    const nullableOf = (uses: Record<string, unknown>): readonly (readonly [string, boolean])[] =>
      ingest({
        ...object(uses),
        $defs: {
          Status: { type: "string", enum: ["open", "closed"] },
          Address: object({ street: { type: "string" } }),
          Maybe: { type: ["string", "null"], maxLength: 9 },
          Flagged: { type: "string", nullable: true },
          Either: { enum: ["a", "b", null] },
          Choice: { oneOf: [{ const: "a", title: "The first" }, { const: "b" }] },
        },
      }).fields.map((field) => [field.path.join("."), field.nullable] as const);
    const Status = { $ref: "#/$defs/Status" };
    const Maybe = { $ref: "#/$defs/Maybe" };

    it("is decided by the use, where the use states a type or the flag", () => {
      expect(
        nullableOf({
          // The two ways an author writes "a nullable use of that type".
          wrapped: { allOf: [Status], type: ["string", "null"] },
          beside: { $ref: "#/$defs/Address", type: ["object", "null"] },
          flagged: { allOf: [Status], nullable: true },
          inBranch: { allOf: [Status, { nullable: true }] },
          // And the ways one writes that this use is not, of a type that is.
          typed: { $ref: "#/$defs/Maybe", type: "string" },
          unflagged: { allOf: [{ $ref: "#/$defs/Flagged" }], nullable: false },
        }),
      ).toEqual([
        ["wrapped", true],
        ["beside", true],
        ["flagged", true],
        ["inBranch", true],
        ["typed", false],
        ["unflagged", false],
      ]);
    });

    it("is what every schema it is held to allows, where the use says nothing", () => {
      expect(
        nullableOf({
          // One schema: that one's word.
          use: { allOf: [Maybe], description: "This use." },
          narrowed: { $ref: "#/$defs/Maybe", minLength: 2 },
          // Several: null is a value of all of them or it is not a value.
          both: { allOf: [Maybe, { type: ["string", "null"], minLength: 2 }] },
          one: { allOf: [{ type: ["string", "null"] }, { type: "string" }] },
          other: { allOf: [{ type: "string" }, Maybe] },
          // A schema that does not say what kind of value it takes has
          // nothing against null.
          silent: { allOf: [Maybe, { minLength: 2 }] },
          none: { allOf: [{ type: "string" }, { minLength: 2 }] },
        }),
      ).toEqual([
        ["use", true],
        ["narrowed", true],
        ["both", true],
        ["one", false],
        ["other", false],
        ["silent", true],
        ["none", false],
      ]);
    });

    it("is not allowed by a use narrowed to options null is not among, in either spelling", () => {
      expect(
        nullableOf({
          // One of two texts. Null is not one of them, whatever the type
          // they are taken from allows: the options written at the use say
          // its kind as a `type` would, and used to be passed over.
          beside: { $ref: "#/$defs/Maybe", enum: ["a", "b"] },
          inBranch: { allOf: [Maybe, { enum: ["a", "b"] }] },
          pinned: { $ref: "#/$defs/Maybe", const: "a" },
          fewer: { $ref: "#/$defs/Either", enum: ["a"] },
          // Null left among the options is still allowed.
          kept: { $ref: "#/$defs/Maybe", enum: ["a", null] },
          // And is not let in by options over a type that refuses it.
          added: { allOf: [Status], enum: ["open", null] },
        }),
      ).toEqual([
        ["beside", false],
        ["inBranch", false],
        ["pinned", false],
        ["fewer", false],
        ["kept", true],
        ["added", false],
      ]);
    });

    it("counts a choice of constants as a schema that says what kind of value it takes", () => {
      expect(
        nullableOf({
          // Held to a text that may be null and to one of two constants.
          // Written as an `enum` the second was counted, and as a `oneOf`
          // it was not, and the value could be null.
          chosen: { allOf: [Maybe, { $ref: "#/$defs/Choice" }] },
          listed: { allOf: [Maybe, Status] },
        }),
      ).toEqual([
        ["chosen", false],
        ["listed", false],
      ]);
    });

    it("keeps the type beside the null a use adds, and refuses nothing for it", () => {
      const form = ingest({
        ...object({ status: { allOf: [Status], type: ["string", "null"] } }),
        $defs: { Status: { type: "string", enum: ["open", "closed"] } },
      });

      expect(fieldAt(form, "status")).toMatchObject({
        nullable: true,
        shape: { kind: "enum", options: [{ value: "open" }, { value: "closed" }] },
      });
      expect(form.diagnostics.filter((entry) => entry.severity === "warning")).toEqual([]);
    });
  });
});

describe("choices", () => {
  const form = ingest(
    object({
      plain: { type: "string", enum: ["small", "extra_large"] },
      titled: {
        oneOf: [
          { const: "USD", title: "US dollar" },
          { const: "EUR", title: "Euro" },
        ],
      },
      numeric: { type: "integer", enum: [1, 2], "x-enumNames": ["Low", "High"] },
      pinned: { const: "v1" },
      flags: { enum: [true, false] },
    }),
  );

  it("labels values from the value, a `oneOf` title, or x-enumNames", () => {
    expect(fieldAt(form, "plain").shape).toEqual({
      kind: "enum",
      options: [
        { value: "small", label: "Small" },
        { value: "extra_large", label: "Extra Large" },
      ],
    });
    expect(fieldAt(form, "titled").shape).toMatchObject({
      options: [
        { value: "USD", label: "US dollar" },
        { value: "EUR", label: "Euro" },
      ],
    });
    expect(fieldAt(form, "numeric").shape).toMatchObject({
      options: [
        { value: 1, label: "Low" },
        { value: 2, label: "High" },
      ],
    });
  });

  it("treats `const` as a one-option choice and a boolean enum as a boolean", () => {
    expect(fieldAt(form, "pinned").shape).toMatchObject({
      kind: "enum",
      options: [{ value: "v1" }],
    });
    expect(fieldAt(form, "flags").shape).toEqual({ kind: "boolean" });
  });
});

describe("structure", () => {
  const document = {
    ...object({
      owner: { $ref: "#/$defs/Owner" },
      lines: { type: "array", minItems: 1, items: { $ref: "#/$defs/Line" } },
      tags: { type: "array", items: { type: "string" } },
      tree: { $ref: "#/$defs/Tree" },
    }),
    $defs: {
      Person: object({ name: { type: "string" } }, ["name"]),
      Owner: {
        allOf: [{ $ref: "#/$defs/Person" }, object({ email: { type: "string" } }, ["email"])],
      },
      Line: object({ sku: { type: "string" } }, ["sku"]),
      Tree: object({ value: { type: "string" }, left: { $ref: "#/$defs/Tree" } }),
    },
  };
  const form = ingest(document);

  it("merges allOf of objects into one section: properties and required lists both", () => {
    const owner = fieldAt(form, "owner");

    expect(owner.shape.kind === "object" && owner.shape.fields).toMatchObject([
      { path: ["owner", "name"], optional: false },
      { path: ["owner", "email"], optional: false },
    ]);
  });

  it("addresses fields inside list rows through the any-row marker", () => {
    const lines = fieldAt(form, "lines");

    expect(lines.shape).toMatchObject({
      kind: "array",
      min: { value: 1 },
      of: { kind: "object", fields: [{ path: ["lines", "*", "sku"] }] },
    });
    expect(fieldAt(form, "tags").shape).toEqual({ kind: "array", of: { kind: "string" } });
  });

  it("carries that a list's items may be null, in each spelling, and nothing where they may not", () => {
    const outcome = fromJsonSchema(
      object({
        typed: { type: "array", items: { type: ["string", "null"] } },
        flagged: { type: "array", items: { type: "number", nullable: true } },
        either: { type: "array", items: { anyOf: [{ type: "boolean" }, { type: "null" }] } },
        // A list that may itself be null is another thing: said of the field.
        plain: { type: ["array", "null"], items: { type: "string" } },
        // A row that may be null, in a list none of whose rows hold one.
        grid: {
          type: "array",
          items: { type: ["array", "null"], items: { type: "string" } },
        },
        inner: {
          type: "object",
          properties: { marks: { type: "array", items: { type: ["integer", "null"] } } },
        },
      }),
    );

    if (outcome.kind === "failed") throw new Error("the schema was not read");

    const form = outcome.value;

    // The rows a form draws and the validator generated from this are as they
    // were, with no null among the items. What reads stored records is told,
    // since a project that keeps its own validator stores such an item.
    expect(fieldAt(form, "typed").shape).toEqual({
      kind: "array",
      of: { kind: "string" },
      nullableItems: true,
    });
    expect(fieldAt(form, "flagged").shape).toEqual({
      kind: "array",
      of: { kind: "number", integer: false },
      nullableItems: true,
    });
    expect(fieldAt(form, "either").shape).toEqual({
      kind: "array",
      of: { kind: "boolean" },
      nullableItems: true,
    });
    expect(fieldAt(form, "plain")).toMatchObject({ nullable: true });
    expect(fieldAt(form, "plain").shape).toEqual({ kind: "array", of: { kind: "string" } });
    expect(fieldAt(form, "grid").shape).toEqual({
      kind: "array",
      of: { kind: "array", of: { kind: "string" } },
      nullableItems: true,
    });
    expect(fieldAt(form, "inner").shape).toMatchObject({
      fields: [{ shape: { kind: "array", nullableItems: true } }],
    });
    // Said once for each such list, as it was.
    expect(
      outcome.diagnostics
        .filter((one) => one.message.startsWith("The array's items may be null"))
        .map((one) => (one.path ?? []).join(".")),
    ).toEqual(["typed", "flagged", "either", "grid", "inner.marks"]);
  });

  it("cuts a recursive reference off with a stub rather than recursing forever", () => {
    const tree = fieldAt(form, "tree");
    const left =
      tree.shape.kind === "object"
        ? tree.shape.fields.find((child) => child.path.join(".") === "tree.left")
        : undefined;

    expect(left?.shape).toMatchObject({ kind: "unsupported" });
    expect(left?.shape.kind === "unsupported" && left.shape.reason).toMatch(/recursive/);
  });
});

describe("what is stated in more than one place", () => {
  const warningsOf = (form: FormIR) =>
    form.diagnostics.filter((entry) => entry.severity === "warning");
  const children = (form: FormIR, name: string): readonly FieldNode[] => {
    const shape = fieldAt(form, name).shape;

    return shape.kind === "object" ? shape.fields : [];
  };
  const Animal = object({ name: { type: "string", minLength: 1 }, age: { type: "integer" } }, [
    "name",
  ]);

  it("keeps what a one-branch allOf inherits beside the properties written with it", () => {
    // The shape Swashbuckle and NSwag write for a class that extends another.
    const form = ingest(
      {
        components: {
          schemas: {
            Animal,
            Dog: {
              type: "object",
              allOf: [{ $ref: "#/components/schemas/Animal" }],
              properties: { breed: { type: "string" } },
              required: ["breed"],
            },
          },
        },
      },
      "Dog",
    );

    expect(form.fields.map((field) => [field.path.join("."), field.optional])).toEqual([
      ["name", false],
      ["age", true],
      ["breed", false],
    ]);
    expect(fieldAt(form, "name").shape).toEqual({ kind: "string", min: { value: 1 } });
    expect(warningsOf(form)).toEqual([]);
  });

  it("keeps what a $ref points at beside the properties written with it", () => {
    const form = ingest({
      ...object({
        pet: {
          $ref: "#/$defs/Animal",
          properties: { breed: { type: "string" } },
          required: ["breed"],
          description: "On the use.",
        },
      }),
      $defs: { Animal: { ...Animal, description: "On the target." } },
    });

    expect(children(form, "pet").map((field) => [field.path.join("."), field.optional])).toEqual([
      ["pet.name", false],
      ["pet.age", true],
      ["pet.breed", false],
    ]);
    // What describes is still the site's to say.
    expect(fieldAt(form, "pet").description).toBe("On the use.");
  });

  it("keeps what an or-null alternative has beside the properties written with it", () => {
    const form = ingest(
      object({
        pet: { anyOf: [Animal, { type: "null" }], properties: { breed: { type: "string" } } },
      }),
    );

    expect(fieldAt(form, "pet").nullable).toBe(true);
    expect(children(form, "pet").map((field) => field.path.join("."))).toEqual([
      "pet.name",
      "pet.age",
      "pet.breed",
    ]);
  });

  it("holds a property two branches state to the rules of both", () => {
    const form = ingest({
      allOf: [
        object({ a: { type: "string", minLength: 5 }, b: { type: "integer", minimum: 1 } }, ["a"]),
        object({ a: { maxLength: 8 }, b: { maximum: 9 }, c: { type: "boolean" } }, ["c"]),
      ],
    });

    expect(fieldAt(form, "a").shape).toEqual({
      kind: "string",
      min: { value: 5 },
      max: { value: 8 },
    });
    expect(fieldAt(form, "b").shape).toEqual({
      kind: "number",
      integer: true,
      min: { value: 1 },
      max: { value: 9 },
    });
    expect(form.fields.map((field) => [field.path.join("."), field.optional])).toEqual([
      ["a", false],
      ["b", true],
      ["c", false],
    ]);
    expect(warningsOf(form)).toEqual([]);
  });

  it("takes the tighter of a bound stated twice, whichever place states it", () => {
    const stated = (first: object, second: object): FieldNode["shape"] =>
      fieldAt(ingest({ allOf: [object({ a: first }), object({ a: second })] }), "a").shape;

    expect(
      stated({ type: "string", minLength: 5, maxLength: 9 }, { minLength: 3, maxLength: 4 }),
    ).toEqual({ kind: "string", min: { value: 5 }, max: { value: 4 } });
    expect(
      stated(
        { type: "array", items: { type: "string", minLength: 2 }, minItems: 1, maxItems: 2 },
        { items: { maxLength: 7 }, minItems: 2, maxItems: 8 },
      ),
    ).toEqual({
      kind: "array",
      of: { kind: "string", min: { value: 2 }, max: { value: 7 } },
      min: { value: 2 },
      max: { value: 2 },
    });
    // Draft-04's flag belongs to the bound written beside it, and not to the
    // one that turns out tighter: "more than 2" and "at least 5" is at least 5.
    expect(
      stated({ type: "number", minimum: 2, exclusiveMinimum: true }, { minimum: 5, maximum: 9 }),
    ).toEqual({ kind: "number", integer: false, min: { value: 5 }, max: { value: 9 } });
    expect(stated({ type: "number", minimum: 5, exclusiveMinimum: true }, { minimum: 5 })).toEqual({
      kind: "number",
      integer: false,
      min: { value: 5, exclusive: true },
    });
  });

  it("applies draft-04's flag, written where the bound is not, to the bound the value ends up with", () => {
    // "A Share, and more than its least." The flag has no number beside it
    // to be spelled with, and used to be dropped: more than 0 read as at
    // least 0, with nothing said.
    const form = ingest({
      ...object({
        beside: { $ref: "#/definitions/Share", exclusiveMinimum: true },
        inBranch: { allOf: [{ $ref: "#/definitions/Share" }, { exclusiveMinimum: true }] },
        most: { $ref: "#/definitions/Share", exclusiveMaximum: true },
        both: { $ref: "#/definitions/Share", exclusiveMinimum: true, exclusiveMaximum: true },
        // The bound it is said of is the tighter of those stated.
        tighter: { $ref: "#/definitions/Share", minimum: 0.5, exclusiveMinimum: true },
        // One already exclusive and tighter is the bound, and stays.
        already: { $ref: "#/definitions/Open", exclusiveMinimum: true },
        // `false` is the default spelled out, and no bound at all is none.
        not: { $ref: "#/definitions/Share", exclusiveMinimum: false },
        none: { $ref: "#/definitions/Any", exclusiveMinimum: true },
        // Until a bound is stated further out, which it is then said of.
        outside: { allOf: [{ $ref: "#/definitions/Any", exclusiveMinimum: true }], minimum: 5 },
      }),
      definitions: {
        Share: { type: "number", minimum: 0, maximum: 1 },
        Open: { type: "number", minimum: 0, exclusiveMinimum: 3 },
        Any: { type: "number" },
      },
    });
    const bounds = (name: string): readonly unknown[] => {
      const shape = fieldAt(form, name).shape;

      return shape.kind === "number" ? [shape.min, shape.max] : [];
    };

    expect(bounds("beside")).toEqual([{ value: 0, exclusive: true }, { value: 1 }]);
    expect(bounds("inBranch")).toEqual(bounds("beside"));
    expect(bounds("most")).toEqual([{ value: 0 }, { value: 1, exclusive: true }]);
    expect(bounds("both")).toEqual([
      { value: 0, exclusive: true },
      { value: 1, exclusive: true },
    ]);
    expect(bounds("tighter")).toEqual([{ value: 0.5, exclusive: true }, { value: 1 }]);
    expect(bounds("already")).toEqual([{ value: 3, exclusive: true }, undefined]);
    expect(bounds("not")).toEqual([{ value: 0 }, { value: 1 }]);
    expect(bounds("none")).toEqual([undefined, undefined]);
    expect(bounds("outside")).toEqual([{ value: 5, exclusive: true }, undefined]);
    expect(warningsOf(form)).toEqual([]);
  });

  it("narrows a type and a list of options to what every statement allows", () => {
    const form = ingest({
      allOf: [
        object({
          kind: { type: "string" },
          size: { type: "string", enum: ["s", "m", "l"], "x-enumNames": ["Small", "Mid", "Large"] },
          count: { type: "number" },
        }),
        object({
          kind: { enum: ["dog"] },
          size: { enum: ["l", "m", "xl"] },
          count: { type: "integer" },
        }),
      ],
    });

    expect(fieldAt(form, "kind").shape).toEqual({
      kind: "enum",
      options: [{ value: "dog", label: "Dog" }],
    });
    // The labels were written against a list this is no longer, so each is
    // derived from its value instead of read from the wrong position.
    expect(fieldAt(form, "size").shape).toEqual({
      kind: "enum",
      options: [
        { value: "m", label: "M" },
        { value: "l", label: "L" },
      ],
    });
    expect(fieldAt(form, "count").shape).toEqual({ kind: "number", integer: true });
  });

  it("gathers a nested object's properties from every place that states it", () => {
    const form = ingest({
      allOf: [
        object({ owner: object({ name: { type: "string" } }, ["name"]) }),
        object({ owner: object({ email: { type: "string" } }, ["email"]) }),
      ],
    });

    expect(children(form, "owner").map((field) => [field.path.join("."), field.optional])).toEqual([
      ["owner.name", false],
      ["owner.email", false],
    ]);
  });

  it("refuses by name a property whose statements no one rule says, and reads the rest", () => {
    const form = ingest({
      allOf: [
        object({ code: { type: "string", multipleOf: 2 }, kept: { type: "string" } }),
        object({ code: { multipleOf: 3 }, mixed: { type: "string" } }),
        object({ mixed: { type: "number" } }),
      ],
    });
    const warnings = warningsOf(form);

    expect(fieldAt(form, "code").shape.kind).toBe("unsupported");
    expect(fieldAt(form, "mixed").shape.kind).toBe("unsupported");
    expect(fieldAt(form, "kept").shape).toEqual({ kind: "string" });
    expect(warnings.map((entry) => entry.path?.join("/"))).toEqual(["code", "mixed"]);
    expect(warnings[0]?.message).toContain('"multipleOf" for it more than once, differently');
    expect(warnings[0]?.message).toContain("(2 and 3)");
    expect(warnings[1]?.message).toContain('"type" for it more than once, differently');
  });

  it("carries a property called __proto__ out of a branch, to be refused by name", () => {
    // `JSON.parse`, for the reason given where the name is refused: a literal
    // with this key has no such property.
    const form = ingest(
      JSON.parse(
        '{ "allOf": [{ "$ref": "#/$defs/Base" }, { "type": "object", "properties": { "__proto__": { "type": "string" } } }], "properties": { "own": { "type": "string" } }, "$defs": { "Base": { "type": "object", "properties": { "__proto__": { "type": "string" }, "kept": { "type": "string" } } } } }',
      ) as unknown,
    );

    expect(form.fields.map((field) => field.path.join("."))).toEqual(["__proto__", "kept", "own"]);
    expect(fieldAt(form, "__proto__").shape.kind).toBe("unsupported");
    expect(warningsOf(form).map((entry) => entry.path?.join("/"))).toEqual(["__proto__"]);
    expect(warningsOf(form)[0]?.message).toContain('the property name "__proto__"');
  });

  it("refuses a value pinned to one its own options do not list, alone or in parts", () => {
    const form = ingest(
      object({
        alone: { const: "a", enum: ["b", "c"] },
        parts: { allOf: [{ const: "a" }, { enum: ["b", "c"] }] },
        // Pinned to one of its options is that option.
        among: { const: "a", enum: ["a", "b"] },
      }),
    );

    ["alone", "parts"].forEach((name) => {
      const shape = fieldAt(form, name).shape;

      expect(shape.kind === "unsupported" && shape.reason).toContain('pins the value to "a"');
    });
    expect(fieldAt(form, "among").shape).toEqual({
      kind: "enum",
      options: [{ value: "a", label: "A" }],
    });
    expect(warningsOf(form).map((entry) => entry.path?.join("/"))).toEqual(["alone", "parts"]);
  });
});

describe("a type derived from another, and a use of one", () => {
  const warningsOf = (form: FormIR) =>
    form.diagnostics.filter((entry) => entry.severity === "warning");
  const children = (form: FormIR, name: string): readonly string[] => {
    const shape = fieldAt(form, name).shape;

    return shape.kind === "object" ? shape.fields.map((field) => field.path.join(".")) : [];
  };
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const document = (schemas: Record<string, unknown>) => ({ components: { schemas } });
  // Everything a base can say that is about the base and not about the value.
  const Animal = {
    ...object({ name: { type: "string" } }, ["name"]),
    title: "Animal",
    description: "Any animal.",
    example: { name: "Rex" },
    default: { name: "Unnamed" },
    readOnly: true,
    deprecated: true,
    "x-abstract": true,
  };
  const breed = object({ breed: { type: "string" } }, ["breed"]);

  // What the base says of who owns the value is no description of the base.
  // It goes with the rules in both spellings, so that nothing read here
  // hands a client a value the server owns.
  it.each([
    ["in two branches", { allOf: [ref("Animal"), breed] }],
    [
      "in one branch with the rest beside it, as .NET's generators write it",
      { allOf: [ref("Animal")], ...breed },
    ],
  ])("takes a base's rules and nothing that describes the base, %s", (_, Dog) => {
    const schemas = { Animal, Dog, Kennel: object({ dog: ref("Dog") }) };
    const root = ingest(document(schemas), "Dog");
    const kennel = ingest(document(schemas), "Kennel");
    const dog = fieldAt(kennel, "dog");

    expect(root.fields.map((field) => [field.path.join("."), field.optional])).toEqual([
      ["name", false],
      ["breed", false],
    ]);
    // An example of an Animal is no example of a Dog: it has no breed, and
    // carried along it was reported as an example Dog states and breaks.
    expect(root.examples).toBeUndefined();
    expect(root.description).toBeUndefined();
    expect(dog.label).toBe("Dog");
    expect(dog.description).toBeUndefined();
    expect(dog.defaultValue).toBeUndefined();
    expect(dog.examples).toBeUndefined();
    expect(dog.readOnly).toBe(true);
    expect(children(kennel, "dog")).toEqual(["dog.name", "dog.breed"]);
    expect(warningsOf(root)).toEqual([]);
    expect(warningsOf(kennel)).toEqual([]);
  });

  it("does not name a schema with no name of its own after the type it extends", () => {
    const form = ingest({
      allOf: [{ $ref: "#/definitions/Base" }, object({ extra: { type: "string" } })],
      definitions: {
        Base: {
          ...object({ id: { type: "string" } }),
          title: "Base",
          description: "The base.",
          examples: [{ id: "1" }],
        },
      },
    });

    expect(form.name).toBe("Generated");
    expect(form.description).toBeUndefined();
    expect(form.examples).toBeUndefined();
    expect(form.fields.map((field) => field.path.join("."))).toEqual(["id", "extra"]);
  });

  it("reads a file of one of several types as a file, and not as a choice with nothing to choose by", () => {
    // What Zod writes for `z.file().mime(["image/png", "image/jpeg"])`.
    const form = ingest(
      object({
        several: {
          type: "string",
          format: "binary",
          contentEncoding: "binary",
          anyOf: [{ contentMediaType: "image/png" }, { contentMediaType: "image/jpeg" }],
        },
        one: { type: "string", format: "binary", contentMediaType: "image/png" },
        // Alternatives that say more than a type are alternatives.
        other: {
          type: "string",
          format: "binary",
          anyOf: [{ contentMediaType: "image/png", maxLength: 4 }, { contentMediaType: "a/b" }],
        },
      }),
    );

    expect(fieldAt(form, "several").shape).toEqual({
      kind: "file",
      multiple: false,
      accept: ["image/png", "image/jpeg"],
    });
    expect(fieldAt(form, "one").shape).toEqual({
      kind: "file",
      multiple: false,
      accept: ["image/png"],
    });
    expect(fieldAt(form, "other").shape.kind).toBe("unsupported");
  });

  it("does not choose between branches by a property whose name no field can have", () => {
    // Every branch pins "a.b" to a value of its own, which is what a
    // discriminator is. But a property of that name is read as a field of
    // any value that nothing is generated for, so no branch pins it once it
    // is read: the validator told to choose by it threw as its module loaded.
    const branch = (tag: string, more: Record<string, unknown>) =>
      object({ "a.b": { const: tag }, ...more }, ["a.b"]);
    const form = ingest(
      object({
        pay: { oneOf: [branch("card", { pan: { type: "string" } }), branch("bank", {})] },
        named: {
          oneOf: [branch("card", {}), branch("bank", {})],
          discriminator: { propertyName: "a.b" },
        },
        // One beside it that a field can have is still what chooses.
        sound: {
          oneOf: [
            object({ "a.b": { const: "x" }, via: { const: "card" } }, ["via"]),
            object({ "a.b": { const: "y" }, via: { const: "bank" } }, ["via"]),
          ],
        },
      }),
    );
    const shapeOf = (name: string) => form.fields.find((field) => field.path[0] === name)?.shape;

    expect(shapeOf("pay")).toMatchObject({ kind: "unsupported" });
    expect(shapeOf("named")).toMatchObject({ kind: "unsupported" });
    expect(shapeOf("sound")).toMatchObject({ kind: "union", discriminator: "via" });
  });

  it("does not choose between branches by a property whose rules are not kept", () => {
    // "toString" and "__proto__" are names a field can have, but no rule of
    // the schema's is kept for either (see `fieldOf`): each branch reads as
    // a field of any value, so nothing pins it and a validator told to
    // choose by it threw at the first value it was given.
    const branch = (name: string, tag: string) => object({ [name]: { const: tag } }, [name]);
    const form = ingest(
      object({
        inherited: { oneOf: [branch("toString", "card"), branch("toString", "cash")] },
        prototype: { oneOf: [branch("__proto__", "card"), branch("__proto__", "cash")] },
        named: {
          oneOf: [branch("constructor", "card"), branch("constructor", "cash")],
          discriminator: { propertyName: "constructor" },
        },
      }),
    );
    const shapeOf = (name: string) => form.fields.find((field) => field.path[0] === name)?.shape;

    expect(shapeOf("inherited")).not.toHaveProperty("discriminator");
    expect(shapeOf("prototype")).not.toHaveProperty("discriminator");
    expect(shapeOf("named")).not.toHaveProperty("discriminator");
  });

  it("leaves a base's list of the types derived from it with the base", () => {
    // What swagger-core and springdoc write: the base lists its subtypes,
    // and each subtype is the base and more. Held to as a rule, the list
    // says a Cat must be a Cat or a Dog, and reading it reads Cat inside Cat.
    const schemas = {
      Pet: {
        ...object({ petType: { type: "string" }, name: { type: "string" } }, ["petType"]),
        discriminator: { propertyName: "petType" },
        oneOf: [ref("Cat"), ref("Dog")],
      },
      Cat: { allOf: [ref("Pet"), object({ lives: { type: "integer" } })] },
      Dog: { allOf: [ref("Pet"), object({ breed: { type: "string" } })] },
      Owner: object({
        cat: ref("Cat"),
        favourite: { allOf: [ref("Dog")], description: "The one." },
      }),
    };
    const cat = ingest(document(schemas), "Cat");
    const owner = ingest(document(schemas), "Owner");

    expect(cat.fields.map((field) => [field.path.join("."), field.optional])).toEqual([
      ["petType", false],
      ["name", true],
      ["lives", true],
    ]);
    expect(children(owner, "cat")).toEqual(["cat.petType", "cat.name", "cat.lives"]);
    expect(children(owner, "favourite")).toEqual([
      "favourite.petType",
      "favourite.name",
      "favourite.breed",
    ]);
    expect(fieldAt(owner, "favourite").description).toBe("The one.");
    expect(warningsOf(cat)).toEqual([]);
    expect(warningsOf(owner)).toEqual([]);
  });

  it("reads a field typed as a subtype that adds nothing to its base, however it is written", () => {
    // The base's list names each of them, and each is a use of the base:
    // handed the list with the rest, a Cat was a choice between a Cat and a
    // Dog and was refused as one that could not be resolved.
    const form = ingest(
      document({
        Pet: {
          ...object({ petType: { type: "string" } }, ["petType"]),
          discriminator: { propertyName: "petType" },
          oneOf: [ref("Cat"), ref("Tabby"), ref("Stray"), ref("Alias")],
        },
        Cat: { allOf: [ref("Pet"), { type: "object" }] },
        Tabby: { allOf: [ref("Pet"), { description: "A cat with stripes." }] },
        Stray: { allOf: [ref("Pet")] },
        Alias: ref("Pet"),
        Owner: object({
          cat: ref("Cat"),
          tabby: ref("Tabby"),
          stray: ref("Stray"),
          alias: ref("Alias"),
        }),
      }),
      "Owner",
    );

    ["cat", "tabby", "stray", "alias"].forEach((name) => {
      expect(children(form, name)).toEqual([`${name}.petType`]);
    });
    expect(fieldAt(form, "tabby").description).toBe("A cat with stripes.");
    expect(warningsOf(form)).toEqual([]);
  });

  // A base may be made of another type itself, and its list of subtypes is
  // then written beside the `allOf` or `$ref` it is made with: at the place,
  // and in no schema that is handed on. Left there, a Cat was given the list
  // with Entity's `id`, and was refused as a choice with fields from another
  // place.
  it.each([
    ["an allOf, and nothing else", { allOf: [ref("Entity")] }],
    [
      "an allOf, and properties of its own",
      { allOf: [ref("Entity")], ...object({ kind: { type: "string" } }, ["kind"]) },
    ],
    [
      "a $ref, and properties of its own",
      { ...ref("Entity"), ...object({ kind: { type: "string" } }, ["kind"]) },
    ],
  ])("leaves the list with a base that is itself derived, written beside %s", (_, made) => {
    const schemas = {
      Entity: object({ id: { type: "string", readOnly: true } }, ["id"]),
      Pet: { ...made, oneOf: [ref("Cat"), ref("Dog")], discriminator: { propertyName: "kind" } },
      Cat: { allOf: [ref("Pet"), object({ kind: { const: "cat" }, lives: { type: "integer" } })] },
      Dog: { allOf: [ref("Pet"), object({ kind: { const: "dog" } })] },
      Owner: object({ cat: ref("Cat") }),
    };
    const cat = ingest(document(schemas), "Cat");
    const owner = ingest(document(schemas), "Owner");
    const pet = fromJsonSchema(document(schemas), { select: "Pet" });

    expect(cat.fields.map((field) => field.path.join("."))).toEqual(["id", "kind", "lives"]);
    expect(fieldAt(cat, "id").readOnly).toBe(true);
    expect(children(owner, "cat")).toEqual(["cat.id", "cat.kind", "cat.lives"]);
    expect(warningsOf(cat)).toEqual([]);
    expect(warningsOf(owner)).toEqual([]);
    // Read for itself the list names nothing being read. It is a choice,
    // with Entity's fields stated for it in another place, and is refused.
    expect(pet.kind).toBe("failed");
    expect(pet.diagnostics.map((entry) => entry.message)).toEqual([
      expect.stringMatching(/one of several alternatives \("oneOf"\)/),
    ]);
  });

  it("leaves each base's list with it where types are derived three deep", () => {
    const form = ingest(
      document({
        Animal: {
          ...object({ kind: { type: "string" } }, ["kind"]),
          oneOf: [ref("Pet"), ref("Wild")],
          discriminator: { propertyName: "kind" },
        },
        Pet: {
          allOf: [ref("Animal"), object({ name: { type: "string" } })],
          oneOf: [ref("Cat"), ref("Dog")],
        },
        Wild: { allOf: [ref("Animal"), object({ range: { type: "string" } })] },
        Cat: { allOf: [ref("Pet"), object({ lives: { type: "integer" } })] },
        Dog: { allOf: [ref("Pet"), object({ breed: { type: "string" } })] },
      }),
      "Cat",
    );

    expect(form.fields.map((field) => field.path.join("."))).toEqual(["kind", "name", "lives"]);
    expect(warningsOf(form)).toEqual([]);
  });

  it("reads a type derived from a base that lists it and no other", () => {
    // A list of one is read as "just that alternative" where it is met, and
    // that was Cat inside Cat: the only subtype a base had was refused as
    // recursive, for want of a sibling.
    const lives = object({ lives: { type: "integer" } });
    const listed = ingest(
      document({
        Pet: { ...object({ kind: { type: "string" } }), oneOf: [ref("Cat")] },
        Cat: { allOf: [ref("Pet"), lives] },
      }),
      "Cat",
    );
    const beside = ingest(
      document({
        Pet: object({ kind: { type: "string" } }),
        Cat: { allOf: [ref("Pet")], anyOf: [ref("Tabby")] },
        Tabby: { allOf: [ref("Cat"), lives] },
      }),
      "Tabby",
    );
    // A list that names the schema it is written on is no list of subtypes.
    const itself = fromJsonSchema(
      document({ Pet: { ...object({ kind: { type: "string" } }), oneOf: [ref("Pet")] } }),
      { select: "Pet" },
    );

    [listed, beside].forEach((form) => {
      expect(form.fields.map((field) => field.path.join("."))).toEqual(["kind", "lives"]);
      expect(warningsOf(form)).toEqual([]);
    });
    expect(itself.diagnostics.map((entry) => entry.message)).toEqual([
      expect.stringMatching(/\$ref "#\/components\/schemas\/Pet" is recursive/),
    ]);
  });

  it("takes a list for a base's own subtypes only where it names what the place is, not what it is in", () => {
    // A Branch holds Trees and a Tree may be a Branch: the list names the
    // type the field is inside of, and nothing the field is. So it is no
    // list of the field's own subtypes. It is a choice like any other, with
    // a `size` stated for it in another place, and is refused as that. Taken
    // for the base's list of subtypes, it was left behind, and `next` was
    // read as an object with a `size` and a `kind`, the choice gone without
    // a word.
    const form = ingest(
      document({
        Tree: {
          ...object({ kind: { type: "string" } }),
          oneOf: [ref("Leaf"), ref("Branch")],
        },
        Leaf: object({ kind: { const: "leaf" } }, ["kind"]),
        Branch: object({
          kind: { const: "branch" },
          next: { allOf: [ref("Tree"), { properties: { size: { type: "integer" } } }] },
        }),
      }),
      "Branch",
    );

    // By that rule, and not as a recursive structure: no alternative of the
    // list is read once the two are found to be a choice and fields.
    expect(fieldAt(form, "next").shape).toEqual({
      kind: "unsupported",
      reason: expect.stringMatching(/one of several alternatives \("oneOf"\)/),
    });
    expect(warningsOf(form).map((entry) => entry.path)).toEqual([["next"]]);
  });

  describe("a choice between shapes, with fields stated for it in another place", () => {
    // Not a list of subtypes: nothing in it is the type being read. It is a
    // rule about the value like any other.
    const variant = (tag: string) => object({ kind: { const: tag } }, ["kind"]);
    const choice = { oneOf: [variant("card"), variant("bank")] };
    const reason = {
      type: "object",
      properties: { reason: { type: "string" } },
      required: ["reason"],
    };
    const both =
      /one of several alternatives \("oneOf"\) and is also given "properties" or "required" names of its own in another place/;

    it("is still the choice where it is used, described or not", () => {
      const form = ingest(
        document({
          Payment: choice,
          Order: object({
            payment: { allOf: [ref("Payment")], description: "How it was paid." },
          }),
        }),
        "Order",
      );

      expect(fieldAt(form, "payment")).toMatchObject({
        description: "How it was paid.",
        shape: { kind: "union", discriminator: "kind" },
      });
      expect(warningsOf(form)).toEqual([]);
    });

    // A value that is a card or a bank payment and has a reason besides.
    // The IR holds a union or an object and nothing that is both. Read as
    // the first (a field), the required `reason` was gone, and read as the
    // second (a root) the choice was, neither with a word said.
    it.each([
      ["in a branch", choice, { allOf: [ref("Payment"), reason] }],
      [
        "beside it, as .NET's generators write them",
        choice,
        { allOf: [ref("Payment")], ...reason },
      ],
      ["as names it requires", choice, { allOf: [ref("Payment"), { required: ["kind"] }] }],
      [
        "where the base has fields of its own as well",
        { ...object({ id: { type: "string" } }), ...choice },
        { allOf: [ref("Payment"), reason] },
      ],
    ])("is refused by name, as a field and at the root, %s", (_, Payment, Refund) => {
      const schemas = { Payment, Refund, Order: object({ refund: ref("Refund") }) };
      const order = ingest(document(schemas), "Order");
      const root = fromJsonSchema(document(schemas), { select: "Refund" });

      expect(fieldAt(order, "refund").shape).toEqual({
        kind: "unsupported",
        reason: expect.stringMatching(both),
      });
      expect(warningsOf(order)).toEqual([
        expect.objectContaining({ path: ["refund"], message: expect.stringMatching(both) }),
      ]);
      expect(root.kind).toBe("failed");
      expect(root.diagnostics.map((entry) => entry.message)).toEqual([expect.stringMatching(both)]);
    });
  });

  it("reads a base that only maps its subtypes, as NSwag writes one", () => {
    const form = ingest(
      document({
        Animal: {
          ...object({ kind: { type: "string" }, name: { type: "string", nullable: true } }, [
            "kind",
          ]),
          discriminator: { propertyName: "kind", mapping: { dog: "#/components/schemas/Dog" } },
          "x-abstract": true,
          additionalProperties: false,
        },
        Dog: {
          allOf: [
            ref("Animal"),
            {
              type: "object",
              additionalProperties: false,
              properties: { breed: { type: "string" } },
            },
          ],
        },
      }),
      "Dog",
    );

    expect(
      form.fields.map((field) => [field.path.join("."), field.optional, field.nullable]),
    ).toEqual([
      ["kind", false, false],
      ["name", true, true],
      ["breed", true, false],
    ]);
    expect(warningsOf(form)).toEqual([]);
  });

  it("reads a type that adds to another, as the petstore writes one", () => {
    const form = ingest(
      document({
        NewPet: object({ name: { type: "string" }, tag: { type: "string" } }, ["name"]),
        Pet: {
          allOf: [ref("NewPet"), object({ id: { type: "integer", format: "int64" } }, ["id"])],
        },
      }),
      "Pet",
    );

    expect(form.fields.map((field) => [field.path.join("."), field.optional])).toEqual([
      ["name", false],
      ["tag", true],
      ["id", false],
    ]);
    expect(fieldAt(form, "id").shape).toEqual({ kind: "number", integer: true });
    expect(warningsOf(form)).toEqual([]);
  });

  describe("a use", () => {
    const Status = {
      type: "string",
      enum: ["open", "closed"],
      title: "Status",
      description: "Of the type.",
      default: "open",
      example: "closed",
      readOnly: true,
    };
    const used = (uses: Record<string, unknown>): FormIR =>
      ingest(document({ Status, Ticket: object(uses) }), "Ticket");
    const options = { kind: "enum", options: [{ value: "open" }, { value: "closed" }] };

    it("is the schema it names: everything said of that is said of the use, and the use speaks last", () => {
      const form = used({
        // OpenAPI 3.0's wrapper, with nothing beside it and with something.
        bare: { allOf: [ref("Status")] },
        wrapped: { allOf: [ref("Status")], description: "Of the use.", default: "closed" },
        // Its other way to get a word in, as a branch that states no rule.
        branched: { allOf: [ref("Status"), { description: "Of the use." }] },
        // And the dialects that allow keywords beside a `$ref`. Restating
        // the type adds no rule.
        beside: { $ref: "#/components/schemas/Status", title: "Its Own", type: "string" },
      });

      expect(fieldAt(form, "bare")).toMatchObject({
        label: "Status",
        description: "Of the type.",
        defaultValue: "open",
        examples: ["closed"],
        readOnly: true,
        shape: options,
      });
      expect(fieldAt(form, "wrapped")).toMatchObject({
        description: "Of the use.",
        defaultValue: "closed",
        readOnly: true,
        shape: options,
      });
      expect(fieldAt(form, "branched")).toMatchObject({
        description: "Of the use.",
        defaultValue: "open",
        shape: options,
      });
      expect(fieldAt(form, "beside")).toMatchObject({
        label: "Its Own",
        description: "Of the type.",
        defaultValue: "open",
        shape: options,
      });
      expect(warningsOf(form)).toEqual([]);
    });

    it("is still a use where a rule about the value is written beside it, in either spelling", () => {
      // An identifier the server mints, and two places that take one no
      // longer than ten characters. Narrowed, it is still that identifier:
      // read as a new type it lost its `readOnly`, and a client could send it.
      const Id = {
        type: "string",
        maxLength: 36,
        readOnly: true,
        description: "Minted by the server.",
        default: "none",
        examples: ["a1"],
      };
      const form = ingest(
        document({
          Id,
          Money: { type: "number", minimum: 0, title: "Money", default: 5 },
          Ticket: object({
            beside: { $ref: "#/components/schemas/Id", maxLength: 10 },
            wrapped: { allOf: [ref("Id")], maxLength: 10 },
            price: { $ref: "#/components/schemas/Money", minimum: 1, description: "Of the use." },
            // What the use says of itself is still said last.
            sendable: { allOf: [ref("Id")], maxLength: 10, readOnly: false, default: "mine" },
          }),
        }),
        "Ticket",
      );

      [
        ["beside", "Beside"],
        ["wrapped", "Wrapped"],
      ].forEach(([name = "", label]) => {
        expect(fieldAt(form, name)).toEqual({
          path: [name],
          label,
          optional: true,
          nullable: false,
          description: "Minted by the server.",
          defaultValue: "none",
          examples: ["a1"],
          readOnly: true,
          shape: { kind: "string", max: { value: 10 } },
        });
      });
      expect(fieldAt(form, "price")).toMatchObject({
        label: "Money",
        description: "Of the use.",
        defaultValue: 5,
        shape: { kind: "number", min: { value: 1 } },
      });
      expect(fieldAt(form, "sendable").readOnly).toBeUndefined();
      expect(fieldAt(form, "sendable").defaultValue).toBe("mine");
      expect(warningsOf(form)).toEqual([]);
    });

    describe("with what it says written in branches of their own, as OpenAPI 3.0 has to", () => {
      // 3.0 allows nothing beside a `$ref`, so each word about the use is a
      // branch beside it. Every pair here is one field in two spellings, and
      // is read as one: all but the name it is read under.
      const Id = {
        type: "string",
        maxLength: 36,
        title: "Identifier",
        readOnly: true,
        description: "Minted by the server.",
        default: "none",
        examples: ["a1"],
      };
      const id = { $ref: "#/components/schemas/Id" };
      const read = (uses: Record<string, unknown>): readonly Omit<FieldNode, "path">[] =>
        ingest(document({ Id, Ticket: object(uses) }), "Ticket").fields.map(
          ({ path: _path, ...rest }) => rest,
        );

      it("reads a rule in a branch as the same rule beside the schema", () => {
        const [beside, inBranch] = read({
          beside: { ...id, maxLength: 10 },
          inBranch: { allOf: [id, { maxLength: 10 }] },
        });

        expect(inBranch).toEqual(beside);
        expect(inBranch).toEqual({
          label: "Identifier",
          optional: true,
          nullable: false,
          description: "Minted by the server.",
          defaultValue: "none",
          examples: ["a1"],
          readOnly: true,
          shape: { kind: "string", max: { value: 10 } },
        });
      });

      it("reads further branches that describe it or let it be null the same way", () => {
        const [beside, inBranches, flagged] = read({
          beside: { ...id, maxLength: 10, type: ["string", "null"], description: "Of the use." },
          inBranches: {
            allOf: [id, { maxLength: 10 }, { nullable: true }, { description: "Of the use." }],
          },
          flagged: { allOf: [id], maxLength: 10, nullable: true, description: "Of the use." },
        });

        expect(inBranches).toEqual(beside);
        expect(inBranches).toEqual(flagged);
        expect(inBranches).toMatchObject({
          nullable: true,
          description: "Of the use.",
          defaultValue: "none",
          readOnly: true,
          shape: { kind: "string", max: { value: 10 } },
        });
      });

      it("lets what is written beside win over a branch, and a later branch over an earlier", () => {
        const [later, beside, tighter] = read({
          later: { allOf: [id, { description: "First." }, { description: "Second." }] },
          beside: { allOf: [id, { description: "In a branch." }], description: "Beside." },
          // A rule is not an annotation: stated twice it is both, and neither wins.
          tighter: { allOf: [id, { maxLength: 4 }, { maxLength: 10 }], maxLength: 8 },
        });

        expect(later?.description).toBe("Second.");
        expect(beside?.description).toBe("Beside.");
        expect(tighter?.shape).toEqual({ kind: "string", max: { value: 4 } });
      });

      it("still reads two schemas as several, and takes from neither what describes it", () => {
        const form = ingest(
          document({
            A: { ...object({ a: { type: "string" } }), title: "A", description: "The A." },
            B: { ...object({ b: { type: "string" } }), description: "The B.", readOnly: true },
            Holder: object({ both: { allOf: [ref("A"), ref("B")] } }),
          }),
          "Holder",
        );

        expect(fieldAt(form, "both")).toEqual({
          path: ["both"],
          label: "Both",
          optional: true,
          nullable: false,
          // Who owns the value is no description: one of the two says the
          // server does, and the value is held to both.
          readOnly: true,
          shape: {
            kind: "object",
            fields: [
              expect.objectContaining({ path: ["both", "a"] }),
              expect.objectContaining({ path: ["both", "b"] }),
            ],
          },
        });
      });

      it("still reads a branch that states properties as a type derived from the schema", () => {
        const form = ingest(
          document({
            Animal: {
              ...object({ name: { type: "string" } }, ["name"]),
              title: "Animal",
              description: "Any animal.",
              default: { name: "Unnamed" },
              readOnly: true,
            },
            Kennel: object({
              dog: { allOf: [ref("Animal"), { properties: { breed: { type: "string" } } }] },
              // And an aside beside such a branch does not make it a use.
              cat: {
                allOf: [
                  ref("Animal"),
                  { properties: { lives: { type: "integer" } } },
                  { description: "A cat." },
                ],
              },
            }),
          }),
          "Kennel",
        );

        expect(fieldAt(form, "dog")).toMatchObject({ label: "Dog" });
        expect(fieldAt(form, "dog").description).toBeUndefined();
        expect(fieldAt(form, "dog").defaultValue).toBeUndefined();
        expect(fieldAt(form, "dog").readOnly).toBe(true);
        expect(children(form, "dog")).toEqual(["dog.name", "dog.breed"]);
        expect(fieldAt(form, "cat")).toMatchObject({ label: "Cat", description: "A cat." });
        expect(fieldAt(form, "cat").readOnly).toBe(true);
        expect(children(form, "cat")).toEqual(["cat.name", "cat.lives"]);
      });

      it("reads a schema that is only closed as a use of it, written either way", () => {
        const form = ingest(
          document({
            Address: {
              ...object({ city: { type: "string" } }),
              description: "Where it is.",
              readOnly: true,
            },
            Site: object({
              // Closing a type adds nothing to it: it is still an Address.
              beside: { allOf: [ref("Address")], additionalProperties: false },
              branch: { allOf: [ref("Address"), { additionalProperties: false }] },
              // A schema for further entries says what the object is made of.
              open: { allOf: [ref("Address")], additionalProperties: { type: "string" } },
            }),
          }),
          "Site",
        );

        expect(fieldAt(form, "beside")).toMatchObject({
          description: "Where it is.",
          readOnly: true,
        });
        expect(fieldAt(form, "branch")).toMatchObject({
          description: "Where it is.",
          readOnly: true,
        });
        expect(children(form, "beside")).toEqual(["beside.city"]);
        expect(children(form, "branch")).toEqual(["branch.city"]);
        expect(fieldAt(form, "open").description).toBeUndefined();
      });
    });

    it("keeps what the type says of itself where the use narrows its options, the default included", () => {
      // The default was written for the wider type and is not one of the
      // options left. It is carried as written: whether a field's own rules
      // allow its default is asked where a default is applied
      // (`resource/default-ignored`), and not answered here by dropping it.
      const narrowed = fieldAt(
        used({ narrowed: { $ref: "#/components/schemas/Status", enum: ["closed"] } }),
        "narrowed",
      );

      expect(narrowed).toMatchObject({
        label: "Status",
        description: "Of the type.",
        defaultValue: "open",
        readOnly: true,
        shape: { kind: "enum", options: [{ value: "closed", label: "Closed" }] },
      });
    });

    it("keeps a single schema's readOnly where an object type is derived from it at the use", () => {
      const form = ingest(
        document({
          Audit: {
            ...object({ at: { type: "string" } }),
            title: "Audit Trail",
            description: "Written by the server.",
            readOnly: true,
          },
          Ticket: object({
            audit: { allOf: [ref("Audit")], properties: { by: { type: "string" } } },
          }),
        }),
        "Ticket",
      );

      expect(fieldAt(form, "audit").readOnly).toBe(true);
      // The rest of what describes the base is the base's, as for any derived type.
      expect(fieldAt(form, "audit").label).toBe("Audit");
      expect(fieldAt(form, "audit").description).toBeUndefined();
      expect(children(form, "audit")).toEqual(["audit.at", "audit.by"]);
    });

    it("keeps readOnly from every schema a value is held to, until the place itself says otherwise", () => {
      // True in any schema the value is held to is true of the value. It
      // used to be kept only where one schema was named, so the same
      // identifier held to a second schema was a client's to send.
      const form = ingest(
        document({
          Id: { type: "string", readOnly: true, description: "Minted by the server." },
          Short: { type: "string", maxLength: 40 },
          Open: { type: "string", readOnly: false },
          Audit: { ...object({ at: { type: "string" }, by: { type: "string" } }), readOnly: true },
          Ticket: object({
            two: { allOf: [ref("Id"), ref("Short")] },
            reversed: { allOf: [ref("Short"), ref("Id")] },
            // A schema that spells out the default says nothing against it.
            against: { allOf: [ref("Id"), ref("Open")] },
            required: { allOf: [ref("Audit"), { required: ["by"] }] },
            extended: { allOf: [ref("Audit"), { properties: { note: { type: "string" } } }] },
            // Only what is written at the place turns it off.
            beside: { allOf: [ref("Id"), ref("Short")], readOnly: false },
            inBranch: { allOf: [ref("Id"), ref("Short"), { readOnly: false }] },
          }),
        }),
        "Ticket",
      );

      expect(form.fields.map((field) => [field.path.join("."), field.readOnly])).toEqual([
        ["two", true],
        ["reversed", true],
        ["against", true],
        ["required", true],
        ["extended", true],
        ["beside", undefined],
        ["inBranch", undefined],
      ]);
      // Several schemas are still several: neither one's description is the value's.
      expect(fieldAt(form, "two").description).toBeUndefined();
      expect(fieldAt(form, "two").shape).toEqual({ kind: "string", max: { value: 40 } });
    });
  });

  describe("a property that a derived type states again", () => {
    const Id = {
      type: "string",
      format: "uuid",
      readOnly: true,
      description: "Minted by the server.",
      default: "none",
    };
    const id = { $ref: "#/components/schemas/Id" };
    const minted = { readOnly: true, defaultValue: "none", shape: { kind: "string" } };
    // The field `id` of a Dog that states it one way over an Animal that
    // states it another.
    const restated = (
      inBase: unknown,
      inDerived: unknown,
      others: Record<string, unknown> = {},
    ): FieldNode =>
      fieldAt(
        ingest(
          document({
            Id,
            ...others,
            Animal: object({ id: inBase }),
            Dog: { allOf: [ref("Animal"), object({ id: inDerived })] },
          }),
          "Dog",
        ),
        "id",
      );

    it("holds it to the base's rules, and describes it as the derived type does", () => {
      const form = ingest(
        document({
          Base: object({
            name: { type: "string", maxLength: 5, description: "Of the base.", default: "x" },
            when: { type: "string", format: "date-time", description: "Of the base." },
            tags: { type: "array", items: { type: "string" }, title: "Of The Base" },
            same: { type: "string", description: "Of the base." },
          }),
          Dog: {
            allOf: [
              ref("Base"),
              object({
                name: { description: "The dog's name." },
                when: { type: "string", format: "date-time" },
                tags: { type: "array", items: { type: "string" }, maxItems: 3 },
                // Stated again exactly as it was is stated once.
                same: { description: "Of the base.", type: "string" },
              }),
            ],
          },
        }),
        "Dog",
      );

      expect(fieldAt(form, "name")).toMatchObject({
        description: "The dog's name.",
        shape: { kind: "string", max: { value: 5 } },
      });
      // What the base says to describe its property is said of the base's,
      // and does not stand in for what the derived type did not write.
      expect(fieldAt(form, "name").defaultValue).toBeUndefined();
      expect(fieldAt(form, "when").description).toBeUndefined();
      expect(fieldAt(form, "when").shape).toMatchObject({ kind: "date", time: true });
      expect(fieldAt(form, "tags")).toMatchObject({
        label: "Tags",
        shape: { kind: "array", of: { kind: "string" }, max: { value: 3 } },
      });
      expect(fieldAt(form, "same").description).toBe("Of the base.");
      expect(warningsOf(form)).toEqual([]);
    });

    // The last statement is the use, and a `$ref` there is that type whole.
    // It used to be read as one of several schemas the property is made of,
    // and the identifier came back without its `readOnly` or its default: a
    // field the server owns, for a client to send.
    it.each([
      [
        "the same type again, described",
        id,
        { ...id, description: "The dog's id." },
        "The dog's id.",
      ],
      [
        "the same type again, described the way OpenAPI 3.0 has to",
        id,
        { allOf: [id, { description: "The dog's id." }] },
        "The dog's id.",
      ],
      ["a type, over one the base wrote in place", { type: "string" }, id, "Minted by the server."],
      [
        "a type, over another type",
        { $ref: "#/components/schemas/Name" },
        id,
        "Minted by the server.",
      ],
    ])("reads one stated again as %s as that type, whole", (_, inBase, inDerived, described) => {
      const field = restated(inBase, inDerived, { Name: { type: "string", maxLength: 80 } });

      expect(field).toMatchObject(minted);
      expect(field.description).toBe(described);
    });

    it("takes nothing that describes it from the base's statement, and the base's rules all the same", () => {
      const field = restated(
        {
          type: "string",
          readOnly: false,
          description: "Of the base.",
          default: "b",
          maxLength: 9,
        },
        id,
      );

      expect(field).toMatchObject({
        description: "Minted by the server.",
        defaultValue: "none",
        readOnly: true,
        shape: { kind: "string", format: "uuid", max: { value: 9 } },
      });
    });

    it("keeps readOnly from whichever statement says so, until the derived type itself says otherwise", () => {
      const owned = { type: "string", readOnly: true };
      const Open = { type: "string", readOnly: false };

      expect(restated(owned, { maxLength: 5 }).readOnly).toBe(true);
      // A type named there that spells out the default is not the derived
      // type saying the field is a client's to send.
      expect(restated(owned, { $ref: "#/components/schemas/Open" }, { Open }).readOnly).toBe(true);
      expect(restated(owned, { readOnly: false }).readOnly).toBeUndefined();
      expect(restated(owned, { allOf: [id, { readOnly: false }] }).readOnly).toBeUndefined();
    });

    // What `allOf` means: the value is held to every statement. The reader
    // before this one took the later statement's word alone, so of these
    // only the second, where the derived type is the one that allows null,
    // reads differently from it: stricter.
    it.each([
      ["the base allows null and the derived type does not", ["string", "null"], "string", false],
      ["the derived type allows null and the base does not", "string", ["string", "null"], false],
      ["both allow it", ["string", "null"], ["string", "null"], true],
    ])("lets it be null only if every statement does: %s", (_, inBase, inDerived, nullable) => {
      expect(restated({ type: inBase }, { type: inDerived, maxLength: 3 }).nullable).toBe(nullable);
    });

    it("takes a statement that does not say what kind of value it is as having nothing against null", () => {
      expect(restated({ type: ["string", "null"] }, { maxLength: 3 }).nullable).toBe(true);
      expect(restated({ maxLength: 3 }, { type: ["string", "null"] }).nullable).toBe(true);
      // A named type that is not null is a statement that says so.
      expect(restated({ type: ["string", "null"] }, id).nullable).toBe(false);
    });

    it("takes `nullable: false` written out as a statement against null, whatever else it says", () => {
      const maybe = { type: "string", nullable: true };
      const others = {
        Never: { nullable: false, description: "Never null." },
        Note: { description: "A note." },
      };

      // It says no kind, and is no less a statement: read for the kind
      // alone, it said nothing and the other was taken at its word.
      expect(restated({ nullable: false }, maybe).nullable).toBe(false);
      expect(restated(maybe, { nullable: false }).nullable).toBe(false);
      // Said by a type the statement names, and said beside one that says
      // no kind either.
      expect(restated(ref("Never"), maybe, others).nullable).toBe(false);
      expect(restated({ ...ref("Note"), nullable: false }, maybe, others).nullable).toBe(false);
      expect(restated({ allOf: [ref("Never"), ref("Note")] }, maybe, others).nullable).toBe(false);
      // What a statement writes beside the type it names still decides for
      // that statement, and one that only describes still says nothing.
      expect(restated({ ...ref("Never"), nullable: true }, maybe, others).nullable).toBe(true);
      expect(restated({ ...ref("Note"), description: "This one." }, maybe, others).nullable).toBe(
        true,
      );
    });

    describe("of a type that is a choice", () => {
      const variant = (tag: string, more: Record<string, unknown> = {}) =>
        object({ via: { const: tag }, ...more }, ["via"]);
      const others = {
        Card: variant("card", { pan: { type: "string" } }),
        Bank: variant("bank"),
        Cash: variant("cash"),
        Payment: { oneOf: [ref("Card"), ref("Bank")], discriminator: { propertyName: "via" } },
        // One record that states the choice and fields of its own.
        Method: {
          ...object({ via: { type: "string" } }, ["via"]),
          oneOf: [ref("Card"), ref("Bank")],
        },
      };
      const fields = (field: FieldNode): readonly string[] =>
        field.shape.kind === "object"
          ? field.shape.fields.map((child) => child.path.join("."))
          : [];

      it("reads one that states fields of its own, stated again, as the choice it was", () => {
        // The second statement is the first over again, and names no field
        // the first does not. Taken for fields from another place, a
        // property was refused for being described by the derived type.
        expect(
          restated(ref("Method"), { ...ref("Method"), description: "Again." }, others),
        ).toMatchObject({
          description: "Again.",
          shape: { kind: "union", discriminator: "via" },
        });
        expect(
          restated(ref("Payment"), { ...ref("Payment"), description: "Again." }, others),
        ).toMatchObject({
          description: "Again.",
          shape: { kind: "union", discriminator: "via" },
        });
      });

      it("reads one narrowed to one of its alternatives as that alternative", () => {
        // The base's list says what the place may be and the derived type
        // says which. Held to as a rule beside a Card's fields, the list
        // made the two a choice and fields, and narrowing was refused.
        const narrowed = restated(ref("Payment"), ref("Card"), others);
        const described = restated(
          ref("Payment"),
          { ...ref("Card"), description: "By card." },
          others,
        );

        expect(fields(narrowed)).toEqual(["id.via", "id.pan"]);
        expect(fields(described)).toEqual(["id.via", "id.pan"]);
        expect(described.description).toBe("By card.");
      });

      it("refuses by name one stated again as a type that is none of its alternatives", () => {
        const both = /one of several alternatives \("oneOf"\)/;

        expect(restated(ref("Payment"), ref("Cash"), others).shape).toEqual({
          kind: "unsupported",
          reason: expect.stringMatching(both),
        });
        // Written in place it names no type, so it is none of them either.
        expect(restated(ref("Payment"), variant("card"), others).shape).toEqual({
          kind: "unsupported",
          reason: expect.stringMatching(both),
        });
      });

      it("refuses by name one stated again as another kind of value, in either order", () => {
        // A text names no field, so the rule about a choice beside fields
        // does not see it. Read on, it was a form for a Card or a Bank where
        // the derived type says a text, and nothing said so.
        const kinds = /are objects, and the schema is also held to "type": "string"/;

        expect(restated(ref("Payment"), { type: "string" }, others).shape).toEqual({
          kind: "unsupported",
          reason: expect.stringMatching(kinds),
        });
        expect(restated({ type: "string", maxLength: 5 }, ref("Payment"), others).shape).toEqual({
          kind: "unsupported",
          reason: expect.stringMatching(kinds),
        });
        // An object is what each alternative is, and says nothing against one.
        expect(restated({ type: "object" }, ref("Payment"), others).shape).toMatchObject({
          kind: "union",
          discriminator: "via",
        });
      });
    });

    it("reads the same of two branches that are peers, in either order", () => {
      const peers = (first: unknown, second: unknown): FieldNode =>
        fieldAt(ingest({ allOf: [object({ s: first }), object({ s: second })] }), "s");
      const maybe = { type: ["string", "null"] };
      const text = { type: "string", maxLength: 3 };

      expect(peers(maybe, text)).toMatchObject({ nullable: false, shape: { max: { value: 3 } } });
      expect(peers(text, maybe)).toMatchObject({ nullable: false, shape: { max: { value: 3 } } });
      expect(peers(maybe, { ...maybe, maxLength: 3 }).nullable).toBe(true);
    });
  });
});

describe("a format stated more than once", () => {
  const stated = (first: object, second: object): FieldNode["shape"] =>
    fieldAt(ingest({ allOf: [object({ a: first }), object({ a: second })] }), "a").shape;

  it("keeps the one that holds a value to something, and otherwise the last, which is a note", () => {
    const form = ingest({
      ...object({ count: { allOf: [{ $ref: "#/$defs/Count" }], format: "int64" } }),
      $defs: { Count: { type: "integer", format: "int32", minimum: 0 } },
    });

    // A wider number where the type is used, which is a note beside a note.
    expect(fieldAt(form, "count").shape).toEqual({
      kind: "number",
      integer: true,
      min: { value: 0 },
    });
    expect(form.diagnostics.filter((entry) => entry.severity === "warning")).toEqual([]);
    expect(
      stated({ type: "integer", format: "int32" }, { type: "integer", format: "int64" }),
    ).toEqual({ kind: "number", integer: true });
    // Two spellings of one format are one format.
    expect(stated({ type: "string", format: "email" }, { format: "idn-email" })).toEqual({
      kind: "string",
      format: "email",
    });
    // A format that only picks a control does not take a checked one away.
    expect(stated({ type: "string", format: "email" }, { format: "password" })).toEqual({
      kind: "string",
      format: "email",
    });
  });

  describe("where each holds a value to something, and not the same thing", () => {
    const shapes = (uses: Record<string, unknown>): readonly FieldNode["shape"][] =>
      ingest({
        ...object(uses),
        $defs: {
          Stamp: { type: "string", format: "date-time" },
          Mail: { type: "string", format: "email" },
        },
      }).fields.map((field) => field.shape);
    const Stamp = { $ref: "#/$defs/Stamp" };
    const Mail = { $ref: "#/$defs/Mail" };
    const day = { kind: "date", time: false, encoding: "iso-string" };

    it("takes the one the place of use states, which says what this use is", () => {
      expect(
        shapes({
          beside: { $ref: "#/$defs/Stamp", format: "date" },
          wrapped: { allOf: [Stamp], format: "date" },
          // And of several schemas that differ, it is what settles them.
          settled: { allOf: [Stamp, Mail], format: "date" },
          other: { allOf: [Mail], format: "uuid" },
          // Written in a branch of its own, as OpenAPI 3.0 has to write it,
          // it is the use speaking all the same.
          inBranch: { allOf: [Stamp, { format: "date" }] },
          // Beside wins over a branch, and a later branch over an earlier.
          both: { allOf: [Mail, { format: "uuid" }], format: "date" },
          later: { allOf: [Mail, { format: "uuid" }, { format: "date" }] },
        }),
      ).toEqual([day, day, day, { kind: "string", format: "uuid" }, day, day, day]);
      // The later of two statements of one property is the use of it.
      expect(stated({ type: "string", format: "date-time" }, { format: "date" })).toEqual(day);
    });

    it("refuses two schemas that differ where no use says which: no text is both", () => {
      shapes({
        schemas: { allOf: [Mail, Stamp] },
        // A note at the use settles nothing.
        noted: { allOf: [Mail, Stamp], format: "password" },
      }).forEach((shape) => {
        expect(shape.kind === "unsupported" && shape.reason).toContain(
          '"format" for it more than once, differently',
        );
      });
      // And a note takes no rule away either, beside or in a branch.
      expect(
        shapes({
          beside: { allOf: [Mail], format: "password" },
          inBranch: { allOf: [Mail, { format: "password" }] },
        }),
      ).toEqual([
        { kind: "string", format: "email" },
        { kind: "string", format: "email" },
      ]);
    });
  });
});

describe("unions", () => {
  const variant = (tag: string, extra: string) =>
    object({ kind: { const: tag }, [extra]: { type: "string" } }, ["kind"]);

  it("finds the discriminator when every branch pins the same property", () => {
    const form = ingest(
      object({ pay: { oneOf: [variant("card", "pan"), variant("bank", "iban")] } }),
    );

    expect(fieldAt(form, "pay").shape).toMatchObject({
      kind: "union",
      discriminator: "kind",
      variants: [{ kind: "object" }, { kind: "object" }],
    });
  });

  it("honors an OpenAPI discriminator", () => {
    const form = ingest(
      object({
        pay: {
          oneOf: [variant("card", "pan"), variant("bank", "iban")],
          discriminator: { propertyName: "kind" },
        },
      }),
    );

    expect(fieldAt(form, "pay").shape).toMatchObject({ discriminator: "kind" });
  });

  describe("at the root, beside its properties", () => {
    const said = (document: object) => {
      const outcome = fromJsonSchema(document, { name: "Payment" });

      return {
        fields:
          outcome.kind === "ok" ? outcome.value.fields.map((field) => field.path.join(".")) : [],
        passedOver: outcome.diagnostics.filter(({ code }) => code === "schema/unsupported-node"),
      };
    };
    const root = object({ id: { type: "string", minLength: 1 } });
    const alternatives = [variant("card", "pan"), variant("bank", "iban")];

    it.each(["oneOf", "anyOf"])("says that a %s is not generated, and what is", (keyword) => {
      const { fields, passedOver } = said({ ...root, [keyword]: alternatives });

      expect(fields).toEqual(["id"]);
      expect(passedOver).toEqual([
        {
          severity: "warning",
          code: "schema/unsupported-node",
          message: `Not generated: the alternatives the schema lists at its root ("${keyword}"). What is generated is the "properties" beside them, and a value that fits none of the alternatives is accepted. To have the choice generated, put it in a property of its own.`,
        },
      ]);
    });

    it("says it of alternatives that only name what is required, and of a root with no properties", () => {
      expect(
        said({ ...root, oneOf: [{ required: ["id"] }, { required: ["other"] }] }).passedOver,
      ).toHaveLength(1);

      const bare = said({ type: "object", oneOf: alternatives });

      expect(bare.fields).toEqual([]);
      expect(bare.passedOver[0]?.message).toContain("so there are no fields.");
    });

    it("says nothing of a list of one, which is read, or of an empty list", () => {
      const one = said({ ...root, oneOf: [variant("card", "pan")] });

      expect([...one.fields].sort()).toEqual(["id", "kind", "pan"]);
      expect(one.passedOver).toEqual([]);
      expect(said({ ...root, oneOf: [] }).passedOver).toEqual([]);
    });
  });

  describe("below the root, where a part of the schema has no place in the union", () => {
    const passedOver = (pay: object, $defs: object = {}) =>
      ingest({ ...object({ pay }), $defs }).diagnostics.filter(
        ({ code }) => code === "schema/unsupported-node",
      );
    const alternatives = [variant("card", "pan"), variant("bank", "iban")];

    it.each(["oneOf", "anyOf"])("names the properties stated beside a %s", (keyword) => {
      expect(
        passedOver({
          ...object({ note: { type: "string" }, kind: { type: "string" } }, ["note", "kind"]),
          [keyword]: alternatives,
        }),
      ).toEqual([
        {
          severity: "warning",
          code: "schema/unsupported-node",
          path: ["pay"],
          message:
            'Not generated: what the schema says of "note" beside its alternatives (oneOf/anyOf), in "properties" or "required" of its own. Only what each alternative says is generated. To have it generated, state it in every alternative.',
        },
      ]);
    });

    it("names one an alternative states another way, and one only the schema requires", () => {
      const said = passedOver({
        ...object({ pan: { type: "string", maxLength: 4 } }, ["iban"]),
        oneOf: alternatives,
      });

      expect(said).toHaveLength(1);
      expect(said[0]?.message).toContain('says of "pan", "iban" beside');
    });

    it("says nothing where every alternative says the same, itself or by what it is made of", () => {
      const Named = object({ name: { type: "string" } }, ["name"]);
      const named = (alternative: object) => ({
        allOf: [{ $ref: "#/$defs/Named" }, alternative],
      });

      expect(passedOver({ ...Named, oneOf: alternatives.map(named) }, { Named })).toEqual([]);
      expect(passedOver({ type: "object", oneOf: alternatives })).toEqual([]);
    });

    it("says that an alternative's own alternatives are not generated, and of which", () => {
      const said = passedOver({
        oneOf: [
          { ...variant("card", "pan"), anyOf: [variant("a", "x"), variant("b", "y")] },
          variant("bank", "iban"),
        ],
      });

      expect(said).toHaveLength(1);
      expect(said[0]).toMatchObject({ severity: "warning", path: ["pay"] });
      expect(said[0]?.message).toContain(
        'the alternatives ("anyOf") listed inside the alternative whose "kind" is "card"',
      );
    });
  });

  it("degrades alternatives with nothing to choose between them", () => {
    const form = ingest(object({ value: { anyOf: [{ type: "string" }, { type: "number" }] } }));

    expect(fieldAt(form, "value").shape.kind).toBe("unsupported");
  });

  describe("that are some words or a list", () => {
    // No property says which: the value does, by being a list or not. That is
    // enough for a form to offer the choice, and is the one such case read.
    const roles = { type: "array", title: "Named roles", minItems: 1, items: { type: "string" } };
    const words = { enum: ["anyone", "signed-in"] };

    it("reads them as a union of the options and the list, with what each was called", () => {
      const form = ingest(object({ read: { anyOf: [words, roles] } }));

      expect(fieldAt(form, "read").shape).toEqual({
        kind: "union",
        variants: [
          {
            kind: "enum",
            options: [
              { value: "anyone", label: "Anyone" },
              { value: "signed-in", label: "Signed In" },
            ],
          },
          { kind: "array", of: { kind: "string" }, min: { value: 1 } },
        ],
        labels: [undefined, "Named roles"],
      });
    });

    it("states no labels where no alternative has a title", () => {
      const form = ingest(
        object({
          read: { oneOf: [{ const: "anyone" }, { type: "array", items: { type: "string" } }] },
        }),
      );

      expect(fieldAt(form, "read").shape).toEqual({
        kind: "union",
        variants: [
          { kind: "enum", options: [{ value: "anyone", label: "Anyone" }] },
          { kind: "array", of: { kind: "string" } },
        ],
      });
    });

    it("addresses the list's rows under the field itself", () => {
      const form = ingest(
        object({
          read: {
            anyOf: [words, { type: "array", items: object({ role: { type: "string" } }) }],
          },
        }),
      );
      const shape = fieldAt(form, "read").shape;
      const list = shape.kind === "union" ? shape.variants[1] : undefined;

      expect(list).toMatchObject({
        kind: "array",
        of: { kind: "object", fields: [{ path: ["read", "*", "role"] }] },
      });
    });

    it.each([
      ["two lists", [words, roles, roles]],
      ["free text beside the list", [{ type: "string" }, roles]],
      ["a list of positions", [words, { type: "array", prefixItems: [{ type: "string" }] }]],
      ["options that are true and false, which is a switch", [{ enum: [true, false] }, roles]],
      ["a branch that is both options and a list", [{ ...roles, enum: [["a"]] }, words]],
    ])("leaves %s unread, and says so", (_, alternatives) => {
      const outcome = fromJsonSchema(object({ read: { anyOf: alternatives } }), { name: "Share" });
      const form = outcome.kind === "ok" ? outcome.value : undefined;

      expect(form === undefined ? undefined : fieldAt(form, "read").shape.kind).toBe("unsupported");
      expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
        "schema/unsupported-node",
      );
    });

    it("leaves them unread where a type stated beside them refuses one", () => {
      const form = ingest(object({ read: { type: "string", anyOf: [words, roles] } }));

      expect(fieldAt(form, "read").shape.kind).toBe("unsupported");
    });
  });

  describe("whose variants take the tag from a base and narrow it", () => {
    // The base says the tag is text, and each variant says which text. The
    // variant's own statement is then `allOf: [base's, { const }]`, and a tag
    // read off it as it is written has no `const` to find.
    const ShapeBase = object({ type: { type: "string" }, id: { type: "string" } }, ["type"]);
    const narrowing = (tag: string, extra: string) =>
      object({ type: { const: tag }, [extra]: { type: "number" } });
    const base = { $ref: "#/components/schemas/ShapeBase" };
    const shapes = (
      variants: Readonly<Record<"Circle" | "Square", unknown>>,
      site: object = {},
    ): FieldNode["shape"] =>
      fieldAt(
        ingest(
          {
            components: {
              schemas: {
                ShapeBase,
                ...variants,
                Drawing: object({
                  shape: {
                    oneOf: [
                      { $ref: "#/components/schemas/Circle" },
                      { $ref: "#/components/schemas/Square" },
                    ],
                    ...site,
                  },
                }),
              },
            },
          },
          "Drawing",
        ),
        "shape",
      ).shape;
    const tagged = {
      kind: "union",
      discriminator: "type",
      variants: [
        {
          kind: "object",
          fields: [
            { path: ["shape", "type"], shape: { kind: "enum", options: [{ value: "circle" }] } },
            { path: ["shape", "id"] },
            { path: ["shape", "radius"] },
          ],
        },
        {
          kind: "object",
          fields: [
            { path: ["shape", "type"], shape: { kind: "enum", options: [{ value: "square" }] } },
            { path: ["shape", "id"] },
            { path: ["shape", "side"] },
          ],
        },
      ],
    };
    const inBranches = {
      Circle: { allOf: [base, narrowing("circle", "radius")] },
      Square: { allOf: [base, narrowing("square", "side")] },
    };

    it("finds the tag where each variant is the base and more, in two branches", () => {
      expect(shapes(inBranches)).toMatchObject(tagged);
    });

    it("finds it where the rest is written beside the one branch, as .NET's generators write it", () => {
      expect(
        shapes({
          Circle: { allOf: [base], ...narrowing("circle", "radius") },
          Square: { allOf: [base], ...narrowing("square", "side") },
        }),
      ).toMatchObject(tagged);
    });

    it("finds it where the union names the tag itself", () => {
      expect(shapes(inBranches, { discriminator: { propertyName: "type" } })).toMatchObject(tagged);
    });
  });
});

describe("a document that is large, or deep", () => {
  const texts = (prefix: string, count: number): Record<string, unknown> =>
    Object.fromEntries(
      Array.from({ length: count }, (_, at) => [`${prefix}${at}`, { type: "string" }]),
    );
  // Each type derived from the one before, with some properties more.
  const chain = (levels: number, each: number) => ({
    $defs: Object.fromEntries(
      Array.from({ length: levels + 1 }, (_, level) => [
        `T${level}`,
        level === 0
          ? { type: "object", properties: texts("p0_", each) }
          : {
              allOf: [
                { $ref: `#/$defs/T${level - 1}` },
                { type: "object", properties: texts(`p${level}_`, each) },
              ],
            },
      ]),
    ),
  });

  // The budgets are many times what these reads take (some tens of
  // milliseconds, and a little over a hundred for the second), so that a
  // loaded machine does not fail them, and a small part of what the same
  // documents took when each name was looked for in each list of names:
  // seconds for the first, and longer for the second.
  it("joins five thousand properties, all of them required, with ten more in time that grows with their number", () => {
    const names = Object.keys(texts("p", 5000));
    const start = performance.now();
    const form = ingest({
      allOf: [
        { $ref: "#/$defs/Wide" },
        { type: "object", properties: texts("q", 10), required: [...names, "q0"] },
      ],
      $defs: { Wide: { type: "object", properties: texts("p", 5000), required: names } },
    });
    const took = performance.now() - start;

    expect(form.fields).toHaveLength(5010);
    expect(form.fields.filter((field) => !field.optional)).toHaveLength(5001);
    expect(took).toBeLessThan(1500);
  });

  it("reads a type sixty types deep, of fifty properties each, the same way", () => {
    const start = performance.now();
    const form = ingest(chain(60, 50), "T60");
    const took = performance.now() - start;

    expect(form.fields).toHaveLength(61 * 50);
    expect(took).toBeLessThan(4000);
  });

  it("reads a chain of types as deep as references are followed, and refuses a deeper one by name", () => {
    // Deep enough, a document ran the process out of stack, which is thrown
    // from wherever it happens and not returned. So there is a depth past
    // which no reference is followed, and it is said which reference that is.
    const read = (levels: number) => fromJsonSchema(chain(levels, 1), { select: `T${levels}` });
    const deepest = read(255);
    const deeper = read(256);
    const deep = read(1000);

    expect(deepest.kind === "ok" && deepest.value.fields).toHaveLength(256);
    [deeper, deep].forEach((outcome) => {
      expect(outcome.kind).toBe("failed");
      expect(outcome.diagnostics.map((entry) => entry.message)).toEqual([
        expect.stringMatching(
          /^The schema could not be read: \$ref "#\/\$defs\/T\d+" is 256 levels deep/,
        ),
      ]);
    });
  });

  // Types that hold the one before: `within` says how, given the reference.
  const held = (levels: number, within: (next: unknown) => unknown) => ({
    $defs: Object.fromEntries(
      Array.from({ length: levels + 1 }, (_, level) => [
        `N${level}`,
        level === 0
          ? { type: "string" }
          : { type: "object", properties: { a: within({ $ref: `#/$defs/N${level - 1}` }) } },
      ]),
    ),
  });
  const refusals = (document: unknown, select: string) =>
    ingest(document, select).diagnostics.filter((entry) => entry.severity === "warning");

  it("refuses a field more objects deep than that, and reads the ones above it", () => {
    // Going into a property is a level as following a reference is, so an
    // object held in an object through a reference is two.
    const warnings = refusals(
      held(400, (next) => next),
      "N400",
    );

    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toMatch(/is 256 levels deep/);
    expect(warnings[0]?.path).toHaveLength(128);
  });

  it("counts the levels written in place between two references with them", () => {
    // An object, a list and its rows written in place between one reference
    // and the next: five levels to a type. With the references alone
    // counted, two hundred such types ran a first read out of stack, under
    // the limit, where this many levels of anything else are refused by name.
    const inPlace = (next: unknown) => ({
      type: "object",
      properties: { b: { type: "array", items: { type: "object", properties: { c: next } } } },
    });

    expect(refusals(held(51, inPlace), "N51")).toEqual([]);
    [52, 300].forEach((levels) => {
      const warnings = refusals(held(levels, inPlace), `N${levels}`);

      expect(warnings.map((entry) => entry.message)).toEqual([
        expect.stringMatching(/is 256 levels deep/),
      ]);
      // `a.b.*.c`, fifty-one times over, and `a.b.*.c` once more.
      expect(warnings[0]?.path).toHaveLength(51 * 4 + 4);
    });
  });

  it("joins the schemas of an allOf that names thousands of them in time that grows with their number", () => {
    // Asked which statements of `properties` differ by comparing each with
    // every other, eight thousand of them took seconds. The budget is many
    // times what the read takes now, as the ones above are.
    const count = 8000;
    const start = performance.now();
    const form = ingest({
      allOf: Array.from({ length: count }, (_, at) => ({ $ref: `#/$defs/S${at}` })),
      $defs: Object.fromEntries(
        Array.from({ length: count }, (_, at) => [
          `S${at}`,
          { type: "object", properties: { [`p${at}`]: { type: "string" } }, required: [`p${at}`] },
        ]),
      ),
    });
    const took = performance.now() - start;

    expect(form.fields).toHaveLength(count);
    expect(took).toBeLessThan(1500);
  });
});

describe("what cannot be represented", () => {
  const form = ingest(
    object({
      record: { type: "object", additionalProperties: { type: "string" } },
      tuple: { type: "array", prefixItems: [{ type: "string" }, { type: "number" }] },
      anything: {},
      external: { $ref: "other.json#/Thing" },
      "dotted.key": { type: "string" },
      "0": { type: "string" },
    }),
  );

  it("keeps every such field as an unsupported node", () => {
    // Six properties in, six fields out: a field missing from the form would
    // be a field missing from what gets submitted.
    expect(form.fields).toHaveLength(6);
    expect(form.fields.every((field) => field.shape.kind === "unsupported")).toBe(true);
  });

  it("raises one diagnostic per field, at that field's path", () => {
    const paths = form.diagnostics
      .filter((entry) => entry.severity === "warning")
      .map((entry) => entry.path?.join("/"));

    expect(paths.sort()).toEqual(["0", "anything", "dotted.key", "external", "record", "tuple"]);
  });
});

describe("what JavaScript would not take as written", () => {
  // `JSON.parse` and not a literal: a literal with this key has no such
  // property, which is the very thing under test.
  const named = JSON.parse(
    '{ "type": "object", "properties": { "__proto__": { "type": "string" }, "kept": { "type": "string" } } }',
  ) as unknown;

  it("drops a pattern that is no JavaScript pattern, says so, and keeps the field's other rules", () => {
    // Each is a pattern in some language, and none of them in JavaScript.
    ["(?i)^a", "(?P<name>a)", "a++", "["].forEach((pattern) => {
      const form = ingest(object({ code: { type: "string", minLength: 2, pattern } }));
      const warnings = form.diagnostics.filter((entry) => entry.severity === "warning");

      expect(fieldAt(form, "code").shape).toEqual({ kind: "string", min: { value: 2 } });
      expect(warnings.map((entry) => entry.path?.join("/"))).toEqual(["code"]);
      expect(warnings[0]?.message).toContain(JSON.stringify(pattern));
      expect(warnings[0]?.message).toContain("nothing generated checks it");
    });
  });

  it("carries a pattern JavaScript does read, with no word said", () => {
    const form = ingest(
      object({ code: { type: "string", minLength: 2, pattern: "^(?<area>[A-Z]{2})/\\d+$" } }),
    );

    expect(fieldAt(form, "code").shape).toEqual({
      kind: "string",
      min: { value: 2 },
      pattern: { value: "^(?<area>[A-Z]{2})/\\d+$" },
    });
    expect(form.diagnostics.filter((entry) => entry.severity === "warning")).toEqual([]);
  });

  it("refuses a property called __proto__ by name, and reads the ones beside it", () => {
    const form = ingest(named);
    const warnings = form.diagnostics.filter((entry) => entry.severity === "warning");

    expect(form.fields.map((field) => field.path.join("."))).toEqual(["__proto__", "kept"]);
    expect(fieldAt(form, "__proto__").shape.kind).toBe("unsupported");
    expect(fieldAt(form, "kept").shape).toEqual({ kind: "string" });
    expect(warnings.map((entry) => entry.path?.join("/"))).toEqual(["__proto__"]);
    expect(warnings[0]?.message).toContain('the property name "__proto__"');
  });

  it("refuses by name a property called what every object already has", () => {
    // Asked of the runtime here too, so the test covers a name an engine adds.
    const inherited = Object.getOwnPropertyNames(Object.prototype).filter(
      (name) => name !== "__proto__",
    );
    const form = ingest(
      object({
        ...Object.fromEntries(inherited.map((name) => [name, { type: "string" }])),
        kept: { type: "string" },
        nested: object({ toString: { type: "string" }, kept: { type: "string" } }),
      }),
    );
    const warnings = form.diagnostics.filter((entry) => entry.severity === "warning");
    const nested = fieldAt(form, "nested").shape;

    expect(inherited).toEqual(expect.arrayContaining(["constructor", "toString", "valueOf"]));
    inherited.forEach((name) => expect(fieldAt(form, name).shape.kind).toBe("unsupported"));
    expect(fieldAt(form, "kept").shape).toEqual({ kind: "string" });
    expect(nested.kind === "object" && nested.fields.map((field) => field.shape.kind)).toEqual([
      "unsupported",
      "string",
    ]);
    expect(warnings.map((entry) => entry.path?.join("/"))).toEqual([
      ...inherited,
      "nested/toString",
    ]);
    expect(warnings[0]?.message).toContain(`the property name "${inherited[0]}"`);
    expect(warnings[0]?.message).toContain("every JavaScript object already has");
    // What becomes of a value sent under the name is said too. That it is
    // true is held where the validator is written: `@formationjs/schema-zod`
    // parses a body with and without such a property.
    expect(warnings[0]?.message).toContain("takes whatever is sent under it as it is");
    expect(warnings[0]?.message).toContain("holds nothing under it where nothing is sent");
  });

  it("says of __proto__ that what is sent under it is dropped", () => {
    const warnings = ingest(named).diagnostics.filter((entry) => entry.severity === "warning");

    expect(warnings[0]?.message).toContain("drops whatever is sent under it");
  });
});

describe("a bound that is not one", () => {
  const warningsOf = (form: FormIR) =>
    form.diagnostics.filter((entry) => entry.severity === "warning");

  it("drops a length that is no count, says so, and keeps the bound beside it", () => {
    // A fraction, a negative, one past what a double holds exactly, and text.
    [2.5, -1, 1e21, "3"].forEach((length) => {
      const least = ingest(object({ a: { type: "string", minLength: length, maxLength: 9 } }));
      const most = ingest(object({ a: { type: "string", minLength: 1, maxLength: length } }));

      expect(fieldAt(least, "a").shape).toEqual({ kind: "string", max: { value: 9 } });
      expect(fieldAt(most, "a").shape).toEqual({ kind: "string", min: { value: 1 } });
      expect(warningsOf(least).map((entry) => entry.path?.join("/"))).toEqual(["a"]);
      expect(warningsOf(least)[0]?.message).toContain(
        `The minLength of ${typeof length === "number" ? String(length) : JSON.stringify(length)} is not a count`,
      );
      expect(warningsOf(most)[0]?.message).toContain("The maxLength of ");
      expect(warningsOf(most)[0]?.message).toContain("nothing generated checks it");
    });
  });

  it("drops a number of items that is no count, the same way", () => {
    [1.5, -1, 1e21].forEach((count) => {
      const least = ingest(
        object({ a: { type: "array", items: { type: "string" }, minItems: count, maxItems: 4 } }),
      );
      const most = ingest(
        object({ a: { type: "array", items: { type: "string" }, minItems: 0, maxItems: count } }),
      );

      expect(fieldAt(least, "a").shape).toEqual({
        kind: "array",
        of: { kind: "string" },
        max: { value: 4 },
      });
      expect(fieldAt(most, "a").shape).toEqual({
        kind: "array",
        of: { kind: "string" },
        min: { value: 0 },
      });
      expect(warningsOf(least)[0]?.message).toContain(`The minItems of ${count} is not a count`);
      expect(warningsOf(most)[0]?.message).toContain(`The maxItems of ${count} is not a count`);
    });
  });

  it("carries a count that is one, zero and a whole number written as a decimal included", () => {
    const form = ingest(
      object({
        a: { type: "string", minLength: 0, maxLength: 4.0 },
        b: { type: "array", items: { type: "string" }, minItems: 0, maxItems: 9007199254740991 },
      }),
    );

    expect(fieldAt(form, "a").shape).toEqual({
      kind: "string",
      min: { value: 0 },
      max: { value: 4 },
    });
    expect(fieldAt(form, "b").shape).toMatchObject({
      min: { value: 0 },
      max: { value: 9007199254740991 },
    });
    expect(warningsOf(form)).toEqual([]);
  });

  it("says so of a step that is not above zero, and of a limit that is not a number", () => {
    const form = ingest(
      object({
        zero: { type: "number", multipleOf: 0 },
        negative: { type: "number", multipleOf: -2, minimum: 1 },
        // `1e999` in a document is read by JSON as infinity.
        endless: { type: "integer", minimum: 0, maximum: JSON.parse("1e999") as number },
        worded: { type: "number", minimum: "1", exclusiveMaximum: "9" },
        // Draft-04's flags are a spelling and not a failed number.
        flagged: { type: "number", minimum: 1, exclusiveMinimum: true, exclusiveMaximum: false },
      }),
    );
    const warnings = warningsOf(form);

    expect(fieldAt(form, "zero").shape).toEqual({ kind: "number", integer: false });
    expect(fieldAt(form, "negative").shape).toEqual({
      kind: "number",
      integer: false,
      min: { value: 1 },
    });
    expect(fieldAt(form, "endless").shape).toEqual({
      kind: "number",
      integer: true,
      min: { value: 0 },
    });
    expect(fieldAt(form, "worded").shape).toEqual({ kind: "number", integer: false });
    expect(fieldAt(form, "flagged").shape).toEqual({
      kind: "number",
      integer: false,
      min: { value: 1, exclusive: true },
    });
    expect(warnings.map((entry) => entry.path?.join("/"))).toEqual([
      "zero",
      "negative",
      "endless",
      "worded",
      "worded",
    ]);
    expect(warnings.map((entry) => entry.message.split(" is not ")[0])).toEqual([
      "The multipleOf of 0",
      "The multipleOf of -2",
      "The maximum of Infinity",
      'The minimum of "1"',
      'The exclusiveMaximum of "9"',
    ]);
    expect(warnings.every((entry) => entry.message.includes("nothing generated checks it"))).toBe(
      true,
    );
  });

  it("does not take a usable bound with it where the two are stated in different places", () => {
    const form = ingest(
      object({
        text: { allOf: [{ type: "string", maxLength: 5 }, { maxLength: -1 }] },
        // The other way round too: which place states it makes no difference.
        list: {
          allOf: [{ minItems: 1.5 }, { type: "array", items: { type: "string" } }],
          minItems: 2,
        },
        number: { allOf: [{ type: "number", maximum: "10" }, { maximum: 5 }] },
      }),
    );
    const short = ingest({
      ...object({ beside: { $ref: "#/$defs/Short", maxLength: "9" } }),
      $defs: { Short: { type: "string", maxLength: 4 } },
    });

    expect(fieldAt(form, "text").shape).toEqual({ kind: "string", max: { value: 5 } });
    expect(fieldAt(form, "list").shape).toEqual({
      kind: "array",
      of: { kind: "string" },
      min: { value: 2 },
    });
    expect(fieldAt(form, "number").shape).toEqual({
      kind: "number",
      integer: false,
      max: { value: 5 },
    });
    expect(fieldAt(short, "beside").shape).toEqual({ kind: "string", max: { value: 4 } });
    // Said as it is where it stands alone, and once.
    expect(
      [...warningsOf(form), ...warningsOf(short)].map((entry) => [
        entry.path?.join("/"),
        entry.message.split(", so nothing")[0],
      ]),
    ).toEqual([
      ["text", "The maxLength of -1 is not a count (a whole number from 0 to 9007199254740991)"],
      ["list", "The minItems of 1.5 is not a count (a whole number from 0 to 9007199254740991)"],
      ["number", 'The maximum of "10" is not a number a bound can be'],
      ["beside", 'The maxLength of "9" is not a count (a whole number from 0 to 9007199254740991)'],
    ]);
  });
});

describe("a least and a most with nothing between them", () => {
  const warningsOf = (form: FormIR) =>
    form.diagnostics.filter((entry) => entry.severity === "warning");

  it("is said, since the field is one no value satisfies", () => {
    const form = ingest(
      object({
        text: { type: "string", minLength: 5, maxLength: 3 },
        list: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 2 },
        number: { type: "number", minimum: 10, maximum: 1 },
        // Equal bounds leave one value, unless either of them excludes it.
        open: { type: "integer", exclusiveMinimum: 5, maximum: 5 },
        // And it is as true of two places as of one.
        parts: { allOf: [{ type: "string", minLength: 5 }, { maxLength: 3 }] },
      }),
    );

    expect(warningsOf(form).map((entry) => [entry.path?.join("/"), entry.code])).toEqual([
      ["text", "schema/dialect-approximated"],
      ["list", "schema/dialect-approximated"],
      ["number", "schema/dialect-approximated"],
      ["open", "schema/dialect-approximated"],
      ["parts", "schema/dialect-approximated"],
    ]);
    expect(warningsOf(form).map((entry) => entry.message.split(", which is")[0])).toEqual([
      "No text is both at least 5 characters long and at most 3",
      "No list is both at least 4 items long and at most 2",
      "No number is both at least 10 and at most 1",
      "No number is both more than 5 and at most 5",
      "No text is both at least 5 characters long and at most 3",
    ]);
    // The rules are carried as they are written: it is the author's to say
    // which of the two is wrong.
    expect(fieldAt(form, "text").shape).toEqual({
      kind: "string",
      min: { value: 5 },
      max: { value: 3 },
    });
  });

  it("is not said of bounds that leave a value, one value included", () => {
    const form = ingest(
      object({
        text: { type: "string", minLength: 3, maxLength: 3 },
        list: { type: "array", items: { type: "string" }, minItems: 0, maxItems: 0 },
        number: { type: "number", minimum: 5, maximum: 5 },
        open: { type: "number", exclusiveMinimum: 5, exclusiveMaximum: 6 },
      }),
    );

    expect(warningsOf(form)).toEqual([]);
  });
});

describe("rules nothing generated keeps", () => {
  const warningsOf = (form: FormIR) =>
    form.diagnostics.filter((entry) => entry.severity === "warning");

  it("says each one once, at the field that states it", () => {
    const form = ingest({
      ...object({
        tags: {
          type: "array",
          items: { type: "string", not: { const: "" } },
          uniqueItems: true,
          contains: { const: "a" },
        },
        size: { type: "integer", not: { const: 0 } },
        address: {
          ...object({ street: { type: "string" }, city: { type: "string" } }),
          minProperties: 1,
          maxProperties: 2,
          dependentRequired: { street: ["city"] },
          dependentSchemas: { city: { required: ["street"] } },
          dependencies: { city: ["street"] },
          propertyNames: { pattern: "^[a-z]+$" },
          patternProperties: { "^x-": { type: "string" } },
        },
      }),
      if: { required: ["size"] },
      then: { required: ["tags"] },
    });
    const warnings = warningsOf(form);

    expect(warnings.map((entry) => [entry.path?.join("/"), entry.message.split('"')[1]])).toEqual([
      [undefined, "if"],
      ["tags", "uniqueItems"],
      ["tags", "contains"],
      ["tags/*", "not"],
      ["size", "not"],
      ["address", "minProperties"],
      ["address", "maxProperties"],
      ["address", "dependentRequired"],
      ["address", "dependentSchemas"],
      ["address", "dependencies"],
      ["address", "propertyNames"],
      ["address", "patternProperties"],
    ]);
    expect(
      warnings.every(
        (entry) =>
          entry.code === "schema/dialect-approximated" &&
          entry.message.includes("is a rule nothing generated checks"),
      ),
    ).toBe(true);
    // The field is still read: what is lost is the one rule, and it is named.
    expect(fieldAt(form, "tags").shape).toEqual({ kind: "array", of: { kind: "string" } });
  });

  it("says nothing of a spelling that states no rule, or of what only describes", () => {
    const form = ingest({
      ...object({
        tags: { type: "array", items: { type: "string" }, uniqueItems: false },
        address: {
          ...object({ street: { type: "string" } }),
          minProperties: 0,
          dependentRequired: {},
          dependentSchemas: {},
          dependencies: {},
          propertyNames: {},
          patternProperties: {},
          additionalProperties: false,
        },
        // A keyword that speaks of lists says nothing of a text.
        name: { type: "string", uniqueItems: true, minProperties: 2 },
        note: {
          type: "string",
          title: "Note",
          $comment: "Internal.",
          deprecated: true,
          examples: ["x"],
          "x-order": 3,
          not: false,
        },
      }),
      // An `if` with nothing hung on it decides nothing.
      if: { required: ["name"] },
    });

    expect(warningsOf(form)).toEqual([]);
  });

  it("still says one that a second place states again, or takes back", () => {
    // `uniqueItems: false` states no rule, and does not undo one stated
    // elsewhere: a value is held to every place that speaks of it.
    const list = { type: "array", items: { type: "string" } };
    const form = ingest(
      object({
        back: { allOf: [{ ...list, uniqueItems: true }, { uniqueItems: false }] },
        forth: { allOf: [{ ...list, uniqueItems: false }, { uniqueItems: true }] },
        twice: { allOf: [{ ...list, uniqueItems: true }, { uniqueItems: true }] },
        never: { allOf: [{ ...list, uniqueItems: false }, { uniqueItems: false }] },
      }),
    );

    expect(
      warningsOf(form).map((entry) => [entry.path?.join("/"), entry.message.split('"')[1]]),
    ).toEqual([
      ["back", "uniqueItems"],
      ["forth", "uniqueItems"],
      ["twice", "uniqueItems"],
    ]);
  });

  it("says nothing more of a field that is refused, which is every rule it had", () => {
    const form = ingest(
      object({ map: { type: "object", patternProperties: { "^x-": { type: "string" } } } }),
    );

    expect(fieldAt(form, "map").shape.kind).toBe("unsupported");
    expect(warningsOf(form)).toHaveLength(1);
  });

  it("says it of a union's branch, which is an object like any other", () => {
    const form = ingest(
      object({
        pay: {
          oneOf: [
            { ...object({ kind: { const: "card" }, pan: { type: "string" } }), minProperties: 2 },
            object({ kind: { const: "bank" }, iban: { type: "string" } }),
          ],
        },
      }),
    );

    expect(
      warningsOf(form).map((entry) => [entry.path?.join("/"), entry.message.split('"')[1]]),
    ).toEqual([["pay", "minProperties"]]);
  });
});

describe("advisories", () => {
  it("notes, once, the required strings that will accept an empty value", () => {
    const form = ingest(
      object(
        { a: { type: "string" }, b: { type: "string", minLength: 1 }, c: { type: "string" } },
        ["a", "b"],
      ),
    );
    const notes = form.diagnostics.filter((entry) => entry.code === "schema/blank-allowed");

    expect(notes).toHaveLength(1);
    // `b` has a minimum length and `c` is optional, so only `a` is at issue.
    expect(notes[0]?.message).toMatch(/1 required text field accepts an empty string.*: a\./);
  });

  it("says nothing of a field that holds another record's key, which a blank never is", () => {
    const blanks = (properties: object): readonly string[] =>
      ingest(object(properties as Parameters<typeof object>[0], Object.keys(properties)))
        .diagnostics.filter((entry) => entry.code === "schema/blank-allowed")
        .map((entry) => entry.message);
    const depot = { type: "string", "x-formation-references": "Depot" };

    expect(blanks({ depot })).toEqual([]);
    expect(blanks({ depot, note: { type: "string" } })).toEqual([
      expect.stringMatching(/1 required text field accepts an empty string.*: note\./),
    ]);
  });

  it("says nothing of a field no client sends: the service writes it, so no form leaves it blank", () => {
    const blanks = (properties: object): readonly string[] =>
      ingest(object(properties as Parameters<typeof object>[0], Object.keys(properties)))
        .diagnostics.filter((entry) => entry.code === "schema/blank-allowed")
        .map((entry) => entry.message);
    const author = { type: "string", readOnly: true, "x-formation-caller": "creator" };
    const stamped = { type: "string", readOnly: true };

    expect(blanks({ author })).toEqual([]);
    expect(blanks({ stamped })).toEqual([]);
    expect(blanks({ author, stamped, note: { type: "string" } })).toEqual([
      expect.stringMatching(/1 required text field accepts an empty string.*: note\./),
    ]);
  });

  it.each([
    ["roomId", "Room"],
    ["room_id", "Room"],
    ["purchaseOrderId", "Purchase Order"],
    ["room", "Room"],
    // The word is the whole name: there is nothing else to call it.
    ["id", "Id"],
    // Not the word, only its letters.
    ["paid", "Paid"],
  ])(
    "calls a field that holds another record's key by the record, not by its key: %s",
    (name, label) => {
      const form = ingest(
        object({ [name]: { type: "string", "x-formation-references": "Room" } }, [name]),
      );

      expect(fieldAt(form, name).label).toBe(label);
    },
  );

  it("keeps the Id in a name that points at no record, and a title that was written", () => {
    const form = ingest(
      object({
        badgeId: { type: "string" },
        roomId: { type: "string", title: "Room Id", "x-formation-references": "Room" },
      }),
    );

    expect(fieldAt(form, "badgeId").label).toBe("Badge Id");
    expect(fieldAt(form, "roomId").label).toBe("Room Id");
  });

  it("masks a field named like a password even when the schema sets no format", () => {
    const form = ingest(object({ confirmPassword: { type: "string" }, note: { type: "string" } }));

    expect(fieldAt(form, "confirmPassword").shape).toMatchObject({ format: "password" });
    expect(fieldAt(form, "note").shape).toEqual({ kind: "string" });
  });
});

describe("choosing the schema", () => {
  const openapi = {
    openapi: "3.0.3",
    paths: {
      "/pets": {
        post: {
          requestBody: {
            content: { "application/json": { schema: object({ viaPointer: { type: "string" } }) } },
          },
        },
      },
    },
    components: {
      schemas: {
        Pet: object({ name: { type: "string" } }),
        Owner: object({ phone: { type: "string" } }),
      },
    },
  };

  it("picks a component schema by name and names the form after it", () => {
    const form = ingest(openapi, "Owner");

    expect(form.name).toBe("Owner");
    expect(form.fields.map((field) => field.path[0])).toEqual(["phone"]);
  });

  it("reaches a request body by JSON pointer, escaped slashes included", () => {
    const form = ingest(
      openapi,
      "#/paths/~1pets/post/requestBody/content/application~1json/schema",
    );

    expect(form.fields.map((field) => field.path[0])).toEqual(["viaPointer"]);
  });

  it("refuses to guess among several schemas, and lists them", () => {
    const outcome = fromJsonSchema(openapi);

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.message).toMatch(/holds 2 schemas.*"Pet", "Owner"/);
  });

  it("uses the only schema without being told", () => {
    const single = {
      openapi: "3.1.0",
      components: { schemas: { Pet: openapi.components.schemas.Pet } },
    };

    expect(ingest(single).name).toBe("Pet");
  });

  it("does not find prototype members when asked for a name like `constructor`", () => {
    const outcome = fromJsonSchema(openapi, { select: "constructor" });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.message).toMatch(/No schema named "constructor"/);
  });

  it("strips a Schema/Form suffix so the component is not ProfileSchemaForm", () => {
    const named = (name: string): string =>
      ingest({ ...object({ a: { type: "string" } }), title: name }).name;

    expect([named("profileSchema"), named("signup_form"), named("Order")]).toEqual([
      "Profile",
      "Signup",
      "Order",
    ]);
  });

  // The suffix is taken off because the component of a form is `<Name>Form`.
  // A resource has a table, a path and a type under its name, and one called
  // Consent Form is not one called Consent.
  describe("read as a resource's", () => {
    const named = (title: string, options: JsonSchemaIngestOptions = {}): string => {
      const outcome = fromJsonSchema(
        { ...object({ a: { type: "string" } }), title },
        { record: true, ...options },
      );

      return outcome.kind === "ok" ? outcome.value.name : "";
    };

    it("keeps a Form its title ends in", () => {
      expect(
        ["Consent Form", "ConsentForm", "consent_form", "Form", "Platform"].map((title) =>
          named(title),
        ),
      ).toEqual(["ConsentForm", "ConsentForm", "ConsentForm", "Form", "Platform"]);
    });

    it("leaves off a Schema, which says what the document is and not what is stored", () => {
      expect(
        ["Order Schema", "orderSchema", "Consent Form Schema", "Schema"].map((title) =>
          named(title),
        ),
      ).toEqual(["Order", "Order", "ConsentForm", "Schema"]);
    });

    it("takes a name it is given whole", () => {
      expect(
        ["ConsentForm", "OrderSchema", "consent form"].map((name) => named("Anything", { name })),
      ).toEqual(["ConsentForm", "OrderSchema", "ConsentForm"]);
    });

    it("reads the name a module exports it by as the schema's own", () => {
      expect(
        ["consentFormSchema", "consentForm", "orderSchema"].map((exportedAs) =>
          named("Anything", { exportedAs }),
        ),
      ).toEqual(["ConsentForm", "ConsentForm", "Order"]);
      expect(named("Anything", { exportedAs: "orderSchema", name: "Purchase" })).toBe("Purchase");
    });

    // What another schema may point at it by, beside its name.
    it("says what the schema calls itself, where the name leaves a Schema off that", () => {
      const titled = (title: string, options: JsonSchemaIngestOptions = { record: true }) => {
        const outcome = fromJsonSchema(
          { ...object({ a: { type: "string" } }), title },
          { ...options },
        );

        return outcome.kind === "ok" ? [outcome.value.name, outcome.value.titled] : [];
      };

      expect(titled("Order Schema")).toEqual(["Order", "OrderSchema"]);
      expect(titled("Anything", { record: true, exportedAs: "orderSchema" })).toEqual([
        "Order",
        "OrderSchema",
      ]);
      expect(titled("Order")).toEqual(["Order", undefined]);
      expect(titled("Schema")).toEqual(["Schema", undefined]);
      // The name somebody gives is the only one it has, and nothing points at a form.
      expect(titled("Order Schema", { record: true, name: "Purchase" })).toEqual([
        "Purchase",
        undefined,
      ]);
      expect(titled("Order Schema", {})).toEqual(["Order", undefined]);
    });
  });

  it("fails on a root that is not an object, since a form needs fields", () => {
    const outcome = fromJsonSchema({ type: "string" });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.code).toBe("schema/unreadable");
  });
});

describe("the examples a schema gives of itself", () => {
  it("are carried for a field as they are written, and never checked here", () => {
    const form = ingest(
      object({
        sku: { type: "string", pattern: "^[A-Z]{3}$", examples: ["ABC", "not a sku", 7] },
        // An OpenAPI 3.0 document writes one, under another keyword.
        name: { type: "string", example: "Widget" },
        plain: { type: "string" },
        none: { type: "string", examples: [] },
      }),
    );

    // The one that breaks the pattern and the one of the wrong kind are both
    // kept: whether an example fits is asked by whoever uses it, with the
    // whole field in hand.
    expect(fieldAt(form, "sku").examples).toEqual(["ABC", "not a sku", 7]);
    expect(fieldAt(form, "name").examples).toEqual(["Widget"]);
    expect("examples" in fieldAt(form, "plain")).toBe(false);
    expect("examples" in fieldAt(form, "none")).toBe(false);
  });

  it("are carried for the schema as a whole", () => {
    const whole = { ...object({ name: { type: "string" } }), examples: [{ name: "Ada" }] };

    expect(ingest(whole).examples).toEqual([{ name: "Ada" }]);
    expect("examples" in ingest(object({ name: { type: "string" } }))).toBe(false);
  });

  it("are read where a field is a reference, from the schema it refers to", () => {
    const form = ingest({
      ...object({ colour: { $ref: "#/$defs/Colour" } }),
      $defs: { Colour: { type: "string", examples: ["teal"] } },
    });

    expect(fieldAt(form, "colour").examples).toEqual(["teal"]);
  });

  it("are a null example too: null is a value an author can mean", () => {
    const form = ingest(object({ closedAt: { type: ["string", "null"], example: null } }));

    expect(fieldAt(form, "closedAt").examples).toEqual([null]);
  });
});

describe("what a reason quotes of the schema", () => {
  // Built from its number: see `keyword-names.test.ts`.
  const HIDDEN = String.fromCodePoint(0x200b);
  const LONG = HIDDEN.repeat(20_000);

  const said = (properties: Record<string, unknown>): readonly string[] =>
    fromJsonSchema({ title: "Thing", ...object(properties) }).diagnostics.map(
      (entry) => entry.message,
    );

  it("is bounded, and shown: a type, a reference or a format of twenty thousand characters nobody can see", () => {
    // Each of these was quoted whole: a message of twenty thousand
    // characters, and for a field that could not be read the same again in
    // a comment in every file generated for it.
    const messages = [
      { odd: { type: LONG } },
      { odd: { type: [LONG, `a${LONG}`] } },
      { far: { $ref: `${LONG}.json` } },
      { gone: { $ref: `#/$defs/${LONG}` } },
      { when: { type: "string", format: LONG } },
      { code: { type: "string", pattern: `(${LONG}` } },
      { pick: { const: "a", enum: [LONG] } },
    ].map(said);

    expect(messages.map((all) => all.length > 0)).toEqual(messages.map(() => true));
    expect(messages.flat().filter((message) => message.length > 1000)).toEqual([]);
    expect(messages.flat().filter((message) => message.includes(HIDDEN))).toEqual([]);
    expect(messages[0]).toEqual([
      `Not generated: type "${"<U+200B>".repeat(50)}..." has no control.`,
    ]);
  });

  it("is the whole of it for a reference as long as references are", () => {
    // A hundred and some characters, which a URL often is: quoted to the
    // end, so that the comment generated beside the field still says which
    // definition was meant, as it always did.
    const reference = `https://schemas.example.com/${"catalogue/".repeat(12)}product.schema.json#/$defs/Dimensions`;

    expect(reference.length).toBeGreaterThan(150);
    expect(said({ size: { $ref: reference } })).toEqual([
      `Not generated: external $ref "${reference}" (only references inside the document resolve).`,
    ]);
  });
});

describe("what a document says that was read as something else", () => {
  const shapeOf = (schema: unknown): FieldNode["shape"] =>
    fieldAt(ingest(object({ it: schema })), "it").shape;
  const said = (schema: unknown): readonly string[] =>
    ingest(object({ it: schema }))
      .diagnostics.filter((entry) => entry.severity === "warning")
      .map((entry) => entry.message);

  it("gives each option its own name where the enum holds null", () => {
    expect(shapeOf({ enum: [null, 1, 2], "x-enumNames": ["None", "Low", "High"] })).toMatchObject({
      options: [
        { value: 1, label: "Low" },
        { value: 2, label: "High" },
      ],
    });
  });

  it("says that a switch pinned to one side is held to neither", () => {
    expect(said({ type: "boolean", const: true })[0]).toContain("allows only true here");
    expect(said({ type: "boolean" })).toEqual([]);
  });

  it("says that a number and a text of one spelling are one option to a control", () => {
    expect(said({ enum: [0, "0"] })[0]).toContain("as a number and as text");
  });

  it("holds text to every pattern stated for it, and passes over none", () => {
    const shape = shapeOf({ type: "string", allOf: [{ pattern: "^a" }, { pattern: "b$" }] });
    const pattern = new RegExp(shape.kind === "string" ? (shape.pattern?.value ?? "") : "");

    expect(["ab", "a-b", "a", "b", "ba"].map((text) => pattern.test(text))).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    // A group referred to by number is another one once it follows others.
    expect(
      shapeOf({ type: "string", allOf: [{ pattern: "(a)" }, { pattern: "(b)\\1" }] }).kind,
    ).toBe("unsupported");
  });

  it("chooses a union's branch by no property its branches leave open", () => {
    const open = (extra: unknown): unknown => ({
      type: "object",
      required: ["kind"],
      properties: { kind: extra },
    });
    const union = (one: unknown, other: unknown): unknown => ({
      oneOf: [open(one), open(other)],
      discriminator: { propertyName: "kind" },
    });

    expect(shapeOf(union({ type: "string" }, { type: "string" }))).not.toHaveProperty(
      "discriminator",
    );
    expect(
      shapeOf(
        union(
          { type: ["string", "null"], enum: ["cat", null] },
          { type: ["string", "null"], enum: ["dog", null] },
        ),
      ),
    ).not.toHaveProperty("discriminator");
    expect(shapeOf(union({ const: "cat" }, { const: "dog" }))).toMatchObject({
      discriminator: "kind",
    });
  });
});
