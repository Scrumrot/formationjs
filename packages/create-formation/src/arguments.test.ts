import { buildProgram } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import { createArguments, keptByNpm, keptMessage } from "./arguments.js";

describe("npm create formation", () => {
  it("is formation create, with whatever followed passed through", () => {
    expect(createArguments(["node", "create-formation", "my-api", "--dry-run"])).toEqual([
      "node",
      "create-formation",
      "create",
      "my-api",
      "--dry-run",
    ]);
  });

  // What npm 11 leaves in the environment of the command it runs, as PowerShell
  // has it run: `npm create formation my-app -- --template fullstack --dry-run`.
  const FLAGS = ["--template", "--api", "--force", "--dry-run"];

  it("finds the flags npm took for itself, by what npm left in the environment", () => {
    expect(
      keptByNpm(FLAGS, ["node", "create-formation", "my-app", "fullstack"], {
        npm_config_template: "true",
        npm_config_dry_run: "true",
        npm_config_cache: "somewhere",
      }),
    ).toEqual(["--template", "--dry-run"]);
  });

  it("finds none where the flags reached the command, or none were given", () => {
    const argv = ["node", "create-formation", "my-app", "--template", "fullstack", "--api=hono"];

    expect(keptByNpm(FLAGS, argv, {})).toEqual([]);
    // npx hands a flag on and still records it, where the flag is one of npm's own.
    expect(keptByNpm(FLAGS, argv, { npm_config_template: "true", npm_config_api: "x" })).toEqual(
      [],
    );
    expect(keptByNpm(FLAGS, ["node", "create-formation", "my-app"], {})).toEqual([]);
  });

  it("says which flags, and a spelling that works in any shell", () => {
    const message = keptMessage(["--template", "--dry-run"]);

    expect(message).toContain("npm kept --template, --dry-run for itself");
    expect(message).toContain("npx create-formation@latest my-app --template fullstack");
    expect(message).toContain("'--'");
    // Not PowerShell alone: npm 10.9 hands the -- on there, and 11.4 does not.
    expect(message).toContain("some versions of npm");
  });

  it("stands for a command the CLI really has", () => {
    // If `create` were renamed, this package would start a project with the
    // wrong command and nothing else would notice.
    expect(buildProgram().commands.map((command) => command.name())).toContain(
      createArguments(["node", "bin"])[2],
    );
  });
});
