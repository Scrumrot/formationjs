import type { FieldNode } from "@formationjs/core";
import { collectBindings } from "@formationjs/core";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { stateNames } from "./names.js";
import {
  DICT_TYPE,
  NUMBER_HELPERS,
  PATTERN_OF,
  handlesSection,
  unionsTable,
  valuesSection,
} from "./sections.js";
import { usageOf } from "./usage.js";

// The pattern is tested as emitted: what matters is the regex that lands in a
// user's project, and a copy kept here could drift from it.
const emittedSource = /const DECIMAL_TEXT = \/(.+)\/;/.exec(NUMBER_HELPERS)?.[1] ?? "";
const decimalText = RegExp(emittedSource);

describe("the emitted number reader", () => {
  it("is found in the helpers, so the tests below are testing something", () => {
    expect(emittedSource).not.toBe("");
  });

  it.each(["1", "-1.5", "+3e10", "1.5E-3", "1.", ".5", "007"])("reads %s as a number", (text) => {
    expect(decimalText.test(text)).toBe(true);
  });

  // Each of these is something typed on the way to a number, or something
  // Number() would accept that nobody means in a form.
  it.each(["", ".", "-", "1e", "1.2.3", "abc", "0x10", "Infinity", "1 000"])(
    "does not read %j as a number",
    (text) => {
      expect(decimalText.test(text)).toBe(false);
    },
  );

  it("gives up on a long run of digits in linear time", () => {
    // A paste, not an attack: the reader runs on every keystroke of a number
    // control. With the fraction written as \d+\.?\d* this input took seconds
    // (quadratic in its length); the bound is loose so a slow machine passes
    // and only a return of that shape fails.
    const pasted = `${"1".repeat(50_000)}x`;
    const start = performance.now();

    expect(decimalText.test(pasted)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

/**
 * Where a form puts what a server found wrong.
 *
 * The helper is emitted as text, and what it has to get right is what it does
 * with an answer, which no assertion about text can show. So it is taken from
 * a real state module's section, compiled the way the project it lands in
 * would compile it, and called.
 */
describe("the emitted placing of a server's issues", () => {
  const leaf = (path: readonly string[], shape: FieldNode["shape"]): FieldNode => ({
    path,
    label: path[path.length - 1] ?? "",
    optional: false,
    nullable: false,
    shape,
  });
  const text: FieldNode["shape"] = { kind: "string" };
  const pinned = (tag: string): FieldNode["shape"] => ({
    kind: "enum",
    options: [{ value: tag, label: tag }],
  });
  const fields: readonly FieldNode[] = [
    leaf(["customer"], { kind: "object", fields: [leaf(["customer", "email"], text)] }),
    leaf(["lines"], {
      kind: "array",
      of: { kind: "object", fields: [leaf(["lines", "*", "sku"], text)] },
    }),
    leaf(["payment"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        {
          kind: "object",
          fields: [leaf(["payment", "kind"], pinned("card")), leaf(["payment", "last4"], text)],
        },
        { kind: "object", fields: [leaf(["payment", "kind"], pinned("cash"))] },
      ],
    }),
    // In the data, and with no control: nothing can be shown beside it.
    leaf(["meta"], { kind: "unsupported", reason: "no shape" }),
  ];
  const bindings = collectBindings(fields);
  const section = handlesSection(stateNames("Order"), usageOf(bindings), bindings);
  const emitted = section.slice(section.indexOf("/** Every path this form shows an error at."));
  const script = ts.transpileModule(emitted, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const placedIssues = new Function(`${script}\nreturn placedIssues;`)() as (
    outcome: unknown,
  ) => Readonly<Record<string, string>>;

  it("is found in the section, so the tests below are testing something", () => {
    expect(emitted).toContain("const placedIssues = (");
  });

  it("puts an issue at the path of the field it is about", () => {
    expect(placedIssues([{ path: "customer.email", message: "Taken" }])).toEqual({
      "customer.email": "Taken",
    });
  });

  it("finds a row's field whichever row it is in, and keeps the row", () => {
    expect(placedIssues([{ path: "lines.12.sku", message: "No such product" }])).toEqual({
      "lines.12.sku": "No such product",
    });
  });

  it("puts an issue about a list at the list, and one about a union at its picker", () => {
    expect(
      placedIssues([
        { path: "lines", message: "Two or more" },
        { path: "payment", message: "Choose how to pay" },
        // Where a branch nobody recognises is reported: the picker reads there too.
        { path: "payment.kind", message: "Not a way to pay" },
        { path: "payment.last4", message: "Four digits" },
      ]),
    ).toEqual({
      lines: "Two or more",
      payment: "Choose how to pay",
      "payment.kind": "Not a way to pay",
      "payment.last4": "Four digits",
    });
  });

  it("keeps the form's own issue as it was written", () => {
    expect(placedIssues([{ path: "", message: "Orders are closed" }])).toEqual({
      "": "Orders are closed",
    });
  });

  it("names the path of an issue the form has no control for, and never drops it", () => {
    expect(placedIssues([{ path: "meta", message: "Required" }])).toEqual({
      "": "meta: Required",
    });
    expect(placedIssues([{ path: "warehouse.region", message: "Not served" }])).toEqual({
      "": "warehouse.region: Not served",
    });
    // A row index is not a wildcard for a name.
    expect(placedIssues([{ path: "lines.first.sku", message: "Required" }])).toEqual({
      "": "lines.first.sku: Required",
    });
  });

  it("shows the first issue at a path, as it does for the schema's own", () => {
    expect(
      placedIssues([
        { path: "customer.email", message: "Taken" },
        { path: "customer.email", message: "And banned" },
        { path: "", message: "Orders are closed" },
        { path: "warehouse", message: "Shut" },
      ]),
    ).toEqual({ "customer.email": "Taken", "": "Orders are closed" });
  });

  it("is not fooled by a path that names something every object has", () => {
    expect(placedIssues([{ path: "constructor", message: "Required" }])).toEqual({
      "": "constructor: Required",
    });
  });

  it("holds nothing for a submit that was answered with nothing", () => {
    expect(placedIssues(undefined)).toEqual({});
    expect(placedIssues([])).toEqual({});
  });
});

/**
 * Opening a form on a stored record.
 *
 * As with the placing of issues above, the function is emitted as text and
 * what matters is what it does with a record, so it is compiled the way the
 * project it lands in would compile it, and called.
 */
describe("the emitted reading of a stored record", () => {
  const leaf = (
    path: readonly string[],
    shape: FieldNode["shape"],
    extra: Partial<FieldNode> = {},
  ): FieldNode => ({
    path,
    label: path[path.length - 1] ?? "",
    optional: false,
    nullable: false,
    shape,
    ...extra,
  });
  const text: FieldNode["shape"] = { kind: "string" };
  const pinned = (tag: string): FieldNode["shape"] => ({
    kind: "enum",
    options: [{ value: tag, label: tag }],
  });
  const fields: readonly FieldNode[] = [
    leaf(["name"], text),
    leaf(["nickname"], text, { optional: true }),
    leaf(["middle"], text, { nullable: true }),
    leaf(["either"], text, { optional: true, nullable: true }),
    // Two defaults a blank form starts with, and a record must not be given.
    leaf(["age"], { kind: "number", integer: true }, { optional: true, defaultValue: 21 }),
    leaf(["active"], { kind: "boolean" }, { defaultValue: true }),
    leaf(["born"], { kind: "date", time: false, encoding: "date-object" }),
    leaf(["seen"], { kind: "date", time: true, encoding: "iso-string" }),
    leaf(["address"], {
      kind: "object",
      fields: [leaf(["address", "city"], text), leaf(["address", "zip-code"], text)],
    }),
    leaf(["tags"], { kind: "array", of: text }),
    leaf(["lines"], {
      kind: "array",
      of: {
        kind: "object",
        fields: [
          leaf(["lines", "*", "sku"], text),
          leaf(["lines", "*", "shipped"], { kind: "date", time: true, encoding: "date-object" }),
        ],
      },
    }),
    leaf(["payment"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        {
          kind: "object",
          fields: [leaf(["payment", "kind"], pinned("card")), leaf(["payment", "last4"], text)],
        },
        { kind: "object", fields: [leaf(["payment", "kind"], pinned("cash"))] },
      ],
    }),
    leaf(["meta"], { kind: "unsupported", reason: "no shape" }),
  ];
  const emittedFor = (policy: "prefer-null" | "prefer-undefined"): string =>
    valuesSection(
      {
        form: { name: "Order", fields, diagnostics: [] },
        schemaModule: "schema",
        schemaExport: "orderSchema",
      },
      stateNames("Order"),
      policy,
    );
  const reader = (
    policy: "prefer-null" | "prefer-undefined",
  ): ((stored: unknown) => Readonly<Record<string, unknown>>) => {
    const script = ts
      .transpileModule(emittedFor(policy), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      })
      .outputText.replace(/^export /gm, "");

    return new Function(`${script}\nreturn orderValuesFrom;`)() as (
      stored: unknown,
    ) => Readonly<Record<string, unknown>>;
  };
  const valuesFrom = reader("prefer-null");
  const blank = {
    name: "",
    nickname: undefined,
    middle: null,
    either: null,
    age: undefined,
    active: false,
    born: undefined,
    seen: undefined,
    address: { city: "", "zip-code": "" },
    tags: [],
    lines: [],
    payment: undefined,
    meta: undefined,
  };

  it("is found in the section, so the tests below are testing something", () => {
    expect(emittedFor("prefer-null")).toContain(
      "export const orderValuesFrom = (stored: OrderStored): OrderValues => (",
    );
  });

  it("does not name a parameter it never reads, in a form with no field to fill from one", () => {
    // A resource a client sends nothing of still gets a form, and its store
    // is compiled where `noUnusedParameters` is on.
    const empty = valuesSection(
      {
        form: { name: "Token", fields: [], diagnostics: [] },
        schemaModule: "schema",
        schemaExport: "tokenSchema",
      },
      stateNames("Token"),
      "prefer-null",
    );

    expect(empty).toContain(
      "export const tokenValuesFrom = (_stored: TokenStored): TokenValues => (",
    );
  });

  it("takes a whole record as it is, and leaves behind what the form has no field for", () => {
    const born = new Date(1990, 4, 17);
    const record = {
      id: "o-1",
      createdAt: "2026-01-01T00:00:00.000Z",
      name: "Ada",
      nickname: "Countess",
      middle: "King",
      either: "x",
      age: 36,
      active: true,
      born,
      seen: "2026-03-04T05:06:00.000Z",
      address: { city: "London", "zip-code": "W1" },
      tags: ["a", "b"],
      lines: [{ sku: "ABC-1", shipped: born }],
      payment: { kind: "card", last4: "4242" },
      meta: { anything: 1 },
    };
    const { id: _id, createdAt: _createdAt, ...own } = record;

    expect(valuesFrom(record)).toEqual(own);
    expect(Object.keys(valuesFrom(record))).not.toContain("id");
  });

  it("opens blank on what a record lacks, and never on the schema's default", () => {
    // A blank form starts at 21 and active. A record that says neither has
    // neither, and a form that filled them in would save them.
    expect(valuesFrom({})).toEqual(blank);
  });

  it("takes null for no value, as it takes a missing key", () => {
    expect(
      valuesFrom({
        name: null,
        nickname: null,
        middle: null,
        either: null,
        age: null,
        active: null,
        born: null,
        seen: null,
        address: null,
        tags: null,
        lines: null,
        payment: null,
        meta: undefined,
      }),
    ).toEqual(blank);
  });

  it("keeps a 0 and an empty string, which are values and not their absence", () => {
    expect(valuesFrom({ age: 0, nickname: "" })).toMatchObject({ age: 0, nickname: "" });
  });

  it("reads a date the form holds as a Date from the text JSON made of it", () => {
    const read = valuesFrom({
      born: "1990-05-17T00:00:00.000Z",
      lines: [{ sku: "ABC-1", shipped: "2026-03-04T05:06:00.000Z" }],
    });
    const lines = read["lines"] as readonly Readonly<{ shipped: unknown }>[];

    expect(read["born"]).toBeInstanceOf(Date);
    expect((read["born"] as Date).toISOString()).toBe("1990-05-17T00:00:00.000Z");
    expect(lines[0]?.shipped).toBeInstanceOf(Date);
  });

  it("leaves a date the form holds as text as the text it is", () => {
    expect(valuesFrom({ seen: "2026-03-04T05:06:00.000Z" })["seen"]).toBe(
      "2026-03-04T05:06:00.000Z",
    );
  });

  it("opens blank on text that is not a date, where an Invalid Date would sit unshown", () => {
    expect(valuesFrom({ born: "next Tuesday" })["born"]).toBeUndefined();
  });

  it("fills a row's own gaps, and takes a row that is missing for a blank one", () => {
    expect(valuesFrom({ lines: [{ sku: "ABC-1" }, null, {}] })["lines"]).toEqual([
      { sku: "ABC-1", shipped: undefined },
      { sku: "", shipped: undefined },
      { sku: "", shipped: undefined },
    ]);
  });

  it("keeps a union's branch by its tag, with that branch's fields and no other's", () => {
    expect(valuesFrom({ payment: { kind: "card" } })["payment"]).toEqual({
      kind: "card",
      last4: "",
    });
    expect(valuesFrom({ payment: { kind: "cash", last4: "4242" } })["payment"]).toEqual({
      kind: "cash",
    });
  });

  it("opens blank on a branch the schema does not list, having nowhere to show it", () => {
    expect(valuesFrom({ payment: { kind: "barter", goods: "eggs" } })["payment"]).toBeUndefined();
  });

  it("holds what it could not model as it came", () => {
    const meta = { anything: [1, 2] };

    expect(valuesFrom({ meta })["meta"]).toBe(meta);
  });

  it("uses the blank its state library uses, where the schema allows two", () => {
    // Optional and nullable: a store this generator writes holds null, a
    // library that says undefined (formstand) is handed undefined.
    expect(reader("prefer-undefined")({})["either"]).toBeUndefined();
    expect(reader("prefer-null")({})["either"]).toBeNull();
  });

  it("types a record loosely: any key may be missing or null, and a Date may be text", () => {
    const emitted = emittedFor("prefer-null");

    expect(emitted).toContain("name?: string | null | undefined;");
    expect(emitted).toContain("born?: Date | string | null | undefined;");
    expect(emitted).toContain("seen?: string | null | undefined;");
    expect(emitted).toContain('"zip-code"?: string | null | undefined;');
    expect(emitted).toContain("meta?: unknown;");
  });

  it("emits the date reader only for a form that has a Date to read", () => {
    const plain = valuesSection(
      {
        form: { name: "Order", fields: [leaf(["name"], text)], diagnostics: [] },
        schemaModule: "schema",
        schemaExport: "orderSchema",
      },
      stateNames("Order"),
      "prefer-null",
    );

    expect(emittedFor("prefer-null")).toContain("const dateFrom = (");
    expect(plain).not.toContain("dateFrom");
  });
});

/**
 * A union is in one of its branches, and two kinds of union say which in two
 * ways: a property of the value, or the value itself. Every state adapter
 * asks through the same three functions, emitted beside the table of unions,
 * so they are run here as emitted.
 */
describe("the emitted reading of a union's branch", () => {
  const leaf = (path: readonly string[], shape: FieldNode["shape"]): FieldNode => ({
    path,
    label: path[path.length - 1] ?? "",
    optional: true,
    nullable: false,
    shape,
  });
  const pinned = (tag: string): FieldNode["shape"] => ({
    kind: "enum",
    options: [{ value: tag, label: tag }],
  });
  const fields: readonly FieldNode[] = [
    leaf(["payment"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        { kind: "object", fields: [leaf(["payment", "kind"], pinned("card"))] },
        { kind: "object", fields: [leaf(["payment", "kind"], pinned("cash"))] },
      ],
    }),
    leaf(["shares"], {
      kind: "array",
      of: {
        kind: "object",
        fields: [
          leaf(["shares", "*", "read"], {
            kind: "union",
            variants: [
              {
                kind: "enum",
                options: [
                  { value: "anyone", label: "Anyone" },
                  { value: 0, label: "Nobody" },
                ],
              },
              { kind: "array", of: { kind: "string" } },
            ],
          }),
        ],
      },
    }),
  ];
  const source = `${DICT_TYPE}${PATTERN_OF}${unionsTable(collectBindings(fields), "prefer-null", false)}`;
  const emitted = new Function(
    `${ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}
return { unions, branchPath, branchOf, listChosen };`,
  )() as Readonly<{
    unions: Readonly<Record<string, unknown>>;
    branchPath: (path: string) => string;
    branchOf: (path: string, read: unknown) => string;
    listChosen: (path: string, branch: string) => boolean;
  }>;

  it("tables a tagged union by its tag and a word or a list by what its list is called", () => {
    expect(emitted.unions).toEqual({
      payment: { tag: "kind", blanks: { card: { kind: "card" }, cash: { kind: "cash" } } },
      // A word's blank is the word, kept as what it is: the number stays one.
      "shares.*.read": { list: "list", blanks: { anyone: "anyone", "0": 0, list: [] } },
    });
  });

  it("reads a tagged union's branch at its tag, and the other's at the union itself", () => {
    expect(emitted.branchPath("payment")).toBe("payment.kind");
    expect(emitted.branchPath("shares.3.read")).toBe("shares.3.read");
  });

  it("names a tagged union's branch by whatever its tag holds", () => {
    expect(emitted.branchOf("payment", "card")).toBe("card");
    // One the schema does not list is still what is there, and is refused by
    // the schema where it is read.
    expect(emitted.branchOf("payment", "cheque")).toBe("cheque");
    expect(emitted.branchOf("payment", undefined)).toBe("");
  });

  it("names a word-or-list union's branch by what the value is", () => {
    expect(emitted.branchOf("shares.0.read", "anyone")).toBe("anyone");
    expect(emitted.branchOf("shares.0.read", 0)).toBe("0");
    expect(emitted.branchOf("shares.0.read", [])).toBe("list");
    expect(emitted.branchOf("shares.0.read", ["editor"])).toBe("list");
  });

  it("takes for no branch a blank, a word nobody lists, and the text the list goes by", () => {
    expect(emitted.branchOf("shares.0.read", undefined)).toBe("");
    expect(emitted.branchOf("shares.0.read", null)).toBe("");
    expect(emitted.branchOf("shares.0.read", "everyone")).toBe("");
    // "list" is the picker's name for the list, and a value spelled that way
    // is a word the schema does not list, not the list.
    expect(emitted.branchOf("shares.0.read", "list")).toBe("");
    // What every object has is not a word either.
    expect(emitted.branchOf("shares.0.read", "constructor")).toBe("");
    expect(emitted.branchOf("nowhere", "anyone")).toBe("");
  });

  it("says the list is chosen only of a union that has one, in that branch", () => {
    expect(emitted.listChosen("shares.0.read", "list")).toBe(true);
    expect(emitted.listChosen("shares.0.read", "anyone")).toBe(false);
    expect(emitted.listChosen("shares.0.read", "")).toBe(false);
    expect(emitted.listChosen("payment", "card")).toBe(false);
  });
});

describe("the emitted reading of a stored word or list", () => {
  const read: FieldNode = {
    path: ["read"],
    label: "read",
    optional: true,
    nullable: false,
    shape: {
      kind: "union",
      variants: [
        { kind: "enum", options: [{ value: "anyone", label: "Anyone" }] },
        { kind: "array", of: { kind: "string" } },
      ],
    },
  };
  const emitted = valuesSection(
    {
      form: { name: "Share", fields: [read], diagnostics: [] },
      schemaModule: "schema",
      schemaExport: "shareSchema",
    },
    stateNames("Share"),
    "prefer-null",
  );
  const valuesFrom = new Function(
    `${ts
      .transpileModule(emitted, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      })
      .outputText.replace(/^export /gm, "")}
return shareValuesFrom;`,
  )() as (stored: unknown) => Readonly<Record<string, unknown>>;

  it("types the value as a word or the list, held as whichever it is", () => {
    expect(emitted.replace(/\s+/g, " ")).toContain(
      'read: "anyone" | readonly (string)[] | undefined;',
    );
    expect(emitted.replace(/\s+/g, " ")).toContain(
      'read?: "anyone" | readonly (string | null | undefined)[] | null | undefined;',
    );
  });

  it("opens on the word, on the list, and on nothing", () => {
    expect(valuesFrom({ read: "anyone" })).toEqual({ read: "anyone" });
    expect(valuesFrom({ read: ["editor", "admin"] })).toEqual({ read: ["editor", "admin"] });
    expect(valuesFrom({ read: [] })).toEqual({ read: [] });
    expect(valuesFrom({})).toEqual({ read: undefined });
    expect(valuesFrom({ read: null })).toEqual({ read: undefined });
  });

  it("gives a row that is missing its blank, as any list's rows are given", () => {
    expect(valuesFrom({ read: ["editor", null] })).toEqual({ read: ["editor", ""] });
  });

  // A record written when the schema listed another word, or by something
  // that did not ask the schema. Read as rows it would stop the form opening.
  it("opens blank on a word the schema does not list", () => {
    expect(valuesFrom({ read: "everyone" })).toEqual({ read: undefined });
    expect(valuesFrom({ read: 5 })).toEqual({ read: undefined });
    expect(valuesFrom({ read: { role: "editor" } })).toEqual({ read: undefined });
  });
});
