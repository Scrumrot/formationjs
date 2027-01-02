import {
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeAdd, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import {
  errors,
  fixture,
  inDirectory,
  inProject,
  paths,
  run,
  statuses,
} from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// `formation sync` on a project as it stands: what it regenerates and what it
// refuses, the names two resources may not share, the directory a run is
// confined to, and the migrations a changed schema is written as.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("syncing a project", () => {
  it("finds nothing to do straight after a create", () =>
    inProject(async ({ root }) => {
      const synced = await executeSync(run, root);

      expect(synced.ok).toBe(true);
      expect(statuses(synced)).toEqual(["unchanged"]);
      // Only what the config describes: the skeleton is not a sync's to rewrite.
      expect(paths(synced)).not.toContain("src/server.ts");
      expect(paths(synced)).toContain("src/app.ts");
    }));

  it("regenerates from an edited config: here, a resource limited to reading", () =>
    inProject(async ({ root, read }) => {
      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: { operations?: string[] }[];
      };

      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          ...config,
          resources: config.resources.map((entry) => ({ ...entry, operations: ["list", "read"] })),
        }),
        "utf8",
      );

      const synced = await executeSync(run, root);

      expect(synced.ok).toBe(true);
      expect(await read("src/resources/tasks/routes.ts")).not.toContain("app.post(");
    }));

  it("refuses the whole run when a generated file was edited, and says which", () =>
    inProject(async ({ root, read }) => {
      await writeFile(join(root, "src/resources/tasks/routes.ts"), "// mine now\n", "utf8");
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          server: { api: "hono", db: "postgres", out: "src/resources", app: "src/app.ts" },
          resources: [{ schema: "schemas/task.json", operations: ["list"] }],
        }),
        "utf8",
      );

      const model = await read("src/resources/tasks/model.ts");
      const synced = await executeSync(run, root);

      expect(synced.problem).toBe("blocked");
      expect(synced.blocked).toEqual(["src/resources/tasks/routes.ts"]);
      // Nothing else was regenerated around the file that stood in the way.
      expect(await read("src/resources/tasks/model.ts")).toBe(model);
    }));

  it("says what is wrong with a config, at the key that is wrong", () =>
    inProject(async ({ root }) => {
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({ server: { api: "koa" }, resources: [] }),
        "utf8",
      );

      const synced = await executeSync(run, root);

      expect(synced.ok).toBe(false);
      // The config's to fix, like one that does not parse, and not a schema's.
      expect(synced.problem).toBe("usage");
      expect(synced.diagnostics[0]?.code).toBe("project/config-invalid");
      expect(synced.diagnostics[0]?.path).toEqual(["server", "api"]);
      expect(synced.diagnostics[0]?.message).toContain('Unknown API framework "koa"');
    }));

  // Each failure carries a path to the key at fault, and a program goes by it.
  // Every one of these was at "server", which is the whole section.
  it('says a word under "server" that it does not know at the key that holds it', () =>
    inProject(async ({ root, read }) => {
      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        server: Readonly<Record<string, unknown>>;
      };
      const at = async (server: Readonly<Record<string, unknown>>): Promise<readonly string[]> => {
        await writeFile(
          join(root, "formation.config.json"),
          JSON.stringify({ ...config, server: { ...config.server, ...server } }),
          "utf8",
        );

        const synced = await executeSync({ ...run, dryRun: true }, root);

        expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
        expect(errors(synced).map(({ code }) => code)).toEqual(
          errors(synced).map(() => "project/config-invalid"),
        );

        return errors(synced).map(({ path = [] }) => path.join("."));
      };
      // One at a time: they share the one config file.
      const wrong = [
        await at({ mcp: "tool" }),
        await at({ graphql: "grap" }),
        await at({ api: "koa" }),
        await at({ db: "mongo" }),
        await at({ auth: "basic" }),
        await at({ client: "axios" }),
      ];

      expect(wrong).toEqual([
        ["server.mcp"],
        ["server.graphql"],
        ["server.api"],
        ["server.db"],
        ["server.auth"],
        ["server.client"],
      ]);
      // Two at once, each at its own.
      expect(await at({ mcp: "tool", db: "mongo" })).toEqual(["server.db", "server.mcp"]);
      // A word that is known and is not built beside the framework there is: at
      // the key that asks for it, and not at the framework's.
      expect(await at({ api: "express", mcp: "tools" })).toEqual(["server.mcp"]);
      expect(await at({ api: "spring", db: "postgres", graphql: "subgraph" })).toEqual([
        "server.graphql",
      ]);
    }));

  it("says what needs routes at its own key, in a project that has none", () =>
    inDirectory(async (root) => {
      const at = async (server: Readonly<Record<string, unknown>>): Promise<readonly string[]> => {
        await writeFile(
          join(root, "formation.config.json"),
          JSON.stringify({ server: { out: "src/resources", ...server }, resources: [] }),
          "utf8",
        );

        const synced = await executeSync({ ...run, dryRun: true }, root);

        expect(synced.ok).toBe(false);

        return errors(synced).map(({ path = [] }) => path.join("."));
      };

      expect(await at({ auth: "oidc" })).toEqual(["server.auth"]);
      expect(await at({ client: "fetch", db: "postgres" })).toEqual(["server.client"]);
      expect(await at({ mcp: "tools" })).toEqual(["server.mcp"]);
    }));

  it("says so when there is no project here", () =>
    inDirectory(async (directory) => {
      const synced = await executeSync(run, directory);

      expect(synced.problem).toBe("usage");
      expect(synced.diagnostics[0]?.code).toBe("project/config-missing");
      // Having looked is all it did: no lock left, and no folder made for one.
      expect(await readdir(directory)).toEqual([]);
    }));
});

describe("names across a project", () => {
  type Config = { server: Record<string, unknown>; resources: Record<string, unknown>[] };

  /** A schema with a title and one field, written into the project's `schemas/`. */
  const withSchema = (root: string, file: string, title: string, field: string): Promise<void> =>
    writeFile(
      join(root, "schemas", file),
      JSON.stringify({
        title,
        type: "object",
        properties: { [field]: { type: "string" } },
        required: [field],
      }),
      "utf8",
    );

  const reconfigure = async (
    { root, read }: Project,
    change: (config: Config) => Config,
  ): Promise<void> => {
    const config = JSON.parse((await read("formation.config.json")) ?? "{}") as Config;

    await writeFile(join(root, "formation.config.json"), JSON.stringify(change(config)), "utf8");
  };

  const said = (result: RunResult): string =>
    errors(result)
      .map((diagnostic) => diagnostic.message)
      .join(" ");

  it("refuses two resources with one name, whatever their plurals", () =>
    inProject(async (project) => {
      await withSchema(project.root, "a.json", "Item", "label");
      await withSchema(project.root, "b.json", "Item", "sku");
      await reconfigure(project, (config) => ({
        ...config,
        resources: [
          ...config.resources,
          { schema: "schemas/a.json" },
          // The way out the old message offered. It satisfied the check, the
          // run reported success, and `src/app.ts` imported ItemRepository,
          // createItemRoutes and the rest twice, from two folders.
          { schema: "schemas/b.json", plural: "LineItems" },
        ],
      }));

      const app = await project.read("src/app.ts");
      const synced = await executeSync(run, project.root);

      expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
      expect(errors(synced).map((diagnostic) => [diagnostic.code, diagnostic.path])).toEqual([
        ["project/config-invalid", ["resources", "2", "name"]],
      ]);
      expect(said(synced)).toContain('both named "Item"');
      expect(said(synced)).toContain('Give one a different "name".');
      expect(await project.read("src/app.ts")).toBe(app);
    }));

  it("says so once for two entries that share a name and a folder", () =>
    inProject(async (project) => {
      await withSchema(project.root, "a.json", "Task", "label");
      await reconfigure(project, (config) => ({
        ...config,
        resources: [...config.resources, { schema: "schemas/a.json" }],
      }));

      const synced = await executeSync(run, project.root);

      // One cause, one thing to change: the folder follows from the name.
      expect(errors(synced).map((diagnostic) => diagnostic.path)).toEqual([
        ["resources", "1", "name"],
      ]);
    }));

  it("refuses two resources whose derived names meet in the API's description", () =>
    inProject(async (project) => {
      await withSchema(project.root, "book.json", "Book", "title");
      await withSchema(project.root, "book-page.json", "Book Page", "text");
      await reconfigure(project, (config) => ({
        ...config,
        resources: [
          ...config.resources,
          { schema: "schemas/book.json" },
          { schema: "schemas/book-page.json" },
        ],
      }));

      const synced = await executeSync(run, project.root);

      // The page of books and the book page record are both `BookPage`, and a
      // description has one schema per name. The second replaced the first
      // with nothing said, so `GET /books` was documented as answering a page
      // record, and the document still validated.
      expect(synced).toMatchObject({ ok: false, problem: "usage" });
      expect(errors(synced).map((diagnostic) => diagnostic.path)).toEqual([
        ["resources", "2", "name"],
      ]);
      expect(said(synced)).toContain('"BookPage"');
      expect(said(synced)).toContain('"Book" and "BookPage"');
    }));

  it("lets the same two through in a project that describes nothing", () =>
    inProject(async (project) => {
      await withSchema(project.root, "book.json", "Book", "title");
      await withSchema(project.root, "book-page.json", "Book Page", "text");
      await reconfigure(project, (config) => {
        const { openapi: _openapi, ...server } = config.server;

        return {
          server,
          resources: [
            ...config.resources,
            { schema: "schemas/book.json" },
            { schema: "schemas/book-page.json" },
          ],
        };
      });

      // Each folder exports its own `BookPage`, and nothing puts the two in
      // one namespace: the app imports neither.
      const synced = await executeSync({ ...run, dryRun: true }, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain("src/resources/book-pages/model.ts");
    }));

  it("refuses a resource the app's own health check would answer for", () =>
    inProject(async (project) => {
      await withSchema(project.root, "health.json", "Health", "status");
      await reconfigure(project, (config) => ({
        ...config,
        // "Healths" by default, which is nobody's word for it.
        resources: [...config.resources, { schema: "schemas/health.json", plural: "Health" }],
      }));

      const synced = await executeSync({ ...run, dryRun: true }, project.root);

      // The app answers GET /health itself, before any resource is asked, so
      // the list of these was never reached: the run reported success and the
      // project's own test of every listed resource failed.
      expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
      expect(errors(synced).map((diagnostic) => [diagnostic.code, diagnostic.path])).toEqual([
        ["project/config-invalid", ["resources", "1", "plural"]],
      ]);
      expect(said(synced)).toContain("/health");
      expect(said(synced)).toContain('a different "plural"');
    }));

  it("lets a resource be served at /health where no app is generated to answer there", () =>
    inProject(async (project) => {
      await withSchema(project.root, "health.json", "Health", "status");
      await reconfigure(project, (config) => {
        const { app: _app, ...server } = config.server;

        return {
          server,
          resources: [...config.resources, { schema: "schemas/health.json", plural: "Health" }],
        };
      });

      expect((await executeSync({ ...run, dryRun: true }, project.root)).ok).toBe(true);
    }));

  it("refuses a description path the app already answers at: its health check, or a resource", () =>
    inProject(async (project) => {
      const at = async (openapi: string): Promise<RunResult> => {
        await reconfigure(project, (config) => ({
          ...config,
          server: { ...config.server, openapi },
        }));

        return executeSync({ ...run, dryRun: true }, project.root);
      };
      // One at a time: they share the one config file.
      const health = await at("/health");
      const collection = await at("/tasks");
      const record = await at("/tasks/openapi.json");
      const beside = await at("/tasks-openapi.json");

      // Whichever is registered first answers, and the other is never
      // reached: no description at /health, no list at /tasks, and no way to
      // read the task whose key is "openapi.json".
      expect([health, collection, record].map((synced) => [synced.ok, synced.problem])).toEqual([
        [false, "usage"],
        [false, "usage"],
        [false, "usage"],
      ]);
      expect(
        [health, collection, record].map((synced) =>
          errors(synced).map((diagnostic) => diagnostic.path),
        ),
      ).toEqual([[["server", "openapi"]], [["server", "openapi"]], [["server", "openapi"]]]);
      expect(said(health)).toContain("health check");
      expect(said(collection)).toContain('"Task"');
      expect(said(record)).toContain('"Task"');
      // A path that only begins like a resource's is nobody else's.
      expect(beside.ok).toBe(true);
    }));

  it("refuses a resource, and a description, where an app that asks who is calling answers that", () =>
    inProject(async (project) => {
      await withSchema(project.root, "whoami.json", "Whoami", "name");

      const asking = async (
        auth: string,
        openapi = "/openapi.json",
        named = true,
      ): Promise<RunResult> => {
        const access = auth === "none" ? {} : { access: { read: "signed-in", write: "signed-in" } };

        await reconfigure(project, (config) => ({
          ...config,
          server: { ...config.server, auth, openapi },
          resources: [
            { schema: "schemas/task.json", ...access },
            ...(named ? [{ schema: "schemas/whoami.json", plural: "Whoami", ...access }] : []),
          ],
        }));

        return executeSync({ ...run, dryRun: true }, project.root);
      };
      // One at a time: they share the one config file.
      const open = await asking("none");
      const guarded = await asking("oidc");
      const described = await asking("oidc", "/whoami", false);
      const describedOpen = await asking("none", "/whoami", false);

      // With every route open the app answers nothing there, and the name is
      // a resource's like any other.
      expect([open.ok, describedOpen.ok]).toEqual([true, true]);
      expect(errors(guarded).map((diagnostic) => [diagnostic.code, diagnostic.path])).toEqual([
        ["project/config-invalid", ["resources", "1", "plural"]],
      ]);
      expect(said(guarded)).toContain("/whoami");
      expect(said(guarded)).toContain("who is calling");
      expect(errors(described).map((diagnostic) => diagnostic.path)).toEqual([
        ["server", "openapi"],
      ]);
    }));

  // The registry names an option by its flag, and sync has no such flag to give.
  it("names the keys to change in such a refusal, and no flag of another command", () =>
    inProject(async (project) => {
      await reconfigure(project, (config) => ({
        ...config,
        server: { ...config.server, api: "express", mcp: "tools" },
      }));

      const synced = await executeSync({ ...run, dryRun: true }, project.root);

      expect(said(synced)).toContain('mcp "tools" is built beside "api" hono');
      expect(said(synced)).toContain('Beside "api" express it is on the roadmap');
      expect(said(synced)).not.toContain("--");
    }));

  // A migration runner reads a directory, and nothing a run wrote there is ever
  // removed. A resource called Migration, beside migrations kept in the
  // resources' own folder (which is where `adopt` puts them), was written
  // into it: ten modules and a second `create table` among the migrations.
  describe("a resource's folder and the migrations directory", () => {
    const beside = async (
      project: Project,
      server: Readonly<Record<string, unknown>>,
      entry: Readonly<Record<string, unknown>> = {},
    ): Promise<RunResult> => {
      await withSchema(project.root, "migration.json", "Migration", "step");
      await reconfigure(project, (config) => ({
        server: { ...config.server, ...server },
        resources: [
          { schema: "schemas/task.json" },
          { schema: "schemas/migration.json", ...entry },
        ],
      }));

      return executeSync({ ...run, dryRun: true }, project.root);
    };
    const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
      errors(result).map(({ code, path = [] }) => [code, path.join(".")] as const);

    it("refuses the resource whose folder is that directory, at its plural", () =>
      inProject(async (project) => {
        const synced = await beside(project, { migrations: "src/resources/migrations" });

        expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
        expect(refusals(synced)).toEqual([["project/config-invalid", "resources.1.plural"]]);
        expect(said(synced)).toContain(
          '"Migration" would be written into "src/resources/migrations"',
        );
        expect(said(synced)).toContain('"migrations" under "server"');
        expect(said(synced)).toContain('a different "plural"');
      }));

    it("refuses it however the two are spelt, and whichever holds the other", () =>
      inProject(async (project) => {
        // One at a time: they share the one config file.
        const cased = await beside(project, { migrations: "src/resources/Migrations" });
        const dotted = await beside(project, { migrations: "./src/../src/resources/migrations/" });
        const within = await beside(project, { migrations: "src/resources/migrations/sql" });
        const around = await beside(project, { migrations: "src/resources" }, { plural: "Steps" });
        const named = await beside(
          project,
          { migrations: "src/resources/steps" },
          { plural: "Steps" },
        );

        expect([cased, dotted, within, named].map(refusals)).toEqual([
          [["project/config-invalid", "resources.1.plural"]],
          [["project/config-invalid", "resources.1.plural"]],
          [["project/config-invalid", "resources.1.plural"]],
          [["project/config-invalid", "resources.1.plural"]],
        ]);
        expect(said(within)).toContain("holds");
        // Every resource is in the migrations then, and no plural moves one out:
        // said once, of the two directories.
        expect(refusals(around)).toEqual([["project/config-invalid", "server.migrations"]]);
        expect(said(around)).toContain('"out" under "server"');
        expect(said(around)).not.toContain('"plural"');
      }));

    // 0.8.0 wrote a project so, and its table may hold rows. A different
    // "plural" would delete that table, so the refusal has another way out. This
    // goes by it to the end: the files moved, the directory named, and nothing
    // left for a migration to do.
    it("says how a resource whose table is in use keeps it, with its migrations moved and none written", () =>
      inProject(async (project) => {
        const { root } = project;
        const keepIn = (migrations: string): Promise<void> =>
          reconfigure(project, (config) => ({
            server: { ...config.server, migrations },
            resources: [{ schema: "schemas/task.json" }, { schema: "schemas/migration.json" }],
          }));
        /** Moves the numbered files and the snapshot, and says which there were. */
        const move = async (from: string, to: string): Promise<readonly string[]> => {
          const held = (await readdir(join(root, from))).filter(
            (name) => /^\d{4}_\w+\.sql$/.test(name) || name === "snapshot.json",
          );

          await mkdir(join(root, to), { recursive: true });
          await Promise.all(
            held.map((name) => rename(join(root, from, name), join(root, to, name))),
          );

          return [...held].sort();
        };

        await withSchema(root, "migration.json", "Migration", "step");
        await keepIn("migrations");
        expect((await executeSync(run, root)).ok).toBe(true);

        const written = await move("migrations", "src/resources/migrations");

        expect(written).toEqual([
          "0001_create_tasks.sql",
          "0002_create_migrations.sql",
          "snapshot.json",
        ]);
        await keepIn("src/resources/migrations");

        const refused = await executeSync(run, root);

        expect(refusals(refused)).toEqual([["project/config-invalid", "resources.1.plural"]]);
        expect(said(refused)).toContain('name another directory as "migrations" instead');
        expect(said(refused)).toContain("(the numbered files and snapshot.json)");

        await move("src/resources/migrations", "db");
        await keepIn("db");

        const synced = await executeSync(run, root);

        expect(synced.ok, said(synced)).toBe(true);
        expect(statuses(synced)).toEqual(["unchanged"]);
        expect([...(await readdir(join(root, "db")))].sort()).toEqual(written);
      }));

    it("lets the migrations be kept in the resources' folder, and a resource be called Migration, where the two are apart", () =>
      inProject(async (project) => {
        // As `adopt` lays a project out, with no resource of that name.
        const adopted = await beside(
          project,
          { migrations: "src/resources/migrations" },
          { plural: "Steps" },
        );
        // As `create` does, with one.
        const created = await beside(project, { migrations: "migrations" });
        // A folder whose name only begins like the directory's.
        const longer = await beside(project, { migrations: "src/resources/migration" });
        // And a project that keeps no migrations has no such directory.
        const none = await beside(project, { migrations: undefined, db: undefined });

        expect(
          [adopted, created, longer, none].map((synced) => [synced.ok, refusals(synced)]),
        ).toEqual([
          [true, []],
          [true, []],
          [true, []],
          [true, []],
        ]);
        expect(paths(created)).toContain("src/resources/migrations/table.sql");
        expect(paths(adopted)).toContain("src/resources/steps/table.sql");
      }));
  });
});

describe("a run confined to a directory", () => {
  // What the MCP server asks for: nothing the config names may be read, run or
  // written outside the directory the server was started in. A person at a
  // terminal asks for no such thing, and gets none.

  type Workspace = Readonly<{ inner: string; outside: string }>;

  /** A project folder with a schema in it, and a folder beside it that is not the project's. */
  const inWorkspace = (body: (workspace: Workspace) => Promise<void>): Promise<void> =>
    inDirectory(async (directory) => {
      const inner = join(directory, "inner");
      const outside = join(directory, "outside");

      await mkdir(join(inner, "schemas"), { recursive: true });
      await mkdir(outside);
      await copyFile(fixture("product.json"), join(inner, "schemas/product.json"));
      await copyFile(fixture("product.json"), join(outside, "product.json"));
      await body({ inner, outside });
    });

  const configure = (root: string, config: unknown): Promise<void> =>
    writeFile(join(root, "formation.config.json"), JSON.stringify(config), "utf8");

  const keys = (result: RunResult): readonly string[] =>
    result.diagnostics.map((diagnostic) => (diagnostic.path ?? []).join("."));

  it("refuses every path of the config that leaves it, by key, before anything is run or written", () =>
    inWorkspace(async ({ inner, outside }) => {
      const marker = join(outside, "RAN.txt");

      // A module that says so when it is loaded, as reading a Zod schema loads it.
      await writeFile(
        join(outside, "ran.mjs"),
        `import { writeFileSync } from "node:fs";\n\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n`,
        "utf8",
      );
      await configure(inner, {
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
      });

      const synced = await executeSync(run, inner, inner);

      expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
      expect(synced.diagnostics.map((diagnostic) => diagnostic.code)).toEqual(
        synced.diagnostics.map(() => "project/config-invalid"),
      );
      expect(keys(synced)).toEqual([
        "server.out",
        "server.app",
        "server.migrations",
        "resources.1.schema",
      ]);
      expect(synced.diagnostics[0]?.message).toContain('"out" is "../outside/res"');
      // Neither run nor written to: the folder holds what it held.
      expect((await readdir(outside)).sort()).toEqual(["product.json", "ran.mjs"]);
    }));

  it("is not climbed out of through a link", () =>
    inWorkspace(async ({ inner, outside }) => {
      // A junction on Windows, which needs no privilege to make. Elsewhere the
      // type is ignored and this is a symbolic link.
      await symlink(outside, join(inner, "link"), "junction");
      await configure(inner, {
        server: { api: "hono", out: "link/res" },
        resources: [{ schema: "schemas/product.json", key: "sku" }],
      });

      const synced = await executeSync(run, inner, inner);

      // As it is spelt, "link/res" is inside. Where it leads is not.
      expect(synced).toMatchObject({ ok: false, problem: "usage", files: [] });
      expect(keys(synced)).toEqual(["server.out"]);
      expect(await readdir(outside)).toEqual(["product.json"]);
    }));

  it("does not take a folder whose name begins with two dots for the way out", () =>
    inWorkspace(async ({ inner }) => {
      await configure(inner, {
        server: { api: "hono", out: "..generated" },
        resources: [{ schema: "schemas/product.json", key: "sku" }],
      });

      const synced = await executeSync({ ...run, dryRun: true }, inner, inner);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain("..generated/products/model.ts");
    }));

  it("leaves a run that was given no such directory alone", () =>
    inWorkspace(async ({ inner }) => {
      await configure(inner, {
        server: { api: "hono", out: "src/resources" },
        resources: [{ schema: "../outside/product.json", key: "sku" }],
      });

      // A schema kept beside the project, in a sibling package say, is an
      // ordinary thing to have: this repository's own golden project has one.
      const free = await executeSync({ ...run, dryRun: true }, inner);
      // And it is as ordinary in a run confined to a directory that holds both.
      const roomy = await executeSync({ ...run, dryRun: true }, inner, dirname(inner));

      expect(free.ok).toBe(true);
      expect(roomy.ok).toBe(true);
    }));

  it("holds a resource that is being added to the same rule, and leaves the config as it was", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(dirname(root), "product.json"));

      const before = await read("formation.config.json");
      const added = await executeAdd(
        "../product.json",
        { ...run, operations: [], key: "sku" },
        root,
        root,
      );

      expect(added).toMatchObject({ ok: false, problem: "usage", files: [] });
      expect(keys(added)).toEqual(["resources.1.schema"]);
      expect(await read("formation.config.json")).toBe(before);
    }));
});

describe("migrations", () => {
  type Schema = { properties: Record<string, unknown> };

  /** Rewrites the starter schema, the way a person changing their mind would. */
  const changeSchema = async (
    { root, read }: Project,
    change: (schema: Schema) => Schema,
  ): Promise<void> => {
    const schema = JSON.parse((await read("schemas/task.json")) ?? "{}") as Schema;

    await writeFile(join(root, "schemas/task.json"), JSON.stringify(change(schema)), "utf8");
  };

  const withEstimate = (schema: Schema): Schema => ({
    ...schema,
    properties: { ...schema.properties, estimate: { type: "integer", minimum: 0 } },
  });

  it("writes a schema change as the next migration, once", () =>
    inProject(async (project) => {
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);
      const again = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain("migrations/0002_alter_tasks.sql");
      expect(await project.read("migrations/0002_alter_tasks.sql")).toContain(
        'alter table "tasks" add column "estimate" bigint',
      );
      // The snapshot moved with it, so the same change is not written twice.
      expect(
        paths(again).filter((path) => path.endsWith(".sql") && path.startsWith("migrations/")),
      ).toEqual([]);
      expect(statuses(again)).toEqual(["unchanged"]);
    }));

  it("writes none when a change to a schema does not change the table", () =>
    inProject(async (project) => {
      // A pattern is checked by the API and not by the table.
      await changeSchema(project, (schema) => ({
        ...schema,
        properties: {
          ...schema.properties,
          title: { type: "string", minLength: 1, maxLength: 200, pattern: "^[A-Z]" },
        },
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced).filter((path) => /^migrations\/\d/.test(path))).toEqual([]);
    }));

  it("creates a new resource's table in the migration that adds it", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        root,
      );

      expect(added.ok).toBe(true);
      expect(await read("migrations/0002_create_products.sql")).toContain(
        'create table "products"',
      );
    }));

  it("never touches a migration again, even one that was edited", () =>
    inProject(async (project) => {
      const first = "migrations/0001_create_tasks.sql";

      // It says so itself, and a file that is written again says the opposite.
      expect(await project.read(first)).toContain("This file is yours: edit it freely.");
      expect(await project.read("src/app.ts")).toContain(
        "// edited: code of your own goes in a file beside it.",
      );

      await writeFile(join(project.root, first), "-- corrected by hand\n", "utf8");
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);

      // An edited *generated* file would block the run. A migration is written
      // once and is the project's from then on, so it is not in the way.
      expect(synced.ok).toBe(true);
      expect(await project.read(first)).toBe("-- corrected by hand\n");
    }));

  it("warns, on the run, about a migration that deletes data", () =>
    inProject(async (project) => {
      await changeSchema(project, (schema) => {
        const { notes: _notes, ...kept } = schema.properties;

        return { ...schema, properties: kept };
      });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics.map((diagnostic) => diagnostic.code)).toContain(
        "migration/destructive",
      );
      expect(await project.read("migrations/0002_alter_tasks.sql")).toContain("DESTROYS DATA");
    }));

  it("stops when the snapshot cannot be read, rather than creating every table again", () =>
    inProject(async (project) => {
      await writeFile(join(project.root, "migrations/snapshot.json"), "{ not json", "utf8");

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(synced.diagnostics[0]?.code).toBe("migration/snapshot-invalid");
    }));

  it("stops when the snapshot is gone while the migrations are there, and rewrites none", () =>
    inProject(async (project) => {
      const first = "migrations/0001_create_tasks.sql";
      const written = await project.read(first);

      // Lost in a merge, deleted as if it were a cache, caught by an ignore
      // rule: read as "never migrated", it had 0001 written again from today's
      // schema, over the 0001 that databases have run, with nothing said.
      await rm(join(project.root, "migrations/snapshot.json"));
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(
        synced.diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
      ).toMatchObject([{ code: "migration/snapshot-invalid" }]);
      expect(synced.diagnostics.map((diagnostic) => diagnostic.message).join("\n")).toContain(
        "0001_create_tasks.sql",
      );
      expect(await project.read(first)).toBe(written);
      expect(await project.read("migrations/snapshot.json")).toBeUndefined();
      expect(await readdir(join(project.root, "migrations"))).toEqual(["0001_create_tasks.sql"]);
    }));

  it("stops when the snapshot is there and cannot be read, whatever the reason", () =>
    inProject(async (project) => {
      // Imported here, not at the top: the one case that needs a directory
      // where a file should be.
      const { mkdir } = await import("node:fs/promises");
      const first = "migrations/0001_create_tasks.sql";
      const written = await project.read(first);

      // Not absent: there, and not a file that can be read. Only "it is not
      // there" may be taken for a project that has never been migrated.
      await rm(join(project.root, "migrations/snapshot.json"));
      await mkdir(join(project.root, "migrations/snapshot.json"));
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(
        synced.diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
      ).toMatchObject([{ code: "migration/snapshot-invalid" }]);
      expect(await project.read(first)).toBe(written);
    }));

  it("numbers the next migration after every file in the directory, and over none", () =>
    inProject(async (project) => {
      const byHand = "migrations/0002_add_index.sql";
      const index = 'create index "tasks_due_on" on "tasks" ("due_on");\n';

      // Written by a person, or merged in from a branch that synced first: the
      // snapshot does not count it, and counting by the snapshot alone would
      // name the next file 0002 as well.
      await writeFile(join(project.root, byHand), index, "utf8");
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain("migrations/0003_alter_tasks.sql");
      expect(await project.read(byHand)).toBe(index);
      expect(await project.read("migrations/0003_alter_tasks.sql")).toContain(
        'add column "estimate" bigint',
      );
    }));

  it("writes the first migration into a directory that does not exist yet", () =>
    inProject(async (project) => {
      await rm(join(project.root, "migrations"), { recursive: true });

      const synced = await executeSync(run, project.root);

      // No directory is a project nothing was ever written for, which is the
      // one case where no snapshot means "start at 0001".
      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain("migrations/0001_create_tasks.sql");
    }));

  it("is not stopped by a snapshot a formatter has reflowed", () =>
    inProject(async (project) => {
      const path = join(project.root, "migrations/snapshot.json");
      const reflowed = `${JSON.stringify(JSON.parse(await readFile(path, "utf8")), null, 4)}\n`;

      // Its bytes changed and nothing else did. That used to read as an edit,
      // and blocked every sync from then on until --force.
      await writeFile(path, reflowed, "utf8");

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(statuses(synced)).toEqual(["unchanged"]);
      expect(await readFile(path, "utf8")).toBe(reflowed);

      // Nor does it stop the run that has to change it.
      await changeSchema(project, withEstimate);

      const changed = await executeSync(run, project.root);

      expect(changed.ok).toBe(true);
      expect(paths(changed)).toContain("migrations/0002_alter_tasks.sql");
      expect(await readFile(path, "utf8")).toContain("0002_alter_tasks.sql");
    }));

  it("writes none for a project whose config does not ask for them", () =>
    inProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as {
        server: Record<string, unknown>;
      };
      const { migrations: _migrations, ...server } = config.server;

      await writeFile(
        join(project.root, "formation.config.json"),
        JSON.stringify({ ...config, server }),
        "utf8",
      );
      await changeSchema(project, withEstimate);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced).filter((path) => path.startsWith("migrations/"))).toEqual([]);
    }));
});
