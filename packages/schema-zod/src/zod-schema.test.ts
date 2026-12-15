import type { FieldNode, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { emitZodSchema } from "./emit-zod-schema.js";
import { NUMBER_MESSAGE } from "./messages.js";
import { zodSchemaOf } from "./zod-schema.js";

// `zodSchemaOf` builds what `emitZodSchema` writes. Nothing but a test can
// hold two spellings of one thing together, so this runs the written one and
// compares: what each says of itself as JSON Schema, in both directions, and
// what each answers a value it refuses.

const field = (
  name: string,
  shape: FieldNode["shape"],
  flags: Partial<Pick<FieldNode, "optional" | "nullable">> = {},
): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  ...flags,
  shape,
});

const form = (fields: readonly FieldNode[]): FormIR => ({
  name: "Sample",
  fields,
  diagnostics: [],
});

/**
 * The schema the emitted module would export, made by running its one
 * expression with this package's own Zod. The source is formation's own
 * output, and this is the only place it is ever run by formation.
 */
const written = (fields: readonly FieldNode[]): z.ZodType => {
  const source = emitZodSchema(form(fields), "sample");
  const expression = source.slice(source.indexOf("export const sample = ") + 22);

  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- see above
  return new Function("z", `return ${expression}`)(z) as z.ZodType;
};

const said = (schema: z.ZodType, io: "input" | "output"): unknown =>
  z.toJSONSchema(schema, { io, unrepresentable: "any" });

const refusal = (schema: z.ZodType, value: unknown): unknown => {
  const parsed = schema.safeParse(value);

  return parsed.success
    ? "accepted"
    : parsed.error.issues.map((issue) => ({ path: issue.path, message: issue.message }));
};

// One field of every kind the IR has, with every constraint each can carry,
// and each of the turns the emitter takes: a format with and without lengths
// and a pattern, both kinds of bound, one option and several and mixed.
const EVERYTHING: readonly FieldNode[] = [
  field("plain", { kind: "string" }),
  field("sized", { kind: "string", min: { value: 2 }, max: { value: 5 } }),
  field("unsized", { kind: "string", min: { value: 0 } }),
  field("shaped", { kind: "string", pattern: { value: "^a/b+$" } }),
  field("email", { kind: "string", format: "email" }),
  field("emailSized", { kind: "string", format: "email", max: { value: 50 } }),
  field("emailShaped", { kind: "string", format: "email", pattern: { value: "@example\\.test$" } }),
  field("url", { kind: "string", format: "url" }),
  field("uuid", { kind: "string", format: "uuid" }),
  field("password", { kind: "string", format: "password", min: { value: 12 } }),
  field("phone", { kind: "string", format: "phone" }),
  field("multiline", { kind: "string", format: "multiline" }),
  field("color", { kind: "string", format: "color" }),
  field("fraction", { kind: "number", integer: false }),
  field("whole", { kind: "number", integer: true }),
  field("bounded", { kind: "number", integer: true, min: { value: 1 }, max: { value: 10 } }),
  field("between", {
    kind: "number",
    integer: false,
    min: { value: 0, exclusive: true },
    max: { value: 1, exclusive: true },
  }),
  field("stepped", { kind: "number", integer: false, min: { value: 0.5 }, step: 0.25 }),
  field("flag", { kind: "boolean" }),
  field("status", {
    kind: "enum",
    options: [
      { value: "open", label: "Open" },
      { value: "closed", label: "Closed" },
    ],
  }),
  field("only", { kind: "enum", options: [{ value: "one", label: "One" }] }),
  field("level", {
    kind: "enum",
    options: [
      { value: 1, label: "1" },
      { value: 2, label: "2" },
    ],
  }),
  field("mixed", {
    kind: "enum",
    options: [
      { value: "a", label: "A" },
      { value: 2, label: "2" },
    ],
    message: { text: "Pick one of ours", authored: true },
  }),
  field("born", { kind: "date", time: false, encoding: "date-object" }),
  field("day", { kind: "date", time: false, encoding: "iso-string" }),
  field("moment", { kind: "date", time: true, encoding: "iso-string" }),
  field("tags", { kind: "array", of: { kind: "string" }, min: { value: 1 }, max: { value: 3 } }),
  field("loose", { kind: "array", of: { kind: "number", integer: true }, min: { value: 0 } }),
  field("upload", { kind: "file", multiple: false }),
  field("odd", { kind: "unsupported", reason: "a tuple */ with a comment's end in it" }),
  field("address", {
    kind: "object",
    fields: [
      { ...field("street", { kind: "string" }), path: ["address", "street"] },
      {
        ...field("zip code", { kind: "string" }, { optional: true }),
        path: ["address", "zip code"],
      },
    ],
  }),
  field(
    "lines",
    {
      kind: "array",
      of: {
        kind: "object",
        fields: [
          { ...field("sku", { kind: "string" }), path: ["lines", "sku"] },
          {
            ...field("count", { kind: "number", integer: true, min: { value: 1 } }),
            path: ["lines", "count"],
          },
        ],
      },
    },
    { optional: true },
  ),
  field("maybe", { kind: "string" }, { optional: true }),
  field("blank", { kind: "string", min: { value: 1 } }, { nullable: true }),
  field("neither", { kind: "boolean" }, { nullable: true, optional: true }),
  field("choice", {
    kind: "union",
    variants: [{ kind: "string" }, { kind: "number", integer: false }],
  }),
  field("pet", {
    kind: "union",
    discriminator: "kind",
    variants: [
      {
        kind: "object",
        fields: [
          {
            ...field("kind", { kind: "enum", options: [{ value: "cat", label: "Cat" }] }),
            path: ["pet", "kind"],
          },
        ],
      },
      {
        kind: "object",
        fields: [
          {
            ...field("kind", { kind: "enum", options: [{ value: "dog", label: "Dog" }] }),
            path: ["pet", "kind"],
          },
          { ...field("good", { kind: "boolean" }), path: ["pet", "good"] },
        ],
      },
    ],
  }),
  // Some words or a list, which no property tells apart. Twice, since the
  // second is refused as a list and the first as neither.
  field("read", {
    kind: "union",
    variants: [
      {
        kind: "enum",
        options: [
          { value: "anyone", label: "Anyone" },
          { value: "signed-in", label: "Signed in" },
        ],
      },
      { kind: "array", of: { kind: "string", min: { value: 1 } }, min: { value: 1 } },
    ],
    labels: [undefined, "Named roles"],
  }),
  field("write", {
    kind: "union",
    variants: [
      { kind: "enum", options: [{ value: "anyone", label: "Anyone" }] },
      { kind: "array", of: { kind: "string", min: { value: 1 } }, min: { value: 1 } },
    ],
  }),
  // And a union that is neither kind a form offers, which has no message of
  // its own to be given.
  field("either", {
    kind: "union",
    variants: [{ kind: "string" }, { kind: "number", integer: false }],
  }),
];

const GOOD = {
  plain: "x",
  sized: "abc",
  unsized: "",
  shaped: "a/bb",
  email: "a@example.test",
  emailSized: "a@example.test",
  emailShaped: "a@example.test",
  url: "https://example.test/",
  uuid: "3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b",
  password: "long enough to pass",
  phone: "555 0100",
  multiline: "one\ntwo",
  color: "#fff",
  fraction: 1.5,
  whole: 3,
  bounded: 5,
  between: 0.5,
  stepped: 0.75,
  flag: true,
  status: "open",
  only: "one",
  level: 2,
  mixed: 2,
  born: new Date(0),
  day: "2026-02-28",
  moment: "2026-02-28T10:00:00Z",
  tags: ["a"],
  loose: [],
  upload: { anything: true },
  odd: [1, "two"],
  address: { street: "1 Main St" },
  blank: null,
  choice: 4,
  pet: { kind: "dog", good: true },
  read: "signed-in",
  write: ["editor"],
  either: 1,
};

// Each value wrong in its own way, so every message of both schemas is said.
const BAD = {
  plain: 1,
  sized: "a",
  unsized: 0,
  shaped: "b",
  email: "not an address",
  emailSized: `${"a".repeat(60)}@example.test`,
  emailShaped: "a@elsewhere.test",
  url: "not a url",
  uuid: "not a uuid",
  password: "short",
  phone: 5,
  multiline: null,
  color: 0,
  fraction: "1.5",
  whole: 1.5,
  bounded: 11,
  between: 1,
  stepped: 0.6,
  flag: "yes",
  status: "pending",
  only: "two",
  level: 3,
  mixed: "b",
  born: "long ago",
  day: "28/02/2026",
  moment: "2026-02-28",
  tags: ["a", "b", "c", "d"],
  loose: [1.5],
  address: { "zip code": 5 },
  lines: [{ sku: "a", count: 0 }],
  maybe: 1,
  blank: "",
  neither: "no",
  choice: true,
  pet: { kind: "fish" },
  read: "everyone",
  write: ["editor", ""],
  either: true,
};

describe("zodSchemaOf", () => {
  it("says of itself what the written schema says, as what it answers with and as what it takes", () => {
    const built = zodSchemaOf(EVERYTHING);
    const ran = written(EVERYTHING);

    expect(said(built, "output")).toEqual(said(ran, "output"));
    expect(said(built, "input")).toEqual(said(ran, "input"));
  });

  it("accepts what the written schema accepts", () => {
    expect(refusal(written(EVERYTHING), GOOD)).toBe("accepted");
    expect(refusal(zodSchemaOf(EVERYTHING), GOOD)).toBe("accepted");
  });

  it("refuses what the written schema refuses, in the same words", () => {
    const refused = refusal(written(EVERYTHING), BAD);

    // Not vacuous: the written schema has something to say of every field
    // that was given a wrong value.
    expect(refused).not.toBe("accepted");
    expect(
      Object.keys(BAD).filter(
        (name) =>
          !(refused as readonly { path: readonly PropertyKey[] }[]).some(
            (issue) => issue.path[0] === name,
          ),
      ),
    ).toEqual([]);
    expect(refusal(zodSchemaOf(EVERYTHING), BAD)).toEqual(refused);
  });

  it("says nothing of a pattern JavaScript cannot compile, where the written schema does not load", () => {
    const plain = [field("code", { kind: "string", min: { value: 2 } })];
    const fields = (pattern: string): readonly FieldNode[] => [
      field("code", { kind: "string", min: { value: 2 }, pattern: { value: pattern } }),
    ];

    // Each is a pattern in some language, and none of them in JavaScript.
    ["(?i)^a[", "(?P<name>a)", "a++", "["].forEach((pattern) => {
      expect(() => written(fields(pattern))).toThrow(SyntaxError);
      expect(said(zodSchemaOf(fields(pattern)), "input")).toEqual(
        said(zodSchemaOf(plain), "input"),
      );
    });
    // And one JavaScript does take is still said.
    expect(said(zodSchemaOf(fields("^a+$")), "input")).not.toEqual(
      said(zodSchemaOf(plain), "input"),
    );
  });

  it("keeps a field the schema has no name for as anything at all, as the written schema does", () => {
    const fields = [
      field("upload", { kind: "file", multiple: true }),
      field("odd", { kind: "unsupported", reason: "a tuple" }),
    ];

    expect(said(zodSchemaOf(fields), "output")).toEqual(said(written(fields), "output"));
    expect(refusal(zodSchemaOf(fields), { upload: 1, odd: "x" })).toBe("accepted");
  });
});

// A body that does not send `constructor` still answers `body.constructor`
// with the function every object has, and Zod reads a key that way. Held by
// parsing, with the schema that is built and with the one that is written:
// what either says in its source is not what is at stake.
describe("some words or a list", () => {
  const schema = zodSchemaOf(EVERYTHING);
  const issuesAt = (value: unknown, at: string): readonly string[] => {
    const parsed = schema.safeParse({ ...GOOD, ...(value as object) });

    return parsed.success
      ? []
      : parsed.error.issues
          .filter((issue) => issue.path.join(".").startsWith(at))
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`);
  };

  // A form draws these as a select, with the list's rows under it. What is
  // wrong has to be said where it is, in the words the list or the row would
  // use for it, and not as "Invalid input" at the top of both.
  it("is told what an unpicked select is, when it is neither", () => {
    expect(issuesAt({ read: undefined }, "read")).toEqual(["read: Select an option"]);
    expect(issuesAt({ read: "everyone" }, "read")).toEqual(["read: Select an option"]);
  });

  it("is told what the list is told, once it is a list", () => {
    expect(issuesAt({ read: [] }, "read")).toEqual(["read: Add at least 1 item"]);
  });

  it("is told what a row is told, at the row", () => {
    expect(issuesAt({ write: ["editor", ""] }, "write")).toEqual(["write.1: Required"]);
  });

  it("takes a word and takes a list", () => {
    expect(issuesAt({ read: "anyone", write: ["editor"] }, "")).toEqual([]);
    expect(issuesAt({ read: ["editor"], write: "anyone" }, "")).toEqual([]);
  });
});

describe("a field called what every object already has", () => {
  // Asked of the runtime, as the code under test asks: a name an engine adds
  // one day is covered that day.
  const inherited = Object.getOwnPropertyNames(Object.prototype).filter(
    (name) => name !== "__proto__",
  );
  const anything: FieldNode["shape"] = { kind: "unsupported", reason: "the name is inherited" };
  // As the reader of a schema file hands such a property on: no rule kept.
  const unruled: readonly FieldNode[] = [
    ...inherited.map((name) => field(name, anything, { optional: true })),
    field("kept", { kind: "string" }),
  ];
  const both = (fields: readonly FieldNode[]): readonly (readonly [string, z.ZodType])[] => [
    ["built", zodSchemaOf(fields)],
    ["written", written(fields)],
  ];
  // What a server has in hand: a body read from JSON.
  const parsed = (schema: z.ZodType, body: string): Readonly<Record<string, unknown>> => {
    const outcome = schema.safeParse(JSON.parse(body));

    if (!outcome.success) throw new Error(JSON.stringify(outcome.error.issues));
    return outcome.data as Readonly<Record<string, unknown>>;
  };

  it("covers the names that matter", () => {
    expect(inherited).toEqual(expect.arrayContaining(["constructor", "toString", "valueOf"]));
  });

  it.each(both(unruled))("holds nothing under the name where nothing is sent (%s)", (_, schema) => {
    const data = parsed(schema, '{ "kept": "x" }');

    expect(data["kept"]).toBe("x");
    expect(inherited.filter((name) => Reflect.get(data, name) !== undefined)).toEqual([]);
    // And nothing that would be written out as data either.
    expect(JSON.parse(JSON.stringify(data))).toEqual({ kept: "x" });
  });

  it.each(both(unruled))(
    "keeps what is sent under the name as it is, whatever it is (%s)",
    (_, schema) => {
      const sent = ["mine", 5, null, { deep: [1] }];

      sent.forEach((value) => {
        const body = Object.fromEntries([
          ...inherited.map((name) => [name, value] as const),
          ["kept", "x"],
        ]);

        expect(parsed(schema, JSON.stringify(body))).toEqual(body);
      });
    },
  );

  it.each(
    both([
      field("toString", { kind: "string", max: { value: 3 } }, { optional: true }),
      field("valueOf", { kind: "number", integer: true }),
      field("ordinary", { kind: "number", integer: true }),
    ]),
  )(
    "holds a field that came with rules to them, sent or not, as one of any other name (%s)",
    (_, schema) => {
      // Left out, the optional one is left out and the required one is
      // missed, in the words a field of an ordinary name is missed in.
      const missed = refusal(schema, JSON.parse("{}")) as readonly { message: string }[];

      expect(missed.map((issue) => issue.message)).toEqual([NUMBER_MESSAGE, NUMBER_MESSAGE]);
      expect(refusal(schema, JSON.parse('{ "valueOf": 1, "ordinary": 1 }'))).toBe("accepted");
      expect(
        refusal(schema, JSON.parse('{ "toString": "long", "valueOf": 1, "ordinary": 1 }')),
      ).toMatchObject([{ path: ["toString"] }]);
    },
  );

  it("is said of itself the same by both, and no differently for being read this way", () => {
    const ordinary = [field("plain", anything, { optional: true })];
    const named = [field("constructor", anything, { optional: true })];
    const renamed = (schema: unknown): unknown =>
      JSON.parse(JSON.stringify(schema).replaceAll('"constructor"', '"plain"'));

    (["input", "output"] as const).forEach((io) => {
      expect(said(zodSchemaOf(unruled), io)).toEqual(said(written(unruled), io));
      expect(renamed(said(zodSchemaOf(named), io))).toEqual(said(zodSchemaOf(ordinary), io));
    });
  });

  it.each(
    both([
      // Not a literal with this key: one would set a prototype and have no
      // such field, which is the thing the emitter writes around.
      { ...field("x", { kind: "string" }, { optional: true }), path: ["__proto__"] },
      field("kept", { kind: "string" }),
    ]),
  )(
    "drops what is sent as __proto__, and leaves the record an ordinary object either way (%s)",
    (_, schema) => {
      [
        '{ "kept": "x" }',
        '{ "kept": "x", "__proto__": "mine" }',
        '{ "kept": "x", "__proto__": { "admin": true } }',
      ].forEach((body) => {
        const data = parsed(schema, body);

        expect(Object.getOwnPropertyNames(data)).toEqual(["kept"]);
        expect(Object.getPrototypeOf(data)).toBe(Object.prototype);
        expect(Reflect.get(data, "admin")).toBeUndefined();
      });
    },
  );
});
