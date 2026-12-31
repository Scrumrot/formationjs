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

  it("hands on --data and --graphql untouched, and looks for both among what npm kept", () => {
    const argv = [
      "node",
      "create-formation",
      "my-app",
      "--data",
      "tanstack-query",
      "--graphql=graph",
    ];
    // As `bin.ts` reads them: off the command itself, so these two are looked
    // for because `formation create` has them and not because they are listed.
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === createArguments(argv)[2])
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(createArguments(argv).slice(2)).toEqual(["create", ...argv.slice(2)]);
    expect(flags).toEqual(expect.arrayContaining(["--data", "--graphql"]));
    expect(keptByNpm(flags, argv, { npm_config_data: "true", npm_config_graphql: "x" })).toEqual(
      [],
    );
    // PowerShell's npm, having taken both for itself.
    expect(
      keptByNpm(flags, ["node", "create-formation", "my-app", "tanstack-query", "graph"], {
        npm_config_data: "true",
        npm_config_graphql: "true",
      }),
    ).toEqual(["--data", "--graphql"]);
  });

  it("hands on --tests untouched, and looks for it among what npm kept", () => {
    const argv = ["node", "create-formation", "my-app", "--tests", "playwright"];
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === createArguments(argv)[2])
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(createArguments(argv).slice(2)).toEqual(["create", "my-app", "--tests", "playwright"]);
    expect(
      keptByNpm(flags, ["node", "create-formation", "my-app", "playwright"], {
        npm_config_tests: "true",
      }),
    ).toEqual(["--tests"]);
  });

  // `npm create formation` is `npm exec create-formation`, and `--package` is
  // npm's own there: it names a package to download and run. A flag of ours by
  // that name would have npm fetch whatever is published as com.example.shop.
  it("has no flag by the name npm runs a package by", () => {
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === "create")
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(flags).toContain("--java-package");
    expect(flags).not.toContain("--package");
    expect(flags).not.toContain("--call");
  });

  it("hands on --ui untouched, and looks for it among what npm kept", () => {
    const argv = ["node", "create-formation", "my-app", "--ui", "shadcn"];
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === createArguments(argv)[2])
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(createArguments(argv).slice(2)).toEqual(["create", "my-app", "--ui", "shadcn"]);
    expect(
      keptByNpm(flags, ["node", "create-formation", "my-app", "shadcn"], {
        npm_config_ui: "true",
      }),
    ).toEqual(["--ui"]);
  });

  it("hands on --resources untouched, and looks for it among what npm kept", () => {
    const argv = ["node", "create-formation", "my-chat", "--resources", "thread.json,message.json"];
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === createArguments(argv)[2])
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(createArguments(argv).slice(2)).toEqual([
      "create",
      "my-chat",
      "--resources",
      "thread.json,message.json",
    ]);
    expect(
      keptByNpm(flags, ["node", "create-formation", "my-chat", "thread.json,message.json"], {
        npm_config_resources: "true",
      }),
    ).toEqual(["--resources"]);
  });

  it("hands on --mcp untouched, and looks for it among what npm kept", () => {
    const argv = ["node", "create-formation", "my-api", "--mcp", "tools"];
    const flags =
      buildProgram()
        .commands.find((command) => command.name() === createArguments(argv)[2])
        ?.options.flatMap((option) => (option.long === undefined ? [] : [option.long])) ?? [];

    expect(createArguments(argv).slice(2)).toEqual(["create", ...argv.slice(2)]);
    expect(flags).toContain("--mcp");
    expect(keptByNpm(flags, argv, { npm_config_mcp: "true" })).toEqual([]);
    // PowerShell's npm, having taken it for itself.
    expect(
      keptByNpm(flags, ["node", "create-formation", "my-api", "tools"], {
        npm_config_mcp: "true",
      }),
    ).toEqual(["--mcp"]);
  });

  it("stands for a command the CLI really has", () => {
    // If `create` were renamed, this package would start a project with the
    // wrong command and nothing else would notice.
    expect(buildProgram().commands.map((command) => command.name())).toContain(
      createArguments(["node", "bin"])[2],
    );
  });
});
