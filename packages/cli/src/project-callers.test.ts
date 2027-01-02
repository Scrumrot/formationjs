import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { EXAMPLE_SUBJECT } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import {
  create,
  errors,
  fixture,
  inDirectory,
  inProject,
  paths,
  run,
  statuses,
} from "./project.test-kit.js";
import { executeResource } from "./resource.js";
import type { RunResult } from "./run.js";

// A project that asks who is calling: what `--auth` writes and the rules every
// resource is then asked for, what its routes put on record, and which of its
// records a caller is given.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("a project that identifies its callers", () => {
  /** A service project created with `--auth oidc`, handed to the test. */
  const inGuardedProject = (body: (project: Project) => Promise<void>): Promise<void> =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const created = await executeCreate(
        "app",
        { ...create, api: "express", auth: "oidc" },
        directory,
      );

      if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

      await body({
        root,
        read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      });
    });

  /** The project's config with its first resource's entry changed, written back. */
  const withFirstResource = async (
    project: Project,
    change: (entry: Readonly<Record<string, unknown>>) => unknown,
    server: Readonly<Record<string, unknown>> = {},
  ): Promise<void> => {
    const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Readonly<{
      server: Readonly<Record<string, unknown>>;
      resources: readonly Readonly<Record<string, unknown>>[];
    }>;

    await writeFile(
      join(project.root, "formation.config.json"),
      JSON.stringify({
        ...config,
        server: { ...config.server, ...server },
        resources: config.resources.map((entry, index) => (index === 0 ? change(entry) : entry)),
      }),
    );
  };

  const messages = (result: RunResult): readonly string[] =>
    errors(result).map((diagnostic) => diagnostic.message);

  it("says so in its config, with rules for its starter resource, and checks them in its code", () =>
    inGuardedProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Readonly<{
        server: Readonly<Record<string, unknown>>;
        resources: readonly unknown[];
      }>;

      expect(config.server["auth"]).toBe("oidc");
      expect(config.resources).toEqual([
        { schema: "schemas/task.json", access: { read: "signed-in", write: "signed-in" } },
      ]);
      expect(await project.read("src/resources/tasks/handlers.ts")).toContain(
        "const denied = refusal(caller, MAY.create);",
      );
      expect(await project.read("src/resources/tasks/routes.ts")).toContain("identify: Identify");
      expect(await project.read("src/app.ts")).toContain(
        "createTaskRoutes(repositories.tasks, identify, audit)",
      );
      // The layer's own module, and the dependency it reads tokens with.
      expect(await project.read("src/auth.ts")).toContain('from "jose"');
      expect(await project.read("package.json")).toContain('"jose"');
      expect(await project.read("test/auth.test.ts")).toBeDefined();
    }));

  it("says in the config of a project whose routes are open that they are, and adds no dependency for it", () =>
    inProject(async (project) => {
      expect(await project.read("formation.config.json")).toContain('"auth": "none"');
      expect(await project.read("package.json")).not.toContain("jose");
      expect(await project.read("src/auth.ts")).not.toContain("jose");
      // In its code: the word is in what the handlers say of an entry, which
      // tells a caller's own knowledge from a header's.
      expect(await project.read("src/resources/tasks/handlers.ts")).not.toContain("Caller");
      expect(await project.read("src/resources/tasks/handlers.ts")).not.toContain("(caller");
      expect(await project.read("test/auth.test.ts")).toBeUndefined();
    }));

  it("stays in step when it is synced again", () =>
    inGuardedProject(async (project) => {
      expect(statuses(await executeSync(run, project.root))).toEqual(["unchanged"]);
    }));

  it("refuses a resource that does not say who may do what, and writes nothing", () =>
    inGuardedProject(async (project) => {
      await withFirstResource(project, ({ access: _access, ...entry }) => entry);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(messages(synced)[0]).toContain(
        'This project identifies its callers ("auth": "oidc"), so every resource says who each of its operations is open to, and this one does not.',
      );
      expect(errors(synced)[0]?.path).toEqual(["resources", "0", "access"]);
    }));

  it("refuses rules that leave an operation out: nothing is granted by not saying", () =>
    inGuardedProject(async (project) => {
      await withFirstResource(project, (entry) => ({ ...entry, access: { read: "anyone" } }));

      expect(messages(await executeSync(run, project.root))).toEqual([
        'The access rules for Task do not say who may create, update, delete. Nothing is granted by leaving it out: add "write", or leave the operation out of "operations".',
      ]);
    }));

  it("takes rules that cover exactly the operations a resource has", () =>
    inGuardedProject(async (project) => {
      await withFirstResource(project, (entry) => ({
        ...entry,
        operations: ["list", "read"],
        access: { read: "anyone" },
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      // Open in every operation: generated as a resource nobody is asked about.
      expect(await project.read("src/resources/tasks/handlers.ts")).not.toContain("caller");
      expect(await project.read("src/app.ts")).toContain('list: "anyone",');
    }));

  it("says what is wrong with a rule in the words of whoever reads rules, at the rule's place", () =>
    inGuardedProject(async (project) => {
      await withFirstResource(project, (entry) => ({
        ...entry,
        access: { read: "signed-in", write: "maintainer" },
      }));

      const synced = await executeSync(run, project.root);

      expect(messages(synced)).toEqual([
        '"write" is "maintainer", which is neither "anyone" nor "signed-in". A role is written in a list: ["maintainer"].',
      ]);
      expect(errors(synced)[0]?.path).toEqual(["resources", "0", "access"]);
    }));

  it("warns of a rule that covers no operation the resource has, and generates all the same", () =>
    inGuardedProject(async (project) => {
      await withFirstResource(project, (entry) => ({
        ...entry,
        operations: ["list", "read"],
        access: { read: "signed-in", delete: ["admin"] },
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(
        synced.diagnostics
          .filter((diagnostic) => diagnostic.severity === "warning")
          .map((diagnostic) => diagnostic.message),
      ).toContain(
        'The access rule "delete" for Task covers no operation it has, and does nothing.',
      );
    }));

  it("refuses rules in a project that asks nobody who they are: they would be enforced by nothing", () =>
    inProject(async (project) => {
      await withFirstResource(project, (entry) => ({
        ...entry,
        access: { read: "signed-in", write: ["maintainer"] },
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(messages(synced)[0]).toContain(
        '"access" says who may do what to this resource, and nothing asks who is calling: the server\'s "auth" is "none" or not set. Set "auth" (oidc, client-certificate), or take "access" out.',
      );
    }));

  it("refuses a way of identifying callers it does not know", () =>
    inProject(async (project) => {
      await withFirstResource(project, (entry) => entry, { auth: "saml" });
      expect(messages(await executeSync(run, project.root))).toEqual([
        'Unknown auth "saml". Known: none, oidc, client-certificate.',
      ]);
    }));

  // The rules do not change with how a caller is identified, and the handlers
  // that enforce them are the same. What does change is what a 401 says to
  // come back with, which is the one thing a way of identifying has to say.
  it("regenerates the same checks for another way of identifying, with its own answer to a stranger", () =>
    inGuardedProject(async (project) => {
      const before = (await project.read("src/resources/tasks/handlers.ts")) ?? "";

      await withFirstResource(project, (entry) => entry, { auth: "client-certificate" });
      expect((await executeSync(run, project.root)).ok).toBe(true);

      const after = (await project.read("src/resources/tasks/handlers.ts")) ?? "";

      expect(before).toContain('  challenge: "Bearer",');
      expect(after).toBe(
        before.replace('  challenge: "Bearer",', '  challenge: "ClientCertificate",'),
      );
      expect(await project.read("src/app.ts")).toContain(
        'export const authentication: string | undefined = "client-certificate";',
      );
    }));

  it("creates a service that reads whose certificate a proxy says a request came with", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        { ...create, auth: "client-certificate" },
        directory,
      );
      const read = (path: string): Promise<string> =>
        readFile(join(directory, "app", path), "utf8").catch(() => "");

      expect(created.ok).toBe(true);
      expect(JSON.parse(await read("formation.config.json"))).toMatchObject({
        server: { auth: "client-certificate" },
        resources: [{ access: { read: "signed-in", write: "signed-in" } }],
      });
      expect(await read("src/auth.ts")).toContain(
        'settingIn(environment, "CLIENT_CERT_SUBJECT_HEADER")',
      );
      expect(await read("test/auth.test.ts")).toContain("identifyWith");
      // Nothing is checked here that needs a library: the checking is the
      // proxy's. The token library is the other way's alone.
      expect(await read("package.json")).not.toContain("jose");
      expect(await read("src/resources/tasks/handlers.ts")).toContain(
        '  challenge: "ClientCertificate",',
      );
    }));

  it("creates a whole app whose pages are told who is looking by the service", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        { ...create, template: "fullstack", auth: "client-certificate" },
        directory,
      );
      const read = (path: string): Promise<string> =>
        readFile(join(directory, "app", path), "utf8").catch(() => "");

      expect(created.ok).toBe(true);
      expect(await read("src/web/pages.tsx")).toContain(
        'export const authentication: string | undefined = "client-certificate";',
      );
      expect(await read("src/web/session.ts")).toContain("export const SIGNS_IN = true;");
      expect(await read("src/app.ts")).toContain('app.get("/whoami"');
      expect(await read("test/certificate.test.tsx")).not.toBe("");
      // The other way's files are not here: no provider to develop against.
      expect(await read("dev/identity.ts")).toBe("");
      expect(await read("test/sign-in.test.tsx")).toBe("");
    }));

  it("gives an added resource the starter rules, in the config, and says that it did", () =>
    inGuardedProject(async (project) => {
      const added = await executeAdd(
        fixture("product.json"),
        { ...run, operations: [] },
        project.root,
      );

      expect(added.ok).toBe(true);
      expect(
        added.diagnostics
          .filter((diagnostic) => diagnostic.code === "project/access-started")
          .map((diagnostic) => diagnostic.severity),
      ).toEqual(["info"]);

      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Readonly<{
        resources: readonly Readonly<{ access?: unknown }>[];
      }>;

      expect(config.resources.map((entry) => entry.access)).toEqual([
        { read: "signed-in", write: "signed-in" },
        { read: "signed-in", write: "signed-in" },
      ]);
    }));

  it("says nothing of starter rules when it adds to a project whose routes are open", () =>
    inProject(async (project) => {
      const added = await executeAdd(
        fixture("product.json"),
        { ...run, operations: [] },
        project.root,
      );

      expect(added.ok).toBe(true);
      expect(added.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain(
        "project/access-started",
      );
      expect(await project.read("formation.config.json")).not.toContain('"access"');
    }));

  it("gives the starter rules to the resource it adds and to no other", () =>
    inGuardedProject(async (project) => {
      // A resource somebody left without rules, which `sync` refuses. Adding
      // another schema used to settle it for them: both came out open to
      // whoever was signed in, with a note.
      await withFirstResource(project, ({ access: _access, ...entry }) => entry);

      const added = await executeAdd(
        fixture("product.json"),
        { ...run, operations: [] },
        project.root,
      );

      expect(added.ok).toBe(false);
      expect(messages(added)[0]).toContain(
        "so every resource says who each of its operations is open to, and this one does not.",
      );
      expect(errors(added)[0]?.path).toEqual(["resources", "0", "access"]);
      // Nothing was written: the config is as it was left, rules and all.
      expect(await project.read("formation.config.json")).not.toContain('"access"');
      expect(await project.read("formation.config.json")).not.toContain("product.json");
    }));

  it("does not let `formation resource` write routes into it, which would be open ones", () =>
    inGuardedProject(async (project) => {
      // That command is told a stack by flags and reads no config, so it
      // knows of no rules. The files it would replace are formation's own,
      // which it replaces without being asked twice.
      const before = await project.read("src/resources/tasks/handlers.ts");
      const ran = await executeResource(
        "schemas/task.json",
        { api: "express", operations: [], out: "src/resources", force: true, dryRun: false },
        project.root,
      );

      expect(ran.ok).toBe(false);
      expect(errors(ran).map((diagnostic) => diagnostic.code)).toEqual([
        "project/resource-unguarded",
      ]);
      expect(before).toContain("refusal(caller, MAY.create)");
      expect(await project.read("src/resources/tasks/handlers.ts")).toBe(before);
    }));

  it("still lets `formation resource` write a table there, and routes into a project whose routes are open", () =>
    inGuardedProject(async (project) => {
      // A table has nobody calling it: there is nothing for a rule to be about.
      const table = await executeResource(
        "schemas/task.json",
        { db: "postgres", operations: [], out: "src/tables", force: false, dryRun: false },
        project.root,
      );

      expect(table.ok).toBe(true);

      await inProject(async (open) => {
        const routes = await executeResource(
          "schemas/task.json",
          { api: "hono", operations: [], out: "src/elsewhere", force: false, dryRun: false },
          open.root,
        );

        expect(routes.ok).toBe(true);
      });
    }));

  it("writes a Rust crate that checks tokens: rules, routes that ask, the file that checks one, and the crates that takes", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        { ...create, template: "rust-service", auth: "oidc" },
        directory,
      );
      const content = (path: string): string =>
        created.files.find((file) => file.path === path)?.content ?? "";

      expect(errors(created)).toEqual([]);
      expect(JSON.parse(content("formation.config.json"))).toMatchObject({
        server: { api: "axum", auth: "oidc" },
        resources: [{ access: { read: "signed-in", write: "signed-in" } }],
      });
      // The layer's file, over the base's that identifies nobody.
      expect(content("src/auth.rs")).toContain("OIDC_JWKS_URL");
      expect(content("src/auth.rs")).toContain("impl Identify for ByToken {");
      // And the layer's manifest over the base's, which is replaced whole
      // and not merged: the project's own name is in it, with what checks a
      // token and what fetches the keys.
      expect(content("Cargo.toml")).toContain('name = "app"');
      expect(content("Cargo.toml")).toContain("\njsonwebtoken = { version = ");
      expect(content("Cargo.toml")).toContain("\nreqwest = { version = ");
      expect(paths(created)).toEqual(
        expect.arrayContaining(["tests/auth.rs", "deploy/kubernetes/base/identity.yaml"]),
      );
      expect(content("tests/auth.rs")).toContain("use app::auth::{");
      // In force, and not written out behind a `#`: this server goes out for the keys.
      expect(content("deploy/kubernetes/base/identity.yaml")).toContain(
        '\n  name: "app-identity-provider"',
      );
      expect(content("src/app.rs")).toContain(
        'pub const AUTHENTICATION: Option<&str> = Some("oidc");',
      );
      expect(content("src/resources/tasks/handlers.rs")).toContain(
        'pub const CHALLENGE: &str = "Bearer";',
      );
    }));

  it("writes a Rust crate that goes by a certificate: rules, routes that ask, and the file that reads the proxy's header", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        { ...create, template: "rust-service", auth: "client-certificate" },
        directory,
      );
      const content = (path: string): string =>
        created.files.find((file) => file.path === path)?.content ?? "";

      expect(errors(created)).toEqual([]);
      expect(JSON.parse(content("formation.config.json"))).toMatchObject({
        server: { api: "axum", auth: "client-certificate" },
        resources: [{ access: { read: "signed-in", write: "signed-in" } }],
      });
      // The layer's file, over the base's that identifies nobody.
      expect(content("src/auth.rs")).toContain("CLIENT_CERT_SUBJECT_HEADER");
      expect(content("src/auth.rs")).toContain("impl Identify for ByCertificate {");
      expect(paths(created)).toEqual(
        expect.arrayContaining(["tests/auth.rs", "deploy/kubernetes/base/identity.yaml"]),
      );
      expect(content("tests/auth.rs")).toContain("use app::auth::{");
      expect(content("deploy/kubernetes/base/identity.yaml")).toContain("src/auth.rs");
      expect(content("src/app.rs")).toContain(
        'pub const AUTHENTICATION: Option<&str> = Some("client-certificate");',
      );
      expect(content("src/resources/tasks/handlers.rs")).toContain(
        "const MAY_CREATE: crate::app::Grant = crate::app::Grant::SignedIn;",
      );
      expect(content("src/resources/tasks/handlers.rs")).toContain(
        'pub const CHALLENGE: &str = "ClientCertificate";',
      );
    }));

  it("leaves a Rust crate that asks nobody with the file to change on the day it does", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "app",
        { ...create, template: "rust-service" },
        directory,
      );
      const content = (path: string): string =>
        created.files.find((file) => file.path === path)?.content ?? "";

      expect(errors(created)).toEqual([]);
      expect(JSON.parse(content("formation.config.json"))).toMatchObject({
        server: { auth: "none" },
      });
      expect(content("src/auth.rs")).toContain("Ok(None)");
      expect(paths(created)).not.toContain("tests/auth.rs");
      // Nor is it given the crates checking a token takes.
      expect(content("Cargo.toml")).not.toContain("jsonwebtoken");
      expect(content("Cargo.toml")).not.toContain("reqwest");
      // The server stops, and does not serve 401s, should the config ask and this file not answer.
      expect(content("src/main.rs")).toContain(
        "if let (Some(way), None) = (app::AUTHENTICATION, &identify) {",
      );
      expect(content("src/resources/tasks/handlers.rs")).not.toContain("Caller");
    }));
});

// What a project's routes put on record is its config's to say: `"audit"`
// under `"server"`. A project that says nothing is one created before the key
// existed, or one whose owner did not ask, and it is written what it always
// was: every file, to the byte. Reads are most of what a service is asked and
// every entry names who asked, so nothing turns them on but the config.
describe("what a project puts on record", () => {
  const WHAT =
    '"audit" is what this project\'s routes put on record: "writes" for an entry of every attempt to change a record, which is what leaving it out means, or "reads-and-writes" for an entry of every request to read one as well, which makes the record much larger.';

  it.each([
    [
      "service",
      "src/resources/tasks/handlers.ts",
      // Short enough to be one line however wide the project formats its code.
      "handlers.read(caller, raw, arrived)",
      ["src/app.ts", "src/resources/tasks/handlers.ts", "src/resources/tasks/routes.ts"],
    ],
    [
      "rust-service",
      "src/resources/tasks/routes.rs",
      // One argument of the call, which is the one line of it that is a line
      // however the call is laid out: it is too long now to be written on one.
      "AuditOperation::Read,",
      ["src/app.rs", "src/resources/tasks/handlers.rs", "src/resources/tasks/routes.rs"],
    ],
  ] as const)(
    "puts reads on record in a %s project whose config asks, and changes nothing in one that does not",
    (template, path, read, rewritten) =>
      inDirectory(async (directory) => {
        const root = join(directory, "shop");
        const created = await executeCreate(
          "shop",
          { ...create, template, auth: "oidc" },
          directory,
        );
        const config = JSON.parse(
          await readFile(join(root, "formation.config.json"), "utf8"),
        ) as Readonly<{ server: Readonly<Record<string, unknown>> }>;
        const saying = async (audit: string | undefined) => {
          await writeFile(
            join(root, "formation.config.json"),
            JSON.stringify({
              ...config,
              server: { ...config.server, ...(audit === undefined ? {} : { audit }) },
            }),
            "utf8",
          );

          return executeSync({ ...run, dryRun: true }, root);
        };
        const changed = (result: RunResult): readonly string[] =>
          // A copy is what is put in order: nothing here changes a list in place.
          [
            ...result.files.filter((file) => file.status !== "unchanged").map((file) => file.path),
          ].sort();
        const content = (result: RunResult): string =>
          result.files.find((file) => file.path === path)?.content ?? "";

        expect(errors(created)).toEqual([]);
        // No template turns it on.
        expect(config.server).not.toHaveProperty("audit");
        expect(content(created)).not.toContain(read);

        // One at a time: they share the one config file.
        const unsaid = await saying(undefined);
        const writes = await saying("writes");
        const reads = await saying("reads-and-writes");
        const unknown = await saying("everything");

        // Left out, the project is what it was created as. Spelled out as
        // writes it is the same thing, to the byte.
        expect(errors(unsaid)).toEqual([]);
        expect(changed(unsaid)).toEqual([]);
        expect(writes.files).toEqual(unsaid.files);
        // Asked for, the resource's handlers and routes and the app are
        // written again, and nothing else is.
        expect(errors(reads)).toEqual([]);
        expect(changed(reads)).toEqual(rewritten);
        expect(content(reads)).toContain(read);
        expect(unknown.ok).toBe(false);
        expect(errors(unknown).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
          [
            ["server", "audit"],
            `${WHAT} "everything" is not one of them (writes, reads-and-writes).`,
          ],
        ]);
      }),
  );

  it("is created by no template: a project keeps reads only once its config says so", () =>
    inDirectory(async (directory) => {
      const servers = await [
        "service",
        "fullstack",
        "rust-service",
        "rust-fullstack",
        "rust-fullstack-single",
      ].reduce(async (earlier, template) => {
        const before = await earlier;
        const created = await executeCreate(template, { ...create, template }, directory);
        const config = JSON.parse(
          await readFile(join(directory, template, "formation.config.json"), "utf8"),
        ) as Readonly<{ server: Readonly<Record<string, unknown>> }>;

        expect(errors(created)).toEqual([]);

        return [...before, config.server];
      }, Promise.resolve<readonly Readonly<Record<string, unknown>>[]>([]));

      expect(servers).toHaveLength(5);
      servers.forEach((server) => expect(server).not.toHaveProperty("audit"));
    }));

  it('refuses "audit" in a project that writes no routes, which has nothing to put on record', () =>
    inProject(async ({ root }) => {
      const path = join(root, "formation.config.json");
      const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
        server: Readonly<Record<string, unknown>>;
      }>;
      const { api: _api, client: _client, app: _app, openapi: _openapi, ...server } = config.server;

      await writeFile(
        path,
        JSON.stringify({ ...config, server: { ...server, audit: "reads-and-writes" } }),
        "utf8",
      );

      const synced = await executeSync({ ...run, dryRun: true }, root);

      expect(synced.ok).toBe(false);
      expect(
        errors(synced).map((diagnostic) => [diagnostic.path, diagnostic.message]),
      ).toContainEqual([
        ["server", "audit"],
        '"audit" is what a project\'s routes put on record, and this project writes no routes ("api" under "server" is left out): leave "audit" out.',
      ]);
    }));

  // `formation resource` is told what to put on record by a flag, and a
  // project says it in its config. Run in a project that keeps reads, without
  // the flag, it used to write one resource's routes to keep changes only,
  // over files it may replace because formation wrote them: everything
  // compiled, and that resource's reads were missing from a record the project
  // says is of every read.
  it("does not let `formation resource` write routes that put on record something else than the project does", () =>
    inProject(async (project) => {
      const path = join(project.root, "formation.config.json");
      const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
        server: Readonly<Record<string, unknown>>;
      }>;
      const saying = (audit: string | undefined): Promise<void> =>
        writeFile(
          path,
          JSON.stringify({
            ...config,
            server: { ...config.server, ...(audit === undefined ? {} : { audit }) },
          }),
          "utf8",
        );
      const resource = (audit: string | undefined, more: Readonly<Record<string, unknown>> = {}) =>
        executeResource(
          "schemas/task.json",
          {
            api: "hono",
            operations: [],
            out: "src/resources",
            force: true,
            dryRun: false,
            ...(audit === undefined ? {} : { audit }),
            ...more,
          },
          project.root,
        );
      const refusals = (result: RunResult): readonly string[] =>
        errors(result).map((diagnostic) => diagnostic.code);
      const messages = (result: RunResult): readonly string[] =>
        errors(result).map((diagnostic) => diagnostic.message);
      const before = await project.read("src/resources/tasks/handlers.ts");

      // The project keeps reads. Without the flag, and with the flag saying
      // the other thing, nothing is written.
      await saying("reads-and-writes");

      const unasked = await resource(undefined);
      const contrary = await resource("writes");

      expect(refusals(unasked)).toEqual(["project/resource-unrecorded"]);
      expect(refusals(contrary)).toEqual(["project/resource-unrecorded"]);
      expect(await project.read("src/resources/tasks/handlers.ts")).toBe(before);
      // It says what the project keeps and where that is said, what this run
      // would have written, and both ways out.
      expect(messages(unasked)[0]).toBe(
        'src/resources is in a formation project whose routes keep a record of every read beside every attempt to change a record ("audit": "reads-and-writes" under "server" in formation.config.json), and this run would write routes there that keep a record of every attempt to change a record, and of no read (no --audit, which means writes): one resource on record differently from the rest, with nothing to say so. Run `formation sync` to regenerate the project\'s resources as its config says, or pass --audit reads-and-writes to write this one the way the project does. What a project keeps a record of is changed in formation.config.json, and not by this flag.',
      );
      expect(messages(contrary)[0]).toContain("(--audit writes)");

      // Asked for what the project keeps, it writes, and what it writes keeps reads.
      const agreeing = await resource("reads-and-writes", { dryRun: true });

      expect(errors(agreeing)).toEqual([]);
      expect(
        agreeing.files.find((file) => file.path.endsWith("tasks/handlers.ts"))?.content,
      ).toContain('recorded("read", ');
      // A table has nothing to put on record: there is nothing to disagree about.
      expect(
        errors(
          await executeResource(
            "schemas/task.json",
            { db: "postgres", operations: [], out: "src/tables", force: false, dryRun: true },
            project.root,
          ),
        ),
      ).toEqual([]);

      // And the other way round: a project that keeps changes only, by saying
      // so or by saying nothing, and a run told to keep reads.
      await saying(undefined);

      const unsaid = await resource("reads-and-writes");

      expect(refusals(unsaid)).toEqual(["project/resource-unrecorded"]);
      expect(messages(unsaid)[0]).toContain(
        '(no "audit" under "server" in formation.config.json, which means "writes")',
      );
      expect(messages(unsaid)[0]).toContain("or pass --audit writes to write this one");
      expect(errors(await resource(undefined, { dryRun: true }))).toEqual([]);
      expect(errors(await resource("writes", { dryRun: true }))).toEqual([]);

      await saying("writes");

      expect(refusals(await resource("reads-and-writes"))).toEqual(["project/resource-unrecorded"]);
      expect(errors(await resource(undefined, { dryRun: true }))).toEqual([]);
      expect(await project.read("src/resources/tasks/handlers.ts")).toBe(before);
    }));

  it("lets `formation resource` keep reads where there is no project to disagree with", () =>
    inDirectory(async (directory) => {
      const ran = await executeResource(
        fixture("product.json"),
        {
          api: "hono",
          operations: [],
          out: "src/resources",
          force: false,
          dryRun: true,
          audit: "reads-and-writes",
        },
        directory,
      );

      expect(errors(ran)).toEqual([]);
    }));
});

describe("which of its records a caller is given", () => {
  // The rules themselves, case by case, are held in
  // `packages/resource/src/access.test.ts`. Here it is what a project does
  // with them: each refusal reaches whoever ran the command, with a code and
  // at its place in the config, and nothing is written.
  type Entry = Readonly<Record<string, unknown>>;

  const text = { type: "string" };
  const names = { type: "array", items: text };
  const stamp = { type: "string", readOnly: true, "x-formation-caller": "creator" };
  const schema = (title: string, properties: Entry, optional: readonly string[] = []): Entry => ({
    title,
    type: "object",
    properties,
    required: Object.keys(properties).filter((name) => !optional.includes(name)),
  });
  const thread = schema("Thread", { title: text, members: names });
  const authored = schema("Thread", { title: text, members: names, author: stamp });
  const pointer = { type: "string", format: "uuid", "x-formation-references": "Thread" };
  const message = schema("Message", { body: text, threadId: pointer });
  const signedIn = { read: "signed-in", write: "signed-in" };
  const members = { read: "members", write: "members" };

  /**
   * A project that is a config and its schemas and nothing else, synced. No
   * template is laid down first: every case here stops before a file is
   * written, and the one thing asked is what the run said.
   */
  const synced = async (
    resources: readonly Readonly<{ schema: Entry; entry?: Entry }>[],
    server: Entry = {},
  ): Promise<RunResult> => {
    const root = await mkdtemp(join(tmpdir(), "formation-records-"));

    try {
      await mkdir(join(root, "schemas"));
      await Promise.all(
        resources.map((one, index) =>
          writeFile(join(root, "schemas", `${index}.json`), JSON.stringify(one.schema), "utf8"),
        ),
      );
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          server: { api: "hono", auth: "oidc", out: "src/resources", ...server },
          resources: resources.map((one, index) => ({
            schema: `schemas/${index}.json`,
            access: signedIn,
            ...one.entry,
          })),
        }),
        "utf8",
      );

      return await executeSync(run, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join(".")]);
  const messages = (result: RunResult): readonly string[] =>
    errors(result).map((diagnostic) => diagnostic.message);
  /** One file of what a run wrote, by its path from the project. */
  const written = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";
  /** Every file a run wrote under one resource's folder, path and content. */
  const folder = (result: RunResult, name: string): readonly (readonly [string, string])[] =>
    result.files
      .filter((file) => file.path.startsWith(`src/resources/${name}/`))
      .map((file) => [file.path, file.content]);

  it("generates rules that hold: a repository that is asked who is calling, in memory and in Postgres", async () => {
    const ran = await synced([{ schema: thread, entry: { records: members } }], {
      db: "postgres",
    });

    expect(errors(ran)).toEqual([]);
    expect(ran.ok).toBe(true);

    const memory = written(ran, "src/resources/threads/repository.ts");
    const postgres = written(ran, "src/resources/threads/repository.postgres.ts");

    // The one type both repositories are written to, and the rule in each.
    expect(memory).toContain(
      "list: (subject: string, query: ThreadListQuery) => Promise<ThreadPage>;",
    );
    expect(memory).toContain("record.members.includes(subject)");
    expect(postgres).toContain('::text = any("threads"."members")');
    // Nothing replaces a record without reading it: see `replaces` in server-kit.
    expect(memory).not.toMatch(/^ {2}update: /m);
    expect(postgres).not.toContain("const UPDATE =");
  });

  it("generates a rule that goes through another resource, and writes one whose every record is said aloud as it always was", async () => {
    const note = schema("Note", { body: text });
    const ran = await synced([
      { schema: thread, entry: { records: members } },
      { schema: message, entry: { records: { read: "threadId", write: "all" } } },
      { schema: note, entry: { records: { read: "all", write: "all" } } },
      // Stated nowhere, and pointing at nothing hidden: written as it always was.
      { schema: schema("Tag", { label: text }) },
    ]);
    const unstated = await synced([{ schema: note }]);

    expect(errors(ran)).toEqual([]);
    // A message is whoever's its thread is, asked of the repository that holds the thread.
    expect(written(ran, "src/resources/messages/repository.ts")).toContain(
      "options.seen.threadId(subject, record.threadId)",
    );
    // "all" twice keeps nothing, and what keeps nothing is not generated differently.
    expect(folder(ran, "notes")).toEqual(folder(unstated, "notes"));
    expect(folder(ran, "notes").length).toBeGreaterThan(0);
    expect(written(ran, "src/resources/tags/repository.ts")).not.toContain("subject");
  });

  it("generates a field the server fills with who is calling, with rules or without", async () => {
    const stamped = await synced([{ schema: authored }]);
    const both = await synced([
      { schema: authored, entry: { records: { read: "members", write: "author" } } },
    ]);

    expect(errors(stamped)).toEqual([]);
    expect(errors(both)).toEqual([]);

    const alone = written(stamped, "src/resources/threads/repository.ts");

    // Written from the caller, and by nothing a body can say: with no rule to
    // hide a record, only the methods that write are asked who is calling.
    expect(alone).toContain("create: (subject: string, input: ThreadInput) =>");
    expect(alone).toContain("author: subject,");
    expect(alone).toContain("list: (query: ThreadListQuery) => Promise<ThreadPage>;");
    expect(written(both, "src/resources/threads/repository.ts")).toContain(
      "list: (subject: string, query: ThreadListQuery) => Promise<ThreadPage>;",
    );
    // A caller no record can be kept under is refused before anything is stored.
    expect(written(stamped, "src/resources/threads/handlers.ts")).toContain(
      "if (subject === undefined) return FORBIDDEN;",
    );
  });

  it("gives an example to the one caller a created project's tests call as", async () => {
    // An example with a list a rule reads names `EXAMPLE_SUBJECT` in it, and
    // a project's tests make that example and read it back as one caller. The
    // two are in different packages and are one name: were they two, every
    // project with such a rule would make a record its own tests cannot read.
    const tests = await readFile(
      fileURLToPath(
        new URL("../../project/templates/service/base/test/app.test.ts", import.meta.url),
      ),
      "utf8",
    );
    const ran = await synced([{ schema: thread, entry: { records: members } }]);

    expect(tests).toContain(
      `const everyRole: Identify = () => Promise.resolve({ kind: "identified", subject: ${JSON.stringify(EXAMPLE_SUBJECT)}, roles });`,
    );
    expect(tests).toContain(`const CALLER = ${JSON.stringify(EXAMPLE_SUBJECT)};`);
    expect(written(ran, "src/resources/threads/example.ts")).toContain(EXAMPLE_SUBJECT);
  });

  it("says a rule that covers no operation does nothing, as a warning beside the rest", async () => {
    const ran = await synced([
      {
        schema: thread,
        entry: {
          operations: ["list", "read", "create"],
          records: { ...members, delete: "members" },
        },
      },
    ]);

    expect(
      ran.diagnostics
        .filter((diagnostic) => diagnostic.severity === "warning")
        .map((diagnostic) => [
          diagnostic.code,
          (diagnostic.path ?? []).join("."),
          diagnostic.message,
        ]),
    ).toEqual([
      [
        "project/records-unusable",
        "resources.0.records.write",
        'The record rule "write" for Thread covers no operation it has, and does nothing.',
      ],
      [
        "project/records-unusable",
        "resources.0.records.delete",
        'The record rule "delete" for Thread covers no operation it has, and does nothing.',
      ],
    ]);
  });

  it("refuses rules in a project that asks nobody who they are", async () => {
    const ran = await synced([{ schema: thread, entry: { access: undefined, records: members } }], {
      auth: "none",
    });

    expect(ran).toMatchObject({ ok: false, problem: "usage", files: [] });
    expect(refusals(ran)).toEqual([["project/records-unusable", "resources.0.records"]]);
    expect(messages(ran)).toEqual([
      '"records" says which of this resource\'s records a caller is given, and nothing asks who is calling: the server\'s "auth" is "none" or not set. Set "auth" (oidc, client-certificate), or take "records" out.',
    ]);
  });

  it("refuses rules that are not rules: what is not an object, a name no rule has, a rule that names nothing", async () => {
    const list = await synced([{ schema: thread, entry: { records: ["members"] } }]);
    const unknown = await synced([
      { schema: thread, entry: { records: { ...members, list: "members", update: 3 } } },
    ]);

    // The file's own shape, with the file's own code.
    expect(refusals(list)).toEqual([["project/config-invalid", "resources.0.records"]]);
    expect(unknown).toMatchObject({ ok: false, files: [] });
    expect(refusals(unknown)).toEqual([
      ["project/records-unusable", "resources.0.records.list"],
      ["project/records-unusable", "resources.0.records.update"],
    ]);
    expect(messages(unknown)[0]).toContain('so "read" is the rule for it.');
  });

  it("refuses rules that leave out read, or a write the resource has", async () => {
    const ran = await synced([{ schema: thread, entry: { records: { update: "members" } } }]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["project/records-unusable", "resources.0.records"]]);
    expect(messages(ran)).toEqual([
      'The record rules for Thread leave out "read", "delete". Nothing is settled by leaving it out, in either direction: say "all" where every record is meant, or name the field that says whose a record is.',
    ]);
  });

  it("refuses a field that is not there, is nested, may be blank or is of no kind a rule goes by, and lists the ones that are", async () => {
    const loose = schema(
      "Thread",
      {
        title: text,
        members: names,
        watchers: names,
        done: { type: "boolean" },
        team: schema("Team", { members: names }),
      },
      ["watchers"],
    );
    const said = async (read: string): Promise<readonly string[]> => {
      const ran = await synced([{ schema: loose, entry: { records: { read, write: "members" } } }]);

      expect(refusals(ran)).toEqual([["project/records-unusable", "resources.0.records.read"]]);

      return messages(ran);
    };
    const can = '"read" can be "all", or name "members".';

    expect(await said("memberz")).toEqual([
      `"read" names "memberz", and a Thread has no field of that name. ${can}`,
    ]);
    expect(await said("team.members")).toEqual([
      `"read" names "team.members", and a rule reads one of the record's own fields, and not one inside another. ${can}`,
    ]);
    expect(await said("watchers")).toEqual([
      `"read" names "watchers", and a record may hold nothing in it, and a record with no list would be nobody's. ${can}`,
    ]);
    expect(await said("done")).toEqual([
      `"read" names "done", and it holds true or false, which does not say whose a record is. ${can}`,
    ]);
  });

  it("refuses text a client sends: a field that names one caller is the server's to fill", async () => {
    const ran = await synced([
      {
        schema: schema("Note", { body: text, owner: text }),
        entry: { records: { read: "owner", write: "owner" } },
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([
      ["project/records-unusable", "resources.0.records.read"],
      ["project/records-unusable", "resources.0.records.write"],
    ]);
    expect(messages(ran)[0]).toContain(
      '"read" names "owner", which is text a client sends: whoever writes a record could write somebody else\'s name there, and the rule would take their word for it.',
    );
    expect(messages(ran)[0]).toContain('say "x-formation-caller": "creator" of it.');
  });

  it("refuses a write that goes through another record", async () => {
    const ran = await synced([
      { schema: thread, entry: { records: members } },
      { schema: message, entry: { records: { read: "threadId", write: "threadId" } } },
    ]);

    expect(refusals(ran)).toEqual([["project/records-unusable", "resources.1.records.write"]]);
    expect(messages(ran).find((said) => said.startsWith('"write" names'))).toBe(
      '"write" names "threadId", which points at a Thread. Only "read" can go through another record: who may change a record is said by a field of the record\'s own. A Message has no field "write" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text. Until it has, the rule is "all".',
    );
  });

  it("refuses a read that goes through to records that are everybody's, said aloud or not said", async () => {
    const through = { records: { read: "threadId", write: "all" } };
    const aloud = await synced([
      { schema: thread, entry: { records: { read: "all", write: "members" } } },
      { schema: message, entry: through },
    ]);
    const unsaid = await synced([{ schema: thread }, { schema: message, entry: through }]);

    expect(refusals(aloud)).toContainEqual([
      "project/records-unusable",
      "resources.1.records.read",
    ]);
    expect(messages(aloud)).toContain(
      '"read" goes through "threadId" to a Thread, and every Thread is every caller\'s to see (its own "read" is "all"). The rule would read as one that hides records and hide none. Give Thread a "read" that names a field of its own, or say "all" here.',
    );
    // Nothing else is wrong with this project, and nothing was written.
    expect(unsaid).toMatchObject({ ok: false, files: [] });
    expect(refusals(unsaid)).toEqual([["project/records-unusable", "resources.1.records.read"]]);
    expect(messages(unsaid)).toEqual([
      '"read" goes through "threadId" to a Thread, and nothing says a Thread is anybody\'s in particular (it states no "read" under "records"). The rule would read as one that hides records and hide none. Give Thread a "read" that names a field of its own, or say "all" here.',
    ]);
  });

  it("refuses a read that goes through two records", async () => {
    const reaction = schema("Reaction", {
      emoji: text,
      messageId: { type: "string", format: "uuid", "x-formation-references": "Message" },
    });
    const ran = await synced([
      { schema: thread, entry: { records: members } },
      { schema: message, entry: { records: { read: "threadId", write: "all" } } },
      { schema: reaction, entry: { records: { read: "messageId", write: "all" } } },
    ]);

    expect(refusals(ran)).toContainEqual(["project/records-unusable", "resources.2.records.read"]);
    expect(messages(ran)).toContain(
      '"read" goes through "messageId" to a Message, whose own "read" goes through "threadId" to a Thread. A rule follows one step and no further: name a field of Message\'s own in its "read", or a field of Reaction\'s own here.',
    );
  });

  it("refuses a rule over an operation that is open to anyone", async () => {
    const ran = await synced([
      {
        schema: thread,
        entry: { access: { read: "anyone", write: "signed-in" }, records: members },
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["project/records-unusable", "resources.0.records.read"]]);
    expect(messages(ran)).toEqual([
      '"read" says not every Thread is every caller\'s to see, and "access" opens list, read to "anyone". Nobody anonymous has a name to be looked for, so those operations would be closed to them by a file that says they are open. Open them to "signed-in" or to roles, or make the rule "all".',
    ]);
  });

  it("refuses records that are not everybody's under a key a client chooses, or one that counts", async () => {
    const bySlug = await synced([
      {
        schema: schema("Thread", { slug: text, members: names }),
        entry: { key: "slug", records: members },
      },
    ]);
    const byNumber = await synced([
      {
        schema: schema("Thread", { id: { type: "integer", readOnly: true }, members: names }),
        entry: { records: members },
      },
    ]);

    expect(bySlug).toMatchObject({ ok: false, files: [] });
    expect(refusals(bySlug)).toEqual([["project/records-unusable", "resources.0.records.read"]]);
    expect(messages(bySlug)[0]).toContain(
      'its key "slug" is chosen by whoever creates one: a key that is taken is refused, which tells them of a record they may not see.',
    );
    expect(refusals(byNumber)).toEqual([["project/records-unusable", "resources.0.records.read"]]);
    expect(messages(byNumber)[0]).toContain(
      'its key "id" is a whole number the server counts up: the next one made tells how many there are.',
    );
  });

  it("refuses a value unique across records that are not everybody's, and writes one unique within whose they are", async () => {
    const folderOf = (unique: unknown) => ({
      schema: schema("Folder", {
        owner: stamp,
        name: { type: "string", maxLength: 80, "x-formation-unique": unique },
      }),
      entry: { records: { read: "owner", write: "owner" } },
    });
    const across = await synced([folderOf(true)], { app: "src/app.ts" });
    const within = await synced([folderOf(["owner"])], { app: "src/app.ts" });

    expect(across).toMatchObject({ ok: false, files: [] });
    expect(refusals(across)).toEqual([["project/records-unusable", "resources.0.records.read"]]);
    expect(messages(across)[0]).toContain(
      'Make it unique within the field "read" goes by, whose records each caller sees all or none of: "x-formation-unique": ["owner"].',
    );
    expect(errors(within)).toEqual([]);
    expect(written(within, "src/app.ts").replace(/\s+/g, " ")).toContain(
      '{ resource: "folders", field: "name", on: ["owner", "name"] }',
    );
  });

  it("warns, under access, of a value a caller who may read nothing is told is taken, and generates it", async () => {
    const ran = await synced(
      [
        {
          schema: schema("Signup", {
            email: { type: "string", maxLength: 80, "x-formation-unique": true },
          }),
          entry: { access: { read: ["staff"], write: ["staff"], create: "anyone" } },
        },
      ],
      { app: "src/app.ts" },
    );

    expect(errors(ran)).toEqual([]);
    expect(
      ran.diagnostics
        .filter((one) => one.message.includes("x-formation-unique") && one.path !== undefined)
        .filter((one) => one.code === "project/records-unusable")
        .map((one) => [one.severity, one.path?.join("."), one.message.slice(0, 48)]),
    ).toEqual([
      ["warning", "resources.0.access", '"access" opens create of Signup to "anyone", and'],
    ]);
    expect(written(ran, "src/app.ts")).toContain("uniques");
  });

  it("refuses two indexes of one name, whichever two tables they are on, and names both fields", async () => {
    const short = { type: "string", maxLength: 80, "x-formation-unique": true };
    const key = { type: "string", format: "uuid", readOnly: true };
    const boss = { type: "string", format: "uuid", "x-formation-references": "Person" };
    const WITH = { db: "postgres" };
    const unique = await synced(
      [
        { schema: schema("Team", { ownersName: short }) },
        { schema: schema("TeamsOwner", { name: short }) },
      ],
      WITH,
    );
    const pointing = await synced(
      [
        { schema: schema("Person", { id: key, name: text }) },
        { schema: schema("Team", { id: key, ownersBossId: boss }) },
        { schema: schema("TeamsOwner", { id: key, bossId: boss }) },
      ],
      WITH,
    );
    const apart = await synced(
      [
        { schema: schema("Team", { ownersName: short }) },
        { schema: schema("TeamsOwner", { label: short }) },
      ],
      WITH,
    );

    expect(unique).toMatchObject({ ok: false, files: [] });
    expect(messages(unique)).toEqual([
      '"ownersName" of Team and "name" of TeamsOwner would each have an index called "teams_owners_name_key". An index is named after its table and its column, and Postgres has one of a name in a schema, whichever table it is on: the migration would fail at the second. Rename one of the two fields, or give one resource a different "plural".',
    ]);
    expect(errors(unique)[0]?.path).toEqual(["resources", "1"]);
    expect(messages(pointing)).toEqual([
      expect.stringContaining(
        '"ownersBossId" of Team and "bossId" of TeamsOwner would each have an index called "teams_owners_boss_id_idx".',
      ),
    ]);
    expect(errors(apart)).toEqual([]);
  });

  it("refuses a unique constraint beside an API that has no answer for one, by name", async () => {
    const one = {
      schema: schema("Folder", {
        name: { type: "string", maxLength: 80, "x-formation-unique": true },
      }),
      entry: { access: undefined },
    };
    const ran = await Promise.all(
      [
        { api: "axum", auth: undefined },
        {
          api: "spring",
          auth: undefined,
          db: "postgres",
          out: "src/main/java/app",
          app: "src/main/java/app/Application.java",
          migrations: "src/main/resources/db/changelog/migrations",
        },
      ].map((server) => synced([one], server)),
    );

    ran.forEach((result) => {
      expect(result).toMatchObject({ ok: false, files: [] });
      expect(messages(result).join("\n")).toContain('"x-formation-unique"');
    });
  });

  it("refuses a resource that points at a hidden one and states no rules of its own", async () => {
    const ran = await synced([
      { schema: thread, entry: { records: members } },
      { schema: message },
    ]);

    expect(refusals(ran)).toContainEqual(["project/records-unusable", "resources.1.records"]);
    expect(messages(ran)).toContain(
      'A Message points at a Thread ("threadId"), and not every Thread is every caller\'s to see ("records" of Thread). A resource that points at one says which of its own records a caller is given, and this one does not: add "records" to it, with "read" as "threadId" (whoever is given the Thread is given the Message) or as "all", said aloud. Under "all" every caller is shown every Message whole, the key in "threadId" with it: that a Thread with that key is there, and whatever the Message says of it, to callers who are not given the Thread.',
    );
  });

  it("refuses access that would answer, about a hidden record, a caller its own access turns away", async () => {
    const readers = { read: ["reader"], write: ["reader"] };
    const through = { records: { read: "threadId", write: "all" } };
    // A thread only a reader may ask for, and messages anybody signed in may:
    // read through the thread, and written with its key.
    const wider = await synced([
      { schema: thread, entry: { access: readers, records: members } },
      { schema: message, entry: through },
    ]);
    // The same with the messages held to the readers too.
    const agreed = await synced([
      { schema: thread, entry: { access: readers, records: members } },
      { schema: message, entry: { access: readers, ...through } },
    ]);
    const removing = await synced([
      { schema: thread, entry: { access: readers, records: members } },
      {
        schema: message,
        entry: {
          access: { ...readers, delete: ["moderator"] },
          records: { read: "threadId", update: "all", delete: "all" },
        },
      },
    ]);
    // And a resource every record of which is everybody's, that names a thread.
    const naming = await synced([
      { schema: thread, entry: { access: readers, records: members } },
      { schema: message, entry: { records: { read: "all", write: "all" } } },
    ]);

    expect(wider).toMatchObject({ ok: false, files: [] });
    expect(refusals(wider)).toEqual([["project/records-unusable", "resources.1.records.read"]]);
    expect(messages(wider)[0]).toContain(
      '"access" opens list, read, create, update, delete of Message to "signed-in", and read of Thread only to the role "reader".',
    );
    expect(agreed.ok).toBe(true);
    // A delete alone, open to somebody the thread's access turns away: it is
    // answered 204 or 412 against 404 by whether the thread names them.
    expect(refusals(removing)).toEqual([["project/records-unusable", "resources.1.records.read"]]);
    expect(messages(removing)[0]).toContain(
      '"access" opens delete of Message to the role "moderator", and read of Thread only to the role "reader".',
    );
    // Not a rule's doing, so it is at "records" and not at one rule of it.
    expect(refusals(naming)).toEqual([["project/records-unusable", "resources.1.records"]]);
    expect(messages(naming)[0]).toContain(
      '"access" opens create, update of Message to "signed-in", and read of Thread only to the role "reader".',
    );
  });

  it("warns, and goes on, where a record shows the key of one its reader is not given", async () => {
    const ran = await synced([
      { schema: thread, entry: { records: members } },
      { schema: message, entry: { records: { read: "all", write: "all" } } },
    ]);

    expect(ran.ok).toBe(true);
    expect(
      ran.diagnostics
        .filter((diagnostic) => diagnostic.severity === "warning")
        .map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join(".")]),
    ).toContainEqual(["project/records-unusable", "resources.1.records"]);
    expect(
      ran.diagnostics
        .filter((diagnostic) => diagnostic.code === "project/records-unusable")
        .map((diagnostic) => diagnostic.message)
        .join(" "),
    ).toContain('"read" is "all", so that is every caller');
  });

  it("passes over a schema of a document that points at a hidden resource, where every one is added", () =>
    inDirectory(async (root) => {
      await mkdir(join(root, "schemas"));
      await writeFile(join(root, "schemas", "thread.json"), JSON.stringify(thread), "utf8");
      await writeFile(
        join(root, "schemas", "chat.json"),
        JSON.stringify({
          openapi: "3.1.0",
          info: { title: "Chat", version: "1" },
          paths: {},
          components: { schemas: { Message: message, Tag: schema("Tag", { label: text }) } },
        }),
        "utf8",
      );

      const config = {
        server: { api: "hono", auth: "oidc", out: "src/resources" },
        resources: [{ schema: "schemas/thread.json", access: signedIn, records: members }],
      };

      await writeFile(join(root, "formation.config.json"), JSON.stringify(config), "utf8");

      const added = await executeAdd(
        "schemas/chat.json",
        { ...run, dryRun: true, operations: [], all: true },
        root,
      );

      // Tried alone, and still told what it points at. Added without rules
      // of its own, it would be in the project the run then generates, and
      // that would refuse a Message for stating no "records". So it is
      // passed over and said to be, and the run goes on with the one that
      // points at nothing hidden.
      expect(messages(added)).toEqual([]);
      expect(
        added.diagnostics
          .filter((diagnostic) => diagnostic.severity === "warning")
          .map((diagnostic) => diagnostic.message),
      ).toEqual([
        '"Message" was not added. A Message points at a Thread ("threadId"), and not every Thread is every caller\'s to see ("records" of Thread). A resource that points at one says which of its own records a caller is given, and this one does not: add "records" to it, with "read" as "threadId" (whoever is given the Thread is given the Message) or as "all", said aloud. Under "all" every caller is shown every Message whole, the key in "threadId" with it: that a Thread with that key is there, and whatever the Message says of it, to callers who are not given the Thread.',
      ]);
      expect(added.files.some((file) => file.path.startsWith("src/resources/tags/"))).toBe(true);
      expect(added.files.some((file) => file.path.startsWith("src/resources/messages/"))).toBe(
        false,
      );
    }));

  it("refuses the keyword on a field the server could not fill", async () => {
    const ran = await synced([
      {
        schema: schema(
          "Note",
          { body: text, owner: { type: "string", "x-formation-caller": "creator" } },
          ["owner"],
        ),
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["resource/caller-unusable", "owner"]]);
    expect(messages(ran)).toEqual([
      '"owner" is said to be filled by the server with who is calling ("x-formation-caller"), and it cannot be: it is not read-only, so a client may send it; a record may leave it out. Such a field is one of the record\'s own, required, read-only, and plain text with no rule of its own: `"type": "string", "readOnly": true` and listed in "required" in a document, `z.string().readonly()` in Zod.',
    ]);
  });

  it("refuses the keyword where it says anything but the one word", async () => {
    const ran = await synced([
      {
        schema: schema("Note", {
          body: text,
          owner: { type: "string", readOnly: true, "x-formation-caller": "owner" },
        }),
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["schema/keyword-unusable", "owner"]]);
  });

  it("refuses the keyword in a project that asks nobody who they are", async () => {
    const ran = await synced([{ schema: authored, entry: { access: undefined } }], {
      auth: "none",
    });

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["resource/caller-unusable", "author"]]);
    expect(messages(ran)).toEqual([
      '"author" is filled by the server with who is calling ("x-formation-caller"), and nothing asks who is calling: the server\'s "auth" is "none" or not set. Set "auth" (oidc, client-certificate), or take the keyword off the field.',
    ]);
  });

  it("refuses the keyword where anyone may create a record", async () => {
    const ran = await synced([
      {
        schema: authored,
        entry: { access: { read: "signed-in", create: "anyone", write: "signed-in" } },
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["resource/caller-unusable", "author"]]);
    expect(messages(ran)).toEqual([
      '"author" is filled by the server with who is calling ("x-formation-caller"), and "access" opens create to "anyone": a record made by nobody in particular has nobody to be filled with. Open create to "signed-in" or to roles, or take the keyword off the field.',
    ]);
  });

  it("refuses the keyword for a schema read alone, which has no project to say who is calling", () =>
    inDirectory(async (directory) => {
      await writeFile(join(directory, "thread.json"), JSON.stringify(authored), "utf8");

      const ran = await executeResource(
        join(directory, "thread.json"),
        { api: "hono", operations: [], out: "src/resources", force: false, dryRun: true },
        directory,
      );

      expect(ran).toMatchObject({ ok: false, files: [] });
      expect(messages(ran)).toEqual([
        '"author" is filled by the server with who is calling ("x-formation-caller"), and nothing asks who is calling: this schema was read alone, and how a caller is identified is a project\'s to say ("auth" under "server" in formation.config.json). List the schema in such a project and run `formation sync`, or take the keyword off the field.',
      ]);
    }));

  it("lets the keyword be where the records are kept by an API formation did not write", async () => {
    // A client and nothing else: the schema describes what that API answers
    // with, and nothing here fills the field or decides who sees a record.
    const one = { $ref: "#/components/schemas/Thread" };
    const answers = (held: unknown) => ({
      content: { "application/json": { schema: held } },
    });
    const ran = await synced(
      [
        {
          schema: {
            openapi: "3.1.0",
            info: { title: "Chat", version: "1" },
            paths: {
              "/threads": {
                get: { responses: { 200: answers({ type: "array", items: one }) } },
              },
              "/threads/{id}": {
                get: {
                  parameters: [{ name: "id", in: "path", required: true, schema: text }],
                  responses: { 200: answers(one) },
                },
              },
            },
            components: {
              schemas: {
                Thread: schema("Thread", {
                  id: { type: "string", format: "uuid" },
                  title: text,
                  // As that API describes it, which is not as one formation
                  // fills has to be.
                  author: { type: "string", format: "email", "x-formation-caller": "creator" },
                }),
              },
            },
          },
          entry: { access: undefined, select: "Thread" },
        },
      ],
      { api: undefined, auth: undefined, client: "fetch" },
    );

    expect(errors(ran)).toEqual([]);
    expect(paths(ran)).toContain("src/resources/threads/client.ts");
  });

  it("refuses both in a Rust project, in the Rust emitter's own words", async () => {
    const rust = { api: "axum", app: "src/app.rs" };
    const stated = await synced([{ schema: thread, entry: { records: members } }], rust);
    const stamped = await synced([{ schema: authored }], rust);

    expect(stated).toMatchObject({ ok: false, files: [] });
    expect(errors(stated).map((diagnostic) => [diagnostic.code, diagnostic.message])).toEqual([
      [
        "emit/capability-unsupported",
        'The axum target cannot yet generate a resource whose records are not every caller\'s alike: "Thread" states "records" in the project\'s config. Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.',
      ],
    ]);
    expect(stamped).toMatchObject({ ok: false, files: [] });
    expect(messages(stamped)).toEqual([
      'The axum target cannot yet generate a resource whose records are not every caller\'s alike: "Thread" has a field the server fills with who is calling ("author", "x-formation-caller"). Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.',
    ]);
  });
});

describe("who may move a record to a word of its state", () => {
  // Which moves there are is the schema's (`x-formation-moves`), and what a
  // grant may say is decided in `packages/resource/src/access.test.ts`. Here
  // it is what a project does with `moves` in its config: each refusal reaches
  // whoever ran the command, with a code and at its place in the file, and
  // nothing is written. And what is written where nothing is refused.
  type Entry = Readonly<Record<string, unknown>>;

  const text = { type: "string" };
  const status = {
    type: "string",
    enum: ["draft", "submitted", "approved", "rejected"],
    default: "draft",
    "x-formation-moves": {
      draft: ["submitted"],
      submitted: ["approved", "rejected"],
      rejected: ["draft"],
    },
  };
  const schema = (title: string, properties: Entry): Entry => ({
    title,
    type: "object",
    properties,
    required: Object.keys(properties),
  });
  const claim = schema("Claim", { title: text, status });
  const { "x-formation-moves": _listed, ...unmoving } = status;
  const note = schema("Note", { title: text, status: unmoving });
  const signedIn = { read: "signed-in", write: "signed-in" };
  const approvers = { approved: ["approver"], rejected: ["approver"] };

  /** A project that is a config and its schemas and nothing else, synced. */
  const synced = async (
    resources: readonly Readonly<{ schema: Entry; entry?: Entry }>[],
    server: Entry = {},
  ): Promise<RunResult> => {
    const root = await mkdtemp(join(tmpdir(), "formation-moves-"));

    try {
      await mkdir(join(root, "schemas"));
      await Promise.all(
        resources.map((one, index) =>
          writeFile(join(root, "schemas", `${index}.json`), JSON.stringify(one.schema), "utf8"),
        ),
      );
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          server: {
            api: "hono",
            auth: "oidc",
            out: "src/resources",
            app: "src/app.ts",
            ...server,
          },
          resources: resources.map((one, index) => ({
            schema: `schemas/${index}.json`,
            access: signedIn,
            ...one.entry,
          })),
        }),
        "utf8",
      );

      return await executeSync(run, root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [diagnostic.code, (diagnostic.path ?? []).join(".")]);
  const messages = (result: RunResult): readonly string[] =>
    errors(result).map((diagnostic) => diagnostic.message);
  const written = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";
  /** The lines of a file from the one that starts some way to the first that is `];` alone. */
  const block = (source: string, start: string): string => {
    const from = source.indexOf(start);

    return from === -1 ? "" : source.slice(from, source.indexOf("\n];", from) + 3);
  };

  it("generates the grants a config states, and publishes them beside the moves", async () => {
    const ran = await synced([{ schema: claim, entry: { moves: approvers } }]);
    const handlers = written(ran, "src/resources/claims/handlers.ts");
    const app = written(ran, "src/app.ts");

    expect(errors(ran)).toEqual([]);
    expect(handlers).toContain('  ["approved", ["approver"]],\n  ["rejected", ["approver"]],\n]);');
    expect(handlers).toContain("const stopped = unmoved(current, parsed.data, caller);");
    expect(block(app, "export const moves")).toContain('resource: "claims",');
    expect(block(app, "export const moves")).toContain('field: "status",');
    expect(block(app, "export const moves")).toContain('start: "draft",');
    expect(block(app, "export const moves")).toContain(
      '{ from: "submitted", to: ["approved", "rejected"] },',
    );
    expect(block(app, "export const moves")).toContain('{ to: "approved", grant: ["approver"] },');
  });

  it("counts a role only a move names among the roles the app asks its provider about", async () => {
    const ran = await synced([{ schema: claim, entry: { moves: approvers } }]);
    const without = await synced([{ schema: claim }]);

    expect(written(ran, "src/app.ts")).toContain(
      'export const roles: readonly string[] = ["approver"];',
    );
    expect(written(without, "src/app.ts")).toContain("export const roles: readonly string[] = [];");
  });

  it("holds the moves with no grant stated: a listed move is whoever's may update the record", async () => {
    const ran = await synced([{ schema: claim }]);
    const handlers = written(ran, "src/resources/claims/handlers.ts");

    expect(errors(ran)).toEqual([]);
    expect(handlers).toContain("const MOVES_FROM");
    expect(handlers).not.toContain("MOVE_MAY");
    expect(block(written(ran, "src/app.ts"), "export const moves")).toContain("may: [],");
  });

  it("holds them in a project that asks nobody who they are, and refuses grants there", async () => {
    const open = await synced([{ schema: claim, entry: { access: undefined } }], { auth: "none" });
    const granted = await synced(
      [{ schema: claim, entry: { access: undefined, moves: approvers } }],
      { auth: "none" },
    );

    expect(errors(open)).toEqual([]);
    expect(written(open, "src/resources/claims/handlers.ts")).toContain(
      "const stopped = unmoved(current, parsed.data);",
    );
    expect(granted).toMatchObject({ ok: false, problem: "usage", files: [] });
    expect(refusals(granted)).toEqual([["project/moves-unusable", "resources.0.moves"]]);
    expect(messages(granted)).toEqual([
      '"moves" says who may move one of this resource\'s records to a word of its state, and nothing asks who is calling: the server\'s "auth" is "none" or not set. Set "auth" (oidc, client-certificate), or take "moves" out. Which moves there are is the schema\'s to say, and is held either way.',
    ]);
  });

  it("refuses grants that are not grants: what is not an object, a role that is not a list, a list of none", async () => {
    const list = await synced([{ schema: claim, entry: { moves: ["approver"] } }]);
    const wrong = await synced([
      { schema: claim, entry: { moves: { approved: "approver", rejected: [] } } },
    ]);

    // The file's own shape, with the file's own code.
    expect(refusals(list)).toEqual([["project/config-invalid", "resources.0.moves"]]);
    expect(wrong).toMatchObject({ ok: false, problem: "usage", files: [] });
    expect(refusals(wrong)).toEqual([
      ["project/moves-unusable", "resources.0.moves.approved"],
      ["project/moves-unusable", "resources.0.moves.rejected"],
    ]);
    expect(messages(wrong)[0]).toContain('A role is written in a list: ["approver"].');
  });

  it("refuses a grant on a word the state does not have, or that no move leads to, at the word", async () => {
    const ran = await synced([
      { schema: claim, entry: { moves: { aproved: ["approver"], approved: ["approver"] } } },
    ]);
    const start = await synced([
      {
        schema: schema("Claim", {
          title: text,
          status: { ...status, "x-formation-moves": { draft: ["submitted"] } },
        }),
        entry: { moves: { draft: ["approver"] } },
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["project/moves-unusable", "resources.0.moves.aproved"]]);
    expect(messages(ran)[0]).toContain('"moves" names "aproved"');
    expect(refusals(start)).toEqual([["project/moves-unusable", "resources.0.moves.draft"]]);
    expect(messages(start)).toEqual([
      '"moves" names "draft", and no move of "status" leads to it: no word lists it under "x-formation-moves" in the schema. Nobody would ever be asked. Known: "submitted".',
    ]);
  });

  it("refuses grants for a resource whose schema gives no field moves, or that nothing updates", async () => {
    const unstated = await synced([{ schema: note, entry: { moves: approvers } }]);
    const unchanged = await synced([
      { schema: claim, entry: { operations: ["list", "read", "create"], moves: approvers } },
    ]);

    expect(refusals(unstated)).toEqual([["project/moves-unusable", "resources.0.moves"]]);
    expect(messages(unstated)).toEqual([
      '"moves" says who may move a Note to a word of its state, and its schema gives no field moves: none has "x-formation-moves". Add the keyword to the field that is the state, or take "moves" out.',
    ]);
    expect(refusals(unchanged)).toEqual([["project/moves-unusable", "resources.0.moves"]]);
    expect(messages(unchanged)[0]).toContain('Claim has no "update" operation');
  });

  it("refuses a grant that asks who is calling where anyone may update", async () => {
    const ran = await synced([
      {
        schema: claim,
        entry: { access: { read: "anyone", write: "anyone" }, moves: approvers },
      },
    ]);
    const open = await synced([
      {
        schema: claim,
        entry: { access: { read: "anyone", write: "anyone" }, moves: { approved: "anyone" } },
      },
    ]);

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusals(ran)).toEqual([["project/moves-unusable", "resources.0.moves"]]);
    expect(messages(ran)[0]).toContain('"access" opens "update" of Claim to "anyone"');
    // A grant that asks nothing is no grant, and is no trouble.
    expect(errors(open)).toEqual([]);
  });

  it("says each resource's refusal at its own place in the file", async () => {
    const ran = await synced([
      { schema: note },
      { schema: claim, entry: { moves: { nowhere: "signed-in" } } },
    ]);

    expect(refusals(ran)).toEqual([["project/moves-unusable", "resources.1.moves.nowhere"]]);
  });

  it("refuses a resource with moves in a Rust project, in the Rust emitter's own words", async () => {
    const ran = await synced([{ schema: claim }], { api: "axum", app: "src/app.rs" });

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(errors(ran).map((diagnostic) => diagnostic.code)).toEqual([
      "emit/capability-unsupported",
    ]);
    expect(messages(ran)[0]).toContain("x-formation-moves");
  });

  it("writes a resource with no moves as it was written before there were any", async () => {
    const ran = await synced([{ schema: note }]);

    expect(errors(ran)).toEqual([]);
    expect(
      ran.files
        .filter((file) => /\bmoves\b|MOVES_FROM|STARTS_AS|not_a_move/.test(file.content))
        .map((file) => file.path),
    ).toEqual([]);
  });
});
