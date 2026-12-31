import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { createServer } from "./server.js";

// A real MCP client talking to the real server over the SDK's in-memory
// transport: the protocol, the argument validation and the tools are all the
// ones an agent meets, with only the pipe replaced.

// The server-side golden project doubles as the project the tools run in: its
// schemas are the fixtures and its committed output is what a run should find.
const project = fileURLToPath(new URL("../../../examples/golden-api/", import.meta.url));

const connect = async (cwd: string): Promise<Client> => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "formation-test", version: "0.0.0" });

  await Promise.all([createServer({ cwd }).connect(serverSide), client.connect(clientSide)]);
  return client;
};

type Listed = Readonly<{
  path: string;
  status: string;
  bytes: number;
  lines: number;
  content?: string;
  diff?: string;
}>;

type Answer = Readonly<{
  failed: boolean;
  value: Readonly<{
    ok?: boolean;
    name?: string;
    problem?: string;
    /** Only from a refused run: the files in the way, and what stands in each. */
    blocked?: readonly string[];
    standing?: readonly Readonly<{
      path: string;
      diff: string;
      belongs: string;
      moved: boolean;
    }>[];
    files?: readonly Listed[];
    diagnostics?: readonly Readonly<{
      severity?: string;
      code?: string;
      message: string;
      path?: readonly string[];
    }>[];
    commands?: readonly Readonly<{ name: string }>[];
    /** Only from create_project: what to pass the project tools as `directory`. */
    directory?: string;
    /** Only from check_template: each way the template's options combine. */
    checked?: readonly Readonly<{
      choices: Readonly<Record<string, string>>;
      files: number;
      errors: number;
      warnings: number;
    }>[];
  }>;
}>;

const said = (answer: Answer): string =>
  (answer.value.diagnostics ?? []).map((diagnostic) => diagnostic.message).join(" ");

const call = async (
  client: Client,
  name: string,
  args: Readonly<Record<string, unknown>> = {},
): Promise<Answer> => {
  const result = await client.callTool({ name, arguments: { ...args } });
  const content = result.content as readonly Readonly<{ type: string; text: string }>[];

  return {
    failed: result.isError === true,
    value: JSON.parse(content[0]?.text ?? "{}") as Answer["value"],
  };
};

const product = {
  schema: "schemas/product.json",
  api: "hono",
  db: "postgres",
  client: "fetch",
  // As the golden project generates it, so a dry run finds it as committed.
  openapi: true,
  key: "sku",
};

describe("what an agent can discover", () => {
  it("offers its tools, each saying when to reach for it", async () => {
    const tools = (await (await connect(project)).listTools()).tools;

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "add_resource",
      "check_template",
      "create_project",
      "describe",
      "generate_form",
      "generate_resource",
      "sync_project",
    ]);
    expect(tools.every((tool) => (tool.description ?? "").length > 80)).toBe(true);
  });

  it("describes the CLI the tools are built on, so stacks need not be guessed", async () => {
    const described = await call(await connect(project), "describe");

    expect(described.failed).toBe(false);
    expect(described.value.commands?.map((command) => command.name)).toEqual(
      expect.arrayContaining(["generate", "resource"]),
    );
  });
});

describe("generating", () => {
  it("reports where each file is and how big, without spending tokens on its text", async () => {
    const answer = await call(await connect(project), "generate_resource", {
      ...product,
      out: "src/generated",
      write: false,
    });

    expect(answer.failed).toBe(false);
    expect(answer.value.name).toBe("Product");
    // The golden output is committed, so a dry run over it finds every file
    // already in place.
    expect(answer.value.files?.map((file) => [file.path, file.status])).toEqual([
      ["src/generated/products/schema.ts", "unchanged"],
      ["src/generated/products/model.ts", "unchanged"],
      ["src/generated/products/repository.ts", "unchanged"],
      ["src/generated/products/handlers.ts", "unchanged"],
      ["src/generated/products/openapi.ts", "unchanged"],
      ["src/generated/products/example.ts", "unchanged"],
      ["src/generated/products/routes.ts", "unchanged"],
      ["src/generated/products/table.sql", "unchanged"],
      ["src/generated/products/repository.postgres.ts", "unchanged"],
      ["src/generated/products/client.ts", "unchanged"],
      ["src/generated/products/index.ts", "unchanged"],
    ]);
    expect(answer.value.files?.every((file) => file.bytes > 0 && file.lines > 0)).toBe(true);
    expect(answer.value.files?.some((file) => file.content !== undefined)).toBe(false);
  });

  it("includes the text when asked, and it is the text on disk", async () => {
    const answer = await call(await connect(project), "generate_resource", {
      ...product,
      out: "src/generated",
      write: false,
      contents: true,
    });
    const table = answer.value.files?.find((file) => file.path.endsWith("table.sql"));

    expect(table?.content).toBe(
      await readFile(join(project, "src/generated/products/table.sql"), "utf8"),
    );
    expect(table?.bytes).toBe(Buffer.byteLength(table?.content ?? "", "utf8"));
  });

  it("shows what a changed schema would change, as lines, and writes nothing", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-changes-"));
    const schema = (extra: Readonly<Record<string, unknown>>): string =>
      JSON.stringify({
        title: "Note",
        type: "object",
        required: ["text"],
        properties: { text: { type: "string", maxLength: 80 }, ...extra },
      });
    const asked = { schema: "note.json", api: "hono", db: "postgres", out: "src" };

    try {
      const client = await connect(cwd);

      await writeFile(join(cwd, "note.json"), schema({}));
      await call(client, "generate_resource", asked);
      await writeFile(join(cwd, "note.json"), schema({ stars: { type: "integer" } }));

      const before = await readFile(join(cwd, "src/notes/table.sql"), "utf8");
      // No `write: false`: asked to show its changes, a run does not make them.
      const answer = await call(client, "generate_resource", { ...asked, changes: true });
      const of = (name: string) => answer.value.files?.find((file) => file.path.endsWith(name));

      expect(answer.failed).toBe(false);
      expect(of("table.sql")?.status).toBe("planned");
      expect(of("table.sql")?.diff?.split("\n")[0]).toMatch(/^@@ -\d+,\d+ \+\d+,\d+ @@$/);
      expect(of("table.sql")?.diff).toContain('+  "stars" bigint');
      // A file the change does not reach has none, and no file's text is sent.
      expect(of("routes.ts")).toMatchObject({ status: "unchanged" });
      expect(of("routes.ts")?.diff).toBeUndefined();
      expect(answer.value.files?.some((file) => file.content !== undefined)).toBe(false);
      expect(await readFile(join(cwd, "src/notes/table.sql"), "utf8")).toBe(before);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("generates a form through the same door", async () => {
    const answer = await call(await connect(project), "generate_form", {
      schema: "schemas/ticket.ts",
      state: "zustand",
      ui: "mui",
      out: "src/out-forms",
      write: false,
    });

    expect(answer.failed).toBe(false);
    expect(answer.value.name).toBe("TicketForm");
    expect(answer.value.files?.map((file) => file.status)).toEqual(
      answer.value.files?.map(() => "planned"),
    );
    expect(answer.value.files?.map((file) => file.path)).toContain(
      "src/out-forms/TicketForm/TicketForm.tsx",
    );
  });

  it("writes into the project by default, and finds its own work on the next call", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-"));

    try {
      await copyFile(join(project, "schemas/product.json"), join(cwd, "product.json"));

      const client = await connect(cwd);
      const args = { schema: "product.json", api: "hono", db: "postgres", key: "sku" };
      const first = await call(client, "generate_resource", args);
      const second = await call(client, "generate_resource", args);

      expect(first.value.files?.every((file) => file.status === "written")).toBe(true);
      expect(second.value.files?.every((file) => file.status === "unchanged")).toBe(true);
      expect(await readFile(join(cwd, "src/server/products/table.sql"), "utf8")).toContain(
        'create table "products"',
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("a run refused for a file somebody changed", () => {
  /** A line of somebody's own at the end of a file. */
  const changed = async (path: string): Promise<void> =>
    writeFile(path, `${await readFile(path, "utf8")}// mine\n`, "utf8");

  it("is told which lines stand in the way, and that a form's file draws where its store does not", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-"));

    try {
      await copyFile(join(project, "schemas/product.json"), join(cwd, "product.json"));

      const client = await connect(cwd);
      const args = { schema: "product.json", state: "zustand", ui: "mui", out: "src/forms" };
      const first = await call(client, "generate_form", args);
      const paths = first.value.files?.map((file) => file.path) ?? [];
      const store = paths.find((path) => path.endsWith("/store.ts")) ?? "";
      const form = paths.find((path) => /Form\/[^/]+Form\.tsx$/.test(path)) ?? "";

      await changed(join(cwd, store));
      await changed(join(cwd, form));

      const refused = await call(client, "generate_form", args);

      expect(refused.failed).toBe(true);
      expect(refused.value).toMatchObject({ ok: false, problem: "blocked", files: [] });
      expect(refused.value.blocked).toEqual([store, form]);
      // What an agent decides by: whose each line is, and where a change
      // like it goes. Before this a refusal was two paths and `force`.
      expect(refused.value.standing).toEqual([
        {
          path: store,
          diff: expect.stringMatching(/^@@ [^\n]+ @@\n(?: [^\n]*\n)+\+\/\/ mine$/),
          belongs: "derived",
          moved: false,
        },
        {
          path: form,
          diff: expect.stringMatching(/^@@ [^\n]+ @@\n(?: [^\n]*\n)+\+\/\/ mine$/),
          belongs: "drawn",
          moved: false,
        },
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("a web front for a Rust service", () => {
  const rust = {
    schema: "schemas/product.json",
    api: "axum",
    client: "fetch",
    key: "sku",
    out: ".formation/mcp-web/service",
    write: false,
  };

  it("is generated through the same tool, into the folder it is told, and listed with the module", async () => {
    const answer = await call(await connect(project), "generate_resource", {
      ...rust,
      webOut: ".formation/mcp-web/web",
    });
    const paths = (answer.value.files ?? []).map((file) => file.path);

    expect(said(answer)).not.toContain("--web-out");
    expect(answer.failed).toBe(false);
    expect(
      paths.filter((path) => path.startsWith(".formation/mcp-web/service/products/")),
    ).toContain(".formation/mcp-web/service/products/routes.rs");
    expect(paths.filter((path) => path.startsWith(".formation/mcp-web/web/"))).toEqual(
      ["schema.ts", "model.ts", "types.ts", "client.ts", "index.ts"].map(
        (file) => `.formation/mcp-web/web/products/${file}`,
      ),
    );
  });

  it("is refused with nowhere to go, in words that say what to pass", async () => {
    const answer = await call(await connect(project), "generate_resource", rust);

    expect(answer.failed).toBe(true);
    // In this tool's own word for it: there is no argument called --web-out.
    expect(said(answer)).toContain("pass webOut to say where it goes");
    expect(said(answer)).not.toContain("--web-out");
  });

  it("names its own argument wherever a refusal speaks of that folder", async () => {
    const client = await connect(project);
    const same = await call(client, "generate_resource", {
      ...rust,
      out: ".formation/mcp-web/both",
      webOut: ".formation/mcp-web/both",
    });
    const unwanted = await call(client, "generate_resource", {
      ...rust,
      api: "hono",
      webOut: ".formation/mcp-web/web",
    });

    expect(same.failed).toBe(true);
    expect(said(same)).toContain(
      "webOut (.formation/mcp-web/both) and --out (.formation/mcp-web/both) have to be two folders",
    );
    expect(said(unwanted)).toContain("leave webOut out");
    expect(`${said(same)}${said(unwanted)}`).not.toContain("--web-out");
  });

  it("says in the tool's own text what webOut is for", async () => {
    const { tools } = await (await connect(project)).listTools();
    const tool = tools.find((entry) => entry.name === "generate_resource");
    const properties = (tool?.inputSchema.properties ?? {}) as Readonly<
      Record<string, Readonly<{ description?: string }>>
    >;

    expect(tool?.description).toContain("pass webOut");
    expect(
      [
        "Only beside api 'axum'",
        "nothing that is a server",
        "types.ts where the resource can be listed or takes a body it can refuse",
        "client.ts where client is given",
        "a folder apart from out",
        "refused",
        // Where a project asks instead, now that its config can.
        "out under web, beside client under server",
        "sync_project writes it with the project's rules",
      ].filter((part) => !(properties["webOut"]?.description ?? "").includes(part)),
    ).toEqual([]);
  });

  it("says in the project tools' own text how a project's config asks for one, and what is not written", async () => {
    const { tools } = await (await connect(project)).listTools();
    const text = (name: string): string =>
      tools.find((entry) => entry.name === name)?.description ?? "";

    expect(
      [
        'Where the service is in Rust ("api": "axum") that section also needs "out"',
        'a directory apart from the server\'s "out" and "migrations" such as web/src/resources',
        // What needs a client is a list, in a Rust project as in any other.
        '"list" needs "client" under "server" there as in any project, and a form ("state") needs none',
        "types.ts and client.ts where a client is asked for",
        'its Rust module under the server\'s "out" and its web side',
        "with the project's access rules in both",
        // What it does not do, said where it says what it does: no template
        // makes the package these files go in.
        // Said of a project that came from rust-service: two templates make one now.
        "the front end they are in is the project's own to provide where the project came from rust-service (rust-fullstack and rust-fullstack-single create one)",
        // Everything the web side imports, by name.
        'React, the UI library, zod and the state library "state" names installed, TypeScript with JSX turned on',
        "a rust-service project's .gitignore, .dockerignore and Dockerfile know nothing of it",
        "to be run in the package whose components.json was read",
        // And what a changed config leaves behind: nothing.
        'an "out" or an "app" that moved, an "app" under "web" or a whole "web" section taken out',
        // And the one file a changed config hands over instead.
        'Taking "app" out of "server" leaves the module in place',
        'nothing behind a symbolic link or a junction beneath an "out" (an "out" that is itself a link is taken as given) and nothing outside the directory this server runs in is ever removed',
        'Outside the project a file is removed only under an "out" the config still names',
        'A TypeScript project must leave "out" out of "web"',
        '"out" and "app" under "web"',
      ].filter((part) => !text("sync_project").includes(part)),
    ).toEqual([]);
    expect(text("add_resource")).toContain(
      "in a project whose service is in Rust into a folder of its own under that section's out",
    );
  });

  it("is written for every resource of a Rust project whose config asks, through the project tools", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-rust-web-"));

    try {
      const created = await call(await connect(cwd), "create_project", {
        directory: "shop",
        template: "rust-service",
        auth: "oidc",
      });
      const root = join(cwd, "shop");
      const path = join(root, "formation.config.json");
      const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
        server: Readonly<Record<string, unknown>>;
      }>;
      const asking = (out: string): string =>
        JSON.stringify({
          ...config,
          server: { ...config.server, client: "fetch" },
          web: { state: "zustand", ui: "mui", list: "page", out, app: "web/src/web/pages.tsx" },
        });
      const client = await connect(root);

      expect(created.failed).toBe(false);

      // Beside the project and not in it: the server may not write there,
      // whichever key of the config says to.
      await writeFile(path, asking("../front/src/resources"), "utf8");

      const outside = await call(client, "sync_project");

      expect(outside.failed).toBe(true);
      expect(outside.value.diagnostics?.map((diagnostic) => diagnostic.path?.join("."))).toEqual([
        "web.out",
      ]);
      expect(await readdir(cwd)).toEqual(["shop"]);

      await writeFile(path, asking("web/src/resources"), "utf8");

      const synced = await call(client, "sync_project", { contents: true });
      const written = (synced.value.files ?? []).filter((file) => file.status === "written");

      expect(said(synced)).toBe("");
      expect(synced.failed).toBe(false);
      expect(written.map((file) => file.path)).toEqual(
        expect.arrayContaining([
          "web/src/resources/tasks/client.ts",
          "web/src/resources/tasks/TaskListPage.tsx",
          "web/src/web/pages.tsx",
        ]),
      );
      // The Rust half was there already, and is listed as it was found.
      expect(
        (synced.value.files ?? []).find((file) => file.path === "src/resources/tasks/routes.rs"),
      ).toMatchObject({ status: "unchanged" });
      // With the project's rules, which is what `generate_resource` could
      // not give it: the client knows what a caller not signed in is told.
      expect(
        written.find((file) => file.path === "web/src/resources/tasks/client.ts")?.content,
      ).toContain('kind: "unauthenticated"');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});

describe("a whole project", () => {
  it("is created, grown and regenerated through three tools", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-project-"));

    try {
      const created = await call(await connect(cwd), "create_project", { directory: "shop" });

      expect(created.failed).toBe(false);
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["package.json", "src/server.ts", "src/app.ts"]),
      );

      // From here on the project is the server's working directory, as it is
      // for an agent that opens the project it just made.
      const project = join(cwd, "shop");
      const client = await connect(project);

      await copyFile(
        fileURLToPath(
          new URL("../../../examples/golden-api/schemas/product.json", import.meta.url),
        ),
        join(project, "schemas/product.json"),
      );

      const added = await call(client, "add_resource", {
        schema: "schemas/product.json",
        key: "sku",
      });
      const synced = await call(client, "sync_project");

      expect(added.failed).toBe(false);
      expect(added.value.files?.[0]).toMatchObject({
        path: "formation.config.json",
        status: "written",
      });
      expect(await readFile(join(project, "src/app.ts"), "utf8")).toContain('"/products"');
      expect(synced.value.files?.every((file) => file.status === "unchanged")).toBe(true);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("sets a project it would create beside what its own directory holds, and not this server's", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-create-changes-"));
    const of = (answer: Answer, path: string) =>
      answer.value.files?.find((file) => file.path === path);

    try {
      // Files of the directory the server runs in, with the names a project
      // has too. The project goes two folders down, and is not there yet.
      await writeFile(join(cwd, "package.json"), '{ "name": "parent", "private": true }\n');
      await writeFile(join(cwd, "README.md"), "# The parent\n");

      const client = await connect(cwd);
      const fresh = await call(client, "create_project", { directory: "apps/api", changes: true });

      expect(fresh.failed).toBe(false);
      expect(of(fresh, "package.json")?.status).toBe("planned");
      // Nothing is where the project will be, so no file of it has lines
      // that go: only new SQL is shown, whole.
      expect(of(fresh, "package.json")?.diff).toBeUndefined();
      expect(of(fresh, "README.md")?.diff).toBeUndefined();
      expect(
        (fresh.value.files ?? [])
          .filter((file) => file.diff !== undefined)
          .filter((file) => !file.path.endsWith(".sql") || !file.diff?.startsWith("@@ -0,0 "))
          .map((file) => file.path),
      ).toEqual([]);
      // Asked to show its changes, it made none.
      expect((await readdir(cwd)).sort()).toEqual(["README.md", "package.json"]);

      // And where the project's directory does hold a file, that is the one
      // the lines are of.
      await mkdir(join(cwd, "apps/api"), { recursive: true });
      await writeFile(join(cwd, "apps/api/README.md"), "# Mine\n");

      const over = await call(client, "create_project", {
        directory: "apps/api",
        changes: true,
        force: true,
      });

      expect(over.failed).toBe(false);
      expect(of(over, "README.md")?.diff).toContain("-# Mine");
      expect(of(over, "README.md")?.diff).not.toContain("The parent");
      expect(of(over, "package.json")?.diff).toBeUndefined();
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a project that asks who is calling when it is told how they are identified", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-auth-"));

    try {
      const created = await call(await connect(cwd), "create_project", {
        directory: "shop",
        auth: "oidc",
      });
      const config = JSON.parse(
        await readFile(join(cwd, "shop", "formation.config.json"), "utf8"),
      ) as Readonly<{
        server: Readonly<{ auth?: string }>;
        resources: readonly Readonly<{ access?: unknown }>[];
      }>;

      expect(created.failed).toBe(false);
      expect(config.server.auth).toBe("oidc");
      // Stated in the config, where whoever asked for the project can read it.
      expect(config.resources.map((resource) => resource.access)).toEqual([
        { read: "signed-in", write: "signed-in" },
      ]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a service in Java under the package it is told, and refuses one that is none", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-java-"));

    try {
      const client = await connect(cwd);
      const refused = await call(client, "create_project", {
        directory: "bad",
        template: "spring-service",
        javaPackage: "../../outside",
      });
      const created = await call(client, "create_project", {
        directory: "shop",
        template: "spring-service",
        javaPackage: "com.example.shop",
      });

      expect(refused.failed).toBe(true);
      expect(created.failed).toBe(false);
      expect(await readdir(cwd)).toEqual(["shop"]);
      expect(
        await readFile(join(cwd, "shop/src/main/java/com/example/shop/Application.java"), "utf8"),
      ).toContain("package com.example.shop;");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  // The tool's text said this template took no way of signing in, long after it did.
  it("offers a Rust service and its app in one container every way of auth, and says so", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-single-"));

    try {
      const client = await connect(cwd);
      const { tools } = await client.listTools();
      const text = tools.find((tool) => tool.name === "create_project")?.description ?? "";
      const planned = await Promise.all(
        ["none", "oidc", "client-certificate"].map((auth) =>
          call(client, "create_project", {
            directory: auth,
            template: "rust-fullstack-single",
            auth,
            write: false,
          }),
        ),
      );

      expect(planned.map((answer) => [answer.failed, said(answer)])).toEqual(
        planned.map((answer) => [false, said(answer)]),
      );
      expect(text).toContain("rust-fullstack-single template is that crate and that app");
      expect(text).not.toContain("open routes only");
      expect(text).toContain("it takes the same three ways of auth");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a project with a browser's run of its app when it is told to, and says why not", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-tests-"));

    try {
      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "shop",
        template: "fullstack",
        auth: "oidc",
        tests: "playwright",
        write: false,
      });
      const refused = await call(client, "create_project", {
        directory: "other",
        tests: "playwright",
        write: false,
      });

      expect(created.failed).toBe(false);
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["playwright.config.ts", "test/browser/signing-in.spec.ts"]),
      );
      expect(refused.failed).toBe(true);
      expect(refused.value.diagnostics?.[0]?.message).toContain(
        "a template that has one: fullstack, rust-fullstack, rust-fullstack-single.",
      );
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a project of the schemas it is given and no task, and none from outside", async () => {
    const above = await mkdtemp(join(tmpdir(), "formation-mcp-resources-"));
    const cwd = join(above, "here");
    const thread = JSON.stringify({
      title: "Thread",
      type: "object",
      required: ["title"],
      properties: { title: { type: "string", minLength: 1 } },
    });

    try {
      await mkdir(cwd);
      await writeFile(join(cwd, "thread.json"), thread, "utf8");
      await writeFile(join(above, "elsewhere.json"), thread, "utf8");

      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "chat",
        resources: ["thread.json"],
      });
      const refused = await call(client, "create_project", {
        directory: "other",
        resources: ["thread.json", "../elsewhere.json"],
      });
      const paths = created.value.files?.map((file) => file.path) ?? [];

      expect(created.failed).toBe(false);
      expect(paths).toEqual(
        expect.arrayContaining(["schemas/thread.json", "migrations/0001_create_threads.sql"]),
      );
      expect(paths.filter((path) => path.includes("task"))).toEqual([]);
      expect(await readFile(join(cwd, "chat", "schemas", "thread.json"), "utf8")).toContain(
        "Thread",
      );
      expect(refused.failed).toBe(true);
      expect(refused.value.diagnostics?.[0]?.message).toContain("../elsewhere.json");
      await expect(readFile(join(cwd, "other", "package.json"), "utf8")).rejects.toThrow();
    } finally {
      await rm(above, { recursive: true, force: true });
    }
  });

  // An agent has no flag to name one resource by, and was not told what names it.
  it("names a resource after its file where its schema has no title, and says how one is named", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-named-"));

    try {
      await writeFile(
        join(cwd, "users.json"),
        JSON.stringify({
          type: "object",
          required: ["email"],
          properties: { email: { type: "string", minLength: 1 } },
        }),
        "utf8",
      );

      const client = await connect(cwd);
      const { tools } = await client.listTools();
      const shown = (tools.find((tool) => tool.name === "create_project")?.inputSchema.properties ??
        {}) as Readonly<Record<string, Readonly<{ description?: string }>>>;
      const created = await call(client, "create_project", {
        directory: "people",
        resources: ["users.json"],
      });
      const named = (created.value.diagnostics ?? []).filter(
        (diagnostic) => diagnostic.code === "project/resource-named",
      );

      expect(created.failed).toBe(false);
      expect(named).toHaveLength(1);
      expect(named[0]?.message).toContain("in the singular: User,");
      expect(
        JSON.parse(await readFile(join(cwd, "people", "formation.config.json"), "utf8")).resources,
      ).toEqual([{ schema: "schemas/users.json", name: "User" }]);
      expect(created.value.files?.map((file) => file.path)).toContain(
        "migrations/0001_create_users.sql",
      );
      // What the tool says of itself names the code, so that the note is looked for.
      expect(shown["resources"]?.description).toContain("project/resource-named");
      expect(shown["resources"]?.description).toContain("users.json gives User");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a project drawn with the kit it is told, and says why not", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-ui-"));

    try {
      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "shop",
        template: "fullstack",
        ui: "shadcn",
        write: false,
      });
      const refused = await call(client, "create_project", {
        directory: "other",
        ui: "shadcn",
        write: false,
      });

      expect(created.failed).toBe(false);
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["components.json", "src/components/ui/button.tsx"]),
      );
      expect(refused.failed).toBe(true);
      expect(refused.value.diagnostics?.[0]?.message).toContain("fullstack");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a project with a cache for its pages and a graph beside its routes when it is told to, and says why not", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-keys-"));

    try {
      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "shop",
        template: "fullstack",
        data: "tanstack-query",
        graphql: "graph",
      });
      const read = async (path: string): Promise<unknown> =>
        JSON.parse(await readFile(join(cwd, "shop", path), "utf8"));
      // Neither is a thing the template with no app, or an API with no graph, has.
      const refused = await call(client, "create_project", {
        directory: "other",
        data: "tanstack-query",
        write: false,
      });
      const beside = await call(client, "create_project", {
        directory: "other",
        api: "hono",
        graphql: "federation",
      });

      expect(created.failed).toBe(false);
      expect(await read("formation.config.json")).toMatchObject({
        server: { graphql: "graph" },
        web: { data: "tanstack-query" },
      });
      expect(await read("package.json")).toMatchObject({
        dependencies: { graphql: expect.any(String) },
        devDependencies: { "@tanstack/react-query": expect.any(String) },
      });
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["src/web/data.tsx", "src/graphql/graph.ts"]),
      );
      expect(refused.failed).toBe(true);
      expect(refused.value.diagnostics?.[0]?.message).toContain("has no web app");
      expect(beside.failed).toBe(true);
      expect(beside.value.diagnostics?.[0]?.message).toContain(
        'Unknown graphql "federation". Known: none, graph',
      );
      expect(await readdir(cwd)).toEqual(["shop"]);
      // And both are in what the tool says of itself, for whoever lists the tools.
      expect(
        (await client.listTools()).tools
          .filter((tool) => tool.name === "create_project")
          .map((tool) => Object.keys(tool.inputSchema.properties ?? {})),
      ).toEqual([expect.arrayContaining(["data", "graphql"])]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("creates a service with tools for an agent of its own when it is told to, and says why not", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-tools-"));

    try {
      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "shop",
        mcp: "tools",
      });
      const read = async (path: string): Promise<unknown> =>
        JSON.parse(await readFile(join(cwd, "shop", path), "utf8"));
      // Not beside a framework the tools are not written for, nor a word that is none.
      const beside = await call(client, "create_project", {
        directory: "other",
        api: "express",
        mcp: "tools",
      });
      const unknown = await call(client, "create_project", {
        directory: "other",
        mcp: "everything",
      });
      // And `none` is leaving it out. Shown and not written.
      const none = await call(client, "create_project", {
        directory: "plain",
        mcp: "none",
        write: false,
      });

      expect(created.failed).toBe(false);
      expect(await read("formation.config.json")).toMatchObject({ server: { mcp: "tools" } });
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["src/mcp/tools.ts", "src/mcp/routes.ts"]),
      );
      // No package: what answers an agent imports nothing the service does not have.
      expect(
        Object.keys(
          ((await read("package.json")) as { dependencies: Record<string, string> }).dependencies,
        ).filter((name) => name.includes("modelcontextprotocol")),
      ).toEqual([]);
      expect(beside.failed).toBe(true);
      expect(beside.value.diagnostics?.[0]?.message).toBe(
        'mcp "tools" is built beside --api hono, where an agent lists, reads and creates records through the handlers the routes ask. Beside --api express it is on the roadmap but not implemented yet.',
      );
      expect(unknown.failed).toBe(true);
      expect(unknown.value.diagnostics?.[0]?.message).toContain(
        'Unknown mcp "everything". Known: none, tools',
      );
      expect(none.failed).toBe(false);
      // The template's test of the tools, which is skipped until there are some, and no tools.
      expect(
        none.value.files?.map((file) => file.path).filter((path) => path.includes("mcp")),
      ).toEqual(["test/mcp.test.ts"]);
      expect(await readdir(cwd)).toEqual(["shop"]);
      // And it is in what the tool says of itself, for whoever lists the tools.
      expect(
        (await client.listTools()).tools
          .filter((tool) => tool.name === "create_project")
          .map((tool) => Object.keys(tool.inputSchema.properties ?? {})),
      ).toEqual([expect.arrayContaining(["mcp"])]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("grows a project in the session that created it, by being told where it is", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-session-"));

    try {
      // One server, started where an agent starts one: above the project it
      // is about to make. The project tools used to look for a config there
      // and nowhere else, so nothing create_project made could be added to.
      const client = await connect(cwd);
      const created = await call(client, "create_project", { directory: "./shop/" });

      // A model cannot `cd`. The result says what to pass instead.
      expect(created.failed).toBe(false);
      expect(created.value.directory).toBe("shop");

      await copyFile(join(project, "schemas/product.json"), join(cwd, "shop/schemas/product.json"));

      const added = await call(client, "add_resource", {
        directory: "shop",
        // Relative to the project, like every path in its config.
        schema: "schemas/product.json",
        key: "sku",
      });
      const synced = await call(client, "sync_project", { directory: "shop" });

      expect(added.failed).toBe(false);
      expect(added.value.files?.[0]).toMatchObject({
        path: "formation.config.json",
        status: "written",
      });
      expect(await readFile(join(cwd, "shop/src/app.ts"), "utf8")).toContain('"/products"');
      expect(synced.failed).toBe(false);
      expect(synced.value.files?.every((file) => file.status === "unchanged")).toBe(true);
      // Everything is in the project, the record of what was written included.
      expect(await readdir(cwd)).toEqual(["shop"]);
      expect(await readdir(join(cwd, "shop/.formation"))).toEqual(["manifest.json"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("adds a resource like another one, and says what it copied", async () => {
    await inShop(async ({ root, client }) => {
      const config = join(root, "formation.config.json");
      const first = await call(client, "add_resource", {
        schema: "schemas/product.json",
        key: "sku",
      });

      expect(first.failed).toBe(false);

      const before = JSON.parse(await readFile(config, "utf8"));

      await writeFile(
        config,
        JSON.stringify({
          ...before,
          resources: before.resources.map((entry: Readonly<{ schema: string }>) =>
            entry.schema === "schemas/product.json"
              ? { ...entry, operations: ["list", "read"] }
              : entry,
          ),
        }),
      );

      const added = await call(client, "add_resource", {
        schema: "schemas/library.yaml",
        select: "Book",
        like: "product",
      });

      expect(added.failed, said(added)).toBe(false);
      expect(said(added)).toContain("Copied from Product: operations.");
      expect(JSON.parse(await readFile(config, "utf8")).resources).toContainEqual({
        schema: "schemas/library.yaml",
        select: "Book",
        operations: ["list", "read"],
      });
    });
  });

  it("says what to pass when there is no project where it looked", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-nowhere-"));

    try {
      const client = await connect(cwd);
      const synced = await call(client, "sync_project");
      const added = await call(client, "add_resource", { schema: "product.json" });

      expect(synced.failed).toBe(true);
      expect(synced.value.problem).toBe("usage");
      // Something a model can do. "Run this from a project's root" is not.
      expect([said(synced), said(added)].map((message) => message.includes('"directory"'))).toEqual(
        [true, true],
      );
      expect(said(synced)).not.toContain("Run this from");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("will not act on a project outside where the server runs", async () => {
    const client = await connect(project);
    const synced = await call(client, "sync_project", { directory: "..", write: false });
    const added = await call(client, "add_resource", {
      directory: "../golden",
      schema: "schemas/order.json",
      write: false,
    });

    expect([synced.failed, added.failed]).toEqual([true, true]);
    expect(said(synced)).toContain("outside the project");
    expect(said(added)).toContain("outside the project");
  });

  /** A created project, with the server started in it and two more schemas to add. */
  const inShop = async (
    body: (shop: Readonly<{ root: string; client: Client }>) => Promise<void>,
  ): Promise<void> => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-shop-"));

    try {
      await call(await connect(cwd), "create_project", { directory: "shop" });

      const root = join(cwd, "shop");

      await Promise.all(
        ["product.json", "library.yaml"].map((name) =>
          copyFile(join(project, "schemas", name), join(root, "schemas", name)),
        ),
      );
      await body({ root, client: await connect(root) });
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  };

  it("adds every schema in a document but the ones it is told to leave out", () =>
    inShop(async ({ root, client }) => {
      const added = await call(client, "add_resource", {
        schema: "schemas/library.yaml",
        all: true,
        except: ["Unrelated"],
      });

      expect(added.failed).toBe(false);

      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{ resources: readonly Readonly<{ select?: string }>[] }>;

      expect(config.resources.map((entry) => entry.select)).toEqual([undefined, "Book", "Shelf"]);
    }));

  it("keeps both resources when a model adds two in one turn", () =>
    inShop(async ({ root, client }) => {
      // The SDK starts the tool calls of one turn together. Each run read the
      // config, the snapshot and the manifest before the other wrote them:
      // both answered ok, and one resource was in none of the three.
      const added = await Promise.all([
        call(client, "add_resource", { schema: "schemas/product.json", key: "sku" }),
        call(client, "add_resource", { schema: "schemas/library.yaml", select: "Book" }),
      ]);

      expect(added.map((answer) => answer.failed)).toEqual([false, false]);

      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{ resources: readonly Readonly<{ schema: string }>[] }>;
      const manifest = JSON.parse(
        await readFile(join(root, ".formation/manifest.json"), "utf8"),
      ) as Readonly<{ files: Readonly<Record<string, string>> }>;

      const schemas = config.resources.map((entry) => entry.schema);

      // Both are there, after the one the project started with. Which of the
      // two is first is whichever run took its turn first, and two calls
      // started together promise nothing about that: this case used to say
      // "in the order they were called", and failed about one run in twenty
      // on a machine where the second call got there first.
      expect(schemas[0]).toBe("schemas/task.json");
      expect([...schemas.slice(1)].sort()).toEqual([
        "schemas/library.yaml",
        "schemas/product.json",
      ]);
      expect(await readFile(join(root, "src/app.ts"), "utf8")).toContain('"/products"');
      expect(await readFile(join(root, "src/app.ts"), "utf8")).toContain('"/books"');

      // One migration each, numbered in the order the config lists them in:
      // whichever went first, it went first everywhere.
      const [earlier, later] =
        schemas[1] === "schemas/product.json" ? ["products", "books"] : ["books", "products"];

      expect(await readdir(join(root, "migrations"))).toEqual([
        "0001_create_tasks.sql",
        `0002_create_${earlier}.sql`,
        `0003_create_${later}.sql`,
        "snapshot.json",
      ]);
      expect(Object.keys(manifest.files)).toEqual(
        expect.arrayContaining(["src/resources/products/model.ts", "src/resources/books/model.ts"]),
      );
    }));

  it("says what stands in the way of a sync, and that a handler's lines follow from the schema", () =>
    inShop(async ({ root, client }) => {
      const handlers = "src/resources/tasks/handlers.ts";
      const before = await readFile(join(root, handlers), "utf8");

      await writeFile(join(root, handlers), `${before}// mine\n`, "utf8");

      const synced = await call(client, "sync_project", {});

      expect(synced.failed).toBe(true);
      expect(synced.value.problem).toBe("blocked");
      expect(synced.value.standing).toEqual([
        {
          path: handlers,
          diff: expect.stringMatching(/\n\+\/\/ mine$/),
          belongs: "derived",
          moved: false,
        },
      ]);
      expect(await readFile(join(root, handlers), "utf8")).toBe(`${before}// mine\n`);
    }));

  it("lists the files a sync removed, which have no size any more", () =>
    inShop(async ({ root, client }) => {
      await call(client, "add_resource", { schema: "schemas/product.json", key: "sku" });

      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{ resources: readonly Readonly<{ schema: string }>[] }>;

      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          ...config,
          resources: config.resources.filter((entry) => entry.schema !== "schemas/product.json"),
        }),
        "utf8",
      );

      const synced = await call(client, "sync_project", { contents: true });
      const removed = synced.value.files?.filter((file) => file.status === "removed") ?? [];

      expect(synced.failed).toBe(false);
      expect(removed.map((file) => file.path)).toContain("src/resources/products/model.ts");
      expect(removed.every((file) => file.bytes === 0 && file.lines === 0)).toBe(true);
      expect(await readdir(join(root, "src/resources"))).toEqual(["tasks"]);
    }));

  it("creates from a template that is a directory where the server runs, and from none outside it", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-template-"));
    const elsewhere = await mkdtemp(join(tmpdir(), "formation-mcp-elsewhere-"));
    const template = async (root: string): Promise<void> => {
      await mkdir(join(root, "mine", "base"), { recursive: true });
      await writeFile(
        join(root, "mine", "formation.template.json"),
        JSON.stringify({
          formation: 1,
          label: "Mine",
          config: { server: { api: "hono", out: "src/resources" }, resources: [] },
        }),
      );
      await writeFile(join(root, "mine", "base", "README.md"), "# {{name}}\n");
    };

    try {
      await template(cwd);
      await template(elsewhere);

      const client = await connect(cwd);
      const created = await call(client, "create_project", {
        directory: "shop",
        template: "./mine",
      });
      const refused = await call(client, "create_project", {
        directory: "other",
        template: join(elsewhere, "mine"),
      });

      expect(created.failed).toBe(false);
      expect(created.value.files?.map((file) => file.path)).toEqual(
        expect.arrayContaining(["README.md", "formation.config.json"]),
      );
      // The same template, and the one thing wrong with it is where it is.
      expect(refused.failed).toBe(true);
      expect(refused.value.diagnostics?.[0]?.message).toContain("The template");
      expect(refused.value.diagnostics?.[0]?.message).toContain("outside the project");
      expect(await readdir(cwd)).toEqual(["mine", "shop"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("checks a template where the server runs, in every combination of its options, and none outside it", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-check-"));
    const elsewhere = await mkdtemp(join(tmpdir(), "formation-mcp-elsewhere-"));
    const template = async (root: string): Promise<void> => {
      await mkdir(join(root, "mine", "base", "src"), { recursive: true });
      await mkdir(join(root, "mine", "auth", "oidc"), { recursive: true });
      await writeFile(
        join(root, "mine", "formation.template.json"),
        JSON.stringify({
          formation: 1,
          label: "Mine",
          config: { server: { api: "hono", auth: "none", out: "src/resources" }, resources: [] },
          options: { auth: ["none", "oidc"] },
        }),
      );
      await writeFile(join(root, "mine", "base", "README.md"), "# {{name}}\n");
      // What only one of the two choices has: a file that imports nothing the
      // project would hold.
      await writeFile(
        join(root, "mine", "auth", "oidc", "check.ts"),
        'import { keys } from "./keys.js";\n\nexport const checked = keys;\n',
      );
    };

    try {
      await template(cwd);
      await template(elsewhere);

      const client = await connect(cwd);
      const checked = await call(client, "check_template", { template: "./mine" });
      const refused = await call(client, "check_template", { template: join(elsewhere, "mine") });

      expect(checked.failed).toBe(false);
      expect(checked.value.checked).toEqual([
        { choices: { auth: "none" }, files: 2, errors: 0, warnings: 0 },
        { choices: { auth: "oidc" }, files: 3, errors: 0, warnings: 1 },
      ]);
      expect(said(checked)).toContain('imports "./keys.js"');
      expect(said(checked)).toContain("Found with: --auth oidc.");
      expect(refused.failed).toBe(true);
      expect(said(refused)).toContain("outside the project");
      // Nothing was made, by the check that passed or the one refused.
      expect(await readdir(cwd)).toEqual(["mine"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("will not create a project outside where the server runs", async () => {
    const answer = await call(await connect(project), "create_project", {
      directory: "../somewhere-else",
      write: false,
    });

    expect(answer.failed).toBe(true);
    expect(answer.value.diagnostics?.[0]?.message).toContain("outside the project");
  });
});

describe("refusing", () => {
  it("answers a wrong option as an error an agent can act on, naming what is known", async () => {
    const answer = await call(await connect(project), "generate_resource", {
      ...product,
      api: "koa",
      write: false,
    });

    expect(answer.failed).toBe(true);
    expect(answer.value.problem).toBe("usage");
    expect(answer.value.diagnostics?.[0]?.message).toContain("Known: hono");
  });

  it("will not run a schema from outside the project", async () => {
    // A Zod schema is a module, and reading it means running it.
    const answer = await call(await connect(project), "generate_resource", {
      ...product,
      schema: "../golden/schemas/order.json",
      write: false,
    });

    expect(answer.failed).toBe(true);
    expect(answer.value.diagnostics?.[0]?.message).toContain("outside the project");
  });

  it("will not write outside the project", async () => {
    const answer = await call(await connect(project), "generate_form", {
      schema: "schemas/ticket.ts",
      state: "zustand",
      ui: "mui",
      out: "../elsewhere",
    });

    expect(answer.failed).toBe(true);
    expect(answer.value.problem).toBe("usage");
  });

  it("will not write a resource's web side outside the project either", async () => {
    const answer = await call(await connect(project), "generate_resource", {
      schema: "schemas/product.json",
      api: "axum",
      client: "fetch",
      key: "sku",
      webOut: "../elsewhere",
      write: false,
    });

    expect(answer.failed).toBe(true);
    expect(answer.value.problem).toBe("usage");
    expect(said(answer)).toContain(
      'The web output directory "../elsewhere" is outside the project',
    );
  });

  it("does not mistake a name that begins with two dots for a way out of the project", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-dots-"));

    try {
      await mkdir(join(cwd, "..drafts"));
      await copyFile(join(project, "schemas/product.json"), join(cwd, "..drafts/product.json"));

      const answer = await call(await connect(cwd), "generate_resource", {
        schema: "..drafts/product.json",
        api: "hono",
        key: "sku",
        write: false,
      });

      expect(answer.failed).toBe(false);
      expect(answer.value.name).toBe("Product");
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("will not follow a project's config out of the directory the server runs in", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-config-"));
    const inner = join(cwd, "inner");
    const outside = join(cwd, "outside");

    try {
      await mkdir(join(inner, "schemas"), { recursive: true });
      await mkdir(outside);
      await copyFile(join(project, "schemas/product.json"), join(inner, "schemas/product.json"));
      // A module that says so when it is loaded, as reading a Zod schema loads it.
      await writeFile(
        join(outside, "ran.mjs"),
        `import { writeFileSync } from "node:fs";\n\nwriteFileSync(${JSON.stringify(join(outside, "RAN.txt"))}, "ran");\n`,
        "utf8",
      );
      await writeFile(
        join(inner, "formation.config.json"),
        JSON.stringify({
          server: {
            api: "hono",
            db: "postgres",
            out: "../outside/res",
            app: "../outside/app.ts",
            migrations: "../outside/migrations",
          },
          resources: [
            { schema: "schemas/product.json", key: "sku" },
            { schema: "../outside/ran.mjs", library: "zod" },
          ],
        }),
        "utf8",
      );

      // The same paths as arguments were always refused. Read from the config
      // they were not: the module ran, and eleven files were written outside.
      const synced = await call(await connect(inner), "sync_project");

      expect(synced.failed).toBe(true);
      expect(synced.value.problem).toBe("usage");
      expect(synced.value.diagnostics?.map((diagnostic) => diagnostic.path?.join("."))).toEqual([
        "server.out",
        "server.app",
        "server.migrations",
        "resources.1.schema",
      ]);
      expect(await readdir(outside)).toEqual(["ran.mjs"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it("will not write through a link that leads out of the project", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-link-"));
    const inner = join(cwd, "inner");
    const outside = join(cwd, "outside");

    try {
      await mkdir(inner);
      await mkdir(outside);
      await copyFile(join(project, "schemas/product.json"), join(inner, "product.json"));
      // A junction on Windows, which needs no privilege to make. Elsewhere the
      // type is ignored and this is a symbolic link.
      await symlink(outside, join(inner, "link"), "junction");

      const answer = await call(await connect(inner), "generate_resource", {
        schema: "product.json",
        api: "hono",
        key: "sku",
        out: "link/out",
      });

      // Spelt like a folder of the project, which is all that used to be checked.
      expect(answer.failed).toBe(true);
      expect(said(answer)).toContain("outside the project");
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  // The folders a run is given are not the files it writes. Each of these
  // has a folder that reads like one of the project's and is a link a
  // checkout could have come with, beneath a directory that was asked about
  // and is in the project. Files were written through it.
  describe("will not write through a link beneath a directory that is in the project", () => {
    /** A directory to serve from and one beside it, with a link from `at` in the first to the second. */
    const linked = async (
      at: string,
      body: (inner: string, outside: string) => Promise<void>,
      skip: (note: string) => void,
    ): Promise<void> => {
      const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-nested-"));
      const inner = join(cwd, "inner");
      const outside = join(cwd, "outside");

      try {
        await mkdir(join(inner, "schemas"), { recursive: true });
        await mkdir(join(inner, at, ".."), { recursive: true });
        await mkdir(outside);
        await copyFile(join(project, "schemas/product.json"), join(inner, "schemas/product.json"));

        // A junction on Windows, which needs no privilege to make. Elsewhere
        // the type is ignored and this is a symbolic link.
        const made = await symlink(outside, join(inner, at), "junction").then(
          () => true,
          () => false,
        );

        if (!made) return skip("this environment cannot create a junction or a symbolic link");

        await body(inner, outside);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    };

    // The errors only: what a schema's reading has to say of it beside
    // (a rule the database does not keep, say) is said of a refused run too.
    const refusedFor = (answer: Answer): unknown => ({
      failed: answer.failed,
      problem: answer.value.problem,
      codes: answer.value.diagnostics
        ?.filter((diagnostic) => diagnostic.severity === "error")
        .map((diagnostic) => diagnostic.code),
    });

    const REFUSED = { failed: true, problem: "usage", codes: ["run/outside"] };

    it("a project's resource folder, on sync", (context) =>
      linked(
        "src/products",
        async (inner, outside) => {
          await writeFile(
            join(inner, "formation.config.json"),
            JSON.stringify({
              server: { api: "hono", db: "postgres", out: "src" },
              resources: [{ schema: "schemas/product.json", key: "sku" }],
            }),
            "utf8",
          );

          const synced = await call(await connect(inner), "sync_project");

          expect(refusedFor(synced)).toEqual(REFUSED);
          expect(said(synced)).toContain("src/products/schema.ts");
          expect(await readdir(outside)).toEqual([]);
          // And nothing beside it: no record of a run that did not happen.
          expect((await readdir(inner)).sort()).toEqual([
            "formation.config.json",
            "schemas",
            "src",
          ]);

          // Asked what it would do, it says the same and not a list of files.
          expect(
            refusedFor(await call(await connect(inner), "sync_project", { write: false })),
          ).toEqual(REFUSED);
        },
        context.skip,
      ));

    it("a resource's own folder, generated by itself", (context) =>
      linked(
        "out/products",
        async (inner, outside) => {
          const answer = await call(await connect(inner), "generate_resource", {
            schema: "schemas/product.json",
            api: "hono",
            key: "sku",
            out: "out",
          });

          expect(refusedFor(answer)).toEqual(REFUSED);
          expect(await readdir(outside)).toEqual([]);
        },
        context.skip,
      ));

    it("a form's folder", (context) =>
      linked(
        "forms/ProductForm",
        async (inner, outside) => {
          const answer = await call(await connect(inner), "generate_form", {
            schema: "schemas/product.json",
            state: "zustand",
            ui: "mui",
            out: "forms",
          });

          expect(refusedFor(answer)).toEqual(REFUSED);
          expect(await readdir(outside)).toEqual([]);
        },
        context.skip,
      ));

    it("a folder of a directory a project is created into over what is there", (context) =>
      linked(
        "app/src",
        async (inner, outside) => {
          const answer = await call(await connect(inner), "create_project", {
            directory: "app",
            force: true,
          });

          expect(refusedFor(answer)).toEqual(REFUSED);
          expect(await readdir(outside)).toEqual([]);
        },
        context.skip,
      ));
  });

  it("answers a refusal by the file system as a run, like every other result", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-io-"));

    try {
      await copyFile(join(project, "schemas/product.json"), join(cwd, "product.json"));
      // A file where the output directory would have to be made.
      await writeFile(join(cwd, "out"), "not a directory", "utf8");

      const answer = await call(await connect(cwd), "generate_resource", {
        schema: "product.json",
        api: "hono",
        key: "sku",
        out: "out",
      });

      // The write used to throw, which the SDK turns into a bare error
      // string: no run, no problem to read, and JSON.parse of it throws.
      expect(answer.failed).toBe(true);
      expect(answer.value).toMatchObject({ ok: false, problem: "io", files: [] });
      expect(await readFile(join(cwd, "out"), "utf8")).toBe("not a directory");
      // Nothing of the run is left: no half-written folder, no manifest, no lock.
      expect(await readdir(cwd)).toEqual(["out", "product.json"]);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  describe("an argument a tool does not have", () => {
    /** Every file under a directory with its text, so that "nothing was written" is asked of all of it. */
    const held = async (cwd: string): Promise<Readonly<Record<string, string>>> =>
      Object.fromEntries(
        await Promise.all(
          (await readdir(cwd, { recursive: true, withFileTypes: true }))
            .filter((entry) => entry.isFile())
            .map(async (entry) => {
              const path = join(entry.parentPath, entry.name);

              return [path, await readFile(path, "utf8")] as const;
            }),
        ),
      );
    const schema = (title: string): string =>
      JSON.stringify({ title, type: "object", properties: { text: { type: "string" } } });
    // A call of each tool that does what the tool is for, and whether that writes.
    const calls = {
      describe: { writes: false, args: {} },
      check_template: { writes: false, args: { template: "./mine" } },
      generate_form: { writes: true, args: { schema: "note.json", state: "zustand", ui: "mui" } },
      generate_resource: { writes: true, args: { schema: "note.json", api: "hono" } },
      create_project: { writes: true, args: { directory: "other", template: "./mine" } },
      add_resource: { writes: true, args: { directory: "shop", schema: "note.json" } },
      sync_project: { writes: true, args: { directory: "shop" } },
    };
    const inServer = async (body: (client: Client, cwd: string) => Promise<void>) => {
      const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-arguments-"));

      try {
        await mkdir(join(cwd, "mine", "base"), { recursive: true });
        await writeFile(
          join(cwd, "mine", "formation.template.json"),
          JSON.stringify({
            formation: 1,
            label: "Mine",
            config: {
              server: { api: "hono", out: "src/resources", app: "src/app.ts" },
              resources: [],
            },
          }),
        );
        await writeFile(
          join(cwd, "mine", "base", "package.json"),
          JSON.stringify({ name: "{{name}}", dependencies: { hono: "^4.0.0", zod: "^4.0.0" } }),
        );
        await writeFile(join(cwd, "note.json"), schema("Note"));

        const client = await connect(cwd);
        const made = await call(client, "create_project", {
          directory: "shop",
          template: "./mine",
        });

        expect(made.failed, said(made)).toBe(false);
        await writeFile(join(cwd, "shop", "note.json"), schema("Note"));
        // So that a sync has something to write.
        await rm(join(cwd, "shop", "src", "app.ts"));
        await body(client, cwd);
      } finally {
        await rm(cwd, { recursive: true, force: true });
      }
    };

    it("is refused by every tool, by name, with nothing written", () =>
      inServer(async (client, cwd) => {
        const { tools } = await client.listTools();

        // A tool added later has to be added here.
        expect(tools.map(({ name }) => name).sort()).toEqual(Object.keys(calls).sort());
        expect(tools.map(({ inputSchema }) => inputSchema["additionalProperties"])).toEqual(
          tools.map(() => false),
        );

        const before = await held(cwd);

        expect(Object.keys(before).length).toBeGreaterThan(3);

        const answers = await Promise.all(
          Object.entries(calls).map(async ([name, { args, writes }]) => ({
            writes,
            answer: await call(client, name, { ...args, dryRun: true }),
          })),
        );

        expect(await held(cwd)).toEqual(before);
        answers.forEach(({ answer, writes }) => {
          expect(answer.failed).toBe(true);
          expect(answer.value).toMatchObject({ ok: false, problem: "usage", files: [] });
          expect(answer.value.diagnostics?.map(({ code }) => code)).toEqual([
            "stack/unknown-option",
          ]);
          expect(said(answer)).toContain('Unknown argument "dryRun".');
          expect(said(answer).includes('did you mean "write"?')).toBe(writes);
        });
      }));

    // What makes the test above mean something: the same calls without the
    // argument do write, each of them that is said to and no other.
    it.each(Object.entries(calls))("is all that stopped %s", (name, { args, writes }) =>
      inServer(async (client, cwd) => {
        const before = await held(cwd);
        const answer = await call(client, name, args);

        expect(answer.failed, said(answer)).toBe(false);
        expect(Object.keys(await held(cwd)).length > Object.keys(before).length).toBe(writes);
      }),
    );

    it.each([
      ["create_project", { directory: "a", dry_run: true }, 'For "dry_run", did you mean "write"?'],
      ["sync_project", { diff: true }, 'For "diff", did you mean "changes"?'],
      ["create_project", { directory: "a", tempalte: "x" }, 'did you mean "template"?'],
      ["generate_resource", { schema: "note.json", "web-out": "w" }, 'did you mean "webOut"?'],
      ["generate_resource", { schema: "note.json", export: "x" }, 'did you mean "exportName"?'],
    ])("is answered with the one %s has that was likely meant: %j", (name, args, hint) =>
      inServer(async (client) => {
        expect(said(await call(client, name, args))).toContain(hint);
      }),
    );

    it("is answered with what there is where none is close, and lists every one", () =>
      inServer(async (client) => {
        const answer = await call(client, "sync_project", { colour: "red", "si\u200bze": 1 });

        expect(said(answer)).toBe(
          'Unknown arguments "colour", "si\\u200bze". Known here: directory, write, force, contents, changes. Nothing was run and nothing was written.',
        );
      }));

    it("is named also where the call is refused for the argument it left out, and first", () =>
      inServer(async (client) => {
        const answer = await call(client, "generate_resource", { shema: "note.json", api: "hono" });

        expect(answer.failed).toBe(true);
        expect(answer.value.diagnostics?.map(({ message }) => message)).toEqual([
          expect.stringMatching(/^Unknown argument "shema"\. .*did you mean "schema"\?/),
          'The argument "schema" is required and was not given. Nothing was run and nothing was written.',
        ]);
      }));

    // The skill promises an agent that a failure is always a run with a
    // `problem`. The SDK refused these itself, with a text that is no JSON.
    it("is answered as every failure is where its value is of the wrong kind, or it is required and missing", () =>
      inServer(async (client, cwd) => {
        const form = { schema: "note.json", state: "zustand", ui: "mui" };
        const wrong = [
          ["generate_form", { ...form, write: "false" }, '"write" is not of the kind it takes'],
          ["generate_form", { ...form, write: 0 }, "expected boolean, received number"],
          ["generate_form", { ...form, write: null }, "expected boolean, received null"],
          ["generate_form", { ...form, schema: 42 }, "expected string, received number"],
          ["generate_form", { state: "zustand", ui: "mui" }, '"schema" is required'],
          ["create_project", { directory: "p", resources: "note.json" }, "expected array"],
          ["create_project", { directory: "p", resources: ["note.json", 3] }, "it takes at 1."],
          ["sync_project", { directory: 7 }, '"directory" is not of the kind it takes'],
        ] as const;
        const before = await held(cwd);
        // Each read as JSON by `call`, which a bare text would fail.
        const answers = await Promise.all(
          wrong.map(async ([name, args, says]) => ({
            says,
            answer: await call(client, name, args),
          })),
        );

        expect(await held(cwd)).toEqual(before);
        answers.forEach(({ says, answer }) => {
          expect(answer.failed).toBe(true);
          expect(answer.value).toMatchObject({ ok: false, problem: "usage", files: [] });
          expect(answer.value.diagnostics).toHaveLength(1);
          expect(said(answer)).toContain(says);
          expect(said(answer)).toContain("Nothing was run and nothing was written.");
        });
      }));

    // What the SDK holds a call to says nothing of a tool any more, so what a
    // client is shown is asked for here: the kinds, the words and what is required.
    it("is not among what a client is shown, which is what the tool takes", () =>
      inServer(async (client) => {
        const { tools } = await client.listTools();
        const shown = tools.find(({ name }) => name === "create_project")?.inputSchema;

        expect(shown).toMatchObject({
          type: "object",
          required: ["directory"],
          additionalProperties: false,
          properties: {
            write: { type: "boolean", description: expect.stringContaining("dry run") as string },
            resources: { type: "array", items: { type: "string" } },
          },
        });
      }));

    // The one name nothing here can see (`arguments.ts` says why). What is
    // held is that it changes nothing: not the run, and not what it is a run of.
    it("called __proto__ is dropped before any tool is asked, and its value reaches nothing", () =>
      inServer(async (client, cwd) => {
        const args = JSON.parse(
          '{"directory":"shop","write":false,"__proto__":{"write":true,"force":true}}',
        ) as Record<string, unknown>;
        const before = await held(cwd);

        expect(Object.keys(args)).toContain("__proto__");

        // Not through `call`, whose copy would be made without the name.
        const result = await client.callTool({ name: "sync_project", arguments: args });

        expect(result.isError ?? false).toBe(false);
        expect(await held(cwd)).toEqual(before);
      }));
  });

  // One server is one process for many runs, and Prettier keeps the
  // configuration it found for as long as the process lives. A file written by
  // the old one is a file the project's own formatter rewrites, and the next
  // sync then took it for one somebody had edited.
  it("lays files out by the Prettier configuration there is at each run, and not by the one it first found", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-mcp-prettier-"));
    const written = async (out: string): Promise<string> => {
      const answer = await call(client, "generate_form", {
        schema: "note.json",
        state: "zustand",
        ui: "mui",
        out,
      });

      expect(answer.failed, said(answer)).toBe(false);
      return readFile(join(cwd, out, "NoteForm", "index.ts"), "utf8");
    };
    const client = await connect(cwd);

    try {
      await writeFile(
        join(cwd, "note.json"),
        JSON.stringify({ title: "Note", type: "object", properties: { text: { type: "string" } } }),
      );
      // None yet, then one, then the same one changed.
      expect(await written("a")).toContain('from "./NoteForm";');
      await writeFile(join(cwd, ".prettierrc.json"), '{ "singleQuote": true }');
      expect(await written("b")).toContain("from './NoteForm';");
      await writeFile(join(cwd, ".prettierrc.json"), '{ "singleQuote": true, "semi": false }');
      expect(await written("c")).toMatch(/from '\.\/NoteForm'\n/);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
