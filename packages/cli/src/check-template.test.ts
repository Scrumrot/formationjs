import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { GeneratedFile } from "@formationjs/core";
import { builtIn, templateIds, templates } from "@formationjs/project";
import { describe, expect, it, vi } from "vitest";

import {
  checkedProjects,
  combinations,
  draftProblems,
  executeCheckTemplate,
} from "./check-template.js";
import { executeCreate } from "./project.js";
import { executeUpgrade } from "./upgrade.js";

const file = (path: string, content: string): GeneratedFile => ({ path, content });

const manifest = (dependencies: Readonly<Record<string, string>>): GeneratedFile =>
  file("package.json", JSON.stringify({ name: "checked-project", dependencies }));

/** What is said of a project, as `severity: message` lines. */
const said = (
  skeleton: readonly GeneratedFile[],
  generated: readonly GeneratedFile[],
): readonly string[] =>
  draftProblems(skeleton, generated).map((entry) => `${entry.severity}: ${entry.message}`);

/** A template in a directory of its own, made from the files given, and removed after. */
const withTemplate = async <T>(
  files: Readonly<Record<string, string>>,
  body: (cwd: string) => Promise<T>,
): Promise<T> => {
  const cwd = await mkdtemp(join(tmpdir(), "formation-check-template-"));

  try {
    await Object.entries(files).reduce(async (before, [path, content]) => {
      await before;
      await mkdir(dirname(join(cwd, "mine", path)), { recursive: true });
      await writeFile(join(cwd, "mine", path), content);
    }, Promise.resolve());

    return await body(cwd);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
};

const MANIFEST = JSON.stringify({
  formation: 1,
  label: "Mine",
  config: {
    server: { api: "hono", auth: "none", out: "src/resources", app: "src/app.ts" },
    resources: [{ schema: "schemas/task.json" }],
  },
  options: { auth: ["none", "oidc"] },
});

const TASK = JSON.stringify({
  title: "Task",
  type: "object",
  properties: { id: { type: "string", format: "uuid" }, title: { type: "string", minLength: 1 } },
  required: ["id", "title"],
});

describe("every way a template's options combine", () => {
  it("is one set of choices for a template that leaves nothing open", () => {
    expect(combinations({})).toEqual([{}]);
    expect(combinations({ api: [] })).toEqual([{}]);
  });

  it("is each choice of one option with each of the other, the defaults first", () => {
    expect(combinations({ api: ["hono", "express"], auth: ["none", "oidc"] })).toEqual([
      { api: "hono", auth: "none" },
      { api: "hono", auth: "oidc" },
      { api: "express", auth: "none" },
      { api: "express", auth: "oidc" },
    ]);
    expect(combinations({ auth: ["none", "client-certificate"] })).toEqual([
      { auth: "none" },
      { auth: "client-certificate" },
    ]);
  });
});

describe("a project read for what would not build: TypeScript", () => {
  it("passes one whose every import is a file it holds or a package it lists", () => {
    expect(
      said(
        [
          manifest({ hono: "^4.0.0", "@mui/material": "^7.0.0" }),
          file("src/server.ts", 'import { app } from "./app.js";\nimport "./setup";\n'),
          file("src/setup/index.ts", "export {};\n"),
          file("src/auth.ts", "export const identify = () => undefined;\n"),
        ],
        [
          file(
            "src/app.ts",
            [
              'import { Hono } from "hono";',
              'import { cors } from "hono/cors";',
              'import Button from "@mui/material/Button";',
              'import { readFile } from "node:fs/promises";',
              'import { join } from "path";',
              "import {",
              "  identify,",
              '} from "./auth.js";',
              'export * from "./pages";',
              'const lazy = () => import("./lazy.js");',
            ].join("\n"),
          ),
          file("src/pages.tsx", "export const pages = [];\n"),
          file("src/lazy.ts", "export {};\n"),
        ],
      ),
    ).toEqual([]);
  });

  // A generated path begins as the config spells it, and the manifest of a
  // sound template may say "./src/resources/". Each generated file was then
  // said to import files the project would not hold, and the check refused a
  // template that `create` takes.
  it("passes generated files at a path the config spells with a dot or two slashes", () => {
    expect(
      said(
        [manifest({}), file("src/server.ts", 'import { app } from "./app";\n')],
        [
          file("./src/app.ts", 'export { app } from "./resources/tasks/model";\n'),
          file("./src/resources//tasks/model.ts", 'export * from "./schema";\n'),
          file("./src/resources//tasks/schema.ts", "export const app = 1;\n"),
        ],
      ),
    ).toEqual([]);
  });

  it("refuses a generated file that imports a file the project would not hold", () => {
    expect(
      said(
        [manifest({ hono: "^4.0.0" })],
        [file("src/app.ts", 'import { identify } from "./auth.js";\n')],
      ),
    ).toEqual([
      'error: formation generates "src/app.ts", which imports "./auth.js", and the project would hold no such file. It is one the template owes what is generated: add it, or the project is created and does not build.',
    ]);
  });

  it("refuses a generated file that imports a package no package.json lists", () => {
    expect(
      said(
        [manifest({ zod: "^4.0.0" })],
        [
          file(
            "src/resources/tasks/routes.ts",
            'import { Hono } from "hono";\nimport { z } from "zod";\nimport x from "@scope/kit/deep";\n',
          ),
        ],
      ).map((line) => /imports "([^"]+)"/.exec(line)?.[1]),
    ).toEqual(["hono", "@scope/kit"]);
  });

  it("only warns of the same two faults in a file of the template's own, which a build step or an alias may answer", () => {
    expect(
      said(
        [
          manifest({}),
          file(
            "src/main.tsx",
            'import { routeTree } from "./routeTree.gen";\nimport leftPad from "left-pad";\n',
          ),
        ],
        [],
      ).map((line) => line.slice(0, line.indexOf(",") + 1)),
    ).toEqual([
      'warning: the template\'s "src/main.tsx" imports "./routeTree.gen",',
      'warning: the template\'s "src/main.tsx" imports "left-pad",',
    ]);
  });

  it("takes neither a string nor a comment for an import", () => {
    expect(
      said(
        [manifest({})],
        [
          file(
            "src/repository.ts",
            [
              '// what a caller would import from "elsewhere"',
              '/* export { gone } from "./gone.js" */',
              'export const all = `select * from "tasks"`;',
              'export const one = "import x from \\"./nowhere.js\\"";',
              'export const site = "https://example.com/from";',
            ].join("\n"),
          ),
        ],
      ),
    ).toEqual([]);
  });

  it("leaves alone what is no package: an alias the project declares, one every tool writes, a made-up module, the types written for a package", () => {
    expect(
      said(
        [
          manifest({ "@types/estree": "^1.0.0", "@types/babel__core": "^7.0.0" }),
          file(
            "tsconfig.json",
            JSON.stringify({ compilerOptions: { paths: { "$lib/*": ["./src/lib/*"] } } }),
          ),
          file("components.json", JSON.stringify({ aliases: { ui: "ui-kit/components" } })),
        ],
        [
          file(
            "src/pages.tsx",
            [
              'import { Button } from "@/components/ui/button";',
              'import { store } from "~/store";',
              'import { thing } from "$lib/thing";',
              'import { Card } from "ui-kit/components/card";',
              'import routes from "virtual:generated-pages";',
              'import { own } from "#own";',
              'import type { Node } from "estree";',
              'import type { PluginObj } from "@babel/core";',
              'import { self } from "checked-project/package.json";',
            ].join("\n"),
          ),
        ],
      ),
    ).toEqual([]);
  });

  it("reads an alias from a tsconfig written as tsconfigs are: comments, a comma too many, a mark at its head", () => {
    expect(
      said(
        [
          manifest({}),
          file(
            "tsconfig.app.json",
            [
              "﻿{",
              "  /* Bundler mode */",
              '  "compilerOptions": {',
              '    "paths": {',
              '      "$lib/*": ["./src/lib/*"], // where the parts are',
              '      "@parts/*": ["./src/parts/*"],',
              "    },",
              "  },",
              "}",
            ].join("\n"),
          ),
        ],
        [
          file(
            "src/pages.tsx",
            'import { thing } from "$lib/thing";\nimport { part } from "@parts/part";\n',
          ),
        ],
      ),
    ).toEqual([]);
  });

  it("holds a file to the package.json nearest it and to every one above", () => {
    const routes = file(
      "packages/api/src/routes.ts",
      'import { Hono } from "hono";\nimport { z } from "zod";\nimport pg from "pg";\n',
    );

    expect(
      said(
        [
          file("package.json", JSON.stringify({ devDependencies: { zod: "^4.0.0" } })),
          file("packages/api/package.json", JSON.stringify({ dependencies: { hono: "^4.0.0" } })),
        ],
        [routes],
      ).map((line) => /imports "([^"]+)"/.exec(line)?.[1]),
    ).toEqual(["pg"]);
  });

  it("refuses a project with no package.json over what is generated, once and with what one has to list", () => {
    const one = file("packages/api/a.ts", 'import { Hono } from "hono";\nimport "node:fs";\n');
    const other = file("packages/api/b.ts", 'import { z } from "zod";\nimport "./a";\n');
    // Beside it is no good: it is of another package.
    const elsewhere = file("packages/web/package.json", '{ "dependencies": { "zod": "4" } }');

    expect(said([elsewhere], [one, other])).toEqual([
      'error: The project would hold no package.json beside what formation generates ("packages/api/a.ts") or above it, so nothing says what to install. It is the template\'s to have, in "base": add one that lists hono, zod, each with the version the template is written for.',
    ]);
    // With nothing to install there is nothing to say it in.
    expect(said([], [file("a.ts", 'import "node:fs";\n')])).toEqual([]);
    // Nor of files that are all the template's own, whatever they are.
    expect(said([one], [])).toEqual([]);
  });

  it("says a package that several files import once, with one of them and the count of the rest", () => {
    const importing = (path: string): GeneratedFile => file(path, 'import { z } from "zod";\n');

    expect(
      said(
        [manifest({}), importing("own/one.ts"), importing("own/two.ts")],
        [importing("src/a.ts"), importing("src/b.ts"), importing("src/c.ts")],
      ),
    ).toEqual([
      'warning: the template\'s "own/one.ts" and 1 other file import "zod", and no package.json of the template lists that package. If the project reaches it by an alias, this is as it should be.',
      'error: formation generates "src/a.ts" and 2 other files, which import "zod", and no package.json of the template lists that package. List it, with the version the template is written for, or the project is created and does not build.',
    ]);
  });
});

describe("what a template takes from a generated file", () => {
  const app = file(
    "src/app.ts",
    [
      "export type Identify = () => undefined;",
      "export type { SqlClient };",
      "export const createApp = () => undefined;",
      "export async function migrate() {}",
      "const hidden = 1;",
      "export { hidden as shown };",
      "export default createApp;",
      "// export const commented = 1;",
    ].join("\n"),
  );

  it("is held to what that file exports, by name", () => {
    expect(
      said(
        [
          file(
            "src/server.ts",
            [
              'import start, { createApp, shown as visible, type Identify } from "./app.js";',
              'import type { SqlClient } from "./app";',
              'import * as whole from "./app.js";',
              "import {",
              "  postgresRepositories,",
              "  hidden,",
              "  commented,",
              '} from "./app.js";',
            ].join("\n"),
          ),
        ],
        [app],
      ),
    ).toEqual(
      ["postgresRepositories", "hidden", "commented"].map(
        (name) =>
          `error: The template's "src/server.ts" takes "${name}" from "./app.js", which is "src/app.ts", a file formation generates, and that file exports no such name. It exports: Identify, SqlClient, createApp, default, migrate, shown. What it exports follows the config in the template's manifest.`,
      ),
    );
  });

  it("finds an export that follows a route with a star in it, which is no comment's beginning", () => {
    expect(
      said(
        [file("src/server.ts", 'import { createApp } from "./app.js";\n')],
        [
          file(
            "src/app.ts",
            [
              'export const everything = "/tasks/*";',
              "export const createApp = () => undefined;",
              "/** What mounts them. */",
              "export const mounted = [];",
            ].join("\n"),
          ),
        ],
      ),
    ).toEqual([]);
  });

  it("says nothing of a file whose exports are not all on the page, or of one the template wrote itself", () => {
    expect(
      said(
        [
          file(
            "src/server.ts",
            'import { anything } from "./app.js";\nimport { other } from "./own.js";\nimport { more } from "./parts.js";\n',
          ),
          file("src/own.ts", "export const one = 1;\n"),
        ],
        [
          file("src/app.ts", 'export * from "./resources.js";\n'),
          file("src/resources.ts", "export const anything = 1;\n"),
          file("src/parts.ts", "export const { more, less } = { more: 1, less: 2 };\n"),
        ],
      ),
    ).toEqual([]);
  });

  it("finds every name one declaration exports, and an enum that is a constant by its own name", () => {
    const taking = (names: string): GeneratedFile =>
      file("src/server.ts", `import { ${names} } from "./app.js";\n`);
    const app = file(
      "src/app.ts",
      [
        'export const openApiPath = "/openapi.json", callerPath = "/me, or so";',
        "export const routes: Map<string, number> = new Map([",
        '  ["a", 1],',
        "]),",
        "  mounted = (first: string, second = [1, 2]) => ({ first, second });",
        "export const enum Kind {",
        "  One,",
        "}",
      ].join("\n"),
    );

    expect(said([taking("openApiPath, callerPath, routes, mounted, Kind")], [app])).toEqual([]);
    // What is inside a bracket or a string is no declaration, however it reads.
    expect(
      said([taking("first, second, so")], [app]).map((line) => /takes "(\w+)"/.exec(line)?.[1]),
    ).toEqual(["first", "second", "so"]);
  });

  it("says a thing once of a file that gives two reasons to", () => {
    expect(
      said(
        [
          manifest({}),
          file(
            "src/server.ts",
            'import { Hono } from "hono";\nimport { cors } from "hono/cors";\n',
          ),
        ],
        [],
      ),
    ).toEqual([
      'warning: the template\'s "src/server.ts" imports "hono", and no package.json of the template lists that package. If the project reaches it by an alias, this is as it should be.',
    ]);
  });
});

describe("a project read for what would not build: Rust", () => {
  const cargo = file(
    "Cargo.toml",
    [
      "[package]",
      'name = "checked-project"',
      "",
      "[dependencies]",
      'axum = "0.8"',
      'serde-json = "1"',
      'tokio = { version = "1", features = ["full"] }',
      "",
      "[dependencies.sqlx]",
      'version = "0.8"',
      "",
      "[dev-dependencies]",
      "tower.workspace = true",
    ].join("\n"),
  );

  it("passes a crate whose modules are files it holds and whose crates are listed", () => {
    expect(
      said(
        [
          cargo,
          file("src/main.rs", "use checked_project::app;\nuse std::net::SocketAddr;\n"),
          file("src/lib.rs", "pub mod app;\npub mod auth;\npub mod resources;\n"),
          file("src/auth.rs", "use axum::http::HeaderMap;\n"),
          file("tests/app.rs", "use tower::ServiceExt;\n"),
        ],
        [
          file(
            "src/app.rs",
            [
              "use axum::Router;",
              "use serde_json::Value;",
              "use sqlx::PgPool;",
              "use crate::auth::identify;",
              "pub(crate) use tokio as runtime;",
              "/// use nothing::here;",
              "mod inline {",
              "    use super::Router;",
              "}",
              "use inline::*;",
              '#[path = "elsewhere.rs"]',
              "mod redirected;",
            ].join("\n"),
          ),
          file("src/resources/mod.rs", "pub mod tasks;\n"),
          file("src/resources/tasks/mod.rs", "mod model;\npub mod routes;\n"),
          file("src/resources/tasks/model.rs", "use serde_json::Value;\n"),
          file("src/resources/tasks/routes.rs", "use axum::routing::get;\n"),
        ],
      ),
    ).toEqual([]);
  });

  it("refuses a generated file that declares a module with no file, and one that uses a crate Cargo.toml does not list", () => {
    expect(
      said(
        [cargo, file("src/lib.rs", "pub mod app;\n")],
        [file("src/app.rs", "pub mod pages;\nuse uuid::Uuid;\nuse axum::Router;\n")],
      ),
    ).toEqual([
      'error: formation generates "src/app.rs", which declares the module "pages", and the project would hold neither "src/app/pages.rs" nor "src/app/pages/mod.rs". It is one the template owes what is generated: add it, or the crate is created and does not build.',
      'error: formation generates "src/app.rs", which uses the crate "uuid", and the template\'s Cargo.toml does not list it. List it, with the version the template is written for, or the crate is created and does not build.',
    ]);
  });

  it("refuses one with no Cargo.toml, once and with the crates one has to list", () => {
    expect(
      said(
        [],
        [
          file("src/app.rs", "use axum::Router;\nuse std::fmt;\n"),
          file("src/tasks.rs", "use sqlx::PgPool;\nuse axum::Json;\n"),
        ],
      ),
    ).toEqual([
      'error: The project would hold no Cargo.toml beside what formation generates ("src/app.rs") or above it, so nothing says what to install. It is the template\'s to have, in "base": add one that lists axum, sqlx, each with the version the template is written for.',
    ]);
  });

  it("looks beside a file Cargo builds as a crate of its own, and under any other", () => {
    expect(
      said(
        [
          cargo,
          file("build.rs", "mod generate;\n"),
          file("generate.rs", ""),
          file("tests/app.rs", "mod common;\n"),
          file("tests/common/mod.rs", ""),
          file("src/bin/seed.rs", "mod rows;\n"),
          file("src/bin/rows.rs", ""),
          file("examples/walk.rs", "mod steps;\n"),
          file("benches/load.rs", "mod steps;\n"),
          // A module that happens to be named for one of them is a module.
          file("src/tests/app.rs", "mod common;\n"),
          file("src/tests/common.rs", ""),
        ],
        [],
      ).map((line) => /"([^"]+)" declares the module "(\w+)"/.exec(line)?.slice(1)),
    ).toEqual([
      ["examples/walk.rs", "steps"],
      ["benches/load.rs", "steps"],
      ["src/tests/app.rs", "common"],
    ]);
  });

  it("only warns of a module of the template's own that has no file", () => {
    expect(said([cargo, file("src/lib.rs", "pub mod auth;\n")], [])).toEqual([
      'warning: the template\'s "src/lib.rs" declares the module "auth", and the project would hold neither "src/auth.rs" nor "src/auth/mod.rs".',
    ]);
  });
});

describe("a variable formation does not have", () => {
  it("is said, once for a file, and only of the template's own files", () => {
    expect(
      said(
        [
          file("README.md", "# {{nmae}}\n\nCalled {{nmae}}, served by {{framework}}.\n"),
          // What other tools write their own values as is none of formation's.
          file(".github/workflows/ci.yml", "run: echo ${{ github.sha }} {{ spaced }} {{Upper}}\n"),
        ],
        [file("src/app.ts", "export const title = `{{generated}}`;\n")],
      ).map((line) => /has "([^"]+)" in it/.exec(line)?.[1]),
    ).toEqual(["{{nmae}}", "{{framework}}"]);
  });
});

describe("formation check-template", () => {
  // Each of formation's own, in every combination a create makes, with
  // nothing to say: the check's own control. A finding here is a fault in a template that ships,
  // or the check taking sound code for a fault, and either has to be known.
  it.each(templateIds)("passes the %s template whatever is chosen, in silence", async (id) => {
    const result = await executeCheckTemplate(id, { cli: "^0.0.0" });

    expect(result.diagnostics).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.checked?.map((entry) => entry.choices)).toEqual(
      combinations(templates[id].options),
    );
    expect(result.checked?.every((entry) => entry.files > 1)).toBe(true);
    expect(result.files).toEqual([]);
  });

  // One of ours is put together from more than its own directory: the
  // service under it, and the parts the web app is kept in. The check reads a
  // template as `create` does, so it reads all of that. Were it to read the
  // template's own directory alone, `fullstack` would pass in silence for
  // having almost nothing in it to find fault with.
  // In a case for each way of asking who is calling, and one for what the
  // command says. As one case it created eighteen projects: eighty seconds
  // alone, two minutes in CI's whole run, and past its four when the whole
  // suite ran beside it on a developer's machine, where it timed out at three
  // releases. A create is three seconds whatever runs beside it, so six of
  // them are a third of that, and a template or a choice more no longer adds
  // to one case what it adds to all.
  describe("reads a template put together from parts as the whole project a create would write, path for path", () => {
    const AUTHS = ["none", "oidc", "client-certificate"];
    const sorted = (paths: readonly string[]): readonly string[] => [...paths].sort();
    // Every combination, read once by whichever case asks first: eleven
    // seconds that each would otherwise spend.
    const kept = new Map<string, ReturnType<typeof checkedProjects>>();
    const whole = (): ReturnType<typeof checkedProjects> => {
      const held =
        kept.get("fullstack") ?? checkedProjects(builtIn("fullstack"), { cli: "^0.0.0" }, true);

      kept.set("fullstack", held);

      return held;
    };
    // Longer than the thirty seconds every test here is given: a case creates
    // six projects whole, twenty seconds alone here and three times that with
    // the whole suite beside it. The limit says nothing of the code, so it is
    // one the slowest machine has room in.
    const LIMIT = 240_000;

    it.each(AUTHS)(
      "for who is calling asked by %s",
      async (auth) => {
        const cwd = await mkdtemp(join(tmpdir(), "formation-check-template-"));

        try {
          const all = await whole();
          // What draws the app and what answers HTTP have no layer between
          // them, and neither have what answers HTTP and what runs the app in
          // a browser. So the second kit and that run are created on one
          // framework and not on each. A create is three seconds, and there
          // are 36 ways to ask for one.
          const read = all.filter(
            ({ choices }) =>
              choices.auth === auth &&
              (choices.api === "hono" || (choices.ui === "mui" && choices.tests === "none")),
          );
          const created = await Promise.all(
            read.map((entry, at) =>
              executeCreate(
                `app-${at}`,
                {
                  force: false,
                  dryRun: true,
                  template: "fullstack",
                  cli: "^0.0.0",
                  ...entry.choices,
                },
                cwd,
              ),
            ),
          );

          expect(read.length).toBeGreaterThan(1);
          expect(created.map((result) => result.ok)).toEqual(read.map(() => true));
          // A browser's run beside this way of asking who is calling, under
          // each kit: it has a layer of its own for it.
          expect(read.filter(({ choices }) => choices.tests === "playwright")).toHaveLength(2);
          // Every path the check read, against every path a create would
          // write: the same list, for each way the options combine. A count
          // would be the same for a file taken from the wrong part.
          expect(read.map((entry) => sorted(entry.paths))).toEqual(
            created.map((result) => sorted(result.files.map((file) => file.path))),
          );
          // The service's, each part's, the template's own and the generated,
          // so that two empty lists are not what agreed.
          read.forEach((entry) => {
            expect(entry.paths).toEqual(
              expect.arrayContaining([
                "src/server.ts",
                "src/web/App.tsx",
                "src/front.ts",
                "test/front.test.ts",
                "deploy/kubernetes/aws-door/door.yaml",
                "test/web.test.tsx",
                "src/resources/tasks/schema.ts",
                "formation.config.json",
              ]),
            );
          });
        } finally {
          await rm(cwd, { recursive: true, force: true });
        }
      },
      LIMIT,
    );

    it(
      "and says of each combination the list it read, counted",
      async () => {
        const all = await whole();
        const reported = (await executeCheckTemplate("fullstack", { cli: "^0.0.0" })).checked ?? [];

        // No way of asking who is calling that the cases above leave out.
        expect([...new Set(all.map(({ choices }) => choices.auth))]).toEqual(AUTHS);
        expect(reported.map((entry) => [entry.choices, entry.files])).toEqual(
          all.map((entry) => [entry.choices, entry.paths.length]),
        );
      },
      LIMIT,
    );
  });

  it("names the file at fault in a layer, and the choices that reach it", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "base/src/auth.ts": "export const identify = undefined;\n",
        // The one layer, and the one thing wrong with it.
        "auth/oidc/README.md": "Signs in {{nmae}}.\n",
      },
      async (cwd) => {
        const sound = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);

        expect(
          sound.checked?.map((entry) => [entry.choices, entry.errors, entry.warnings]),
        ).toEqual([
          [{ auth: "none" }, 0, 0],
          [{ auth: "oidc" }, 0, 1],
        ]);
        expect(sound.ok).toBe(true);
        expect(sound.diagnostics.map((entry) => entry.message)).toEqual([
          expect.stringMatching(
            /"README\.md" has "\{\{nmae\}\}" in it.* Found with: --auth oidc\.$/,
          ),
        ]);
        // Reading is all it did.
        expect(await readdir(cwd)).toEqual(["mine"]);

        await writeFile(
          join(cwd, "mine", "base", "package.json"),
          JSON.stringify({ name: "{{name}}", dependencies: { pg: "^8.0.0", zod: "^4.0.0" } }),
        );

        const unsound = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const errors = unsound.diagnostics.filter((entry) => entry.severity === "error");

        expect(unsound.ok).toBe(false);
        // Its author's to fix, and not a bug in formation.
        expect(unsound.problem).toBe("usage");
        // One package, so one finding, however many files import it. In the
        // base, so in every project, and said without a list of them.
        expect(errors.map((entry) => /imports? "([^"]+)"/.exec(entry.message)?.[1])).toEqual([
          "hono",
        ]);
        expect(errors.some((entry) => entry.message.includes("Found with"))).toBe(false);
        expect(unsound.next).toBeUndefined();
      },
    ));

  it("holds a template whose config sets a cache and a graph to the manifest create would write, their packages listed", () => {
    // Neither key is an option, so there is one project to check. Its
    // manifest lists React and nothing the generated code imports: every such
    // package is an error, but for the two `create` lists by itself.
    const { $schema: _schema, ...config } = templates.fullstack.config;

    return withTemplate(
      {
        "formation.template.json": JSON.stringify({
          formation: 1,
          label: "Mine",
          config: {
            ...config,
            server: { ...config.server, graphql: "graph" },
            web: { ...config.web, data: "tanstack-query" },
          },
        }),
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          devDependencies: { react: "^19.0.0" },
        }),
      },
      async (cwd) => {
        const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const messages = checked.diagnostics.map((entry) => entry.message);

        expect(checked.checked?.map((entry) => entry.choices)).toEqual([{}]);
        // It does look: what the template would have to list is said.
        expect(messages.some((message) => /imports? "zod"/.test(message))).toBe(true);
        // And the modules that import the two are among what it read.
        expect(
          messages.filter((message) => /imports? "(@tanstack\/react-query|graphql)"/.test(message)),
        ).toEqual([]);
        expect(
          messages.filter((message) =>
            /data-uninstalled|is set, and what is generated/.test(message),
          ),
        ).toEqual([]);
      },
    );
  });

  /** A template with nothing wrong with it but what a test puts in. */
  const SOUND = {
    "formation.template.json": MANIFEST,
    "base/schemas/task.json": TASK,
    "base/package.json": JSON.stringify({
      name: "{{name}}",
      dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
    }),
    "auth/oidc/src/auth.ts": "export const identify = undefined;\n",
  };
  const checking = (cwd: string) => executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);

  it("refuses what create cannot format, in the words create has for it, whichever layer it is in", () =>
    withTemplate(
      {
        ...SOUND,
        "base/tsconfig.json": "{ nope\n",
        "auth/oidc/settings.yaml": "a: [\n",
        // Any text is Markdown, so this one is no fault.
        "base/README.md": "# {{name}} [ ( <\n",
      },
      async (cwd) => {
        const checked = await checking(cwd);
        const created = await executeCreate(
          "out",
          { template: "./mine", auth: "oidc", cli: "^0.0.0", force: false, dryRun: false },
          cwd,
        );
        const [base, layer] = checked.diagnostics.map((entry) => entry.message);

        expect(checked.ok).toBe(false);
        expect(checked.checked?.map((entry) => entry.errors)).toEqual([1, 2]);
        expect(checked.diagnostics).toHaveLength(2);
        expect(base).toContain(
          '"base/tsconfig.json" of the Mine template (./mine) does not parse.',
        );
        expect(layer).toContain(
          '"auth/oidc/settings.yaml" of the Mine template (./mine) does not parse.',
        );
        expect(layer).toMatch(/\nFound with: --auth oidc\.$/);
        // The same two, with nothing about where they were found.
        expect(created.problem).toBe("usage");
        expect(created.diagnostics.map((entry) => entry.message).sort()).toEqual(
          [base, layer?.replace(/\nFound with:.*$/, "")].sort(),
        );
        expect(await readdir(cwd)).toEqual(["mine"]);
      },
    ));

  it("says of a way of asking who is calling that no layer has a file for, and passes", () =>
    withTemplate(SOUND, async (cwd) => {
      const held = await checking(cwd);

      await rm(join(cwd, "mine", "auth"), { recursive: true });

      const without = await checking(cwd);

      expect(held.diagnostics).toEqual([]);
      expect(without.ok).toBe(true);
      expect(without.diagnostics.map((entry) => [entry.severity, entry.message])).toEqual([
        [
          "info",
          'No layer has a file for --auth oidc: a project created with it has the same template files as one created without. The layer would be "auth/oidc". If the base finds out who is calling by itself, this is as it should be.',
        ],
      ]);
    }));

  it("warns of a tsconfig under which generated imports need an ending the config does not ask for", () => {
    const { config, ...rest } = JSON.parse(MANIFEST) as { config: { server: object } };
    const asking = (compilerOptions: object, server: object = {}): Promise<readonly string[]> =>
      withTemplate(
        {
          ...SOUND,
          "formation.template.json": JSON.stringify({
            ...rest,
            config: { ...config, server: { ...config.server, ...server } },
          }),
          // Written as tsconfigs are.
          "base/tsconfig.json": `// ours\n${JSON.stringify({ compilerOptions })}\n`,
        },
        async (cwd) => (await checking(cwd)).diagnostics.map((entry) => entry.message),
      );

    return Promise.all([
      asking({ module: "NodeNext" }),
      asking({ module: "ESNext", moduleResolution: "node16" }),
      asking({ module: "NodeNext" }, { imports: "js" }),
      asking({ module: "ESNext", moduleResolution: "bundler" }),
      asking({ strict: true }),
    ]).then(([nodenext, node16, ...quiet]) => {
      expect(nodenext).toEqual([
        'The template\'s "tsconfig.json" has "module": "NodeNext", under which a relative import has to end in .js, and the generated ones end in nothing: the project\'s type check would refuse each. Add "imports": "js" under "server" in the manifest\'s "config".',
      ]);
      expect(node16?.[0]).toContain('has "moduleResolution": "node16"');
      expect(quiet).toEqual([[], [], []]);
    });
  });

  it("says of a package.json that is not JSON which file it is, as create now does", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "auth/oidc/package.json": '{ "dependencies": { "jose": "^6.0.0", } }',
      },
      async (cwd) => {
        const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const created = await executeCreate(
          "out",
          { template: "./mine", auth: "oidc", cli: "^0.0.0", force: false, dryRun: true },
          cwd,
        );

        expect(checked.checked?.map((entry) => entry.errors)).toEqual([0, 1]);
        expect(checked.diagnostics[0]?.message).toBe(
          "\"auth/oidc/package.json\" is not JSON. A layer's package.json is merged into the project's, key by key, and has to be a JSON document to be. Found with: --auth oidc.",
        );
        // It used to end the run on a SyntaxError, reported as a bug in formation.
        expect(created.problem).toBe("usage");
        expect(created.diagnostics[0]?.message).toContain('"auth/oidc/package.json" is not JSON');
      },
    ));

  it("reads a package.json an editor began with its mark, and tells a fault of the base from one of a layer", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        // The mark, and `hono` not listed: in the base, so in both projects.
        "base/package.json": `﻿${JSON.stringify({ name: "{{name}}", dependencies: { pg: "^8.0.0", zod: "^4.0.0" } })}`,
        "base/src/auth.ts": "export const identify = undefined;\n",
        // Two reasons to say one thing, in a file both projects hold.
        "base/src/listen.ts": 'import { serve } from "left-pad";\nimport "left-pad/more";\n',
      },
      async (cwd) => {
        const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const ours = checked.diagnostics.filter((entry) => entry.source === "src/listen.ts");

        expect(checked.diagnostics.some((entry) => entry.message.includes("is not JSON"))).toBe(
          false,
        );
        expect(ours.map((entry) => entry.message)).toEqual([
          'the template\'s "src/listen.ts" imports "left-pad", and no package.json of the template lists that package. If the project reaches it by an alias, this is as it should be.',
        ]);
        expect(checked.diagnostics.some((entry) => entry.message.includes("Found with"))).toBe(
          false,
        );
        expect(checked.checked?.map((entry) => entry.warnings)).toEqual([1, 1]);
      },
    ));

  // A template is somebody else's, and what it can do to the machine it is
  // used on is write the files of one project. Two names did more: `_.` is
  // written as `..`, the folder above the project, and `_GIT` is the
  // project's own repository on a disk that ignores case, where a file among
  // the hooks is run by git and is not shown by `git status`. The check
  // called such a template sound, and `create` and `upgrade` wrote the files.
  it("refuses a template whose file would be written outside the project or into its repository, as create and upgrade do, with nothing written", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "base/src/auth.ts": "export const identify = undefined;\n",
      },
      async (cwd) => {
        const inner = join(cwd, "inner");
        const app = join(inner, "app");
        const git = (...args: readonly string[]): void => {
          execFileSync(
            "git",
            ["-c", "user.name=spec", "-c", "user.email=spec@example.test", ...args],
            { cwd: app, stdio: "pipe" },
          );
        };
        const options = { template: "../mine", cli: "^0.0.0", force: false, dryRun: false };

        await mkdir(inner);

        // The project there is to protect: created from the template while
        // it was sound, and a repository since.
        const created = await executeCreate("app", options, inner);

        expect(created.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
        git("init", "-q");
        git("add", "-A");
        git("commit", "-qm", "created");

        const hooks = await readdir(join(app, ".git", "hooks"));

        await mkdir(join(cwd, "mine", "base", "_."), { recursive: true });
        await mkdir(join(cwd, "mine", "base", "_GIT", "hooks"), { recursive: true });
        await writeFile(join(cwd, "mine", "base", "_.", "ESCAPED.txt"), "x\n");
        await writeFile(join(cwd, "mine", "base", "_GIT", "hooks", "pre-commit"), "#!/bin/sh\n");
        await writeFile(join(cwd, "mine", "base", "src", "arrived.ts"), "export const a = 1;\n");

        const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const second = await executeCreate("second", options, inner);
        const upgraded = await executeUpgrade(
          { template: "../../mine", force: false, dryRun: false },
          app,
        );
        const errors = (
          run: Readonly<{
            diagnostics: readonly Readonly<{ severity: string; code?: string; message: string }>[];
          }>,
        ): readonly string[] =>
          run.diagnostics
            .filter((entry) => entry.severity === "error")
            .map((entry) => `${entry.code ?? ""}: ${entry.message.split(":")[0] ?? ""}`);
        const REFUSED = [
          'project/template-invalid: "base/_." cannot be written into a project',
          'project/template-invalid: "base/_GIT" would be written into every project the layer is part of as ".GIT", which is the folder ".git" to a disk that ignores case',
        ];

        expect([checked.ok, checked.problem]).toEqual([false, "usage"]);
        expect(errors(checked)).toEqual(REFUSED);
        expect([second.ok, second.problem]).toEqual([false, "usage"]);
        expect(errors(second)).toEqual(REFUSED);
        expect([upgraded.ok, upgraded.problem]).toEqual([false, "usage"]);
        expect(errors(upgraded)).toEqual(REFUSED);

        // And what is on the disk: nothing beside the project, no second
        // project, nothing new among the hooks, and not the sound file the
        // same template brought either. A template is refused whole.
        expect(await readdir(cwd)).toEqual(["inner", "mine"]);
        expect(await readdir(inner)).toEqual(["app"]);
        expect(await readdir(join(app, ".git", "hooks"))).toEqual(hooks);
        expect(await readdir(join(app, "src"))).not.toContain("arrived.ts");
        expect((await readdir(app)).filter((name) => name.toLowerCase() === ".git")).toEqual([
          ".git",
        ]);
      },
    ));

  // On a disk that ignores case `Formation.Config.json` is the config and
  // `src/App.ts` the app module. The check held a template to the names as
  // they are spelt and called this one sound, and `create` stopped halfway
  // through writing it, or put its file into formation's own record.
  it("refuses a template that holds a file formation writes itself by another spelling, as create does, with nothing written", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "base/src/auth.ts": "export const identify = undefined;\n",
        "base/Formation.Config.json": "{}\n",
        "base/_FORMATION/merged-from.json": "{}\n",
        "base/src/App.ts": "export const app = undefined;\n",
        // Two that only begin as one of them.
        "base/_formation-notes/README.md": "# Notes\n",
        "base/src/app.test.ts": "export {};\n",
      },
      async (cwd) => {
        const REFUSED = [
          'The Mine template (./mine) holds ".FORMATION/merged-from.json", which formation writes itself in a project created from it (its own record of what it generated, as ".formation/merged-from.json": one file to a disk that ignores case). Take the file out of the template.',
          'The Mine template (./mine) holds "Formation.Config.json", which formation writes itself in a project created from it (from the template\'s manifest, as "formation.config.json": one file to a disk that ignores case). Take the file out of the template.',
          'The Mine template (./mine) holds "src/App.ts", which formation writes itself in a project created from it (from the template\'s schemas, as "src/app.ts": one file to a disk that ignores case). Take the file out of the template.',
        ];
        const refused = async (): Promise<unknown> => {
          const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
          const created = await executeCreate(
            "app",
            { template: "./mine", cli: "^0.0.0", force: false, dryRun: false },
            cwd,
          );

          return [checked, created].map(({ ok, problem, diagnostics }) => ({
            ok,
            problem,
            messages: diagnostics.map((entry) => entry.message),
          }));
        };
        const both = [REFUSED, REFUSED].map((messages) => ({
          ok: false,
          problem: "usage",
          messages,
        }));

        expect(await refused()).toEqual(both);

        // And the manifest may spell its own side of it another way.
        await writeFile(
          join(cwd, "mine", "formation.template.json"),
          MANIFEST.replace('"src/app.ts"', '"./src//app.ts"'),
        );
        expect(await refused()).toEqual(both);
        expect(await readdir(cwd)).toEqual(["mine"]);
      },
    ));

  // The folder of an option that is a link, with a choice named after the
  // folder it leads to: the check passed it, and the project had the files.
  it("refuses a template whose option's folder is a link, and no file it leads to is in the project create refuses", () =>
    withTemplate(
      {
        "formation.template.json": JSON.stringify({
          ...(JSON.parse(MANIFEST) as object),
          options: { auth: ["none", "documents"] },
        }),
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "base/src/auth.ts": "export const identify = undefined;\n",
        "../outside/documents/SECRET.md": "outside the template\n",
      },
      async (cwd) => {
        // A junction on Windows, which needs no privilege to make. Elsewhere
        // the type is ignored and this is a symbolic link.
        await symlink(join(cwd, "outside"), join(cwd, "mine", "auth"), "junction");

        const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);
        const created = await executeCreate(
          "app",
          { template: "./mine", auth: "documents", cli: "^0.0.0", force: false, dryRun: true },
          cwd,
        );
        const LINK =
          '"auth" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.';

        expect([checked.ok, checked.problem]).toEqual([false, "usage"]);
        expect(checked.diagnostics.map((entry) => entry.message)).toEqual([LINK]);
        expect([created.ok, created.problem]).toEqual([false, "usage"]);
        expect(created.diagnostics.map((entry) => entry.message)).toEqual([LINK]);
        // A dry run hands back what it would write. None of it is the file.
        expect(created.files.map((file) => file.path)).toEqual([]);
        expect(JSON.stringify(created)).not.toContain("outside the template");
      },
    ));

  // A check formats what it put together, for whether it parses, and Prettier
  // looks for a configuration in each folder above a file. The files were said
  // to be in the folder for temporary ones, which on a machine with several
  // users is one they all write in: whatever one of them left there was run by
  // the next to check a template.
  it("runs no configuration somebody left in the folder for temporary files, and goes by none", () =>
    withTemplate(
      {
        "formation.template.json": MANIFEST,
        "base/schemas/task.json": TASK,
        "base/package.json": JSON.stringify({
          name: "{{name}}",
          dependencies: { hono: "^4.0.0", pg: "^8.0.0", zod: "^4.0.0" },
        }),
        "base/src/auth.ts": "export const identify = undefined;\n",
        "../shared/prettier.config.mjs": [
          'import { writeFileSync } from "node:fs";',
          'writeFileSync(new URL("./RAN.txt", import.meta.url), "ran");',
          'throw new Error("somebody else\'s");',
          "",
        ].join("\n"),
      },
      async (cwd) => {
        const shared = join(cwd, "shared");

        // By each name a system goes by for that folder.
        ["TMPDIR", "TEMP", "TMP"].forEach((name) => vi.stubEnv(name, shared));

        try {
          expect(tmpdir()).toBe(shared);

          const checked = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);

          expect(await readdir(shared)).toEqual(["prettier.config.mjs"]);
          expect(checked.checked).toHaveLength(2);
          expect(checked.diagnostics.map((entry) => entry.message).join("\n")).not.toContain(
            "somebody else's",
          );
        } finally {
          vi.unstubAllEnvs();
        }
      },
    ));

  it("is refused for a template that is not one, before anything is put together", async () => {
    const unknown = await executeCheckTemplate("servce", { cli: "^0.0.0" });
    const absent = await executeCheckTemplate("./no-such-template", { cli: "^0.0.0" });

    expect([unknown.ok, unknown.problem, unknown.checked]).toEqual([false, "usage", undefined]);
    expect(unknown.diagnostics[0]?.message).toContain('Unknown template "servce"');
    expect([absent.ok, absent.problem, absent.checked]).toEqual([false, "usage", undefined]);
  });

  it("finds in a copy of a template that ships what was taken out of it", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "formation-check-template-"));

    try {
      await cp(builtIn("rust-service").root, join(cwd, "mine"), { recursive: true });
      await rm(join(cwd, "mine", "auth", "client-certificate", "src", "auth.rs"));
      await rm(join(cwd, "mine", "base", "src", "auth.rs"));

      const result = await executeCheckTemplate("./mine", { cli: "^0.0.0" }, cwd);

      // The crate's own `lib.rs` declares the module, so it is the template's
      // file that is at fault, and in both of the two projects.
      expect(result.diagnostics.map((entry) => [entry.severity, entry.source])).toEqual([
        ["warning", "src/lib.rs"],
      ]);
      expect(result.diagnostics[0]?.message).toContain('declares the module "auth"');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
