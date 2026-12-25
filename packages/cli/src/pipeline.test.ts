import { fileURLToPath } from "node:url";

import type { Stack } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import type { GeneratedForm } from "./pipeline.js";
import { generateForm } from "./pipeline.js";

// The fixtures are the golden project's own schemas, so what is asserted here
// is the same input whose output examples/golden typechecks and runs.
const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden/schemas/${name}`, import.meta.url));

const outDir = fileURLToPath(new URL("../../../examples/golden/src/out", import.meta.url));

const stack = (
  schemaLibrary: Stack["schemaLibrary"],
  stateLibrary: Stack["stateLibrary"] = "zustand",
  uiMajor = 9,
): Stack => ({
  framework: "react",
  stateLibrary,
  uiLibrary: "mui",
  uiMajor,
  schemaLibrary,
  syntax: "ts",
  testRunners: [],
});

const generate = async (
  name: string,
  schemaLibrary: Stack["schemaLibrary"],
  extra: Readonly<{
    select?: string;
    exportName?: string;
    name?: string;
    state?: Stack["stateLibrary"];
  }> = {},
): Promise<GeneratedForm> => {
  const { state, ...request } = extra;
  const outcome = await generateForm({
    schemaPath: fixture(name),
    stack: stack(schemaLibrary, state),
    outDir,
    ...request,
  });

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value;
};

const contentOf = (form: GeneratedForm, path: string): string =>
  form.files.find((file) => file.path === path)?.content ?? "";

describe("the state library is a parameter", () => {
  // The claim the adapter seam makes: what draws the form cannot tell what
  // holds its state. If a UI file ever differs by more than the name of the
  // module it imports from, a state adapter has leaked into the UI.
  const others: readonly Stack["stateLibrary"][] = [
    "formstand",
    "react-hook-form",
    "tanstack-form",
  ];

  const sameUnder = async (file: (form: GeneratedForm) => string): Promise<void> => {
    const zustand = await generate("profile.ts", "zod", { state: "zustand" });
    const rest = await Promise.all(others.map((state) => generate("profile.ts", "zod", { state })));

    expect(rest.map((form) => file(form).replaceAll('"./form"', '"./store"'))).toEqual(
      others.map(() => file(zustand)),
    );
  };

  it("emits identical controls under every state library", () =>
    sameUnder((form) => contentOf(form, "controls.tsx")));

  it("emits an identical form component", () =>
    sameUnder((form) => contentOf(form, "ProfileForm.tsx")));

  it("names the state module after what it holds", async () => {
    const form = await generate("order.json", "json-schema", { state: "formstand" });

    expect(form.files.map((file) => file.path)).toEqual([
      "schema.ts",
      "form.ts",
      "controls.tsx",
      "OrderForm.tsx",
      "index.ts",
    ]);
    expect(contentOf(form, "index.ts")).toContain(
      'export { orderForm, useOrderForm, orderInitialValues, orderValuesFrom } from "./form";',
    );
  });

  it("exports the same contract types from either state module", async () => {
    const exported = async (state: Stack["stateLibrary"]): Promise<string | undefined> =>
      contentOf(await generate("order.json", "json-schema", { state }), "index.ts")
        .split("\n")
        .find((line) => line.startsWith("export type {") && !line.includes("Props"))
        ?.replace('"./form"', '"./store"');

    expect(await Promise.all(others.map(exported))).toEqual(
      others.map(
        () => 'export type { OrderValues, OrderData, OrderPath, OrderStored } from "./store";',
      ),
    );
    expect(await exported("zustand")).toBe(
      'export type { OrderValues, OrderData, OrderPath, OrderStored } from "./store";',
    );
  });
});

describe("the UI library is a parameter", () => {
  // The other half of the seam: the state module cannot tell what draws the
  // form, and a form's use sites cannot either — a kit decides how a control
  // looks, never what it is called or which props it takes.
  const shadcn: Stack = {
    framework: "react",
    stateLibrary: "zustand",
    uiLibrary: "shadcn",
    schemaLibrary: "zod",
    syntax: "ts",
    testRunners: [],
  };

  const generateShadcn = async (
    name: string,
    schemaLibrary: Stack["schemaLibrary"],
    extra: Readonly<{ select?: string; componentsAlias?: string }> = {},
  ): Promise<GeneratedForm> => {
    const outcome = await generateForm({
      schemaPath: fixture(name),
      stack: { ...shadcn, schemaLibrary },
      outDir,
      ...extra,
    });

    if (outcome.kind === "failed") {
      throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
    }
    return outcome.value;
  };

  const controlSites = (form: GeneratedForm, path: string): readonly string[] =>
    contentOf(form, path).match(/<(Text|Number|Boolean|Choice|Date)Control[^>]*\/>/g) ?? [];

  it("emits the same state module under every UI library", async () => {
    const mui = await generate("profile.ts", "zod");
    const other = await generateShadcn("profile.ts", "zod");

    expect(contentOf(other, "store.ts")).toBe(contentOf(mui, "store.ts"));
  });

  it("writes every use of a control the same way, whichever kit draws it", async () => {
    const mui = await generate("profile.ts", "zod");
    const other = await generateShadcn("profile.ts", "zod");
    const sites = controlSites(other, "ProfileForm.tsx");

    expect(sites.length).toBeGreaterThan(20);
    expect(sites).toEqual(controlSites(mui, "ProfileForm.tsx"));
  });

  it("imports each shadcn component from its own file, under the app's alias", async () => {
    const byDefault = contentOf(
      await generateShadcn("consent.json", "json-schema"),
      "controls.tsx",
    );
    const aliased = contentOf(
      await generateShadcn("consent.json", "json-schema", { componentsAlias: "~/shared/ui" }),
      "controls.tsx",
    );

    expect(byDefault).toContain('import { Switch } from "@/components/ui/switch";');
    expect(byDefault).not.toContain("@mui/material");
    expect(aliased).toContain('import { Switch } from "~/shared/ui/switch";');
    expect(aliased).not.toContain("@/components/ui");
  });

  it("says which components the form needs copied in, and nothing it does not use", async () => {
    const consent = await generateShadcn("consent.json", "json-schema");
    const profile = await generateShadcn("profile.ts", "zod");

    // Switches only: no input, no select, no textarea to add.
    expect(consent.copyIn?.components).toEqual(["alert", "button", "field", "switch"]);
    expect(profile.copyIn?.components).toEqual([
      "alert",
      "button",
      "field",
      "input",
      "select",
      "switch",
      "textarea",
    ]);
    // An installed library has nothing to copy in.
    expect((await generate("consent.json", "json-schema")).copyIn).toBeUndefined();
  });

  it("wires each label to its control with an id of its own", async () => {
    const controls = contentOf(await generateShadcn("profile.ts", "zod"), "controls.tsx");

    expect(controls).toContain('import { useId } from "react";');
    expect(controls).toContain("const id = useId();");
    expect(controls).toContain("<FieldLabel htmlFor={id}>");
    expect(controls).toContain("<Input id={id}");
  });

  it("gives a union's picker an id too, though its component is not a control", async () => {
    const form = contentOf(await generateShadcn("profile.ts", "zod"), "ProfileForm.tsx");
    const picker = form.slice(form.indexOf("export const ProfilePaymentVariants"));

    expect(picker).toContain("const variant = useProfileVariant(path);\nconst id = useId();");
    expect(picker).toContain("<SelectTrigger id={id}");
  });

  it('offers "none" under a value Radix accepts, and stores a blank for it', async () => {
    const controls = contentOf(await generateShadcn("profile.ts", "zod"), "controls.tsx");

    // Radix refuses an item whose value is "".
    expect(controls).toContain('<SelectItem value="__none__">None</SelectItem>');
    expect(controls).not.toContain('<SelectItem value="">');
    expect(controls).toContain(
      'field.setValue(((value === "__none__") || (value === "__empty__")) ? "" : value)',
    );
  });

  it("does not count a select opening its menu as leaving the field", async () => {
    const controls = contentOf(await generateShadcn("profile.ts", "zod"), "controls.tsx");

    expect(controls).toContain(
      'onBlur={(event) => (event.currentTarget.getAttribute("data-state") === "closed") && field.onBlur()}',
    );
  });
});

describe("generateForm", () => {
  it("produces the same five-file folder for every input kind", async () => {
    const forms = await Promise.all([
      generate("profile.ts", "zod"),
      generate("order.json", "json-schema"),
      generate("petstore.yaml", "openapi", { select: "NewPet" }),
    ]);

    expect(forms.map((form) => form.folder)).toEqual(["ProfileForm", "OrderForm", "NewPetForm"]);
    expect(forms.map((form) => form.files.map((file) => file.path))).toEqual([
      ["schema.ts", "store.ts", "controls.tsx", "ProfileForm.tsx", "index.ts"],
      ["schema.ts", "store.ts", "controls.tsx", "OrderForm.tsx", "index.ts"],
      ["schema.ts", "store.ts", "controls.tsx", "NewPetForm.tsx", "index.ts"],
    ]);
  });

  it("re-exports a Zod schema instead of regenerating a weaker copy of it", async () => {
    const form = await generate("profile.ts", "zod");

    // Relative to the form folder, extensionless, forward slashes on every OS.
    expect(contentOf(form, "schema.ts")).toContain(
      'export { profileSchema } from "../../../schemas/profile";',
    );
    expect(contentOf(form, "schema.ts")).not.toContain("z.object");
  });

  it("generates the validator when the input is a document", async () => {
    const form = await generate("order.json", "json-schema");

    expect(contentOf(form, "schema.ts")).toContain("export const orderSchema = z.object({");
  });

  it("honors --name over the schema's own", async () => {
    const form = await generate("order.json", "json-schema", { name: "Checkout" });

    expect(form.componentName).toBe("CheckoutForm");
    expect(contentOf(form, "store.ts")).toContain("export const useCheckoutStore");
  });

  it("gives the folder a public API through its index", async () => {
    const index = contentOf(await generate("order.json", "json-schema"), "index.ts");

    expect(index).toContain('export { OrderForm } from "./OrderForm";');
    expect(index).toContain('export { orderSchema } from "./schema";');
    expect(index).toContain(
      'export { useOrderStore, useOrderForm, orderInitialValues, orderValuesFrom } from "./store";',
    );
  });

  it("stamps every file as generated-and-yours", async () => {
    const form = await generate("consent.json", "json-schema");

    expect(
      form.files.every((file) => file.content.startsWith("// Generated by @formationjs/cli")),
    ).toBe(true);
  });

  it("emits no control and no import for a kind the form does not use", async () => {
    const form = await generate("consent.json", "json-schema");
    const controls = contentOf(form, "controls.tsx");

    expect(controls).toContain("export const BooleanControl");
    expect(controls).not.toMatch(/TextControl|NumberControl|ChoiceControl|DateControl|TextField/);
  });

  it("leaves a stub and a warning where a field has no control, and still generates", async () => {
    // `metadata` is a record: no fixed properties, so nothing to bind.
    const outcome = await generateForm({
      schemaPath: fixture("order.json"),
      stack: stack("json-schema"),
      outDir,
    });
    const files = outcome.kind === "ok" ? outcome.value : undefined;

    expect(files && contentOf(files, "OrderForm.tsx")).toContain(
      'TODO(formation): "metadata" has no control',
    );
    // Stubbed in the UI, but still present everywhere the data lives.
    expect(files && contentOf(files, "store.ts")).toContain("metadata: unknown;");
    expect(files && contentOf(files, "schema.ts")).toContain("metadata: z.unknown()");
    expect(
      outcome.diagnostics.some(
        (entry) => entry.code === "schema/unsupported-node" && entry.path?.[0] === "metadata",
      ),
    ).toBe(true);
  });

  it("gives a discriminated union a branch picker and a block per branch", async () => {
    const form = await generate("profile.ts", "zod");
    const component = contentOf(form, "ProfileForm.tsx");

    expect(component).toContain("const variant = useProfileVariant(path);");
    expect(component).toContain('{variant.value === "card" ? (');
    // Branch fields bind at ordinary paths beneath the union.
    expect(component).toContain("path={`${path}.last4`}");
    // A union as a list row is the same component, addressed per row.
    expect(component).toContain("<ProfileNotificationsVariants path={`${path}.${index}`} />");
  });

  it("reads an OpenAPI discriminator whose branches sit behind $refs", async () => {
    const form = await generate("petstore.yaml", "openapi", { select: "NewPet" });

    expect(contentOf(form, "schema.ts")).toContain('housing: z.discriminatedUnion("kind", [');
    expect(contentOf(form, "NewPetForm.tsx")).toContain(
      '<MenuItem value="outdoor">Outdoor</MenuItem>',
    );
  });

  it("emits identical source for MUI 7 and MUI 9", async () => {
    // For a form with no picker in it, as this one is, nothing the adapter
    // writes differs between the two majors. A picker's does (`pickControl`
    // in ui-mui). If this starts failing, the majors have diverged for an
    // ordinary form, and the docs that say otherwise need to change with it.
    const [seven, nine] = await Promise.all(
      [7, 9].map((major) =>
        generateForm({
          schemaPath: fixture("order.json"),
          stack: stack("json-schema", "zustand", major),
          outDir,
        }),
      ),
    );

    // Both were made. Without this the comparison below also holds for two
    // runs that failed, and it did: the majors were once handed over in the
    // state library's place, and `false` was compared with `false`.
    expect([seven?.kind, nine?.kind]).toEqual(["ok", "ok"]);
    expect(seven?.kind === "ok" && seven.value.files).toEqual(
      nine?.kind === "ok" && nine.value.files,
    );
  });
});

describe("failures come back as diagnostics, not exceptions", () => {
  const failure = async (
    name: string,
    schemaLibrary: Stack["schemaLibrary"],
    extra: Readonly<{ select?: string; exportName?: string }> = {},
  ): Promise<string> => {
    const outcome = await generateForm({
      schemaPath: fixture(name),
      stack: stack(schemaLibrary),
      outDir,
      ...extra,
    });

    return outcome.kind === "failed" ? (outcome.diagnostics[0]?.message ?? "") : "generated";
  };

  it("reports a missing file", async () => {
    expect(await failure("nope.json", "json-schema")).toMatch(/could not be read/);
  });

  it("asks which schema when an OpenAPI document holds several", async () => {
    expect(await failure("petstore.yaml", "openapi")).toMatch(/pick one with --select/);
  });

  it("reports a Zod export that does not exist, listing the ones that do", async () => {
    expect(await failure("profile.ts", "zod", { exportName: "nope" })).toMatch(
      /Export "nope" is not a Zod schema\. Schema exports found: profileSchema/,
    );
  });
});
