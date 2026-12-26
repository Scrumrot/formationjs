import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";

import { buildProgram, reportCrash, runProgram } from "./program.js";
import { reserveStdout, writeStdout } from "./stdout.js";

// What a command line turns into before any command has run: under `--json`,
// one document whatever was typed. The built binary's own stdout is the golden
// project's to check (examples/golden-api/src/cli.test.ts); here it is which
// document, for which command line.

// The document is written through `stdout.ts`, which keeps the real stdout
// from the moment it is imported and can point the public one elsewhere. That
// module is what is replaced, so a test neither loses its own output nor has
// to read it back off the process.
vi.mock("./stdout.js", () => ({
  reserveStdout: vi.fn(),
  writeStdout: vi.fn(() => true),
  outputFlushed: vi.fn(() => Promise.resolve()),
}));

type Document = Readonly<{
  ok: boolean;
  command: string;
  problem?: string;
  files: readonly unknown[];
  diagnostics: readonly Readonly<{ severity: string; code: string; message: string }>[];
}>;

const documents = (): readonly Document[] =>
  vi.mocked(writeStdout).mock.calls.map(([text]) => JSON.parse(String(text)) as Document);

const formation = async (...args: readonly string[]): Promise<readonly Document[]> => {
  await runProgram(["node", "formation", ...args]);

  return documents();
};

afterEach(() => {
  vi.clearAllMocks();
  // A run reports how it ended by setting the process's exit code, which
  // would otherwise become the test run's own.
  process.exitCode = undefined;
});

describe("a command line commander refuses, under --json", () => {
  // Each of these used to print one line of text on stderr and leave stdout
  // empty, to a caller that had been promised a document either way.

  it("answers a missing argument with a usage document", async () => {
    const printed = await formation("resource", "--api", "hono", "--json");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({
      ok: false,
      command: "resource",
      problem: "usage",
      files: [],
      diagnostics: [{ severity: "error", message: "missing required argument 'schema'" }],
    });
    expect(process.exitCode).toBe(1);
  });

  it("answers a missing required flag the same way", async () => {
    const printed = await formation("generate", "schemas/task.json", "--json");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "generate", problem: "usage" });
    expect(printed[0]?.diagnostics[0]?.message).toBe(
      "required option '--state <id>' not specified",
    );
  });

  it("answers a flag that does not exist the same way, wherever --json comes", async () => {
    const printed = await formation("sync", "--json", "--nope");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "sync", problem: "usage" });
    expect(printed[0]?.diagnostics[0]?.message).toBe("unknown option '--nope'");
    expect(printed[0]?.diagnostics[0]?.code).toBe("stack/unknown-option");
  });

  it("hands create its --data and --graphql, and a refusal of either is a usage document", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-program-keys-"));
    const from = process.cwd();

    try {
      process.chdir(cwd);

      const [planned, refused] = await formation(
        "create",
        "app",
        "--template",
        "fullstack",
        "--data",
        "tanstack-query",
        "--graphql",
        "graph",
        "--dry-run",
        "--json",
      ).then(() => formation("create", "app", "--data", "tanstack-query", "--json"));
      const written = (planned?.files ?? []) as readonly Readonly<{
        path: string;
        content: string;
      }>[];
      const held = (path: string): string =>
        written.find((file) => file.path === path)?.content ?? "";

      expect(planned).toMatchObject({ ok: true, command: "create" });
      expect(JSON.parse(held("formation.config.json"))).toMatchObject({
        server: { graphql: "graph" },
        web: { data: "tanstack-query" },
      });
      expect(Object.keys(JSON.parse(held("package.json")).dependencies)).toContain("graphql");
      expect(written.map((file) => file.path)).toEqual(
        expect.arrayContaining(["src/web/data.tsx", "src/graphql/routes.ts"]),
      );
      expect(refused).toMatchObject({ ok: false, command: "create", problem: "usage" });
      expect(refused?.diagnostics[0]?.code).toBe("stack/incompatible");
      expect(await readdir(cwd)).toEqual([]);
    } finally {
      process.chdir(from);
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("names check-template too, which generates nothing and is a command all the same", async () => {
    // Every document printed so far comes back, so the second run's is the second.
    await formation("check-template", "--json");
    const [refused, helped] = await formation("check-template", "--help", "--json");

    expect(refused).toMatchObject({ ok: false, command: "check-template", problem: "usage" });
    expect(refused?.diagnostics[0]?.message).toBe("missing required argument 'template'");
    expect(helped).toMatchObject({ ok: false, command: "check-template", problem: "usage" });
    expect(helped?.diagnostics[0]?.message).toContain("Usage: formation check-template");
    // Each kind of fault it reads for, the last of them unsaid for a while.
    ["formatted", "file imported", "package imported", "does not export", "variable"].forEach(
      (kind) => {
        expect(helped?.diagnostics[0]?.message.replace(/\s+/g, " ")).toContain(kind);
      },
    );
  });

  it("names suggest, and under --dry-run prints what it would ask and asks nothing", async () => {
    await formation("suggest", "--json");
    const schema = fileURLToPath(
      new URL("../../../examples/golden-api/schemas/product.json", import.meta.url),
    );
    const [refused, dry] = (await formation(
      "suggest",
      schema,
      "--dry-run",
      "--model",
      "another-model",
      "--plural",
      "Products",
      "--json",
    )) as readonly (Document & {
      suggested?: Readonly<{
        sent: boolean;
        questions: number;
        requests: readonly Readonly<{
          model: string;
          questions: Readonly<Record<string, unknown>>;
        }>[];
      }>;
    })[];

    expect(refused).toMatchObject({ ok: false, command: "suggest", problem: "usage" });
    expect(refused?.diagnostics[0]?.message).toBe("missing required argument 'schema'");
    // No key is set for a test, and none is needed: nothing is sent.
    expect(dry).toMatchObject({ ok: true, command: "suggest", files: [], diagnostics: [] });
    expect(dry?.suggested?.sent).toBe(false);
    expect(dry?.suggested?.requests[0]?.model).toBe("another-model");
    // The flags reach the command: a plural that was given is not asked about.
    expect(
      Object.keys(dry?.suggested?.requests[0]?.questions ?? {}).filter((id) =>
        id.startsWith("plural:"),
      ),
    ).toEqual([]);
    expect(dry?.suggested?.questions).toBeGreaterThan(0);
  });

  it("names no command when the command line named none that exists", async () => {
    const printed = await formation("frobnicate", "--json");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "formation", problem: "usage" });
  });

  it("answers --help with the help text inside the document, not beside it", async () => {
    const printed = await formation("resource", "--help", "--json");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "resource", problem: "usage" });
    expect(printed[0]?.diagnostics[0]?.message).toContain("Usage: formation resource");
    expect(printed[0]?.diagnostics[0]?.message).toContain("formation describe");
    // Not the code of a misspelt option, which it had: nothing was misspelt.
    expect(printed[0]?.diagnostics[0]?.code).toBe("run/answered-in-text");
  });

  it("answers --version with a document too", async () => {
    const printed = await formation("--version", "--json");

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "formation", problem: "usage" });
    expect(printed[0]?.diagnostics[0]?.code).toBe("run/answered-in-text");
  });

  it("lets describe take --json, and prints its one document where a document goes", async () => {
    // It was refused as an unknown option: the command an agent is sent to
    // for the flags was the one command that would not take the flag the
    // agent adds to all of them.
    const printed = (await formation("describe", "--json")) as readonly unknown[];

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ name: "formation" });
    expect(Object.keys(printed[0] as object)).toContain("commands");
  });

  it("takes stdout for the document before anything is parsed or run", async () => {
    await formation("resource", "--json");

    expect(vi.mocked(reserveStdout)).toHaveBeenCalledTimes(1);
  });
});

describe("a command line that reaches its command, under --json", () => {
  it("prints the run's own document, once", async () => {
    // A dry run, so the command stops at its flags without touching the disk.
    const printed = await formation(
      "resource",
      "schemas/task.json",
      "--api",
      "koa",
      "--dry-run",
      "--json",
    );

    expect(printed).toHaveLength(1);
    expect(printed[0]).toMatchObject({ ok: false, command: "resource", problem: "usage" });
    expect(printed[0]?.diagnostics[0]?.message).toContain('Unknown API framework "koa"');
  });
});

describe("a run asked to show what it would change", () => {
  it("is a dry run, whether or not it was called one", async () => {
    const out = await mkdtemp(join(tmpdir(), "formation-diff-"));

    try {
      const printed = await formation(
        "resource",
        fileURLToPath(
          new URL("../../../examples/golden-api/schemas/product.json", import.meta.url),
        ),
        "--api",
        "hono",
        "--key",
        "sku",
        "--out",
        out,
        "--diff",
        "--json",
      );
      const files = (printed[0]?.files ?? []) as readonly Readonly<{ status: string }>[];

      expect(printed[0]).toMatchObject({ ok: true, command: "resource" });
      expect(files.length).toBeGreaterThan(0);
      expect(files.every((file) => file.status === "planned")).toBe(true);
      expect(await readdir(out)).toEqual([]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it("writes no schema from a dump, and shows what one it would replace loses", async () => {
    const out = await mkdtemp(join(tmpdir(), "formation-diff-"));

    try {
      await writeFile(join(out, "tag.json"), '{ "title": "Tag", "description": "Mine." }\n');
      const printed = await formation(
        "schemas",
        fileURLToPath(new URL("./dumps/golden.sql", import.meta.url)),
        "--out",
        out,
        "--table",
        "tags,seats",
        "--force",
        "--diff",
        "--json",
      );
      const files = (printed[0]?.files ?? []) as readonly Readonly<{
        status: string;
        diff?: string;
      }>[];

      expect(printed).toHaveLength(1);
      expect(printed[0]).toMatchObject({ ok: true, command: "schemas", name: "golden.sql" });
      expect(files.map((file) => file.status)).toEqual(["planned", "planned"]);
      // A new file is named and not printed, as for every command.
      expect(
        files.map((file) => file.diff?.includes('-{ "title": "Tag", "description": "Mine." }')),
      ).toEqual([undefined, true]);
      expect(await readdir(out)).toEqual(["tag.json"]);
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  });

  it("is offered by every command that writes over files, and by no other", () => {
    const offering = buildProgram()
      .commands.filter((command) => command.options.some((option) => option.long === "--diff"))
      .map((command) => command.name());

    expect(offering).toEqual([
      "generate",
      "resource",
      "sync",
      "adopt",
      "schemas",
      "upgrade",
      "add",
    ]);
  });
});

describe("an error nothing expected", () => {
  it("is still one document under --json, and called what it is", () => {
    const code = reportCrash(new Error("boom"), ["node", "formation", "sync", "--json"]);

    expect(code).toBe(1);
    expect(documents()).toHaveLength(1);
    expect(documents()[0]).toMatchObject({
      ok: false,
      command: "sync",
      problem: "bug",
      diagnostics: [{ code: "run/unexpected" }],
    });
    expect(documents()[0]?.diagnostics[0]?.message).toContain("boom");
  });

  it("is told to a person on stderr, with the stack a report needs", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = reportCrash(new Error("boom"), ["node", "formation", "sync"]);
    const said = error.mock.calls.map((call) => String(call[0])).join("\n");

    error.mockRestore();

    expect(code).toBe(1);
    expect(documents()).toEqual([]);
    expect(said).toContain("this is a bug in formation");
    expect(said).toContain("program.test.ts");
  });
});
