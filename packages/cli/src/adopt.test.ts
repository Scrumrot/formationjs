import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { API_NEEDS, CRATES, MUI_RANGES, SQLX, STATE_NEEDS, VALIDATOR } from "./adopt-plan.js";
import type { AdoptOptions } from "./adopt.js";
import { executeAdopt } from "./adopt.js";
import { executeAdd, executeSync } from "./project.js";
import type { RunResult } from "./run.js";

type App = Readonly<{
  root: string;
  adopt: (options?: Partial<AdoptOptions>) => Promise<RunResult>;
  read: (path: string) => Promise<string>;
  config: () => Promise<Readonly<Record<string, Readonly<Record<string, unknown>>>>>;
  /** Every file there is, but formation's own record. */
  files: () => Promise<readonly string[]>;
}>;

const TASK = JSON.stringify({
  title: "Task",
  type: "object",
  required: ["title"],
  properties: { title: { type: "string", minLength: 1 } },
});

/** An app somebody else made, in a folder of its own, for as long as `body` runs. */
const inApp = async (
  files: Readonly<Record<string, string>>,
  body: (app: App) => Promise<void>,
): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "formation-adopt-spec-"));

  try {
    await Promise.all(
      Object.entries(files).map(async ([path, content]) => {
        await mkdir(dirname(join(root, path)), { recursive: true });
        await writeFile(join(root, path), content);
      }),
    );
    await body({
      root,
      adopt: (options = {}) => executeAdopt({ cli: "^1.0.0", dryRun: false, ...options }, root),
      read: (path) => readFile(join(root, path), "utf8"),
      config: async () => JSON.parse(await readFile(join(root, "formation.config.json"), "utf8")),
      files: async () =>
        (await readdir(root, { recursive: true, withFileTypes: true }))
          .filter((entry) => entry.isFile())
          .map((entry) =>
            join(entry.parentPath, entry.name)
              .slice(root.length + 1)
              .split("\\")
              .join("/"),
          )
          .filter((path) => !path.startsWith(".formation/"))
          .sort(),
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const packaged = (
  dependencies: Readonly<Record<string, string>>,
  devDependencies: Readonly<Record<string, string>> = { typescript: "^5.9.3" },
): string => JSON.stringify({ name: "theirs", dependencies, devDependencies });

const tsconfig = (compilerOptions: Readonly<Record<string, unknown>>, more: object = {}): string =>
  JSON.stringify({ compilerOptions, ...more });

const said = (run: RunResult): string => run.diagnostics.map((one) => one.message).join("\n");

describe("adopting an API", () => {
  const API = {
    "package.json": packaged({ hono: "^4.13.0", pg: "^8.0.0" }),
    "tsconfig.json": tsconfig({ module: "NodeNext" }),
    "src/app.ts": "export const mine = 1;\n",
    "migrations/0001_mine.sql": "select 1;\n",
  };

  it("writes a config for what is there, and one folder, and touches nothing else", () =>
    inApp(API, async (app) => {
      const run = await app.adopt({ auth: "none" });

      expect(said(run)).not.toContain("error");
      expect(run.ok).toBe(true);
      expect((await app.config())["server"]).toEqual({
        api: "hono",
        db: "postgres",
        auth: "none",
        out: "src/formation",
        app: "src/formation/app.ts",
        migrations: "src/formation/migrations",
        openapi: "/openapi.json",
        imports: "js",
      });
      expect(await app.files()).toEqual(
        [
          ...Object.keys(API),
          "formation.config.json",
          "src/formation/app.ts",
          "src/formation/migrations/snapshot.json",
        ].sort(),
      );
      await Promise.all(
        Object.entries(API).map(async ([path, content]) =>
          expect(await app.read(path)).toBe(content),
        ),
      );
    }));

  it("leaves a project that add and sync go on from, its imports ended as its tsconfig asks", () =>
    inApp({ ...API, "schemas/task.json": TASK }, async (app) => {
      await app.adopt({ auth: "none" });

      const added = await executeAdd(
        "schemas/task.json",
        { operations: [], force: false, dryRun: false },
        app.root,
      );

      expect(added.ok).toBe(true);
      expect(await app.read("src/formation/app.ts")).toContain('from "./tasks/index.js";');
      expect(await app.read("src/formation/tasks/routes.ts")).toContain('from "./handlers.js";');

      const again = await executeSync({ force: false, dryRun: false }, app.root);

      expect(again.files.filter((file) => file.status !== "unchanged")).toEqual([]);
    }));

  it("says the line that mounts the routes, and what is missing, for each framework", async () => {
    const lineFor = (framework: string, version: string, auth: string) => {
      const results: RunResult[] = [];

      return inApp({ "package.json": packaged({ [framework]: version }) }, async (app) => {
        results.push(await app.adopt({ auth }));
      }).then(() => results[0] as RunResult);
    };
    const [hono, express, fastify] = await Promise.all([
      lineFor("hono", "^4.0.0", "none"),
      lineFor("express", "^5.0.0", "none"),
      lineFor("fastify", "^5.0.0", "oidc"),
    ]);

    expect(said(hono)).toContain('app.route("/api", createApp(memoryRepositories()))');
    expect(said(express)).toContain('app.use("/api", createApp(memoryRepositories()))');
    // Its parser would answer first, and the attempt would not be on record.
    expect(said(express)).toContain("above any express.json()");
    // An instance of Fastify cannot be registered on another: a plugin can.
    expect(said(fastify)).toContain(
      'app.register(appRoutes(memoryRepositories(), undefined, identify), { prefix: "/api" })',
    );
    expect(said(fastify)).toContain("with the scheme Bearer");
    expect(hono.next).toEqual([
      "npm install zod@^4.6.7",
      "npm install --save-dev @formationjs/cli@^1.0.0",
      "npx formation add <schema>",
    ]);
    expect(express.next?.[1]).toBe(
      "npm install --save-dev @types/express@^5.0.6 @formationjs/cli@^1.0.0",
    );
  });

  // The one question with no safe answer to assume: see `authProblem`.
  it("asks who may call the routes, and writes nothing until it is told", () =>
    inApp(API, async (app) => {
      const run = await app.adopt();

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(said(run)).toContain("--auth none, oidc or client-certificate");
      expect(await app.files()).toEqual(Object.keys(API).sort());
      expect(await readdir(app.root)).not.toContain(".formation");
    }));

  it("asks which, where there are two", () =>
    inApp({ "package.json": packaged({ hono: "^4.0.0", express: "^5.0.0" }) }, async (app) => {
      const run = await app.adopt({ auth: "none" });

      expect(said(run)).toBe(
        "This project has hono and express. Say which one to write for: --api hono or express.",
      );
      expect((await app.adopt({ auth: "none", api: "hono" })).ok).toBe(true);
    }));

  it("refuses a version it does not write for, by the one installed where one is", () =>
    inApp(
      {
        "package.json": packaged({ express: "*", zod: "^3.25.0" }),
        "node_modules/express/package.json": JSON.stringify({ version: "4.21.2" }),
      },
      async (app) => {
        const run = await app.adopt({ auth: "none" });

        expect(said(run)).toContain("This project has express 4.21.2");
        expect(said(run)).toContain("This project has zod ^3.25.0");
        expect(await app.files()).not.toContain("formation.config.json");
      },
    ));

  it("takes a version nobody stated for one that will do", () =>
    inApp({ "package.json": packaged({ hono: "catalog:", zod: "workspace:*" }) }, async (app) =>
      expect((await app.adopt({ auth: "none" })).ok).toBe(true),
    ));

  it("reports and writes nothing on a dry run", () =>
    inApp(API, async (app) => {
      const run = await app.adopt({ auth: "none", dryRun: true });

      expect(run.files.map((file) => file.status)).toEqual(["planned", "planned", "planned"]);
      expect(await app.files()).toEqual(Object.keys(API).sort());
    }));
});

describe("how the project's own imports end", () => {
  const endingFor = async (files: Readonly<Record<string, string>>): Promise<unknown> => {
    const found: unknown[] = [];

    await inApp({ "package.json": packaged({ hono: "^4.0.0" }), ...files }, async (app) => {
      await app.adopt({ auth: "none" });
      found.push((await app.config())["server"]?.["imports"]);
    });

    return found[0];
  };

  it("is read from the tsconfig, comments and what it extends included", async () => {
    expect(await endingFor({})).toBeUndefined();
    expect(
      await endingFor({
        "tsconfig.json": tsconfig({ module: "ESNext", moduleResolution: "bundler" }),
      }),
    ).toBeUndefined();
    // Built by a bundler, whatever its output is.
    expect(
      await endingFor({
        "tsconfig.json": tsconfig({ module: "NodeNext", moduleResolution: "Bundler" }),
      }),
    ).toBeUndefined();
    expect(
      await endingFor({
        "tsconfig.json":
          '{\n  // ours\n  "extends": ["./base", "@tsconfig/node22/tsconfig.json"],\n}\n',
        "base.json": tsconfig({ strict: true }),
        "node_modules/@tsconfig/node22/tsconfig.json": tsconfig({ module: "node16" }),
      }),
    ).toBe("js");
    expect(
      await endingFor({
        "tsconfig.json": tsconfig({ module: "nodenext", rewriteRelativeImportExtensions: true }),
      }),
    ).toBe("ts");
    // One that extends itself is followed so far and no further.
    expect(
      await endingFor({ "tsconfig.json": tsconfig({}, { extends: "./tsconfig.json" }) }),
    ).toBeUndefined();
  });
});

describe("adopting a front end", () => {
  const REACT = { react: "^19.0.0", "react-dom": "^19.0.0" };

  it("writes pages for an API that is somebody else's, with the form library over the store", () =>
    inApp(
      {
        "package.json": packaged({
          ...REACT,
          "@mui/material": "^7.1.0",
          "react-hook-form": "^7.60.0",
          zustand: "^5.0.0",
        }),
        "pnpm-lock.yaml": "",
        "src/main.tsx": "",
      },
      async (app) => {
        const run = await app.adopt();
        const config = await app.config();

        expect(run.ok).toBe(true);
        expect(config["server"]).toEqual({ client: "fetch", out: "src/formation" });
        // The major is the one that is here, and stays it.
        expect(config["web"]).toEqual({
          state: "react-hook-form",
          ui: "mui@7",
          list: "page",
          app: "src/formation/pages.tsx",
        });
        expect(run.next?.[0]).toBe(
          "pnpm add zod@^4.6.7 @emotion/react@^11.14.0 @emotion/styled@^11.14.1 @hookform/resolvers@^5.0.0",
        );
        expect(run.next?.at(-1)).toBe("pnpm exec formation add <the API's OpenAPI document> --all");
      },
    ));

  it("sees shadcn/ui by its file, and says so where nothing holds a form", () =>
    inApp(
      { "package.json": packaged({ ...REACT, next: "^16.0.0" }), "components.json": "{}" },
      async (app) => {
        const run = await app.adopt();

        expect((await app.config())["web"]).toMatchObject({ ui: "shadcn" });
        expect((await app.config())["web"]).not.toHaveProperty("state");
        expect(said(run)).toContain("No form library was found");
        expect(said(run)).toContain('"use client"');
      },
    ));

  it("writes the routes alone beside a React with nothing it can draw with, and says why", () =>
    inApp(
      { "package.json": packaged({ ...REACT, hono: "^4.0.0", "@mui/material": "^6.0.0" }) },
      async (app) => {
        const run = await app.adopt({ auth: "none" });

        expect(await app.config()).not.toHaveProperty("web");
        expect(said(run)).toContain("they can be for MUI 7 or 9, and this is ^6.0.0");
      },
    ));
});

describe("adopting a crate", () => {
  const cargo = (edition: string, dependencies: string): string =>
    `[package]\nname = "theirs"\nversion = "0.1.0"\n${edition}\n\n# [dependencies]\n# axum = "0.1"\n[dependencies]\n${dependencies}\n`;
  const AXUM = [
    'axum = "0.8.1"',
    'serde = { version = "1.0.200", features = ["derive"] }',
    'uuid = "1.10.0"',
    "url.workspace = true",
    'sqlx = { version = "0.9.1", features = [',
    '  "json", "postgres", "runtime-tokio", "tls-native-tls",',
    "] }",
    "",
    "[dependencies.time]",
    'version = "0.3.55"',
    'features = ["formatting", "parsing", "macros"]',
  ].join("\n");

  it("gives the app module a place beside the folder, and asks only for the crates and features that are short", () =>
    inApp({ "Cargo.toml": cargo('edition = "2021"', AXUM), "src/lib.rs": "" }, async (app) => {
      const run = await app.adopt({ auth: "oidc", dryRun: true });

      expect(said(run)).not.toContain("refused");
      expect(run.files.map((file) => file.path)).toEqual([
        "formation.config.json",
        "src/formation/mod.rs",
        "src/formation_app.rs",
        "src/formation/migrations/snapshot.json",
      ]);
      expect(run.next).toEqual([
        "cargo add regress@0.12.0 --features utf16",
        "cargo add serde_json@1.0.157 --features float_roundtrip,preserve_order",
        "cargo add uuid@1.29.3 --features v4",
        "npx @formationjs/cli@^1.0.0 add <schema>",
      ]);
      expect(said(run)).toContain(
        '.nest("/api", formation_app::postgres_app_with(pool, formation_app::ToOutput, identify))',
      );
    }));

  it("says where a folder further down is declared, in Rust, and reads a crate written a key to a line", () =>
    inApp(
      {
        "Cargo.toml": cargo(
          'edition = "2021"',
          [
            AXUM.replace(
              'serde = { version = "1.0.200", features = ["derive"] }',
              'serde.version = "1.0.200"\nserde.features = ["derive"]',
            ),
          ].join("\n"),
        ),
        "src/lib.rs": "",
        "src/api/mod.rs": "",
      },
      async (app) => {
        const run = await app.adopt({ auth: "none", out: "src/api/formation", dryRun: true });

        expect(said(run)).not.toContain("refused");
        // `pub mod api::formation;` is no Rust: a module is declared by its
        // own name, in the module it is in.
        expect(said(run)).not.toContain("pub mod api::");
        expect(said(run)).toContain(
          "Declare the two modules in the module they are in, api (src/api.rs or src/api/mod.rs): pub mod formation; and pub mod formation_app;.",
        );
        // Where they are then found from is a path, and is one.
        expect(said(run)).toContain("api::formation_app::postgres_app(pool)");
        // The features serde has were asked for again: its two lines were
        // read as the last alone, and a list was no value.
        expect(run.next).toEqual([
          "cargo add regress@0.12.0 --features utf16",
          "cargo add serde_json@1.0.157 --features float_roundtrip,preserve_order",
          "cargo add uuid@1.29.3 --features v4",
          "npx @formationjs/cli@^1.0.0 add <schema>",
        ]);
      },
    ));

  it("refuses an edition its output does not compile in, and an axum it is not for", () =>
    inApp({ "Cargo.toml": cargo('edition = "2018"', 'axum = "0.7.5"') }, async (app) => {
      const run = await app.adopt({ auth: "none" });

      expect(said(run)).toContain("This crate is in the 2018 edition");
      expect(said(run)).toContain("This project has axum 0.7.5");
    }));
});

describe("what adopt will not do", () => {
  it("run in a formation project, or where there is no app", async () => {
    await inApp({ "package.json": packaged({}), "formation.config.json": "{}" }, async (app) =>
      expect(said(await app.adopt())).toContain("this is a formation project already"),
    );
    await inApp({ "readme.md": "" }, async (app) =>
      expect(said(await app.adopt())).toContain("There is no package.json here"),
    );
    await inApp({ "Cargo.toml": "[workspace]\nmembers = []\n" }, async (app) =>
      expect(said(await app.adopt())).toContain("the package's own"),
    );
    await inApp({ "package.json": packaged({ lodash: "^4.0.0" }) }, async (app) =>
      expect(said(await app.adopt())).toContain("Nothing here that formation writes for"),
    );
  });

  it("write into a folder that is there, or out of the project", () =>
    inApp(
      { "package.json": packaged({ hono: "^4.0.0" }), "src/formation/mine.ts": "mine" },
      async (app) => {
        expect(said(await app.adopt({ auth: "none" }))).toContain("--out src/formation-generated");
        expect(said(await app.adopt({ auth: "none", out: "../away" }))).toContain(
          "inside this project",
        );
        expect(said(await app.adopt({ auth: "none", out: "." }))).toContain("inside this project");
        // Formation's own folder, where nothing a run wrote is ever removed.
        expect(said(await app.adopt({ auth: "none", out: ".formation" }))).toContain(
          '".formation" is in .formation, where formation keeps its record of the project and generates nothing',
        );
        expect(said(await app.adopt({ auth: "none", out: "./.Formation/gen" }))).toContain(
          "generates nothing",
        );
        expect((await app.adopt({ auth: "none", out: "./src/made/" })).ok).toBe(true);
        expect((await app.config())["server"]).toMatchObject({ out: "src/made" });
      },
    ));

  it("leave a database out that was asked for by name, without a word", () =>
    inApp(
      {
        "package.json": packaged({
          react: "^19.0.0",
          "react-dom": "^19.0.0",
          "@mui/material": "^7.1.0",
          zustand: "^5.0.0",
        }),
        "src/main.tsx": "",
      },
      async (app) => {
        // Pages alone call somebody else's API, and have no records to keep.
        // The run ended well and said nothing of the flag.
        const run = await app.adopt({ db: "postgres", ui: "mui" });

        expect(run.ok).toBe(false);
        expect(said(run)).toContain(
          "--db postgres is where routes formation writes keep their records, and none are asked for",
        );
      },
    ));
});

// The ranges adopt names are ones generated code is compiled against, and the
// ones `pnpm check:advisories` looks up, for as long as they are these.
describe("the versions it asks for", () => {
  const root = (path: string): string =>
    fileURLToPath(new URL(`../../../${path}`, import.meta.url));
  const listed = async (path: string): Promise<Readonly<Record<string, string>>> => {
    const { dependencies = {}, devDependencies = {} } = JSON.parse(
      await readFile(root(path), "utf8"),
    );

    return { ...dependencies, ...devDependencies };
  };

  it("are the ones the examples and the templates hold", async () => {
    const held = {
      ...(await listed("packages/project/templates/service/api/hono/package.json")),
      ...(await listed("packages/project/templates/service/api/express/package.json")),
      ...(await listed("packages/project/templates/service/api/fastify/package.json")),
      ...(await listed("examples/golden/package.json")),
    };
    const needs = [VALIDATOR, ...Object.values(API_NEEDS), ...Object.values(STATE_NEEDS)].flat();

    needs.forEach((need) => expect([need.name, need.range]).toEqual([need.name, held[need.name]]));
    expect(MUI_RANGES).toEqual({
      "7": held["mui7"]?.replace("npm:@mui/material@", ""),
      "9": held["@mui/material"],
    });
  });

  it("are, for Rust, the ones the template holds", async () => {
    const cargo = await readFile(
      root("packages/project/templates/rust-service/base/Cargo.toml"),
      "utf8",
    );

    [...CRATES, SQLX].forEach((need) => {
      const line = new RegExp(`^${need.name} = .*$`, "m").exec(cargo)?.[0] ?? "";

      expect(line).toContain(`"${need.version}"`);
      (need.features ?? []).forEach((feature) => expect(line).toContain(`"${feature}"`));
    });
  });
});

describe('"imports" in a config', () => {
  it("is refused where it is not an ending there is", () =>
    inApp({ "package.json": packaged({ hono: "^4.0.0" }) }, async (app) => {
      await app.adopt({ auth: "none" });
      await writeFile(
        join(app.root, "formation.config.json"),
        JSON.stringify({ server: { api: "hono", imports: ".js" }, resources: [] }),
      );

      const run = await executeSync({ force: false, dryRun: false }, app.root);

      expect(run.problem).toBe("usage");
      expect(run.diagnostics[0]).toMatchObject({
        code: "project/config-invalid",
        path: ["server", "imports"],
        message: expect.stringContaining('".js" is not one of them (js, ts)'),
      });
    }));
});
