import { describe, expect, it } from "vitest";

import { blocksOf, commandsOf, filesOf, notPrinted, stepOf } from "./shown-commands.mjs";

// The parts that decide what is run and whether the page was right. That the
// commands themselves work is asked by running the script, which needs the
// site installed.

const fence = "```";

describe("what a page shows", () => {
  it("is its fenced blocks, with their titles, and which comes straight after another", () => {
    const page = [
      `${fence}json title="schemas/a.json"`,
      "{}",
      fence,
      "Then:",
      `${fence}bash`,
      "formation sync",
      fence,
      "",
      `${fence}text`,
      "Up to date",
      fence,
    ].join("\r\n");
    const blocks = blocksOf(page);

    expect(blocks.map(({ language, line, follows }) => [language, line, follows])).toEqual([
      ["json", 1, false],
      ["bash", 5, false],
      ["text", 9, true],
    ]);
    expect(filesOf(blocks)).toEqual({ "schemas/a.json": "{}\n" });
  });

  it("is one command to a line, less what is said to the reader", () => {
    expect(
      commandsOf(
        "npm run sync   # writes a migration\n\n# a note\nformation generate a.json \\\n  --ui mui\n",
      ),
    ).toEqual(["npm run sync", "formation generate a.json --ui mui"]);
  });
});

describe("what is done about a command", () => {
  it.each([
    ["npx formation add a.json", ["add", "a.json"]],
    ["formation sync", ["sync"]],
    ["npm run sync", ["sync"]],
    [
      "npx create-formation@latest my-app --template fullstack --auth oidc",
      ["create", "my-app", "--template", "fullstack", "--auth", "oidc"],
    ],
    [
      "npm create formation@latest my-app -- --template fullstack --auth oidc",
      ["create", "my-app", "--template", "fullstack", "--auth", "oidc"],
    ],
  ])("%s is run", (command, words) => {
    expect(stepOf(command)).toEqual({ kind: "formation", words });
  });

  it("passes over what needs a network, a database or a cluster, by name", () => {
    expect(
      ["npm install", "npm run migrate", "docker compose up --build", "terraform apply"].map(
        (command) => stepOf(command).kind,
      ),
    ).toEqual(Array(4).fill("passed-over"));
    // And nothing it has not been told of, or a new one would never be asked about.
    expect(stepOf("npm run migrat").kind).toBe("unknown");
    expect(stepOf("yarn formation sync").kind).toBe("unknown");
  });
});

describe("whether a page shows what was printed", () => {
  const printed = "Generated A\r\n  wrote  a.ts   \n  wrote  b.ts\n  wrote  c.ts\nDone\n";

  it.each([
    ["all of it", "Generated A\n  wrote  a.ts\n  wrote  b.ts\n  wrote  c.ts\nDone"],
    ["the beginning", "Generated A\n  wrote  a.ts"],
    ["what is left out marked", "Generated A\n  ...\n  wrote  c.ts\nDone"],
  ])("passes %s", (_, shown) => {
    expect(notPrinted(shown, printed)).toBeUndefined();
  });

  it.each([
    ["a line it does not print", "Generated B", "Generated B"],
    ["a line left out and not marked", "Generated A\n  wrote  b.ts", "  wrote  b.ts"],
    ["lines out of order", "Generated A\n...\nDone\n  wrote  a.ts", "  wrote  a.ts"],
    ["more than there was", `${printed}More`, "More"],
  ])("finds %s", (_, shown, missing) => {
    expect(notPrinted(shown, printed)).toBe(missing);
  });
});
