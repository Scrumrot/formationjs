import type { FieldNode, StateAdapterInput } from "@formationjs/core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { givenSection } from "./given.js";
import { stateNames } from "./names.js";
import { valuesSection } from "./sections.js";
import { checkedSchema } from "./sent.js";

// What a form does with the values it is given: how they are read off a
// record, and how they come to what is checked. Asked of the source itself,
// compiled and run, as `sent.test.ts` asks what is left out.

type Shape = FieldNode["shape"];
type Extra = Partial<Pick<FieldNode, "optional" | "nullable">>;

const at = (path: readonly string[], shape: Shape, extra: Extra = {}): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const optional: Extra = { optional: true };
const nullable: Extra = { nullable: true };
const either: Extra = { optional: true, nullable: true };

const text: Shape = { kind: "string" };
const flag: Shape = { kind: "boolean" };
const day: Shape = { kind: "date", encoding: "date-object", precision: "datetime" };
const tag = (value: string): Shape => ({ kind: "enum", options: [{ value, label: value }] });

const FIELDS: readonly FieldNode[] = [
  at(["thread"], text),
  at(["internal"], flag, optional),
  at(["code"], text, either),
  at(["reason"], text, nullable),
  at(["born"], day, optional),
  at(["died"], day, either),
  at(["tags"], { kind: "array", of: text }, optional),
  at(["days"], { kind: "array", of: day }, either),
  at(
    ["due-on"],
    {
      kind: "object",
      fields: [
        at(["due-on", "shared"], flag),
        at(["due-on", "at"], day, optional),
        at(
          ["due-on", "to"],
          { kind: "object", fields: [at(["due-on", "to", "who"], text)] },
          either,
        ),
      ],
    },
    optional,
  ),
  at(
    ["lines"],
    {
      kind: "array",
      of: {
        kind: "object",
        fields: [at(["lines", "*", "sku"], text), at(["lines", "*", "gift"], flag, optional)],
      },
    },
    optional,
  ),
  at(
    ["pay"],
    {
      kind: "union",
      discriminator: "kind",
      variants: [
        {
          kind: "object",
          fields: [
            at(["pay", "kind"], tag("card")),
            at(["pay", "until"], day, optional),
            at(["pay", "saved"], flag, optional),
          ],
        },
        { kind: "object", fields: [at(["pay", "kind"], tag("cash"))] },
      ],
    },
    optional,
  ),
  at(["meta"], { kind: "unsupported", reason: "no shape" }, optional),
];

const input = (fields: readonly FieldNode[], given: readonly FieldNode[]): StateAdapterInput => ({
  form: { name: "Order", fields, diagnostics: [] },
  given,
  schemaModule: "schema",
  schemaExport: "orderSchema",
});

const names = stateNames("Order");

/** The two sections a state module has them in, as a module writes them. */
const emitted = `${valuesSection(input([], FIELDS), names, "prefer-null")}${givenSection(
  input([], FIELDS),
  names,
)}`;

const script = (source: string): string =>
  ts.transpileModule(source.replaceAll("export ", ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;

const givenFrom = new Function(`${script(emitted)}\nreturn orderGivenFrom;`)() as (
  stored: Readonly<Record<string, unknown>>,
) => Readonly<Record<string, unknown>>;

/** What of it would be sent: JSON has no \`undefined\`. */
const sent = (stored: Readonly<Record<string, unknown>>): unknown =>
  JSON.parse(JSON.stringify(givenFrom(stored)));

describe("the given values, read off a record", () => {
  it("has nothing for what the record lacks, at any depth", () => {
    expect(sent({})).toEqual({});
    expect(sent({ "due-on": {}, lines: [{ sku: "a" }], pay: { kind: "card" } })).toEqual({
      "due-on": {},
      lines: [{ sku: "a" }],
      pay: { kind: "card" },
    });
  });

  it("keeps what the record has, however little it says", () => {
    const record = {
      thread: "",
      internal: false,
      tags: [],
      days: [],
      "due-on": { shared: false, to: { who: "" } },
      lines: [{ sku: "", gift: false }],
      pay: { kind: "card", saved: false },
      meta: { anything: [1] },
    };

    expect(sent(record)).toEqual(record);
  });

  it("keeps null where the schema takes it, and reads it as missing where it does not", () => {
    expect(sent({ code: null, reason: null, died: null, days: null })).toEqual({
      code: null,
      reason: null,
      died: null,
      days: null,
    });
    expect(
      sent({
        thread: null,
        internal: null,
        born: null,
        tags: null,
        "due-on": { shared: null, at: null, to: null },
        lines: null,
        pay: null,
      }),
    ).toEqual({ "due-on": { to: null } });
  });

  it("makes a Date of the text of one, wherever it is, and changes no other value", () => {
    const iso = "2026-03-04T05:06:00.000Z";
    const date = new Date(iso);

    expect(
      givenFrom({
        born: iso,
        died: iso,
        days: [iso],
        "due-on": { shared: true, at: iso },
        pay: { kind: "card", until: iso },
      }),
    ).toMatchObject({
      born: date,
      died: date,
      days: [date],
      "due-on": { shared: true, at: date },
      pay: { kind: "card", until: date },
    });
  });

  it("leaves behind what the schema has no field for, in a group too", () => {
    expect(sent({ id: "7", "due-on": { shared: true, writtenBy: "server" } })).toEqual({
      "due-on": { shared: true },
    });
  });

  it("hands on a branch the schema does not list, for validation to refuse", () => {
    expect(sent({ pay: { kind: "barter", goods: "eggs" } })).toEqual({
      pay: { kind: "barter", goods: "eggs" },
    });
  });

  it("does so for a value that is a word or a list, whichever it is", () => {
    const words = at(
      ["who"],
      {
        kind: "union",
        variants: [
          tag("anyone"),
          { kind: "array", of: { kind: "object", fields: [at(["who", "*", "since"], day)] } },
        ],
      },
      optional,
    );
    const both = input([], [words]);
    const from = new Function(
      `${script(`${valuesSection(both, names, "prefer-null")}${givenSection(both, names)}`)}\nreturn orderGivenFrom;`,
    )() as typeof givenFrom;

    expect(from({ who: "anyone" })).toEqual({ who: "anyone" });
    expect(from({ who: "nobody" })).toEqual({ who: "nobody" });
    expect(from({ who: [{ since: "2026-03-04T05:06:00.000Z" }] })).toEqual({
      who: [{ since: new Date("2026-03-04T05:06:00.000Z") }],
    });
    expect(JSON.stringify(from({ who: null }))).toBe("{}");
    expect(from({ who: [] })).toEqual({ who: [] });
  });
});

describe("the given values, in what is checked", () => {
  const section = (name: string): FieldNode =>
    at([name], { kind: "object", fields: [at([name, "shared"], flag)] }, optional);
  /** What a form with one section drawn and one given hands the schema. */
  const checkedOf = (
    values: Readonly<Record<string, unknown>>,
    given: Readonly<Record<string, unknown>>,
  ): unknown => {
    const both = input([section("drawn")], [section("given")]);
    const source = script(
      `${givenSection(both, names)}${checkedSchema(both, "prefer-null").source}`,
    );

    // `z.preprocess` stands for its first argument: what the schema is asked of.
    return new Function(
      "z",
      "given",
      "values",
      `const orderSchema = undefined;\n${source}\nheld.given = given;\nreturn checked(values);`,
    )({ preprocess: (first: unknown) => first }, given, values);
  };

  it("are all there, where a section of the form's own that says as little is left out", () => {
    expect(checkedOf({ drawn: { shared: false } }, { given: { shared: false } })).toEqual({
      drawn: undefined,
      given: { shared: false },
    });
  });
});
