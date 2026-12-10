import { describe, expect, it } from "vitest";

import { componentsAliasOf } from "./generate.js";

describe("componentsAliasOf", () => {
  it("reads where the app keeps its copied-in components", () => {
    expect(
      componentsAliasOf(JSON.stringify({ aliases: { ui: "~/ui", components: "~/components" } })),
    ).toBe("~/ui");
  });

  it("falls back the way shadcn does when only the components alias is set", () => {
    expect(componentsAliasOf(JSON.stringify({ aliases: { components: "#app/components" } }))).toBe(
      "#app/components/ui",
    );
  });

  it("answers nothing, so the default applies, when the file does not say", () => {
    expect(componentsAliasOf(undefined)).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify({ style: "new-york" }))).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify({ aliases: { ui: 3 } }))).toBeUndefined();
    expect(componentsAliasOf(JSON.stringify(["aliases"]))).toBeUndefined();
  });

  it("does not fail generation over a components.json that is not JSON", () => {
    // shadcn's own CLI is the one to complain about that file.
    expect(componentsAliasOf("{ aliases: ")).toBeUndefined();
  });
});
