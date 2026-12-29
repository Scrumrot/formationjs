import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { executeSync } from "./project.js";

// What the files an agent is given say a run exits with, held to what a run
// does. An agent reads `skills/formation` and acts on it: told that one
// refusal "is a usage error (exit 2)", it may wait for a 2 that never comes
// and take a failed run for one that went through. The CLI sets two codes,
// 0 and 1, and says what kind of failure it was in `problem`.

const SKILL = fileURLToPath(new URL("../../../skills/formation/", import.meta.url));

/** Every number a text says a run exits with: "exits 1", "exit code 2", "(exit 2)". */
const exitsSaid = (text: string): readonly number[] =>
  [...text.matchAll(/\bexit(?:s|ed)?(?: with)?(?: code| status)?(?: of| is)? (\d+)\b/gi)].map(
    (found) => Number(found[1]),
  );

/** A project whose config grants a move to a word its state does not have: the refusal the files spoke of. */
const refusedForItsMoves = async (): Promise<Awaited<ReturnType<typeof executeSync>>> => {
  const root = await mkdtemp(join(tmpdir(), "formation-exit-said-"));

  try {
    await mkdir(join(root, "schemas"));
    await writeFile(
      join(root, "schemas/claim.json"),
      JSON.stringify({
        title: "Claim",
        type: "object",
        required: ["title", "status"],
        properties: {
          title: { type: "string" },
          status: {
            type: "string",
            enum: ["draft", "submitted", "approved"],
            default: "draft",
            "x-formation-moves": { draft: ["submitted"], submitted: ["approved"] },
          },
        },
      }),
      "utf8",
    );
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        server: { api: "hono", auth: "oidc", out: "src/resources", app: "src/app.ts" },
        resources: [
          {
            schema: "schemas/claim.json",
            access: { read: "signed-in", write: "signed-in" },
            moves: { archived: ["approver"] },
          },
        ],
      }),
      "utf8",
    );

    return await executeSync({ force: false, dryRun: true }, root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

describe("what the skill files say a run exits with", () => {
  it("is 0 or 1 and no other number, which are the two a run sets", async () => {
    const files = [
      "SKILL.md",
      ...(await readdir(join(SKILL, "reference")))
        .filter((name) => name.endsWith(".md"))
        .map((name) => `reference/${name}`),
    ];
    const said = await Promise.all(
      files.map(
        async (file) => [file, exitsSaid(await readFile(join(SKILL, file), "utf8"))] as const,
      ),
    );

    expect(files.length).toBeGreaterThan(1);
    // The reading finds what is there: the skill's own sentence says both.
    expect(said.find(([file]) => file === "SKILL.md")).toEqual(["SKILL.md", [1]]);
    expect(exitsSaid("It is a usage error (exit 2), and exits with code 3.")).toEqual([2, 3]);
    expect(said.filter(([, codes]) => codes.some((code) => code > 1))).toEqual([]);
  });

  it("is what the refusal they spoke of exits with: 1, and `usage` for what kind it was", async () => {
    const ran = await refusedForItsMoves();

    expect(
      ran.diagnostics.filter((one) => one.severity === "error").map((one) => one.code),
    ).toEqual(["project/moves-unusable"]);
    // The number a run ends with is read off `ok` and nothing else (`printRun`
    // and `printRunJson` in `run.ts`, held in `program.test.ts`): 1 here.
    expect(ran).toMatchObject({ ok: false, problem: "usage", files: [] });
  });
});
