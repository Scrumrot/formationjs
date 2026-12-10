import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// The two programs an agent actually starts, as built: `formation` with
// `--json`, and `formation-mcp` over real stdio. Unit tests cover the logic
// from source; this covers what only the built binaries can get wrong, which
// is the one thing a caller parsing their output depends on: that stdout holds
// exactly the document and nothing else.

const project = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(new URL("../../../packages/cli/dist/bin.js", import.meta.url));
const mcp = fileURLToPath(new URL("../../../packages/mcp/dist/bin.js", import.meta.url));

type Ran = Readonly<{ code: number; stdout: string; stderr: string }>;

const formationIn =
  (cwd: string) =>
  (...args: readonly string[]): Promise<Ran> =>
    // The timeout is part of what is under test: a run that is over has to
    // end its process, whatever a schema module left running. One that does
    // not is killed here, and comes back with no exit code at all.
    promisify(execFile)(process.execPath, [cli, ...args], { cwd, timeout: 20_000 }).then(
      (output) => ({ code: 0, stdout: output.stdout, stderr: output.stderr }),
      // A failed run is an answer here, not an exception: its exit code and
      // what it printed are exactly what is under test.
      (cause: Readonly<{ code?: number | null; stdout?: string; stderr?: string }>) => ({
        code: cause.code ?? -1,
        stdout: cause.stdout ?? "",
        stderr: cause.stderr ?? "",
      }),
    );

const formation = formationIn(project);

// Zod modules that do what a real one sometimes does when it is imported:
// print, and leave something running. They are written here, for the length
// of this file's tests, into a directory git ignores. Inside the project,
// because that is where `zod` resolves from and the only place the MCP server
// will load a module from.
const scratch = join(".formation", `cli-test-${process.pid}`);
const NOISE = ["console.log", "console.info", "console.table", "stdout.write"].map(
  (by) => `noise from ${by}`,
);

const modules: Readonly<Record<string, string>> = {
  "noisy.ts": [
    'import { z } from "zod";',
    "",
    `console.log(${JSON.stringify(NOISE[0])});`,
    `console.info(${JSON.stringify(NOISE[1])});`,
    `console.table([${JSON.stringify(NOISE[2])}]);`,
    `process.stdout.write(${JSON.stringify(`${NOISE[3]}\n`)});`,
    "",
    "export const noisySchema = z.object({ title: z.string().min(1) });",
    "",
  ].join("\n"),
  "lingering.ts": [
    'import { z } from "zod";',
    "",
    "// A connection pool, a watcher, a metrics timer: anything that keeps the",
    "// event loop from ever emptying.",
    "setInterval(() => undefined, 1_000);",
    "",
    "export const lingeringSchema = z.object({ title: z.string().min(1) });",
    "",
  ].join("\n"),
};

beforeAll(async () => {
  await mkdir(join(project, scratch), { recursive: true });
  await Promise.all(
    Object.entries(modules).map(([name, content]) =>
      writeFile(join(project, scratch, name), content, "utf8"),
    ),
  );
});

afterAll(() => rm(join(project, scratch), { recursive: true, force: true }));

/** The path of a scratch module as a command line or a tool call names it. */
const scratchModule = (name: string): string => `${scratch.split("\\").join("/")}/${name}`;

type Described = Readonly<{
  commands: readonly Readonly<{
    name: string;
    produces?: Readonly<{ files: readonly Readonly<{ path: string }>[] }>;
  }>[];
}>;

type Run = Readonly<{
  ok: boolean;
  name?: string;
  problem?: string;
  files: readonly Readonly<{ path: string; status: string; content: string }>[];
}>;

const fileName = (path: string): string => path.split("/").pop() ?? path;

/**
 * A written file as the description lists it: by its place in the resource's
 * folder, and a folder inside that (the form's) as one entry, `BookForm/`,
 * whatever is in it. What a form's folder holds is `generate`'s to describe.
 */
const entryIn = (folder: string, path: string): string => {
  const [first = "", ...rest] = path.slice(path.indexOf(folder) + folder.length + 1).split("/");

  return rest.length === 0 ? first : `${first}/`;
};

const described = async (): Promise<Described> =>
  JSON.parse((await formation("describe")).stdout) as Described;

const producedBy = (description: Described, command: string, name: string): readonly string[] =>
  (description.commands.find((entry) => entry.name === command)?.produces?.files ?? []).map(
    (file) => file.path.replace("<Name>", name),
  );

describe("formation --json", () => {
  it("prints one document and nothing else, on stdout or stderr", async () => {
    const ran = await formation(
      "resource",
      "schemas/product.json",
      "--api",
      "hono",
      "--db",
      "postgres",
      "--client",
      "fetch",
      "--openapi",
      "--key",
      "sku",
      "--out",
      "src/generated",
      "--dry-run",
      "--json",
    );
    const run = JSON.parse(ran.stdout) as Run;

    expect(ran.code).toBe(0);
    // The run has things to say (which rules the table cannot check), and in
    // this mode they are in the document, not on stderr.
    expect(ran.stderr).toBe("");
    expect(run.ok).toBe(true);
    expect(run.name).toBe("Product");
    expect(run.files.every((file) => file.status === "unchanged" && file.content.length > 0)).toBe(
      true,
    );
  });

  it("writes only files the description says a run writes", async () => {
    const description = await described();
    const resource = JSON.parse(
      (
        await formation(
          "resource",
          "schemas/library.yaml",
          "--select",
          "Book",
          "--api",
          "hono",
          "--db",
          "postgres",
          "--client",
          "fetch",
          "--openapi",
          // Everything a run can be asked to write, so that the comparison
          // below is of the whole list and not of the part most runs write.
          "--state",
          "zustand",
          "--ui",
          "mui",
          "--list",
          "page",
          "--out",
          "src/generated",
          "--dry-run",
          "--json",
        )
      ).stdout,
    ) as Run;
    const form = JSON.parse(
      (
        await formation(
          "generate",
          "schemas/product.json",
          "--state",
          "zustand",
          "--ui",
          "mui",
          "--out",
          "src/out-forms",
          "--dry-run",
          "--json",
        )
      ).stdout,
    ) as Run;

    // If an emitter starts writing a file the description does not list, an
    // agent would be told less than the truth about what a run does.
    const entries = resource.files.map((file) => entryIn("src/generated/books", file.path));

    expect(resource.ok).toBe(true);
    expect(entries.filter((entry, at) => entries.indexOf(entry) === at)).toEqual(
      producedBy(description, "resource", "Book"),
    );
    expect(form.ok).toBe(true);
    expect(
      form.files
        .map((file) => fileName(file.path))
        .filter((name) => !producedBy(description, "generate", "Product").includes(name)),
    ).toEqual([]);
  });

  it("fails as a document too, with the exit code a script can test", async () => {
    const ran = await formation("resource", "schemas/product.json", "--api", "koa", "--json");
    const run = JSON.parse(ran.stdout) as Run;

    expect(ran.code).toBe(1);
    expect(ran.stderr).toBe("");
    expect(run.ok).toBe(false);
    expect(run.problem).toBe("usage");
  });

  it("separates a wrong schema from a wrong command", async () => {
    const ran = await formation(
      "resource",
      "schemas/product.json",
      "--api",
      "hono",
      "--key",
      "barcode",
      "--json",
    );

    expect(ran.code).toBe(1);
    expect((JSON.parse(ran.stdout) as Run).problem).toBe("input");
  });

  it("keeps what a schema module prints off stdout, however it prints it", async () => {
    const ran = await formation(
      "resource",
      scratchModule("noisy.ts"),
      "--api",
      "hono",
      "--dry-run",
      "--json",
    );

    // Reading a Zod schema runs the module. What it printed came first on
    // stdout, and `JSON.parse` of the "one document" threw on its first word.
    expect(ran.code).toBe(0);
    expect((JSON.parse(ran.stdout) as Run).ok).toBe(true);
    // Not swallowed: it is the module's to say, on the stream nobody parses.
    expect(NOISE.filter((line) => !ran.stderr.includes(line))).toEqual([]);
  });

  it.each([
    ["a missing argument", ["resource", "--api", "hono", "--json"]],
    ["a missing required flag", ["generate", "schemas/product.json", "--json"]],
    ["a flag that does not exist", ["resource", "schemas/product.json", "--bogus", "--json"]],
    ["a flag that does not exist, after --json", ["sync", "--json", "--nope"]],
    ["a command that does not exist", ["frobnicate", "--json"]],
    ["a request for help", ["resource", "--help", "--json"]],
  ])("answers %s with a usage document, not with text", async (_what, args) => {
    const ran = await formation(...args);
    const run = JSON.parse(ran.stdout) as Run;

    // Commander's own refusals used to be a line on stderr and an empty
    // stdout: nothing for the caller that asked for a document to parse.
    expect(ran.code).toBe(1);
    expect(ran.stderr).toBe("");
    expect(run).toMatchObject({ ok: false, problem: "usage", files: [] });
  });

  it("answers a refusal by the file system with a document, and writes nothing", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-golden-io-"));

    try {
      // A file where the output directory would have to be made.
      await writeFile(join(cwd, "out"), "not a directory", "utf8");

      const ran = await formationIn(cwd)(
        "resource",
        join(project, "schemas/product.json"),
        "--api",
        "hono",
        "--key",
        "sku",
        "--out",
        "out",
        "--json",
      );
      const run = JSON.parse(ran.stdout) as Run;

      // A stack trace on stderr, an empty stdout, and whatever had been
      // written before the write that failed left in place.
      expect(ran.code).toBe(1);
      expect(ran.stderr).toBe("");
      expect(run).toMatchObject({ ok: false, problem: "io", files: [] });
      expect(await readdir(cwd)).toEqual(["out"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("ends when the run is over, whatever the schema module left running", async () => {
    const ran = await formation(
      "resource",
      scratchModule("lingering.ts"),
      "--api",
      "hono",
      "--dry-run",
      "--json",
    );

    // The process only set an exit code and waited for the event loop to
    // empty, which a module with a timer or an open connection never lets it.
    expect(ran.code).toBe(0);
    expect((JSON.parse(ran.stdout) as Run).ok).toBe(true);
  });
});

describe("formation-mcp over stdio", () => {
  it("keeps what a schema module prints off the protocol stream", async () => {
    const client = new Client({ name: "golden", version: "0.0.0" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [mcp],
      cwd: project,
      stderr: "pipe",
    });
    // Called for every line on the server's stdout that is not a message.
    const stray = vi.fn();

    client.onerror = stray;
    await client.connect(transport);

    // Asked for as a pipe above, so it is one: everything the server prints
    // that is not protocol, read to the end once the server has exited.
    const said =
      transport.stderr instanceof Readable ? text(transport.stderr) : Promise.resolve("");

    try {
      const result = await client.callTool({
        name: "generate_resource",
        arguments: { schema: scratchModule("noisy.ts"), api: "hono", write: false },
      });
      const content = result.content as readonly Readonly<{ text: string }>[];

      expect(JSON.parse(content[0]?.text ?? "{}")).toMatchObject({ ok: true });
    } finally {
      await client.close();
    }

    // Complete once the server has exited and its stderr has closed.
    const printed = await said;

    // Only `console.log` was sent to stderr. Everything else a module printed
    // went out between two protocol messages.
    expect(stray).not.toHaveBeenCalled();
    expect(NOISE.filter((line) => !printed.includes(line))).toEqual([]);
  });

  it("serves its tools to a client that started it as a subprocess", async () => {
    const client = new Client({ name: "golden", version: "0.0.0" });

    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: [mcp], cwd: project }),
    );

    try {
      const tools = (await client.listTools()).tools.map((tool) => tool.name).sort();
      const result = await client.callTool({
        name: "generate_resource",
        arguments: {
          schema: "schemas/product.json",
          api: "hono",
          db: "postgres",
          client: "fetch",
          key: "sku",
          out: "src/generated",
          write: false,
        },
      });
      const content = result.content as readonly Readonly<{ text: string }>[];
      const run = JSON.parse(content[0]?.text ?? "{}") as Readonly<{ ok: boolean; name: string }>;

      expect(tools).toEqual([
        "add_resource",
        "check_template",
        "create_project",
        "describe",
        "generate_form",
        "generate_resource",
        "sync_project",
      ]);
      expect(run).toMatchObject({ ok: true, name: "Product" });
    } finally {
      await client.close();
    }
  });
});
