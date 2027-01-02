import type { FieldNode, FieldShape, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { RESERVED_NAMES } from "./reserved.js";
import type { ReferenceTarget, Resource, ResourceOptions } from "./resource.js";
import {
  AFTER_PARAMETER,
  CALLER_SUBJECT_MAX,
  CONTAINS,
  CONTAINS_MAX,
  CURSOR_MESSAGES,
  CURSOR_TEXT_MAX,
  FILTER_MESSAGES,
  newRecordPlace,
  LIST_PARAMETERS,
  RANGE_FROM,
  RANGE_TO,
  containsFields,
  cursorOrders,
  defaultedFields,
  filterFields,
  holdsNull,
  inputFields,
  managedWith,
  movedTo,
  movesFrom,
  narrowsList,
  ownOrderFields,
  placeFields,
  placeHeldFields,
  readOnByCursor,
  pluralize,
  rangeFields,
  referenceTarget,
  referrersAmong,
  requiredInRecord,
  resourceFromForm,
  sortFields,
  statedDefault,
  suppliedFields,
  targetFromForm,
  uniqueFields,
} from "./resource.js";

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<
      FieldNode,
      | "optional"
      | "nullable"
      | "readOnly"
      | "requiredInOutput"
      | "references"
      | "caller"
      | "defaultValue"
      | "moves"
      | "unique"
    >
  > = {},
): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const whole: FieldShape = { kind: "number", integer: true };
const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

const form = (fields: readonly FieldNode[], name = "Order"): FormIR => ({
  name,
  fields,
  diagnostics: [],
});

const derive = (fields: readonly FieldNode[], options: ResourceOptions = {}, name = "Order") =>
  resourceFromForm(form(fields, name), options);

const resource = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  name = "Order",
): Resource => {
  const outcome = derive(fields, options, name);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

/** Some field, for a case that is not about fields: a resource has to have one. */
const one: readonly FieldNode[] = [field("total", whole)];

describe("a schema with no properties", () => {
  it("is refused: a record would be a key the schema never mentions and nothing else", () => {
    // It used to be generated without a word, into modules that did not
    // compile. The validator's output for no properties is "an object with no
    // property at all", and no record with a key added to it is one of those.
    const outcome = derive([], {}, "Nothing");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((entry) => [entry.severity, entry.code])).toEqual([
      ["error", "resource/no-fields"],
    ]);
    // What a resource needs, and the way to write the one that was perhaps meant.
    expect(outcome.diagnostics[0]?.message).toContain('"Nothing"');
    expect(outcome.diagnostics[0]?.message).toContain("at least one property");
    expect(outcome.diagnostics[0]?.message).toContain("declare the key");
  });

  it("says so once, and not again as a key that could not be found", () => {
    // "No top-level field sku. Top-level fields: ." is the same fact, said worse.
    const outcome = derive([], { key: "sku" }, "Nothing");

    expect(outcome.diagnostics.map((entry) => entry.code)).toEqual(["resource/no-fields"]);
  });

  it("is reported beside a reserved name, not one per run", () => {
    expect(derive([], {}, "Record").diagnostics.map((entry) => entry.code)).toEqual([
      "resource/name-reserved",
      "resource/no-fields",
    ]);
  });

  it("leaves alone a schema whose one property is its key, whoever mints it", () => {
    // These generate, compile and run: the record's type is the validator's
    // own output, with nothing to add to it.
    expect(derive([field("id", uuid, { readOnly: true })]).kind).toBe("ok");
    expect(derive([field("id", uuid, { optional: true })]).kind).toBe("ok");
    expect(derive([field("slug", text)], { key: "slug" }).kind).toBe("ok");
    expect(derive([field("number", whole)], { key: "number" }).kind).toBe("ok");
    // And one with a property that is not a key gets its key added, as ever.
    expect(resource(one).key.origin).toBe("added");
  });
});

describe("the key", () => {
  it("is added as a server-minted uuid when the schema has no id", () => {
    const order = resource([field("total", whole)]);

    expect(order.key).toEqual({ name: "id", type: "uuid", origin: "added", mintedBy: "server" });
    // An added key is not one of the schema's fields, so nothing is managed.
    expect(order.managed).toEqual([]);
  });

  it("reads a declared id's type from its shape", () => {
    expect(resource([field("id", uuid)]).key.type).toBe("uuid");
    expect(resource([field("id", whole)]).key.type).toBe("integer");
    expect(resource([field("id", text)]).key.type).toBe("string");
  });

  it("leaves a required, writable key to the client", () => {
    const product = resource([field("sku", text), field("name", text)], { key: "sku" });

    expect(product.key).toEqual({
      name: "sku",
      type: "string",
      origin: "declared",
      mintedBy: "client",
    });
    expect(inputFields(product).map((entry) => entry.path[0])).toEqual(["sku", "name"]);
  });

  it("gives a read-only key, and an optional one, to the server", () => {
    const readOnly = resource([field("id", uuid, { readOnly: true }), field("name", text)]);
    const optional = resource([field("id", whole, { optional: true }), field("name", text)]);

    expect(readOnly.key.mintedBy).toBe("server");
    expect(optional.key.mintedBy).toBe("server");
    expect(inputFields(readOnly).map((entry) => entry.path[0])).toEqual(["name"]);
    expect(inputFields(optional).map((entry) => entry.path[0])).toEqual(["name"]);
  });

  it("refuses a requested key the schema does not have, and lists what it has", () => {
    const outcome = derive([field("name", text)], { key: "sku" });

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics[0]?.code).toBe("resource/key-unusable");
    expect(outcome.diagnostics[0]?.message).toContain("name");
  });

  it("refuses a key that cannot identify a record", () => {
    const fractional = derive([field("id", { kind: "number", integer: false })]);
    const nullable = derive([field("id", text, { nullable: true })]);
    const nested = derive([field("id", { kind: "object", fields: [] })]);

    expect(fractional.kind).toBe("failed");
    expect(fractional.diagnostics[0]?.message).toContain("--key");
    expect(nullable.kind).toBe("failed");
    expect(nested.kind).toBe("failed");
  });

  describe("that the server mints as a uuid, whatever the schema says it looks like", () => {
    const ULID = "^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$";
    const minted = (shape: FieldShape, extra: Parameters<typeof field>[2] = { readOnly: true }) =>
      derive([field("id", shape, extra), field("name", text)]);
    const refusal = (shape: FieldShape): string => {
      const outcome = minted(shape);

      return outcome.kind === "failed" && outcome.diagnostics[0]?.code === "resource/key-unusable"
        ? (outcome.diagnostics[0]?.message ?? "")
        : "";
    };

    it("is refused when a uuid is too long, too short or the wrong shape for the field's own rules", () => {
      // Each of these was generated without a word. The table's default then
      // broke the table's own check (every insert a 500), and the in-memory
      // repository stored ids the API's description called invalid.
      expect(refusal({ kind: "string", max: { value: 12 } })).toContain("at most 12 characters");
      expect(refusal({ kind: "string", min: { value: 40 } })).toContain("at least 40 characters");
      expect(refusal({ kind: "string", pattern: { value: ULID } })).toContain(
        `the pattern ${ULID}`,
      );
      expect(refusal({ kind: "string", format: "email" })).toContain('the format "email"');
    });

    it("names every rule in the way, and both ways out", () => {
      const message = refusal({
        kind: "string",
        min: { value: 24 },
        max: { value: 24 },
        pattern: { value: "^[0-9a-f]{24}$" },
      });

      expect(message).toContain("at most 24 characters, the pattern ^[0-9a-f]{24}$");
      // 24 is a minimum a uuid meets, so it is not among the rules in the way.
      expect(message).not.toContain("at least 24");
      expect(message).toContain("z.uuid()");
      expect(message).toContain("required and not read-only");
    });

    it("is refused for an optional key as for a read-only one, since the server mints both", () => {
      expect(minted({ kind: "string", max: { value: 12 } }, { optional: true }).kind).toBe(
        "failed",
      );
    });

    it("is left alone wherever a uuid satisfies the rules", () => {
      const fine: readonly FieldShape[] = [
        text,
        uuid,
        { kind: "string", min: { value: 36 }, max: { value: 36 } },
        { kind: "string", min: { value: 1 }, max: { value: 64 } },
        // What document generators write beside `format: uuid`: the format,
        // spelled out again as a pattern. A minted uuid matches it.
        { kind: "string", format: "uuid", pattern: { value: "^[0-9a-f-]{36}$" } },
        // Formats that pick a control and check nothing.
        { kind: "string", format: "multiline" },
      ];

      expect(fine.map((shape) => minted(shape).kind)).toEqual(fine.map(() => "ok"));
    });

    it("is refused for a uuid whose pattern only some uuids match, or that is no pattern at all", () => {
      // Version 7 only: the server mints version 4.
      expect(
        refusal({
          kind: "string",
          format: "uuid",
          pattern: { value: "^[0-9a-f]{8}-[0-9a-f]{4}-7" },
        }),
      ).toContain("the pattern");
      // Upper case only: the server mints lower case.
      expect(refusal({ kind: "string", pattern: { value: "^[0-9A-F-]{36}$" } })).toContain(
        "the pattern",
      );
      // Not a regular expression. Nothing matches it, a uuid included, and
      // finding that out is an answer and not an exception.
      expect(refusal({ kind: "string", pattern: { value: "([" } })).toContain("the pattern ([");
    });

    it("has nothing to say about a key the client mints, whose rules are the client's to meet", () => {
      const outcome = derive(
        [field("sku", { kind: "string", max: { value: 12 }, pattern: { value: "^[A-Z]+$" } })],
        { key: "sku" },
      );

      expect(outcome.kind).toBe("ok");
      expect(outcome.diagnostics).toEqual([]);
    });
  });
});

describe("server-owned fields", () => {
  it("recognises the two timestamps by name, in any casing, and only when they are dates", () => {
    const order = resource([
      field("created_at", instant, { readOnly: true }),
      field("UpdatedAt", instant, { readOnly: true }),
      field("modifiedOn", instant, { readOnly: true }),
      // Named like a timestamp but holds text: nothing can stamp it.
      field("createdAt", text, { readOnly: true }),
    ]);

    expect(order.managed.map((entry) => [entry.name, entry.role])).toEqual([
      ["created_at", "created-at"],
      ["UpdatedAt", "updated-at"],
      ["modifiedOn", "updated-at"],
      ["createdAt", "other"],
    ]);
  });

  it("does not take a field named like a timestamp unless the schema marks it read-only", () => {
    const order = resource([field("createdAt", instant)]);

    expect(order.managed).toEqual([]);
    expect(inputFields(order)).toHaveLength(1);
  });

  it("warns about a required read-only field with no source, and not about an optional one", () => {
    const outcome = derive([
      field("status", text, { readOnly: true }),
      field("reviewer", text, { readOnly: true, optional: true }),
    ]);

    expect(outcome.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.path])).toEqual([
      ["resource/managed-unfilled", ["status"]],
    ]);
  });

  describe("and what fills them", () => {
    const open = { kind: "enum", options: [{ value: "open", label: "Open" }] } as const;
    // What the Zod ingest writes for `.default("open").readonly()`: optional to
    // the validator, in every value it returns.
    const authored = { optional: true, readOnly: true, requiredInOutput: true } as const;
    const named = (entries: readonly Readonly<{ name: string }>[]): readonly string[] =>
      entries.map((entry) => entry.name);

    it("fills one from the default the schema states, on either side of an authored validator", () => {
      const order = resource([
        // A document's read-only default: optional in a record too.
        { ...field("state", open, { optional: true, readOnly: true }), defaultValue: "open" },
        { ...field("status", open, authored), defaultValue: "open" },
      ]);

      expect(defaultedFields(order)).toEqual([
        { name: "state", value: "open" },
        { name: "status", value: "open" },
      ]);
      expect(suppliedFields(order)).toEqual([]);
    });

    it("fills one with null when null is its default and every record has it", () => {
      const outcome = derive([
        // `.nullable().default(null).readonly()`: the server's, and empty until
        // something happens. A table states this default by saying nothing.
        { ...field("closedBy", text, { ...authored, nullable: true }), defaultValue: null },
        // A document's version of the same. A record may lack this one, so null
        // and left out are one blank, stored left out: there is nothing to fill.
        {
          ...field("reviewer", text, { optional: true, readOnly: true, nullable: true }),
          defaultValue: null,
        },
      ]);

      if (outcome.kind === "failed") throw new Error("resource did not derive");

      expect(defaultedFields(outcome.value)).toEqual([{ name: "closedBy", value: null }]);
      expect(suppliedFields(outcome.value)).toEqual([]);
      expect(outcome.diagnostics).toEqual([]);
    });

    it("leaves to the app one every record has and no stated default fills", () => {
      const outcome = derive([
        // Required, and silent about its source.
        field("owner", text, { readOnly: true }),
        // Filled by the validator with a list, which a table cannot be told to write.
        { ...field("tags", { kind: "array", of: text }, authored), defaultValue: [] },
        // Required, so its default is not applied over the schema's "required".
        { ...field("region", text, { readOnly: true }), defaultValue: "eu" },
        // Optional everywhere and without a default: nothing fills it, and nothing has to.
        field("reviewer", text, { optional: true, readOnly: true }),
      ]);

      if (outcome.kind === "failed") throw new Error("resource did not derive");

      expect(named(suppliedFields(outcome.value))).toEqual(["owner", "tags", "region"]);
      expect(defaultedFields(outcome.value)).toEqual([]);
      expect(outcome.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.path])).toEqual([
        ["resource/managed-unfilled", ["owner"]],
        ["resource/managed-unfilled", ["tags"]],
        ["resource/managed-unfilled", ["region"]],
      ]);
      // The sentence for the one the validator fills does not call it required.
      expect(outcome.diagnostics[1]?.message).toContain("in every record");
      expect(outcome.diagnostics[0]?.message).toContain("required");
    });

    it("never asks the app for the key or a timestamp, which have fillers of their own", () => {
      const order = resource([
        field("id", uuid, { readOnly: true }),
        field("createdAt", instant, authored),
      ]);

      expect(suppliedFields(order)).toEqual([]);
      expect(defaultedFields(order)).toEqual([]);
    });
  });

  it("says that readOnly below the top level is not honored", () => {
    const customer: FieldNode = {
      ...field("customer", {
        kind: "object",
        fields: [{ ...field("id", uuid, { readOnly: true }), path: ["customer", "id"] }],
      }),
    };
    const outcome = derive([customer]);

    expect(outcome.kind).toBe("ok");
    expect(outcome.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "resource/read-only-nested",
    ]);
    expect(outcome.diagnostics[0]?.path).toEqual(["customer", "id"]);
  });
});

describe("what a record holds, as against what a request sends", () => {
  it("has a field the validator fills in, though a client may leave it out", () => {
    expect(requiredInRecord(field("title", text))).toBe(true);
    expect(requiredInRecord(field("note", text, { optional: true }))).toBe(false);
    expect(requiredInRecord(field("done", text, { optional: true, requiredInOutput: true }))).toBe(
      true,
    );
  });

  it("takes a default only when it is a value of the field's own kind that a table can state", () => {
    const choice: FieldShape = {
      kind: "enum",
      options: [
        { value: "low", label: "Low" },
        { value: 2, label: "Two" },
      ],
    };
    const stated = (shape: FieldShape, defaultValue: unknown): unknown =>
      statedDefault({ ...field("value", shape), defaultValue });

    expect(stated(text, "open")).toBe("open");
    expect(stated(text, "")).toBe("");
    expect(stated(whole, 0)).toBe(0);
    expect(stated({ kind: "boolean" }, false)).toBe(false);
    expect(stated(choice, 2)).toBe(2);
    // Not of the field's kind, not one of its options, or not a literal at all.
    expect(stated(whole, "seven")).toBeUndefined();
    expect(stated(whole, Number.NaN)).toBeUndefined();
    expect(stated(choice, "high")).toBeUndefined();
    expect(stated(text, null)).toBeUndefined();
    expect(stated({ kind: "array", of: text }, [])).toBeUndefined();
    // A date's default reaches the IR as text, and is whenever the schema ran.
    expect(stated(instant, "2026-11-27T10:00:00.000Z")).toBeUndefined();
    expect(statedDefault(field("value", text))).toBeUndefined();
  });

  describe("a default that breaks the field's own rules", () => {
    const withDefault = (shape: FieldShape, defaultValue: unknown, name = "value"): FieldNode => ({
      ...field(name, shape, { optional: true }),
      defaultValue,
    });
    const atLeastFive: FieldShape = { kind: "number", integer: true, min: { value: 5 } };

    it("is not a default any layer applies", () => {
      // A validator applies a default without checking it and a table checks
      // every row: the in-memory repository stored 1 and the table refused it.
      expect(statedDefault(withDefault(atLeastFive, 1))).toBeUndefined();
      expect(statedDefault(withDefault(atLeastFive, 5))).toBe(5);
      expect(statedDefault(withDefault({ kind: "number", integer: true }, 1.5))).toBeUndefined();
      expect(
        statedDefault(
          withDefault({ kind: "number", integer: false, min: { value: 0, exclusive: true } }, 0),
        ),
      ).toBeUndefined();
      expect(
        statedDefault(
          withDefault({ kind: "number", integer: false, max: { value: 1, exclusive: true } }, 1),
        ),
      ).toBeUndefined();
      expect(statedDefault(withDefault({ kind: "string", min: { value: 1 } }, ""))).toBeUndefined();
      expect(
        statedDefault(withDefault({ kind: "string", max: { value: 2 } }, "abc")),
      ).toBeUndefined();
      expect(
        statedDefault(withDefault({ kind: "string", pattern: { value: "^[A-Z]+$" } }, "abc")),
      ).toBeUndefined();
      // `uuid default ''` is not DDL a database accepts.
      expect(statedDefault(withDefault(uuid, ""))).toBeUndefined();
      expect(statedDefault(withDefault(uuid, "00000000-0000-4000-8000-000000000000"))).toBe(
        "00000000-0000-4000-8000-000000000000",
      );
    });

    it("counts a text's length in characters, as the validator and the table count it", () => {
      // Two characters, four UTF-16 units.
      expect(statedDefault(withDefault({ kind: "string", max: { value: 2 } }, "😀😀"))).toBe(
        "😀😀",
      );
    });

    it("is named by the run, with the rule it breaks, and only then", () => {
      const outcome = derive([
        withDefault(atLeastFive, 1, "interval"),
        withDefault(uuid, "", "pairedWith"),
        withDefault(atLeastFive, 5, "retries"),
        // Required: nothing fills it in a request, but a table still states it.
        { ...field("size", atLeastFive), defaultValue: 2 },
      ]);

      expect(outcome.diagnostics.map((entry) => [entry.severity, entry.code, entry.path])).toEqual([
        ["warning", "resource/default-ignored", ["interval"]],
        ["warning", "resource/default-ignored", ["pairedWith"]],
        ["warning", "resource/default-ignored", ["size"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain('"interval" a default of 1');
      expect(outcome.diagnostics[0]?.message).toContain("at least 5");
      expect(outcome.diagnostics[1]?.message).toContain("being a uuid");
    });

    it("is one too where it is no value of the field at all, and is named the same way", () => {
      const choice: FieldShape = {
        kind: "enum",
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
      };
      const pinned: FieldShape = { kind: "enum", options: [{ value: 1, label: "1" }] };
      const fields = [
        // Outside its own `enum`, and outside its own `const`.
        withDefault(choice, "c", "choice"),
        withDefault(pinned, 2, "pinned"),
        withDefault(atLeastFive, "none", "limit"),
        withDefault(text, 7, "label"),
        withDefault({ kind: "boolean" }, "yes", "flag"),
        withDefault(text, null, "note"),
      ];
      const outcome = derive(fields);

      expect(fields.map(statedDefault)).toEqual(fields.map(() => undefined));
      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual(
        fields.map((entry) => ["resource/default-ignored", entry.path]),
      );
      expect(
        outcome.diagnostics.map((entry) => entry.message.split(": ")[1]?.split(".")[0]),
      ).toEqual([
        "being one of its options",
        "being one of its options",
        "being a number",
        "being text",
        "being true or false",
        "being text",
      ]);
      expect(outcome.diagnostics[0]?.message).toContain('"choice" a default of "c"');
    });

    it("says nothing of a default the field does not refuse and no table can state", () => {
      const outcome = derive([
        // Null where null is allowed is a default like any other.
        { ...withDefault(text, null, "room"), nullable: true },
        withDefault({ kind: "array", of: text }, [], "tags"),
        withDefault(instant, "2026-11-27T10:00:00.000Z", "seenAt"),
        withDefault({ kind: "unsupported", reason: "the schema sets no type" }, 1, "anything"),
      ]);

      expect(outcome.diagnostics).toEqual([]);
    });

    it("is a whole number no layer holds as one, however whole it is", () => {
      const anyWhole: FieldShape = { kind: "number", integer: true };
      // What a parser reads `9007199254740993` as: the nearest double, which
      // is not the number written.
      const past = 9007199254740992;

      expect(statedDefault(withDefault(anyWhole, 1e21))).toBeUndefined();
      expect(statedDefault(withDefault(anyWhole, past))).toBeUndefined();
      expect(statedDefault(withDefault(anyWhole, -past))).toBeUndefined();
      expect(statedDefault(withDefault(anyWhole, Number.MAX_SAFE_INTEGER))).toBe(
        Number.MAX_SAFE_INTEGER,
      );
      // A number that need not be whole is a double, and 1e21 is one.
      expect(statedDefault(withDefault({ kind: "number", integer: false }, 1e21))).toBe(1e21);

      const outcome = derive([withDefault(anyWhole, 1e21, "count")]);

      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
        ["resource/default-ignored", ["count"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain('"count" a default of 1e+21');
      expect(outcome.diagnostics[0]?.message).toContain(
        "being a whole number no further from zero than 9007199254740991",
      );
    });

    it("is named in the warning as the number it is, where JSON has no spelling for it", () => {
      // What a parser reads a document's `1e999` as. Spelled as JSON it is
      // `null`, and the author is told of a null the schema does not hold.
      const endless = JSON.parse("1e999") as number;
      const outcome = derive([withDefault({ kind: "number", integer: true }, endless, "count")]);

      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
        ["resource/default-ignored", ["count"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain('"count" a default of Infinity,');
      expect(outcome.diagnostics[0]?.message).not.toContain("null");
    });

    it("is text no column holds, which a table could not even be told to fill in", () => {
      // U+0000, and half of a surrogate pair.
      const unstorable = ["a\0b", `a${String.fromCharCode(0xd800)}b`];

      expect(unstorable.map((value) => statedDefault(withDefault(text, value)))).toEqual([
        undefined,
        undefined,
      ]);
      // A whole pair is a character like any other.
      expect(statedDefault(withDefault(text, "😀"))).toBe("😀");

      const outcome = derive([withDefault(text, "a\0b", "label")]);

      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
        ["resource/default-ignored", ["label"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain(
        "holding no character that cannot be stored",
      );
    });

    it("is not one for being off the field's step, the one rule a default is not held to", () => {
      // What the README, `docs/product.md` and the skill say of `multipleOf`.
      // A wrong "no" from a float's arithmetic would drop a default that was
      // fine, and no table checks a step, so no layer disagrees about it.
      const quarters: FieldShape = { kind: "number", integer: false, step: 0.25 };

      expect(statedDefault(withDefault(quarters, 0.3))).toBe(0.3);
      expect(derive([withDefault(quarters, 0.3, "share")]).diagnostics).toEqual([]);
    });

    it("is text of no format the field checks, by the validator's own test of the format", () => {
      const email: FieldShape = { kind: "string", format: "email" };
      const url: FieldShape = { kind: "string", format: "url" };

      expect(statedDefault(withDefault(email, "nobody"))).toBeUndefined();
      expect(statedDefault(withDefault(email, "nobody@example.com"))).toBe("nobody@example.com");
      expect(statedDefault(withDefault(url, "www.example.com"))).toBeUndefined();
      expect(statedDefault(withDefault(url, "https://example.com"))).toBe("https://example.com");
      // Shaped like a uuid and of no version: the validator refuses it sent,
      // so it is no value for a record to be given unasked.
      expect(
        statedDefault(withDefault(uuid, "11111111-1111-1111-1111-111111111111")),
      ).toBeUndefined();
      // A format that only picks a control checks nothing.
      expect(statedDefault(withDefault({ kind: "string", format: "phone" }, "none"))).toBe("none");

      const outcome = derive([withDefault(email, "nobody", "contact")]);

      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
        ["resource/default-ignored", ["contact"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain("being an email address");
    });

    it("is text its format takes and keeps in another spelling, which no request could have stored", () => {
      const url: FieldShape = { kind: "string", format: "url" };
      // Sent, it is stored without the spaces. Filled in as a default it is
      // not put through the validator, and was stored with them.
      const spaced = " https://example.com ";

      expect(statedDefault(withDefault(url, spaced))).toBeUndefined();
      expect(statedDefault(withDefault(url, spaced.trim()))).toBe("https://example.com");
      // Text of no format is kept as it is written, spaces and all.
      expect(statedDefault(withDefault(text, spaced))).toBe(spaced);

      const outcome = derive([withDefault(url, spaced, "homepage")]);

      expect(outcome.diagnostics.map((entry) => [entry.code, entry.path])).toEqual([
        ["resource/default-ignored", ["homepage"]],
      ]);
      expect(outcome.diagnostics[0]?.message).toContain(
        'being written the way the field keeps it ("https://example.com")',
      );
    });

    it("leaves a server-owned field with nothing to fill it, which the run then also says", () => {
      const outcome = derive([
        {
          ...field("level", atLeastFive, {
            optional: true,
            readOnly: true,
            requiredInOutput: true,
          }),
          defaultValue: 1,
        },
      ]);

      if (outcome.kind === "failed") throw new Error("resource did not derive");

      // Not filled with a value its own table would refuse: asked of the app.
      expect(defaultedFields(outcome.value)).toEqual([]);
      expect(suppliedFields(outcome.value).map((entry) => entry.name)).toEqual(["level"]);
      expect(outcome.diagnostics.map((entry) => entry.code)).toEqual([
        "resource/managed-unfilled",
        "resource/default-ignored",
      ]);
    });
  });

  it("can be null without the schema calling it nullable, where the field has no type", () => {
    const anything: FieldShape = { kind: "unsupported", reason: "the schema sets no type" };

    expect(holdsNull(field("note", text))).toBe(false);
    expect(holdsNull(field("note", text, { nullable: true }))).toBe(true);
    // Validated as `z.unknown()`, which takes null like anything else.
    expect(holdsNull(field("payload", anything))).toBe(true);
    expect(holdsNull(field("scan", { kind: "file", multiple: false }))).toBe(true);
    expect(holdsNull(field("either", { kind: "union", variants: [text, anything] }))).toBe(true);
    expect(holdsNull(field("either", { kind: "union", variants: [text, whole] }))).toBe(false);
    expect(holdsNull(field("lines", { kind: "array", of: anything }))).toBe(false);
  });
});

describe("names", () => {
  it("derives the plural and the URL segment from the name", () => {
    expect(resource(one, {}, "Order")).toMatchObject({ plural: "Orders", slug: "orders" });
    expect(resource(one, {}, "PurchaseOrder")).toMatchObject({
      plural: "PurchaseOrders",
      slug: "purchase-orders",
    });
    expect(resource(one, {}, "Category")).toMatchObject({
      plural: "Categories",
      slug: "categories",
    });
    expect(resource(one, {}, "Box")).toMatchObject({ plural: "Boxes", slug: "boxes" });
  });

  it("takes an irregular plural from the caller", () => {
    expect(resource(one, { plural: "People" }, "Person")).toMatchObject({
      plural: "People",
      slug: "people",
    });
  });

  it("refuses a plural with no letter or digit in it, which names no folder and no path", () => {
    // The URL segment is the plural's words, and this has none. The resource
    // was generated all the same: its files went straight into the directory
    // every resource's folder is created in, and it was mounted at "/".
    const outcomes = ["!!!", "-", " "].map((plural) => derive(one, { plural }, "Person"));

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["failed", "failed", "failed"]);
    expect(outcomes.map((outcome) => outcome.diagnostics.map((entry) => entry.code))).toEqual(
      outcomes.map(() => ["resource/plural-unusable"]),
    );
    expect(outcomes[0]?.diagnostics[0]?.severity).toBe("error");
    expect(outcomes[0]?.diagnostics[0]?.message).toContain('"!!!"');
    expect(outcomes[0]?.diagnostics[0]?.message).toContain("--plural");
  });

  it("refuses a plural with no letter from a to z and no digit, for the same empty folder and path", () => {
    // It has letters, and a table is named by them (see db-postgres,
    // `tableName`). A folder and a path are made of ASCII words, though, and
    // it has none of those: both were "", as for "!!!".
    const outcomes = ["顧客", "Заказы", "ÄÖÜ"].map((plural) => derive(one, { plural }, "Customer"));

    expect(outcomes.map((outcome) => outcome.kind)).toEqual(["failed", "failed", "failed"]);
    expect(outcomes.map((outcome) => outcome.diagnostics.map((entry) => entry.code))).toEqual(
      outcomes.map(() => ["resource/plural-unusable"]),
    );
    expect(outcomes[0]?.diagnostics[0]?.severity).toBe("error");
    expect(outcomes[0]?.diagnostics[0]?.message).toContain('"顧客"');
    expect(outcomes[0]?.diagnostics[0]?.message).toContain("no letter from a to z and no digit");
    expect(outcomes[0]?.diagnostics[0]?.message).toContain("--plural");
    // With ASCII words beside its own letters it names all three.
    expect(resource(one, { plural: "顧客 Customers" }, "Customer")).toMatchObject({
      plural: "顧客 Customers",
      slug: "customers",
    });
    expect(resource(one, { plural: "2024" }, "Customer").slug).toBe("2024");
  });

  it("refuses a plural with a character in it that nobody can see", () => {
    // It is a flag somebody pasted, and it names a folder, a path and a
    // table. Made from its number, so that this file holds none.
    const outcome = derive(one, { plural: `Peo${String.fromCodePoint(0x200b)}ple` }, "Person");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics).toEqual([
      {
        severity: "error",
        code: "schema/hidden-character",
        message:
          'The plural "Peo<U+200B>ple" holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 4. A name is typed by people and compared exactly, so nothing was written. Write it without that character. Where the character was not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves it out.',
      },
    ]);
  });

  it("warns of a plural that is not in Unicode's normal form, and uses it as it stands", () => {
    // An "e" and a combining acute accent, made from their numbers.
    const loose = `Caf${String.fromCodePoint(0x65, 0x301)}s`;
    const outcome = derive(one, { plural: loose }, "Cafe");

    expect(outcome.kind).toBe("ok");
    expect(outcome.kind === "ok" ? outcome.value.plural : "").toBe(loose);
    expect(
      outcome.diagnostics
        .filter((entry) => entry.code === "schema/not-normalized")
        .map((entry) => `${entry.severity}: ${entry.message}`),
    ).toEqual([
      `warning: The plural "${loose}" is not in Unicode's normal form NFC: from character 4 it is U+0065 U+0301 U+0073, where the NFC spelling is U+00E9 U+0073. The two spellings draw alike and do not compare equal, so the name typed somewhere else may not be this one. It is written as it stands. The NFC spelling is "Caf${String.fromCodePoint(0xe9)}s".`,
    ]);
  });

  it("refuses an option no record could hold, by the field that lists it", () => {
    const options = (...values: readonly (string | number)[]): FieldShape => ({
      kind: "enum",
      options: values.map((value) => ({ value, label: String(value) })),
    });
    const outcome = derive([
      field("status", options("open", "a\0b")),
      field("codes", { kind: "array", of: options(`x${String.fromCharCode(0xdc00)}`, 1) }),
      field("address", {
        kind: "object",
        fields: [{ ...field("kind", options("\0")), path: ["address", "kind"] }],
      }),
      // A whole surrogate pair is a character, and a number holds none.
      field("mood", options("😀", 0)),
    ]);

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((entry) => [entry.severity, entry.code, entry.path])).toEqual([
      ["error", "resource/option-unstorable", ["status"]],
      ["error", "resource/option-unstorable", ["codes"]],
      ["error", "resource/option-unstorable", ["address", "kind"]],
    ]);
    // Named as JSON spells it, since the character itself cannot be shown.
    expect(outcome.diagnostics[0]?.message).toContain('"status" lists the option "a\\u0000b"');
    expect(outcome.diagnostics[2]?.message).toContain('"address.kind"');
  });

  it("pluralizes conservatively", () => {
    expect(["day", "status", "match", "pet"].map(pluralize)).toEqual([
      "days",
      "statuses",
      "matches",
      "pets",
    ]);
  });

  it("refuses a name the generated modules already use for something else", () => {
    // `Record` and `Response` are ordinary things to call an entity, and each
    // used to be generated without a word into modules that did not compile.
    const refused = ["Record", "Response", "Promise", "Readonly", "Date", "Row", "SqlClient"].map(
      (name) => derive([field("total", whole)], {}, name),
    );

    expect(refused.map((outcome) => outcome.kind)).toEqual(refused.map(() => "failed"));
    expect(refused.map((outcome) => outcome.diagnostics.map((entry) => entry.code))).toEqual(
      refused.map(() => ["resource/name-reserved"]),
    );
    expect(refused[0]?.diagnostics[0]?.severity).toBe("error");
    expect(refused[0]?.diagnostics[0]?.message).toContain('"Record"');
    expect(refused[0]?.diagnostics[0]?.message).toContain("--name");
    expect(refused[0]?.diagnostics[0]?.message).toContain(`"name" in a project's config`);
  });

  it("refuses every name on the list, and none that only resembles one", () => {
    const kindOf = (name: string): string => derive([field("total", whole)], {}, name).kind;

    expect(RESERVED_NAMES.map(kindOf)).toEqual(RESERVED_NAMES.map(() => "failed"));
    // The suffixes the generated names are built with, which are not names
    // those modules use on their own, and a few near misses.
    expect(
      ["Key", "Page", "Input", "Client", "Repository", "Records", "Requests", "Dates", "Reply"].map(
        kindOf,
      ),
    ).toEqual(Array.from({ length: 9 }, () => "ok"));
    expect(new Set(RESERVED_NAMES).size).toBe(RESERVED_NAMES.length);
  });

  it("reports a reserved name and an unusable key together, not one per run", () => {
    const outcome = derive([field("total", whole)], { key: "sku" }, "Record");

    expect(outcome.kind).toBe("failed");
    expect(outcome.diagnostics.map((entry) => entry.code)).toEqual([
      "resource/name-reserved",
      "resource/key-unusable",
    ]);
  });
});

describe("what a list can be narrowed by", () => {
  const choice = (...values: readonly (string | number)[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: String(value) })),
  });

  it("is the client's own text, true-or-false, whole-number and uuid fields, in schema order", () => {
    const order = resource([
      field("id", uuid),
      field("status", choice("open", "shipped")),
      field("total", whole),
      field("gift", { kind: "boolean" }, { optional: true }),
      field("note", text, { optional: true, nullable: true }),
      field("customer", uuid),
    ]);

    expect(filterFields(order)).toEqual([
      { name: "status", kind: "text" },
      { name: "total", kind: "integer" },
      { name: "gift", kind: "boolean" },
      { name: "note", kind: "text" },
      { name: "customer", kind: "uuid" },
    ]);
  });

  it("leaves out a key that is a uuid, which a record is read by", () => {
    // The key the schema names, and the one a schema with none is given.
    expect(filterFields(resource([field("id", uuid), field("code", text)]))).toEqual([
      { name: "code", kind: "text" },
    ]);
    expect(filterFields(resource([field("code", text)]))).toEqual([{ name: "code", kind: "text" }]);
    // A uuid that is not the key narrows, whatever the key is.
    expect(
      filterFields(resource([field("sku", text), field("thread", uuid)], { key: "sku" })),
    ).toEqual([
      { name: "sku", kind: "text" },
      { name: "thread", kind: "uuid" },
    ]);
  });

  it("leaves out what has no plain equal: a fraction, a date, a number among choices", () => {
    const order = resource([
      field("price", { kind: "number", integer: false }),
      field("placedOn", { kind: "date", time: false, encoding: "iso-string" }),
      field("size", choice(1, 2, 3)),
      field("grade", choice("a", 1)),
      field("lines", { kind: "array", of: text }),
      field("address", { kind: "object", fields: [field("city", text)] }),
      field("code", text),
    ]);

    expect(filterFields(order)).toEqual([{ name: "code", kind: "text" }]);
  });

  it("leaves out a secret, which a query string is no place for", () => {
    const account = resource([
      field("pin", { kind: "string", format: "password" }),
      field("email", { kind: "string", format: "email" }),
    ]);

    // Text like any other to a column, and not something to ask a list about:
    // the answer would say whether anybody holds that secret.
    expect(filterFields(account)).toEqual([{ name: "email", kind: "text" }]);
  });

  it("leaves out what the server owns, and a field named like a parameter the list reads", () => {
    const order = resource([
      field("sku", text),
      field("createdAt", instant, { readOnly: true }),
      field("limit", whole),
      field("offset", text),
      field("after", text),
      field("sort", text),
      field("region", text),
    ]);

    expect(LIST_PARAMETERS).toContain(AFTER_PARAMETER);
    expect(filterFields(order)).toEqual([
      { name: "sku", kind: "text" },
      { name: "region", kind: "text" },
    ]);
  });

  it("is nothing for a resource that has no list", () => {
    const order = resource([field("sku", text)], { operations: ["read", "create"] });

    expect(filterFields(order)).toEqual([]);
  });
});

describe("what a place in a list holds", () => {
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };

  it("is, in the list's own order, each stamp of when a record was made", () => {
    const order = resource([
      field("sku", text),
      field("createdOn", day, { readOnly: true, optional: true }),
      field("createdAt", instant, { readOnly: true }),
      field("updatedAt", instant, { readOnly: true }),
    ]);

    // A day by the calendar and a point in time to the millisecond, and one a
    // record may not have after every one that has it.
    expect(ownOrderFields(order)).toEqual([
      { name: "createdOn", kind: "date", blank: true },
      { name: "createdAt", kind: "instant", blank: false },
    ]);
    expect(placeFields(order, undefined)).toEqual(ownOrderFields(order));
  });

  it("says where a new record lands in the list's own order", () => {
    const stamped = (...stamps: readonly FieldNode[]): Resource =>
      resource([field("sku", text), ...stamps]);

    // Last only by a point in time. A day leaves the day's records in the
    // order of their keys, and no stamp leaves the whole list so, where a new
    // key is as likely before a place as after it.
    expect(newRecordPlace(stamped(field("createdAt", instant, { readOnly: true })))).toBe("last");
    expect(
      newRecordPlace(
        stamped(
          field("createdOn", day, { readOnly: true }),
          field("createdAt", instant, { readOnly: true }),
        ),
      ),
    ).toBe("last");
    expect(newRecordPlace(stamped(field("createdOn", day, { readOnly: true })))).toBe("inItsDay");
    expect(newRecordPlace(stamped())).toBe("anywhere");
    // A stamp of the last write is no stamp of the making.
    expect(newRecordPlace(stamped(field("updatedAt", instant, { readOnly: true })))).toBe(
      "anywhere",
    );
  });

  it("is nothing but the key where no record is stamped, and for a sort by the key", () => {
    const order = resource([field("sku", text), field("total", whole)], { key: "sku" });
    const [bySku, byTotal] = sortFields(order);

    expect(ownOrderFields(order)).toEqual([]);
    expect(placeFields(order, undefined)).toEqual([]);
    expect(placeFields(order, bySku)).toEqual([]);
    expect(placeFields(order, byTotal)).toEqual([{ name: "total", kind: "number", blank: false }]);
  });

  it("is, for a sort, the one field it is by, and not the stamps", () => {
    const order = resource([
      field("sku", text),
      field("note", text, { optional: true }),
      field("createdAt", instant, { readOnly: true }),
    ]);
    const byNote = sortFields(order).find(({ name }) => name === "note");

    expect(placeFields(order, byNote)).toEqual([{ name: "note", kind: "text", blank: true }]);
  });

  it("has room, over every order, for each such field once", () => {
    const order = resource(
      [
        field("sku", text),
        field("note", text, { optional: true }),
        field("createdAt", instant, { readOnly: true }),
      ],
      { key: "sku" },
    );

    // The stamp is what the list's own order reads and a field it can be
    // sorted by, and is here once. The key is never among them.
    expect(placeHeldFields(order).map(({ name }) => name)).toEqual(["createdAt", "note"]);
  });

  it("is nothing for a resource that has no list", () => {
    const order = resource([field("createdAt", instant, { readOnly: true })], {
      operations: ["read", "create"],
    });

    expect(ownOrderFields(order)).toEqual([]);
    expect(placeHeldFields(order)).toEqual([]);
  });

  it("says in four ways why a cursor is refused", () => {
    expect(Object.keys(CURSOR_MESSAGES)).toEqual(["offset", "byOffset", "unreadable", "order"]);
  });
});

describe("which orders a list is read on from a cursor in", () => {
  const upTo = (most: number): FieldShape => ({ kind: "string", max: { value: most } });
  const choice = (...values: readonly string[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: value })),
  });
  const order = resource([
    field("sku", text),
    field("name", upTo(CURSOR_TEXT_MAX)),
    field("notes", upTo(CURSOR_TEXT_MAX + 1)),
    field("body", text, { optional: true }),
    field("email", { kind: "string", format: "email" }),
    field("status", choice("open", "closed")),
    field("essay", choice("short", "x".repeat(CURSOR_TEXT_MAX + 1))),
    field("total", whole),
    field("owner", { kind: "string", format: "uuid" }),
    field("createdAt", instant, { readOnly: true }),
  ]);
  it("is the list's own, and every sort but one by text with no small maximum", () => {
    // The stamp and the key are short whatever a record holds.
    expect(readOnByCursor(order, undefined)).toBe(true);
    expect(
      sortFields(order)
        .filter((sort) => readOnByCursor(order, sort))
        .map(({ name }) => name),
    ).toEqual(["id", "name", "status", "total", "owner", "createdAt"]);
    // Text with no maximum, a format that is text all the same, text a
    // character over, and a choice one of whose words is.
    const orders = cursorOrders(order);

    expect(orders.kind).toBe("some");
    expect(orders.kind === "some" && orders.byOffset.map(({ name }) => name)).toEqual([
      "sku",
      "notes",
      "body",
      "email",
      "essay",
    ]);
    expect(orders.kind === "some" && orders.byCursor.map(({ name }) => name)).toEqual([
      "id",
      "name",
      "status",
      "total",
      "owner",
      "createdAt",
    ]);
  });

  it("is every order where the key and every text a list is sorted by are held to the cap", () => {
    const keyed = resource(
      [
        field("sku", upTo(CURSOR_TEXT_MAX)),
        field("name", upTo(CURSOR_TEXT_MAX)),
        field("total", whole),
      ],
      { key: "sku" },
    );

    expect(cursorOrders(keyed)).toEqual({ kind: "every" });
    expect(cursorOrders(resource([field("id", uuid), field("total", whole)]))).toEqual({
      kind: "every",
    });
    expect(cursorOrders(resource([field("id", whole), field("total", whole)]))).toEqual({
      kind: "every",
    });
  });

  it("is no order at all where the key is text with no small maximum", () => {
    // A place holds the key in every order, so no order is spared: not the
    // list's own, not a sort by a number, and not a sort by the key itself.
    const none = [
      text,
      upTo(CURSOR_TEXT_MAX + 1),
      { kind: "string", format: "email" } as const,
    ].map((key) =>
      resource([field("sku", key), field("name", upTo(8)), field("total", whole)], {
        key: "sku",
      }),
    );

    expect(none.map(cursorOrders)).toEqual(none.map(() => ({ kind: "none" })));
    expect(
      none.flatMap((keyed) =>
        [undefined, ...sortFields(keyed)].map((sort) => readOnByCursor(keyed, sort)),
      ),
    ).toEqual(none.flatMap((keyed) => [undefined, ...sortFields(keyed)].map(() => false)));
  });

  it("does not hold a key the server mints to the cap, since what it mints is a uuid", () => {
    const minted = resource([field("id", text, { readOnly: true }), field("name", upTo(8))]);

    expect(minted.key).toEqual(expect.objectContaining({ type: "string", mintedBy: "server" }));
    expect(cursorOrders(minted)).toEqual({ kind: "every" });
  });
});

describe("what a list can be sorted by", () => {
  const choice = (...values: readonly (string | number)[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: String(value) })),
  });
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };

  it("is every top-level field whose values have an order, the server's own included", () => {
    const order = resource([
      field("id", uuid),
      field("status", choice("open", "shipped")),
      field("size", choice(1, 2.5)),
      field("total", whole),
      field("price", { kind: "number", integer: false }),
      field("gift", { kind: "boolean" }),
      field("customer", uuid),
      field("placedOn", day),
      field("createdAt", instant, { readOnly: true }),
    ]);

    expect(sortFields(order)).toEqual([
      { name: "id", kind: "uuid", blank: false },
      { name: "status", kind: "text", blank: false },
      { name: "size", kind: "number", blank: false },
      { name: "total", kind: "number", blank: false },
      { name: "price", kind: "number", blank: false },
      { name: "gift", kind: "boolean", blank: false },
      { name: "customer", kind: "uuid", blank: false },
      { name: "placedOn", kind: "date", blank: false },
      { name: "createdAt", kind: "instant", blank: false },
    ]);
  });

  it("puts a key the schema does not have first, by the kind of key it is", () => {
    expect(sortFields(resource([field("total", whole)]))).toEqual([
      { name: "id", kind: "uuid", blank: false },
      { name: "total", kind: "number", blank: false },
    ]);
    expect(
      sortFields(resource([field("sku", text), field("total", whole)], { key: "sku" })),
    ).toEqual([
      { name: "sku", kind: "text", blank: false },
      { name: "total", kind: "number", blank: false },
    ]);
  });

  it("says which fields a record may hold nothing in", () => {
    const order = resource([
      field("note", text, { optional: true }),
      field("dueOn", day, { nullable: true }),
      field("filled", text, { optional: true, requiredInOutput: true }),
      field("total", whole),
    ]);

    expect(sortFields(order).map(({ name, blank }) => [name, blank])).toEqual([
      ["id", false],
      ["note", true],
      ["dueOn", true],
      ["filled", false],
      ["total", false],
    ]);
  });

  it("takes a date held as a Date for a point in time, as storage does", () => {
    const meeting = resource([
      field("startsAt", { kind: "date", time: false, encoding: "date-object" }),
    ]);

    expect(sortFields(meeting)).toContainEqual({ name: "startsAt", kind: "instant", blank: false });
  });

  it("leaves out what has no order", () => {
    const order = resource([
      field("grade", choice("a", 1)),
      field("lines", { kind: "array", of: text }),
      field("address", { kind: "object", fields: [field("city", text)] }),
      field("anything", { kind: "unsupported", reason: "no type" }),
      // Text, with an order, and not one to show anybody.
      field("pin", { kind: "string", format: "password" }),
      field("sort", text),
      field("limit", whole),
    ]);

    // `sort` and `limit` are not filters, and are fields a list goes by all
    // the same: `sort=limit` reads as nothing else.
    expect(sortFields(order).map((entry) => entry.name)).toEqual(["id", "sort", "limit"]);
  });

  it("leaves out a name that starts with the sign only where the rest of it is a field too", () => {
    const names = (
      fields: readonly FieldNode[],
      options: ResourceOptions = {},
    ): readonly string[] => sortFields(resource(fields, options)).map((entry) => entry.name);

    // `sort=-odd` has one reading here, so the field is offered: by its own
    // name from the bottom, and as `--odd` from the top.
    expect(names([field("-odd", text)])).toEqual(["id", "-odd"]);
    // Here it has two, and it is `total` from the top.
    expect(names([field("-total", whole), field("total", whole)])).toEqual(["id", "total"]);
    // A field with no order is not one `sort=-lines` could mean.
    expect(names([field("-lines", text), field("lines", { kind: "array", of: text })])).toEqual([
      "id",
      "-lines",
    ]);
    // Left out for one that is offered, and not for one that was itself left
    // out: `sort=--x` has one reading once `-x` has given way to `x`.
    expect(names([field("--x", text), field("-x", text), field("x", text)])).toEqual([
      "id",
      "--x",
      "x",
    ]);
    expect(names([field("---x", text), field("--x", text), field("-x", text)])).toEqual([
      "id",
      "---x",
      "-x",
    ]);
  });

  it("always has something for a list to be sorted by", () => {
    const names = (
      fields: readonly FieldNode[],
      options: ResourceOptions = {},
    ): readonly string[] => sortFields(resource(fields, options)).map((entry) => entry.name);

    // A key that starts with the sign, and nothing else with an order.
    expect(
      names([field("-sku", text), field("lines", { kind: "array", of: text })], { key: "-sku" }),
    ).toEqual(["-sku"]);
    // The key gives way to the field `sort=-sku` could mean, which stays.
    expect(names([field("-sku", text), field("sku", text)], { key: "-sku" })).toEqual(["sku"]);
  });

  it("is nothing for a resource that has no list", () => {
    expect(sortFields(resource([field("sku", text)], { operations: ["read", "create"] }))).toEqual(
      [],
    );
  });
});

describe("what a list can be narrowed to a range of", () => {
  const choice = (...values: readonly (string | number)[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: String(value) })),
  });
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const fraction: FieldShape = { kind: "number", integer: false };

  it("is every top-level whole number, fraction, day and point in time, in schema order", () => {
    const order = resource([
      field("status", text),
      field("total", whole),
      field("price", fraction),
      field("dueOn", day, { optional: true, nullable: true }),
      field("placedAt", instant),
    ]);

    // Each with the two parameters that ask: its name, and a suffix.
    expect(rangeFields(order)).toEqual([
      { name: "total", kind: "integer", from: "total.from", to: "total.to" },
      { name: "price", kind: "number", from: "price.from", to: "price.to" },
      { name: "dueOn", kind: "date", from: "dueOn.from", to: "dueOn.to" },
      { name: "placedAt", kind: "instant", from: "placedAt.from", to: "placedAt.to" },
    ]);
    expect([RANGE_FROM, RANGE_TO]).toEqual([".from", ".to"]);
  });

  it("includes what the server owns, and a key the schema declares as a number", () => {
    const order = resource([
      field("id", whole, { readOnly: true }),
      field("sku", text),
      field("createdAt", instant, { readOnly: true }),
      field("updatedAt", instant, { readOnly: true }),
      field("revision", whole, { readOnly: true, optional: true }),
    ]);

    // "Made since Monday" is asked of a stamp, which no client sends.
    expect(rangeFields(order).map(({ name, kind }) => [name, kind])).toEqual([
      ["id", "integer"],
      ["createdAt", "instant"],
      ["updatedAt", "instant"],
      ["revision", "integer"],
    ]);
    // None of them is a filter, which is of what a client sends.
    expect(filterFields(order).map(({ name }) => name)).toEqual(["sku"]);
  });

  it("has nothing for a key the schema does not have, which is no number", () => {
    expect(rangeFields(resource([field("sku", text)]))).toEqual([]);
  });

  it("takes a date held as a Date for a point in time, as storage does", () => {
    const meeting = resource([
      field("startsAt", { kind: "date", time: false, encoding: "date-object" }),
      field("heldOn", day),
    ]);

    expect(rangeFields(meeting).map(({ name, kind }) => [name, kind])).toEqual([
      ["startsAt", "instant"],
      ["heldOn", "date"],
    ]);
  });

  it("leaves out what has no range: text, a choice, a uuid, a list, what is nested", () => {
    const order = resource([
      field("code", text),
      field("customer", uuid),
      field("status", choice("open", "shipped")),
      // In an order, and asked for by name: its values are the few listed.
      field("size", choice(1, 2, 3)),
      field("gift", { kind: "boolean" }),
      field("lines", { kind: "array", of: whole }),
      field("address", { kind: "object", fields: [field("floor", whole)] }),
      field("anything", { kind: "unsupported", reason: "no type" }),
      // Text, and so not a range whatever it holds: a secret has none to leave out.
      field("pin", { kind: "string", format: "password" }),
    ]);

    expect(rangeFields(order)).toEqual([]);
  });

  it("leaves out a field named like a parameter the list reads for itself", () => {
    const order = resource([
      field("limit", whole),
      field("offset", whole),
      field("after", whole),
      field("sort", whole),
      field("total", whole),
    ]);

    // `limit.from` beside a `limit` that means something else.
    expect(LIST_PARAMETERS).toEqual(["limit", "offset", "after", "sort"]);
    expect(rangeFields(order).map(({ name }) => name)).toEqual(["total"]);
  });

  it("gives way where a filter already has either of its two names, both ends at once", () => {
    const names = (fields: readonly FieldNode[]): readonly string[] =>
      rangeFields(resource(fields)).map(({ name }) => name);

    // `?total.from=5` is already the records that hold exactly 5 there.
    expect(names([field("total", whole), field("total.from", whole)])).toEqual(["total.from"]);
    // Half a range is not offered: `total.from` is free here and is not read.
    expect(names([field("total", whole), field("total.to", text)])).toEqual([]);
    // The field that took the name keeps its own range, where it has one.
    expect(rangeFields(resource([field("total", whole), field("total.from", whole)]))).toEqual([
      {
        name: "total.from",
        kind: "integer",
        from: "total.from.from",
        to: "total.from.to",
      },
    ]);
    expect(
      filterFields(resource([field("total", whole), field("total.from", whole)])).map(
        ({ name }) => name,
      ),
    ).toEqual(["total", "total.from"]);
  });

  it("keeps its range beside a field of that name that is no filter", () => {
    const names = (fields: readonly FieldNode[]): readonly string[] =>
      rangeFields(resource(fields)).map(({ name }) => name);

    // No list reads `?placedAt.from=` as anything else: a day is no filter, and
    // nor is what the server owns or a list.
    expect(names([field("placedAt", instant), field("placedAt.from", day)])).toEqual([
      "placedAt",
      "placedAt.from",
    ]);
    expect(
      names([field("total", whole), field("total.to", text, { readOnly: true, optional: true })]),
    ).toEqual(["total"]);
    expect(
      names([field("total", whole), field("total.from", { kind: "array", of: text })]),
    ).toEqual(["total"]);
  });

  it("is nothing for a resource that has no list", () => {
    const unlisted = resource([field("total", whole), field("placedAt", instant)], {
      operations: ["read", "create"],
    });

    expect(rangeFields(unlisted)).toEqual([]);
  });

  it("says in one place whether anything narrows a list, a range alone included", () => {
    expect(narrowsList(resource([field("code", text)]))).toBe(true);
    expect(narrowsList(resource([field("price", fraction)]))).toBe(true);
    expect(narrowsList(resource([field("lines", { kind: "array", of: text })]))).toBe(false);
    expect(narrowsList(resource([field("price", fraction)], { operations: ["read"] }))).toBe(false);
  });

  it("has words for an end of a range that cannot be read, one set for every generator", () => {
    // A whole number at an end of a range is told what a filter's is.
    expect(FILTER_MESSAGES.integer).toBe("Must be a whole number");
    expect(FILTER_MESSAGES.number).toBe("Must be a number");
    expect(FILTER_MESSAGES.day).toBe("Must be a day, as YYYY-MM-DD");
    expect(FILTER_MESSAGES.instant).toBe("Must be a date and time in UTC, as 2030-01-21T09:30:00Z");
  });
});

describe("what a list can be narrowed to the text a field contains", () => {
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const choice = (...values: readonly string[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: value })),
  });

  it("is the client's own text somebody types, in schema order, each with its parameter", () => {
    const order = resource([
      field("code", text),
      field("customer", uuid),
      field("status", choice("open", "shipped")),
      field("notes", { kind: "string", format: "multiline" }),
      field("email", { kind: "string", format: "email" }),
      field("pin", { kind: "string", format: "password" }),
      field("dueOn", day),
      field("placedAt", instant),
      field("total", whole),
      field("tags", { kind: "array", of: text }),
      field("note", text, { readOnly: true, optional: true }),
    ]);

    expect(containsFields(order)).toEqual([
      { name: "code", parameter: "code.contains" },
      { name: "notes", parameter: "notes.contains" },
      { name: "email", parameter: "email.contains" },
    ]);
    expect(CONTAINS).toBe(".contains");
  });

  it("gives way to a name the list already reads", () => {
    const names = (fields: readonly FieldNode[]): readonly string[] =>
      containsFields(resource(fields)).map(({ name }) => name);

    // `?title.contains=x` is already the records whose `title.contains` is x.
    expect(names([field("title", text), field("title.contains", text)])).toEqual([
      "title.contains",
    ]);
    // A field named for one of the list's own parameters has none.
    expect(names([field("sort", text), field("limit", text), field("code", text)])).toEqual([
      "code",
    ]);
    // A field that is no filter does not take the name.
    expect(
      names([field("title", text), field("title.contains", { kind: "array", of: text })]),
    ).toEqual(["title"]);
  });

  it("is nothing for a resource that has no list, and narrows one that has", () => {
    expect(containsFields(resource([field("code", text)], { operations: ["read"] }))).toEqual([]);
    expect(narrowsList(resource([field("code", text)]))).toBe(true);
  });

  it("has words of its own for text too long to look for", () => {
    expect(CONTAINS_MAX).toBe(200);
    expect(FILTER_MESSAGES.long).toBe("Must be at most 200 characters");
  });
});

describe("operations", () => {
  it("defaults to all five", () => {
    expect(resource(one).operations).toEqual(["list", "read", "create", "update", "delete"]);
  });

  it("keeps the canonical order whatever order was asked for", () => {
    expect(resource(one, { operations: ["create", "list"] }).operations).toEqual([
      "list",
      "create",
    ]);
  });
});

describe("one record that points at another", () => {
  const customer = referenceTarget(resource([field("name", text)], {}, "Customer"));
  const product = referenceTarget(resource([field("sku", text)], { key: "sku" }, "Product"));
  const slot = referenceTarget(resource([field("number", whole)], { key: "number" }, "Slot"));
  const others = [customer, product, slot];
  const refusals = (fields: readonly FieldNode[], options: ResourceOptions = { others }) =>
    derive(fields, options).diagnostics.map((entry) => `${entry.code}: ${entry.message}`);

  it("is the field and the resource it names", () => {
    const order = resource(
      [
        field("customerId", uuid, { references: { resource: "customer" } }),
        field("sku", text, { references: { resource: "Product" } }),
        field("slot", whole, { nullable: true, references: { resource: "slot" } }),
        field("note", text),
      ],
      { others },
    );

    expect(order.references).toEqual([
      { field: "customerId", to: customer },
      { field: "sku", to: product },
      { field: "slot", to: slot },
    ]);
    expect(customer).toEqual({
      name: "Customer",
      plural: "Customers",
      slug: "customers",
      key: { name: "id", type: "uuid", origin: "added", mintedBy: "server" },
      label: "name",
      operations: ["list", "read", "create", "update", "delete"],
    });
  });

  it("is empty for a resource that points at nothing", () => {
    expect(resource([field("note", text)]).references).toEqual([]);
    expect(resource([field("note", text)]).referencedBy).toEqual([]);
  });

  it("knows what points at it: its own fields, and those it is told of", () => {
    const order = resource([field("customerId", uuid, { references: { resource: "Customer" } })], {
      others,
    });
    const employee = resource(
      [field("managerId", uuid, { nullable: true, references: { resource: "Employee" } })],
      {},
      "Employee",
    );
    const told = referrersAmong([order, employee]);

    expect(told).toEqual([
      { to: "Customer", referrer: { from: referenceTarget(order), field: "customerId" } },
      { to: "Employee", referrer: { from: referenceTarget(employee), field: "managerId" } },
    ]);
    expect(
      resource(
        [field("name", text)],
        { referrers: [told[0]?.referrer].flatMap((one) => one ?? []) },
        "Customer",
      ).referencedBy,
    ).toEqual([{ from: referenceTarget(order), field: "customerId" }]);
    // Its own, found without being told, and not twice where it is told too.
    expect(
      resource(
        [field("managerId", uuid, { nullable: true, references: { resource: "Employee" } })],
        {
          referrers: told.map((one) => one.referrer).filter((one) => one.from.name === "Employee"),
        },
        "Employee",
      ).referencedBy,
    ).toEqual([{ from: referenceTarget(employee), field: "managerId" }]);
  });

  it("finds a resource by its name however the schema spelled it", () => {
    const purchase = referenceTarget(resource([field("note", text)], {}, "PurchaseOrder"));
    const named = (spelling: string) =>
      resource([field("orderId", uuid, { references: { resource: spelling } })], {
        others: [purchase],
      }).references[0]?.to.name;

    expect(
      ["PurchaseOrder", "purchase-order", "purchase_order", "purchase order"].map(named),
    ).toEqual(["PurchaseOrder", "PurchaseOrder", "PurchaseOrder", "PurchaseOrder"]);
  });

  // A resource's name leaves off the Schema its title ends in, and a field
  // that points at it by that title points at it.
  it("finds a resource by a title that ends in Schema, unless one is named so", () => {
    const titled = targetFromForm({
      ...form([field("note", text)], "Order"),
      titled: "OrderSchema",
    });
    const named = targetFromForm(form([field("total", whole)], "OrderSchema"));
    const line = [field("orderId", uuid, { references: { resource: "Order Schema" } })];
    const found = (others: readonly ReferenceTarget[]) =>
      resource(line, { others }, "Line").references[0]?.to.name;

    expect(found(titled)).toBe("Order");
    expect(found([...titled, ...named])).toBe("OrderSchema");

    // And one of its own kind, read with no other.
    const own = resourceFromForm({ ...form(line, "Order"), titled: "OrderSchema" });

    expect(own.kind === "ok" ? own.value.references[0]?.to.name : "").toBe("Order");
  });

  // The Order would be the wrong table to make the key to, and nothing would
  // say that it was: an Order Schema is another thing, which is not here yet.
  it("does not take an Order for an Order Schema that is not in the project", () => {
    const [refusal, ...more] = derive(
      [field("orderId", uuid, { references: { resource: "Order Schema" } })],
      { others: targetFromForm(form([field("note", text)], "Order")) },
      "Line",
    ).diagnostics;

    expect(more).toEqual([]);
    expect(refusal?.code).toBe("resource/reference-unusable");
    expect(refusal?.message).toContain("no resource of that name. It has Line, Order.");
  });

  it("lets a record point at one of its own kind, with no other resource known", () => {
    const employee = resource(
      [field("managerId", uuid, { nullable: true, references: { resource: "Employee" } })],
      {},
      "Employee",
    );

    expect(employee.references).toEqual([{ field: "managerId", to: referenceTarget(employee) }]);
  });

  it("refuses a name no resource of the project has, and says which there are", () => {
    expect(refusals([field("supplierId", uuid, { references: { resource: "Supplier" } })])).toEqual(
      [
        'resource/reference-unusable: "supplierId" points at a Supplier, and this project has no resource of that name. It has Order, Customer, Product, Slot. A resource is named as its schema is: by its title, the name it is selected by, or the "name" its entry in formation.config.json gives it.',
      ],
    );
  });

  it("refuses to point at another resource where the schema was read alone", () => {
    expect(
      refusals([field("customerId", uuid, { references: { resource: "Customer" } })], {}),
    ).toEqual([
      'resource/reference-unusable: "customerId" points at a Customer, and which resources there are is only known in a project: this schema was read alone. List both schemas in one formation.config.json and run `formation sync`, or take "x-formation-references" off the field.',
    ]);
  });

  it("refuses a field that is not what the other record's key is", () => {
    expect(
      refusals([
        field("customerId", text, { references: { resource: "Customer" } }),
        field("sku", uuid, { references: { resource: "Product" } }),
        field("slot", text, { references: { resource: "Slot" } }),
        field("tags", { kind: "array", of: uuid }, { references: { resource: "Customer" } }),
      ]).map((message) => message.split(", and this field is not.")[0]),
    ).toEqual([
      'resource/reference-unusable: "customerId" points at a Customer, whose key "id" is a UUID (`"type": "string", "format": "uuid"`, `z.uuid()`)',
      'resource/reference-unusable: "sku" points at a Product, whose key "sku" is text (`"type": "string"`, `z.string()`)',
      'resource/reference-unusable: "slot" points at a Slot, whose key "number" is a whole number (`"type": "integer"`, `z.int()`)',
      'resource/reference-unusable: "tags" points at a Customer, whose key "id" is a UUID (`"type": "string", "format": "uuid"`, `z.uuid()`)',
    ]);
  });

  it("refuses a record's own key as its pointer at another", () => {
    expect(
      refusals([field("id", uuid, { readOnly: true, references: { resource: "Customer" } })]),
    ).toEqual([
      "resource/reference-unusable: \"id\" is the key of an Order and cannot also be the key of a Customer: a record's own key is not another record's to delete or change. Give the Order a field of its own for the Customer it points at.",
    ]);
  });

  it("refuses one inside a nested value, which no column of its own holds", () => {
    expect(
      refusals([
        field("address", {
          kind: "object",
          fields: [
            {
              ...field("countryId", uuid, { references: { resource: "Customer" } }),
              path: ["address", "countryId"],
            },
          ],
        }),
      ]),
    ).toEqual([
      'resource/reference-unusable: "address.countryId" points at a Customer from inside a nested value. Only a record\'s own fields can: a nested value is stored whole, in one column, and nothing can hold part of it to another table. Move the field to the top of the schema, or take "x-formation-references" off it.',
    ]);
  });
});

describe("what a record is known by where another points at it", () => {
  const labelled = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
    resource(fields, options).label;
  const refusals = (fields: readonly FieldNode[], options: ResourceOptions) =>
    derive(fields, options).diagnostics.map((entry) => `${entry.code}: ${entry.message}`);

  it("is the first of name, title, label and displayName that is required text", () => {
    expect(labelled([field("title", text), field("name", text)])).toBe("name");
    expect(labelled([field("label", text), field("title", text)])).toBe("title");
    // However the schema spells it.
    expect(labelled([field("display_name", text)])).toBe("display_name");
    expect(labelled([field("DisplayName", text)])).toBe("DisplayName");
  });

  it("passes over one that may be empty, or that is not text", () => {
    expect(labelled([field("name", text, { optional: true }), field("title", text)])).toBe("title");
    expect(labelled([field("name", text, { nullable: true })])).toBeUndefined();
    expect(labelled([field("name", whole)])).toBeUndefined();
    expect(labelled([field("name", { kind: "string", format: "password" })])).toBeUndefined();
  });

  it("is none where there is no such field, and then the key is shown", () => {
    expect(labelled([field("note", text)])).toBeUndefined();
    expect("label" in resource([field("note", text)])).toBe(false);
  });

  it("is the field the config names, text or a number, and may be empty", () => {
    expect(labelled([field("name", text), field("code", text)], { label: "code" })).toBe("code");
    expect(labelled([field("seat", whole, { optional: true })], { label: "seat" })).toBe("seat");
  });

  it("refuses a field the config names that is not there, or holds no one line", () => {
    expect(refusals([field("name", text)], { label: "title" })).toEqual([
      'resource/label-unusable: "label" names "title", and there is no top-level field of that name. It has to be one of "name": a field of text or a number, which a record is shown by where another one points at it. Name one, or leave "label" out.',
    ]);
    expect(
      refusals([field("name", text), field("done", { kind: "boolean" })], { label: "done" }),
    ).toEqual([
      'resource/label-unusable: "label" names "done", which holds a boolean and not one line of text or a number, so it cannot stand for a record where another one points at it. Name a field of text or a number, or leave "label" out and the key is shown.',
    ]);
  });

  it("offers, for a name that is no field, the fields that can be the label and no other", () => {
    const account = [
      field("code", text),
      field("email", { kind: "string", format: "email" }, { nullable: true }),
      field("secret", { kind: "string", format: "password" }),
      field("tier", { kind: "enum", options: [{ value: "free", label: "Free" }] }),
      field("seats", whole, { optional: true }),
      field("active", { kind: "boolean" }),
      field("openedOn", { kind: "date", time: false, encoding: "iso-string" }),
    ];
    const [said = ""] = refusals(account, { label: "nope" });
    // The names it offers, as they are written: each between quotes.
    const offered = [
      ...(/It has to be one of ([^:]*):/.exec(said)?.[1] ?? "").matchAll(/"([^"]*)"/g),
    ].map((found) => found[1] ?? "");

    expect(offered).toEqual(["code", "email", "seats"]);
    // Each of them is taken, which is what offering one says.
    expect(offered.map((name) => refusals(account, { label: name }))).toEqual([[], [], []]);
    // And each field left out is one that would be refused on the next run.
    expect(
      ["secret", "tier", "active", "openedOn"].map((name) =>
        refusals(account, { label: name }).map((line) => line.split(":")[0]),
      ),
    ).toEqual([
      ["resource/label-unusable"],
      ["resource/label-unusable"],
      ["resource/label-unusable"],
      ["resource/label-unusable"],
    ]);
    expect(said).toBe(
      'resource/label-unusable: "label" names "nope", and there is no top-level field of that name. It has to be one of "code", "email", "seats": a field of text or a number, which a record is shown by where another one points at it. Name one, or leave "label" out.',
    );
  });

  it("offers none where no field can be the label, and says the key is shown", () => {
    expect(
      refusals(
        [
          field("done", { kind: "boolean" }),
          field("openedOn", { kind: "date", time: false, encoding: "iso-string" }),
        ],
        {
          label: "name",
        },
      ),
    ).toEqual([
      'resource/label-unusable: "label" names "name", and there is no top-level field of that name. No field here holds one line of text or a number, which is what a record is shown by where another one points at it. Leave "label" out, and the key is shown.',
    ]);
  });

  it("goes with the resource to whatever points at it, with what can be done to it", () => {
    const customer = resource([field("name", text)], { operations: ["read", "list"] }, "Customer");
    const order = resource([field("customerId", uuid, { references: { resource: "Customer" } })], {
      others: [referenceTarget(customer)],
    });

    expect(order.references[0]?.to).toMatchObject({
      label: "name",
      operations: ["list", "read"],
    });
    // And as a project reads each schema before any is a resource, with
    // what its list is asked by for the records whose label holds some text,
    // and what it is put in the label's order by.
    expect(
      targetFromForm(form([field("name", text)], "Customer"), { operations: ["read", "list"] }),
    ).toEqual([
      { ...referenceTarget(customer), labelContains: "name.contains", labelSort: "name" },
    ]);
    // Refused as a resource, and said there: here only left out.
    expect(
      targetFromForm(form([field("name", text)], "Customer"), { label: "nope" })[0]?.label,
    ).toBeUndefined();
  });

  it("says what its list is asked by for a label that holds some text, where it can be", () => {
    const labelContains = (
      fields: readonly FieldNode[],
      options: Parameters<typeof targetFromForm>[1] = {},
    ): string | undefined => targetFromForm(form(fields, "Customer"), options)[0]?.labelContains;
    const asSelf = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
      resource(
        [...fields, field("next", uuid, { optional: true, references: { resource: "Customer" } })],
        options,
        "Customer",
      ).references[0]?.to.labelContains;

    // Text somebody types: asked by its `.contains`, as the project reads it
    // and as the resource reads itself.
    expect(labelContains([field("name", text)])).toBe("name.contains");
    expect(asSelf([field("name", text)])).toBe("name.contains");
    // A label that is a number is shown, and not searched.
    expect(labelContains([field("code", whole)], { label: "code" })).toBeUndefined();
    expect(asSelf([field("code", whole)], { label: "code" })).toBeUndefined();
    // No label: the key is shown, and typed past the records a page holds.
    expect(labelContains([field("total", whole)])).toBeUndefined();
    // A list that cannot be asked for has nothing to ask.
    expect(labelContains([field("name", text)], { operations: ["read"] })).toBeUndefined();
    // Nor do routes formation did not write, which read no such parameter.
    const theirs = [field("id", uuid), field("name", text)];

    expect(labelContains(theirs)).toBe("name.contains");
    expect(labelContains(theirs, { heldElsewhere: true })).toBeUndefined();
  });

  it("says what its list is put in the label's order by, where the label has an order", () => {
    const labelSort = (
      fields: readonly FieldNode[],
      options: Parameters<typeof targetFromForm>[1] = {},
    ): string | undefined => targetFromForm(form(fields, "Customer"), options)[0]?.labelSort;
    const asSelf = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
      resource(
        [...fields, field("next", uuid, { optional: true, references: { resource: "Customer" } })],
        options,
        "Customer",
      ).references[0]?.to.labelSort;

    // By the label itself, as the project reads it and as the resource reads
    // itself: a list to pick from is looked down for a name.
    expect(labelSort([field("name", text)])).toBe("name");
    expect(asSelf([field("name", text)])).toBe("name");
    // A number has an order too, though nobody searches it.
    expect(labelSort([field("code", whole)], { label: "code" })).toBe("code");
    expect(asSelf([field("code", whole)], { label: "code" })).toBe("code");
    // No label: the list's own order.
    expect(labelSort([field("total", whole)])).toBeUndefined();
    // A list that cannot be asked for is put in no order.
    expect(labelSort([field("name", text)], { operations: ["read"] })).toBeUndefined();
    // Nor do routes formation did not write read a `sort` of formation's.
    expect(
      labelSort([field("id", uuid), field("name", text)], { heldElsewhere: true }),
    ).toBeUndefined();
  });
});

describe("a field the server fills with who created the record", () => {
  const author = field("author", text, { readOnly: true, caller: "creator" });
  const refusals = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
    derive(fields, options, "Message").diagnostics.map(
      (entry) => `${entry.code}: ${entry.message}`,
    );
  const refused = (stamped: FieldNode): readonly string[] =>
    refusals([field("body", text), stamped]);
  const because = (reasons: string): readonly string[] => [
    `resource/caller-unusable: "author" is said to be filled by the server with who is calling ("x-formation-caller"), and it cannot be: ${reasons}. Such a field is one of the record's own, required, read-only, and plain text with no rule of its own: \`"type": "string", "readOnly": true\` and listed in "required" in a document, \`z.string().readonly()\` in Zod.`,
  ];

  it("has a role of its own, and is no field the app has to fill", () => {
    const outcome = derive([field("body", text), author], {}, "Message");
    const message = resource([field("body", text), author], {}, "Message");

    expect(message.managed.map((entry) => [entry.name, entry.role])).toEqual([
      ["author", "created-by"],
    ]);
    expect(managedWith(message, "created-by").map((entry) => entry.name)).toEqual(["author"]);
    expect(managedWith(message, "other")).toEqual([]);
    // The two things said of a required read-only field nothing fills: a
    // warning, and a function the app is asked to write. Neither is true of
    // one the server fills.
    expect(outcome.diagnostics).toEqual([]);
    expect(suppliedFields(message)).toEqual([]);
    // Never sent, so never asked of whoever writes a record.
    expect(inputFields(message).map((entry) => entry.path)).toEqual([["body"]]);
  });

  it("takes the role by the keyword and not by the name", () => {
    // Named like a timestamp: the keyword still says what it is.
    const stamped = resource(
      [field("createdBy", text, { readOnly: true, caller: "creator" })],
      {},
      "Message",
    );
    // And a field that only has the name is read-only text nothing fills.
    const named = resource([field("author", text, { readOnly: true })], {}, "Message");

    expect(stamped.managed.map((entry) => entry.role)).toEqual(["created-by"]);
    expect(named.managed.map((entry) => entry.role)).toEqual(["other"]);
  });

  it("cannot narrow a list: whose a record is, is not something a caller types", () => {
    const message = resource([field("body", text), author], {}, "Message");

    expect(filterFields(message).map((entry) => entry.name)).toEqual(["body"]);
    expect(containsFields(message).map((entry) => entry.name)).toEqual(["body"]);
  });

  it("is refused where a client may send it", () => {
    expect(refused(field("author", text, { caller: "creator" }))).toEqual(
      because("it is not read-only, so a client may send it"),
    );
  });

  it("is refused where a record may hold nothing in it", () => {
    expect(refused({ ...author, optional: true })).toEqual(because("a record may leave it out"));
    expect(refused({ ...author, nullable: true })).toEqual(because("it may be null"));
  });

  it("is refused where its own rules would refuse somebody's name", () => {
    const withRule = (shape: FieldShape): readonly string[] => refused({ ...author, shape });
    const names = (rule: string): readonly string[] =>
      because(
        `its own rules refuse some callers' names (${rule}; a name is any text of up to ${CALLER_SUBJECT_MAX} characters)`,
      );

    expect(withRule({ kind: "string", format: "uuid" })).toEqual(names('the format "uuid"'));
    expect(withRule({ kind: "string", format: "email" })).toEqual(names('the format "email"'));
    expect(withRule({ kind: "string", max: { value: 255 } })).toEqual(
      names("at most 255 characters"),
    );
    expect(withRule({ kind: "string", min: { value: 2 } })).toEqual(names("at least 2 characters"));
    expect(withRule({ kind: "string", pattern: { value: "^[a-z]+$" } })).toEqual(
      names("the pattern ^[a-z]+$"),
    );
    // Rules no name breaks: a subject is one character or more, and no
    // longer than the server takes from whoever says who a caller is.
    expect(
      withRule({ kind: "string", min: { value: 1 }, max: { value: CALLER_SUBJECT_MAX } }),
    ).toEqual([]);
  });

  it("is refused where it is not text", () => {
    expect(refused({ ...author, shape: whole })).toEqual(because("it holds a number and not text"));
    expect(refused({ ...author, shape: { kind: "array", of: text } })).toEqual(
      because("it holds a list and not text"),
    );
  });

  it("says everything that is wrong with one field at once", () => {
    expect(refused(field("author", uuid, { optional: true, caller: "creator" }))).toEqual(
      because(
        `it is not read-only, so a client may send it; a record may leave it out; its own rules refuse some callers' names (the format "uuid"; a name is any text of up to ${CALLER_SUBJECT_MAX} characters)`,
      ),
    );
  });

  it("is refused as the record's key, which says which record and not whose", () => {
    expect(
      refusals(
        [field("body", text), field("author", text, { readOnly: true, caller: "creator" })],
        {
          key: "author",
        },
      ),
    ).toEqual(because("it is the record's key, which says which record and not whose"));
  });

  it("is refused inside a nested value, which is taken whole from whoever sends it", () => {
    const nested: FieldNode = {
      ...field("meta", { kind: "object", fields: [] }),
      shape: {
        kind: "object",
        fields: [{ ...author, path: ["meta", "author"] }],
      },
    };

    expect(refusals([field("body", text), nested])).toEqual([
      'resource/caller-unusable: "meta.author" is said to be filled by the server with who is calling ("x-formation-caller"), from inside a nested value. Only a record\'s own fields can be: a nested value is stored whole and taken whole from whoever sends it, so nothing in it is the server\'s alone to write. Move the field to the top of the schema, or take "x-formation-caller" off it.',
    ]);
  });

  it("is not held to any of it where the records are kept by an API formation did not write", () => {
    // Nothing here fills the field or stores it: the schema only describes
    // what that API answers with.
    expect(
      refusals(
        [field("id", uuid), field("body", text), field("author", uuid, { caller: "creator" })],
        { heldElsewhere: true },
      ),
    ).toEqual([]);
  });
});

describe("a field that is a record's state, and the moves between its words", () => {
  const words = (...values: readonly (string | number)[]): FieldShape => ({
    kind: "enum",
    options: values.map((value) => ({ value, label: String(value) })),
  });
  const FLOW = [
    { from: "draft", to: "submitted" },
    { from: "submitted", to: "approved" },
    { from: "submitted", to: "rejected" },
    { from: "rejected", to: "draft" },
  ];
  const status = field("status", words("draft", "submitted", "approved", "rejected"), {
    defaultValue: "draft",
    moves: FLOW,
  });
  const refusals = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
    derive(fields, options, "Claim").diagnostics.map((entry) => `${entry.code}: ${entry.message}`);
  const refused = (moved: FieldNode): readonly string[] => refusals([field("title", text), moved]);
  const because = (reasons: string): readonly string[] => [
    `resource/moves-unusable: "status" is said to be a record's state, with the moves between its words ("x-formation-moves"), and it cannot be: ${reasons}. Such a field is one of the record's own that a client writes, never null, and a closed set of text with a default that is one of its words: \`"enum": ["draft", "submitted"], "default": "draft"\` in a document, \`z.enum(["draft", "submitted"]).default("draft")\` in Zod. Each word it lists, and each word listed after one, is a word of that set.`,
  ];

  it("is on the resource, with the word a record starts as and every word there is", () => {
    const claim = resource([field("title", text), status], {}, "Claim");

    expect(claim.moves).toEqual({
      field: "status",
      start: "draft",
      words: ["draft", "submitted", "approved", "rejected"],
      moves: FLOW,
    });
    // A client's own to write: it is in what a create and a write take.
    expect(inputFields(claim).map((entry) => entry.path)).toEqual([["title"], ["status"]]);
    expect(derive([field("title", text), status], {}, "Claim").diagnostics).toEqual([]);
  });

  it("is absent from a resource whose schema says no such thing", () => {
    expect("moves" in resource([field("title", text)], {}, "Claim")).toBe(false);
    // The same field without the keyword is a field like any other.
    const { moves: _moves, ...plain } = status;

    expect("moves" in resource([plain], {}, "Claim")).toBe(false);
  });

  it("is a state that never changes where the keyword lists no move", () => {
    const fixed = resource([{ ...status, moves: [] }], {}, "Claim");

    expect(fixed.moves).toEqual({
      field: "status",
      start: "draft",
      words: ["draft", "submitted", "approved", "rejected"],
      moves: [],
    });
  });

  it("is read whether the schema requires the field or fills it in", () => {
    // Required, with a default: a create has to name it. Optional: the
    // validator fills the default in. Either is a record that starts somewhere.
    expect(resource([{ ...status, optional: true }], {}, "Claim").moves?.start).toBe("draft");
    expect(
      resource([{ ...status, optional: true, requiredInOutput: true }], {}, "Claim").moves?.start,
    ).toBe("draft");
  });

  it("says which words may follow a word, and none for a word it does not know", () => {
    const claim = resource([status], {}, "Claim");
    const moves = claim.moves;

    if (moves === undefined) throw new Error("no moves");

    expect(movesFrom(moves, "draft")).toEqual(["submitted"]);
    expect(movesFrom(moves, "submitted")).toEqual(["approved", "rejected"]);
    expect(movesFrom(moves, "approved")).toEqual([]);
    expect(movesFrom(moves, "archived")).toEqual([]);
    // The words some move leads to, in the field's own order.
    expect(movedTo(moves)).toEqual(["draft", "submitted", "approved", "rejected"]);
    expect(movedTo({ ...moves, moves: FLOW.slice(0, 2) })).toEqual(["submitted", "approved"]);
  });

  it("looks no word up on an object: the three every object has are words like any other", () => {
    const odd = resource(
      [
        field("status", words("__proto__", "constructor", "toString"), {
          defaultValue: "__proto__",
          moves: [
            { from: "__proto__", to: "constructor" },
            { from: "constructor", to: "toString" },
          ],
        }),
      ],
      {},
      "Claim",
    );
    const moves = odd.moves;

    if (moves === undefined) throw new Error("no moves");

    expect(moves.start).toBe("__proto__");
    expect(movesFrom(moves, "__proto__")).toEqual(["constructor"]);
    expect(movesFrom(moves, "constructor")).toEqual(["toString"]);
    // Nothing may follow it, and an object's own `toString` is no list of words.
    expect(movesFrom(moves, "toString")).toEqual([]);
    expect(movesFrom(moves, "valueOf")).toEqual([]);
    expect(movesFrom(moves, "hasOwnProperty")).toEqual([]);
  });

  it("is refused where it is not a closed set of text", () => {
    expect(refused({ ...status, shape: text })).toEqual(
      because("it holds text and not one of a closed set of words"),
    );
    expect(refused({ ...status, shape: whole, defaultValue: 1 })).toEqual(
      because("it holds a number and not one of a closed set of words"),
    );
    // Numbers, and a set that mixes the two.
    expect(refused({ ...status, shape: words(1, 2), defaultValue: 1, moves: [] })).toEqual(
      because("its options are not all text (a number is no word of a state)"),
    );
    expect(
      refused({ ...status, shape: words("draft", 2), defaultValue: "draft", moves: [] }),
    ).toEqual(because("its options are not all text (a number is no word of a state)"));
  });

  it("is refused where it may be null", () => {
    expect(refused({ ...status, nullable: true })).toEqual(
      because("it may be null, which is no word to move from or to"),
    );
  });

  it("is refused with no default, or one that is none of its words", () => {
    const none = because(
      'it has no default that is one of its words ("draft", "submitted", "approved", "rejected"), and a record needs a word to start as (a default that only one of several schemas joined by "allOf" states is not read: state it on the field itself)',
    );
    const { defaultValue: _defaultValue, ...bare } = status;

    expect(refused(bare)).toEqual(none);
    expect(
      refused({ ...status, defaultValue: "archived" }).filter((line) =>
        line.startsWith("resource/moves-unusable"),
      ),
    ).toEqual(none);
    expect(
      refused({ ...status, defaultValue: 3 }).filter((line) => line.includes("moves")),
    ).toEqual(none);
  });

  it("is refused where the server fills it, and so nobody moves it", () => {
    expect(
      refused({ ...status, readOnly: true }).filter((line) =>
        line.startsWith("resource/moves-unusable"),
      ),
    ).toEqual(because("it is read-only, so the server fills it and no request moves it"));
    expect(
      refused({ ...status, caller: "creator" }).filter((line) =>
        line.startsWith("resource/moves-unusable"),
      ),
    ).toEqual(
      because(
        'the server fills it with who is calling ("x-formation-caller"), and nobody moves that',
      ),
    );
  });

  it("is refused as the record's key", () => {
    // A closed set of words is no key at all, and is refused as one before
    // anything is asked about its moves.
    expect(refusals([field("title", text), status], { key: "status" })).toEqual([
      'resource/key-unusable: "status" cannot identify a record: a key is a string or a whole number, and this is an enum.',
    ]);
    // Text that is the key says so of its moves, beside what else is wrong.
    expect(refusals([field("title", text), { ...status, shape: text }], { key: "status" })).toEqual(
      because(
        "it is the record's key, which says which record and never changes; it holds text and not one of a closed set of words",
      ),
    );
  });

  it("is refused where a move names what is no word of the field", () => {
    expect(
      refused({
        ...status,
        moves: [
          { from: "draft", to: "sent" },
          { from: "archived", to: "draft" },
        ],
      }),
    ).toEqual(
      because(
        '"sent", "archived" are not of its words ("draft", "submitted", "approved", "rejected")',
      ),
    );
    // One an `allOf` took out of the set is no word of it either.
    expect(
      refused({ ...status, shape: words("draft", "submitted"), moves: FLOW.slice(0, 2) }),
    ).toEqual(because('"approved" is not one of its words ("draft", "submitted")'));
  });

  // A word with an empty list makes no pair, so it was dropped where the
  // schema was read and never asked about: `"aproved": []` went through in
  // silence, where `"aproved": ["draft"]` was refused. The documents say every
  // key is one of the field's words.
  it("is refused where a word given an empty list is no word of the field", () => {
    expect(
      refused({ ...status, moves: [{ from: "draft", to: "submitted" }], movesEmpty: ["bogus"] }),
    ).toEqual(
      because('"bogus" is not one of its words ("draft", "submitted", "approved", "rejected")'),
    );
    // With nothing else said, and beside a pair that is wrong too: each once.
    expect(refused({ ...status, moves: [], movesEmpty: ["aproved"] })).toEqual(
      because('"aproved" is not one of its words ("draft", "submitted", "approved", "rejected")'),
    );
    expect(
      refused({
        ...status,
        moves: [{ from: "draft", to: "sent" }],
        movesEmpty: ["sent", "archived", "approved"],
      }),
    ).toEqual(
      because(
        '"sent", "archived" are not of its words ("draft", "submitted", "approved", "rejected")',
      ),
    );
    // One an `allOf` took out of the set is no word of it either.
    expect(
      refused({
        ...status,
        shape: words("draft", "submitted"),
        moves: FLOW.slice(0, 1),
        movesEmpty: ["approved"],
      }),
    ).toEqual(because('"approved" is not one of its words ("draft", "submitted")'));
  });

  it("takes a word of the field with an empty list, which is a word nothing follows", () => {
    const stated = { ...status, moves: FLOW, movesEmpty: ["approved"] };
    const claim = resource([field("title", text), stated], {}, "Claim");

    expect(refused(stated)).toEqual([]);
    // What is generated from is the same with the word left out.
    expect(claim.moves).toEqual(resource([field("title", text), status], {}, "Claim").moves);
    // Every word of the field may be given one, the word a record starts as too.
    expect(
      refused({ ...status, moves: [], movesEmpty: ["draft", "submitted", "approved", "rejected"] }),
    ).toEqual([]);
    // And a word that has a list and an empty one is two lists for one word,
    // which a document cannot say and this does not guess at.
    expect(refused({ ...status, moves: FLOW, movesEmpty: ["draft"] })).toEqual([]);
  });

  it("is refused where a word lists itself, or lists a word twice", () => {
    expect(refused({ ...status, moves: [...FLOW, { from: "approved", to: "approved" }] })).toEqual(
      because('"approved" lists itself, and staying as it is is always allowed and never listed'),
    );
    expect(refused({ ...status, moves: [...FLOW, { from: "draft", to: "submitted" }] })).toEqual(
      because('a word is listed twice after the same word ("submitted" after "draft")'),
    );
  });

  it("says everything that is wrong with one field at once", () => {
    expect(
      refused({
        ...status,
        nullable: true,
        defaultValue: "archived",
        moves: [{ from: "draft", to: "draft" }],
      }),
    ).toEqual(
      because(
        'it may be null, which is no word to move from or to; it has no default that is one of its words ("draft", "submitted", "approved", "rejected"), and a record needs a word to start as (a default that only one of several schemas joined by "allOf" states is not read: state it on the field itself); "draft" lists itself, and staying as it is is always allowed and never listed',
      ),
    );
  });

  it("is refused inside a nested value, which is taken whole from whoever sends it", () => {
    const nested: FieldNode = {
      ...field("meta", { kind: "object", fields: [] }),
      shape: { kind: "object", fields: [{ ...status, path: ["meta", "status"] }] },
    };

    expect(refusals([field("title", text), nested])).toEqual([
      'resource/moves-unusable: "meta.status" is said to be a record\'s state ("x-formation-moves"), from inside a nested value. Only a record\'s own fields can be: a nested value is stored whole and taken whole from whoever sends it, so nothing holds one part of it to the word it was. Move the field to the top of the schema, or take "x-formation-moves" off it.',
    ]);
  });

  it("is refused of a second field: one field with moves a resource, for now", () => {
    expect(refusals([status, { ...status, path: ["stage"] }])).toEqual([
      'resource/moves-unusable: "stage" is said to be a record\'s state ("x-formation-moves"), and "status" is already. A resource has one field with moves, for now: take the keyword off one of them.',
    ]);
  });

  it("is not held to any of it where the records are kept by an API formation did not write", () => {
    const elsewhere = derive(
      [field("id", uuid), { ...status, nullable: true }],
      { heldElsewhere: true },
      "Claim",
    );

    expect(elsewhere.diagnostics).toEqual([]);
    // And nothing generated acts on moves that API keeps.
    expect(elsewhere.kind === "ok" && "moves" in elsewhere.value).toBe(false);
  });
});

describe("a value no two records share", () => {
  const short: FieldShape = { kind: "string", max: { value: 80 } };
  const alone = { unique: { within: [] } } as const;
  const inside = (...within: readonly string[]) => ({ unique: { within } });
  const said = (fields: readonly FieldNode[], options: ResourceOptions = {}) =>
    derive(fields, options).diagnostics.map((entry) => `${entry.code}: ${entry.message}`);
  const because = (name: string, reasons: string): string =>
    `resource/unique-unusable: "${name}" is said to be unique ("x-formation-unique"), and it cannot be: ${reasons}. The field, and each field it is unique within, is one of the record's own that holds one value: text, a number, true or false, a date, or one of a closed set.`;

  it("is on the resource, in the order of the fields that say so, and absent where none does", () => {
    const fields = [
      field("slug", short, alone),
      field("day", { kind: "date", time: false, encoding: "iso-string" }),
      field("seat", whole, inside("day", "open")),
      field("open", { kind: "boolean" }),
    ];

    expect(resource(fields).uniques).toEqual([
      { field: "slug", within: [] },
      { field: "seat", within: ["day", "open"] },
    ]);
    expect(uniqueFields({ field: "seat", within: ["day", "open"] })).toEqual([
      "day",
      "open",
      "seat",
    ]);
    expect(said(fields)).toEqual([]);
    expect("uniques" in resource([field("slug", short)])).toBe(false);
    // A table that is another API's is held to it there, or nowhere.
    expect(
      "uniques" in
        resource([field("id", uuid, { readOnly: true }), ...fields], { heldElsewhere: true }),
    ).toBe(false);
  });

  it.each<readonly [string, readonly FieldNode[], string, string]>([
    [
      "a list",
      [field("tags", { kind: "array", of: text }, alone)],
      "tags",
      "it holds a list, which is not one value in a column of its own",
    ],
    [
      "within a group",
      [
        field("place", { kind: "object", fields: [field("x", whole)] }),
        field("name", short, inside("place")),
      ],
      "name",
      'it is unique within "place", and that holds a group of fields, which is not one value in a column of its own',
    ],
    [
      "within a name that is no field",
      [field("name", short, inside("team"))],
      "name",
      'it is unique within "team", and the record has no field of that name at its top (it has "name")',
    ],
    [
      "a password",
      [field("secret", { ...short, format: "password" } as FieldShape, alone)],
      "secret",
      "it is a password, and a write told that its value is taken would be told somebody else's",
    ],
    [
      "a moment the server stamps",
      [field("name", short), field("createdAt", instant, { readOnly: true, ...alone })],
      "createdAt",
      "it is stamped by the server with the moment of a write, which no caller can change",
    ],
    [
      "options of two kinds",
      [
        field(
          "size",
          { kind: "enum", options: ["s", 4].map((value) => ({ value, label: String(value) })) },
          alone,
        ),
      ],
      "size",
      "it has options that are text and options that are numbers, which no one column holds",
    ],
  ])("is refused of %s", (_what, fields, name, reasons) => {
    expect(said(fields)).toEqual([because(name, reasons)]);
  });

  it("is refused of the record's key, and within it", () => {
    const keyed = (extra: Parameters<typeof field>[2], name: Parameters<typeof field>[2]) => [
      field("sku", short, extra),
      field("name", short, name),
    ];

    expect(said(keyed(alone, {}), { key: "sku" })).toEqual([
      because("sku", "it is the record's key, which no two records share as it is"),
    ]);
    expect(said(keyed({}, inside("sku")), { key: "sku" })).toEqual([
      because(
        "name",
        'it is unique within "sku", and that is the record\'s key, which no two records share as it is',
      ),
    ]);
  });

  it("is refused from inside a nested value", () => {
    const street: FieldNode = { ...field("street", short, alone), path: ["address", "street"] };

    expect(said([field("address", { kind: "object", fields: [street] })])).toEqual([
      'resource/unique-unusable: "address.street" is said to be unique ("x-formation-unique"), from inside a nested value. Only a record\'s own fields can be: a nested value is stored whole, in one column, and no constraint is on part of it. Move the field to the top of the schema, or take "x-formation-unique" off it.',
    ]);
  });

  it("is refused where two fields state one constraint", () => {
    expect(
      said([field("team", short, inside("name")), field("name", short, inside("team"))]),
    ).toEqual([
      'resource/unique-unusable: "name" and "team" state one unique constraint twice ("x-formation-unique"): each is unique within the same fields ("team", "name" together). Say it on one of them, the one a caller is to be told of when the values are taken.',
    ]);
    // One field of the two alone is another constraint.
    expect(said([field("team", short, alone), field("name", short, inside("team"))])).toEqual([]);
  });

  it("is refused on text that may be longer than the index of a constraint holds, with the bound to write", () => {
    const most = (value: number): FieldShape => ({ kind: "string", max: { value } });
    const choice: FieldShape = { kind: "enum", options: [{ value: "a", label: "A" }] };
    const signed = field("owner", text, { readOnly: true, caller: "creator" });
    const held =
      "Postgres keeps the values in an index whose entries are under 2,704 bytes, and refuses a row with a longer one, which would be a fault of the service and not an answer.";

    expect(derive([field("name", text, alone)]).kind).toBe("failed");
    expect(said([field("name", text, alone)])).toEqual([
      `resource/unique-unbounded: The unique constraint on "name" holds text with no maximum length ("name"). ${held} Give "name" a "maxLength" of 650 or less.`,
    ]);
    expect(said([field("name", most(651), alone)])).toEqual([
      `resource/unique-unbounded: The unique constraint on "name" may hold up to 2604 bytes, at four bytes a character. ${held} Give "name" a "maxLength" of 650 or less.`,
    ]);
    expect(said([field("name", most(650), alone)])).toEqual([]);
    // Over all its text, and with what the fields of a size of their own take.
    expect(said([field("team", text), field("name", short, inside("team"))])).toEqual([
      `resource/unique-unbounded: The unique constraint on "team", "name" holds text with no maximum length ("team"). ${held} Give each of "team", "name" a "maxLength", 650 or less when added together.`,
    ]);
    expect(said([field("team", most(400)), field("name", most(251), inside("team"))])).toEqual([
      `resource/unique-unbounded: The unique constraint on "team", "name" may hold up to 2604 bytes, at four bytes a character. ${held} Give each of "team", "name" a "maxLength", 650 or less when added together.`,
    ]);
    expect(said([signed, field("name", most(139), inside("owner"))])).toEqual([
      `resource/unique-unbounded: The unique constraint on "owner", "name" may hold up to 2604 bytes, at four bytes a character. ${held} Give "name" a "maxLength" of 138 or less.`,
    ]);
    expect(said([signed, field("name", most(138), inside("owner"))])).toEqual([]);
    // What has a size of its own is asked for none.
    expect(
      said([
        field("ref", uuid, alone),
        field("seat", whole, alone),
        field("kind", choice, alone),
        field("day", { kind: "date", time: false, encoding: "iso-string" }, alone),
        field("at", { kind: "date", time: true, encoding: "iso-string" }, alone),
      ]),
    ).toEqual([]);
  });
});
