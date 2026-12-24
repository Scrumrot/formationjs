import {
  access,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { TEMPLATE_FILE, builtIn, partIds } from "@formationjs/project";
import { apiFrameworkIds, apiFrameworks } from "@formationjs/registry";
import { EXAMPLE_SUBJECT } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { appComposers, executeAdd, executeCreate, executeSync } from "./project.js";
import { executeResource } from "./resource.js";
import type { RunResult } from "./run.js";
import { hashOf } from "./write.js";

// Whole projects, created and changed in throwaway directories. That a created
// project installs, typechecks, passes its tests and serves over HTTP is the
// golden app's job (examples/golden-app); here it is the commands' own rules:
// what each writes, what each refuses, and what each leaves untouched.

const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

type Project = Readonly<{
  root: string;
  read: (path: string) => Promise<string | undefined>;
}>;

const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-project-"));

  try {
    await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const run = { force: false, dryRun: false };
const create = { ...run, template: "service", cli: "^0.0.0" };

/** A freshly created service project, handed to the test. */
const inProject = (body: (project: Project) => Promise<void>): Promise<void> =>
  inDirectory(async (directory) => {
    const root = join(directory, "app");
    const created = await executeCreate("app", create, directory);

    if (!created.ok) throw new Error(JSON.stringify(created.diagnostics));

    await body({ root, read: (path) => readFile(join(root, path), "utf8").catch(() => undefined) });
  });

const paths = (result: RunResult): readonly string[] => result.files.map((file) => file.path);

const statuses = (result: RunResult): readonly string[] => [
  ...new Set(result.files.map((file) => file.status)),
];

/** What stopped a run. One that failed also carries the warnings it gathered on the way. */
const errors = (result: RunResult): RunResult["diagnostics"] =>
  result.diagnostics.filter((diagnostic) => diagnostic.severity === "error");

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
          { ...create, template: "rust-service", auth, dryRun: true },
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
          { ...create, template: "rust-fullstack", dryRun: true },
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
        // same of who is calling.
        expect(created.next).toEqual(open.next.map((step) => step.replace("cd open", "cd shop")));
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
        'The service template does not offer --api "axum". It offers: hono, express, fastify.',
      );
      expect(errors(onRust)[0]?.message).toBe(
        "The rust-service template does not leave --api open.",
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
        "Known: service, rust-service, fullstack, rust-fullstack, rust-fullstack-single.",
      );
    }));
});

describe("what a created project is deployed with", () => {
  const manifests = [
    "deploy/kubernetes/base/kustomization.yaml",
    "deploy/kubernetes/base/api.yaml",
    "deploy/kubernetes/base/migrate.yaml",
    "deploy/kubernetes/local/kustomization.yaml",
    "deploy/kubernetes/local/postgres.yaml",
  ];
  const contentOf = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  it("names everything on a cluster by a name a cluster takes, whatever the package is called", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, name: "@acme/shop", dryRun: true },
        directory,
      );

      expect(errors(created)).toEqual([]);
      expect(paths(created)).toEqual(expect.arrayContaining(manifests));
      manifests.forEach((path) => {
        // With its slash: a database URL has an `@` of its own.
        expect(contentOf(created, path)).not.toContain("@acme/");
        expect(contentOf(created, path)).not.toContain("{{");
      });
      expect(contentOf(created, "deploy/kubernetes/base/api.yaml")).toContain("acme-shop");
      // Where the database is, with no password in it: that is a second
      // line, which the pods mount as a file.
      expect(contentOf(created, "deploy/kubernetes/local/kustomization.yaml")).toContain(
        "url=postgres://app@acme-shop-postgres:5432/app\n      - password=app\n",
      );
      // The package keeps its own name.
      expect(contentOf(created, "package.json")).toContain('"name": "@acme/shop"');
    }));

  it("migrates with the command each language's image has", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("a", { ...create, name: "shop", dryRun: true }, directory);
      const rust = await executeCreate(
        "b",
        { ...create, template: "rust-service", name: "my_shop", dryRun: true },
        directory,
      );

      expect(contentOf(node, "deploy/kubernetes/base/migrate.yaml")).toContain(
        'command: ["node", "dist/migrate.js"]',
      );
      // The binary is the crate, underscore and all. What the cluster calls it is not.
      expect(contentOf(rust, "deploy/kubernetes/base/migrate.yaml")).toContain(
        'command: ["my_shop", "migrate"]',
      );
      expect(contentOf(rust, "deploy/kubernetes/base/migrate.yaml")).toContain("my-shop-migrate");
    }));

  it("builds an image whose user is a number, which is what a cluster can check", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("a", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "b",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      expect(contentOf(node, "Dockerfile")).toMatch(/^USER \d+$/m);
      expect(contentOf(rust, "Dockerfile")).toMatch(/^USER \d+$/m);
    }));

  // The manifest says how long, and the program has to be one that reads it:
  // a setting no server looks at is a rollout that refuses requests, with
  // nothing in any file to show it. `scripts/rollout.mjs` asks a cluster.
  it("tells its servers how long to go on answering once told to stop, and they read it", () =>
    inDirectory(async (directory) => {
      const node = await Promise.all(
        (["hono", "express", "fastify"] as const).map((api) =>
          executeCreate(api, { ...create, api, dryRun: true }, directory),
        ),
      );
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const setting = /- name: DRAIN_SECONDS\n\s+value: "\d+"/;

      node.forEach((created) => {
        expect(errors(created)).toEqual([]);
        expect(contentOf(created, "deploy/kubernetes/base/api.yaml")).toMatch(setting);
        // Read with the other settings, and refused there when it is no
        // number of seconds, where it was once taken for none.
        expect(contentOf(created, "src/settings.ts")).toContain(
          'said(environment, "DRAIN_SECONDS")',
        );
        expect(contentOf(created, "src/server.ts")).toContain("setTimeout(stop, serving.drain)");
        expect(contentOf(created, "src/server.ts")).toContain("listening.leave()");
        // Said on every answer from then on, by the listener each framework's
        // `listen.ts` puts in front of its own.
        expect(contentOf(created, "src/listen.ts")).toContain("closing(leaving.signal)");
        expect(contentOf(created, "src/timeout.ts")).toContain(
          'if (leaving.aborted) response.setHeader("Connection", "close")',
        );
      });
      expect(contentOf(rust, "deploy/kubernetes/base/api.yaml")).toMatch(setting);
      // Through the one reader every setting of the Rust program goes through
      // (`settings::Environment`), which is where the environment is asked.
      expect(contentOf(rust, "src/settings.rs")).toContain('said(setting, "DRAIN_SECONDS")');
      expect(contentOf(rust, "src/main.rs")).toContain("asked_to_stop(leaving, serving.drain)");
      expect(contentOf(rust, "src/settings.rs")).toContain("std::env::var_os(name)");
    }));

  // Past the time a pod is given to stop it is killed, with nothing said of
  // what it was in the middle of, and unless a manifest says otherwise that
  // time is 30 seconds: less than one request is given. So each manifest
  // says, and says more than its server takes at the outside. The sums are
  // each server's own (`src/server.ts`, `src/main.rs`, `src/web-server.ts`),
  // at the settings the manifest leaves it with: a request has 30 seconds,
  // and the app closes whatever it is still passing to the server after 30.
  it("gives a pod longer to stop than its server takes to", () =>
    inDirectory(async (directory) => {
      const numberIn = (text: string, pattern: RegExp): number => Number(pattern.exec(text)?.[1]);
      const grace = (manifest: string): number =>
        numberIn(manifest, /^ {6}terminationGracePeriodSeconds: (\d+)$/m);
      const drain = (manifest: string): number =>
        numberIn(manifest, /- name: DRAIN_SECONDS\n\s+value: "(\d+)"/);
      const node = contentOf(
        await executeCreate("a", { ...create, dryRun: true }, directory),
        "deploy/kubernetes/base/api.yaml",
      );
      const rust = contentOf(
        await executeCreate("b", { ...create, template: "rust-service", dryRun: true }, directory),
        "deploy/kubernetes/base/api.yaml",
      );
      const app = await executeCreate(
        "c",
        { ...create, template: "fullstack", dryRun: true },
        directory,
      );
      const web = contentOf(app, "deploy/kubernetes/base/web.yaml");

      // The drain, a request and a tenth, and a request again for the database.
      expect(grace(node)).toBeGreaterThan(drain(node) + 33 + 30);
      // The drain, a request and a second, a request again for work nobody
      // is waiting for, and 5 seconds for the database.
      expect(grace(rust)).toBeGreaterThan(drain(rust) + 31 + 30 + 5);
      // The drain, and the longest the server is waited on.
      expect(grace(web)).toBeGreaterThan(drain(web) + 30);
      // An app's server is the service's, and is given as long.
      expect(grace(contentOf(app, "deploy/kubernetes/base/api.yaml"))).toBe(grace(node));
    }));

  // None of them calls the Kubernetes API. Left to the default, each would
  // still be handed a token for it.
  it("gives no pod a token for the cluster it runs on", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("hono", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );

      [node, rust].forEach((created) =>
        ["base/api.yaml", "base/migrate.yaml", "local/postgres.yaml"].forEach((manifest) => {
          const text = contentOf(created, `deploy/kubernetes/${manifest}`);

          // Once for the one pod each of these describes, in the pod's own
          // spec: beside the containers, not on one of them.
          expect(text.match(/^ {6}automountServiceAccountToken: false$/gm)).toHaveLength(1);
          expect(text).not.toContain("serviceAccountName");
        }),
      );
    }));

  // A budget that selects no pod protects none, and nothing says so: a drain
  // just takes both servers. So the budget's labels are held to the
  // Deployment's. `scripts/rollout.mjs` asks a cluster whether it is obeyed.
  it("lets one server at a time be taken away, and means its own servers by that", () =>
    inDirectory(async (directory) => {
      const node = await executeCreate("hono", { ...create, dryRun: true }, directory);
      const rust = await executeCreate(
        "rust",
        { ...create, template: "rust-service", dryRun: true },
        directory,
      );
      const selected = (manifest: string): readonly string[] =>
        [...manifest.matchAll(/matchLabels:\n((?: +app\.kubernetes\.io\/\S+: \S+\n)+)/g)].map(
          (match) => (match[1] ?? "").replace(/^ +/gm, ""),
        );

      [node, rust].forEach((created) => {
        const manifest = contentOf(created, "deploy/kubernetes/base/api.yaml");
        const [deployment, budget, ...others] = selected(manifest);

        expect(manifest).toMatch(/kind: PodDisruptionBudget\n[^]*\n {2}maxUnavailable: 1\n/);
        expect(deployment).toContain("app.kubernetes.io/component: api");
        expect(budget).toBe(deployment);
        expect(others).toEqual([]);
      });
    }));

  describe("on AWS", () => {
    const aws = [
      // The providers' versions and checksums, so that what a project applies
      // with is what was applied when this was checked.
      "deploy/terraform/aws/.terraform.lock.hcl",
      "deploy/terraform/aws/versions.tf",
      "deploy/terraform/aws/variables.tf",
      "deploy/terraform/aws/network.tf",
      "deploy/terraform/aws/cluster.tf",
      "deploy/terraform/aws/database.tf",
      "deploy/terraform/aws/registry.tf",
      // The key all of those are encrypted with, and who may use it.
      "deploy/terraform/aws/keys.tf",
      // How the pods come to hold the database's password, which is AWS's
      // to keep: what mounts it, and who is let read it.
      "deploy/terraform/aws/password.tf",
      // What is recorded about the deployment, and where it is kept.
      "deploy/terraform/aws/logs.tf",
      // What has to be said before any of it plans, ready to fill in.
      "deploy/terraform/aws/terraform.tfvars.example",
      "deploy/terraform/aws/kubernetes.tf",
      "deploy/terraform/aws/outputs.tf",
      "deploy/terraform/aws/tests/safe.tftest.hcl",
      "deploy/kubernetes/aws/kustomization.yaml",
      // That the project's policies are enforced there, and where its
      // database is: an overlay cannot be built without it.
      "deploy/kubernetes/aws/network.yaml",
      // Which secret the pods mount their password from, and the service
      // account they are let read it as.
      "deploy/kubernetes/aws/database.yaml",
      // Who the servers believe there, which the overlay lists whoever the
      // project asks.
      "deploy/kubernetes/aws/identity.yaml",
      // The way in from outside the cluster, and what it hands requests to.
      "deploy/terraform/aws/door.tf",
      "deploy/terraform/aws/door-target.tf",
      // What Terraform's tests name for authorities and for what they took
      // back: the configuration takes a checksum of each.
      "deploy/terraform/aws/tests/authorities.pem",
      "deploy/terraform/aws/tests/revoked.pem",
      "deploy/kubernetes/aws-door/kustomization.yaml",
      "deploy/kubernetes/aws-door/door.yaml",
      "deploy/kubernetes/aws-door/identity.yaml",
    ];
    const both = async (directory: string, name: string): Promise<readonly RunResult[]> =>
      Promise.all([
        executeCreate("a", { ...create, name, dryRun: true }, directory),
        executeCreate("b", { ...create, template: "rust-service", name, dryRun: true }, directory),
      ]);
    const captured = (text: string, pattern: RegExp): string => pattern.exec(text)?.[1] ?? "";

    // Terraform for a cloud cannot be applied in CI, so it is applied by hand,
    // once, from one project. That says something about the other language
    // only while the two are given the same files.
    it("is the same in either language, so that what is applied from one holds for the other", () =>
      inDirectory(async (directory) => {
        const [node, rust] = await both(directory, "shop");

        expect(errors(node)).toEqual([]);
        expect(errors(rust)).toEqual([]);
        expect(paths(node)).toEqual(expect.arrayContaining(aws));
        aws.forEach((path) => {
          expect(contentOf(node, path)).not.toBe("");
          expect(contentOf(rust, path)).toBe(contentOf(node, path));
        });
      }));

    it("calls what it makes by the name a cluster takes, and leaves no variable unfilled", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "@acme/shop");

        aws.forEach((path) => {
          expect(contentOf(node, path)).not.toContain("{{");
          expect(contentOf(node, path)).not.toContain("@acme/");
        });
        expect(contentOf(node, "deploy/terraform/aws/variables.tf")).toMatch(
          /variable "name" \{[^}]*default\s+= "acme-shop"/,
        );
        // The service account the pods read the database's password as is
        // named twice, in two languages, and AWS refuses a pod under any
        // other name: so both are the name a cluster takes, and the same.
        const password = contentOf(node, "deploy/terraform/aws/password.tf");
        const database = contentOf(node, "deploy/kubernetes/aws/database.yaml");

        expect(captured(password, /password_namespace\s+= "([^"]+)"/)).toBe("acme-shop");
        expect(captured(password, /password_service_account = "([^"]+)"/)).toBe(
          "acme-shop-database",
        );
        expect(database).toMatch(
          /kind: ServiceAccount\nmetadata:\n(?:\s*#.*\n)*\s+name: "acme-shop-database"\n(?:\s*#.*\n)*\s+namespace: "acme-shop"\n/,
        );
        expect(database).toMatch(
          /kind: SecretProviderClass\nmetadata:\n(?:\s*#.*\n)*\s+name: "acme-shop-database"\n(?:\s*#.*\n)*\s+namespace: "acme-shop"\n/,
        );
        // And nothing is put there by hand any longer.
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).not.toContain(
          "kubectl create secret",
        );
      }));

    // Three places have to agree for a pod to find the certificates it checks
    // the database against: the URL Terraform puts out, the file it writes,
    // and where the overlay mounts that file. Each is a string in a different
    // language, and nothing but this holds them together.
    it("has Terraform and the overlay agree on where the database's certificates are", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const terraform = contentOf(node, "deploy/terraform/aws/kubernetes.tf");
        const overlay = contentOf(node, "deploy/kubernetes/aws/kustomization.yaml");
        const mounted = captured(overlay, /mountPath: (\S+)/);
        const [key = "", file = ""] = captured(overlay, /files:\s+- (\S+)/).split("=");

        expect(captured(terraform, /database_ca_path = "([^"]+)"/)).toBe(`${mounted}/${key}`);
        // The URL is put together where the file is written, and is told
        // to the overlay in it: no output holds one to copy by hand.
        expect(terraform).toContain("sslmode=verify-full&sslrootcert=${local.database_ca_path}");
        expect(terraform).toContain(`"\${local.overlay}/${file}"`);
        expect(terraform).toContain(`"\${local.overlay}/${captured(overlay, /envs:\s+- (\S+)/)}"`);
        expect(terraform).toContain('overlay = "${path.module}/../../kubernetes/aws"');
        // What the overlay reads from that file is what Terraform writes in it.
        expect(captured(overlay, /fieldPath: data\.(\w+)/)).toBe(
          captured(terraform, /^\s+(\w+)=\$\{aws_ecr_repository/m),
        );
        // All of it, and nothing the other side does not know of: the
        // registry, the network the database is in, and the one address
        // that answers the cluster's DNS.
        expect(
          [...overlay.matchAll(/fieldPath: data\.(\w+)/g)].map(([, key]) => key).sort(),
        ).toEqual(
          captured(terraform, /"overlay_facts" \{[^]*?<<-EOT\n([^]*?)\n\s+EOT/)
            .split("\n")
            .map((line) => line.trim().split("=")[0])
            .sort(),
        );
        expect(captured(terraform, /"overlay_facts" \{[^]*?<<-EOT\n([^]*?)\n\s+EOT/)).toMatch(
          /registry=.*\n\s+network=.*\n\s+dns=\$\{local\.cluster_dns\}\n\s+database=\$\{local\.database_address\}\n\s+database_secret=\$\{local\.database_secret\}$/,
        );
      }));

    // The way in is made by Terraform and bound to the pods by the cluster,
    // and what joins the two is a file of six lines. As with the database's
    // certificates, each side names them in its own language. Two of the six
    // are about who issued a caller's certificate, and a line one side wrote
    // and the other did not read would be a server never told whose
    // certificates count, which starts and believes every one of them. One
    // is what the load balancer checks, which the pods are marked with: not
    // read, and a server that believes a header stays behind a load
    // balancer that has stopped vouching for it.
    it("has Terraform and the overlay agree on what the cluster is told of the way in", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const terraform = contentOf(node, "deploy/terraform/aws/kubernetes.tf");
        const overlay = contentOf(node, "deploy/kubernetes/aws-door/kustomization.yaml");
        const written = [
          ...terraform.matchAll(/^\s+(\w+)=\$\{(?:aws_lb_target_group|local\.door)/gm),
        ]
          .map(([, key]) => key)
          .sort();
        const read = [...overlay.matchAll(/fieldPath: data\.(\w+)/g)].map(([, key]) => key).sort();

        expect(written).toEqual([
          "checks",
          "issuer_header",
          "issuers",
          "network",
          "subject_header",
          "target_group",
        ]);
        expect(read).toEqual(written);
        // One of two words, and the word follows the same fact the header's
        // name follows: whether the load balancer is asking.
        expect(contentOf(node, "deploy/terraform/aws/door.tf")).toContain(
          'door_checks = local.door_asks ? "certificates" : "nothing"',
        );
        expect(terraform).toContain(
          `"\${path.module}/../../kubernetes/aws-door/${captured(overlay, /envs:\s+- (\S+)/)}"`,
        );
        // It is everything the other overlay is, and the one resource of
        // AWS's own is bound to the Service the base makes.
        expect(overlay).toContain("  - ../aws\n");
        expect(contentOf(node, "deploy/kubernetes/aws-door/door.yaml")).toMatch(
          /kind: TargetGroupBinding\n[^]*?serviceRef:\n {4}name: "shop"\n {4}port: http\n/,
        );
      }));

    // The load balancer sends to the pods themselves, so the port its
    // security group is opened for, the port the policy lets it in on, and
    // the port the pods listen on are one number in three files.
    it("opens the way in to the port the pods it is bound to listen on", () =>
      inDirectory(async (directory) => {
        const [node, rust] = await both(directory, "shop");
        const app = await executeCreate(
          "c",
          { ...create, template: "fullstack", name: "shop", dryRun: true },
          directory,
        );
        const portOf = (result: RunResult): string =>
          captured(contentOf(result, "deploy/terraform/aws/door-target.tf"), /door_port = (\d+)/);
        const letIn = (result: RunResult): string =>
          captured(
            contentOf(result, "deploy/kubernetes/aws-door/door.yaml"),
            /kind: NetworkPolicy\n[^]*?port: (\d+)\n/,
          );
        const listens = (result: RunResult, manifest: string): string =>
          captured(contentOf(result, `deploy/kubernetes/base/${manifest}`), /containerPort: (\d+)/);

        expect(errors(app)).toEqual([]);
        [node, rust].forEach((result) => {
          expect(portOf(result)).toBe(listens(result, "api.yaml"));
          expect(letIn(result)).toBe(portOf(result));
        });
        // In front of an app, the way in is to what serves the app, and the
        // server stays behind it.
        expect(portOf(app)).toBe(listens(app, "web.yaml"));
        expect(letIn(app)).toBe(portOf(app));
        expect(portOf(app)).not.toBe(portOf(node));
        expect(contentOf(app, "deploy/kubernetes/aws-door/door.yaml")).toMatch(
          /serviceRef:\n {4}name: "shop-web"\n/,
        );
        expect(contentOf(app, "deploy/kubernetes/aws-door/door.yaml")).toContain(
          "app.kubernetes.io/component: web",
        );
        // The rest of the way in is the same files.
        expect(contentOf(app, "deploy/terraform/aws/door.tf")).toBe(
          contentOf(node, "deploy/terraform/aws/door.tf"),
        );
      }));

    // A server that goes by a header believes whoever writes it. Behind this
    // load balancer the header's name comes from Terraform, which leaves it
    // empty unless certificates are checked, and the server does not start on
    // an empty one. So the name must not be written into the project's own
    // files, where it would be there whatever the load balancer does.
    it("tells a project that goes by a certificate which header to read from Terraform alone", () =>
      inDirectory(async (directory) => {
        const made = await Promise.all(
          (["service", "fullstack", "rust-service", "rust-fullstack"] as const).map((template) =>
            executeCreate(
              template,
              { ...create, template, auth: "client-certificate", name: "shop", dryRun: true },
              directory,
            ),
          ),
        );
        const [open] = await both(directory, "shop");

        made.forEach((result) => {
          const identity = contentOf(result, "deploy/kubernetes/aws-door/identity.yaml");
          const settings = identity
            .split("\n")
            .filter((line) => !line.trimStart().startsWith("#"))
            .join("\n");

          expect(errors(result)).toEqual([]);
          expect(settings).toMatch(/kind: ConfigMap\nmetadata:\n {2}name: "shop-identity"\n/);
          expect(settings).toContain("  CLIENT_CERT_SUBJECT_HEADER: from-terraform\n");
          expect(settings).not.toContain("X-Amzn");
          expect(contentOf(result, "deploy/kubernetes/aws-door/kustomization.yaml")).toMatch(
            /name: "shop-identity"\n\s+fieldPaths:\n\s+- data\.CLIENT_CERT_SUBJECT_HEADER\n/,
          );
          // Whose certificates count goes the same way, and for the same
          // reason: the header's name and the issuers are written in from
          // Terraform (made where a project's own file does not hold them
          // yet), and the project's file says nothing of its own for either.
          ["CLIENT_CERT_ISSUER_HEADER", "CLIENT_CERT_ISSUERS"].forEach((setting) => {
            expect(contentOf(result, "deploy/kubernetes/aws-door/kustomization.yaml")).toMatch(
              new RegExp(
                `name: "shop-identity"\\n\\s+fieldPaths:\\n\\s+- data\\.${setting}\\n\\s+options:\\n\\s+create: true\\n`,
              ),
            );
            expect(
              settings
                .split("\n")
                .filter((line) => line.trimStart().startsWith(`${setting}:`))
                .filter((line) => line.trim() !== `${setting}: from-terraform`),
            ).toEqual([]);
          });
        });
        // And only when the load balancer is asking does Terraform name it,
        // or say who issues what it lets in.
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /subject_header=\$\{local\.door_asks \? "X-Amzn-Mtls-Clientcert-Subject" : ""\}/,
        );
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /issuer_header=\$\{local\.door_asks \? "X-Amzn-Mtls-Clientcert-Issuer" : ""\}/,
        );
        expect(contentOf(open, "deploy/terraform/aws/kubernetes.tf")).toMatch(
          /issuers=\$\{local\.door_asks \? jsonencode\(.*var\.client_issuers.*\) : ""\}/,
        );
        // Terraform refuses authorities with no issuers named: without that
        // the two lines above are empty beside a subject header that is not,
        // and the server starts believing every authority in the bundle.
        expect(contentOf(open, "deploy/terraform/aws/variables.tf")).toMatch(
          /variable "client_issuers" \{[^]*?\n\s+condition\s+= var\.client_ca_bundle == "" \|\| length\(var\.client_issuers\) > 0\n/,
        );
        // A project that asks nobody has no such setting to be told.
        expect(
          contentOf(open, "deploy/kubernetes/aws-door/identity.yaml")
            .split("\n")
            .filter((line) => line !== "" && !line.startsWith("#")),
        ).toEqual([]);
      }));

    it("keeps Terraform's state, which holds a password, out of the repository and out of an image", () =>
      inDirectory(async (directory) => {
        const results = await both(directory, "shop");

        results.forEach((result) => {
          expect(contentOf(result, ".gitignore")).toMatch(/^\*\.tfstate$/m);
          expect(contentOf(result, ".gitignore")).toMatch(/^\*\.tfstate\.\*$/m);
          expect(contentOf(result, ".gitignore")).toMatch(/^\.terraform\/$/m);
          expect(contentOf(result, ".dockerignore")).toMatch(/^deploy\/$/m);
        });
      }));

    // Where a deployment is, and who may reach its cluster, were once what a
    // project got by saying nothing: a region somebody else chose, and
    // every address on the internet. Terraform's own tests hold that an
    // apply told neither is refused (tests/safe.tftest.hcl). This holds
    // that no default has been written back in beside the variable, which
    // is one line and reads as a kindness.
    it("has no answer of its own for where it is or who may reach it", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const variables = contentOf(node, "deploy/terraform/aws/variables.tf");
        const variable = (name: string): string =>
          captured(variables, new RegExp(`\\nvariable "${name}" \\{\\n([^]*?)\\n\\}\\n`));
        const example = contentOf(node, "deploy/terraform/aws/terraform.tfvars.example");

        ["region", "api_access_cidrs"].forEach((name) => {
          expect(variable(name)).toContain("description");
          expect(variable(name)).not.toMatch(/^\s+default\s+=/m);
        });
        // An empty list is not nobody: EKS reads it as everybody.
        expect(variable("api_access_cidrs")).toContain(
          "condition     = length(var.api_access_cidrs) > 0",
        );
        // The way in is asked about only once there is one.
        expect(variable("door_access_cidrs")).toMatch(/^\s+default\s+= \[\]$/m);
        expect(variable("door_access_cidrs")).toContain(
          'condition     = var.domain == "" || length(var.door_access_cidrs) > 0',
        );
        // Each entry of either is a range, written as one.
        ["api_access_cidrs", "door_access_cidrs"].forEach((name) => {
          expect(variable(name)).toContain(
            `for block in var.${name} :\n      can(cidrnetmask(block)) && try(cidrhost(block, 0) == split("/", block)[0], false)`,
          );
        });
        // Anywhere is still an answer, for whoever writes it out. It is
        // nobody's default.
        expect(variables).not.toMatch(/default\s+= \[?"0\.0\.0\.0\/0"/);
        // The file to copy asks both, and gives neither an answer that
        // would be accepted: copied and not filled in, it is refused.
        expect(example).toMatch(/^region = ""$/m);
        expect(example).toMatch(/^api_access_cidrs = \[\]$/m);
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).toContain(
          "cp terraform.tfvars.example terraform.tfvars",
        );
      }));

    // What is recorded: who asked the cluster's API server for what, what
    // connected to what in the network, who connected to the database, and
    // who asked the way in for what. Each is one argument on a resource,
    // and a deployment without it runs exactly as well. Terraform's tests
    // hold what a plan works out. This holds that each thing is told to
    // write its log, to somewhere Terraform made first: a log group AWS
    // makes for itself keeps everything for ever.
    it("records what the cluster, the network, the database and the way in are asked", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const logs = of("logs.tf");
        const groups = [
          ...logs.matchAll(/resource "aws_cloudwatch_log_group" "(\w+)" \{\n([^]*?)\n\}\n/g),
        ];

        expect(groups.map(([, name]) => name).sort()).toEqual([
          "cluster",
          "containers",
          "database",
          "network",
        ]);
        groups.forEach(([, , body]) => {
          expect(body).toContain("retention_in_days = var.log_retention_days");
          // Kept when the stack goes, unless it was declared disposable.
          expect(body).toMatch(/skip_destroy\s+= !var\.disposable/);
        });
        // The names AWS writes to, so that it finds the group and does not
        // make one of its own.
        expect(logs).toContain('name              = "/aws/eks/${var.name}/cluster"');
        expect(logs).toContain('name              = "/aws/rds/instance/${var.name}/${each.key}"');
        // What the containers print, the service's record of who changed
        // what among it, carried out of the cluster by AWS's add-on, into
        // the groups its Fluent Bit writes to, by the chart's names for them.
        expect(logs).toContain(
          'name              = "/aws/containerinsights/${var.name}/${each.key}"',
        );
        expect(logs).toContain('container_logs = ["application", "dataplane", "host"]');
        expect(logs).toContain('addon_name   = "amazon-cloudwatch-observability"');
        expect(logs).toMatch(/containerLogs\s+= \{ enabled = true \}/);
        expect(logs).toMatch(/depends_on = \[\n\s+aws_cloudwatch_log_group\.containers,/);
        expect(of("cluster.tf")).toMatch(/enabled_cluster_log_types = \[[^\]]*"audit"[^\]]*\]/);
        expect(of("cluster.tf")).toMatch(
          /depends_on = \[[^\]]*aws_cloudwatch_log_group\.cluster[^\]]*\]/,
        );
        expect(of("database.tf")).toContain(
          "enabled_cloudwatch_logs_exports = local.database_logs",
        );
        expect(of("database.tf")).toContain("depends_on = [aws_cloudwatch_log_group.database]");
        expect(of("database.tf")).toMatch(/name\s+= "log_connections"\n\s+value = "[a-z,]+"/);
        expect(logs).toMatch(/resource "aws_flow_log" "network" \{[^]*?traffic_type\s+= "ALL"/);
        // The way in's requests, always, and its connections where it asks
        // for certificates: the ones it refused are only there.
        expect(of("door.tf")).toMatch(
          /access_logs \{\n\s+bucket\s+= aws_s3_bucket\.door_logs\[0\]\.id\n\s+prefix\s+= "access"\n\s+enabled = true\n/,
        );
        expect(of("door.tf")).toMatch(
          /connection_logs \{\n\s+bucket\s+= aws_s3_bucket\.door_logs\[0\]\.id\n\s+prefix\s+= "connections"\n\s+enabled = local\.door_asks\n/,
        );
        // The bucket: nobody's but the account's, and gone only when the
        // stack was declared disposable.
        expect(logs).toContain("force_destroy = var.disposable");
        [
          "block_public_acls",
          "block_public_policy",
          "ignore_public_acls",
          "restrict_public_buckets",
        ].forEach((setting) => expect(logs).toMatch(new RegExp(`${setting}\\s+= true`)));
        expect(logs).toContain('"aws:SecureTransport"');
        expect(logs).toContain("days = var.log_retention_days");
        // GovCloud is another AWS: nothing here is named the commercial way.
        expect(logs).not.toContain("arn:aws:");
        expect(logs).not.toContain("amazonaws.com.cn");
      }));

    // What it is all encrypted with: a key in KMS that is the account's own.
    // Each thing that keeps data names it in one argument, and left without
    // that argument the thing is still encrypted, with a key AWS holds, and
    // the deployment runs exactly as well. Terraform's tests hold what a
    // plan works out. This holds that the argument is in each file, and
    // that the one bucket which must not be under the key is not put there
    // by somebody making the files agree.
    it("encrypts what it keeps with a key of the account's own, and the load balancer's logs without", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const keys = of("keys.tf");
        const logs = of("logs.tf");
        const encryptionOf = (text: string, bucket: string): string =>
          new RegExp(
            `resource "aws_s3_bucket_server_side_encryption_configuration" "${bucket}" \\{\\n([^]*?)\\n\\}\\n`,
          ).exec(text)?.[1] ?? "";

        // New key material every year, which KMS does not do unless asked.
        expect(keys).toContain("enable_key_rotation = true");
        // A key is never deleted at once, and waits the least KMS allows
        // only for a deployment that was declared disposable.
        expect(keys).toContain("deletion_window_in_days = var.disposable ? 7 : 30");
        // AWS's own policy for a key, which this one is written to be less
        // than.
        expect(keys).not.toContain('"kms:*"');
        expect(of("database.tf")).toMatch(/kms_key_id\s+= local\.key_arn/);
        expect(of("cluster.tf")).toMatch(
          /encryption_config \{\n\s+provider \{\n\s+key_arn = local\.key_arn\n/,
        );
        expect(of("registry.tf")).toMatch(/encryption_type = "KMS"\n\s+kms_key\s+= local\.key_arn/);
        [...logs.matchAll(/resource "aws_cloudwatch_log_group" "\w+" \{\n([^]*?)\n\}\n/g)].forEach(
          ([, body]) => expect(body).toMatch(/kms_key_id\s+= local\.key_arn/),
        );
        expect(encryptionOf(of("door.tf"), "door_trust")).toMatch(
          /sse_algorithm\s+= "aws:kms"\n\s+kms_master_key_id = local\.key_arn/,
        );
        // A load balancer writes its logs only to a bucket encrypted with
        // keys S3 holds. Under the project's key, they stop.
        expect(encryptionOf(logs, "door_logs")).toContain('sse_algorithm = "AES256"');
        expect(encryptionOf(logs, "door_logs")).not.toContain("kms");
        // GovCloud is another AWS: nothing here is named the commercial way.
        expect(keys).not.toContain("arn:aws:");
        expect(keys).not.toContain("amazonaws.com.cn");
      }));

    // The database's password is nowhere a project's files can put it: not
    // made by Terraform, so not in its state, not in an output, and not in
    // a Secret somebody makes from one. It was in all three, and a line
    // that brought any of them back would pass every other test here.
    it("leaves the database's password to AWS, and hands it to nobody", () =>
      inDirectory(async (directory) => {
        const [node] = await both(directory, "shop");
        const of = (name: string): string => contentOf(node, `deploy/terraform/aws/${name}`);
        const database = of("database.tf");
        const versions = of("versions.tf");
        // What is in force, without what is only said about it.
        const inForce = (text: string): string =>
          text
            .split("\n")
            .filter((line) => !line.trim().startsWith("#"))
            .join("\n");

        // RDS makes it and keeps it, under the project's key.
        expect(database).toMatch(/manage_master_user_password\s+= true\n/);
        expect(database).toMatch(/master_user_secret_kms_key_id = local\.key_arn\n/);
        expect(inForce(database)).not.toMatch(/^\s*password(_wo)?\s*=/m);
        // Terraform makes no password, and has no provider that would.
        [
          "database.tf",
          "password.tf",
          "kubernetes.tf",
          "outputs.tf",
          "versions.tf",
          ".terraform.lock.hcl",
        ].forEach((name) => {
          expect(inForce(of(name)), name).not.toContain("random");
        });
        // Nothing it hands on holds one: no output is one to be kept from
        // sight, and the address the overlay is told has a user and no more.
        expect(inForce(of("outputs.tf"))).not.toContain("sensitive");
        expect(of("outputs.tf")).not.toContain('output "database_url"');
        expect(of("kubernetes.tf")).toMatch(
          /"postgres:\/\/\$\{aws_db_instance\.this\.username\}",\n\s+"@\$\{aws_db_instance\.this\.address\}:/,
        );
        // The pods read it from where AWS keeps it, as one service account,
        // and the overlay has no Secret for it and no line that makes one.
        expect(of("password.tf")).toContain(
          'addon_name   = "aws-secrets-store-csi-driver-provider"',
        );
        expect(of("password.tf")).toContain('password_service_account = "shop-database"');
        expect(contentOf(node, "deploy/kubernetes/aws/database.yaml")).toMatch(
          /kind: ServiceAccount\nmetadata:\n(?:\s*#.*\n)*\s+name: "shop-database"\n/,
        );
        expect(contentOf(node, "deploy/kubernetes/aws/kustomization.yaml")).not.toContain(
          "create secret",
        );
        // Somewhere to keep the state that is encrypted and not on one
        // person's disk, written out and not in force.
        expect(versions).toMatch(/#\s+backend "s3" \{\n(?:\s*#.*\n)*?\s*#\s+encrypt\s+= true\n/);
        expect(
          versions
            .split("\n")
            .filter((line) => !line.trim().startsWith("#"))
            .join("\n"),
        ).not.toContain("backend");
      }));
  });
});

describe("a template of somebody's own", () => {
  // A template that is not in this package is a directory, and the nearest one
  // to hand is one of ours copied out to where anybody's would be.
  const copied = async (directory: string, id: "service" | "rust-service"): Promise<string> => {
    const copy = join(directory, "templates", id);

    await cp(builtIn(id).root, copy, { recursive: true });

    return copy;
  };

  /** A template directory holding exactly these files, beside where projects are created. */
  const written = async (
    directory: string,
    files: Readonly<Record<string, string>>,
  ): Promise<void> => {
    await Promise.all(
      Object.entries(files).map(async ([path, content]) => {
        await mkdir(dirname(join(directory, "mine", path)), { recursive: true });
        await writeFile(join(directory, "mine", path), content);
      }),
    );
  };

  const manifest = (config: unknown, options?: unknown): string =>
    JSON.stringify({
      formation: 1,
      label: "Mine",
      config,
      ...(options === undefined ? {} : { options }),
    });

  const exists = (path: string): Promise<boolean> =>
    access(path).then(
      () => true,
      () => false,
    );

  const contents = (result: RunResult): readonly (readonly [string, string])[] =>
    result.files.map((file) => [file.path, file.content]);

  const codes = (result: RunResult): readonly string[] =>
    errors(result).map((diagnostic) => diagnostic.code);

  it("creates the project one of formation's own creates, file for file", () =>
    inDirectory(async (directory) => {
      await copied(directory, "service");
      await copied(directory, "rust-service");

      const cases = [
        { template: "service", api: "hono" },
        { template: "service", api: "express" },
        { template: "service", api: "fastify" },
        { template: "rust-service" },
      ];
      const pairs = await Promise.all(
        cases.map(async (stack, index) => {
          const options = { ...create, ...stack, name: "shop", dryRun: true };

          return {
            ours: await executeCreate(`ours-${index}`, options, directory),
            theirs: await executeCreate(
              `theirs-${index}`,
              { ...options, template: `./templates/${stack.template}` },
              directory,
            ),
          };
        }),
      );

      pairs.forEach(({ ours, theirs }) => {
        expect(errors(theirs)).toEqual([]);
        expect(ours.files.length).toBeGreaterThan(10);
        expect(contents(theirs)).toEqual(contents(ours));
        expect(theirs.stack).toBe(ours.stack);
      });
    }));

  it("is found by a path from where the command is run, or by a whole one", () =>
    inDirectory(async (directory) => {
      const template = await copied(directory, "service");

      await writeFile(join(template, "base", "NOTICE.md"), "Made for {{name}}.\n");
      await mkdir(join(directory, "work"));

      const relative = await executeCreate(
        "shop",
        { ...create, template: "../templates/service" },
        join(directory, "work"),
      );
      const absolute = await executeCreate(
        "other",
        { ...create, template, dryRun: true },
        directory,
      );

      expect(errors(relative)).toEqual([]);
      // What the template adds is in the project, rendered as its own files are.
      expect(await readFile(join(directory, "work", "shop", "NOTICE.md"), "utf8")).toContain(
        "Made for shop.",
      );
      expect(relative.next).toEqual(["cd shop", "npm install", "npm run dev"]);
      expect(errors(absolute)).toEqual([]);
      expect(paths(absolute)).toContain("NOTICE.md");
    }));

  it("is named in messages as it was asked for", () =>
    inDirectory(async (directory) => {
      await copied(directory, "service");

      const refused = await executeCreate(
        "shop",
        { ...create, template: "./templates/service", api: "koa" },
        directory,
      );

      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        'The ./templates/service template does not offer --api "koa". It offers: hono, express, fastify.',
      ]);
    }));

  it("is never a bare word: that is an id, and one nobody knows says how a directory is given", () =>
    inDirectory(async (directory) => {
      // A directory of that very name is beside the command, and is not used.
      await cp(builtIn("service").root, join(directory, "mine"), { recursive: true });

      const refused = await executeCreate("shop", { ...create, template: "mine" }, directory);

      expect(refused.problem).toBe("usage");
      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        'Unknown template "mine". Known: service, rust-service, fullstack, rust-fullstack, rust-fullstack-single. A template of your own is given as its directory, written as a path: --template ./my-template.',
      ]);
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  // A part is laid out as a template is, and one of ours is put together
  // from several. It is still not something to create from: it has no
  // manifest to say what a project of it would be, and neither way of naming
  // a template reaches one.
  it("is not a part: one is no id, and its directory is refused for want of a manifest", () =>
    inDirectory(async (directory) => {
      const kept = (builtIn("fullstack").below ?? []).filter((base) =>
        partIds.some((id) => base.name === `the ${id} part`),
      );

      expect(kept).toHaveLength(partIds.length);
      expect(partIds.length).toBeGreaterThan(0);

      const byId = await Promise.all(
        partIds.map((id) => executeCreate("shop", { ...create, template: id }, directory)),
      );

      byId.forEach((refused, at) => {
        expect(refused.problem).toBe("usage");
        expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
          `Unknown template "${partIds[at] ?? ""}". Known: service, rust-service, fullstack, rust-fullstack, rust-fullstack-single. A template of your own is given as its directory, written as a path: --template ./my-template.`,
        ]);
      });

      // Copied out and given as a path, as a template of somebody's own is.
      await Promise.all(
        kept.map((base, at) =>
          cp(base.root, join(directory, "parts", String(at)), { recursive: true }),
        ),
      );

      const byPath = await Promise.all(
        kept.map((_, at) =>
          executeCreate("shop", { ...create, template: `./parts/${at}` }, directory),
        ),
      );

      byPath.forEach((refused, at) => {
        expect(refused.problem).toBe("usage");
        expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
          `"./parts/${at}" has no formation.template.json, so it is not a template. That file says what the template is called and what stack its projects start with.`,
        ]);
      });
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  it("is refused, with nothing made, where the directory is not a template", () =>
    inDirectory(async (directory) => {
      await mkdir(join(directory, "empty"));

      const missing = await executeCreate("shop", { ...create, template: "./nowhere" }, directory);
      const empty = await executeCreate("shop", { ...create, template: "./empty" }, directory);

      expect([missing.problem, empty.problem]).toEqual(["usage", "usage"]);
      expect([codes(missing), codes(empty)]).toEqual([
        ["project/template-invalid"],
        ["project/template-invalid"],
      ]);
      expect(errors(missing)[0]?.message).toContain('There is no directory at "./nowhere"');
      expect(errors(empty)[0]?.message).toContain("has no formation.template.json");
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  it("may not ship a file formation writes itself in the project", () =>
    inDirectory(async (directory) => {
      const template = await copied(directory, "service");

      await writeFile(join(template, "base", "formation.config.json"), "{}\n");
      await writeFile(join(template, "base", "src", "app.ts"), "export const app = 1;\n");
      // A leading underscore stands for the dot, here as in `_gitignore`.
      await mkdir(join(template, "base", "_formation"));
      await writeFile(join(template, "base", "_formation", "manifest.json"), "{}\n");

      const refused = await executeCreate(
        "shop",
        { ...create, template: "./templates/service" },
        directory,
      );

      expect(refused.problem).toBe("usage");
      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        'The ./templates/service template holds ".formation/manifest.json", which formation writes itself in a project created from it (its own record of what it generated). Take the file out of the template.',
        'The ./templates/service template holds "formation.config.json", which formation writes itself in a project created from it (from the template\'s manifest). Take the file out of the template.',
        'The ./templates/service template holds "src/app.ts", which formation writes itself in a project created from it (from the template\'s schemas). Take the file out of the template.',
      ]);
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  it("runs nothing of the template: a schema that is a module is refused unread", () =>
    inDirectory(async (directory) => {
      const marker = join(directory, "ran.txt");

      await written(directory, {
        [TEMPLATE_FILE]: manifest({
          server: { api: "hono", out: "src/resources" },
          resources: [{ schema: "schemas/task.ts" }],
        }),
        "base/schemas/task.ts": `import { writeFileSync } from "node:fs";\nimport { z } from "zod";\n\nwriteFileSync(${JSON.stringify(marker)}, "ran");\n\nexport const schema = z.object({ id: z.string() });\n`,
      });

      const refused = await executeCreate("shop", { ...create, template: "./mine" }, directory);

      expect(refused.problem).toBe("usage");
      expect(errors(refused)[0]?.message).toContain('"schemas/task.ts" is not a document');
      expect(await exists(marker)).toBe(false);
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  it("reads nothing through a link in the template", () =>
    inDirectory(async (directory) => {
      const template = await copied(directory, "service");

      await mkdir(join(directory, "private"));
      await writeFile(join(directory, "private", "key.txt"), "a secret\n");
      // A junction on Windows, which needs no privilege to make. Elsewhere the
      // type is ignored and this is a symbolic link.
      await symlink(join(directory, "private"), join(template, "base", "notes"), "junction");

      const refused = await executeCreate(
        "shop",
        { ...create, template: "./templates/service" },
        directory,
      );

      expect(refused.problem).toBe("usage");
      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        '"base/notes" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.',
      ]);
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  it("is told what is wrong with a stack nothing can be generated for", () =>
    inDirectory(async (directory) => {
      await written(directory, {
        [TEMPLATE_FILE]: manifest({ server: { api: "koa", out: "src/resources" }, resources: [] }),
        "base/README.md": "# {{name}}\n",
      });

      const refused = await executeCreate("shop", { ...create, template: "./mine" }, directory);

      // The template's author's to fix, and not a fault of formation's to report.
      expect(refused.problem).toBe("usage");
      expect(codes(refused)).toEqual(["project/template-invalid", "project/config-invalid"]);
      expect(errors(refused)[0]?.message).toBe(
        "Nothing can be generated from the ./mine template as it stands. What follows is said of the config in its manifest and the schemas in its base.",
      );
      expect(errors(refused)[1]?.message).toContain("koa");
    }));

  it("is told to do next only what the project it made can do", () =>
    inDirectory(async (directory) => {
      const config = { server: { api: "hono", out: "src/resources" }, resources: [] };

      await written(directory, {
        [TEMPLATE_FILE]: manifest(config),
        "base/README.md": "# {{name}}\n",
      });

      const bare = await executeCreate("bare", { ...create, template: "./mine" }, directory);

      await writeFile(
        join(directory, "mine", "base", "package.json"),
        '{ "name": "{{name}}", "scripts": { "test": "vitest run" } }\n',
      );

      const packaged = await executeCreate(
        "packaged",
        { ...create, template: "./mine" },
        directory,
      );

      expect(errors(bare)).toEqual([]);
      expect(bare.stack).toContain("Mine template");
      expect(bare.next).toEqual(["cd bare"]);
      expect(await readFile(join(directory, "bare", "README.md"), "utf8")).toContain("# bare");
      expect(errors(packaged)).toEqual([]);
      expect(packaged.next).toEqual(["cd packaged", "npm install"]);
    }));
});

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
      expect(synced.diagnostics[0]?.path).toEqual(["server"]);
      expect(synced.diagnostics[0]?.message).toContain('Unknown API framework "koa"');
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

describe("files a project no longer generates", () => {
  type Config = { server: Record<string, unknown>; resources: { schema: string }[] };

  const rewriteConfig = async (
    { root, read }: Project,
    change: (config: Config) => Config,
  ): Promise<void> => {
    const config = JSON.parse((await read("formation.config.json")) ?? "{}") as Config;

    await writeFile(join(root, "formation.config.json"), JSON.stringify(change(config)), "utf8");
  };

  const withProducts = async (project: Project): Promise<void> => {
    await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

    const added = await executeAdd(
      "schemas/product.json",
      { ...run, operations: [], key: "sku" },
      project.root,
    );

    if (!added.ok) throw new Error(JSON.stringify(added.diagnostics));
  };

  const withoutProducts = (config: Config): Config => ({
    ...config,
    resources: config.resources.filter((entry) => entry.schema !== "schemas/product.json"),
  });

  const removed = (result: RunResult): readonly string[] =>
    result.files.filter((file) => file.status === "removed").map((file) => file.path);

  const recorded = async (project: Project): Promise<readonly string[]> =>
    Object.keys(
      (
        JSON.parse((await project.read(".formation/manifest.json")) ?? "{}") as {
          files: Record<string, string>;
        }
      ).files,
    );

  it("removes a resource's folder when the resource leaves the config", () =>
    inProject(async (project) => {
      await withProducts(project);
      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      // The folder stayed, compiled and never regenerated again, its entries
      // stayed in the manifest, and the run printed three unrelated files.
      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual(
        expect.arrayContaining([
          "src/resources/products/model.ts",
          "src/resources/products/routes.ts",
          "src/resources/products/table.sql",
          "src/resources/products/index.ts",
        ]),
      );
      expect(await readdir(join(project.root, "src/resources"))).toEqual(["tasks"]);
      expect((await recorded(project)).filter((key) => key.includes("products/"))).toEqual([]);
      expect(await project.read("src/app.ts")).not.toContain("products");
    }));

  it("never removes a migration, not even the one that created the table", () =>
    inProject(async (project) => {
      await withProducts(project);
      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      // A migration is history. The run writes the one that drops the table,
      // and the one that created it stays exactly where it is.
      expect(removed(synced).filter((path) => path.startsWith("migrations/"))).toEqual([]);
      expect(await readdir(join(project.root, "migrations"))).toEqual([
        "0001_create_tasks.sql",
        "0002_create_products.sql",
        "0003_drop_products.sql",
        "snapshot.json",
      ]);
    }));

  it("leaves a file somebody edited, and warns about it", () =>
    inProject(async (project) => {
      await withProducts(project);
      await writeFile(
        join(project.root, "src/resources/products/routes.ts"),
        "// mine now\n",
        "utf8",
      );
      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(await project.read("src/resources/products/routes.ts")).toBe("// mine now\n");
      expect(await readdir(join(project.root, "src/resources/products"))).toEqual(["routes.ts"]);
      expect(
        synced.diagnostics.find((diagnostic) => diagnostic.code === "run/left-in-place"),
      ).toMatchObject({ severity: "warning" });
    }));

  it("reports what a dry run would remove, and removes nothing", () =>
    inProject(async (project) => {
      await withProducts(project);
      await rewriteConfig(project, withoutProducts);

      const planned = await executeSync({ ...run, dryRun: true }, project.root);

      expect(removed(planned)).toContain("src/resources/products/model.ts");
      expect(await project.read("src/resources/products/model.ts")).toBeDefined();
      expect(await readdir(join(project.root, "migrations"))).not.toContain(
        "0003_drop_products.sql",
      );
    }));

  it("removes the files of a storage the config no longer asks for", () =>
    inProject(async (project) => {
      await rewriteConfig(project, (config) => {
        const { db: _db, migrations: _migrations, ...server } = config.server;

        return { ...config, server };
      });

      const synced = await executeSync(run, project.root);

      // These two went stale: after the next schema change the repository no
      // longer fitted the regenerated model, and the project stopped compiling.
      expect(removed(synced)).toEqual([
        "src/resources/tasks/table.sql",
        "src/resources/tasks/repository.postgres.ts",
      ]);
      // The migrations directory is not the run's to clear, asked for or not.
      expect(await readdir(join(project.root, "migrations"))).toEqual([
        "0001_create_tasks.sql",
        "snapshot.json",
      ]);
    }));

  it("leaves the template's own files alone, wherever the resources are generated", () =>
    inDirectory(async (directory) => {
      await executeCreate("app", create, directory);

      const project: Project = {
        root: join(directory, "app"),
        read: (path) => readFile(join(directory, "app", path), "utf8").catch(() => undefined),
      };

      // `out` moved to where the entry point, the database module and every
      // other file of the template is: all of them recorded in the manifest,
      // all inside the output directory, none produced by a sync.
      await rewriteConfig(project, (config) => ({
        ...config,
        server: { ...config.server, out: "src" },
      }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      // What goes is what the config generated at the old place, and nothing else.
      expect(removed(synced).filter((path) => !path.startsWith("src/resources/tasks/"))).toEqual(
        [],
      );
      expect(removed(synced)).toContain("src/resources/tasks/model.ts");
      expect(await project.read("src/server.ts")).toBeDefined();
      expect(await project.read("src/database.ts")).toBeDefined();
      expect(await project.read("src/tasks/model.ts")).toBeDefined();
    }));

  /** What a run said of files it stopped generating and did not remove, at one severity. */
  const left = (result: RunResult, severity: string): readonly string[] =>
    result.diagnostics
      .filter(
        (diagnostic) => diagnostic.code === "run/left-in-place" && diagnostic.severity === severity,
      )
      .map((diagnostic) => diagnostic.message);

  /**
   * Whether the disk the project is on takes two cases of a name for one
   * file. Asked of the project's own `src`, and not of the platform: a macOS
   * volume is of either kind, and so is a Windows directory.
   */
  const foldsCase = (project: Project): Promise<boolean> =>
    access(join(project.root, "SRC")).then(
      () => true,
      () => false,
    );

  const withServer =
    (change: Record<string, unknown>) =>
    (config: Config): Config => ({ ...config, server: { ...config.server, ...change } });

  it('hands the module that mounts the resources to the project when "app" is taken out of "server"', () =>
    inProject(async (project) => {
      const module = await project.read("src/app.ts");

      await rewriteConfig(project, (config) => {
        const { app: _app, ...server } = config.server;

        return { ...config, server };
      });

      const synced = await executeSync(run, project.root);

      // Taking the key out says the project mounts its resources itself from
      // here on, and the generated module is what that starts from. Removed,
      // it left an entry point importing a file that was gone.
      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual([]);
      expect(await project.read("src/app.ts")).toBe(module);
      expect(left(synced, "warning")).toEqual([]);
      expect(left(synced, "info")).toHaveLength(1);
      expect(left(synced, "info")[0]).toContain("src/app.ts");
      expect(left(synced, "info")[0]).toContain('"app" was taken out of "server"');
      expect(await recorded(project)).not.toContain("src/app.ts");

      // Said once. After that it is a file the project wrote.
      const again = await executeSync(run, project.root);

      expect(again.ok).toBe(true);
      expect(left(again, "info")).toEqual([]);
      expect(await project.read("src/app.ts")).toBe(module);
    }));

  it('removes the old module when "app" under "server" names another file, and writes that one', () =>
    inProject(async (project) => {
      await rewriteConfig(project, withServer({ app: "src/http/app.ts" }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual(["src/app.ts"]);
      expect(left(synced, "info")).toEqual([]);
      expect(await project.read("src/app.ts")).toBeUndefined();
      expect(await project.read("src/http/app.ts")).toBeDefined();
    }));

  it('removes nothing when "out" changes only in case, on a disk where that is the same directory', () =>
    inProject(async (project) => {
      const folds = await foldsCase(project);
      const before = await readdir(join(project.root, "src/resources/tasks"));

      await rewriteConfig(project, withServer({ out: "src/Resources" }));

      const synced = await executeSync(run, project.root);

      // The run reported each file as unchanged under the new spelling, and
      // removed it under the old: the same files, and then the directory.
      expect(synced.ok).toBe(true);
      expect([...removed(synced)].sort()).toEqual(
        folds ? [] : before.map((file) => `src/resources/tasks/${file}`).sort(),
      );
      expect(left(synced, "warning")).toEqual([]);
      expect(await readdir(join(project.root, "src/Resources/tasks"))).toEqual(before);
      expect(await project.read("src/Resources/tasks/model.ts")).toBeDefined();
      // On record under the spelling the config uses, and under no other.
      expect((await recorded(project)).filter((key) => key.startsWith("src/resources/"))).toEqual(
        [],
      );
      expect(await recorded(project)).toContain("src/Resources/tasks/model.ts");
      expect(removed(await executeSync(run, project.root))).toEqual([]);
      expect(await readdir(join(project.root, "src/Resources/tasks"))).toEqual(before);
    }));

  it('removes nothing when "app" changes only in case, on a disk where that is the same file', () =>
    inProject(async (project) => {
      const folds = await foldsCase(project);
      const module = await project.read("src/app.ts");

      await rewriteConfig(project, withServer({ app: "src/App.ts" }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual(folds ? [] : ["src/app.ts"]);
      expect(await project.read("src/App.ts")).toBe(module);
      expect(await recorded(project)).toContain("src/App.ts");
      expect(await recorded(project)).not.toContain("src/app.ts");
    }));

  it('leaves what an "out" outside the project wrote when it moves, and says where and how much', () =>
    inProject(async (project) => {
      await rewriteConfig(project, withServer({ out: "../shared-out" }));

      const first = await executeSync(run, project.root);
      const written = await readdir(join(project.root, "../shared-out/tasks"));

      await rewriteConfig(project, withServer({ out: "../shared-two" }));

      const synced = await executeSync(run, project.root);

      expect(first.ok && synced.ok).toBe(true);
      // Nothing outside the project is removed. It was not said either: the
      // old directory stayed full, left the record, and no run spoke of it.
      expect(removed(synced)).toEqual([]);
      expect(await readdir(join(project.root, "../shared-out/tasks"))).toEqual(written);
      expect(left(synced, "warning")).toHaveLength(1);
      expect(left(synced, "warning")[0]).toContain(`${written.length} files in ../shared-out`);
      expect(left(synced, "warning")[0]).toContain("outside this project");
      expect((await recorded(project)).filter((key) => key.startsWith("../shared-out"))).toEqual(
        [],
      );
      expect(left(await executeSync(run, project.root), "warning")).toEqual([]);
    }));

  it('removes a resource from an "out" outside the project that the config still names', () =>
    inProject(async (project) => {
      await rewriteConfig(project, withServer({ out: "../shared-out" }));
      await executeSync(run, project.root);
      await withProducts(project);
      // Beside the generated folders, and nothing a run wrote.
      await writeFile(join(project.root, "../shared-out/CANARY.txt"), "theirs\n", "utf8");
      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      // Where the config says its generated files are, a resource taken out
      // of it loses them, in the project or beside it.
      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual(
        expect.arrayContaining([
          "../shared-out/products/model.ts",
          "../shared-out/products/routes.ts",
        ]),
      );
      expect(removed(synced).filter((path) => !path.startsWith("../shared-out/products/"))).toEqual(
        [],
      );
      expect(left(synced, "warning")).toEqual([]);
      expect(await readdir(join(project.root, "../shared-out"))).toEqual(["CANARY.txt", "tasks"]);
    }));

  it('removes a resource from an "out" that is a link, as it writes through it', (context) =>
    inProject(async (project) => {
      const target = join(project.root, "../pkg-gen");

      await mkdir(target);

      // A junction on Windows, which needs no privilege to make. Elsewhere the
      // type is ignored and this is a symbolic link.
      const made = await symlink(target, join(project.root, "gen"), "junction").then(
        () => true,
        () => false,
      );

      if (!made)
        return context.skip("this environment cannot create a junction or a symbolic link");

      await rewriteConfig(project, withServer({ out: "gen" }));

      const first = await executeSync(run, project.root);

      await withProducts(project);
      // Beside the generated folders where they really are.
      await writeFile(join(target, "CANARY.txt"), "theirs\n", "utf8");

      const written = await readdir(join(target, "products"));

      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      // The run wrote through the link and then would not remove through
      // it: every file left, said to be behind a link, and dropped from the
      // record so that no later run removed it either.
      expect(first.ok && synced.ok).toBe(true);
      expect([...removed(synced)].sort()).toEqual(
        written.map((file) => `gen/products/${file}`).sort(),
      );
      expect(left(synced, "warning")).toEqual([]);
      expect(await readdir(target)).toEqual(["CANARY.txt", "tasks"]);
      expect(await readFile(join(target, "CANARY.txt"), "utf8")).toBe("theirs\n");
      expect((await recorded(project)).filter((key) => key.includes("products/"))).toEqual([]);
    }));

  it('removes a resource from an "out" that is the directory above the project, and nothing else there', () =>
    inProject(async (project) => {
      await rewriteConfig(project, withServer({ out: ".." }));

      const first = await executeSync(run, project.root);

      await withProducts(project);
      // Beside the generated folders, and nothing a run wrote.
      await writeFile(join(project.root, "../CANARY.txt"), "theirs\n", "utf8");
      await mkdir(join(project.root, "../theirs"));
      await writeFile(join(project.root, "../theirs/model.ts"), "export {};\n", "utf8");

      const written = await readdir(join(project.root, "../products"));

      await rewriteConfig(project, withoutProducts);

      const synced = await executeSync(run, project.root);

      // `..` was read as no directory a config could name: nothing was
      // removed there, and the warning said the config did not name it.
      expect(first.ok && synced.ok).toBe(true);
      expect([...removed(synced)].sort()).toEqual(
        written.map((file) => `../products/${file}`).sort(),
      );
      expect(left(synced, "warning")).toEqual([]);
      // Sorted here: a disk that folds case lists `app` before `CANARY.txt`.
      expect([...(await readdir(join(project.root, "..")))].sort()).toEqual([
        "CANARY.txt",
        "app",
        "tasks",
        "theirs",
      ]);
      expect(await project.read("../theirs/model.ts")).toBe("export {};\n");
      expect(await project.read("src/server.ts")).toBeDefined();
    }));

  it("says one true thing of files a record from an earlier version cannot place, and leaves them", () =>
    inProject(async (project) => {
      const manifestPath = join(project.root, ".formation/manifest.json");

      // A project with no "app" under "server", as an earlier version left
      // it: a record of which files came from the config, and nothing of
      // which directory or which module the config named.
      await rewriteConfig(project, (config) => {
        const { app: _app, ...server } = config.server;

        return { ...config, server };
      });
      await executeSync(run, project.root);

      const {
        named: _named,
        folders: _folders,
        ...earlier
      } = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;

      await writeFile(manifestPath, JSON.stringify(earlier), "utf8");

      const before = await readdir(join(project.root, "src/resources/tasks"));

      await rewriteConfig(project, withServer({ out: "src/api" }));

      const synced = await executeSync(run, project.root);
      const [warning, ...others] = left(synced, "warning");

      // Eleven notes, each saying of a resource's file that "app" was taken
      // out of "server" and the module left in place. The outcome is the
      // earlier version's, which left these files too. What is said is true.
      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual([]);
      expect(left(synced, "info")).toEqual([]);
      expect(others).toEqual([]);
      expect(warning).toContain(
        `formation no longer generates ${before.length} files that this run leaves where they are: `,
      );
      expect(warning).toContain(` and ${before.length - 5} more. `);
      expect(warning).toContain(
        "was written by a version of formation that did not note which file was the app module",
      );
      expect(warning).toContain("the project's to keep or to delete");
      expect(warning).not.toContain("was taken out of");
      expect(await readdir(join(project.root, "src/resources/tasks"))).toEqual(before);
      expect(await readdir(join(project.root, "src/api/tasks"))).toEqual(before);

      // The record is brought up to date by that run, and it is not said again.
      expect(JSON.parse(await readFile(manifestPath, "utf8"))).toMatchObject({
        named: {},
        folders: ["src/api"],
      });
      expect(left(await executeSync(run, project.root), "warning")).toEqual([]);
    }));

  it.each([false, true])(
    'keeps every migration when "migrations" is taken out of the config (forced: %s)',
    (force) =>
      inProject(async (project) => {
        await withProducts(project);

        const names = await readdir(join(project.root, "migrations"));
        const kept = (): Promise<readonly (string | undefined)[]> =>
          Promise.all(names.map((name) => project.read(`migrations/${name}`)));
        const before = await kept();

        await rewriteConfig(project, (config) => {
          const { migrations: _migrations, ...server } = config.server;

          return { ...config, server };
        });

        const synced = await executeSync({ ...run, force }, project.root);

        // A migration is history, whether or not the config still says
        // where history is kept: none was ever on the list of files a run
        // answers for, so none is one this run "stopped producing".
        expect(synced.ok).toBe(true);
        expect(removed(synced)).toEqual([]);
        expect(await readdir(join(project.root, "migrations"))).toEqual(names);
        expect(await kept()).toEqual(before);
        expect(removed(await executeSync({ ...run, force }, project.root))).toEqual([]);
        expect(await kept()).toEqual(before);
      }),
  );

  it("believes a manifest no further when the run is confined to the project's directory", () =>
    inProject(async (project) => {
      const canary = join(project.root, "../CANARY.txt");
      const manifest = JSON.parse((await project.read(".formation/manifest.json")) ?? "{}") as {
        files: Record<string, string>;
        fromConfig: string[];
      };
      const key = "src/../../CANARY.txt";

      await writeFile(canary, "theirs\n", "utf8");
      // An entry no run wrote, with the true hash of a file outside the project.
      await writeFile(
        join(project.root, ".formation/manifest.json"),
        JSON.stringify({
          ...manifest,
          files: { ...manifest.files, [key]: hashOf("theirs\n") },
          fromConfig: [...manifest.fromConfig, key],
        }),
        "utf8",
      );

      const synced = await executeSync(run, project.root, project.root);

      expect(synced.ok).toBe(true);
      expect(removed(synced)).toEqual([]);
      expect(await readFile(canary, "utf8")).toBe("theirs\n");
      expect(left(synced, "warning")).toHaveLength(1);
      expect(left(synced, "warning")[0]).toContain(JSON.stringify(key));
      expect(left(synced, "warning")[0]).toContain("edited or merged by hand");
      // And a person at a terminal, who confines nothing, gets the same.
      expect(await recorded(project)).not.toContain(key);
    }));
});

describe("adding a resource", () => {
  const add = { ...run, operations: [] };

  it("refuses a path that hides a character, as the config it would be written into is refused", () =>
    inProject(async ({ root, read }) => {
      // It used to be added without a word, and the next sync refused the
      // config that add had just written.
      const hidden = `schemas/pro${String.fromCodePoint(0x200b)}duct.json`;
      const before = await read("formation.config.json");

      await copyFile(fixture("product.json"), join(root, hidden));

      const added = await executeAdd(hidden, { ...add, key: "sku" }, root);

      expect(added.ok).toBe(false);
      expect(errors(added).map((entry) => `${entry.code}: ${entry.message.slice(0, 96)}`)).toEqual([
        'project/config-invalid: "resources.1.schema" in the config file, "schemas/pro<U+200B>duct.json", holds a character that ',
      ]);
      expect(await read("formation.config.json")).toBe(before);
      expect(added.files).toEqual([]);
    }));

  it("saves it in the config, generates its folder and mounts it in the app", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);

      expect(added.ok).toBe(true);
      expect(paths(added)[0]).toBe("formation.config.json");
      expect(JSON.parse((await read("formation.config.json")) ?? "{}")).toMatchObject({
        resources: [
          { schema: "schemas/task.json" },
          { schema: "schemas/product.json", key: "sku" },
        ],
      });
      expect(await read("src/resources/products/table.sql")).toContain('create table "products"');
      expect(await read("src/app.ts")).toContain(
        'app.route("/products", createProductRoutes(repositories.products, audit));',
      );
      // The resource that was already there is not rewritten.
      expect(
        added.files
          .filter((file) => file.path.startsWith("src/resources/tasks/"))
          .map((file) => file.status),
      ).toEqual(expect.arrayContaining(["unchanged"]));
    }));

  it("mounts a resource that cannot be listed, and says in the app that it cannot", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...add, key: "sku", operations: ["read", "create"] },
        root,
      );
      const app = (await read("src/app.ts")) ?? "";

      // Mounted, and no GET at its own path. The project's tests ask every
      // listed resource for a page, so the app has to say which those are:
      // read off `resources`, this one answered 404 and two tests failed.
      expect(added.ok).toBe(true);
      expect(app).toContain('export const resources = ["tasks", "products"] as const;');
      expect(app).toContain(
        'export const listable: readonly (typeof resources)[number][] = ["tasks"];',
      );
    }));

  it("leaves the config alone when the schema cannot be generated from", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const before = await read("formation.config.json");
      const added = await executeAdd("schemas/product.json", { ...add, key: "barcode" }, root);

      expect(added.ok).toBe(false);
      expect(added.problem).toBe("input");
      expect(await read("formation.config.json")).toBe(before);
    }));

  it("changes a resource's options when it is added again, instead of adding it twice", () =>
    inProject(async ({ root, read }) => {
      const added = await executeAdd(
        "schemas/task.json",
        { ...add, operations: ["list", "read"] },
        root,
      );
      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: unknown[];
      };

      expect(added.ok).toBe(true);
      expect(config.resources).toEqual([
        { schema: "schemas/task.json", operations: ["list", "read"] },
      ]);
    }));

  it("keeps the $schema key an editor put in the config", () =>
    inProject(async ({ root, read }) => {
      const address = "https://example.com/formation.config.schema.json";
      const before = JSON.parse((await read("formation.config.json")) ?? "{}") as object;

      await writeFile(
        join(root, "formation.config.json"),
        // Over the one the template wrote: a project may point its editor
        // somewhere else, and that is the one that has to be kept.
        `${JSON.stringify({ ...before, $schema: address }, null, 2)}\n`,
        "utf8",
      );
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);
      const after = JSON.parse((await read("formation.config.json")) ?? "{}") as Readonly<
        Record<string, unknown>
      >;

      // The parser took the key and the writer did not write it, so the first
      // `add` removed it from the file.
      expect(added.ok).toBe(true);
      expect(Object.keys(after)).toEqual(["$schema", "server", "resources"]);
      expect(after["$schema"]).toBe(address);
      expect(after["resources"]).toHaveLength(2);
    }));

  it("refuses two plurals that are two folders and one table", () =>
    inProject(async ({ root }) => {
      // The Kelvin sign, which is a "k" once it is in lower case: to the folders
      // "eys", and to the table "keys".
      await writeFile(
        join(root, "schemas", "lock.json"),
        JSON.stringify({
          title: "Lock",
          type: "object",
          properties: { label: { type: "string" } },
        }),
      );
      await writeFile(
        join(root, "schemas", "key.json"),
        JSON.stringify({
          title: "Opener",
          type: "object",
          properties: { label: { type: "string" } },
        }),
      );
      const first = await executeAdd("schemas/key.json", { ...add, plural: "Keys" }, root);
      const second = await executeAdd("schemas/lock.json", { ...add, plural: "\u212Aeys" }, root);

      expect(first.ok).toBe(true);
      expect(second.ok).toBe(false);
      expect(second.diagnostics.map((entry) => entry.message).join(" ")).toContain(
        'kept in the table "keys"',
      );
    }));

  it("refuses two resources that would share a folder and a path", () =>
    inProject(async ({ root }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const added = await executeAdd("schemas/product.json", { ...add, plural: "Tasks" }, root);
      const message = errors(added)
        .map((diagnostic) => diagnostic.message)
        .join(" ");

      expect(added.ok).toBe(false);
      expect(added.problem).toBe("usage");
      expect(errors(added).map((diagnostic) => diagnostic.path)).toEqual([
        ["resources", "1", "plural"],
      ]);
      expect(message).toContain('the folder "tasks"');
      // It offers what tells two folders apart, and only that. It used to
      // offer a different "name" as well, here where the names already differ,
      // and a different "plural" where only a different name would do.
      expect(message).toContain('Give one a different "plural".');
      expect(message).not.toContain('"name"');
    }));

  it("writes nothing on a dry run, the config included", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));

      const before = await read("formation.config.json");
      const added = await executeAdd(
        "schemas/product.json",
        { ...add, key: "sku", dryRun: true },
        root,
      );

      expect(added.ok).toBe(true);
      expect(added.files[0]).toMatchObject({ path: "formation.config.json", status: "planned" });
      expect(await read("formation.config.json")).toBe(before);
      expect(await read("src/resources/products/table.sql")).toBeUndefined();
    }));

  it("leaves the config alone when a generated file stands in the way", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));
      // The app has to change to mount the new resource, and somebody edited it.
      await writeFile(join(root, "src/app.ts"), "// mine now\n", "utf8");

      const before = await read("formation.config.json");
      const added = await executeAdd("schemas/product.json", { ...add, key: "sku" }, root);

      expect(added.problem).toBe("blocked");
      // A config naming a resource the project has no files for would not compile.
      expect(await read("formation.config.json")).toBe(before);
      expect(await read("src/resources/products/table.sql")).toBeUndefined();
    }));

  it("keeps both resources when two are added at the same moment", () =>
    inProject(async ({ root, read }) => {
      await copyFile(fixture("product.json"), join(root, "schemas/product.json"));
      await copyFile(fixture("library.yaml"), join(root, "schemas/library.yaml"));

      // What an agent's two tool calls in one turn amount to. Each run read
      // the config, the snapshot and the manifest before the other had
      // written them, the second to finish undid the first, and both
      // reported success.
      const added = await Promise.all([
        executeAdd("schemas/product.json", { ...add, key: "sku" }, root),
        executeAdd("schemas/library.yaml", { ...add, select: "Book" }, root),
      ]);

      expect(added.map((result) => result.ok)).toEqual([true, true]);

      const config = JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: { schema: string }[];
      };
      const snapshot = JSON.parse((await read("migrations/snapshot.json")) ?? "{}") as {
        migrations: string[];
        tables: { name: string }[];
      };
      const manifest = JSON.parse((await read(".formation/manifest.json")) ?? "{}") as {
        files: Record<string, string>;
      };

      expect(config.resources.map((entry) => entry.schema).sort()).toEqual([
        "schemas/library.yaml",
        "schemas/product.json",
        "schemas/task.json",
      ]);
      expect(await read("src/app.ts")).toContain('"/products"');
      expect(await read("src/app.ts")).toContain('"/books"');
      expect(snapshot.tables.map((table) => table.name).sort()).toEqual([
        "books",
        "products",
        "tasks",
      ]);
      // One migration each, numbered one after the other: two runs planning
      // from the same snapshot both wrote a 0002.
      expect(snapshot.migrations.map((name) => name.slice(0, 4))).toEqual(["0001", "0002", "0003"]);
      expect((await readdir(join(root, "migrations"))).sort()).toEqual(
        [...snapshot.migrations, "snapshot.json"].sort(),
      );
      // And both resources' files are on record as formation's, so neither
      // is refused as "changed since formation wrote it" the next time.
      expect(Object.keys(manifest.files)).toEqual(
        expect.arrayContaining(["src/resources/products/model.ts", "src/resources/books/model.ts"]),
      );
      // The lock is gone with the runs that held it.
      expect(await readdir(join(root, ".formation"))).toEqual(["manifest.json"]);
    }));
});

describe("adding every resource in a document", () => {
  const add = { ...run, operations: [], all: true };
  const object = (properties: Record<string, unknown>) => ({ type: "object", properties });
  const name = { type: "string", minLength: 1 };
  const shop = {
    openapi: "3.1.0",
    info: { title: "Shop", version: "1" },
    paths: {},
    components: {
      schemas: {
        Status: { type: "string", enum: ["open", "closed"] },
        Pet: object({ name }),
        Pets: { type: "array", items: { $ref: "#/components/schemas/Pet" } },
        Animal: { $ref: "#/components/schemas/Pet" },
        Order: object({ name, status: { $ref: "#/components/schemas/Status" } }),
        Error: object({ message: name }),
      },
    },
  };
  const at = "schemas/shop.json";
  const write = (root: string, document: unknown): Promise<void> =>
    writeFile(join(root, at), JSON.stringify(document), "utf8");
  const entries = async (read: Project["read"]) =>
    (
      JSON.parse((await read("formation.config.json")) ?? "{}") as {
        resources: { schema: string; select?: string; key?: string; access?: unknown }[];
      }
    ).resources.filter((entry) => entry.schema === at);
  const passed = (result: RunResult): readonly string[] =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.code === "project/schema-passed-over")
      .map((diagnostic) => `${diagnostic.severity}: ${diagnostic.message}`);
  const problems = (result: RunResult): string =>
    result.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error")
      .map((diagnostic) => diagnostic.message)
      .join("\n");

  it("adds each that can be one, and says why the rest were not", () =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(true);
      expect(await entries(read)).toEqual([
        { schema: at, select: "Pet" },
        { schema: at, select: "Order" },
      ]);

      const app = await read("src/app.ts");

      expect(app).toContain('"/pets"');
      expect(app).toContain('"/orders"');

      const said = passed(added);

      expect(said).toHaveLength(3);
      expect(said[0]).toMatch(/^info: .*not objects.*"Status", "Pets"\.$/);
      expect(said[1]).toMatch(/^info: .*another name.*"Animal"\.$/);
      expect(said[2]).toMatch(/^warning: "Error" was not added\. A resource cannot be called/);
    }));

  it("writes what adding them one at a time writes", () =>
    inProject((together) =>
      inProject(async (apart) => {
        const single = { ...run, operations: [] };
        const written = async ({ read }: Project): Promise<readonly string[]> =>
          Object.entries(
            (
              JSON.parse((await read(".formation/manifest.json")) ?? "{}") as {
                files: Record<string, string>;
              }
            ).files,
          )
            // All but the migrations: one run writes one, and two runs two.
            .filter(([path]) => !path.startsWith("migrations/"))
            .map(([path, hash]) => `${path} ${hash}`)
            .sort();

        await write(together.root, shop);
        await write(apart.root, shop);
        await executeAdd(at, add, together.root);
        await executeAdd(at, { ...single, select: "Pet" }, apart.root);
        await executeAdd(at, { ...single, select: "Order" }, apart.root);

        const files = await written(together);

        expect(files.some((file) => file.includes("resources/orders/"))).toBe(true);
        expect(files).toEqual(await written(apart));
      }),
    ));

  it("leaves out what it is told to, the thing itself and not what else it is called", () =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const added = await executeAdd(at, { ...add, except: ["Order", "Pet"] }, root);

      expect(added.ok).toBe(true);
      // With `Pet` left out, its other name is no longer a second one.
      expect(await entries(read)).toEqual([{ schema: at, select: "Animal" }]);
    }));

  it("leaves an entry that is there as it is, however it selects its schema", () =>
    inProject(async ({ root, read }) => {
      const pointer = "#/components/schemas/Pet";

      await write(root, shop);
      await executeAdd(at, { ...run, operations: ["list"], select: pointer }, root);

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(true);
      expect(await entries(read)).toEqual([
        { schema: at, select: pointer, operations: ["list"] },
        { schema: at, select: "Order" },
      ]);
      expect(passed(added)[0]).toBe('info: "Pet" is in the config already, and was left as it is.');

      // And again, with nothing new to add: a sync, and no failure.
      const config = await read("formation.config.json");
      const again = await executeAdd(at, add, root);

      expect(again.ok).toBe(true);
      expect(await read("formation.config.json")).toBe(config);
    }));

  it("reads a schema with definitions as itself and each of them", () =>
    inProject(async ({ root, read }) => {
      await write(root, { title: "Owner", ...object({ name }), $defs: { Pet: object({ name }) } });

      expect((await executeAdd(at, add, root)).ok).toBe(true);
      expect(await entries(read)).toEqual([{ schema: at }, { schema: at, select: "Pet" }]);
    }));

  it.each([
    ["flags about one schema", { name: "X", select: "Pet" }, "--select, --name are about one"],
    ["a name the document does not have", { except: ["Pett"] }, '--except names "Pett"'],
    ["an operation there is none of", { operations: ["fly"] }, 'Unknown operation "fly"'],
    ["--except by itself", { all: false, except: ["Pet"] }, "--all was not given"],
  ])("refuses %s, and writes nothing", (_, options, message) =>
    inProject(async ({ root, read }) => {
      await write(root, shop);

      const before = await read("formation.config.json");
      const added = await executeAdd(at, { ...add, ...options }, root);

      expect([added.ok, added.problem]).toEqual([false, "usage"]);
      expect(problems(added)).toContain(message);
      expect(await read("formation.config.json")).toBe(before);
    }),
  );

  it("refuses a document with nothing in it for a resource, and a Zod module", () =>
    inProject(async ({ root }) => {
      await write(root, { $defs: { Status: shop.components.schemas.Status } });
      expect(problems(await executeAdd(at, add, root))).toContain("None of the document's schemas");

      await writeFile(join(root, "schemas/pet.ts"), "export {};\n", "utf8");
      expect(problems(await executeAdd("schemas/pet.ts", add, root))).toContain("with --export");
    }));

  it("refuses two that cannot stand side by side, and says how to part them", () =>
    inProject(async ({ root, read }) => {
      const before = await read("formation.config.json");

      await write(root, { $defs: { Pet: object({ name }), pet: object({ name }) } });

      const added = await executeAdd(at, add, root);

      expect(added.ok).toBe(false);
      expect(problems(added)).toContain('both named "Pet"');
      expect(passed(added)[0]).toContain("--except");
      expect(await read("formation.config.json")).toBe(before);
    }));

  it("does not open a document outside the directory it is confined to", () =>
    inProject(async ({ root }) => {
      await writeFile(join(root, "../shop.json"), JSON.stringify(shop), "utf8");

      const added = await executeAdd("../shop.json", { ...add, except: ["Pett"] }, root, root);

      expect(added.ok).toBe(false);
      // Not the refusal of "Pett", which takes having read it.
      expect(problems(added)).not.toContain("Pett");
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

describe("what a project writes for a browser", () => {
  type Config = Readonly<{
    server: Readonly<Record<string, unknown>>;
    resources: readonly Readonly<Record<string, unknown>>[];
  }>;

  /**
   * The project's config with a `web` section, and whatever else a test changes
   * about it, written back.
   */
  const withWeb = async (
    project: Project,
    web: unknown,
    change: (config: Config) => Config = (config) => config,
  ): Promise<void> => {
    const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Config;

    await writeFile(
      join(project.root, "formation.config.json"),
      JSON.stringify({ ...change(config), web }),
      "utf8",
    );
  };

  const limitedTo =
    (operations: readonly string[]) =>
    (config: Config): Config => ({
      ...config,
      resources: config.resources.map((entry) => ({ ...entry, operations })),
    });

  const FORM = "src/resources/tasks/TaskForm/TaskForm.tsx";
  const TABLE = "src/resources/tasks/TaskListTable.tsx";
  const PAGE = "src/resources/tasks/TaskListPage.tsx";
  const HOOK = "src/resources/tasks/useTaskListPage.ts";

  /** Where each problem is and what it says, for a run that was refused. */
  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [(diagnostic.path ?? []).join("."), diagnostic.message]);

  it("writes nothing for one where the config has no such section", () =>
    inProject(async ({ root }) => {
      const synced = await executeSync(run, root);

      expect(paths(synced).filter((path) => path.endsWith(".tsx"))).toEqual([]);
      expect(synced.next).toBeUndefined();
    }));

  it("writes each resource's form, its table and the page around them", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toEqual(expect.arrayContaining([FORM, TABLE, PAGE, HOOK]));
      expect(synced.stack).toContain("zustand + mui + page");
      // The page is the resource's own: it opens the form that was written
      // beside it, through the client that was.
      expect(await project.read(HOOK)).toContain('from "./TaskForm"');
      expect(await project.read(HOOK)).toContain('from "./client"');
      // MUI is installed, not copied in: there is nothing to add.
      expect(synced.next).toBeUndefined();
    }));

  it("writes the table and no page where a table is what was asked for", () =>
    inProject(async (project) => {
      await withWeb(project, { ui: "mui", list: "table" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain(TABLE);
      expect(paths(synced)).not.toContain(PAGE);
      expect(paths(synced)).not.toContain(FORM);
    }));

  it("writes the form alone where nothing is asked to list", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "react-hook-form", ui: "mui" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(paths(synced)).toContain(FORM);
      expect(paths(synced)).not.toContain(TABLE);
    }));

  it("gives a resource that takes no writes a page and no form, and has nothing to say about it", () =>
    inProject(async (project) => {
      await withWeb(
        project,
        { state: "zustand", ui: "mui", list: "page" },
        limitedTo(["list", "read"]),
      );

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      // Not a warning either: nothing was left out that the resource could use.
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toContain(PAGE);
      expect(paths(synced)).not.toContain(FORM);
      expect(await project.read(HOOK)).not.toContain("TaskForm");
    }));

  it("gives a resource that cannot be listed its form and no table", () =>
    inProject(async (project) => {
      await withWeb(
        project,
        { state: "zustand", ui: "mui", list: "page" },
        limitedTo(["create", "read"]),
      );

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics).toEqual([]);
      expect(paths(synced)).toContain(FORM);
      expect(paths(synced)).not.toContain(TABLE);
      expect(paths(synced)).not.toContain(PAGE);
    }));

  it("says how to get the buttons a page with no form is written without, in the config's words", () =>
    inProject(async (project) => {
      await withWeb(project, { ui: "mui", list: "page" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual(["warning"]);
      expect(synced.diagnostics[0]?.message).toContain(
        'Set "state" under "web" in formation.config.json as well to have them.',
      );
      // Flags are how `formation resource` is told, and nothing here was.
      expect(synced.diagnostics[0]?.message).not.toContain("--state");
    }));

  it("writes them for a resource that is added, and keeps the section", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );

      expect(added.ok).toBe(true);
      expect(paths(added)).toEqual(
        expect.arrayContaining([
          "src/resources/products/ProductListPage.tsx",
          "src/resources/products/ProductForm/ProductForm.tsx",
        ]),
      );
      expect(JSON.parse((await project.read("formation.config.json")) ?? "{}")).toMatchObject({
        web: { state: "zustand", ui: "mui", list: "page" },
      });
    }));

  it("takes them away again when the section is", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await executeSync(run, project.root);
      await withWeb(project, undefined);

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(await project.read(PAGE)).toBeUndefined();
      expect(await project.read(FORM)).toBeUndefined();
      // And nothing of the server's with them.
      expect(await project.read("src/resources/tasks/routes.ts")).toBeDefined();
    }));

  it("names the components a copy-in kit still has to add, each once, for the whole project", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "shadcn", list: "page" });
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));
      await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );

      const synced = await executeSync(run, project.root);
      const command = synced.next?.[0] ?? "";
      const named = command.split(" ").slice(4);

      expect(synced.next).toHaveLength(1);
      expect(command.startsWith("npx shadcn@latest add ")).toBe(true);
      expect(named).toEqual(expect.arrayContaining(["button", "dialog", "table"]));
      // Two resources, two forms, one button.
      expect(named).toEqual([...new Set(named)].sort());
    }));

  it("imports a copy-in kit's components from where the project says it keeps them", () =>
    inProject(async (project) => {
      await writeFile(
        join(project.root, "components.json"),
        JSON.stringify({ aliases: { ui: "~/kit" } }),
        "utf8",
      );
      await withWeb(project, { ui: "shadcn", list: "table" });

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(await project.read(TABLE)).toContain('from "~/kit/table"');
    }));

  it("writes a page with a sentence for each way the routes can turn a caller away, and no other", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const project: Project = {
        root,
        read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      };

      await executeCreate("app", { ...create, auth: "oidc" }, directory);
      // As created: anyone signed in may read and write.
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });

      const signedIn = await executeSync(run, root);
      const hook = (await project.read(HOOK)) ?? "";

      expect(signedIn.ok).toBe(true);
      expect(hook).toContain("unauthenticated:");
      // Nobody who is signed in is refused, so there is nothing to say to one.
      expect(hook).not.toContain("forbidden:");
      // What they sign in with is the project's choice, and the page does not
      // guess at it.
      expect(hook.toLowerCase()).not.toMatch(/token|certificate|password/);

      // Writing kept to a role: now someone signed in can be turned away.
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" }, (config) => ({
        ...config,
        resources: config.resources.map((entry) => ({
          ...entry,
          access: { read: "signed-in", write: ["maintainer"] },
        })),
      }));

      const byRole = await executeSync(run, root);

      expect(byRole.ok).toBe(true);
      expect(await project.read(HOOK)).toContain("forbidden:");
    }));

  it("has no sentence about signing in for routes that ask nothing of a caller", () =>
    inProject(async (project) => {
      await withWeb(project, { state: "zustand", ui: "mui", list: "page" });
      await executeSync(run, project.root);

      expect(await project.read(HOOK)).not.toContain("unauthenticated:");
    }));

  describe("refuses a section that cannot be written, at the key that is wrong", () => {
    const refused = (
      web: unknown,
      change?: (config: Config) => Config,
    ): Promise<readonly (readonly [string, string])[]> =>
      new Promise((resolve, reject) => {
        inProject(async (project) => {
          await withWeb(project, web, change);

          const synced = await executeSync(run, project.root);

          expect(synced.ok).toBe(false);
          expect(synced.problem).toBe("usage");
          // Nothing was written around the refusal.
          expect(await project.read(TABLE)).toBeUndefined();
          resolve(refusals(synced));
        }).catch(reject);
      });

    it("with nothing to draw it by", async () => {
      expect(await refused({ list: "page" })).toEqual([
        [
          "web.ui",
          '"web" needs "ui": what draws each resource\'s components, such as "mui" or "shadcn".',
        ],
      ]);
    });

    it("with nothing to draw", async () => {
      const [[path, message] = ["", ""]] = await refused({ ui: "mui" });

      expect(path).toBe("web");
      expect(message).toContain('says what draws ("ui") and nothing to draw');
    });

    it("with a UI library, a state library or a list there is none of", async () => {
      expect(
        (await refused({ state: "redux", ui: "bootstrap", list: "cards" })).map(
          ([path, message]) => [path, message.split(".")[0]],
        ),
      ).toEqual([
        ["web.ui", 'Unknown UI library "bootstrap"'],
        ["web.list", 'Unknown "list" "cards"'],
      ]);
      // The state library is asked about once the UI library is known: the two
      // are judged together, and one wrong name is not two mistakes.
      expect((await refused({ state: "redux", ui: "mui" })).map(([path]) => path)).toEqual([
        "web.state",
      ]);
    });

    it("with a key it does not know", async () => {
      expect(
        (await refused({ ui: "mui", list: "page", cards: true })).map(([path]) => path),
      ).toEqual(["web.cards"]);
    });

    it("with a list and no client to type its rows", async () => {
      const withoutClient = (config: Config): Config => ({
        ...config,
        server: Object.fromEntries(
          Object.entries(config.server).filter(([key]) => key !== "client"),
        ),
      });
      const [[path, message] = ["", ""]] = await refused(
        { ui: "mui", list: "page" },
        withoutClient,
      );

      expect(path).toBe("web.list");
      expect(message).toContain('set "client" under "server" as well');
    });

    it("with a second folder for it, beside routes that are TypeScript too", async () => {
      // Read, kept in the file and written into by nothing, it would send
      // somebody looking for a client in a folder that was never made.
      expect(
        await refused({ state: "zustand", ui: "mui", list: "page", out: "web/src/resources" }),
      ).toEqual([
        [
          "web.out",
          '"out" under "web" is the directory each resource\'s web side is written in when the project\'s routes are in another language ("axum"). This project\'s routes are TypeScript too ("hono"), and what is written for a browser goes into each resource\'s folder under the server\'s "out" ("src/resources"), beside the routes: leave "out" out of "web".',
        ],
      ]);
    });
  });

  // What a Rust project is refused for a browser. What it is written, once
  // none of these stands in the way, is in `project-web.test.ts`.
  describe("refuses, beside a service written in Rust", () => {
    const WEB = { state: "zustand", ui: "mui", list: "page" };

    /** A Rust project's config changed, synced, and what it was refused for. */
    const refused = (
      change: (config: Config) => Readonly<Record<string, unknown>>,
      within: boolean = false,
    ): Promise<readonly (readonly [string, string])[]> =>
      new Promise((resolve, reject) => {
        inDirectory(async (directory) => {
          const root = join(directory, "app");
          const path = join(root, "formation.config.json");

          await executeCreate("app", { ...create, template: "rust-service" }, directory);
          await writeFile(
            path,
            JSON.stringify(change(JSON.parse(await readFile(path, "utf8")) as Config), null, 2),
            "utf8",
          );

          const synced = await executeSync(run, root, within ? root : undefined);

          expect(synced.ok).toBe(false);
          expect(synced.problem).toBe("usage");
          // Nothing was written around the refusal, in either half.
          expect(await readdir(root)).not.toContain("web");
          expect(await readdir(join(root, "src/resources/tasks"))).not.toContain("client.ts");
          resolve(refusals(synced));
        }).catch(reject);
      });

    const withClient = (config: Config): Config => ({
      ...config,
      server: { ...config.server, client: "fetch" },
    });

    it("a section that does not say where the web side goes: a module of the crate is not where", async () => {
      expect(await refused((config) => ({ ...withClient(config), web: WEB }))).toEqual([
        [
          "web.out",
          '"web" writes TypeScript for each resource (its client, its form, its table, its pages), and this project\'s routes are written in Rust ("axum"), each resource a module of the crate, which is not where TypeScript goes. Add "out" under "web": the directory each resource\'s web side is written in, such as "web/src/resources". The front end that folder is in (a package with its React app) is the project\'s own to provide.',
        ],
      ]);
    });

    it("a client with no section, at its own key and once, saying what to add", async () => {
      // Once, and not once for each resource in the words of a flag
      // (`--web-out`) that a config has no way to pass. And it says that a
      // client alone is not something this config can ask for: "web" needs
      // "ui", and "state" or "list".
      expect(await refused(withClient)).toEqual([
        [
          "server.client",
          '"client" writes the TypeScript that calls each resource\'s routes, and this project\'s routes are written in Rust ("axum"), each resource a module of the crate, which is not where TypeScript goes. It is written with the rest of a resource\'s web side, into the directory "out" under "web" names: add a "web" section with "out" (such as "web/src/resources"), "ui", and "state" or "list". That section says what is drawn as well, so a Rust project cannot ask for a client and nothing drawn with it: to have neither, leave "client" out.',
        ],
      ]);
    });

    it("that section with a place and nothing to draw, which is how a client alone would have to be spelt", async () => {
      // The config's own shape is what makes a client-only web side
      // unsayable: without "ui" the section does not parse, and with it and
      // nothing else there is nothing to draw.
      expect(
        (
          await refused((config) => ({ ...withClient(config), web: { out: "web/src/resources" } }))
        ).map(([path]) => path),
      ).toEqual(["web.ui"]);
      expect(
        (
          await refused((config) => ({
            ...withClient(config),
            web: { ui: "mui", out: "web/src/resources" },
          }))
        ).map(([path, message]) => [path, message.split(".")[0]]),
      ).toEqual([["web", '"web" says what draws ("ui") and nothing to draw']]);
    });

    it.each([
      { out: "src/resources", how: "the folder of the modules itself" },
      { out: "src/resources/web", how: "inside it" },
      { out: "src", how: "around it" },
      { out: "./src/../src/resources/", how: "the same folder, spelt another way" },
    ])("a web side written into $out: $how", async ({ out }) => {
      expect(await refused((config) => ({ ...withClient(config), web: { ...WEB, out } }))).toEqual([
        [
          "web.out",
          `"out" under "web" (${JSON.stringify(out)}) and "out" under "server" ("src/resources") have to be two folders, neither inside the other: one holds each resource's Rust module and the other the TypeScript that calls it, each in a folder named for the resource, and here one would be written into the other's. Give the web side a place of its own, such as "web/src/resources".`,
        ],
      ]);
    });

    it("a web side written into the whole project, which is around the modules and the migrations both", async () => {
      expect(
        (await refused((config) => ({ ...withClient(config), web: { ...WEB, out: "." } }))).map(
          ([path, message]) => [path, message.split(" have to be")[0]],
        ),
      ).toEqual([
        ["web.out", '"out" under "web" (".") and "out" under "server" ("src/resources")'],
        ["web.out", '"out" under "web" (".") and "migrations" under "server" ("migrations")'],
      ]);
    });

    it("a web side written outside the directory a run is confined to, as every other folder is", async () => {
      const [[path, message] = ["", ""], ...rest] = await refused(
        (config) => ({ ...withClient(config), web: { ...WEB, out: "../front/src/resources" } }),
        true,
      );

      expect(rest).toEqual([]);
      expect(path).toBe("web.out");
      // Named with its section: every project has an "out", and it is the server's.
      expect(message).toContain(
        '"out" under "web" is "../front/src/resources", which is outside the directory',
      );
    });

    it.each([
      { out: "migrations/web", how: "inside the migrations directory" },
      { out: "migrations", how: "the migrations directory itself" },
      { out: "./migrations/../migrations/pages/", how: "inside it, spelt another way" },
    ])("a web side written into $out: $how, where no run removes anything", async ({ out }) => {
      expect(await refused((config) => ({ ...withClient(config), web: { ...WEB, out } }))).toEqual([
        [
          "web.out",
          `"out" under "web" (${JSON.stringify(out)}) and "migrations" under "server" ("migrations") have to be two folders, neither inside the other: a migration is written once and is the project's from then on, so nothing in or under the migrations directory is ever removed by a run, and a web side written there would keep the client and the pages of every resource taken out of the config. Give the web side a place of its own, such as "web/src/resources".`,
        ],
      ]);
    });

    it("a web side written around the migrations directory, which is in the way as much", async () => {
      const withMigrations = (config: Config): Config => ({
        ...withClient(config),
        server: { ...withClient(config).server, migrations: "db/web/migrations" },
      });

      expect(
        (
          await refused((config) => ({ ...withMigrations(config), web: { ...WEB, out: "db/web" } }))
        ).map(([path, message]) => [path, message.split(":")[0]]),
      ).toEqual([
        [
          "web.out",
          '"out" under "web" ("db/web") and "migrations" under "server" ("db/web/migrations") have to be two folders, neither inside the other',
        ],
      ]);
    });

    it.each([{ out: ".formation" }, { out: ".formation/web" }])(
      "a web side written into $out, where formation keeps its own record",
      async ({ out }) => {
        expect(
          await refused((config) => ({ ...withClient(config), web: { ...WEB, out } })),
        ).toEqual([
          [
            "web.out",
            `"out" under "web" (${JSON.stringify(out)}) is in .formation, where formation keeps its own record of what it wrote. Nothing there is the project's to compile, and nothing there is ever removed by a run. Give the web side a place of its own, such as "web/src/resources".`,
          ],
        ]);
      },
    );

    it("a module of pages at the path of a page: two things written to one file", async () => {
      // Accepted, the module was written over the page, and every later run
      // found there what it had last written and reported nothing changed.
      expect(
        await refused((config) => ({
          ...withClient(config),
          web: {
            ...WEB,
            out: "web/src/resources",
            app: "web/src/resources/tasks/TaskListPage.tsx",
          },
        })),
      ).toEqual([
        [
          "web.app",
          'Two things would be written to "web/src/resources/tasks/TaskListPage.tsx": "Task"\'s TaskListPage.tsx ("out" under "web"), and the module that lists every resource\'s page ("app" under "web"). A run writes one file to a path, so the second would replace the first, and every later run would find there what it last wrote and report nothing changed. Give "app" under "web" a path nothing else is written to.',
        ],
      ]);
    });

    it("everything wrong with the section at once, each at its key", async () => {
      // No client to type a list by, no place, and a module of pages that is
      // not markup: three edits, told in one run.
      expect(
        (await refused((config) => ({ ...config, web: { ...WEB, app: "web/pages.ts" } }))).map(
          ([path]) => path,
        ),
      ).toEqual(["web.list", "web.out", "web.app"]);
    });
  });
});

describe("the module that lists a project's pages", () => {
  type Config = Readonly<{
    server: Readonly<Record<string, unknown>>;
    web?: Readonly<Record<string, unknown>>;
    resources: readonly Readonly<Record<string, unknown>>[];
  }>;

  const PAGES = "src/web/pages.tsx";
  const WEB = { state: "zustand", ui: "mui", list: "page", app: PAGES };

  /** The project's config, changed and written back. */
  const reconfigured = async (
    project: Project,
    change: (config: Config) => Config,
  ): Promise<void> => {
    const config = JSON.parse((await project.read("formation.config.json")) ?? "{}") as Config;

    await writeFile(
      join(project.root, "formation.config.json"),
      JSON.stringify(change(config)),
      "utf8",
    );
  };

  const withWeb =
    (web: Readonly<Record<string, unknown>>) =>
    (config: Config): Config => ({ ...config, web });

  const refusals = (result: RunResult): readonly (readonly [string, string])[] =>
    errors(result).map((diagnostic) => [(diagnostic.path ?? []).join("."), diagnostic.message]);

  it("is written where the config says, with a page for each resource, in the config's order", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await copyFile(fixture("product.json"), join(project.root, "schemas/product.json"));

      const added = await executeAdd(
        "schemas/product.json",
        { ...run, operations: [], key: "sku" },
        project.root,
      );
      const pages = (await project.read(PAGES)) ?? "";

      expect(added.ok).toBe(true);
      expect(paths(added)).toContain(PAGES);
      // From where the module is to where each resource is.
      expect(pages).toContain('import { TaskListPage } from "../resources/tasks/TaskListPage";');
      expect(pages).toContain(
        'import { createProductClient } from "../resources/products/client";',
      );
      expect(pages.indexOf('path: "/tasks"')).toBeLessThan(pages.indexOf('path: "/products"'));
      expect(pages.indexOf('path: "/tasks"')).toBeGreaterThan(-1);
    }));

  it("leaves out a resource that has no page", () =>
    inProject(async (project) => {
      await reconfigured(project, (config) => ({
        ...withWeb(WEB)(config),
        // Nothing to list, so no page of it was written to mount.
        resources: config.resources.map((entry) => ({ ...entry, operations: ["create", "read"] })),
      }));

      const synced = await executeSync(run, project.root);
      const pages = (await project.read(PAGES)) ?? "";

      expect(synced.ok).toBe(true);
      expect(pages).toContain("export const pages: readonly AppPage[] = [];");
      expect(pages).not.toContain("TaskListPage");
    }));

  it("holds each page's rules as the routes hold them, in a project that asks who is calling", () =>
    inDirectory(async (directory) => {
      const root = join(directory, "app");
      const project: Project = {
        root,
        read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      };

      await executeCreate("app", { ...create, auth: "oidc" }, directory);
      await reconfigured(project, (config) => ({
        ...withWeb(WEB)(config),
        resources: config.resources.map((entry) => ({
          ...entry,
          // `read` stands for `list`, and `write` for the three that change a
          // record, unless one of them says otherwise: `delete` does.
          access: { read: "anyone", write: ["maintainer"], delete: ["admin"] },
        })),
      }));

      const synced = await executeSync(run, root);
      const pages = ((await project.read(PAGES)) ?? "").replace(/\s+/g, " ");

      expect(synced.ok).toBe(true);
      expect(pages).toContain('export const authentication: string | undefined = "oidc";');
      expect(pages).toContain(
        'const TASK_OPEN_TO = { list: "anyone", read: "anyone", create: ["maintainer"], update: ["maintainer"], delete: ["admin"], } as const',
      );
      // A record's page is shown by the rule for reading one, and a list's by
      // the rule for listing: the config's `read` stands for both here.
      expect(pages).toContain(
        "record: { shownTo: (viewer) => allows(viewer, TASK_OPEN_TO.read), Page: TaskRecordPage, },",
      );
      // The same four the routes were generated with.
      expect(await project.read("src/app.ts")).toContain('delete: ["admin"]');
    }));

  // A run removes what the last one generated from the config and this one
  // does not, wherever that is. It used to remove only where this run's
  // config pointed, and a module whose key was gone was nowhere it pointed:
  // it was left, and after the next change that took the pages away as well
  // it was a module importing files that were not there.
  it("is removed when its key is taken out of the config, and the folder it was in is left", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await writeFile(join(project.root, "src/web/App.tsx"), "export {};\n", "utf8");
      await reconfigured(project, withWeb({ state: "zustand", ui: "mui", list: "page" }));

      const synced = await executeSync(run, project.root);

      expect(synced.ok).toBe(true);
      expect(synced.files.filter((file) => file.path === PAGES)).toMatchObject([
        { status: "removed" },
      ]);
      expect(await project.read(PAGES)).toBeUndefined();
      // The pages themselves were still asked for.
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeDefined();
      // And what the project keeps beside the module is not formation's.
      expect(await readdir(join(project.root, "src/web"))).toEqual(["App.tsx"]);
    }));

  it("is left with the app module, under one message, where the record was written before either was noted", () =>
    inProject(async (project) => {
      const manifestPath = join(project.root, ".formation/manifest.json");

      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);

      const { named: _named, ...earlier } = JSON.parse(
        await readFile(manifestPath, "utf8"),
      ) as Record<string, unknown>;

      await writeFile(manifestPath, JSON.stringify(earlier), "utf8");
      // Both keys taken out in the one edit.
      await reconfigured(project, (config) => {
        const { app: _app, ...server } = config.server;

        return { ...withWeb({ state: "zustand", ui: "mui", list: "page" })(config), server };
      });

      const synced = await executeSync(run, project.root);
      const said = synced.diagnostics.filter(
        (diagnostic) => diagnostic.code === "run/left-in-place",
      );

      // Such a record cannot say which file was which module, so none is
      // said to be the one "app" under "server" named, and none is removed.
      expect(synced.ok).toBe(true);
      expect(said).toHaveLength(1);
      expect(said[0]).toMatchObject({ severity: "warning" });
      expect(said[0]?.message).toContain(
        `formation no longer generates 3 files that this run leaves where they are: src/app.ts, ${PAGES}, src/web/resource-map.tsx. `,
      );
      expect(said[0]?.message).not.toContain("was taken out of");
      expect(await project.read("src/app.ts")).toBeDefined();
      expect(await project.read(PAGES)).toBeDefined();
      expect(
        (await executeSync(run, project.root)).diagnostics.filter(
          (diagnostic) => diagnostic.code === "run/left-in-place",
        ),
      ).toEqual([]);
    }));

  it("is removed with the pages when the config stops asking for pages, and not left importing them", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await reconfigured(project, withWeb({ state: "zustand", ui: "mui", list: "table" }));

      const synced = await executeSync(run, project.root);
      const gone = synced.files
        .filter((file) => file.status === "removed")
        .map((file) => file.path);

      expect(synced.ok).toBe(true);
      expect(gone).toEqual(expect.arrayContaining([PAGES, "src/resources/tasks/TaskListPage.tsx"]));
      expect(await project.read(PAGES)).toBeUndefined();
      expect(await project.read("src/resources/tasks/TaskListTable.tsx")).toBeDefined();
    }));

  it("is removed with everything the section wrote when the section is taken out", () =>
    inProject(async (project) => {
      await executeSync(run, project.root);

      const before = await readdir(join(project.root, "src/resources/tasks"));

      await reconfigured(project, withWeb(WEB));
      await executeSync(run, project.root);
      await reconfigured(project, ({ web: _web, ...config }) => config);

      const synced = await executeSync(run, project.root);
      const gone = synced.files
        .filter((file) => file.status === "removed")
        .map((file) => file.path);

      // The files beside the routes went, as they always did, and the module
      // that imported them stayed. Now it goes with them.
      expect(synced.ok).toBe(true);
      expect(gone).toEqual(
        expect.arrayContaining([
          PAGES,
          "src/resources/tasks/TaskListPage.tsx",
          "src/resources/tasks/TaskForm/TaskForm.tsx",
        ]),
      );
      expect(await project.read(PAGES)).toBeUndefined();
      // The folder is what it was before a web side was asked for.
      expect(await readdir(join(project.root, "src/resources/tasks"))).toEqual(before);
      expect(
        (await executeSync(run, project.root)).files.every((file) => file.status === "unchanged"),
      ).toBe(true);
    }));

  it("is refused at the path of a page, where it would be written over one", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/TaskListPage.tsx" }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced)).toEqual([
        [
          "web.app",
          'Two things would be written to "src/resources/tasks/TaskListPage.tsx": "Task"\'s TaskListPage.tsx ("out" under "server"), and the module that lists every resource\'s page ("app" under "web"). A run writes one file to a path, so the second would replace the first, and every later run would find there what it last wrote and report nothing changed. Give "app" under "web" a path nothing else is written to.',
        ],
      ]);
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeUndefined();
    }));

  it("is refused at a path that differs from a page's only in case, whatever disk this is", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/tasklistpage.tsx" }));

      const synced = await executeSync(run, project.root);

      // Two files where the image is built, and one on a Windows disk and
      // most macOS ones, where the second was written over the first.
      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain(
        'paths that differ only in case, "src/resources/tasks/TaskListPage.tsx" and "src/resources/tasks/tasklistpage.tsx"',
      );
      expect(await project.read("src/resources/tasks/TaskListPage.tsx")).toBeUndefined();
    }));

  it("imports from the folder it is in by a path that is one, when it is put beside a resource's pages", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/resources/tasks/pages.tsx" }));

      const synced = await executeSync(run, project.root);
      const pages = (await project.read("src/resources/tasks/pages.tsx")) ?? "";

      // With no path between the two there was nothing before the slash.
      expect(synced.ok).toBe(true);
      expect(pages).toContain('from "./TaskListPage"');
      expect(pages).toContain('from "./client"');
      expect(pages).not.toContain(".//");
    }));

  it("is refused where no pages are written for it to list", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ui: "mui", list: "table", app: PAGES }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain('set "list" to "page" as well');
    }));

  it("is refused at a path that is not a file of markup", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "src/web/pages.ts" }));

      const synced = await executeSync(run, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain("ends in .tsx");
    }));

  it("is refused outside the directory a run is confined to, like every other path the config names", () =>
    inProject(async (project) => {
      await reconfigured(project, withWeb({ ...WEB, app: "../elsewhere/pages.tsx" }));

      const synced = await executeSync(run, project.root, project.root);

      expect(refusals(synced).map(([path]) => path)).toEqual(["web.app"]);
      expect(refusals(synced)[0]?.[1]).toContain("outside the directory");
    }));
});

describe("the full-stack template", () => {
  const fullstack = { ...create, template: "fullstack" };

  /** A project created from it, without being written: what it would hold. */
  const planned = async (options: Readonly<Record<string, unknown>> = {}): Promise<RunResult> => {
    const outcome: { result?: RunResult } = {};

    await inDirectory(async (directory) => {
      outcome.result = await executeCreate(
        "app",
        { ...fullstack, ...options, dryRun: true },
        directory,
      );
    });

    if (outcome.result === undefined) throw new Error("the create did not run");

    return outcome.result;
  };

  const content = (result: RunResult, path: string): string =>
    result.files.find((file) => file.path === path)?.content ?? "";

  it("is the service, with a web app in front of it", async () => {
    const created = await planned();

    expect(created.ok).toBe(true);
    expect(paths(created)).toEqual(
      expect.arrayContaining([
        // The service's own files, as the service template has them.
        "src/server.ts",
        "src/listen.ts",
        "Dockerfile",
        "deploy/kubernetes/base/api.yaml",
        "test/app.test.ts",
        // The app's.
        "index.html",
        "vite.config.ts",
        "src/web/App.tsx",
        "src/web/session.ts",
        "test/web.test.tsx",
        // And what is generated for both.
        "src/app.ts",
        "src/web/pages.tsx",
        "src/resources/tasks/routes.ts",
        "src/resources/tasks/TaskListPage.tsx",
        "src/resources/tasks/TaskForm/TaskForm.tsx",
      ]),
    );
  });

  it("has one manifest, the service's with the app's laid over it", async () => {
    const manifest = JSON.parse(content(await planned(), "package.json")) as Readonly<{
      scripts: Readonly<Record<string, string>>;
      dependencies: Readonly<Record<string, string>>;
      devDependencies: Readonly<Record<string, string>>;
    }>;

    // Replaced: one command starts both halves.
    expect(manifest.scripts["dev"]).toBe("node scripts/dev.mjs");
    expect(manifest.scripts["dev:api"]).toBe(
      "tsx watch --clear-screen=false --env-file=dev.env --include=migrations/*.sql src/server.ts --migrate-embedded",
    );
    expect(manifest.scripts["build"]).toBe("npm run build:api && npm run build:web");
    // Kept.
    expect(manifest.scripts["sync"]).toBe("formation sync");
    expect(manifest.dependencies["hono"]).toBeDefined();
    // What a browser runs is bundled when the app is built, so none of it is
    // installed where the service runs.
    expect(Object.keys(manifest.dependencies)).not.toContain("react");
    expect(manifest.devDependencies["react"]).toBeDefined();
    expect(manifest.devDependencies["vite"]).toBeDefined();
  });

  it("goes in front of any of the service's web frameworks", async () => {
    const express = await planned({ api: "express" });

    expect(express.ok).toBe(true);
    expect(content(express, "src/listen.ts")).toContain("express");
    expect(paths(express)).toContain("src/web/App.tsx");
  });

  it("can be deployed whole: one image, started as the server, the migrations and what serves the app", async () => {
    const created = await planned();
    const scripts = (
      JSON.parse(content(created, "package.json")) as Readonly<{
        scripts: Readonly<Record<string, string>>;
      }>
    ).scripts;

    expect(paths(created)).toEqual(
      expect.arrayContaining([
        "src/web-server.ts",
        "src/front.ts",
        "src/front-settings.ts",
        "src/web/served.ts",
        "test/front.test.ts",
        "deploy/kubernetes/base/web.yaml",
      ]),
    );
    // Built beside the server and the migrations, into the same folder the
    // image copies.
    expect(scripts["build:api"]).toContain("src/server.ts src/migrate.ts src/web-server.ts");
    expect(scripts["start:web"]).toBe("node dist/web-server.js");
    // The one image, so nothing of the Dockerfile's is this template's own.
    expect(content(created, "Dockerfile")).toContain("COPY --from=build /app/dist ./dist");
    expect(content(created, "compose.yaml")).toContain('command: ["node", "dist/web-server.js"]');
    expect(content(created, "deploy/kubernetes/base/web.yaml")).toContain('name: "app-web"');
    expect(content(created, "deploy/kubernetes/base/web.yaml")).toContain('value: "http://app"');
    // What serves the app brings nothing with it: no package is added for it.
    // It imports Node's own modules, and one file beside it, the rule that
    // refuses a write from another site, which imports Node's types alone.
    expect(content(created, "src/front.ts")).not.toMatch(/from "(?!node:|\.\/cross-site")/);
    expect(content(created, "src/front.ts")).toContain('from "./cross-site";');
    expect(content(created, "src/cross-site.ts")).not.toMatch(/from "(?!node:)/);
    expect(content(created, "src/cross-site.ts")).not.toMatch(/^import (?!type )/m);
    expect(content(created, "src/web-server.ts")).not.toMatch(/from "(?!node:|\.\/)/);
  });

  it("tells the deployed app nothing where nobody signs in, and where to sign in where somebody does", async () => {
    const open = content(await planned(), "src/front-settings.ts");
    const asking = content(await planned({ auth: "oidc" }), "src/front-settings.ts");

    expect(open).not.toContain("OIDC");
    expect(asking).toContain('"oidc-issuer": "OIDC_ISSUER"');
    expect(asking).toContain('"oidc-client-id": "OIDC_CLIENT_ID"');
    // And the app reads them under those names, before what it was built with.
    expect(content(await planned({ auth: "oidc" }), "src/web/session.ts")).toContain(
      'served("oidc-issuer") ?? import.meta.env["VITE_OIDC_ISSUER"]',
    );
  });

  it("signs nobody in where the routes are open, and says so of itself", async () => {
    const created = await planned();

    expect(content(created, "src/web/session.ts")).toContain("export const SIGNS_IN = false;");
    expect(paths(created)).not.toContain("dev/identity.ts");
    expect(content(created, "package.json")).not.toContain("oauth4webapi");
  });

  describe("for a project that asks who is calling", () => {
    it("has both halves of signing in: the service's, and the app's", async () => {
      const created = await planned({ auth: "oidc" });

      expect(created.ok).toBe(true);
      // The service template's own layer, from under this one.
      expect(content(created, "src/auth.ts")).toContain("jwtVerify");
      // And this template's, over the app that signs nobody in.
      expect(content(created, "src/web/session.ts")).toContain("export const SIGNS_IN = true;");
      expect(paths(created)).toEqual(
        expect.arrayContaining([
          "dev/identity.ts",
          "dev/serve-identity.ts",
          "test/sign-in.test.tsx",
          "test/auth.test.ts",
        ]),
      );
    });

    it("has one manifest for the three of them", async () => {
      const manifest = JSON.parse(
        content(await planned({ auth: "oidc" }), "package.json"),
      ) as Readonly<{
        scripts: Readonly<Record<string, string>>;
        dependencies: Readonly<Record<string, string>>;
        devDependencies: Readonly<Record<string, string>>;
      }>;

      // What checks a token runs where the service runs.
      expect(manifest.dependencies["jose"]).toBeDefined();
      // What gets one runs in the browser, and is bundled like the rest of it.
      expect(manifest.devDependencies["oauth4webapi"]).toBeDefined();
      expect(Object.keys(manifest.dependencies)).not.toContain("oauth4webapi");
      expect(manifest.scripts["dev:identity"]).toBe("tsx dev/serve-identity.ts");
    });

    it("tells the app where the service says who is looking, and holds each page to its rule", async () => {
      const pages = content(await planned({ auth: "oidc" }), "src/web/pages.tsx");

      expect(pages).toContain('export const authentication: string | undefined = "oidc";');
      expect(pages).toContain('export const callerPath: string | undefined = "/whoami";');
      expect(pages).toContain("shownTo: (viewer) => allows(viewer, TASK_OPEN_TO.list),");
    });

    it("answers who is calling, in the app that mounts the routes", async () => {
      expect(content(await planned({ auth: "oidc" }), "src/app.ts")).toContain('app.get("/whoami"');
    });
  });

  it("names the app after the project", async () => {
    const created = await planned({ name: "depot" });

    expect(content(created, "index.html")).toContain("<title>depot</title>");
    expect(content(created, "src/web/App.tsx")).toContain('const TITLE = "depot";');
  });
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

describe("a list that is followed", () => {
  // What a stream does is held where one can be opened (`laws/following.test.ts` and
  // `examples/golden-api/src/followed.test.ts`). Here it is what a project does with
  // the key: what it writes with it, that it writes nothing else without it, and what
  // it refuses.
  type Entry = Readonly<Record<string, unknown>>;

  const stamped: Entry = {
    title: "Notice",
    type: "object",
    required: ["text", "createdAt"],
    properties: {
      text: { type: "string" },
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  };
  const synced = async (
    schema: Entry,
    entry: Entry = {},
    server: Entry = {},
    entryPoint?: string,
    /** How many times the project is synced. What is handed back is the last. */
    runs = 1,
  ): Promise<RunResult> => {
    const root = await mkdtemp(join(tmpdir(), "formation-follow-"));

    try {
      await mkdir(join(root, "schemas"));
      if (entryPoint !== undefined) {
        await mkdir(join(root, "src"));
        await writeFile(join(root, "src/server.ts"), entryPoint, "utf8");
      }
      await writeFile(join(root, "schemas/notice.json"), JSON.stringify(schema), "utf8");
      await writeFile(join(root, "schemas/tag.json"), JSON.stringify({ ...schema, title: "Tag" }));
      await writeFile(
        join(root, "formation.config.json"),
        JSON.stringify({
          server: {
            api: "hono",
            db: "postgres",
            client: "fetch",
            out: "src/resources",
            app: "src/app.ts",
            openapi: "/openapi.json",
            ...server,
          },
          resources: [
            { schema: "schemas/notice.json", ...entry },
            // The other resource says who it is open to where the first does: a project
            // that identifies its callers has every resource say.
            {
              schema: "schemas/tag.json",
              ...(entry["access"] === undefined ? {} : { access: entry["access"] }),
            },
          ],
        }),
        "utf8",
      );

      const again = async (left: number): Promise<RunResult> => {
        const ran = await executeSync({ ...run, force: true }, root);

        return left === 1 ? ran : again(left - 1);
      };

      return runs === 1 ? await executeSync(run, root) : await again(runs);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };
  const filesOf = (ran: RunResult): Readonly<Record<string, string>> =>
    Object.fromEntries(
      ran.files
        .filter((file) => file.path.startsWith("src/"))
        .map((file) => [file.path, file.content ?? ""]),
    );
  const refusal = (ran: RunResult): readonly (readonly [string, string])[] =>
    errors(ran).map(({ code, message }) => [code, message]);

  it("is in every file of the resource that has to do with a list, and in no other resource's", async () => {
    const files = filesOf(await synced(stamped, { follow: true }));
    const plain = filesOf(await synced(stamped));
    const changed = Object.keys(files)
      .filter((path) => files[path] !== plain[path])
      .sort();

    expect(Object.keys(files).sort()).toEqual(Object.keys(plain).sort());
    expect(changed).toEqual([
      "src/app.ts",
      "src/resources/notices/client.ts",
      "src/resources/notices/handlers.ts",
      "src/resources/notices/index.ts",
      "src/resources/notices/openapi.ts",
      "src/resources/notices/repository.postgres.ts",
      "src/resources/notices/repository.ts",
      "src/resources/notices/routes.ts",
    ]);
    // Written as it always was: with nothing said, and with "no" said aloud.
    expect(Object.values(plain).join("\n")).not.toMatch(/event-stream|Following|follow:/);
    expect(filesOf(await synced(stamped, { follow: false }))).toEqual(plain);
  });

  // The entry point is written once, before anything is followed, and `createApp`
  // takes the signal only once something is. So its lines are given here.
  it("says what the entry point is to add so that a stop closes the streams, until it is there", async () => {
    const entry = [
      "// Whatever sends requests here is told that this server is leaving.",
      "const listening = await listen(createApp(postgresRepositories(client), INFO, identify));",
    ].join("\n");
    const told = (ran: RunResult) =>
      ran.diagnostics.filter(({ code }) => code === "project/follow-unclosed");
    const [warned, ...more] = told(await synced(stamped, { follow: true }, {}, entry));

    expect(more).toEqual([]);
    expect(warned).toMatchObject({ severity: "warning", source: "src/server.ts" });
    [
      "const leaving = new AbortController();",
      "{ leaving: leaving.signal }",
      "leaving.abort();",
    ].forEach((line) => expect(warned?.message).toContain(line));
    expect(
      told(
        await synced(
          stamped,
          { follow: true },
          {},
          entry.replace("identify)", "identify, undefined, { leaving: leaving.signal })"),
        ),
      ),
    ).toEqual([]);
    // Nothing is followed; there is no such file; it starts some other way.
    expect(told(await synced(stamped, {}, {}, entry))).toEqual([]);
    expect(told(await synced(stamped, { follow: true }))).toEqual([]);
    expect(told(await synced(stamped, { follow: true }, {}, "start();"))).toEqual([]);
  });

  it.each([
    {
      why: "there is no list",
      schema: stamped,
      entry: { operations: ["create", "read"] },
      says: "which has no list to follow",
    },
    {
      why: "nothing says when a record was made",
      schema: { ...stamped, required: ["text"], properties: { text: { type: "string" } } },
      entry: {},
      says: "createdAt",
    },
    {
      why: "a stamp is a day",
      schema: {
        ...stamped,
        properties: {
          text: { type: "string" },
          createdAt: { type: "string", format: "date", readOnly: true },
        },
      },
      entry: {},
      says: "createdAt",
    },
    {
      why: "a cursor cannot hold its key",
      schema: stamped,
      entry: { key: "text" },
      says: "cursor",
    },
    {
      why: "its name is one the modules use",
      schema: { ...stamped, title: "Following" },
      entry: {},
      says: 'a resource called "Following"',
    },
  ])("is refused where $why, and nothing is written", async ({ schema, entry, says }) => {
    const ran = await synced(schema, { ...entry, follow: true });

    expect(ran).toMatchObject({ ok: false, files: [] });
    expect(refusal(ran)).toEqual([
      ["resource/follow-unusable", expect.stringContaining(says) as string],
    ]);
    // Nothing of it is wrong but that it is followed.
    expect((await synced(schema, entry)).ok).toBe(true);
  });

  // What waking a follower at a write is made of, in generated text of either
  // language: the tenth of a second it goes by (`FOLLOW_WAKE`), what a write calls
  // (`hearers`, `tell()`), what a connection keeps of having heard (`hint`, `hear`,
  // `heard`), and the word itself in any name or sentence.
  //
  // Not a task's `Waker`, nor `waker.wake()`. The body of a Rust stream holds one:
  // the end of a connection's life wakes whoever waits for its next chunk, and no
  // write comes near it. Read as waking at a write, it failed this for a list that
  // keeps to its turns.
  const WAKES_AT_A_WRITE =
    /(?<!waker\.)wake(?!rs?\b)|Wake(?!r\b)|WAKE|\bhear(?:ers?)?\b|\bhint\b|\bheard\b|\btell\(/;

  // A Rust API follows a list by turns. Nothing said of a wake, and "never", are
  // the same there: no write ends a wait.
  it.each([{}, { wake: "never" }])(
    "is generated for a Rust API, which keeps to its turns: %o",
    async (wake) => {
      const rust = await synced(
        stamped,
        { follow: true, ...wake },
        { api: "axum", client: undefined, app: "src/app.rs" },
      );
      const files = filesOf(rust);
      const routes = files["src/resources/notices/routes.rs"] ?? "";
      const handlers = files["src/resources/notices/handlers.rs"] ?? "";

      expect(refusal(rust)).toEqual([]);
      expect(rust.ok).toBe(true);
      expect(files["src/resources/notices/routes.rs"]).toContain("handlers::asks_for_events(");
      expect(files["src/resources/notices/handlers.rs"]).toContain("repository.follow(query)");
      // The resource beside it is not followed, and nothing of this is in it.
      expect(files["src/resources/tags/handlers.rs"]).not.toMatch(/Follow|follow\(/);
      // What following is given is declared once, by the app that mounts them.
      expect(files["src/app.rs"]).toContain("pub struct Following {");
      expect(files["src/resources/notices/handlers.rs"]).not.toContain("pub struct Following {");
      // And no write wakes anybody: there is nothing yet for one to wake. Nothing
      // that a wake is made of is written, and who follows is handed to the one
      // route that lists and to the one handler that follows, so no write has it.
      expect(Object.values(files).join("\n")).not.toMatch(WAKES_AT_A_WRITE);
      expect(routes.split("Extension<NoticeFollowers>")).toHaveLength(2);
      expect(routes).toMatch(
        /async fn list<[^{]*Extension\(followers\): Extension<NoticeFollowers>/,
      );
      expect(handlers.split("followers: &NoticeFollowers")).toHaveLength(2);
      // The Waker that is there is a task's, in the body of the stream.
      expect(routes).toContain("std::task::Waker");
      // And the pattern finds a wake where there is one. The same list from a
      // TypeScript API is woken where it says nothing: each thing its wake is made
      // of is there, and is found by itself.
      const woken = Object.values(filesOf(await synced(stamped, { follow: true }))).join("\n");

      [
        "const FOLLOW_WAKE = 100;",
        "hearers.add(heard);",
        "hint.told = true;",
        "hint.hear();",
        "tell();",
      ].forEach((piece) => {
        expect(woken).toContain(piece);
        expect(piece).toMatch(WAKES_AT_A_WRITE);
      });
      // So are the names a Rust wake would be likely to have, and a sentence of one.
      ["FOLLOW_WAKE: f64", "fn wake_all(", "struct Wake {", "wakes the list"].forEach((piece) =>
        expect(piece).toMatch(WAKES_AT_A_WRITE),
      );
    },
  );

  // A wake asked for by name is one the Rust server does not have, and a list
  // that was said to be woken and never was would be a quiet fault.
  it("is refused of a Rust API where a wake is asked for, in a sentence", async () => {
    const rust = await synced(
      stamped,
      { follow: true, wake: "shows-writes" },
      { api: "axum", client: undefined, app: "src/app.rs" },
    );

    expect(rust.ok).toBe(false);
    expect(refusal(rust).map(([, message]) => message)).toEqual([
      expect.stringContaining(
        'The axum target cannot yet wake a followed list: "Notice" states "wake": "shows-writes" in the project\'s config, and the Rust server has no wake yet.',
      ) as string,
    ]);
    expect(filesOf(rust)).toEqual({});
  });

  it("is refused of a value that is neither yes nor no", async () => {
    const asked = await synced(stamped, { follow: "yes" });

    expect(
      errors(asked).map(({ code, path, message }) => [code, path?.join("."), message]),
    ).toEqual([
      [
        "project/config-invalid",
        "resources.0.follow",
        '"follow" must be true or false: whether a caller may be sent each new record of the list as it is made.',
      ],
    ]);
    // A word that is a wake's is not a follow's.
    expect((await synced(stamped, { follow: "shows-writes" })).ok).toBe(false);
  });

  it.each([
    {
      why: "a word that is neither of the two",
      entry: { follow: true, wake: "always" },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. "always" is neither.',
    },
    {
      why: "a yes",
      entry: { follow: true, wake: true },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. true is neither.',
    },
    {
      why: "one of the words in another case",
      entry: { follow: true, wake: "Shows-Writes" },
      message:
        '"wake" must be "never" or "shows-writes": whether a record this process stored ends the wait of whoever follows the list. "Shows-Writes" is neither.',
    },
    {
      why: "a word beside no follow",
      entry: { wake: "shows-writes" },
      message:
        '"wake" is said of a list that is followed, and this one is not: "follow" is left out. Set "follow" to true beside it, or leave "wake" out.',
    },
    {
      why: "a word beside a follow that is false",
      entry: { follow: false, wake: "never" },
      message:
        '"wake" is said of a list that is followed, and this one is not: "follow" is false. Set "follow" to true beside it, or leave "wake" out.',
    },
  ])(
    "refuses a wake that is $why, in a sentence, and writes nothing",
    async ({ entry, message }) => {
      const asked = await synced(stamped, entry);

      expect(asked.ok).toBe(false);
      expect(
        errors(asked).map(({ code, path, message: said }) => [code, path?.join("."), said]),
      ).toEqual([["project/config-invalid", "resources.0.wake", message]]);
      expect(filesOf(asked)).toEqual({});
    },
  );

  it("takes either word of a wake beside a follow that is true", async () => {
    expect((await synced(stamped, { follow: true, wake: "never" })).ok).toBe(true);
    expect((await synced(stamped, { follow: true, wake: "shows-writes" })).ok).toBe(true);
  });

  // Which lists a write wakes. What a wake does, and what it shows, is held in
  // `laws/following.test.ts`. Here it is what each word makes a project write, and
  // what its run says.
  const owned: Entry = {
    ...stamped,
    required: ["text", "createdAt", "author"],
    properties: {
      text: { type: "string" },
      createdAt: { type: "string", format: "date-time", readOnly: true },
      author: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    },
  };
  const signedIn = { access: { read: "signed-in", write: "signed-in" } };
  const HANDLERS = "src/resources/notices/handlers.ts";
  const wakes = (ran: RunResult): boolean => /\bFOLLOW_WAKE\b/.test(filesOf(ran)[HANDLERS] ?? "");
  const shown = (ran: RunResult): RunResult["diagnostics"] =>
    ran.diagnostics.filter(({ code }) => code === "resource/follow-shows-writes");

  it.each([
    // No record is kept from anybody who may list: a write is nothing to hide.
    { rule: "none", wake: undefined, woken: true, said: 0 },
    { rule: "none", wake: "shows-writes", woken: true, said: 0 },
    { rule: "none", wake: "never", woken: false, said: 0 },
    { rule: "all", wake: undefined, woken: true, said: 0 },
    // Some are: the list keeps to its turn unless it asks, and a run says what asking shows.
    { rule: "author", wake: undefined, woken: false, said: 0 },
    { rule: "author", wake: "never", woken: false, said: 0 },
    { rule: "author", wake: "shows-writes", woken: true, said: 1 },
  ] as const)(
    'ends a wait at a write or keeps to its turn: "read" is $rule and "wake" is $wake',
    async ({ rule, wake, woken, said }) => {
      const ran = await synced(
        owned,
        {
          ...signedIn,
          ...(rule === "none" ? {} : { records: { read: rule, write: "author" } }),
          follow: true,
          ...(wake === undefined ? {} : { wake }),
        },
        { auth: "oidc" },
      );

      expect(errors(ran)).toEqual([]);
      expect(wakes(ran)).toBe(woken);
      expect(shown(ran)).toHaveLength(said);
      // The list is followed either way: the stream, its turn and its client are there.
      expect(filesOf(ran)[HANDLERS]).toContain("FOLLOW_TURN");
    },
  );

  it("says what a wake shows on every run, of the list that asked and hides records", async () => {
    const entry = {
      ...signedIn,
      records: { read: "author", write: "author" },
      follow: true,
      wake: "shows-writes",
    };
    const [first, third] = await Promise.all([
      synced(owned, entry, { auth: "oidc" }),
      synced(owned, entry, { auth: "oidc" }, undefined, 3),
    ]);

    // Nothing changed between the runs of the second project, and it is said again.
    expect(shown(third)).toEqual(shown(first));
    expect(errors(third)).toEqual([]);
    expect(third.ok).toBe(true);
    expect(shown(first)).toEqual([
      expect.objectContaining({
        severity: "warning",
        message: expect.stringContaining('"wake" is "shows-writes" for Notice') as string,
      }),
    ]);
    // What can show, and what cannot.
    expect(shown(first)[0]?.message).toContain("something was written, and about when");
    expect(shown(first)[0]?.message).toContain("Never what it was, by whom or for whom");
    // And what leaving the word out gives, said as it is: nobody looks. Not that nothing shows.
    expect(shown(first)[0]?.message).toContain("a write makes nobody look");
    expect(shown(first)[0]?.message).not.toContain("shows in nothing");
  });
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
