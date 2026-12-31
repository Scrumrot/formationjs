import { access, cp, mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { TEMPLATE_FILE, builtIn, partIds } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { executeCreate } from "./project.js";
import { create, errors, inDirectory, paths } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// Templates: a project created from a directory of somebody's own, and what
// the full-stack template writes beside the service it is laid over.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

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

  it("takes by name what it is written for, where it leaves that option shut", () =>
    inDirectory(async (directory) => {
      await written(directory, {
        // Neither option is offered, and the config does not say what "auth" is: nobody
        // is asked who they are.
        [TEMPLATE_FILE]: manifest({
          server: { api: "hono", out: "src/resources" },
          resources: [{ schema: "schemas/note.json" }],
        }),
        "base/schemas/note.json": JSON.stringify({
          title: "Note",
          type: "object",
          required: ["text"],
          properties: { text: { type: "string", minLength: 1 } },
        }),
      });

      const [plain, named, other] = await Promise.all(
        [{}, { api: "hono", auth: "none" }, { auth: "oidc" }].map((asked, index) =>
          executeCreate(
            `app${index}`,
            { ...create, ...asked, template: "./mine", name: "app", dryRun: true },
            directory,
          ),
        ),
      );

      expect(errors(plain!)).toEqual([]);
      expect(paths(plain!)).toContain("src/resources/notes/routes.ts");
      expect(errors(named!)).toEqual([]);
      expect(contents(named!)).toEqual(contents(plain!));
      expect(codes(other!)).toEqual(["stack/unknown-option"]);
      expect(errors(other!)[0]?.message).toContain(
        "does not leave --auth open: it asks nobody who they are. Leave --auth out,",
      );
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

  it("is named in messages by its label, with the directory it was asked for by behind it", () =>
    inDirectory(async (directory) => {
      await copied(directory, "service");

      const refused = await executeCreate(
        "shop",
        { ...create, template: "./templates/service", api: "koa" },
        directory,
      );

      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        'The Service template (./templates/service) does not offer --api "koa". It offers: hono, express, fastify.',
      ]);
    }));

  it("is never a bare word: that is an id, and one nobody knows says how a directory is given", () =>
    inDirectory(async (directory) => {
      // A directory of that very name is beside the command, and is not used.
      await cp(builtIn("service").root, join(directory, "mine"), { recursive: true });

      const refused = await executeCreate("shop", { ...create, template: "mine" }, directory);

      expect(refused.problem).toBe("usage");
      expect(errors(refused).map((diagnostic) => diagnostic.message)).toEqual([
        'Unknown template "mine". Known: service, rust-service, spring-service, fullstack, rust-fullstack, rust-fullstack-single. A template of your own is given as its directory, written as a path: --template ./my-template.',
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
          `Unknown template "${partIds[at] ?? ""}". Known: service, rust-service, spring-service, fullstack, rust-fullstack, rust-fullstack-single. A template of your own is given as its directory, written as a path: --template ./my-template.`,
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
        'The Service template (./templates/service) holds ".formation/manifest.json", which formation writes itself in a project created from it (its own record of what it generated). Take the file out of the template.',
        'The Service template (./templates/service) holds "formation.config.json", which formation writes itself in a project created from it (from the template\'s manifest). Take the file out of the template.',
        'The Service template (./templates/service) holds "src/app.ts", which formation writes itself in a project created from it (from the template\'s schemas). Take the file out of the template.',
      ]);
      expect(await exists(join(directory, "shop"))).toBe(false);
    }));

  // One whose text stops halfway, in the base and then in a layer: told as
  // the file its author has, in the folder they have it in, and as theirs.
  it("is told which of its files does not parse, and in which layer, and nothing is written", () =>
    inDirectory(async (directory) => {
      const template = await copied(directory, "service");
      const asked = { ...create, template: "./templates/service", auth: "oidc" };

      await writeFile(join(template, "base", "tsconfig.json"), "{ nope\n");
      await writeFile(join(template, "auth", "oidc", "_ci.yml"), "a: [\n");

      const refused = await executeCreate("shop", asked, directory);

      expect(refused.problem).toBe("usage");
      expect(
        errors(refused).map(({ message, source }) => [message.split(" does not")[0], source]),
      ).toEqual([
        [
          '"auth/oidc/_ci.yml" of the Service template (./templates/service)',
          join(template, "auth", "oidc", "_ci.yml"),
        ],
        [
          '"base/tsconfig.json" of the Service template (./templates/service)',
          join(template, "base", "tsconfig.json"),
        ],
      ]);
      expect(
        errors(refused)
          .map(({ message }) => message)
          .join(),
      ).not.toContain("bug in formation");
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
        "Nothing can be generated from the Mine template (./mine) as it stands. What follows is said of the config in its manifest and the schemas in its base.",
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
      "tsx watch --clear-screen=false --env-file=dev.env --include=migrations/*.sql src/server.ts --migrate-embedded --wait-for-migrations",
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
