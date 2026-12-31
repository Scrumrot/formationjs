import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { apiFrameworkIds, apiFrameworks } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import { appComposers, executeCreate, executeSync } from "./project.js";
import {
  create,
  errors,
  inDirectory,
  inProject,
  paths,
  run,
  statuses,
} from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// `formation create`: what a created project holds under each template,
// framework and way of signing in, and what a create refuses.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

describe("the registry and the composer map agree", () => {
  it("can mount resources for every available TypeScript framework, and for no planned one", () => {
    // A project is TypeScript for now: a framework in another language is
    // generated one resource at a time, and a project that names one is told so.
    const available = apiFrameworkIds.filter(
      (id) =>
        apiFrameworks[id].status === "available" && apiFrameworks[id].language === "typescript",
    );

    expect(Object.keys(appComposers).sort()).toEqual([...available].sort());
  });
});

describe("creating a project", () => {
  it("refuses a version of formation to depend on that is not plain text, before writing anything", () =>
    inDirectory(async (directory) => {
      // It is written into package.json exactly as given, and was written
      // with whatever it held.
      const ranges = [
        `^1.0.0${String.fromCodePoint(0x202e)}`,
        `1.0.0${String.fromCodePoint(0x200b)}`,
        `1.0.0${String.fromCodePoint(0xa0)}|| 2`,
        "1.0.0\n",
        "",
      ];
      const created = await Promise.all(
        ranges.map((cli, at) => executeCreate(`shop${at}`, { ...create, cli }, directory)),
      );

      expect(created.map((result) => result.ok)).toEqual(ranges.map(() => false));
      expect(created.map((result) => errors(result).map((entry) => entry.code))).toEqual(
        ranges.map(() => ["project/cli-range-invalid"]),
      );
      expect(
        created
          .slice(0, 1)
          .flatMap(errors)
          .map((entry) => entry.message),
      ).toEqual([
        '--cli "^1.0.0<U+202E>" cannot be written into the project: it is empty, or holds a character that is not plain printable ASCII. It becomes the version of formation the project depends on, in its package.json, exactly as it is given, and a version range, a tag, a path and a URL are all plain text. Nothing was written. Type it by hand, or leave --cli out to depend on this version.',
      ]);
      expect(await readdir(directory)).toEqual([]);
    }));

  it("takes every kind of version a package.json takes", () =>
    inDirectory(async (directory) => {
      const ranges = ["^1.2.3", ">=1.0.0 <2.0.0 || ~3.1", "latest", "file:../formation", "*"];
      const created = await Promise.all(
        ranges.map((cli, at) =>
          executeCreate(`shop${at}`, { ...create, cli, dryRun: true }, directory),
        ),
      );

      expect(created.map((result) => result.ok)).toEqual(ranges.map(() => true));
    }));

  it("says what to do next only where there is a project to do it in", () =>
    inDirectory(async (directory) => {
      const planned = await Promise.all(
        ["service", "rust-service", "spring-service"].map((template) =>
          executeCreate("shop", { ...create, template, dryRun: true }, directory),
        ),
      );

      expect(planned.map(({ ok }) => ok)).toEqual([true, true, true]);
      expect(planned.map(({ next }) => next)).toEqual([undefined, undefined, undefined]);
      expect(await readdir(directory)).toEqual([]);
      expect((await executeCreate("shop", create, directory)).next).toContain("cd shop");
    }));

  it("writes the skeleton, the config, the starter resource and the app that mounts it", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("shop", create, directory);

      expect(created.ok).toBe(true);
      expect(created.name).toBe("shop");
      expect(created.next).toEqual(["cd shop", "npm install", "npm run dev"]);
      expect(paths(created)).toEqual(
        expect.arrayContaining([
          "package.json",
          ".gitignore",
          // What it takes to run the project somewhere else: see the template.
          "Dockerfile",
          ".dockerignore",
          "compose.yaml",
          ".github/workflows/ci.yml",
          "src/server.ts",
          "src/listen.ts",
          "src/database.ts",
          "test/app.test.ts",
          "formation.config.json",
          "schemas/task.json",
          "src/resources/tasks/routes.ts",
          "src/resources/tasks/table.sql",
          "src/resources/tasks/repository.postgres.ts",
          "src/resources/tasks/client.ts",
          "src/app.ts",
          "migrations/0001_create_tasks.sql",
          "migrations/snapshot.json",
        ]),
      );
      expect(statuses(created)).toEqual(["written"]);
    }));

  // The last step a create prints is one that can be taken. A service that
  // identifies its callers stops at once when it has not been told how, so
  // the bare `cargo run` once printed for one was a next step that fails.
  // The line now says what to set first. The names are held to the project
  // that was just written: to what its own `src/auth.rs` stops for the want
  // of, in that file's words, and to the README that says what each one is.
  // A setting the service came to need and this line did not name would be
  // the same false step again.
  it.each([
    [
      "oidc",
      ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"],
      'const SETTINGS: [&str; 3] = ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"];',
    ],
    [
      "client-certificate",
      ["CLIENT_CERT_SUBJECT_HEADER"],
      "was not told how: CLIENT_CERT_SUBJECT_HEADER is not set.",
    ],
  ] as const)(
    "says what a Rust service created with --auth %s has to be told before cargo run starts it",
    (auth, settings, stopsFor) =>
      inDirectory(async (directory) => {
        const created = await executeCreate(
          "shop",
          { ...create, template: "rust-service", auth },
          directory,
        );
        const content = (path: string): string =>
          created.files.find((file) => file.path === path)?.content ?? "";

        expect(errors(created)).toEqual([]);
        expect(created.next).toEqual([
          "cd shop",
          "cargo test",
          `cargo run  # set ${settings.join(", ")} first: "Who is calling" in README.md`,
        ]);
        expect(content("src/auth.rs")).toContain(stopsFor);
        expect(content("README.md")).toContain("\n## Who is calling\n");
        settings.forEach((setting) => {
          expect(content("README.md")).toContain(`\`${setting}\``);
        });
      }),
  );

  it("writes a Rust crate from the Rust template: its manifest, its entry point, its resources", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-service" },
        directory,
      );

      expect(errors(created)).toEqual([]);
      expect(created.name).toBe("shop");
      expect(created.next).toEqual(["cd shop", "cargo test", "cargo run"]);
      expect(paths(created)).toEqual(
        expect.arrayContaining([
          "Cargo.toml",
          ".gitignore",
          "Dockerfile",
          ".dockerignore",
          "compose.yaml",
          ".github/workflows/ci.yml",
          "src/main.rs",
          "src/lib.rs",
          "src/database.rs",
          "tests/app.rs",
          "formation.config.json",
          "schemas/task.json",
          "src/resources/mod.rs",
          "src/resources/tasks/mod.rs",
          "src/resources/tasks/model.rs",
          "src/resources/tasks/routes.rs",
          "src/resources/tasks/postgres.rs",
          "src/resources/tasks/table.sql",
          "src/app.rs",
          "migrations/0001_create_tasks.sql",
          "migrations/snapshot.json",
        ]),
      );
      // Nothing of a Node project.
      expect(paths(created)).not.toContain("package.json");
      expect(paths(created).filter((path) => path.endsWith(".ts"))).toEqual([]);

      const manifest = await readFile(join(directory, "shop", "Cargo.toml"), "utf8");
      const entry = await readFile(join(directory, "shop", "src", "main.rs"), "utf8");
      const resources = await readFile(
        join(directory, "shop", "src", "resources", "mod.rs"),
        "utf8",
      );

      expect(manifest).toContain('name = "shop"');
      expect(entry).toContain(
        "use shop::{app, auth, database, listen, logging, settings, timeout};",
      );
      expect(resources).toContain("pub mod tasks;");

      // What an attempt is put on record with is declared once, by the app,
      // and each resource takes it from there: declared again per resource, an
      // entry for one would be another type than an entry for the next.
      const handlers = await readFile(
        join(directory, "shop", "src", "resources", "tasks", "handlers.rs"),
        "utf8",
      );
      const app = await readFile(join(directory, "shop", "src", "app.rs"), "utf8");

      expect(handlers).toContain("pub use crate::app::{");
      expect(handlers).not.toContain("pub struct AuditEntry");
      expect(app).toContain("pub struct AuditEntry");
      // Each resource by its whole path, and none brought into scope by its
      // bare name, which could be a crate's (`time`) or a module's the app uses.
      expect(app).not.toContain("use crate::resources");
      expect(app).toContain("crate::resources::tasks::routes::task_routes(");
      expect(app).toMatch(
        /crate::resources::tasks::postgres::PostgresTaskRepository::new\(pool\),\s+audit,/,
      );
    }));

  // The same crate with an app in front of it, in a package of its own. What
  // the files say is held where the templates are (`@formationjs/project`).
  // This is that a create puts both halves where the config says, each
  // generated for the other, and tells whoever ran it how to start them.
  it("writes the Rust crate with an app beside it from the Rust whole-app template, and says to run it from the app", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-fullstack" },
        directory,
      );
      const alone = await executeCreate(
        "alone",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      expect(errors(created)).toEqual([]);
      expect(created.stack).toContain("Rust full stack template");
      // The tests of the crate first, which build the service the app's own
      // tests ask, and then the app's folder, where one script starts both.
      expect(created.next).toEqual([
        "cd shop",
        "cargo test",
        "cd web",
        "npm install",
        "npm run dev",
      ]);
      // The crate is the Rust template's, file for file, at the root.
      expect(paths(alone).filter((path) => !paths(created).includes(path))).toEqual([]);
      // No Node project at the root, and nothing of TypeScript outside the
      // app's package.
      expect(paths(created)).not.toContain("package.json");
      expect(
        paths(created).filter((path) => /\.tsx?$/.test(path) && !path.startsWith("web/")),
      ).toEqual([]);
      // The app's package, with what is generated for a browser inside it,
      // where the app that was laid there imports it from.
      expect(paths(created)).toEqual(
        expect.arrayContaining([
          "web/package.json",
          "web/Dockerfile",
          "web/index.html",
          "web/vite.config.ts",
          "web/src/web/App.tsx",
          "web/src/web/pages.tsx",
          "web/src/web-server.ts",
          "web/src/front.ts",
          "web/src/resources/tasks/client.ts",
          "web/src/resources/tasks/TaskListPage.tsx",
          "web/test/service.ts",
          "web/test/web.test.tsx",
          "web/test/in-front.test.tsx",
          "web/test/front.test.ts",
          "deploy/kubernetes/base/web.yaml",
        ]),
      );

      const config = JSON.parse(
        await readFile(join(directory, "shop", "formation.config.json"), "utf8"),
      ) as Readonly<{ server: Readonly<Record<string, unknown>>; web: unknown }>;
      const manifest = JSON.parse(
        await readFile(join(directory, "shop", "web", "package.json"), "utf8"),
      ) as Readonly<{ name: string; scripts: Readonly<Record<string, string>> }>;
      const pages = await readFile(
        join(directory, "shop", "web", "src", "web", "pages.tsx"),
        "utf8",
      );

      expect(config.server).toMatchObject({ api: "axum", client: "fetch", auth: "none" });
      expect(config.web).toEqual({
        state: "zustand",
        ui: "mui",
        list: "page",
        out: "web/src/resources",
        app: "web/src/web/pages.tsx",
        theme: { mode: "light" },
      });
      // Named for the project, and not by the crate's own name: the two are
      // told apart wherever both are listed.
      expect(manifest.name).toBe("shop-web");
      expect(manifest.scripts["dev:api"]).toBe("cd .. && cargo run");
      // The module of pages finds each resource's page from where it is.
      expect(pages).toContain('from "../resources/tasks');
      // And the tests of the app look for the program by the crate's name.
      expect(
        await readFile(join(directory, "shop", "web", "test", "service.ts"), "utf8"),
      ).toContain('const PROGRAM = "shop";');
    }));

  // A way of asking who is calling is two halves in a project of two
  // halves, and each has to arrive: a service that asks, in front of an app
  // that cannot say who it is, is a project nobody can use. This is that the
  // one flag writes both, and the half of the tests that knows how to be
  // somebody at the program cargo builds.
  it.each([
    [
      "oidc",
      ["web/dev/identity.ts", "web/dev/serve-identity.ts", "web/test/sign-in.test.tsx"],
      ["web/test/certificate.test.tsx"],
      "OIDC_JWKS_URL",
    ],
    [
      "client-certificate",
      ["web/test/certificate.test.tsx"],
      ["web/dev/identity.ts", "web/dev/serve-identity.ts", "web/test/sign-in.test.tsx"],
      "CLIENT_CERT_SUBJECT_HEADER",
    ],
  ] as const)(
    "writes both halves of signing in for a Rust whole app created with --auth %s",
    (auth, has, lacks, setting) =>
      inDirectory(async (directory) => {
        const created = await executeCreate(
          "shop",
          { ...create, template: "rust-fullstack", auth },
          directory,
        );
        const open = await executeCreate(
          "open",
          { ...create, template: "rust-fullstack" },
          directory,
        );
        const alone = await executeCreate(
          "alone",
          { ...create, template: "rust-service", auth, name: "shop", dryRun: true },
          directory,
        );
        const read = (path: string): Promise<string> =>
          readFile(join(directory, "shop", path), "utf8").catch(() => "");
        const content = (result: RunResult, path: string): string =>
          result.files.find((file) => file.path === path)?.content ?? "";

        expect(errors(created)).toEqual([]);
        // Started the same way: the one script starts both, each told the
        // same of who is calling. A run that says no steps at all is held to
        // an empty list here, which the project's own steps are not equal to.
        expect(created.next).toEqual(
          (open.next ?? []).map((step) => step.replace("cd open", "cd shop")),
        );
        expect(JSON.parse(await read("formation.config.json"))).toMatchObject({
          server: { api: "axum", auth },
          resources: [{ access: { read: "signed-in", write: "signed-in" } }],
        });
        // The service's half is the Rust service's own for that way.
        expect(await read("src/auth.rs")).toBe(content(alone, "src/auth.rs"));
        expect(await read("src/auth.rs")).toContain(`"${setting}"`);
        // The app's half: it knows somebody signs in, and by which way.
        expect(await read("web/src/web/session.ts")).toContain("export const SIGNS_IN = true;");
        expect(await read("web/src/web/pages.tsx")).toContain(
          `export const authentication: string | undefined = "${auth}";`,
        );
        // And the tests' half: what the service is started knowing, by the
        // setting it does not start without.
        expect(await read("web/test/caller.ts")).toContain(`${setting}: `);
        expect(content(open, "web/test/caller.ts")).not.toContain(setting);
        expect(
          (await Promise.all(has.map(read))).map((text, at) => (text === "" ? has[at] : "")),
        ).toEqual(has.map(() => ""));
        // The other way's files are not here.
        expect(await Promise.all(lacks.map(read))).toEqual(lacks.map(() => ""));
        // The README is the one for this way, of this project.
        expect(await read("README.md")).toContain("## Signing in\n");
        expect(await read("README.md")).toMatch(/^# shop\n/);
        expect(content(open, "README.md")).not.toContain("## Signing in\n");

        // What is installed for it: for tokens, the library the app signs in
        // with and what runs the provider it develops against. For a
        // certificate nothing, since the app asks the service who it is.
        const added = (path: string): Promise<readonly string[]> =>
          read(path).then((text) => {
            const manifest = JSON.parse(text) as Readonly<{
              dependencies?: Readonly<Record<string, string>>;
              devDependencies?: Readonly<Record<string, string>>;
            }>;
            const before = JSON.parse(content(open, path)) as typeof manifest;

            return Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter(
              (name) =>
                !({ ...before.dependencies, ...before.devDependencies }[name] !== undefined),
            );
          });

        expect(await added("web/package.json")).toEqual(
          auth === "oidc" ? ["oauth4webapi", "tsx"] : [],
        );
      }),
  );

  // The same two halves as one container. What the files say is held where
  // the templates are (`@formationjs/project`). This is that a create puts
  // both halves where the Rust whole app's are, with the service's own module
  // for serving the app in the crate, and is run the same way.
  it("writes the Rust crate that serves its own app from the template of one container, and says to run it from the app", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-fullstack-single" },
        directory,
      );
      const pair = await executeCreate(
        "pair",
        { ...create, template: "rust-fullstack", name: "shop", dryRun: true },
        directory,
      );
      const alone = await executeCreate(
        "alone",
        { ...create, template: "rust-service", name: "shop", dryRun: true },
        directory,
      );
      const read = (path: string): Promise<string> =>
        readFile(join(directory, "shop", path), "utf8");

      expect(errors(created)).toEqual([]);
      expect(created.stack).toContain("Rust full stack, one container template");
      // Developed as the Rust whole app is: the crate's tests first, which
      // build the service the app's tests ask, then the app's folder.
      expect(created.next).toEqual([
        "cd shop",
        "cargo test",
        "cd web",
        "npm install",
        "npm run dev",
      ]);
      // Everything the Rust service is made of is there, and every resource
      // is generated in both halves, where the Rust whole app has them.
      expect(paths(alone).filter((path) => !paths(created).includes(path))).toEqual([]);
      expect(
        paths(pair)
          .filter((path) => /^(web\/)?src\/resources\//.test(path))
          .filter((path) => !paths(created).includes(path)),
      ).toEqual([]);
      expect(paths(created)).toEqual(
        expect.arrayContaining([
          "src/web.rs",
          "tests/web.rs",
          "web/scripts/zip.mjs",
          "web/test/in-one.test.tsx",
          "web/src/web/pages.tsx",
          "web/src/resources/tasks/client.ts",
        ]),
      );
      // And nothing of a program in front of the service: no second image,
      // and no pods of its own on a cluster.
      expect(
        paths(created).filter((path) =>
          /(^|\/)(web-server\.ts|front\.ts|front-settings\.ts|web\.yaml)$|^web\/Dockerfile$/.test(
            path,
          ),
        ),
      ).toEqual([]);
      // The module is the crate's, under the crate's own name, and the entry
      // point puts it in front of the API.
      expect(await read("src/lib.rs")).toContain("pub mod web;");
      expect(await read("src/main.rs")).toContain("use shop::web;");
      expect(await read("tests/web.rs")).toContain(
        "use shop::web::{self, BuiltApp, BuiltFile, Site};",
      );
      expect(await read("Dockerfile")).toContain('CMD ["shop"]');
      expect(await read("web/package.json")).toContain('"name": "shop-web"');
    }));

  // It is created each of the three ways the Rust whole app is. Asked for
  // another, it says which there are, and writes nothing.
  it.each(["saml"])(
    "refuses --auth %s for the template of one container, which is created the three ways the Rust whole app is",
    (auth) =>
      inDirectory(async (directory) => {
        const refused = await executeCreate(
          "shop",
          { ...create, template: "rust-fullstack-single", auth },
          directory,
        );

        expect(refused.ok).toBe(false);
        expect(refused.problem).toBe("usage");
        expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
          expect.stringContaining(auth),
        ]);
        expect(await readdir(directory)).toEqual([]);
      }),
  );

  it("says which ways the Rust whole app is created with when asked for one it is not", () =>
    inDirectory(async (directory) => {
      const refused = await executeCreate(
        "shop",
        { ...create, template: "rust-fullstack", auth: "saml", dryRun: true },
        directory,
      );

      expect(refused.ok).toBe(false);
      expect(refused.problem).toBe("usage");
      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        expect.stringMatching(/saml.*none, oidc, client-certificate/),
      ]);
    }));

  it("writes a Rust crate that describes itself: a part for each resource, and the app that serves them", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const guarded = await executeCreate(
        "shop",
        { ...create, template: "rust-service", auth: "oidc", dryRun: true },
        directory,
      );
      const content = (result: RunResult, path: string): string =>
        result.files.find((file) => file.path === path)?.content ?? "";

      expect(errors(created)).toEqual([]);
      expect(JSON.parse(content(created, "formation.config.json"))).toMatchObject({
        server: { api: "axum", openapi: "/openapi.json" },
      });
      expect(paths(created)).toContain("src/resources/tasks/openapi.rs");
      expect(content(created, "src/resources/tasks/mod.rs")).toContain("pub mod openapi;");
      expect(content(created, "src/app.rs")).toContain(
        'pub const OPENAPI_PATH: Option<&str> = Some("/openapi.json");',
      );
      expect(content(created, "src/app.rs")).toContain(
        'let parts: [Value; 1] = [crate::resources::tasks::openapi::task_open_api("/tasks")];',
      );
      expect(content(created, "src/app.rs")).toContain('.route("/openapi.json", get(described))');
      // Open routes: nothing asks who is calling, and nothing says how to say.
      expect(content(created, "src/app.rs")).not.toContain("securitySchemes");
      expect(content(created, "src/resources/tasks/openapi.rs")).not.toContain('"security"');
      // And the test that reads the description, in the project's own tests.
      expect(content(created, "tests/app.rs")).toContain("app::OPENAPI_PATH");

      // With tokens to check: each operation that asks says so, and the
      // document says what it takes.
      expect(errors(guarded)).toEqual([]);
      expect(content(guarded, "src/resources/tasks/openapi.rs")).toContain('"caller": []');
      expect(content(guarded, "src/app.rs")).toContain(
        '"securitySchemes": { "caller": read(SECURITY_SCHEME) },',
      );
      expect(content(guarded, "src/app.rs")).toContain('"bearerFormat": "JWT"');
      expect(content(guarded, "src/app.rs")).toContain('"operationId": "whoAmI"');
    }));

  it("refuses, in a Rust crate too, a description path its app already answers at", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "shop");
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-service" },
        directory,
      );
      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{ server: Readonly<Record<string, unknown>>; resources: readonly unknown[] }>;
      const at = async (openapi: string | undefined, resources = config.resources) => {
        const { openapi: _was, ...server } = config.server;

        await writeFile(
          join(root, "formation.config.json"),
          JSON.stringify({
            ...config,
            server: { ...server, ...(openapi === undefined ? {} : { openapi }) },
            resources,
          }),
          "utf8",
        );

        return executeSync({ ...run, dryRun: true }, root);
      };

      expect(errors(created)).toEqual([]);

      // One at a time: they share the one config file.
      const health = await at("/health");
      const collection = await at("/tasks");
      const record = await at("/tasks/openapi.json");
      const beside = await at("/tasks-openapi.json");
      const none = await at(undefined);

      expect(
        [health, collection, record].map((synced) => [
          synced.ok,
          errors(synced).map((diagnostic) => diagnostic.path),
        ]),
      ).toEqual([
        [false, [["server", "openapi"]]],
        [false, [["server", "openapi"]]],
        [false, [["server", "openapi"]]],
      ]);
      expect(beside.ok).toBe(true);
      // Taken out of the config, the description goes: the module that held
      // a resource's part is removed, and the app says it serves none.
      expect(none.ok).toBe(true);
      expect(none.files).toContainEqual({
        path: "src/resources/tasks/openapi.rs",
        content: "",
        status: "removed",
      });
      expect(none.files.find((file) => file.path === "src/app.rs")?.content ?? "").toContain(
        "pub const OPENAPI_PATH: Option<&str> = None;",
      );

      // A resource is served under its path, which in Rust is not its
      // folder's name: `purchase_orders`, at /purchase-orders.
      await writeFile(
        join(root, "schemas", "purchase-order.json"),
        JSON.stringify({
          title: "PurchaseOrder",
          type: "object",
          properties: { total: { type: "string" } },
          required: ["total"],
        }),
        "utf8",
      );

      const under = await at("/purchase-orders/described", [
        ...config.resources,
        { schema: "schemas/purchase-order.json" },
      ]);

      expect(under.ok).toBe(false);
      expect(
        errors(under)
          .map((diagnostic) => diagnostic.message)
          .join(" "),
      ).toContain("at or under /purchase-orders");
    }));

  // An event is heard only in a crate that lists `tracing` and sets up a
  // subscriber. The template has both and says so in the config it writes; a
  // project created before the key existed says nothing, has neither, and has
  // to be written what it always was, or its next sync stops it compiling.
  it("says a failure as an event in a Rust crate whose config asks, and on standard error in one that does not", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "shop");
      const created = await executeCreate(
        "shop",
        { ...create, template: "rust-service", auth: "oidc" },
        directory,
      );
      const config = JSON.parse(
        await readFile(join(root, "formation.config.json"), "utf8"),
      ) as Readonly<{ server: Readonly<Record<string, unknown>>; resources: readonly unknown[] }>;
      const saying = async (logs: string | undefined) => {
        const { logs: _was, ...server } = config.server;

        await writeFile(
          join(root, "formation.config.json"),
          JSON.stringify({
            ...config,
            server: { ...server, ...(logs === undefined ? {} : { logs }) },
          }),
          "utf8",
        );

        return executeSync({ ...run, dryRun: true }, root);
      };
      const content = (result: RunResult, path: string): string =>
        result.files.find((file) => file.path === path)?.content ?? "";
      const SAID = [
        ["src/resources/tasks/routes.rs", "tasks: {error}"],
        ["src/app.rs", "whoami: {error}"],
      ] as const;

      expect(errors(created)).toEqual([]);
      expect(config.server["logs"]).toBe("tracing");
      // The key is the last under "server": a config that gains it gains a line.
      expect(Object.keys(config.server).at(-1)).toBe("logs");
      SAID.forEach(([path, text]) => {
        expect(content(created, path)).toContain(`tracing::error!("${text}");`);
        expect(content(created, path)).not.toContain("eprintln!");
      });

      // One at a time: they share the one config file.
      const unsaid = await saying(undefined);
      const lines = await saying("stderr");
      const again = await saying("tracing");
      const unknown = await saying("json");

      [unsaid, lines].forEach((synced) => {
        expect(errors(synced)).toEqual([]);
        SAID.forEach(([path, text]) => {
          expect(content(synced, path)).toContain(`eprintln!("${text}");`);
        });
        // Nothing generated names the crate, so nothing generated needs it.
        expect(
          synced.files.filter(
            (file) => file.path.endsWith(".rs") && file.content.includes("tracing"),
          ),
        ).toEqual([]);
      });
      // Left out and spelled out are one thing: the same files, to the byte.
      expect(lines.files).toEqual(unsaid.files);
      expect(again.files.map((file) => [file.path, file.status])).toEqual(
        created.files
          .filter((file) => again.files.some((other) => other.path === file.path))
          .map((file) => [file.path, "unchanged"]),
      );
      expect(unknown.ok).toBe(false);
      expect(errors(unknown).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "logs"],
          '"logs" is how this project\'s routes say why they answered 500: "stderr" for a line on standard error, which is what leaving it out means, or "tracing" for an event of the tracing crate, which Cargo.toml then has to list and the program has to set up a subscriber for. "json" is not one of them (stderr, tracing).',
        ],
      ]);
    }));

  it('refuses "logs" in a project whose routes are TypeScript, which have no such choice', () =>
    inProject(async ({ root }) => {
      const path = join(root, "formation.config.json");
      const config = JSON.parse(await readFile(path, "utf8")) as Readonly<{
        server: Readonly<Record<string, unknown>>;
      }>;

      await writeFile(
        path,
        JSON.stringify({ ...config, server: { ...config.server, logs: "tracing" } }),
        "utf8",
      );

      const synced = await executeSync({ ...run, dryRun: true }, root);

      expect(synced.ok).toBe(false);
      expect(errors(synced).map((diagnostic) => [diagnostic.path, diagnostic.message])).toEqual([
        [
          ["server", "logs"],
          '"logs" is how the routes of a project written in another language ("axum") say why they answered 500. This project\'s routes are TypeScript ("hono"), and there is nothing for it to choose between: leave "logs" out.',
        ],
      ]);
    }));

  it("names a Rust crate in its own code with an underscore where the name has a hyphen", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "my-shop",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const content = (path: string): string =>
        created.files.find((file) => file.path === path)?.content ?? "";

      expect(errors(created)).toEqual([]);
      expect(content("Cargo.toml")).toContain('name = "my-shop"');
      expect(content("src/main.rs")).toContain(
        "use my_shop::{app, auth, database, listen, logging, settings, timeout};",
      );
      expect(content("tests/app.rs")).toContain(
        "use my_shop::app::{\n    self, Arrived, Audit, AuditEntry,",
      );
      // The program is called what the package is: that is the name in the image.
      expect(content("Dockerfile")).toContain('CMD ["my-shop"]');
    }));

  it("refuses a name a crate cannot have, and does not take one from a directory that has none", () =>
    inDirectory(async (directory) => {
      const scoped = await executeCreate(
        "a",
        { ...create, template: "rust-service", name: "@acme/shop", dryRun: true },
        directory,
      );
      const numbered = await executeCreate(
        "2024.shop",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      // A name npm accepts and Cargo does not.
      expect(scoped.ok).toBe(false);
      expect(errors(scoped).map((diagnostic) => diagnostic.code)).toEqual(["project/name-invalid"]);
      expect(errors(scoped)[0]?.message).toContain(
        "a crate's name starts with a lower-case letter",
      );
      // Nobody typed this one, so the project is called what one with no
      // usable name is called.
      expect(errors(numbered)).toEqual([]);
      expect(numbered.name).toBe("app");
    }));

  it("holds a Rust project's name to npm's rules only where it has a package the name goes in", () =>
    inDirectory(async (directory) => {
      // A module of Node's, which no package may be called, and a crate like
      // any other. The service has no package.json: it was refused for one.
      const service = await executeCreate(
        "a",
        { ...create, template: "rust-service", name: "events", dryRun: true },
        directory,
      );
      // The whole app has one, for its browser's half, with the name in it.
      const whole = await executeCreate(
        "b",
        { ...create, template: "rust-fullstack", name: "events", dryRun: true },
        directory,
      );

      expect(errors(service)).toEqual([]);
      expect(service.name).toBe("events");
      expect(errors(whole).map((diagnostic) => diagnostic.code)).toEqual(["project/name-invalid"]);
      expect(errors(whole)[0]?.message).toContain("package.json");
    }));

  it("does not offer Rust as a framework of the service template, or a framework of the Rust one", () =>
    inDirectory(async (directory) => {
      const onService = await executeCreate(
        "a",
        { ...create, api: "axum", dryRun: true },
        directory,
      );
      const onRust = await executeCreate(
        "b",
        { ...create, template: "rust-service", api: "hono", dryRun: true },
        directory,
      );

      expect(errors(onService)[0]?.message).toBe(
        'The service template does not offer --api "axum". It offers: hono, express, fastify. For axum (Rust), create from rust-service.',
      );
      expect(errors(onRust)[0]?.message).toBe(
        "The rust-service template does not leave --api open: it is written for axum alone. Leave --api out, or create from a template that leaves it open: service (hono, express, fastify); fullstack (hono, express, fastify).",
      );
    }));

  it("names the package after the directory, in a form npm accepts", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("My Shop!", { ...create, dryRun: true }, directory);
      const manifest = JSON.parse(
        created.files.find((file) => file.path === "package.json")?.content ?? "{}",
      ) as Readonly<{ name: string }>;

      expect(manifest.name).toBe("my-shop");
    }));

  it("does not name the package after a directory whose name npm keeps from a new package", () =>
    inDirectory(async (directory) => {
      // Lower-casing a directory's name and dropping its odd characters is not
      // all npm asks: these two came through unchanged, and are names it
      // reserves, one for itself and one for Node.
      const names = await Promise.all(
        ["node_modules", "http"].map(async (target) =>
          executeCreate(target, { ...create, dryRun: true }, directory).then(
            (created) => created.name,
          ),
        ),
      );

      expect(names).toEqual(["app", "app"]);
    }));

  it("refuses a --name that breaks npm's rules for a new package, says which, and leaves nothing behind", () =>
    inDirectory(async (directory) => {
      // The name is written into package.json and into the server's entry
      // point. It used to be pasted into both as it came: a quote in it threw
      // a SyntaxError out of the manifest's merge, which was reported as a bug
      // in formation, and any other name was taken, including ones `npm init`
      // would have refused to write.
      const refused = await Promise.all(
        (
          [
            ['my"shop', "URL"],
            ["My Shop", "capital letters"],
            [".shop", "start with a period"],
            ["node_modules", "reserves"],
            ["shop!", "~ ' ! ( ) *"],
            ["", "empty"],
          ] as const
        ).map(async ([name, rule]) => ({
          rule,
          run: await executeCreate("shop", { ...create, name }, directory),
        })),
      );

      expect(refused.map(({ run }) => [run.ok, run.problem, run.files.length])).toEqual(
        refused.map(() => [false, "usage", 0]),
      );
      expect(refused.map(({ run }) => run.diagnostics.map((entry) => entry.code))).toEqual(
        refused.map(() => ["project/name-invalid"]),
      );
      refused.forEach(({ rule, run }) => {
        expect(run.diagnostics[0]?.message).toContain("--name");
        expect(run.diagnostics[0]?.message).toContain(rule);
      });
      // Refused for how it was typed, before the lock, which makes the directory.
      expect(await readdir(directory)).toEqual([]);
    }));

  it("takes a --name npm accepts as it is given, a scoped one included", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, name: "@acme/shop-api", dryRun: true },
        directory,
      );
      const contentOf = (path: string): string =>
        created.files.find((file) => file.path === path)?.content ?? "";

      expect(created.ok).toBe(true);
      expect(created.name).toBe("@acme/shop-api");
      expect((JSON.parse(contentOf("package.json")) as Readonly<{ name: string }>).name).toBe(
        "@acme/shop-api",
      );
      expect(contentOf("src/server.ts")).toContain('title: "@acme/shop-api"');
    }));

  it("writes a --cli range into package.json as JSON, whatever is in it", () =>
    inDirectory(async (directory) => {
      // A path to a local build of the CLI, on Windows. Its backslashes were
      // pasted into the manifest as escapes that JSON does not have.
      const cli = "file:C:\\work\\formation\\packages\\cli";
      const created = await executeCreate("shop", { ...create, cli, dryRun: true }, directory);
      const manifest = JSON.parse(
        created.files.find((file) => file.path === "package.json")?.content ?? "{}",
      ) as Readonly<{ devDependencies: Readonly<Record<string, string>> }>;

      expect(created.ok).toBe(true);
      expect(manifest.devDependencies["@formationjs/cli"]).toBe(cli);
    }));

  it("shows every file a dry run would write, and writes none", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("shop", { ...create, dryRun: true }, directory);

      expect(statuses(created)).toEqual(["planned"]);
      expect(await readFile(join(directory, "shop/package.json"), "utf8").catch(() => "")).toBe("");
    }));

  it("refuses a directory that already has files in it", () =>
    inDirectory(async (directory) => {
      await writeFile(join(directory, "notes.txt"), "mine", "utf8");

      const created = await executeCreate(".", create, directory);

      expect(created.ok).toBe(false);
      expect(created.problem).toBe("usage");
      expect(created.diagnostics[0]?.code).toBe("project/directory-in-use");
      // The flag it offers is said for what it is.
      expect(created.diagnostics[0]?.message).toContain("replacing files of the same name");
      // And a refusal leaves the directory as it was: no lock, no folder for one.
      expect(await readdir(directory)).toEqual(["notes.txt"]);
    }));

  it("says which of the directory's own files --force replaced", () =>
    inDirectory(async (directory) => {
      await writeFile(join(directory, "README.md"), "# My notes\n", "utf8");
      await writeFile(
        join(directory, "package.json"),
        '{"dependencies":{"left-pad":"1.3.0"}}',
        "utf8",
      );
      await writeFile(join(directory, "notes.txt"), "mine", "utf8");

      const warning = (result: RunResult): string =>
        result.diagnostics.find((diagnostic) => diagnostic.code === "run/replaced")?.message ?? "";
      const planned = await executeCreate(".", { ...create, force: true, dryRun: true }, directory);

      // A dry run could not tell a file it would create from one it would
      // replace: all of them came back "planned", with nothing said.
      expect(planned.ok).toBe(true);
      expect(warning(planned)).toContain("would replace");
      expect(warning(planned)).toContain("README.md, package.json");
      expect(await readFile(join(directory, "README.md"), "utf8")).toBe("# My notes\n");

      const created = await executeCreate(".", { ...create, force: true }, directory);

      expect(created.ok).toBe(true);
      expect(warning(created)).toContain("README.md, package.json");
      expect(
        created.diagnostics.find((diagnostic) => diagnostic.code === "run/replaced")?.severity,
      ).toBe("warning");
      // Files the template has no file for are not touched, and not listed.
      expect(warning(created)).not.toContain("notes.txt");
      expect(await readFile(join(directory, "notes.txt"), "utf8")).toBe("mine");
    }));

  it("has nothing to say about replacing when it is recreating its own project", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", create, directory);
      // A file formation wrote and somebody edited: `--force` overwrites it,
      // as it does in every command, and that is not the case being reported.
      await writeFile(join(directory, "shop", "README.md"), "# edited\n", "utf8");

      const again = await executeCreate("shop", { ...create, force: true }, directory);

      expect(again.ok).toBe(true);
      expect(again.diagnostics.map((diagnostic) => diagnostic.code)).not.toContain("run/replaced");
    }));

  it("reports a target that is a file as the file system's refusal, dry run or not", () =>
    inDirectory(async (directory) => {
      await writeFile(join(directory, "afile.txt"), "not a directory", "utf8");

      const planned = await executeCreate("afile.txt", { ...create, dryRun: true }, directory);
      const created = await executeCreate("afile.txt", create, directory);

      // The dry run used to report a whole project as planned, and the real
      // run to throw.
      expect(planned).toMatchObject({ ok: false, problem: "io", files: [] });
      expect(created).toMatchObject({ ok: false, problem: "io", files: [] });
      expect(await readFile(join(directory, "afile.txt"), "utf8")).toBe("not a directory");
    }));

  it("creates a project that describes itself, under the project's own name", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", create, directory);

      const read = (path: string): Promise<string> =>
        readFile(join(directory, "shop", path), "utf8");

      expect(await read("src/app.ts")).toContain(
        'app.get("/openapi.json", (c) => c.json(openApi(info)));',
      );
      expect(await read("src/resources/tasks/openapi.ts")).toContain("export const taskOpenApi");
      expect(await read("src/server.ts")).toContain(
        'const INFO = { title: "shop", version: "0.0.0" };',
      );
    }));

  it("stops describing itself when the config no longer asks for it", () =>
    inProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as {
        server: Record<string, unknown>;
      };
      const { openapi: _openapi, ...server } = config.server;

      await writeFile(
        join(project.root, "formation.config.json"),
        JSON.stringify({ ...config, server }),
        "utf8",
      );

      // The description is generated code like the rest: dropped from the
      // config, the app that served it is regenerated without it. Nothing was
      // edited, so the run needs no --force.
      const synced = await executeSync(run, project.root);
      const app = (await project.read("src/app.ts")) ?? "";

      expect(synced.ok).toBe(true);
      expect(app).not.toContain("openApi(");
      expect(app).not.toContain('"/openapi.json"');
      // What the entry point and the tests are written against stays: the app
      // still takes the name it is passed, and says that it serves nothing.
      // This used to take the parameter away, and the project's own
      // `src/server.ts`, which is never regenerated, stopped compiling.
      expect(app).toContain("_info?: ApiInfo");
      expect(app).toContain("export const openApiPath: string | undefined = undefined;");
      // And the module that held the description goes with it. Left behind,
      // it is never regenerated again and stops fitting the model beside it.
      expect(await project.read("src/resources/tasks/openapi.ts")).toBeUndefined();
      expect(synced.files.filter((file) => file.status === "removed")).toEqual([
        { path: "src/resources/tasks/openapi.ts", content: "", status: "removed" },
      ]);
    }));

  it("refuses to generate into the folder formation keeps its own record in", () =>
    inProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as {
        server: Record<string, unknown>;
      };
      const before = await project.read(".formation/manifest.json");

      await writeFile(
        join(project.root, "formation.config.json"),
        JSON.stringify({
          ...config,
          server: {
            ...config.server,
            out: ".formation/resources",
            app: "./.Formation/app.ts",
            migrations: ".formation",
          },
        }),
        "utf8",
      );

      const synced = await executeSync(run, project.root);

      // Nothing in that folder is ever removed by a run, so a project
      // generated into it is one no run tidies.
      expect(synced.ok).toBe(false);
      expect(synced.diagnostics.map(({ code, path }) => [code, path?.join(".")])).toEqual([
        ["project/config-invalid", "server.out"],
        ["project/config-invalid", "server.app"],
        ["project/config-invalid", "server.migrations"],
      ]);
      expect(synced.diagnostics[0]?.message).toContain(
        '"out" under "server" is ".formation/resources", which is in .formation',
      );
      expect(await project.read(".formation/manifest.json")).toBe(before);
    }));

  it("refuses a description path that is not a path", () =>
    inProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as {
        server: Record<string, unknown>;
      };

      await writeFile(
        join(project.root, "formation.config.json"),
        JSON.stringify({ ...config, server: { ...config.server, openapi: "openapi.json" } }),
        "utf8",
      );

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(false);
      expect(synced.diagnostics[0]).toMatchObject({
        code: "project/config-invalid",
        path: ["server", "openapi"],
      });
    }));

  it("refuses a description path a router would not read as it is written", () =>
    inProject(async (project) => {
      const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as {
        server: Record<string, unknown>;
      };
      const syncedWith = async (openapi: string): Promise<RunResult> => {
        await writeFile(
          join(project.root, "formation.config.json"),
          JSON.stringify({ ...config, server: { ...config.server, openapi } }),
          "utf8",
        );

        return executeSync({ ...run, dryRun: true }, project.root);
      };
      // One at a time: they share the one config file.
      const outcomes = await [
        // The path is quoted in the doc comment over `createApp`, which the
        // first of these closed: the module did not parse, and that was
        // reported as a bug in formation. A router reads `*` and `:` as a
        // pattern besides, and Express refuses the first when the app starts.
        "/docs/*/openapi.json",
        "/docs/:version/openapi.json",
        "/docs/`openapi`.json",
        '/docs/"openapi".json',
        // Resolved away by whatever asks for it.
        "/docs/../openapi.json",
        "/",
        "/docs/",
        "/openapi.json",
        "/api/v1/open-api_v2.json",
      ].reduce<Promise<readonly (readonly [string, boolean, unknown])[]>>(
        async (before, openapi) => {
          const earlier = await before;
          const synced = await syncedWith(openapi);

          return [...earlier, [openapi, synced.ok, errors(synced)[0]?.path]];
        },
        Promise.resolve([]),
      );

      expect(outcomes).toEqual([
        ["/docs/*/openapi.json", false, ["server", "openapi"]],
        ["/docs/:version/openapi.json", false, ["server", "openapi"]],
        ["/docs/`openapi`.json", false, ["server", "openapi"]],
        ['/docs/"openapi".json', false, ["server", "openapi"]],
        ["/docs/../openapi.json", false, ["server", "openapi"]],
        ["/", false, ["server", "openapi"]],
        ["/docs/", false, ["server", "openapi"]],
        ["/openapi.json", true, undefined],
        ["/api/v1/open-api_v2.json", true, undefined],
      ]);
    }));

  it("creates the project for the API framework that was asked for", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("shop", { ...create, api: "express" }, directory);
      const read = (path: string): Promise<string> =>
        readFile(join(directory, "shop", path), "utf8");
      const manifest = JSON.parse(await read("package.json")) as Readonly<{
        dependencies: Readonly<Record<string, string>>;
      }>;

      expect(created.ok).toBe(true);
      expect(created.stack).toBe("Service template, 1 resource, express + postgres");
      // The choice is in all three places it has to agree in: the template's
      // own file, the generated code, and the config `sync` reads from then on.
      expect(await read("src/listen.ts")).toContain('from "express"');
      expect(await read("src/app.ts")).toContain('import express from "express";');
      expect(await read("src/resources/tasks/routes.ts")).toContain('from "express";');
      expect(JSON.parse(await read("formation.config.json"))).toMatchObject({
        server: { api: "express" },
      });
      expect(Object.keys(manifest.dependencies)).toContain("express");
      expect(Object.keys(manifest.dependencies)).not.toContain("hono");
      expect(await read("README.md")).toContain("An HTTP API on Express and Postgres");
    }));

  it("stays in step when the created project is synced again", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", { ...create, api: "express" }, directory);

      const synced = await executeSync(run, join(directory, "shop"));

      // Nothing to do: the config written at creation already says Express.
      expect(synced.ok).toBe(true);
      expect(statuses(synced)).toEqual(["unchanged"]);
    }));

  it("refuses an API framework the template has no files for, and says what it has", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("shop", { ...create, api: "koa" }, directory);

      expect(created.ok).toBe(false);
      expect(created.problem).toBe("usage");
      expect(created.diagnostics[0]?.message).toBe(
        'The service template does not offer --api "koa". It offers: hono, express, fastify.',
      );
      expect(await readdir(directory)).toEqual([]);
    }));

  // Every template formation ships is available now, so there is none on the
  // roadmap to be told apart from one that does not exist.
  it("says which templates there are when asked for one there is not", () =>
    inDirectory(async (directory) => {
      const unknown = await executeCreate("b", { ...create, template: "blog" }, directory);

      expect(unknown.diagnostics[0]?.message).toContain(
        "Known: service, rust-service, spring-service, fullstack, rust-fullstack, rust-fullstack-single.",
      );
    }));
});
