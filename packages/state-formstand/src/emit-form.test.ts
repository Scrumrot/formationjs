import type { FieldNode, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { hiddenWithin } from "../../framework-react/src/said-twice.test-kit.js";
import { formstandAdapter } from "./index.js";

const field = (
  path: readonly string[],
  shape: FieldNode["shape"],
  extra: Partial<Pick<FieldNode, "optional" | "nullable" | "defaultValue">> = {},
): FieldNode => ({
  path,
  label: path[path.length - 1] ?? "",
  optional: false,
  nullable: false,
  ...extra,
  shape,
});

const adapt = (fields: readonly FieldNode[]) => {
  const form: FormIR = { name: "Sample", fields, diagnostics: [] };

  return formstandAdapter({ form, schemaModule: "schema", schemaExport: "sampleSchema" });
};

// Whitespace is Prettier's job downstream, so assertions ignore it.
const moduleFor = (fields: readonly FieldNode[]): string =>
  (adapt(fields).files[0]?.content ?? "").replace(/\s+/g, " ");

const kitchenSink = [
  field(["name"], { kind: "string" }),
  field(["nickname"], { kind: "string" }, { optional: true }),
  field(["age"], { kind: "number", integer: true }),
  // Optional *and* nullable: the one case where formstand's own rule for a
  // cleared field (undefined) and this generator's (null) part ways.
  field(["score"], { kind: "number", integer: false }, { optional: true, nullable: true }),
  field(["grade"], { kind: "number", integer: false }, { nullable: true }),
  field(["role"], { kind: "enum", options: [{ value: "admin", label: "Admin" }] }),
  field(["agree"], { kind: "boolean" }),
  field(["born"], { kind: "date", time: false, encoding: "date-object" }),
  field(["contacts"], {
    kind: "array",
    of: {
      kind: "object",
      fields: [field(["contacts", "*", "name"], { kind: "string" })],
    },
  }),
  field(["pay"], {
    kind: "union",
    discriminator: "kind",
    variants: [
      {
        kind: "object",
        fields: [
          field(["pay", "kind"], { kind: "enum", options: [{ value: "card", label: "Card" }] }),
          field(["pay", "pan"], { kind: "string" }),
        ],
      },
      {
        kind: "object",
        fields: [
          field(["pay", "kind"], { kind: "enum", options: [{ value: "bank", label: "Bank" }] }),
          field(["pay", "iban"], { kind: "string" }),
        ],
      },
    ],
  }),
];

describe("the form instance", () => {
  const source = moduleFor(kitchenSink);

  it("is a formstand form over the schema, started from the blank working values", () => {
    expect(source).toContain("const sampleFormMade = createForm(sampleSchema, {");
    // Working values are looser than the schema's input, so this cast is the
    // one place the two are reconciled.
    expect(source).toContain(
      "initialValues: sampleInitialValues as unknown as z.input<typeof sampleSchema>,",
    );
  });

  it("holds errors back until a field is left", () => {
    expect(source).toContain('mode: "onTouched"');
  });

  it("is what the binding advertises as the form's public handle", () => {
    const { binding } = adapt(kitchenSink);

    expect(binding.module).toBe("form");
    expect(binding.publicValues).toEqual([
      "sampleForm",
      "useSampleForm",
      "sampleInitialValues",
      "sampleValuesFrom",
    ]);
  });
});

describe("the hooks", () => {
  const source = moduleFor(kitchenSink);

  it("are formstand's own, bound by string so a path inside a union can be named", () => {
    expect(source).toContain("const untyped: FieldFormApi & FieldArrayFormApi = sampleForm;");
    expect(source).toContain("const field = useField(untyped, path);");
    expect(source).toContain("const list = useFieldArray(untyped, path);");
  });

  it("keep the contract's path types, not a bare string", () => {
    expect(source).toContain(
      "export const useSampleText = (path: SampleTextPath): FieldHandle<string>",
    );
    expect(source).toContain('| "pay.pan"');
  });

  it("take row identity from formstand rather than tracking it again", () => {
    expect(source).toContain("ids: list.fields.map((row) => row.id),");
    expect(source).not.toContain("rowIds");
  });

  it("append the generated blank row", () => {
    expect(source).toContain('const blankRows: Dict<unknown> = { contacts: { name: "" }, };');
    expect(source).toContain("append: () => list.push(blankRows[patternOf(path)]),");
  });

  it("replace the whole union when a branch is chosen", () => {
    expect(source).toContain(
      'blanks: { card: { kind: "card", pan: "" }, bank: { kind: "bank", iban: "" } }',
    );
    expect(source).toContain("untyped.setValue( path,");
  });
});

describe("what a cleared field holds", () => {
  const source = moduleFor(kitchenSink);

  it("is formstand's own answer, read from the schema at run time", () => {
    expect(source).toContain('text === "" && field.clearable ? field.emptyValue : text');
    // No table of the generator's own: that would be a second opinion.
    expect(source).not.toContain("emptyValues");
    expect(source).not.toContain("emptyOf");
  });

  it("starts an optional-and-nullable field on the blank formstand clears it to", () => {
    // `score`: formstand clears it to undefined. Starting it at null would
    // leave the form reading as edited after typing a value and deleting it.
    expect(source).toContain("age: undefined, score: undefined, grade: null,");
    expect(source).toContain("score: number | null | undefined;");
  });

  it("starts a nullable, required field on null, which formstand also clears it to", () => {
    expect(source).toContain("grade: number | null;");
  });

  it("tables what a union clears to, the one value the module writes whole", () => {
    expect(source).toContain('pay: { tag: "kind", empty: undefined, blanks: {');
    expect(source).toContain(": union?.empty,");
  });
});

describe("a form that uses little", () => {
  const source = moduleFor([field(["agree"], { kind: "boolean" })]);

  it("imports only what it calls, so it compiles under noUnusedLocals", () => {
    expect(source).toContain(
      'import { createForm, type FieldFormApi, useField, useFormError, useIsDirty, useIsSubmitting, } from "formstand";',
    );
    expect(source).not.toContain("useState");
  });

  it("emits no tables and no lookups", () => {
    expect(source).not.toMatch(/Dict<|patternOf|emptyOf|blankRows|const unions/);
  });

  it("types the bound view without the list API", () => {
    expect(source).toContain("const untyped: FieldFormApi = sampleForm;");
  });
});

describe("a form with no controls at all", () => {
  const source = moduleFor([field(["meta"], { kind: "unsupported", reason: "no shape" })]);

  it("still exports a form and its handle", () => {
    expect(source).toContain("export const sampleForm: typeof sampleFormMade = {");
    expect(source).toContain("export const useSampleForm = (): FormHandle =>");
  });

  it("keeps the plain-path view for the one thing that still reads it, a server's issues", () => {
    expect(source).toContain("const untyped: FieldFormApi = sampleForm;");
    expect(source).toContain("untyped.setError(path, message)");
    // No field to show any of them at: all of it is the form's own.
    expect(source).toContain("const SHOWN_AT: readonly string[] = [];");
  });

  it("says how to reach the field it could not bind", () => {
    expect(source).toContain("bind them with formstand's own `useField(sampleForm, path)`");
  });
});

describe("a field two union branches both declare", () => {
  const conflicted = [
    field(["pay"], {
      kind: "union",
      discriminator: "kind",
      variants: [
        {
          kind: "object",
          fields: [
            field(["pay", "kind"], { kind: "enum", options: [{ value: "a", label: "A" }] }),
            field(["pay", "ref"], { kind: "string" }),
          ],
        },
        {
          kind: "object",
          fields: [
            field(["pay", "kind"], { kind: "enum", options: [{ value: "b", label: "B" }] }),
            field(["pay", "ref"], { kind: "string" }, { optional: true }),
          ],
        },
      ],
    }),
  ];

  it("is told of in formstand's terms: the chosen branch decides, or in a z.union the first", () => {
    const warning = adapt(conflicted).diagnostics.find(
      (entry) => entry.code === "emit/branch-conflict",
    );

    expect(warning?.path).toEqual(["pay", "ref"]);
    // The schema generated here is a z.discriminatedUnion, where nothing is wrong.
    expect(warning?.severity).toBe("info");
    expect(warning?.message).toContain("the first branch that declares the field");
    // Required in the first branch, so a cleared control keeps the empty string.
    expect(warning?.message).toMatch(/writes "" in every one\.$/);
  });
});

describe("what a submit was answered with", () => {
  const source = moduleFor(kitchenSink).replace(/\s+/g, " ");

  it("goes into formstand's own channel for a server's errors, by plain path", () => {
    expect(source).toContain(
      "Object.entries(placedIssues(outcome)).forEach(([path, message]) => untyped.setError(path, message), );",
    );
  });

  it("is dropped where the form was reset since, and does not keep the next from being sent", () => {
    expect(source).toContain("if (begun !== sampleFormResets.count) return;");
    expect(source).toContain("{ force: !sampleForm.getState().isSubmitting },");
    expect(source).toContain("sampleFormResets.count += 1; sampleFormMade.reset(...to);");
  });

  it("takes the place of what the answer before it said", () => {
    const cleared = source.indexOf("untyped.clearErrors();");

    expect(cleared).toBeGreaterThan(-1);
    expect(cleared).toBeLessThan(source.indexOf("placedIssues(outcome)"));
  });
});

describe("opening the form on a record", () => {
  const source = moduleFor(kitchenSink);

  it("is always told what to go back to, so a bare reset() is a blank form again", () => {
    // Handed values, formstand keeps them as its new starting point.
    expect(source).toContain("reset: (values = sampleInitialValues) => sampleForm.reset(");
    expect(source).not.toContain("sampleForm.reset(),");
  });

  it("reads a record with the blank formstand itself uses for a cleared field", () => {
    // Optional and nullable: undefined here, where a generated store holds null.
    expect(source).toContain("score: stored.score ?? undefined,");
  });
});

describe("whether anybody has typed since the form was opened", () => {
  it("is formstand's own dirty state, which a reset clears", () => {
    const source = moduleFor([field(["title"], { kind: "string" })]);

    expect(source).toContain("const edited = useIsDirty(sampleForm);");
    expect(source).toMatch(/return \{[^}]*\bedited,/s);
  });
});

describe("a form that is given some of its fields", () => {
  const given = [
    field(["threadId"], { kind: "string" }),
    field(
      ["source"],
      { kind: "object", fields: [field(["source", "channel"], { kind: "string" })] },
      { optional: true },
    ),
    field(["internal"], { kind: "boolean" }, { optional: true }),
    field(["tags"], { kind: "array", of: { kind: "string" } }, { optional: true }),
  ];
  const drawn: readonly FieldNode[] = [field(["body"], { kind: "string" })];
  const written = (
    more: Readonly<{ given?: readonly FieldNode[] }>,
    fields: readonly FieldNode[] = drawn,
  ) =>
    formstandAdapter({
      form: { name: "Sample", fields, diagnostics: [] },
      ...more,
      schemaModule: "schema",
      schemaExport: "sampleSchema",
    });
  const output = written({ given });
  const source = (output.files[0]?.content ?? "").replace(/\s+/g, " ");

  it("says so in its binding, by the type and the function a page needs", () => {
    expect(output.binding.given).toEqual({ type: "SampleGiven", from: "sampleGivenFrom" });
  });

  it("holds no value for them, and puts them in where the schema is asked", () => {
    expect(source).toContain("export type SampleValues = Readonly<{ body: string; }>;");
    expect(source).toContain(
      'Pick<z.input<typeof sampleSchema>, "threadId" | "source" | "internal" | "tags">',
    );
    expect(source).toContain("z.preprocess( withGiven, sampleSchema");
  });

  it("puts them in after a blank section of the form's own is left out, so none of theirs is", () => {
    const address = field(
      ["address"],
      { kind: "object", fields: [field(["address", "street"], { kind: "string" })] },
      { optional: true },
    );
    const both = written({ given }, [...drawn, address]).files[0]?.content ?? "";

    expect(both).toContain('withGiven(sentAt(values, ""))');
    expect(both).toContain('const leftOutAt: readonly string[] = ["address"];');
  });

  it("reads them off a record as the record has them, with no blank for one it lacks", () => {
    const reader = /export const sampleGivenFrom = .*?as unknown as SampleGiven;/.exec(source)?.[0];

    expect(reader).toContain("internal: stored.internal ?? undefined");
    expect(reader).toContain("source: stored.source ?");
    expect(reader).not.toMatch(/\?\? (false|\[\]|""|null)/);
  });

  it("takes them where it is drawn and again where it is submitted", () => {
    expect(source).toContain(
      "export const useSampleForm = (given?: SampleGiven, startsAgain = false): FormHandle =>",
    );
    expect(source.split("holdGiven(given);")).toHaveLength(3);
    expect(source).toContain("[given?.threadId, given?.source, given?.internal, given?.tags]");
  });

  // What it does is run in `examples/golden` (`given-form.test.tsx`), under
  // every state library. Here: that nothing is emptied that nobody asked for.
  it("empties itself for something new only where whoever draws it asked", () => {
    expect(source).toMatch(/const now = JSON\.stringify\(given\);/);
    expect(source).toMatch(/if \(startsAgain && other\) \S+\.reset\(/);
    expect(source.split("startsAgain")).toHaveLength(3);
  });

  it("clears what was said of a given field when what it is given changes, and shows it as the form's", () => {
    expect(source).toContain(
      '["threadId", "source", "internal", "tags"].forEach((name) => untyped.clearErrors(name));',
    );
    expect(source).toContain("const error = ofForm ?? ofFields;");
  });

  // `ofForm` is also the form itself, where a schema is called Of. The hook
  // asked it for what is wrong with it under the name it was about to declare.
  it("asks a form called Of by its name, and calls what it hears something else", () => {
    const of =
      formstandAdapter({
        form: { name: "Of", fields: drawn, diagnostics: [] },
        given,
        schemaModule: "schema",
        schemaExport: "ofSchema",
      }).files[0]?.content ?? "";

    expect(of).toContain("export const ofForm: typeof ofFormMade = {");
    expect(of).toContain("const ofTheForm = useFormError(ofForm)?.[0];");
    expect(of).toContain("const error = ofTheForm ?? ofFields;");
    expect(hiddenWithin(of, "form.ts")).not.toContain("ofForm");
  });

  it("is written as it always was where it is given none", () => {
    expect(written({ given: [] })).toEqual(written({}));
    expect(written({}).binding).not.toHaveProperty("given");
    expect(written({}).files[0]?.content).not.toMatch(/given\b.*=>|holdGiven|withGiven/i);
  });
});

// The module imports the schema under the name its author exported it by, and
// one that also declares that name does not compile. `made` and `resets`
// were constants here.
describe("a schema exported under a name the module might have used", () => {
  /** What the module declares at its top level, which is what an import can be in the way of. */
  const declaredIn = (source: string): readonly string[] =>
    [...source.matchAll(/^(?:export )?(?:const|function|type) (\w+)/gm)].map(
      (match) => match[1] ?? "",
    );
  const moduleOf = (schemaExport: string): string => {
    const form: FormIR = { name: "Sample", fields: kitchenSink, diagnostics: [] };

    return formstandAdapter({ form, schemaModule: "schema", schemaExport }).files[0]?.content ?? "";
  };

  it.each(["reset", "made", "resets", "resolver"])(
    "declares nothing called %s beside it",
    (name) => {
      const source = moduleOf(name);

      expect(source).toContain(`import { ${name} } from "./schema";`);
      expect(declaredIn(source)).not.toContain(name);
    },
  );

  it("names what it holds beside the form after the form, as the form is named", () => {
    expect(declaredIn(moduleOf("sampleSchema"))).toEqual(
      expect.arrayContaining([
        "sampleForm",
        "sampleFormMade",
        "sampleFormResets",
        "sampleFormUnfinished",
      ]),
    );
  });
});

// Half a number ("3e", a lone "-") is text of its control's own, and the form's
// values are what they were. What it does is run in `examples/golden`
// (`given-form.test.tsx` and `resource-map.test.tsx`), under every state
// library. Here: that it is counted, and only by a form that has a number.
describe("a number that is begun and not finished", () => {
  it("is counted, so that a save still out is told somebody has typed on", () => {
    const source = moduleFor(kitchenSink).replace(/\s+/g, " ");

    expect(source).toContain(
      'if (parsed.kind === "invalid") sampleFormUnfinished.count += 1; else field.setValue(stored);',
    );
    expect(source).toContain(
      "begun === sampleFormResets.count && halfTyped === sampleFormUnfinished.count && sameValues(sent, sampleForm.getState().values),",
    );
  });

  it("is not looked for in a form with no number to type", () => {
    const source = moduleFor([field(["title"], { kind: "string" })]);

    expect(source).toContain(
      "begun === sampleFormResets.count && sameValues(sent, sampleForm.getState().values),",
    );
    expect(source).not.toMatch(/unfinished|halfTyped/i);
  });
});
