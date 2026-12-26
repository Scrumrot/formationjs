import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { loadTemplate } from "./load-template.js";
import { TEMPLATE_FILE, parseTemplate, serializeTemplate } from "./manifest.js";
import type { Template } from "./template.js";
import {
  builtIn,
  layerFileOf,
  partIds,
  parts,
  readTemplate,
  templateIds,
  templates,
} from "./template.js";

// A template that is not this package's own: what makes a directory one, and
// everything a directory can get wrong on the way. That a project created
// from such a directory is the project the same template creates from inside
// the package is the CLI's test (packages/cli/src/project-template.test.ts).

const available = templateIds.filter((id) => templates[id].status === "available");

const manifest = {
  formation: 1,
  label: "Mine",
  summary: "A service of my own",
  config: {
    server: { api: "hono", db: "postgres", out: "src/resources", app: "src/app.ts" },
    resources: [{ schema: "schemas/task.json" }],
  },
  options: { api: ["hono", "express"] },
};

const SOURCE = "formation.template.json";

/** Where each problem is and what it says, which is what its author reads. */
const problems = (value: unknown): readonly (readonly [string, string])[] =>
  parseTemplate(typeof value === "string" ? value : JSON.stringify(value), SOURCE).diagnostics.map(
    (diagnostic) => [(diagnostic.path ?? []).join("."), diagnostic.message],
  );

const places = (value: unknown): readonly string[] => problems(value).map(([place]) => place);

const inDirectory = async <T>(body: (directory: string) => Promise<T>): Promise<T> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-template-"));

  try {
    return await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

type Files = Readonly<Record<string, string>>;

/** A template directory holding exactly these files, and what was made of it there. */
const inTemplate = <T>(files: Files, body: (root: string) => Promise<T>): Promise<T> =>
  inDirectory(async (directory) => {
    const root = join(directory, "template");

    await Promise.all(
      Object.entries(files).map(async ([path, content]) => {
        await mkdir(join(root, path, ".."), { recursive: true });
        await writeFile(join(root, path), content);
      }),
    );
    return body(root);
  });

const whole: Files = {
  [TEMPLATE_FILE]: JSON.stringify(manifest),
  "base/schemas/task.json": "{}",
  "base/README.md": "# {{name}}\n",
  "api/express/README.md": "# {{name}}, on {{api}}\n",
};

const loadProblems = async (root: string): Promise<readonly string[]> =>
  (await loadTemplate(root, "./template")).diagnostics.map((diagnostic) => diagnostic.message);

const variables = {
  name: "shop",
  cli: "*",
  api: "Express",
  ui: "MUI",
  crate: "shop",
  slug: "shop",
};

describe("a template's manifest", () => {
  it("reads as the template it describes", () => {
    const parsed = parseTemplate(JSON.stringify(manifest), SOURCE);

    expect(parsed).toMatchObject({
      kind: "ok",
      value: {
        label: "Mine",
        summary: "A service of my own",
        status: "available",
        config: manifest.config,
        options: manifest.options,
      },
    });
  });

  it("needs no summary and no options", () => {
    const { summary: _summary, options: _options, ...rest } = manifest;

    expect(parseTemplate(JSON.stringify(rest), SOURCE)).toMatchObject({
      kind: "ok",
      value: { summary: "", options: {} },
    });
  });

  it("is written back as the manifest it was read from", () => {
    available.forEach((id) => {
      const read = parseTemplate(serializeTemplate(templates[id]), SOURCE);

      expect(read.kind === "ok" ? read.value : read.diagnostics).toEqual(templates[id]);
    });
  });

  it("is refused when it is not an object of JSON", () => {
    expect(problems("{ not json")[0]?.[1]).toContain("not valid JSON");
    expect(problems("[]")).toEqual([["", "The manifest must hold an object."]]);
  });

  it("says which format it is written in, and is refused in any other", () => {
    const { formation: _formation, ...unversioned } = manifest;

    expect(places(unversioned)).toEqual(["formation"]);
    expect(places({ ...manifest, formation: "1" })).toEqual(["formation"]);
    // A later format is this CLI being too old, not the manifest being wrong.
    expect(problems({ ...manifest, formation: 2 })).toEqual([
      [
        "formation",
        "This template is written in format 2 and this CLI reads format 1. A newer @formationjs/cli is needed to create a project from it.",
      ],
    ]);
  });

  it("refuses a key it does not know, at the root and inside the config", () => {
    expect(places({ ...manifest, lable: "Mine" })).toEqual(["lable"]);
    expect(
      places({ ...manifest, config: { ...manifest.config, server: { api: "hono", outt: "src" } } }),
    ).toEqual(["config.server.outt"]);
  });

  it("needs a label and a config", () => {
    const { label: _label, config: _config, ...rest } = manifest;

    expect(places(rest)).toEqual(["label", "config"]);
    expect(places({ ...manifest, label: "" })).toEqual(["label"]);
    expect(places({ ...manifest, summary: 3 })).toEqual(["summary"]);
    expect(places({ ...manifest, config: [] })).toEqual(["config"]);
  });

  it("reports everything that is wrong at once", () => {
    expect(places({ formation: 3, config: { server: { out: "../x" } }, options: [] })).toEqual([
      "formation",
      "label",
      "config.server.out",
      "options",
    ]);
  });

  it("holds every path to the directory it starts in", () => {
    const wandering = ["../elsewhere", "src/../../elsewhere", "/etc", "C:/work", "src\\x", "~/x"];
    const withServer = (server: Readonly<Record<string, string>>) => ({
      ...manifest,
      config: { ...manifest.config, server: { ...manifest.config.server, ...server } },
    });

    wandering.forEach((path) => {
      expect(places(withServer({ out: path }))).toEqual(["config.server.out"]);
      expect(places(withServer({ app: path }))).toEqual(["config.server.app"]);
      expect(places(withServer({ migrations: path }))).toEqual(["config.server.migrations"]);
      // And where a Rust project's web side goes, which was not asked after.
      ["out", "app"].forEach((key) => {
        expect(
          places({
            ...manifest,
            config: { ...manifest.config, web: { ui: "mui", out: "web/src", [key]: path } },
          }),
        ).toContain(`config.web.${key}`);
      });
      expect(
        places({
          ...manifest,
          config: { ...manifest.config, resources: [{ schema: `${path}/task.json` }] },
        }),
      ).toEqual(["config.resources.0.schema"]);
    });
    // A name with dots in it is a name, and goes nowhere.
    expect(places(withServer({ out: "src/..resources", app: "src/app.v2.ts" }))).toEqual([]);
  });

  it("takes a starter schema only as a document, which is read and never run", () => {
    const withSchema = (entry: Readonly<Record<string, string>>) => ({
      ...manifest,
      config: { ...manifest.config, resources: [entry] },
    });

    [
      { schema: "schemas/task.ts" },
      { schema: "schemas/task.mjs" },
      { schema: "schemas/task" },
      // Named a document and declared a module: the declaration is what is run.
      { schema: "schemas/task.json", library: "zod" },
    ].forEach((entry) => {
      expect(places(withSchema(entry))).toEqual(["config.resources.0.schema"]);
    });
    [
      { schema: "schemas/task.json" },
      { schema: "schemas/Task.YAML" },
      { schema: "api.yml", library: "openapi", select: "Task" },
    ].forEach((entry) => {
      expect(places(withSchema(entry))).toEqual([]);
    });
  });

  it("lists an option's choices as names a directory can have, each once", () => {
    const withOptions = (options: unknown) => ({ ...manifest, options });

    expect(places(withOptions({ db: ["postgres"] }))).toEqual(["options.db"]);
    [[], "hono", ["hono", 3], ["../hono"], ["hono/x"], ["Hono"], [""], [".hono"]].forEach((api) => {
      expect(places(withOptions({ api }))).toEqual(["options.api"]);
    });
    expect(problems(withOptions({ api: ["hono", "express", "hono"] }))).toEqual([
      ["options.api", '"api" lists "hono" more than once.'],
    ]);
  });

  it("says what to add where the config leaves an option out", () => {
    const [[, message = ""] = []] = problems({
      ...manifest,
      options: { ...manifest.options, auth: ["none", "oidc"] },
    });

    expect(message).toMatch(/ Add "auth": "none" under "server" in "config"\.$/);
  });

  it("has every option's first choice as the config's own", () => {
    expect(problems({ ...manifest, options: { api: ["express", "hono"] } })).toEqual([
      [
        "config.server.api",
        'The config\'s "api" is "hono" and the first choice of the api option is "express". The config is the template with every option at its default, and an option\'s default is its first choice.',
      ],
    ]);

    const { api: _api, ...server } = manifest.config.server;

    expect(problems({ ...manifest, config: { ...manifest.config, server } })[0]?.[1]).toContain(
      'The config\'s "api" is not set',
    );
  });
});

describe("a template in a directory", () => {
  it("is each of this package's own: copied out, it is the same template", () =>
    inDirectory(async (directory) => {
      const loaded = await Promise.all(
        available.map(async (id) => {
          const copy = join(directory, id);

          await cp(builtIn(id).root, copy, { recursive: true });

          return loadTemplate(copy, `./${id}`);
        }),
      );

      expect(
        loaded.map((outcome) => (outcome.kind === "ok" ? outcome.value : outcome.diagnostics)),
      ).toEqual(
        available.map((id) => ({
          name: `./${id}`,
          root: join(directory, id),
          template: templates[id] satisfies Template,
        })),
      );
    }));

  it("is loaded with the name it was asked for by and where it is", () =>
    inTemplate(whole, async (root) => {
      expect(await loadTemplate(root, "./template")).toMatchObject({
        kind: "ok",
        value: { name: "./template", root, template: { label: "Mine" } },
      });
    }));

  it("is found through a link to it, which is how a package manager keeps one", () =>
    inTemplate(whole, async (root) => {
      const link = join(root, "..", "linked");

      // A junction on Windows, which needs no privilege to make. Elsewhere the
      // type is ignored and this is a symbolic link.
      await symlink(root, link, "junction");

      expect((await loadTemplate(link, "./linked")).kind).toBe("ok");
    }));

  it("is refused where there is no directory, no manifest or no base", () =>
    inDirectory(async (directory) => {
      expect(await loadProblems(join(directory, "nowhere"))).toEqual([
        'There is no directory at "./template". A template of your own is a directory holding formation.template.json and a base directory.',
      ]);

      await mkdir(join(directory, "empty"));
      expect((await loadProblems(join(directory, "empty")))[0]).toContain(
        "has no formation.template.json, so it is not a template",
      );

      await writeFile(join(directory, "empty", TEMPLATE_FILE), JSON.stringify(manifest));
      expect(await loadProblems(join(directory, "empty"))).toEqual([
        '"./template" has no base directory. A template\'s files are in one: the project every choice starts from.',
        "There is no \"base/schemas/task.json\". Each schema the config lists is a file in the template's base directory, where the project's copy comes from.",
      ]);
    }));

  it("reports what its manifest gets wrong, as the manifest's problems", () =>
    inTemplate(
      { ...whole, [TEMPLATE_FILE]: JSON.stringify({ ...manifest, formation: 9 }) },
      async (root) => {
        const loaded = await loadTemplate(root, "./template");

        expect(
          loaded.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.source]),
        ).toEqual([["project/template-invalid", join(root, TEMPLATE_FILE)]]);
      },
    ));

  it("refuses a layer its manifest does not list, which is how a misspelt one is found", () =>
    inTemplate(
      { ...whole, "api/expres/README.md": "x", "api/koa/README.md": "x" },
      async (root) => {
        expect(await loadProblems(root)).toEqual([
          '"api/expres" is a layer the manifest does not list. The api option offers: hono, express.',
          '"api/koa" is a layer the manifest does not list. The api option offers: hono, express.',
        ]);
      },
    ));

  it("refuses layers for an option its manifest does not have", () => {
    const { options: _options, ...closed } = manifest;

    return inTemplate({ ...whole, [TEMPLATE_FILE]: JSON.stringify(closed) }, async (root) => {
      expect((await loadProblems(root))[0]).toContain(
        'The template has a "api" directory and its manifest lists no api option.',
      );
    });
  });

  it("refuses a folder that is no layer, with the name it was meant to have where there is a near one", () =>
    inTemplate(
      { ...whole, "apis/express/build.ts": "", "logs/pino/build.ts": "" },
      async (root) => {
        expect(await loadProblems(root)).toEqual([
          '"apis" is a folder no project would get anything from: it is not "base", and not an option the manifest lists (api). Did you mean "api"? A folder that is no layer goes beside the template\'s own and not in it.',
          '"logs" is a folder no project would get anything from: it is not "base", and not an option the manifest lists (api). The options there are: api, auth, ui, tests. A folder that is no layer goes beside the template\'s own and not in it.',
        ]);
      },
    ));

  it("leaves what tools keep beside a template: a folder that begins with a dot, and an install", () =>
    inTemplate(
      { ...whole, ".github/workflows/ci.yml": "", "node_modules/zod/index.js": "" },
      async (root) => {
        expect(await loadProblems(root)).toEqual([]);
      },
    ));

  it("leaves a template its own tests directory, where its manifest offers no tests option", () =>
    // A folder a template's author may well keep, and may have had since
    // before there was such an option. Nothing of it goes into a project.
    inTemplate({ ...whole, "tests/mine.test.ts": "" }, async (root) => {
      expect(await loadProblems(root)).toEqual([]);
    }));

  it("leaves a template a ui directory of its own the same way", () =>
    inTemplate({ ...whole, "ui/logo.svg": "<svg />" }, async (root) => {
      expect(await loadProblems(root)).toEqual([]);
    }));

  it("reads a layer for two choices after the layers of each, and only where both are made", () => {
    const paired = {
      ...manifest,
      config: { ...manifest.config, server: { ...manifest.config.server, auth: "none" } },
      options: { api: ["hono", "express"], auth: ["none", "oidc"] },
    };

    return inTemplate(
      {
        ...whole,
        [TEMPLATE_FILE]: JSON.stringify(paired),
        "api/express/build.ts": "express",
        "auth/oidc/build.ts": "oidc",
        "auth/oidc+express/build.ts": "both",
      },
      async (root) => {
        const built = async (choices: Readonly<Record<string, string>>): Promise<unknown> => {
          const read = await readTemplate(root, variables, choices);

          return read.kind === "ok"
            ? read.value.find((file) => file.path === "build.ts")?.content
            : read.diagnostics;
        };

        expect(await loadProblems(root)).toEqual([]);
        expect(await built({ api: "express", auth: "none" })).toBe("express");
        expect(await built({ api: "hono", auth: "oidc" })).toBe("oidc");
        expect(await built({ api: "express", auth: "oidc" })).toBe("both");
      },
    );
  });

  it("refuses a layer for two choices that names one nobody can make, or names them the wrong way round", () => {
    const paired = {
      ...manifest,
      config: { ...manifest.config, server: { ...manifest.config.server, auth: "none" } },
      options: { api: ["hono", "express"], auth: ["none", "oidc"] },
    };

    return inTemplate(
      {
        ...whole,
        [TEMPLATE_FILE]: JSON.stringify(paired),
        "auth/oidc+koa/build.ts": "",
        "api/express+oidc/build.ts": "",
      },
      async (root) => {
        const said = (await loadProblems(root)).join("\n");

        expect(said).toContain("oidc+koa");
        expect(said).toContain("express+oidc");
      },
    );
  });

  it("does not need a directory for a choice that adds nothing to the base", () =>
    // `api/hono` is not there: Hono is the base as it stands.
    inTemplate(whole, async (root) => {
      const read = await readTemplate(root, variables, { api: "hono" });

      expect(read.kind === "ok" ? read.value : read.diagnostics).toEqual([
        { path: "README.md", content: "# shop\n" },
        { path: "schemas/task.json", content: "{}" },
      ]);
    }));

  it("lays a choice's layer over its base, as one of ours is laid", () =>
    inTemplate(whole, async (root) => {
      const read = await readTemplate(root, variables, { api: "express" });

      expect(read.kind === "ok" ? read.value : read.diagnostics).toEqual([
        { path: "README.md", content: "# shop, on Express\n" },
        { path: "schemas/task.json", content: "{}" },
      ]);
    }));

  it("refuses a schema reached through a link, when its files are read", () =>
    // Reading the files comes before reading any schema (see `executeCreate`),
    // so a schema kept somewhere else is never opened.
    inTemplate({ ...whole, "elsewhere/task.json": "{}" }, async (root) => {
      await rm(join(root, "base", "schemas"), { recursive: true });
      await symlink(join(root, "elsewhere"), join(root, "base", "schemas"), "junction");

      const read = await readTemplate(root, variables, { api: "hono" });

      expect(read.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
        '"base/schemas" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.',
      ]);
    }));
});

describe("a template's files", () => {
  it("are not read through a link, in the base or in a layer", () =>
    inTemplate({ ...whole, "outside/secret.txt": "a secret" }, async (root) => {
      await symlink(join(root, "outside"), join(root, "base", "notes"), "junction");
      await symlink(join(root, "outside"), join(root, "api", "express", "more"), "junction");

      const read = await readTemplate(root, variables, { api: "express" });

      expect(read.kind).toBe("failed");
      expect(read.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
        '"base/notes" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.',
        '"api/express/more" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.',
      ]);
      // Only the layers a project gets are read: Hono's project has one link in it.
      expect((await readTemplate(root, variables, { api: "hono" })).diagnostics).toHaveLength(1);
    }));

  it("are never an install's or git's, which is said once for the folder", () =>
    inTemplate(
      {
        ...whole,
        "base/node_modules/zod/index.js": "",
        "base/node_modules/zod/package.json": "{}",
        "api/express/web/_git/HEAD": "",
      },
      async (root) => {
        const read = await readTemplate(root, variables, { api: "express" });

        expect(read.diagnostics.map(({ message }) => message.split(", and it is ")[0])).toEqual([
          '"base/node_modules" would be written into every project the layer is part of',
          '"api/express/web/_git" would be written into every project the layer is part of',
        ]);
        expect(
          read.diagnostics.every(({ message }) => message.endsWith("Delete it from the layer.")),
        ).toBe(true);
      },
    ));

  it("are each found again from the path a project has them at, in the last layer that has one", () =>
    inTemplate({ ...whole, "base/_gitignore": "" }, async (root) => {
      const from = async (path: string, api: string): Promise<string | undefined> =>
        (await layerFileOf({ root }, { api }, path))?.name;

      expect(await from("README.md", "express")).toBe("api/express/README.md");
      expect(await from("README.md", "hono")).toBe("base/README.md");
      expect(await from(".gitignore", "express")).toBe("base/_gitignore");
      expect(await from("src/app.ts", "express")).toBeUndefined();
    }));

  it("are described by a manifest read as strictly as any file somebody wrote", () =>
    inTemplate(whole, async (root) => {
      const source = JSON.stringify(manifest);
      const written = async (bytes: Uint8Array): Promise<readonly string[]> => {
        await writeFile(join(root, TEMPLATE_FILE), bytes);

        return loadProblems(root);
      };
      const utf8 = new TextEncoder().encode(source);
      // Latin-1's e with an acute accent, in the middle of a name: read
      // leniently it became U+FFFD without a word, in what a template is
      // called.
      const latin1 = Uint8Array.from([...utf8.slice(0, 10), 0xe9, ...utf8.slice(10)]);
      const utf16 = Uint8Array.from([
        0xff,
        0xfe,
        ...[...source].flatMap((one) => [one.charCodeAt(0), 0]),
      ]);

      expect(await written(latin1)).toEqual([
        `"./template/${TEMPLATE_FILE}" cannot be read: it is not UTF-8: it holds bytes that are no character in that encoding. Save it as UTF-8.`,
      ]);
      expect((await written(utf16))[0]).toMatch(
        /^"\.\/template\/[a-z.]+" cannot be read: it is UTF-16 and not UTF-8: /,
      );
      // With the mark an editor begins a file with, it is the manifest it shows.
      expect(await written(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8]))).toEqual([]);
    }));

  it("are text, and one that is not is named rather than written as something else", () =>
    inTemplate(whole, async (root) => {
      // The first bytes of a PNG: not UTF-8, and not what would be written back.
      await writeFile(
        join(root, "base", "logo.png"),
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe]),
      );

      const read = await readTemplate(root, variables, { api: "hono" });

      expect(read.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
        '"base/logo.png" is not text (it is not UTF-8). A template\'s files are written as text, and this one would not come out as it went in.',
      ]);
    }));

  it("keep text that is not ASCII, and the mark a file may begin with", () =>
    inTemplate(
      { ...whole, "base/README.md": "\uFEFF# {{name}}: caf\u00e9, \u65e5\u672c\u8a9e\n" },
      async (root) => {
        const read = await readTemplate(root, variables, { api: "hono" });

        expect(read.kind === "ok" ? read.value[0] : read.diagnostics).toEqual({
          path: "README.md",
          content: "\uFEFF# shop: caf\u00e9, \u65e5\u672c\u8a9e\n",
        });
      },
    ));

  // A template of somebody's own is one directory with nothing placed under
  // a folder of it, so it has the one merged file it always had: the
  // `package.json` at its root. One deeper is a file like the ones beside
  // it. Were it merged by its name at any depth (held to being JSON, and
  // stripped of its mark), a template already written would come to a
  // different project with no change to the template, and one whose
  // fixture has a comment in it would be refused. The format is still
  // `"formation": 1`, so each of the three is held here to what it has
  // been since that format.
  it("have one package.json that is merged, at the root: one in a folder is the layer's whole, need not be JSON, and keeps its mark", () =>
    inTemplate(
      {
        ...whole,
        "base/package.json": '﻿{ "name": "{{name}}", "dependencies": { "hono": "^4" } }',
        "api/express/package.json": '{ "dependencies": { "express": "^5" } }',
        "base/web/package.json": '{ "name": "web", "dependencies": { "react": "^19" } }',
        "api/express/web/package.json": '{ "private": true }',
        "base/fixtures/package.json":
          '// What a test reads: not a manifest.\n{ "name": "{{name}}", }\n',
        "base/marked/package.json": '﻿{ "name": "marked" }\n',
      },
      async (root) => {
        const read = await readTemplate(root, variables, { api: "express" });
        const files = Object.fromEntries(
          (read.kind === "ok" ? read.value : []).map((file) => [file.path, file.content]),
        );

        expect(read.diagnostics).toEqual([]);
        // The root's, as ever: the two merged, the mark gone with the parse.
        expect(files["package.json"]).toBe(
          `${JSON.stringify({ name: "shop", dependencies: { express: "^5", hono: "^4" } }, null, 2)}\n`,
        );
        // Replaced whole: nothing of the base's is in it.
        expect(files["web/package.json"]).toBe('{ "private": true }');
        // Not JSON, and written as it stands, its variable filled in.
        expect(files["fixtures/package.json"]).toBe(
          '// What a test reads: not a manifest.\n{ "name": "shop", }\n',
        );
        // And the mark kept, as it is in every file that is not parsed.
        expect(files["marked/package.json"]).toBe('﻿{ "name": "marked" }\n');
      },
    ));

  it("are refused as a whole where there is no base to start from", () =>
    inTemplate({ "api/express/README.md": "x" }, async (root) => {
      const read = await readTemplate(root, variables, { api: "express" });

      expect(read.kind).toBe("failed");
      expect(read.diagnostics[0]?.message).toContain('There is no "base" directory');
    }));
});

// One of this package's own templates may be put together from more than its
// own directory: laid over another template and over parts, each of them a
// directory of layers like its own. What that comes to is decided in
// `readTemplate` and nowhere else, so it is held here, with directories made
// for the purpose. That the templates that ship are put together the way they
// say is `project.test.ts`.
describe("a template laid over others", () => {
  /** Directories side by side, each holding exactly the files given. */
  const inRoots = (
    roots: Readonly<Record<string, Files>>,
    body: (at: (name: string) => string) => Promise<void>,
  ): Promise<void> =>
    inDirectory(async (directory) => {
      await Promise.all(
        Object.entries(roots).flatMap(([name, files]) =>
          Object.entries(files).map(async ([path, content]) => {
            await mkdir(join(directory, name, path, ".."), { recursive: true });
            await writeFile(join(directory, name, path), content);
          }),
        ),
      );
      await body((name) => join(directory, name));
    });

  /** What was read, by path, or what was said instead. */
  const held = async (
    read: ReturnType<typeof readTemplate>,
  ): Promise<Readonly<Record<string, string>> | readonly string[]> => {
    const outcome = await read;

    return outcome.kind === "ok"
      ? Object.fromEntries(outcome.value.map((file) => [file.path, file.content]))
      : outcome.diagnostics.map((diagnostic) => diagnostic.message);
  };

  const json = (value: unknown): string => JSON.stringify(value);

  it("reads them in the order given and its own files last, so a file several have is the last one's", () =>
    inRoots(
      {
        service: { "base/who.txt": "service", "base/only-service.txt": "s", "base/both.txt": "s" },
        app: { "base/who.txt": "app", "base/only-app.txt": "a", "base/both.txt": "a" },
        mine: { "base/who.txt": "mine", "base/only-mine.txt": "m" },
      },
      async (at) => {
        const [service, app] = [
          { name: "the service template", root: at("service") },
          { name: "the app part", root: at("app") },
        ];

        expect(await held(readTemplate(at("mine"), variables, {}, [service, app]))).toEqual({
          // The template's own, over both.
          "who.txt": "mine",
          // The later of the two it is laid over, where it has none itself.
          "both.txt": "a",
          // And every file any of them has.
          "only-app.txt": "a",
          "only-mine.txt": "m",
          "only-service.txt": "s",
        });
        // The same directories the other way round: the order is the list's,
        // and not the order they happen to be read from the disk in.
        expect(await held(readTemplate(at("mine"), variables, {}, [app, service]))).toMatchObject({
          "who.txt": "mine",
          "both.txt": "s",
        });
        // Laid over nothing, it is its own directory and no more, as a
        // template of somebody's own always is.
        expect(await held(readTemplate(at("mine"), variables))).toEqual({
          "who.txt": "mine",
          "only-mine.txt": "m",
        });
      },
    ));

  it("takes a choice's layer from every one of them that has it, each read whole before the next", () =>
    inRoots(
      {
        service: {
          "base/listen.txt": "hono",
          "base/auth.txt": "open",
          "base/port.txt": "3000",
          "api/express/listen.txt": "express",
          "api/express/port.txt": "3001",
          "auth/oidc/auth.txt": "the service checks a token",
        },
        app: {
          "base/session.txt": "nobody signs in",
          "base/port.txt": "8080",
          "auth/oidc/session.txt": "the app signs in",
        },
        mine: {
          "base/README.md": "# {{name}}\n",
          "auth/oidc/README.md": "# {{name}}, signing in\n",
        },
      },
      async (at) => {
        const below = [
          { name: "the service template", root: at("service") },
          { name: "the app part", root: at("app") },
        ];

        // One choice of `auth` is the `auth/oidc` of all three. `api/express`
        // is in one of them only, which is no fault: a layer with no
        // directory adds nothing.
        expect(
          await held(readTemplate(at("mine"), variables, { api: "express", auth: "oidc" }, below)),
        ).toEqual({
          "README.md": "# shop, signing in\n",
          "auth.txt": "the service checks a token",
          "listen.txt": "express",
          // Whole before the next: the part's base is over the service's
          // layer for a choice, because the part is later in the list. The
          // order is of the things laid over, and only inside one of them
          // is it base and then choices.
          "port.txt": "8080",
          "session.txt": "the app signs in",
        });
        // A choice not made is read in none of them.
        expect(await held(readTemplate(at("mine"), variables, { api: "hono" }, below))).toEqual({
          "README.md": "# shop\n",
          "auth.txt": "open",
          "listen.txt": "hono",
          "port.txt": "8080",
          "session.txt": "nobody signs in",
        });
        // The other way round the service is the later, and its layer for
        // the choice is over everything of the part's.
        expect(
          await held(readTemplate(at("mine"), variables, { api: "express" }, [...below].reverse())),
        ).toMatchObject({ "port.txt": "3001" });
      },
    ));

  it("puts one under a folder of the project, and leaves the rest where they are", () =>
    inRoots(
      {
        service: { "base/README.md": "# {{name}}\n", "base/_gitignore": "target/\n" },
        app: {
          "base/index.html": "<title>{{name}}</title>\n",
          "base/_gitignore": "dist/\n",
          "base/src/web/main.tsx": "export {};\n",
          "base/settings.json": '{ "name": "{{name}}" }\n',
          "auth/oidc/src/web/session.ts": "export const SIGNS_IN = true;\n",
        },
        mine: { "base/schemas/task.json": "{}" },
      },
      async (at) => {
        const read = await held(
          readTemplate(at("mine"), { ...variables, name: 'a "quoted" name' }, { auth: "oidc" }, [
            { name: "the service template", root: at("service") },
            { name: "the app part", root: at("app"), under: "web" },
          ]),
        );

        expect(read).toEqual({
          // The folder is in front of every path of the one put under it, a
          // choice's files as much as the base's.
          "web/index.html": '<title>a "quoted" name</title>\n',
          "web/src/web/main.tsx": "export {};\n",
          "web/src/web/session.ts": "export const SIGNS_IN = true;\n",
          // A file is still read as what its own name says it is: a dot for
          // the underscore, and a value written as JSON writes one.
          "web/.gitignore": "dist/\n",
          "web/settings.json": '{ "name": "a \\"quoted\\" name" }\n',
          // And it is beside the others' files, not over them: the two
          // `.gitignore` files are two files.
          ".gitignore": "target/\n",
          "README.md": '# a "quoted" name\n',
          "schemas/task.json": "{}",
        });
      },
    ));

  it("merges the package.json at the root of a folder one of them is placed under, between everything that writes it", () =>
    inRoots(
      {
        service: { "base/package.json": json({ name: "{{name}}", dependencies: { hono: "^4" } }) },
        app: {
          // With the mark some editors begin a file with: it is the folder's
          // manifest once the part is under the folder, and is parsed.
          "base/package.json": `﻿${json({ scripts: { dev: "vite" }, dependencies: { react: "^19" } })}`,
          "auth/oidc/package.json": json({ dependencies: { oauth4webapi: "^3" } }),
          // Deeper in the folder than its root: a file like any other.
          "base/fixtures/package.json": '{ "name": "a fixture", }',
          "auth/oidc/fixtures/package.json": "// The layer's, whole.\n",
        },
        mine: {
          "base/schemas/task.json": "{}",
          // What this project adds to the app's own manifest, written where
          // the app's lands.
          "base/web/package.json": json({ name: "{{name}}-web", scripts: { dev: "vite --open" } }),
          "auth/oidc/web/package.json": json({ dependencies: { jose: "^6" } }),
          // In a folder nothing was placed under, so this template's own
          // affair, as it would be in a template that is one directory.
          "base/docs/package.json": json({ name: "docs", private: true }),
          "auth/oidc/docs/package.json": "{ not a manifest at all",
        },
      },
      async (at) => {
        const read = await readTemplate(at("mine"), variables, { auth: "oidc" }, [
          { name: "the service template", root: at("service") },
          { name: "the app part", root: at("app"), under: "web" },
        ]);
        const content = (path: string): string | undefined =>
          (read.kind === "ok" ? read.value : []).find((file) => file.path === path)?.content;
        const manifest = (path: string): unknown => JSON.parse(content(path) ?? "null");

        expect(read.diagnostics).toEqual([]);
        // Only where something was placed. Anywhere else the later layer's
        // file is the file, and nobody asks whether it is JSON.
        expect(content("web/fixtures/package.json")).toBe("// The layer's, whole.\n");
        expect(content("docs/package.json")).toBe("{ not a manifest at all");
        // Four files in three directories, and one manifest: the part's
        // base, the part's layer, and this template's two, key by key, the
        // later one's value where two say the same key.
        expect(manifest("web/package.json")).toEqual({
          name: "shop-web",
          scripts: { dev: "vite --open" },
          dependencies: { jose: "^6", oauth4webapi: "^3", react: "^19" },
        });
        // In the order npm keeps them, as a merged manifest at the root is.
        expect(
          Object.keys(
            (manifest("web/package.json") as Readonly<{ dependencies: object }>).dependencies,
          ),
        ).toEqual(["jose", "oauth4webapi", "react"]);
        // The manifest at the root is another file, and nothing of the
        // folder's is merged into it.
        expect(manifest("package.json")).toEqual({ name: "shop", dependencies: { hono: "^4" } });
      },
    ));

  it("holds a package.json to being JSON where it is merged, by where it lands, and nowhere else", () =>
    inRoots(
      {
        // The folder's manifest once the part is under the folder.
        app: { "base/package.json": '{ "name": "app", }' },
        mine: {
          "base/schemas/task.json": "{}",
          // The same manifest, written by the template where the part's lands.
          "base/web/package.json": '{ "name": "{{name}}", }',
          "base/web/src/package.json": "{ nor is this, and nobody merges it",
          "base/docs/package.json.md": "not one",
        },
      },
      async (at) => {
        // Named by the file as it is on disk, which for the part's is not
        // where it would have gone.
        expect(
          await held(
            readTemplate(at("mine"), variables, {}, [
              { name: "the app part", root: at("app"), under: "web" },
            ]),
          ),
        ).toEqual([
          "\"base/package.json\" is not JSON. A layer's package.json is merged into the project's, key by key, and has to be a JSON document to be.",
          "\"base/web/package.json\" is not JSON. A layer's package.json is merged into the project's, key by key, and has to be a JSON document to be.",
        ]);
        // With nothing placed under `web`, the same file of the template's
        // is not merged with anything, and is written as it stands.
        expect(await held(readTemplate(at("mine"), variables))).toMatchObject({
          "web/package.json": '{ "name": "shop", }',
          "web/src/package.json": "{ nor is this, and nobody merges it",
        });
      },
    ));

  it("puts one under a folder inside a folder, and merges that folder's package.json and not its parent's", () =>
    inRoots(
      {
        app: {
          "base/index.html": "<title>{{name}}</title>\n",
          "base/package.json": json({ dependencies: { react: "^19" } }),
          "auth/oidc/src/session.ts": "export {};\n",
        },
        mine: {
          "base/schemas/task.json": "{}",
          "base/apps/web/package.json": json({ name: "{{name}}-web" }),
          // `apps` is on the way to the folder and is not it.
          "base/apps/package.json": json({ name: "apps", private: true }),
          "auth/oidc/apps/package.json": json({ workspaces: ["web"] }),
        },
      },
      async (at) => {
        expect(
          await held(
            readTemplate(at("mine"), variables, { auth: "oidc" }, [
              { name: "the app part", root: at("app"), under: "apps/web" },
            ]),
          ),
        ).toEqual({
          "apps/web/index.html": "<title>shop</title>\n",
          "apps/web/src/session.ts": "export {};\n",
          "apps/web/package.json": `${JSON.stringify({ dependencies: { react: "^19" }, name: "shop-web" }, null, 2)}\n`,
          "apps/package.json": json({ workspaces: ["web"] }),
          "schemas/task.json": "{}",
        });
      },
    ));

  it("puts two under one folder, the later over the earlier there as it would be at the root", () =>
    inRoots(
      {
        app: {
          "base/who.txt": "app",
          "base/only-app.txt": "a",
          "base/package.json": json({ scripts: { dev: "vite" }, dependencies: { react: "^19" } }),
        },
        front: {
          "base/who.txt": "front",
          "base/only-front.txt": "f",
          "base/package.json": json({ scripts: { dev: "vite --open", start: "node front.js" } }),
        },
        mine: { "base/schemas/task.json": "{}", "base/who.txt": "mine" },
      },
      async (at) => {
        const [app, front] = [
          { name: "the app part", root: at("app"), under: "web" },
          { name: "the front part", root: at("front"), under: "web" },
        ];
        const read = await held(readTemplate(at("mine"), variables, {}, [app, front]));

        expect(read).toEqual({
          "web/who.txt": "front",
          "web/only-app.txt": "a",
          "web/only-front.txt": "f",
          // One folder named twice is one manifest, merged across both.
          "web/package.json": `${JSON.stringify(
            {
              scripts: { dev: "vite --open", start: "node front.js" },
              dependencies: { react: "^19" },
            },
            null,
            2,
          )}\n`,
          // The template's own file of that name is at the root, where
          // nothing of either is.
          "who.txt": "mine",
          "schemas/task.json": "{}",
        });
        expect(await held(readTemplate(at("mine"), variables, {}, [front, app]))).toMatchObject({
          "web/who.txt": "app",
        });
      },
    ));

  it("puts two under two folders, each with a package.json of its own that the other's is no part of", () =>
    inRoots(
      {
        service: { "base/package.json": json({ name: "{{name}}", dependencies: { hono: "^4" } }) },
        app: {
          "base/who.txt": "app",
          "base/package.json": json({ dependencies: { react: "^19" } }),
        },
        docs: {
          "base/who.txt": "docs",
          "base/package.json": json({ dependencies: { vitepress: "^1" } }),
        },
        mine: {
          "base/schemas/task.json": "{}",
          "base/web/package.json": json({ name: "{{name}}-web" }),
          "base/docs/package.json": json({ name: "{{name}}-docs" }),
        },
      },
      async (at) => {
        const read = await readTemplate(at("mine"), variables, {}, [
          { name: "the service template", root: at("service") },
          { name: "the app part", root: at("app"), under: "web" },
          { name: "the docs part", root: at("docs"), under: "docs" },
        ]);
        const files: Files = Object.fromEntries(
          (read.kind === "ok" ? read.value : []).map((file) => [file.path, file.content]),
        );
        const manifest = (path: string): unknown => JSON.parse(files[path] ?? "null");

        expect(read.diagnostics).toEqual([]);
        expect(files).toMatchObject({ "web/who.txt": "app", "docs/who.txt": "docs" });
        expect(manifest("web/package.json")).toEqual({
          name: "shop-web",
          dependencies: { react: "^19" },
        });
        expect(manifest("docs/package.json")).toEqual({
          name: "shop-docs",
          dependencies: { vitepress: "^1" },
        });
        expect(manifest("package.json")).toEqual({ name: "shop", dependencies: { hono: "^4" } });
      },
    ));

  it("refuses a folder that is not one inside the project, before anything is read into it", () =>
    inRoots(
      {
        app: { "base/index.html": "<title>{{name}}</title>\n" },
        mine: { "base/schemas/task.json": "{}" },
      },
      async (at) => {
        const placed = (under: string): ReturnType<typeof readTemplate> =>
          readTemplate(at("mine"), variables, {}, [
            { name: "the app part", root: at("app"), under },
          ]);
        // Each would put the part's files somewhere other than a folder of
        // the project, or says the same folder a second way.
        const NOT_FOLDERS = [
          "",
          "/web",
          "web/",
          "web//app",
          ".",
          "..",
          "../web",
          "web/..",
          "web/../..",
          "./web",
          "web/./app",
          "web\\app",
          "C:/web",
          "C:\\web",
          ".hidden",
          "web app",
        ];
        const refused = await Promise.all(NOT_FOLDERS.map((under) => placed(under)));

        expect(
          refused.map((read) =>
            read.diagnostics.map((diagnostic) => [
              read.kind,
              diagnostic.code,
              diagnostic.source,
              diagnostic.message,
            ]),
          ),
        ).toEqual(
          NOT_FOLDERS.map((under) => [
            [
              "failed",
              "project/template-invalid",
              at("app"),
              `"${under}" is not a folder of the project, and the app part is placed under it. A folder is one name or several with "/" between them ("web", "apps/web"), each beginning with a letter or a digit and made of letters, digits, ".", "_" and "-": no slash at either end, no backslash, and no "." or ".." among them.`,
            ],
          ]),
        );
        // And what is one is taken.
        expect(
          (await Promise.all(["web", "apps/web", "apps/web-2/v1.0_x"].map(placed))).map(
            (read) => read.kind,
          ),
        ).toEqual(["ok", "ok", "ok"]);
      },
    ));

  it("refuses one that is not there, by name, before a file of any of them is read", () =>
    inRoots(
      {
        service: { "base/README.md": "# {{name}}\n" },
        // A directory with layers in it and no base: not there either.
        hollow: { "auth/oidc/session.txt": "x" },
        mine: { "base/schemas/task.json": "{}" },
      },
      async (at) => {
        // A file reading would stop on, in one that is there. That nothing
        // is said of it below is what "before" means: the parts are looked
        // for first, and a missing one is the whole answer.
        await writeFile(join(at("service"), "base", "logo.png"), Uint8Array.from([0x89, 0xff]));
        expect(
          (
            await readTemplate(at("mine"), variables, {}, [
              { name: "the service template", root: at("service") },
            ])
          ).diagnostics.map((diagnostic) => diagnostic.message),
        ).toEqual([expect.stringContaining('"base/logo.png" is not text')]);

        const read = await readTemplate(at("mine"), variables, {}, [
          { name: "the service template", root: at("service") },
          { name: "the web-app part", root: at("nowhere"), under: "web" },
          { name: "the web-door part", root: at("hollow") },
        ]);

        // Not a project with the service's files and none of the app's,
        // which is what a layer with no directory would otherwise come to.
        expect(read.kind).toBe("failed");
        expect(
          read.diagnostics.map((diagnostic) => [
            diagnostic.code,
            diagnostic.source,
            diagnostic.message,
          ]),
        ).toEqual([
          [
            "project/template-invalid",
            at("nowhere"),
            `There is no "base" directory in "${at("nowhere")}", which is where the web-app part is kept. The template is laid over it, and a project created without it would be missing every file it holds.`,
          ],
          [
            "project/template-invalid",
            at("hollow"),
            `There is no "base" directory in "${at("hollow")}", which is where the web-door part is kept. The template is laid over it, and a project created without it would be missing every file it holds.`,
          ],
        ]);
      },
    ));

  it("names the file at fault in one of them as it names one of its own", () =>
    inRoots(
      {
        app: { "base/index.html": "<title>{{name}}</title>\n" },
        mine: { "base/schemas/task.json": "{}" },
      },
      async (at) => {
        await writeFile(join(at("app"), "base", "logo.png"), Uint8Array.from([0x89, 0xff, 0xfe]));

        const read = await readTemplate(at("mine"), variables, {}, [
          { name: "the app part", root: at("app"), under: "web" },
        ]);

        // By where it is on disk, which is what there is to open, and not by
        // where it would have gone in the project.
        expect(read.diagnostics.map((diagnostic) => diagnostic.source)).toEqual([
          join(at("app"), "base", "logo.png"),
        ]);
      },
    ));
});

describe("a part", () => {
  // Each part once, by where it is: more than one template is laid over the
  // same parts, and a part is the same directory under each of them.
  const laidOverParts = available
    .flatMap((id) => builtIn(id).below ?? [])
    .filter((base) => base.name.endsWith(" part"))
    .filter((base, at, all) => all.findIndex((other) => other.root === base.root) === at);

  it("is not a template: it has no manifest, and is refused as one where it is given as a directory", async () => {
    // Every part there is, and not none: a list that came out empty would
    // pass everything below it.
    expect(laidOverParts.map((base) => base.name).sort()).toEqual(
      partIds.map((id) => `the ${id} part`).sort(),
    );

    const loaded = await Promise.all(
      laidOverParts.map((base) => loadTemplate(base.root, "./a-part")),
    );

    loaded.forEach((outcome) => {
      expect(outcome.kind).toBe("failed");
      expect(outcome.diagnostics.map((diagnostic) => diagnostic.message)).toEqual([
        '"./a-part" has no formation.template.json, so it is not a template. That file says what the template is called and what stack its projects start with.',
      ]);
    });
  });

  // What a project is chosen from is made of the templates and their ids
  // (`formation describe`, the message for an id nobody knows), and that
  // those offer no part is held where they are made, in the CLI's tests.
  // This is the reason they cannot: no part's id is a template's.
  it("has an id no template has", () => {
    expect(partIds.length).toBeGreaterThan(0);
    expect(templateIds.filter((id) => (partIds as readonly string[]).includes(id))).toEqual([]);
    expect(Object.keys(templates).filter((id) => id in parts)).toEqual([]);
  });
});

// A README is the one file every choice has something to say in. A layer's
// may be blocks: lines for the places the base's README marks by name, and
// nothing else (`blocks.ts`). These are that rule as a template's author
// meets it, in a directory of their own, and each way of getting it wrong.
describe("a template's Markdown file, put together from its layers", () => {
  const lines = (...all: readonly string[]): string => `${all.join("\n")}\n`;
  const marked: Files = {
    ...whole,
    "base/README.md": lines(
      "# {{name}}",
      "",
      "<!-- formation:block serving -->",
      "",
      "Served by Hono.",
      "",
      "<!-- formation:end -->",
      "",
      "## Deploying",
      "",
      "<!-- formation:block deploying -->",
      "<!-- formation:end -->",
      "",
      "One image.",
    ),
    "api/express/README.md": lines(
      "<!-- formation:blocks -->",
      "",
      "<!-- formation:block serving -->",
      "",
      "Served by {{api}}, for {{name}}.",
      "",
      "<!-- formation:end -->",
    ),
  };
  /** The README a choice comes to, or what was refused and whose it is (a path inside the template). */
  const said = (
    files: Files,
    api: "hono" | "express",
  ): Promise<string | readonly (readonly [string, string])[]> =>
    inTemplate(files, async (root) => {
      const read = await readTemplate(root, variables, { api });

      return read.kind === "ok"
        ? (read.value.find((file) => file.path === "README.md")?.content ?? "")
        : read.diagnostics.map(
            (diagnostic) =>
              [
                diagnostic.message,
                (diagnostic.source ?? "").slice(root.length + 1).replaceAll("\\", "/"),
              ] as const,
          );
    });

  it("is the base's with a choice's blocks in it, variables written in, and no mark left", async () => {
    expect(await said(marked, "express")).toBe(
      lines("# shop", "", "Served by Express, for shop.", "", "## Deploying", "", "One image."),
    );
  });

  it("is the base's own words where the choice has nothing to say, and still has no mark", async () => {
    expect(await said(marked, "hono")).toBe(
      lines("# shop", "", "Served by Hono.", "", "## Deploying", "", "One image."),
    );
  });

  it("is refused where a layer names a place the base does not mark, with the places there are", async () => {
    expect(
      await said(
        {
          ...marked,
          "api/express/README.md": lines(
            "<!-- formation:blocks -->",
            "",
            "<!-- formation:block served -->",
            "",
            "Words that would go nowhere.",
            "",
            "<!-- formation:end -->",
          ),
        },
        "express",
      ),
    ).toEqual([
      [
        '"api/express" has a block named "served" for "README.md", and the file it is laid over marks no such place. It marks: serving, deploying. A block\'s lines go where the file below has that name, so these would go nowhere.',
        "api/express",
      ],
    ]);
  });

  it("is refused where a layer's blocks have no file under them to go in", async () => {
    const { "base/README.md": _, ...without } = marked;

    expect(await said(without, "express")).toEqual([
      [
        '"README.md" cannot be written as it comes out of the template\'s layers: it is blocks ("<!-- formation:blocks -->" is its first line), and nothing it is laid over has a file at this path for them to go in.',
        "",
      ],
    ]);
  });

  it("is refused where a file says it is blocks and has words outside them, which would have replaced the base's whole", async () => {
    expect(
      await said(
        {
          ...marked,
          "api/express/README.md": lines(
            "<!-- formation:blocks -->",
            "",
            "A sentence between blocks.",
            "",
            "<!-- formation:block serving -->",
            "<!-- formation:end -->",
          ),
        },
        "express",
      ),
    ).toEqual([
      [
        '"README.md" cannot be written as it comes out of the template\'s layers: its first line says it is blocks ("<!-- formation:blocks -->"), and it is not only that: there are words outside its blocks, which would go nowhere.',
        "",
      ],
    ]);
  });

  it("is refused where a mark cannot be read, by the line it is on, whichever choice is made", async () => {
    const broken: Files = {
      ...marked,
      "base/README.md": lines(
        "# {{name}}",
        "",
        "<!-- formation:block serving -->",
        "",
        "Never closed.",
      ),
    };

    expect(await said(broken, "hono")).toEqual([
      [
        '"README.md" cannot be written as it comes out of the template\'s layers: line 3 opens the block "serving", and nothing closes it.',
        "",
      ],
    ]);
    expect(await said(broken, "express")).toEqual(await said(broken, "hono"));
  });

  it("is a file like any other where the layer's is a whole document: the layer's replaces the base's", async () => {
    expect(
      await said({ ...marked, "api/express/README.md": "# {{name}}, on {{api}}\n" }, "express"),
    ).toBe("# shop, on Express\n");
  });
});
