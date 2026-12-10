import { buildProgram } from "@formationjs/cli";
import { describe, expect, it } from "vitest";

import { createArguments } from "./arguments.js";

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

  it("stands for a command the CLI really has", () => {
    // If `create` were renamed, this package would start a project with the
    // wrong command and nothing else would notice.
    expect(buildProgram().commands.map((command) => command.name())).toContain(
      createArguments(["node", "bin"])[2],
    );
  });
});
