import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { serializeTemplate, templates } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";
import { executeUpgrade } from "./upgrade.js";

// A template of this spec's own, so that it can have a second version: a
// project is created from the first, both are changed, and the second is
// carried in.

const TASK = JSON.stringify({
  title: "Task",
  type: "object",
  required: ["title"],
  properties: { title: { type: "string", minLength: 1 } },
});
const packaged = (hono: string, scripts: Readonly<Record<string, string>>): string =>
  JSON.stringify({
    name: "{{name}}",
    scripts,
    dependencies: { hono, pg: "^8.0.0", zod: "^4.0.0" },
  });
const lines = (...held: readonly string[]): string =>
  held.map((line) => `export const ${line};\n`).join("\n");

const FIRST = {
  "base/schemas/task.json": TASK,
  "base/package.json": packaged("^4.1.0", { dev: "run", test: "try" }),
  "base/src/auth.ts": lines("tolerance = 60"),
  "base/src/server.ts": lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 1"),
  "base/src/clash.ts": lines("one = 1"),
  "base/src/going.ts": lines("going = 1"),
  "base/src/unwanted.ts": lines("unwanted = 1"),
};
const SECOND = {
  "base/schemas/task.json": TASK,
  "base/package.json": packaged("^4.9.0", { dev: "run", test: "try" }),
  "base/src/auth.ts": lines("tolerance = 5"),
  "base/src/server.ts": lines("port = 2", "a = 1", "b = 1", "c = 1", "host = 1"),
  "base/src/clash.ts": lines("one = 2"),
  "base/src/unwanted.ts": lines("unwanted = 2"),
  "base/src/arrived.ts": lines("arrived = 1"),
};

const put = async (root: string, files: Readonly<Record<string, string>>): Promise<void> => {
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }),
  );
};

type Project = Readonly<{
  template: (files: Readonly<Record<string, string>>) => Promise<void>;
  write: (files: Readonly<Record<string, string>>) => Promise<void>;
  read: (path: string) => Promise<string | undefined>;
  commit: () => void;
  upgrade: (options?: Readonly<{ dryRun?: boolean; from?: string }>) => Promise<RunResult>;
  root: string;
}>;

const inProject = async (body: (project: Project) => Promise<void>): Promise<void> => {
  const folder = await mkdtemp(join(tmpdir(), "formation-upgrade-spec-"));
  const root = join(folder, "app");
  const { $schema: _, ...config } = templates.service.config;
  const template = async (files: Readonly<Record<string, string>>): Promise<void> => {
    await rm(join(folder, "mine"), { recursive: true, force: true });
    await put(join(folder, "mine"), {
      "formation.template.json": serializeTemplate({
        ...templates.service,
        label: "Mine",
        config,
        options: {},
      }),
      ...files,
    });
  };
  const git = (...args: readonly string[]): void => {
    execFileSync(
      "git",
      [
        "-c",
        "user.name=spec",
        "-c",
        "user.email=spec@example.test",
        "-c",
        "core.autocrlf=false",
        ...args,
      ],
      { cwd: root, stdio: "pipe" },
    );
  };

  try {
    await template(FIRST);

    const created = await executeCreate(
      "app",
      { template: "./mine", cli: "^0.0.0", force: false, dryRun: false },
      folder,
    );

    expect(created.diagnostics.filter((entry) => entry.severity === "error")).toEqual([]);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "created");
    await body({
      template,
      root,
      write: (files) => put(root, files),
      read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      commit: () => {
        git("add", "-A");
        git("commit", "-qm", "work");
      },
      upgrade: ({ dryRun = false, ...options } = {}) =>
        executeUpgrade(
          { template: "../mine", cli: "^0.0.0", force: false, dryRun, ...options },
          root,
        ),
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

const said = (run: RunResult): string => run.diagnostics.map(({ message }) => message).join("\n");

/** What this project's people did to it: each of the ways a file can be theirs. */
const edited = async (project: Project): Promise<void> => {
  const held = JSON.parse((await project.read("package.json")) ?? "") as {
    dependencies: Readonly<Record<string, string>>;
  };

  await project.write({
    "package.json": JSON.stringify(
      { ...held, dependencies: { ...held.dependencies, ky: "^1.0.0" } },
      null,
      2,
    ),
    "src/server.ts": lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 9"),
    "src/clash.ts": lines("one = 3"),
  });
  await rm(join(project.root, "src/unwanted.ts"));
  project.commit();
};

describe("carrying a template's changes into a project", () => {
  it("takes what nobody edited, merges what both changed, and leaves the rest as it was", () =>
    inProject(async (project) => {
      await edited(project);
      await project.template(SECOND);

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 5"));
      expect(await project.read("src/arrived.ts")).toBe(lines("arrived = 1"));
      expect(await project.read("src/going.ts")).toBeUndefined();
      expect(await project.read("src/server.ts")).toBe(
        lines("port = 2", "a = 1", "b = 1", "c = 1", "host = 9"),
      );
      expect(JSON.parse((await project.read("package.json")) ?? "")).toMatchObject({
        dependencies: { hono: "^4.9.0", ky: "^1.0.0" },
      });

      // One line changed on both sides: the file is untouched, and compiles.
      expect(await project.read("src/clash.ts")).toBe(lines("one = 3"));
      expect(await project.read(".formation/upgrade/src/clash.ts.new")).toBe(lines("one = 2"));
      expect(said(run)).toContain("src/clash.ts is as it was");
      // And what was deleted here stays deleted.
      expect(await project.read("src/unwanted.ts")).toBeUndefined();
    }));

  it("carries a third version into what the second was merged into", () =>
    inProject(async (project) => {
      await edited(project);
      await project.template(SECOND);
      await project.upgrade();
      project.commit();
      await project.template({
        ...SECOND,
        "base/src/server.ts": lines("port = 3", "a = 1", "b = 1", "c = 1", "host = 1"),
      });

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      // The text both sides start from is in no commit: the merge was kept.
      expect(await project.read("src/server.ts")).toBe(
        lines("port = 3", "a = 1", "b = 1", "c = 1", "host = 9"),
      );
    }));

  it("puts back a file a later version has again, after an upgrade that removed it", () =>
    inProject(async (project) => {
      // The second version has no `going.ts`, and nobody had edited it: gone.
      await project.template(SECOND);
      await project.upgrade();
      project.commit();
      expect(await project.read("src/going.ts")).toBeUndefined();
      // And off the record with it. It stayed there with what it had held,
      // and a record with no file reads as "somebody deleted this".
      expect(
        Object.keys(
          (
            JSON.parse((await project.read(".formation/manifest.json")) ?? "{}") as {
              files: Readonly<Record<string, string>>;
            }
          ).files,
        ),
      ).not.toContain("src/going.ts");

      await project.template({ ...SECOND, "base/src/going.ts": lines("going = 3") });

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/going.ts")).toBe(lines("going = 3"));
      expect(said(run)).not.toContain("src/going.ts");
    }));

  it("takes a file that differs from the template's only in how its lines end for the same file", () =>
    inProject(async (project) => {
      // A checkout on Windows, where git writes line endings its own way.
      // The file the second version brings is already there, as that
      // checkout has it, and nothing on record says formation wrote it.
      const theirs = lines("arrived = 1").split("\n").join("\r\n");

      await project.write({ "src/arrived.ts": theirs });
      project.commit();
      await project.template(SECOND);

      const run = await project.upgrade();

      // It was "the same" to the plan and somebody's edit to the delivery,
      // which then wrote nothing at all.
      expect(run.ok, said(run)).toBe(true);
      expect(run.blocked).toBeUndefined();
      // And it is left as the checkout has it.
      expect(await project.read("src/arrived.ts")).toBe(theirs);
    }));

  it("changes nothing the second time, and leaves a project sync has nothing to say to", () =>
    inProject(async (project) => {
      await project.template(SECOND);
      await project.upgrade();

      const again = await project.upgrade();
      const synced = await executeSync({ force: false, dryRun: false }, project.root);

      expect(again.files.filter(({ status }) => status !== "unchanged")).toEqual([]);
      expect(synced.files.filter(({ status }) => status !== "unchanged")).toEqual([]);
    }));

  it("writes nothing on a dry run, and says the same", () =>
    inProject(async (project) => {
      await edited(project);
      await project.template(SECOND);

      const dry = await project.upgrade({ dryRun: true });

      expect(dry.ok, said(dry)).toBe(true);
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 60"));
      expect(await project.read("src/going.ts")).toBe(lines("going = 1"));
      expect(await project.read(".formation/upgrade/src/clash.ts.new")).toBeUndefined();
      expect(said(await project.upgrade())).toBe(said(dry));
    }));

  it("does not merge into work that is in no commit, and then writes nothing at all", () =>
    inProject(async (project) => {
      await edited(project);
      await project.write({
        "src/server.ts": lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 10"),
      });
      await project.template(SECOND);

      const run = await project.upgrade();

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(said(run)).toContain("src/server.ts would be merged");
      expect(said(run)).not.toContain("package.json");
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 60"));
    }));

  it("goes on without git: an edited file is left, and the rest is taken", () =>
    inProject(async (project) => {
      await edited(project);
      await rm(join(project.root, ".git"), { recursive: true, force: true });
      await project.template(SECOND);

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 5"));
      expect(await project.read("src/server.ts")).toContain("port = 1");
      expect(said(run)).toContain("is not at hand to merge from");
      expect(said(run)).toContain("npx @formationjs/cli@<that version> create ../as-created");
    }));

  // Found on a real project: edited before it was first committed, so that its
  // history never held what formation wrote.
  it("merges from a project made again, where the history never held the first text", () =>
    inProject(async (project) => {
      await edited(project);
      await rm(join(project.root, ".git"), { recursive: true, force: true });
      execFileSync("git", ["init", "-q"], { cwd: project.root });
      project.commit();
      await executeCreate(
        "as-created",
        // Another name: its package.json is then not what was written here.
        { template: "./mine", cli: "^0.0.0", name: "other", force: false, dryRun: false },
        dirname(project.root),
      );
      await project.template(SECOND);

      const run = await project.upgrade({ from: "../as-created" });

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/server.ts")).toBe(
        lines("port = 2", "a = 1", "b = 1", "c = 1", "host = 9"),
      );
      expect(said(run)).toContain("package.json is as it was");
    }));

  it("stops before anything where the project's generated files cannot be written again", () =>
    inProject(async (project) => {
      await project.write({ "src/app.ts": "// mine now\n" });
      await project.template(SECOND);

      const run = await project.upgrade();

      expect(run).toMatchObject({ ok: false, problem: "blocked", blocked: ["src/app.ts"] });
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 60"));
    }));
});

describe("a template's entry that needs a key the project's config does not have", () => {
  // The app's entry in a template imports `./theme`, which a sync writes
  // from "theme" under "web" and only where that key is. The config is the
  // project's, so an upgrade does not add the key: it says so.
  const ENTRY = ['import { theme } from "./theme";', "", "export const entry = theme;", ""].join(
    "\n",
  );
  const withWeb = async (project: Project, theme?: unknown): Promise<void> => {
    const held = JSON.parse((await project.read("formation.config.json")) ?? "") as {
      server: Readonly<Record<string, unknown>>;
    };

    await project.write({
      "formation.config.json": JSON.stringify(
        {
          ...held,
          server: { ...held.server, client: "fetch" },
          web: {
            ui: "mui",
            list: "page",
            app: "src/web/pages.tsx",
            ...(theme === undefined ? {} : { theme }),
          },
        },
        null,
        2,
      ),
    });
    project.commit();
  };
  const LEFT =
    'src/web/main.tsx now imports ./theme, the module formation writes from "theme" under "web" in formation.config.json, and this project\'s config has no such key: there is no such module, and the app does not compile until there is. Add "theme": {} under "web" and run formation sync.';

  it("is carried in and said, with the line to add, and is quiet once the key is there", () =>
    inProject(async (project) => {
      await withWeb(project);
      await project.template({ ...SECOND, "base/src/web/main.tsx": ENTRY });

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/web/main.tsx")).toBe(ENTRY);
      expect(await project.read("src/web/theme.ts")).toBeUndefined();
      expect(
        run.diagnostics
          .filter((entry) => entry.code === "project/upgrade-left")
          .map((entry) => [entry.severity, entry.message]),
      ).toEqual([["warning", LEFT]]);

      // The key added, as the message says: the module is written by the
      // sync an upgrade ends with, and there is nothing left to say.
      project.commit();
      await withWeb(project, {});

      const again = await project.upgrade();

      expect(again.ok, said(again)).toBe(true);
      expect(await project.read("src/web/theme.ts")).toContain("export const theme = createTheme(");
      expect(said(again)).not.toContain("./theme");
    }));

  it("is not said of a project whose config has the key already", () =>
    inProject(async (project) => {
      await withWeb(project, { mode: "dark" });
      await project.template({ ...SECOND, "base/src/web/main.tsx": ENTRY });

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(await project.read("src/web/main.tsx")).toBe(ENTRY);
      expect(await project.read("src/web/theme.ts")).toContain('palette: { mode: "dark" }');
      expect(said(run)).not.toContain("./theme");
    }));
});

describe("which template it is", () => {
  it("is on record where it is one of formation's own, and is asked for where nothing says", async () => {
    const folder = await mkdtemp(join(tmpdir(), "formation-upgrade-spec-"));
    const options = { cli: "^0.0.0", force: false, dryRun: false };

    try {
      await executeCreate("app", { ...options, template: "service", version: "9.9.9" }, folder);

      const app = join(folder, "app");
      const manifest = await readFile(join(app, ".formation/manifest.json"), "utf8");

      expect(JSON.parse(manifest)).toMatchObject({ template: { id: "service", version: "9.9.9" } });

      const again = await executeUpgrade(options, app);

      expect(again.ok, said(again)).toBe(true);
      expect(again.files.filter(({ status }) => status !== "unchanged")).toEqual([]);

      // As a project created before it was recorded has it.
      const path = join(app, ".formation/manifest.json");
      const { template: _, ...before } = JSON.parse(await readFile(path, "utf8")) as Readonly<
        Record<string, unknown>
      >;

      await writeFile(path, JSON.stringify(before));

      const untold = await executeUpgrade(options, app);
      const told = await executeUpgrade({ ...options, template: "service" }, app);

      expect(untold).toMatchObject({ ok: false, problem: "usage" });
      expect(said(untold)).toContain("--template service");
      expect(told.files.filter(({ status }) => status !== "unchanged")).toEqual([]);
      expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
        template: { id: "service", name: "app" },
      });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});
