import type { FieldNode, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { saidTwice } from "../../framework-react/src/said-twice.test-kit.js";
import { reactHookFormAdapter } from "./index.js";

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

  return reactHookFormAdapter({ form, schemaModule: "schema", schemaExport: "sampleSchema" });
};

// Whitespace is Prettier's job downstream, so assertions ignore it.
const moduleFor = (fields: readonly FieldNode[]): string =>
  (adapt(fields).files[0]?.content ?? "").replace(/\s+/g, " ");

const kitchenSink = [
  field(["name"], { kind: "string" }),
  field(["nickname"], { kind: "string" }, { optional: true }),
  field(["age"], { kind: "number", integer: true }),
  field(["score"], { kind: "number", integer: false }, { optional: true, nullable: true }),
  field(["role"], { kind: "enum", options: [{ value: "admin", label: "Admin" }] }),
  field(["agree"], { kind: "boolean" }),
  field(["born"], { kind: "date", time: false, encoding: "date-object" }),
  field(["tags"], { kind: "array", of: { kind: "string" } }),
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

describe("the form", () => {
  const source = moduleFor(kitchenSink);

  it("is created outside React, so the hooks need no provider", () => {
    expect(source).toContain(
      "const sampleFormMade = createFormControl<SampleValues, unknown, SampleData>({",
    );
    expect(source).toContain("defaultValues: sampleInitialValues,");
    expect(source).not.toContain("FormProvider");
    expect(source).not.toContain("useFormContext");
  });

  it("validates with the schema through the zod resolver", () => {
    expect(source).toContain('import { zodResolver } from "@hookform/resolvers/zod";');
    // Working values are looser than the schema's input; this cast is the one
    // place the two are reconciled.
    expect(source).toContain(
      "const sampleFormResolver = zodResolver(sampleSchema) as unknown as Resolver< SampleValues, unknown, SampleData >;",
    );
  });

  it("holds errors back until a field is left", () => {
    expect(source).toContain('const MODE = "onTouched";');
  });

  it("is connected to React by the form hook, with its options handed over again", () => {
    // `useForm` resets any option it is not given; without these the module's
    // form would lose its resolver the first time the component rendered.
    expect(source).toContain(
      "useForm<SampleValues, unknown, SampleData>({ formControl: sampleForm.formControl, resolver: sampleFormResolver, mode: MODE, });",
    );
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

describe("the field hooks", () => {
  const source = moduleFor(kitchenSink);

  it("bind controlled inputs through useController, by plain string", () => {
    expect(source).toContain(
      "const { field, fieldState } = useController({ control: untyped.control, name: path });",
    );
  });

  it("keep the contract's path types, not a bare string", () => {
    expect(source).toContain(
      "export const useSampleText = (path: SampleTextPath): FieldHandle<string>",
    );
    expect(source).toContain('| "pay.pan"');
  });

  it("release a server error when the field is edited", () => {
    expect(source).toContain('if (fieldState.error?.type === "server") untyped.clearErrors(path);');
  });

  it("clear to the generator's blanks, react-hook-form having none of its own", () => {
    expect(source).toContain(
      "const emptyValues: Dict<null | undefined> = { nickname: undefined, score: null, };",
    );
    expect(source).toContain("score: null,");
    expect(source).toContain('change(text === "" ? emptyOf(path, "") : text)');
  });
});

describe("the list hook", () => {
  const source = moduleFor(kitchenSink);

  it("does not use useFieldArray, which drops blank rows", () => {
    // `tags` is a list of strings whose blank row is "". react-hook-form's
    // field arrays filter falsy rows out on every operation.
    expect(source).not.toContain("useFieldArray(");
    expect(source).toContain('const blankRows: Dict<unknown> = { tags: "", };');
  });

  it("subscribes to the row count only", () => {
    expect(source).toContain(
      "compute: (rows: unknown) => (Array.isArray(rows) ? rows.length : 0),",
    );
  });

  it("drops row-indexed errors when a row is removed", () => {
    expect(source).toContain(
      "untyped.clearErrors(path); write(keep(rowsNow()), keep(ids), keyed.next);",
    );
  });

  it("reads a list's own error from where the resolver files it", () => {
    expect(source).toContain("messageAt(errors, `${path}.root`) ?? messageAt(errors, path)");
  });
});

describe("the variant hook", () => {
  const source = moduleFor(kitchenSink);

  it("watches only what says the branch, and reads the branch from it", () => {
    expect(source).toContain("const tagPath = branchPath(path);");
    expect(source).toContain(
      "const tag = branchOf(path, useWatch({ control: untyped.control, name: tagPath }));",
    );
  });

  it("replaces the whole union, and drops what was said about the old one", () => {
    expect(source).toContain("untyped.clearErrors(path);");
    expect(source).toContain("untyped.setValue(path, next, { shouldDirty: true });");
    // A word written over a list's rows is written letter by letter unless
    // the rows are forgotten first (see the hook).
    expect(source).toContain(
      'if (typeof next === "string" || typeof next === "number") untyped.unregister(path);',
    );
    expect(source).toContain(
      'blanks: { card: { kind: "card", pan: "" }, bank: { kind: "bank", iban: "" } }',
    );
  });
});

describe("the form hook", () => {
  const source = moduleFor(kitchenSink);

  it("reads a form-level error from both places one can be filed", () => {
    // `root` for an error the app set; the empty key for a schema issue with
    // no path, which the path lookup cannot reach.
    expect(source).toContain('error: messageOf(errors.root) ?? messageOf(errors[""]),');
  });

  it("subscribes to form-level errors by name, not to every field's", () => {
    expect(source).toContain('useFormState({ control: untyped.control, name: "root" })');
  });
});

// A form's working values are `<Name>Values`, and react-hook-form's type for
// any form's values is `FieldValues`: a form called Field declares the name
// the module imports, and the module did not compile.
describe("a form whose own type has a name the library has", () => {
  const called = (name: string): string =>
    reactHookFormAdapter({
      form: { name, fields: kitchenSink, diagnostics: [] },
      schemaModule: "schema",
      schemaExport: `${name.charAt(0).toLowerCase()}${name.slice(1)}Schema`,
    }).files[0]?.content ?? "";
  const source = called("Field");
  const flat = source.replace(/\s+/g, " ");

  it("says no name twice", () => {
    // The check is one that can find something.
    expect(
      saidTwice(
        'import { type A } from "a";\nexport type A = Readonly<{ a: string }>;\n',
        "form.ts",
      ),
    ).toEqual(["A"]);
    expect(source).toContain("export type FieldValues = ");
    expect(saidTwice(source, "form.ts")).toEqual([]);
  });

  it("imports the library's type under another name, and means its own values by theirs", () => {
    expect(flat).toContain("type FieldValues as HookFormFieldValues,");
    // The form's own, where the form is made and typed.
    expect(flat).toContain(
      "const fieldFormMade = createFormControl<FieldValues, unknown, FieldData>({",
    );
    // The library's, for the one place a form is addressed as any form.
    expect(flat).toContain(
      'const untyped = fieldForm as unknown as Omit<UseFormReturn<HookFormFieldValues>, "formState">;',
    );
  });

  it("is the module it always was for any other form: the library's own names", () => {
    const sample = moduleFor(kitchenSink);

    expect(sample).toContain("type FieldValues,");
    expect(sample).toContain(
      'const untyped = sampleForm as unknown as Omit<UseFormReturn<FieldValues>, "formState">;',
    );
    expect(sample).not.toContain("HookForm");
    expect(saidTwice(adapt(kitchenSink).files[0]?.content ?? "", "form.ts")).toEqual([]);
  });

  it.each(["Fields", "FieldValue", "Resolver", "UseFormReturn", "HookFormField", "Form", "Any"])(
    "says no name twice for a form called %s",
    (name) => {
      const module = called(name);

      expect(module).toContain(`export type ${name}Values = `);
      expect(saidTwice(module, "form.ts")).toEqual([]);
    },
  );
});

describe("a form that uses little", () => {
  const source = moduleFor([field(["agree"], { kind: "boolean" })]);

  it("imports only what it calls, so it compiles under noUnusedLocals", () => {
    expect(source).toContain(
      'import { createFormControl, type FieldValues, type Resolver, useController, useForm, type UseFormReturn, useFormState, useWatch, } from "react-hook-form";',
    );
    expect(source).not.toContain("useState");
    // No list and no union here, so nothing reaches into errors by path.
    expect(source).not.toContain("get,");
  });

  it("emits no tables and no lookups", () => {
    expect(source).not.toMatch(/Dict<|patternOf|emptyOf|blankRows|const unions/);
  });
});

describe("a form with no controls at all", () => {
  const source = moduleFor([field(["meta"], { kind: "unsupported", reason: "no shape" })]);

  it("still exports a form and its handle", () => {
    expect(source).toContain("export const sampleForm: typeof sampleFormMade = {");
    expect(source).toContain("export const useSampleForm = (): FormHandle =>");
    expect(source).not.toContain("useController");
  });

  it("says how to reach the field it could not bind", () => {
    expect(source).toContain("reach them with `sampleForm.getValues` and `sampleForm.setValue`");
  });
});

describe("what a submit was answered with", () => {
  const source = moduleFor(kitchenSink).replace(/\s+/g, " ");

  it("is filed as errors of the type the hooks release when a field is edited", () => {
    expect(source).toContain(
      'untyped.setError(path === "" ? "root" : path, { type: "server", message }),',
    );
    // The same type the field hook looks for.
    expect(source).toContain('if (fieldState.error?.type === "server") untyped.clearErrors(path);');
  });

  it("is dropped where the form was reset since, by its own reset or by a component's", () => {
    expect(source).toContain("const outcome = await unlessReset(begun, () =>");
    expect(source).toContain("sampleFormResets.count += 1; sampleFormMade.reset(...to);");
    expect(source).toContain(
      "formControl: { ...sampleFormMade.formControl, reset: sampleFormReset },",
    );
  });

  it("files a list before a row of it, so the row's is not overwritten", () => {
    expect(source).toContain("[...placed] .sort(([one], [other]) => one.length - other.length)");
  });
});

describe("opening the form on a record", () => {
  const source = moduleFor(kitchenSink);

  it("is always told what to go back to, so a bare reset() is a blank form again", () => {
    // Handed values, react-hook-form keeps them as its new defaults.
    expect(source).toContain("reset: (values = sampleInitialValues) => sampleForm.reset(values),");
  });

  it("reads a field's value from the form, where a cleared field is not its default", () => {
    // A controller is handed the default in place of undefined, and on a form
    // opened on a record the default is the record's value.
    expect(source).toContain(
      "const value: unknown = useWatch({ control: untyped.control, name: path });",
    );
    expect(source).not.toContain("= field.value;");
  });
});

describe("whether anybody has typed since the form was opened", () => {
  it("is react-hook-form's own dirty state, which a reset clears", () => {
    expect(moduleFor([field(["title"], { kind: "string" })])).toContain(
      "edited: formState.isDirty,",
    );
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
    reactHookFormAdapter({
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

  it("looks for an error under every name in a given group, one called ref too", () => {
    expect(source).toContain("? Object.entries(entry) .map(([name, under]) => firstUnder(");
  });

  it("listens to a given field's errors, and clears only one that is there", () => {
    expect(source).toContain('name: ["root", ...GIVEN]');
    // Clearing one that is not there renders the form again, for nothing.
    expect(source).toContain(
      "GIVEN.filter((name) => untyped.getFieldState(name).error !== undefined)",
    );
  });

  it("is written as it always was where it is given none", () => {
    expect(written({ given: [] })).toEqual(written({}));
    expect(written({}).binding).not.toHaveProperty("given");
    expect(written({}).files[0]?.content).not.toMatch(/given\b.*=>|holdGiven|withGiven/i);
  });
});

// The module imports the schema under the name its author exported it by, and
// one that also declares that name does not compile. All four of these
// were constants here, and a password reset's schema is called the first.
describe("a schema exported under a name the module might have used", () => {
  /** What the module declares at its top level, which is what an import can be in the way of. */
  const declaredIn = (source: string): readonly string[] =>
    [...source.matchAll(/^(?:export )?(?:const|function|type) (\w+)/gm)].map(
      (match) => match[1] ?? "",
    );
  const moduleOf = (schemaExport: string): string => {
    const form: FormIR = { name: "Sample", fields: kitchenSink, diagnostics: [] };

    return (
      reactHookFormAdapter({ form, schemaModule: "schema", schemaExport }).files[0]?.content ?? ""
    );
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
        "sampleFormReset",
        "sampleFormResets",
        "sampleFormResolver",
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
      'if (parsed === "unfinished") sampleFormUnfinished.count += 1; else change(stored);',
    );
    expect(source).toContain(
      "begun === sampleFormResets.count && halfTyped === sampleFormUnfinished.count && sameValues(sent, sampleForm.getValues()),",
    );
  });

  it("is not looked for in a form with no number to type", () => {
    const source = moduleFor([field(["title"], { kind: "string" })]);

    expect(source).toContain(
      "begun === sampleFormResets.count && sameValues(sent, sampleForm.getValues()),",
    );
    expect(source).not.toMatch(/unfinished|halfTyped/i);
  });
});
