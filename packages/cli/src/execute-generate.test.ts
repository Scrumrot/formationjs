import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { executeGenerate } from "./execute-generate.js";
import type { GenerateOptions } from "./generate.js";
import type { RunResult } from "./run.js";

// `executeGenerate` is `formation generate` for a program: `--json` and the
// MCP server return what it returns. A UI kit that is copied into the app
// (shadcn/ui) needs two things from a run that an installed kit does not, and
// this path once had neither: the form has to import from where *this*
// project keeps the kit's components, and the caller has to be told which
// ones to add. A terminal run always did both (`generate.ts`); these hold the
// data path to the same answer.

// The golden project's own schema, so the input here is one whose output
// examples/golden typechecks and runs.
const consent = fileURLToPath(
  new URL("../../../examples/golden/schemas/consent.json", import.meta.url),
);

const options = (ui: string): GenerateOptions => ({
  framework: "react",
  state: "zustand",
  ui,
  syntax: "ts",
  tests: [],
  out: "src/forms",
  force: false,
  // Nothing needs to reach the disk: a dry run carries every file's content.
  dryRun: true,
});

type Project = Readonly<{
  ui: string;
  /** The project's components.json, when it has one. */
  componentsJson?: unknown;
  schema?: string;
}>;

/**
 * One run in a project directory of its own, removed again whatever the run
 * did. The directory is the point: components.json is read from the working
 * directory, so each case needs one that holds exactly what it says.
 */
const generated = async ({ ui, componentsJson, schema = consent }: Project): Promise<RunResult> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-execute-generate-"));

  try {
    await (componentsJson === undefined
      ? Promise.resolve()
      : writeFile(join(cwd, "components.json"), JSON.stringify(componentsJson), "utf8"));

    return await executeGenerate(schema, options(ui), cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

const controlsOf = (run: RunResult): string =>
  run.files.find((file) => file.path.endsWith("controls.tsx"))?.content ?? "";

describe("generate, as data, with a UI kit that is copied into the app", () => {
  it("imports the kit's components from where this project keeps them", async () => {
    const run = await generated({
      ui: "shadcn",
      componentsJson: { aliases: { ui: "~/shared/ui" } },
    });

    expect(run.ok).toBe(true);
    expect(controlsOf(run)).toContain('from "~/shared/ui/switch"');
    expect(controlsOf(run)).not.toContain("@/components/ui");
  });

  it("falls back to shadcn's own default where the project names no place", async () => {
    const run = await generated({ ui: "shadcn" });

    expect(run.ok).toBe(true);
    expect(controlsOf(run)).toContain('from "@/components/ui/switch"');
  });

  it("says what to type to add the components the form imports", async () => {
    const run = await generated({ ui: "shadcn" });
    const words = run.next?.[0]?.split(" ") ?? [];

    expect(run.next).toHaveLength(1);
    expect(words.slice(0, 3)).toEqual(["npx", "shadcn@latest", "add"]);
    // Named by what shadcn's CLI adds them as, and only what this form uses:
    // a consent form is switches, so there is no input or select to add.
    expect(words).toContain("switch");
    expect(words).not.toContain("input");
  });

  it("has nothing to add for a kit that is installed, whatever a components.json says", async () => {
    // A components.json beside a MUI app belongs to something else in that
    // project. It is not read, and no shadcn command is suggested.
    const run = await generated({ ui: "mui", componentsJson: { aliases: { ui: "~/shared/ui" } } });

    expect(run.ok).toBe(true);
    expect(run.next).toBeUndefined();
    expect(controlsOf(run)).not.toContain("~/shared/ui");
  });

  it("suggests nothing after a run that did not produce the form", async () => {
    const run = await generated({
      ui: "shadcn",
      schema: join(tmpdir(), "formation-no-such-schema.json"),
    });

    expect(run.ok).toBe(false);
    expect(run.next).toBeUndefined();
  });
});
