import type { FieldNode, FormIR } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { tanstackFormAdapter } from "./index.js";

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

  return tanstackFormAdapter({ form, schemaModule: "schema", schemaExport: "sampleSchema" });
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
    expect(source).toContain("export const sampleForm = new FormApi({");
    expect(source).toContain("defaultValues: sampleInitialValues,");
    // `useForm` is named in the comments, as what this replaces; never imported.
    expect(source).not.toMatch(/import \{[^}]*\buseForm\b/);
    expect(source).not.toContain("FormProvider");
  });

  it("is validated by the schema itself, registered once", () => {
    // Working values are looser than the schema's input; this cast is the one
    // place the two are reconciled.
    expect(source).toContain(
      "onChange: sampleSchema as unknown as StandardSchemaV1<SampleValues>,",
    );
    // A second copy under another cause would keep its own, stale verdict.
    expect(source).not.toMatch(/onBlur: sampleSchema|onSubmit: sampleSchema/);
  });

  it("hands the schema's parsed output to the caller, not the raw values", () => {
    expect(source).toContain(
      "onSubmit: async ({ value, meta }) => meta.onValid(sampleSchema.parse(value)),",
    );
    expect(source).toContain("void sampleForm.handleSubmit({");
    expect(source).toContain("onValid: async (data) => {");
  });

  it("files what a submit was answered with under the library's cause for a server", () => {
    expect(source).toContain("const outcome = await unlessReset(begun, () =>");
    expect(source).toContain("const placed = placedIssues(outcome);");
    // By the library's own name for the path, a row's index in brackets.
    expect(source).toContain("untyped.setFieldMeta(nameOf(path), (meta) => ({");
    expect(source).toContain("errorMap: { ...meta?.errorMap, onServer: message },");
    // Marked as the form's, the library released it with every other when any
    // one field was left.
    expect(source).toContain('errorSourceMap: { ...meta?.errorSourceMap, onServer: "field" },');
    expect(source).toContain(
      'if (placed[""] !== undefined) untyped.setErrorMap({ onServer: placed[""] });',
    );
  });

  it("counts every reset, one the devtools ask the form for too", () => {
    expect(source).toContain("const blankOut = sampleForm.reset;");
    expect(source).toContain("sampleForm.reset = (...to) => {");
  });

  it("releases what the server said before it submits again", () => {
    // TanStack Form refuses to submit a form it counts invalid, and a server's
    // error left standing counts. The release has to come before the submit.
    const release = source.indexOf("untyped.setErrorMap({ onServer: undefined });");

    expect(release).toBeGreaterThan(-1);
    expect(release).toBeLessThan(source.indexOf("void sampleForm.handleSubmit({"));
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

describe("paths", () => {
  const source = moduleFor(kitchenSink);

  it("stay the contract's at the interface, not TanStack Form's bracketed names", () => {
    expect(source).toContain(
      "export const useSampleText = (path: SampleTextPath): FieldHandle<string>",
    );
    expect(source).toContain("| `tags.${number}`");
    expect(source).not.toContain("tags[${number}]");
  });

  it("are translated where the form is addressed", () => {
    expect(source).toContain(
      'const nameOf = (path: string): string => path.replace(/\\.(\\d+)(?=\\.|$)/g, "[$1]");',
    );
    expect(source).toContain("useField({ form: untyped, name: nameOf(path) })");
  });

  it("translate a row inside a row, and leave a plain path alone", () => {
    // The emitted function itself, run on real paths.
    const pattern = /\.(\d+)(?=\.|$)/g;
    const nameOf = (path: string): string => path.replace(pattern, "[$1]");

    expect(nameOf("contacts.0.emails.12")).toBe("contacts[0].emails[12]");
    expect(nameOf("tags.3")).toBe("tags[3]");
    expect(nameOf("address.street")).toBe("address.street");
    // A digit inside a key is not a row.
    expect(nameOf("line1.v2")).toBe("line1.v2");
  });
});

describe("errors", () => {
  const source = moduleFor(kitchenSink);

  it("wait until the field is left or a submit is tried, but not a server error", () => {
    expect(source).toContain(
      "messageOf(meta?.errorMap?.onServer) ?? (meta?.isBlurred === true || state.submissionAttempts > 0 ? messageOf(meta?.errorMap?.onChange) : undefined)",
    );
  });

  it("are asked for when a field is left, since only a change validates by itself", () => {
    expect(source).toContain('field.handleBlur(); // The schema is registered under "change"');
    expect(source).toContain('void untyped.validate("change");');
  });

  it("clear to the generator's blanks, TanStack Form having none of its own", () => {
    expect(source).toContain(
      "const emptyValues: Dict<null | undefined> = { nickname: undefined, score: null, };",
    );
    expect(source).toContain('change(text === "" ? emptyOf(path, "") : text)');
  });
});

describe("the list hook", () => {
  const source = moduleFor(kitchenSink);

  it("uses the form's own array operations, which move a row's state with it", () => {
    expect(source).toContain("rows.pushFieldValue(name, blankRows[patternOf(path)]);");
    expect(source).toContain("void rows.removeFieldValue(name, index);");
    expect(source).toContain('const blankRows: Dict<unknown> = { tags: "", };');
  });

  it("subscribes to the row count only", () => {
    expect(source).toContain("return Array.isArray(rows) ? rows.length : 0;");
  });
});

describe("the variant hook", () => {
  const source = moduleFor(kitchenSink);

  it("selects only the branch, as text, read from what says it", () => {
    expect(source).toContain("const tagPath = branchPath(path);");
    expect(source).toContain(
      "const tag = useStore(untyped.store, () => branchOf(path, untyped.getFieldValue(nameOf(tagPath))), );",
    );
  });

  it("replaces the whole union with the chosen branch's blank", () => {
    expect(source).toContain("untyped.setFieldValue( name,");
    expect(source).toContain(
      'blanks: { card: { kind: "card", pan: "" }, bank: { kind: "bank", iban: "" } }',
    );
  });

  it("shows what is said at the union's own path whether or not a branch is chosen, and none of a list's", () => {
    // Held back once a branch was chosen, what a server or a rule of the
    // union's own said of that branch was shown nowhere. The verdict of
    // "no branch" is taken away by choosing one, and needs no holding back.
    expect(source).toContain(
      "error: listChosen(path, tag) ? undefined : (unionError ?? tagError),",
    );
    expect(source).not.toContain("const chosen");
  });
});

describe("the form hook", () => {
  const source = moduleFor(kitchenSink);

  it("reads a form-level error from where the schema's pathless issues are filed", () => {
    expect(source).toContain('?.[""]');
    expect(source).toContain("messageOf(state.errorMap.onServer) ??");
  });

  it("announces the form while its component is mounted", () => {
    expect(source).toContain("useEffect(() => sampleForm.mount(), []);");
  });
});

describe("a form that uses little", () => {
  const source = moduleFor([field(["agree"], { kind: "boolean" })]);

  it("imports only what it calls, so it compiles under noUnusedLocals", () => {
    expect(source).toContain(
      'import { type AnyFormApi, FormApi, type StandardSchemaV1, useField, useStore, } from "@tanstack/react-form";',
    );
    expect(source).toContain('import { useEffect } from "react";');
    expect(source).not.toContain("useState");
  });

  it("emits no tables, no lookups and no array operations", () => {
    expect(source).not.toMatch(
      /Dict<|patternOf|emptyOf|blankRows|const unions|pushFieldValue|const rows/,
    );
  });
});

describe("a form with no controls at all", () => {
  const source = moduleFor([field(["meta"], { kind: "unsupported", reason: "no shape" })]);

  it("still exports a form and its handle", () => {
    expect(source).toContain("export const sampleForm = new FormApi({");
    expect(source).toContain("export const useSampleForm = (): FormHandle =>");
    expect(source).not.toContain("useField");
  });

  it("shows as the form's own whatever a server says, having no field to show it at", () => {
    expect(source).toContain("const SHOWN_AT: readonly string[] = [];");
  });

  it("says how to reach the field it could not bind", () => {
    expect(source).toContain(
      "reach them with `sampleForm.getFieldValue` and `sampleForm.setFieldValue`",
    );
  });
});

describe("opening the form on a record", () => {
  const source = moduleFor(kitchenSink);

  it("is always told what to go back to, so a bare reset() is a blank form again", () => {
    // Handed values, TanStack Form keeps them as its new defaults.
    expect(source).toContain("reset: (values = sampleInitialValues) => sampleForm.reset(values),");
  });
});

describe("whether anybody has typed since the form was opened", () => {
  it("is TanStack Form's own dirty state, read from its store, which a reset clears", () => {
    const source = moduleFor([field(["title"], { kind: "string" })]);

    expect(source).toContain("const edited = useStore(untyped.store, (state) => state.isDirty);");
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
    tanstackFormAdapter({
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

  it("asks the schema again when what it is given changes, or a form it counts invalid stays so", () => {
    expect(source).toContain('held.given = given; void untyped.validate("change");');
  });

  it("is written as it always was where it is given none", () => {
    expect(written({ given: [] })).toEqual(written({}));
    expect(written({}).binding).not.toHaveProperty("given");
    expect(written({}).files[0]?.content).not.toMatch(/given\b.*=>|holdGiven|withGiven/i);
  });
});

// The module imports the schema under the name its author exported it by, and
// one that also declares that name does not compile. `resets` was a constant
// here.
describe("a schema exported under a name the module might have used", () => {
  /** What the module declares at its top level, which is what an import can be in the way of. */
  const declaredIn = (source: string): readonly string[] =>
    [...source.matchAll(/^(?:export )?(?:const|function|type) (\w+)/gm)].map(
      (match) => match[1] ?? "",
    );
  const moduleOf = (schemaExport: string): string => {
    const form: FormIR = { name: "Sample", fields: kitchenSink, diagnostics: [] };

    return (
      tanstackFormAdapter({ form, schemaModule: "schema", schemaExport }).files[0]?.content ?? ""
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
      expect.arrayContaining(["sampleForm", "sampleFormResets", "sampleFormUnfinished"]),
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
      "begun === sampleFormResets.count && halfTyped === sampleFormUnfinished.count && sameValues(sent, sampleForm.state.values),",
    );
  });

  it("is not looked for in a form with no number to type", () => {
    const source = moduleFor([field(["title"], { kind: "string" })]);

    expect(source).toContain(
      "begun === sampleFormResets.count && sameValues(sent, sampleForm.state.values),",
    );
    expect(source).not.toMatch(/unfinished|halfTyped/i);
  });
});
