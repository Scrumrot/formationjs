import { join, resolve } from "node:path";

import type { Stack } from "@formationjs/registry";
import { resolveStack, stateLibraries, uiLibraries } from "@formationjs/registry";

import { deliver } from "./deliver.js";
import type { GenerateOptions } from "./generate.js";
import { componentsAliasFor, copyInCommand, inferSchemaLibrary } from "./generate.js";
import { exclusively } from "./lock.js";
import { generateForm } from "./pipeline.js";
import type { RunResult } from "./run.js";
import { deliveredRun, failedRun } from "./run.js";
import { stackToCommand, toSelection } from "./stack-command.js";

/**
 * One run of `formation generate`, as data.
 *
 * `runGenerate` in `generate.ts` is the same run rendered for a terminal, and
 * it predates the split between running and rendering, so it prints as it
 * goes. This is the run with nothing printed, for the callers that want the
 * outcome itself: `--json` and the MCP server. It is built on the shared
 * delivery module rather than on `generate.ts`'s own copy of those steps.
 *
 * Two functions for one command is a seam that should close: `runGenerate`
 * becomes `printRun(await executeGenerate(…))`, as `runResource` already is.
 * Until it does, what the two must agree on is shared and not copied: where a
 * copy-in UI kit's components are imported from (`componentsAliasFor`) and
 * the command that adds them (`copyInCommand`), which this run reports as
 * `next`.
 */

const stackLabel = (stack: Stack): string =>
  `${stateLibraries[stack.stateLibrary].label} + ${uiLibraries[stack.uiLibrary].label}${
    stack.uiMajor === undefined ? "" : ` ${stack.uiMajor}`
  }`;

const generateAndDeliver = async (
  schemaArgument: string,
  options: GenerateOptions,
  cwd: string,
  within: string | undefined,
): Promise<RunResult> => {
  const schemaPath = resolve(cwd, schemaArgument);
  const schemaLibrary = options.schema ?? (await inferSchemaLibrary(schemaPath));

  if (schemaLibrary === undefined) {
    return failedRun({ command: "generate" }, "usage", [
      {
        severity: "error",
        code: "stack/unknown-option",
        message: `Cannot tell what kind of schema "${schemaArgument}" is from its extension; pass --schema.`,
      },
    ]);
  }

  const resolution = resolveStack(toSelection({ ...options, schema: schemaLibrary }));

  if (resolution.kind === "invalid") {
    return failedRun({ command: "generate" }, "usage", resolution.diagnostics);
  }

  const stack = resolution.stack;
  const outDir = resolve(cwd, options.out);
  const identity = {
    command: "generate" as const,
    stack: stackLabel(stack),
    reproduce: stackToCommand(schemaArgument, stack, options.out),
  };
  const componentsAlias = await componentsAliasFor(stack, cwd);
  const outcome = await generateForm({
    schemaPath,
    stack,
    outDir,
    ...(componentsAlias === undefined ? {} : { componentsAlias }),
    ...(options.select === undefined ? {} : { select: options.select }),
    ...(options.exportName === undefined ? {} : { exportName: options.exportName }),
    ...(options.name === undefined ? {} : { name: options.name }),
  });

  if (outcome.kind === "failed") return failedRun(identity, "input", outcome.diagnostics);

  const form = outcome.value;
  const run = deliveredRun(
    { ...identity, name: form.componentName },
    await deliver({
      files: form.files,
      folder: join(outDir, form.folder),
      cwd,
      force: options.force,
      dryRun: options.dryRun,
      ...(within === undefined ? {} : { within }),
    }),
    outcome.diagnostics,
  );
  const add = copyInCommand(form);

  // Only after a run that produced the form: a command to add components for
  // files that were refused would send the caller to fix the wrong thing.
  return run.ok && add !== undefined ? { ...run, next: [add] } : run;
};

/**
 * The only run in its working directory while it lasts, like every command
 * that writes the manifest: see `lock.ts`.
 */
export const executeGenerate = (
  schemaArgument: string,
  options: GenerateOptions,
  cwd: string = process.cwd(),
  // A directory the run is confined to: see `executeSync`.
  within?: string,
): Promise<RunResult> =>
  exclusively({ root: cwd, command: "generate", dryRun: options.dryRun }, () =>
    generateAndDeliver(schemaArgument, options, cwd, within),
  );
