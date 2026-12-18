import ts from "typescript";
import { describe, expect, it } from "vitest";

import { PICK_IMPORTS, PICK_SHARED, PICK_WAIT } from "./pick.js";

/**
 * The picks' shared code is text, written into a form's controls. What it does
 * in a browser is the golden forms' to show (examples/golden, under both kits
 * and every state library). What is held here is what can be said of the text
 * itself: that it parses, that the rule it narrows by is the server's, and
 * that it names everything it reaches for.
 */

const transpiled = ts.transpileModule(PICK_SHARED.code, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  reportDiagnostics: true,
});

/** The module's exports, run with nothing of React: only what is called at once runs. */
const exported = (): Readonly<Record<string, unknown>> => {
  const exports: Record<string, unknown> = {};

  // A module's text run as a module is, and on its own: the one place this
  // package evaluates what it writes. Called, not constructed: `Function`
  // makes the same function either way.
  Function("exports", transpiled.outputText)(exports);

  return exports;
};

describe("the picks' shared code", () => {
  it("parses", () => {
    expect(transpiled.diagnostics ?? []).toEqual([]);
  });

  it("narrows by the server's rule: A to Z in either case, nothing else folded, anywhere", () => {
    const holds = exported()["pickHolds"] as (label: string, typed: string) => boolean;

    expect(holds("milk", "MILK")).toBe(true);
    expect(holds("Oat milk", "t MI")).toBe(true);
    expect(holds("Ada Lovelace", "")).toBe(true);
    // An e with an acute accent is not its capital, and is not an e.
    expect(holds("élan", "ÉLAN")).toBe(false);
    expect(holds("élan", "elan")).toBe(false);
    expect(holds("élan", "éLAN")).toBe(true);
    // Nor are the letters whose small forms other rules disagree about.
    expect(holds("K", "k")).toBe(false);
    expect(holds("milk", "milks")).toBe(false);
  });

  it("waits as long as it says before it asks", () => {
    expect(PICK_SHARED.code).toContain(`const PICK_WAIT = ${PICK_WAIT};`);
    expect(PICK_WAIT).toBe(250);
  });

  it("names what it imports, and imports what it names", () => {
    expect(PICK_SHARED.uses).toEqual(Object.keys(PICK_IMPORTS));
    expect(
      Object.keys(PICK_IMPORTS).every((name) => RegExp(`\\b${name}\\b`).test(PICK_SHARED.code)),
    ).toBe(true);
  });

  it("says its words in plain full stops", () => {
    expect(PICK_SHARED.code).toContain('"Searching..."');
    expect(PICK_SHARED.code).toContain("Type to narrow it.");
    expect(/[^\x09\x0a\x20-\x7e]/.test(PICK_SHARED.code)).toBe(false);
  });
});
