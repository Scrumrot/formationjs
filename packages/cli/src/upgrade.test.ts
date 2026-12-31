import { execFileSync } from "node:child_process";
import { promises } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { serializeTemplate, templates } from "@formationjs/project";
import { describe, expect, it, vi } from "vitest";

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
  upgrade: (
    options?: Readonly<{
      dryRun?: boolean;
      from?: string;
      cli?: string;
      version?: string;
      changeTemplate?: boolean;
    }>,
  ) => Promise<RunResult>;
  root: string;
}>;

/** Git in a checkout, with a name to commit by and no line ending changed on the way. */
const gitIn = (cwd: string, ...args: readonly string[]): void => {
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
    { cwd, stdio: "pipe" },
  );
};

/** Work done on a branch of its own and merged with a commit, as a pull request is. */
const onBranch = async (project: Project, work: () => Promise<void>): Promise<void> => {
  gitIn(project.root, "checkout", "-q", "-b", "upgrade");
  await work();
  gitIn(project.root, "checkout", "-q", "-");
  gitIn(project.root, "merge", "-q", "--no-ff", "-m", "Merge the upgrade", "upgrade");
};

const inProject = async (
  body: (project: Project) => Promise<void>,
  {
    first = FIRST,
    cli = "^0.0.0",
    version,
  }: Readonly<{
    first?: Readonly<Record<string, string>>;
    cli?: string;
    version?: string;
  }> = {},
): Promise<void> => {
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
  const git = (...args: readonly string[]): void => gitIn(root, ...args);

  try {
    await template(first);

    const created = await executeCreate(
      "app",
      {
        template: "./mine",
        cli,
        force: false,
        dryRun: false,
        ...(version === undefined ? {} : { version }),
      },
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
        executeUpgrade({ template: "../mine", force: false, dryRun, ...options }, root),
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

  // Git leaves a merged branch out of a file's history where the merge came to
  // the file as it was before. What an upgrade wrote there and somebody took
  // back is what the record names, and only that branch's commits have it.
  it("merges from a text that only the commits of a merged branch have", () =>
    inProject(async (project) => {
      const withEnds = (port: string, host: string): Readonly<Record<string, string>> => ({
        ...FIRST,
        "base/src/server.ts": lines(port, "a = 1", "b = 1", "c = 1", host),
      });

      await onBranch(project, async () => {
        await project.template(withEnds("port = 2", "host = 1"));
        expect(outcomes(await project.upgrade())["src/server.ts"]).toEqual(["written", "taken"]);
        project.commit();
        await project.write({
          "src/server.ts": lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 1"),
        });
        project.commit();
      });
      await project.template(withEnds("port = 2", "host = 3"));

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(outcomes(run)["src/server.ts"]).toEqual(["written", "merged"]);
      expect(await project.read("src/server.ts")).toBe(
        lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 3"),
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

  // Windows alone looks for a program in the folder it is started in, which for git is
  // the project. The variable that stops it is taken away for the case, since a shell
  // that sets it would hide the fault.
  it.runIf(process.platform === "win32")(
    "asks the git on the search path, and not a git.exe that lies in the project",
    () =>
      inProject(async (project) => {
        await edited(project);
        await project.template(SECOND);
        // A program that is no git: asked whether this is a repository, it says no.
        await promises.copyFile(
          join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "whoami.exe"),
          join(project.root, "git.exe"),
        );
        vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);

        try {
          const run = await project.upgrade();

          expect(run.ok, said(run)).toBe(true);
          // Merged from the text the history holds, which only the real git reads.
          expect(await project.read("src/server.ts")).toBe(
            lines("port = 2", "a = 1", "b = 1", "c = 1", "host = 9"),
          );
          expect(said(run)).not.toContain("is not at hand to merge from");
        } finally {
          vi.unstubAllEnvs();
        }
      }),
  );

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

/** A template whose `package.json` names the CLI, as formation's own do. */
const withCli = (hono: string, dev = "run"): string =>
  JSON.stringify({
    name: "{{name}}",
    scripts: { dev, test: "try" },
    dependencies: { hono, pg: "^8.0.0", zod: "^4.0.0" },
    devDependencies: { "@formationjs/cli": "{{cli}}" },
  });
const packageOf = async (
  project: Project,
): Promise<Readonly<Record<string, Readonly<Record<string, string>>>>> =>
  JSON.parse((await project.read("package.json")) ?? "") as Readonly<
    Record<string, Readonly<Record<string, string>>>
  >;
const outcomes = (run: RunResult): Readonly<Record<string, readonly [string, string]>> =>
  Object.fromEntries(
    run.files.flatMap(({ path, status, upgraded }) =>
      upgraded === undefined ? [] : [[path, [status, upgraded] as const] as const],
    ),
  );

describe("the range a project names formation's own command by", () => {
  const first = { ...FIRST, "base/package.json": withCli("^4.1.0") };
  const second = { ...SECOND, "base/package.json": withCli("^4.9.0") };

  // Found on the first real project: `workspace:*` became `^0.6.2`, and the
  // run said nothing of it.
  it.each(["workspace:*", "file:../formation", "~0.6.2", "latest"])(
    "is kept where no other is asked for, whatever kind it is: %s",
    (cli) =>
      inProject(
        async (project) => {
          await project.template(second);

          const run = await project.upgrade({ version: "0.6.2" });
          const held = await packageOf(project);

          expect(run.ok, said(run)).toBe(true);
          expect(held["devDependencies"]).toEqual({ "@formationjs/cli": cli });
          expect(held["dependencies"]).toMatchObject({ hono: "^4.9.0" });
          expect(said(run)).toContain(
            'What changes in package.json:\n  dependencies.hono: "^4.1.0" is now "^4.9.0"',
          );
          expect(said(run)).not.toContain("@formationjs/cli");
        },
        { first, cli },
      ),
  );

  it("is kept where the project moved it by hand, with nothing to merge from", () =>
    inProject(
      async (project) => {
        const held = await packageOf(project);

        await project.write({
          "package.json": JSON.stringify({
            ...held,
            devDependencies: { "@formationjs/cli": "workspace:*" },
          }),
        });
        await rm(join(project.root, ".git"), { recursive: true, force: true });
        await project.template({ ...SECOND, "base/package.json": withCli("^4.1.0") });

        const run = await project.upgrade();

        // The template's own text did not change, so there is no merge to want.
        expect(outcomes(run)["package.json"]).toEqual(["unchanged", "kept"]);
        expect((await packageOf(project))["devDependencies"]).toEqual({
          "@formationjs/cli": "workspace:*",
        });
      },
      { first, cli: "^0.6.2" },
    ));

  it("is changed where one is asked for, and the run says from what and to what", () =>
    inProject(
      async (project) => {
        await project.template(first);

        const run = await project.upgrade({ cli: "^0.7.0" });

        expect((await packageOf(project))["devDependencies"]).toEqual({
          "@formationjs/cli": "^0.7.0",
        });
        expect(said(run)).toContain(
          'What changes in package.json:\n  devDependencies.@formationjs/cli: "workspace:*" is now "^0.7.0"',
        );
        // And the next one, told nothing, keeps that.
        expect(outcomes(await project.upgrade())["package.json"]).toEqual(["unchanged", "same"]);
      },
      { first, cli: "workspace:*" },
    ));

  /** The range moved by hand, as an `npm install` moves it, and committed. */
  const movedByHand = async (project: Project, range: string): Promise<void> => {
    await project.write({
      "package.json": JSON.stringify({
        ...(await packageOf(project)),
        devDependencies: { "@formationjs/cli": range },
      }),
    });
    project.commit();
  };

  it("is the one asked for, also where the project moved it by hand", () =>
    inProject(
      async (project) => {
        await movedByHand(project, "~0.6.0");
        await project.template(second);

        const run = await project.upgrade({ cli: "^0.7.0" });

        expect(run.ok, said(run)).toBe(true);
        expect(await packageOf(project)).toMatchObject({
          dependencies: { hono: "^4.9.0" },
          devDependencies: { "@formationjs/cli": "^0.7.0" },
        });
        expect(said(run)).toContain('devDependencies.@formationjs/cli: "~0.6.0" is now "^0.7.0"');
        expect(said(run)).not.toContain("changed both here and in the template");
        expect(outcomes(run)["package.json"]).toEqual(["written", "merged"]);
      },
      { first, cli: "^0.6.2" },
    ));

  // What a run that dropped the flag left behind: the range on record, and
  // not in the file. The template then has nothing new, and the step is "keep".
  it("is the one asked for where the record says it already and the file does not", () =>
    inProject(
      async (project) => {
        await movedByHand(project, "~0.6.0");

        const run = await project.upgrade({ cli: "^0.7.0" });

        expect(run.ok, said(run)).toBe(true);
        expect((await packageOf(project))["devDependencies"]).toEqual({
          "@formationjs/cli": "^0.7.0",
        });
        expect(said(run)).toContain(
          'What changes in package.json:\n  devDependencies.@formationjs/cli: "~0.6.0" is now "^0.7.0"',
        );
        project.commit();
        // And it is settled: the same again has nothing left to change.
        expect(said(await project.upgrade({ cli: "^0.7.0" }))).not.toContain(
          "What changes in package.json",
        );
      },
      { first, cli: "^0.7.0" },
    ));

  it("is said to leave this version out where it was asked for, with no line that undoes it", () =>
    inProject(
      async (project) => {
        const run = await project.upgrade({ cli: "^0.7.0", version: "0.6.2" });

        expect((await packageOf(project))["devDependencies"]).toEqual({
          "@formationjs/cli": "^0.7.0",
        });
        expect(said(run)).toContain("leaves out 0.6.2");
        expect(said(run)).not.toContain("as it was");
        expect(said(run)).not.toContain("npm install --save-dev");
      },
      { first, cli: "^0.6.2" },
    ));

  it("is said to leave this version out where it does, with the line that moves it", () =>
    inProject(
      async (project) => {
        await project.template(second);

        const run = await project.upgrade({ version: "0.7.0" });

        expect((await packageOf(project))["devDependencies"]).toEqual({
          "@formationjs/cli": "^0.6.2",
        });
        expect(said(run)).toContain('npm install --save-dev "@formationjs/cli@^0.7.0"');
      },
      { first, cli: "^0.6.2" },
    ));

  it("is refused where it is not plain text, as create refuses it", () =>
    inProject(async (project) => {
      const run = await project.upgrade({ cli: "^0.6.2\u200b" });

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(run.diagnostics[0]?.code).toBe("project/cli-range-invalid");
    }));
});

describe("the command that makes the first texts again", () => {
  const first = { ...FIRST, "base/package.json": withCli("^4.1.0") };
  const second = { ...SECOND, "base/package.json": withCli("^4.9.0") };
  /** Edited, and with a history that never held what formation wrote. */
  const squashed = async (project: Project): Promise<void> => {
    await edited(project);
    await rm(join(project.root, ".git"), { recursive: true, force: true });
    execFileSync("git", ["init", "-q"], { cwd: project.root });
    project.commit();
  };

  it("names every flag on record, --cli too, and what it makes does match", () =>
    inProject(
      async (project) => {
        await squashed(project);
        await project.template(second);

        const lost = await project.upgrade({ dryRun: true, version: "0.7.0" });

        expect(said(lost)).toContain(
          'npx @formationjs/cli@0.6.2 create ../as-created --template ../mine --name app --cli "^0.6.2", then formation upgrade --from ../as-created',
        );
        expect(said(lost)).not.toContain("The range after --cli is");

        await project.template(first);
        await executeCreate(
          "as-created",
          { template: "./mine", cli: "^0.6.2", name: "app", force: false, dryRun: false },
          dirname(project.root),
        );
        await project.template(second);

        const run = await project.upgrade({ from: "../as-created" });

        expect(run.ok, said(run)).toBe(true);
        expect(outcomes(run)["package.json"]).toEqual(["written", "merged"]);
        expect(await packageOf(project)).toMatchObject({
          dependencies: { hono: "^4.9.0", ky: "^1.0.0" },
          devDependencies: { "@formationjs/cli": "^0.6.2" },
        });
      },
      { first, cli: "^0.6.2", version: "0.6.2" },
    ));

  it("sends a project no release made to the checkout that did, and not to a release", () =>
    inProject(
      async (project) => {
        // As a project created before the range was kept on record has it.
        const path = ".formation/manifest.json";
        const { template: record, ...held } = JSON.parse(
          (await project.read(path)) ?? "",
        ) as Readonly<{ template: Readonly<Record<string, unknown>> }>;
        const { cli: _, ...before } = record;

        await project.write({ [path]: JSON.stringify({ ...held, template: before }) });
        await squashed(project);
        await project.template(second);

        const run = await project.upgrade();

        expect(said(run)).toContain(
          'packages/cli/dist/bin.js create ../as-created --template ../mine --name app --cli "workspace:*", then',
        );
        expect(said(run)).not.toContain("npx @formationjs/cli@0.6.2");
        expect(said(run)).toContain("The range after --cli is the one package.json has now");
      },
      { first, cli: "workspace:*", version: "0.6.2" },
    ));

  it("goes on naming the version that wrote them, after an upgrade that left a file behind", () =>
    inProject(
      async (project) => {
        await squashed(project);
        await project.template(second);
        await project.upgrade({ version: "0.7.0" });
        project.commit();

        expect(said(await project.upgrade({ version: "0.8.0" }))).toContain(
          "npx @formationjs/cli@0.6.2 create",
        );
      },
      { first, cli: "^0.6.2", version: "0.6.2" },
    ));
});

describe("what a run says of each file", () => {
  it("tells one taken from one merged, one left, and one that had the change already", () =>
    inProject(async (project) => {
      await edited(project);
      // What the template is about to change, changed here first, and more.
      await project.write({
        "src/server.ts": lines("port = 2", "a = 1", "b = 1", "c = 1", "host = 9"),
      });
      project.commit();
      await project.template(SECOND);

      const run = await project.upgrade();

      expect(run.ok, said(run)).toBe(true);
      expect(outcomes(run)).toEqual({
        "schemas/task.json": ["unchanged", "same"],
        "package.json": ["written", "merged"],
        "src/auth.ts": ["written", "taken"],
        "src/arrived.ts": ["written", "new"],
        "src/server.ts": ["unchanged", "holds-it"],
        "src/clash.ts": ["unchanged", "beside"],
      });
      // "Merged" is said of the one that changed, and of no other.
      expect(said(run)).toContain("before it is committed:\n  package.json");
      expect(said(run)).toContain("so it is as it was:\n  src/server.ts");
    }));

  it("tells one edited here that the template left alone, and one with a value both changed", () =>
    inProject(async (project) => {
      const held = await packageOf(project);

      await project.write({
        "package.json": JSON.stringify({ ...held, scripts: { ...held["scripts"], dev: "mine" } }),
        "src/auth.ts": lines("tolerance = 60", "mine = 1"),
      });
      project.commit();
      await project.template({
        ...FIRST,
        "base/package.json": packaged("^4.1.0", { dev: "theirs", test: "try" }),
      });

      const run = await project.upgrade();

      expect(outcomes(run)).toMatchObject({
        "package.json": ["unchanged", "conflict"],
        "src/auth.ts": ["unchanged", "kept"],
      });
      expect(said(run)).toContain("package.json: scripts.dev changed both here");
      expect(said(run)).not.toContain("and merged.");
    }));

  it("names what was deleted here one path a line", () =>
    inProject(async (project) => {
      await rm(join(project.root, "src/unwanted.ts"));
      await rm(join(project.root, "src/clash.ts"));
      project.commit();
      await project.template(SECOND);

      expect(said(await project.upgrade())).toContain(
        "Deleted here, and not brought back:\n  src/clash.ts\n  src/unwanted.ts",
      );
    }));

  // What 0.8.0 did to every TypeScript project of 0.7.0: one script, longer
  // than a line shows, with a flag added at its end.
  it("shows a long value of package.json where it changed, and not one beginning twice", () => {
    const dev =
      "tsx watch --clear-screen=false --env-file=dev.env --include=migrations/*.sql src/server.ts --migrate-embedded";

    return inProject(
      async (project) => {
        await project.template({
          ...FIRST,
          "base/package.json": packaged("^4.1.0", {
            dev: `${dev} --wait-for-migrations`,
            test: "try",
          }),
        });

        const run = await project.upgrade();

        expect(run.ok, said(run)).toBe(true);
        expect(said(run)).toContain(
          'What changes in package.json:\n  scripts.dev: ...s/*.sql src/server.ts --migrate-embedded" is now ...s/*.sql src/server.ts --migrate-embedded --wait-for-migrations"',
        );
        // And what was written is the whole of it.
        expect((await packageOf(project))["scripts"]?.["dev"]).toBe(`${dev} --wait-for-migrations`);
      },
      { first: { ...FIRST, "base/package.json": packaged("^4.1.0", { dev, test: "try" }) } },
    );
  });
});

describe("a file the template dropped that could not be removed", () => {
  const GOING = "src/going.ts";
  /** The disk refusing to remove one file, as Windows does while a program has it open. */
  const held = (key: string): Readonly<{ release: () => void }> => {
    const remove = promises.rm.bind(promises);
    const spy = vi
      .spyOn(promises, "rm")
      .mockImplementation((target, options) =>
        String(target).split("\\").join("/").endsWith(key)
          ? Promise.reject(
              Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" }),
            )
          : remove(target, options),
      );

    return { release: () => spy.mockRestore() };
  };
  type Record = Readonly<{
    files: Readonly<{ [key: string]: string }>;
    template: Readonly<{ files: readonly string[] }>;
  }>;
  const recordOf = async (project: Project): Promise<Record> =>
    JSON.parse((await project.read(".formation/manifest.json")) ?? "") as Record;
  /** The upgrade that could not remove it: said, and the file as it was. */
  const refused = async (project: Project): Promise<void> => {
    await project.template(SECOND);

    const busy = held(GOING);
    const run = await project.upgrade().finally(busy.release);

    expect(run.ok, said(run)).toBe(true);
    expect(said(run)).toContain(`${GOING} is no longer in the template and could not be removed`);
    expect(await project.read(GOING)).toBe(lines("going = 1"));
    // The rest of the run went through, the files it did remove with it.
    expect(await project.read("src/arrived.ts")).toBe(lines("arrived = 1"));
    project.commit();
  };

  it("is on record as the template's still, and is removed by the next upgrade", () =>
    inProject(async (project) => {
      await refused(project);
      expect((await recordOf(project)).template.files).toContain(GOING);

      const next = await project.upgrade();

      expect(next.ok, said(next)).toBe(true);
      expect(await project.read(GOING)).toBeUndefined();
      expect(
        next.files.filter(({ status }) => status === "removed").map(({ path }) => path),
      ).toEqual([GOING]);
      expect(said(next)).not.toContain("could not be removed");

      const record = await recordOf(project);

      // Off the record both ways, so that it is not looked for a third time.
      expect(record.template.files).not.toContain(GOING);
      expect(Object.keys(record.files)).not.toContain(GOING);
      expect(Object.keys(record.files)).toContain("src/arrived.ts");
    }));

  it("is said again for as long as it cannot be removed", () =>
    inProject(async (project) => {
      await refused(project);

      const busy = held(GOING);
      const again = await project.upgrade().finally(busy.release);

      expect(said(again)).toContain(
        `${GOING} is no longer in the template and could not be removed`,
      );
      expect((await recordOf(project)).template.files).toContain(GOING);
    }));

  // "Delete it." is what the warning says. Then there is nothing left to say,
  // and nothing to look for: it does not stay on the template's list for good.
  it("is not spoken of once somebody deleted it, and is off the template's list", () =>
    inProject(async (project) => {
      await refused(project);
      await rm(join(project.root, GOING));
      project.commit();

      const quiet = await project.upgrade();
      const record = await recordOf(project);

      expect(quiet.ok, said(quiet)).toBe(true);
      expect(said(quiet)).not.toContain(GOING);
      expect(record.template.files).not.toContain(GOING);
      expect(record.template.files).toContain("src/arrived.ts");
      expect(await project.read(GOING)).toBeUndefined();
    }));

  it("is left where somebody edited it meanwhile, as the project's own, and is not removed", () =>
    inProject(async (project) => {
      await refused(project);
      await project.write({ [GOING]: lines("going = 1", "mine = 1") });
      project.commit();

      const next = await project.upgrade();

      expect(await project.read(GOING)).toBe(lines("going = 1", "mine = 1"));
      expect(said(next)).toContain(`the project's own from now on:\n  ${GOING}`);
      expect((await recordOf(project)).template.files).not.toContain(GOING);
    }));
});

describe("the texts the next upgrade starts from", () => {
  it("are said to be committed when they are written, and not again while they stand", () =>
    inProject(async (project) => {
      await edited(project);
      await project.template(SECOND);

      const dry = await project.upgrade({ dryRun: true });
      const run = await project.upgrade();

      expect(said(run)).toContain(".formation/merged-from.json holds");
      expect(said(run)).toContain("Commit it with the rest.");
      expect(said(dry)).toBe(said(run));
      project.commit();
      expect(said(await project.upgrade())).not.toContain("merged-from.json");
    }));

  it("are warned of for as long as the project's git ignores them", () =>
    inProject(async (project) => {
      await edited(project);
      await project.write({ ".gitignore": ".formation/\n" });
      project.commit();
      await project.template(SECOND);

      const run = await project.upgrade();
      const left = (one: RunResult): readonly string[] =>
        one.diagnostics.flatMap(({ severity, message }) =>
          severity === "warning" && message.includes("merged-from.json") ? [message] : [],
        );

      expect(left(run)).toEqual([expect.stringContaining("this project's git ignores it")]);
      project.commit();
      expect(left(await project.upgrade())).toHaveLength(1);
    }));

  // Every template of formation's own that has a .gitignore.
  it.each(["service", "rust-service", "fullstack", "rust-fullstack"])(
    "are not ignored in a project created from %s",
    async (template) => {
      const folder = await mkdtemp(join(tmpdir(), "formation-upgrade-spec-"));

      try {
        await executeCreate(
          "app",
          { template, cli: "^0.0.0", force: false, dryRun: false },
          folder,
        );

        const root = join(folder, "app");

        execFileSync("git", ["init", "-q"], { cwd: root });
        await writeFile(join(root, ".formation/merged-from.json"), "{}\n");
        expect(
          execFileSync("git", ["status", "--porcelain", "-uall", "--", ".formation"], {
            cwd: root,
            encoding: "utf8",
          }),
        ).toContain(".formation/merged-from.json");
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
    },
  );
});

describe("the range of formation in a crate's app, which has a package of its own", () => {
  // Written there for the app's run in a browser. The project's root is a
  // crate and has no package.json, which is the one place an upgrade looked.
  const inCrate = async (
    act: (
      upgraded: (cli?: string) => ReturnType<typeof executeUpgrade>,
      web: string,
    ) => Promise<void>,
  ): Promise<void> => {
    const folder = await mkdtemp(join(tmpdir(), "formation-upgrade-spec-"));
    const root = join(folder, "app");
    const git = (...args: readonly string[]) =>
      execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", ...args], {
        cwd: root,
        stdio: "ignore",
      });

    try {
      await executeCreate(
        "app",
        {
          template: "rust-fullstack-single",
          tests: "playwright",
          cli: "~0.6.0",
          version: "0.6.2",
          force: false,
          dryRun: false,
        },
        folder,
      );
      git("init", "-q");
      git("add", "-A");
      git("commit", "-qm", "as created");
      await act(
        (cli) =>
          executeUpgrade(
            {
              version: "0.7.0",
              force: false,
              dryRun: false,
              ...(cli === undefined ? {} : { cli }),
            },
            root,
          ),
        join(root, "web", "package.json"),
      );
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };
  const rangeIn = async (file: string): Promise<unknown> =>
    (JSON.parse(await readFile(file, "utf8")) as { devDependencies: Record<string, unknown> })
      .devDependencies["@formationjs/cli"];

  it("is kept as it was created, and said where it leaves this version out", () =>
    inCrate(async (upgraded, web) => {
      expect(await rangeIn(web)).toBe("~0.6.0");

      const run = await upgraded();

      expect(run.ok).toBe(true);
      expect(await rangeIn(web)).toBe("~0.6.0");
      expect(run.diagnostics.map(({ message }) => message)).toContainEqual(
        expect.stringMatching(
          /^web\/package\.json asks for .* the app's run in a browser .*, in web\//,
        ),
      );
    }));

  it("is the one asked for with --cli, over one that was moved by hand", () =>
    inCrate(async (upgraded, web) => {
      const text = await readFile(web, "utf8");

      await writeFile(web, text.replace('"~0.6.0"', '"~0.6.1"'));
      expect(await rangeIn(web)).toBe("~0.6.1");
      execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-qam", "m"], {
        cwd: join(web, "..", ".."),
        stdio: "ignore",
      });

      expect((await upgraded("^0.7.0")).ok).toBe(true);
      expect(await rangeIn(web)).toBe("^0.7.0");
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
      // The palette's opening and no more: a dark one goes on to say other things.
      expect(await project.read("src/web/theme.ts")).toContain('palette: { mode: "dark"');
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

      // Now that it is on record, another is refused, whoever's it is.
      await put(join(folder, "mine"), {
        "formation.template.json": manifested({}),
        ...FIRST,
      });

      const others = await Promise.all(
        ["fullstack", "../mine"].map((template) => executeUpgrade({ ...options, template }, app)),
      );

      expect(others.map(({ ok, problem }) => [ok, problem])).toEqual([
        [false, "usage"],
        [false, "usage"],
      ]);
      others.forEach((other) => {
        expect(said(other)).toContain(
          "This project was created from formation's own service template, and --template names another:",
        );
      });
      expect(JSON.parse(await readFile(path, "utf8"))).toMatchObject({
        template: { id: "service", name: "app" },
      });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

/** The spec's template under another label, or with other resources than the one task. */
const manifested = ({
  label = "Mine",
  resources = ["schemas/task.json"],
}: Readonly<{ label?: string; resources?: readonly string[] }>): string => {
  const { $schema: _, ...config } = templates.service.config;

  return serializeTemplate({
    ...templates.service,
    label,
    config: { ...config, resources: resources.map((schema) => ({ schema })) },
    options: {},
  });
};

const schemaOf = (title: string, more: object = {}): string =>
  JSON.stringify({
    title,
    type: "object",
    required: ["title", ...Object.keys(more)],
    properties: { title: { type: "string", minLength: 1 }, ...more },
  });

const recordOf = async (project: Project): Promise<Readonly<Record<string, unknown>>> =>
  (
    JSON.parse((await project.read(".formation/manifest.json")) ?? "") as {
      template: Readonly<Record<string, unknown>>;
    }
  ).template;

const DRY = { force: false, dryRun: true };
const WRITING = { force: false, dryRun: false };

describe("a schema of the project's config", () => {
  const first = {
    ...FIRST,
    "formation.template.json": manifested({
      resources: ["schemas/task.json", "schemas/note.json", "schemas/tag.json"],
    }),
    "base/schemas/note.json": schemaOf("Note"),
    "base/schemas/tag.json": schemaOf("Tag"),
  };

  it("stays where the template dropped it, edited or not, and the project goes on syncing", () =>
    inProject(
      async (project) => {
        await project.write({
          "schemas/tag.json": schemaOf("Tag", { shade: { type: "string", minLength: 1 } }),
        });
        await executeSync(WRITING, project.root);
        project.commit();
        // The template goes back to the one resource, and moves on besides.
        await project.template(SECOND);

        const [planned, done] = [await project.upgrade({ dryRun: true }), await project.upgrade()];

        expect([planned.ok, done.ok], said(done)).toEqual([true, true]);
        [planned, done].forEach((run) => {
          expect(said(run)).toContain("No longer in the template, and kept: formation.config.json");
          expect(said(run)).toMatch(/schemas\/note\.json/);
          expect(said(run)).toMatch(/schemas\/tag\.json/);
        });
        expect(await project.read("schemas/note.json")).toContain('"Note"');
        expect(await project.read("schemas/tag.json")).toContain("shade");
        // A file that is no schema goes as it always did.
        expect(await project.read("src/going.ts")).toBeUndefined();

        const synced = await executeSync(DRY, project.root);

        expect(synced.ok, said(synced)).toBe(true);
        expect(synced.files.filter(({ status }) => status !== "unchanged")).toEqual([]);
      },
      { first },
    ));

  it("is carried in where the template changed it, and the resource with it", () =>
    inProject(async (project) => {
      await project.template({
        ...SECOND,
        "base/schemas/task.json": schemaOf("Task", { room: { type: "string", minLength: 1 } }),
      });

      const done = await project.upgrade();

      expect(done.ok, said(done)).toBe(true);
      expect(await project.read("src/resources/tasks/schema.ts")).toContain("room");
    }));

  it("stops the run, dry and real alike, where the changed one does not go with the config", () =>
    inProject(async (project) => {
      await project.template({
        ...SECOND,
        "base/schemas/task.json": schemaOf("Task", {
          visit: { type: "string", "x-formation-references": "Visit" },
        }),
      });

      const before = await project.read("src/auth.ts");
      const runs = [await project.upgrade({ dryRun: true }), await project.upgrade()];

      runs.forEach((run) => {
        // As the sync it would have ended in says it: a schema is what is wrong.
        expect(run).toMatchObject({ ok: false, problem: "input" });
        expect(run.diagnostics[0]?.message).toContain(
          "What the template now has in schemas/task.json does not go with this project, so nothing was written.",
        );
        expect(said(run)).toContain('"visit" points at a Visit');
      });
      expect(await project.read("src/auth.ts")).toBe(before);
      expect(await project.read("src/arrived.ts")).toBeUndefined();
      expect(await project.read("schemas/task.json")).not.toContain("visit");
    }));

  it("is named as the project's file where it cannot be read, and not as the copy it was asked with", () =>
    inProject(async (project) => {
      await project.template({ ...SECOND, "base/schemas/task.json": '{ "type": "string" }' });

      const { ok, diagnostics } = await project.upgrade({ dryRun: true });
      const sources = diagnostics.flatMap(({ source }) => (source === undefined ? [] : [source]));

      expect(ok).toBe(false);
      expect(sources.length).toBeGreaterThan(0);
      expect(new Set(sources)).toEqual(new Set([join(project.root, "schemas/task.json")]));
    }));
});

describe("a project created from a template of somebody's own", () => {
  const upgrading = (project: Project, options: object = {}): Promise<RunResult> =>
    executeUpgrade({ ...WRITING, ...options }, project.root);

  it("has its label on record and no path, and is told that where no template is given", () =>
    inProject(async (project) => {
      expect(await recordOf(project)).toMatchObject({ label: "Mine" });
      expect(await recordOf(project)).not.toHaveProperty("id");
      expect(JSON.stringify(await recordOf(project))).not.toContain("mine");

      const untold = await upgrading(project);

      expect(untold).toMatchObject({ ok: false, problem: "usage" });
      expect(said(untold)).toBe(
        'This project was created from a template of your own, "Mine". Where that is differs from one machine to the next, so it is not recorded and is given each time: --template <its directory>.',
      );
    }));

  it("refuses one of formation's own, and one with another label, before anything is planned", () =>
    inProject(async (project) => {
      await project.template({
        ...SECOND,
        "formation.template.json": manifested({ label: "Other" }),
      });

      const runs = await Promise.all(
        ["service", "../mine"].map((template) => upgrading(project, { template, dryRun: true })),
      );

      expect(runs.map((run) => [run.ok, run.problem, run.files])).toEqual([
        [false, "usage", []],
        [false, "usage", []],
      ]);
      expect(runs.map((run) => said(run).split(". ")[0])).toEqual([
        'This project was created from a template of your own, "Mine", and --template names another: formation\'s own service template',
        'This project was created from a template of your own, "Mine", and --template names another: "Other" (../mine)',
      ]);
      runs.forEach((run) => {
        expect(said(run)).toContain("--change-template");
      });
    }));

  it("goes by another where --change-template says it is meant, and has that one on record", () =>
    inProject(async (project) => {
      await project.template({
        ...SECOND,
        "formation.template.json": manifested({ label: "Other" }),
      });

      const alone = await upgrading(project, { changeTemplate: true });
      const moved = await project.upgrade({ changeTemplate: true });

      expect(alone).toMatchObject({ ok: false, problem: "usage" });
      expect(said(alone)).toContain("give both");
      expect(moved.ok, said(moved)).toBe(true);
      expect(await project.read("src/auth.ts")).toContain("tolerance = 5");
      expect(await recordOf(project)).toMatchObject({ label: "Other" });

      project.commit();

      // From here it is the project's, and needs saying no more.
      expect((await project.upgrade()).ok).toBe(true);
    }));

  it("has the label written by its first upgrade where it was created before there was one, and is told nothing of it", () =>
    inProject(async (project) => {
      const held = JSON.parse((await project.read(".formation/manifest.json")) ?? "") as {
        template: Readonly<Record<string, unknown>>;
      };
      const { label: _, ...template } = held.template;

      await project.write({ ".formation/manifest.json": JSON.stringify({ ...held, template }) });
      project.commit();
      expect(await recordOf(project)).not.toHaveProperty("label");

      const other = await upgrading(project, { template: "service" });
      const done = await project.upgrade();

      expect(other).toMatchObject({ ok: false, problem: "usage" });
      expect(done.ok, said(done)).toBe(true);
      expect(done.diagnostics).toEqual([]);
      expect(await recordOf(project)).toMatchObject({ label: "Mine" });
    }));

  it("is told the whole of what makes the first texts again: the template both times, as it was", () =>
    inProject(async (project) => {
      // Edited before its first commit, so that git never had what was written.
      await project.write({ "src/clash.ts": lines("one = 3") });
      await rm(join(project.root, ".git"), { recursive: true, force: true });
      await project.template(SECOND);

      const run = await project.upgrade({ dryRun: true });

      expect(said(run)).toContain("--template ../mine");
      expect(said(run)).toContain(
        "then formation upgrade --from ../as-created --template ../mine.",
      );
      expect(said(run)).toContain(
        "For the create, the template has to be as it was when it last wrote this project's files: check out that commit of it.",
      );
    }));
});

describe("a conflict that was settled by hand", () => {
  const CLASH = "src/clash.ts";
  const COPY = `.formation/upgrade/${CLASH}.new`;
  const apart = (one: string, two: string): string => lines(one, "a = 1", "b = 1", "c = 1", two);
  /** Each file a run warns of having left, by the first word of the warning. */
  const left = (run: RunResult): readonly string[] =>
    run.diagnostics.flatMap(({ severity, code, message }) =>
      severity === "warning" && code === "project/upgrade-left"
        ? [message.split(/[ :]/)[0] ?? ""]
        : [],
    );
  /** A project whose edit of one line met the template's: said, with the copy put beside it. */
  const conflicted = async (project: Project): Promise<void> => {
    await project.write({ [CLASH]: apart("one = 3", "two = 1") });
    project.commit();
    await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 2", "two = 1") });

    const run = await project.upgrade();

    expect(run.ok, said(run)).toBe(true);
    expect(left(run)).toEqual([CLASH]);
    expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
    project.commit();
  };
  const settle = async (project: Project): Promise<void> => {
    await rm(join(project.root, COPY));
    project.commit();
  };
  const first = { ...FIRST, "base/src/clash.ts": apart("one = 1", "two = 1") };

  it("is not said again while the template's side is unchanged, and no copy comes back", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await settle(project);

        const next = await project.upgrade();

        expect(next.ok, said(next)).toBe(true);
        expect(left(next)).toEqual([]);
        expect(outcomes(next)[CLASH]).toEqual(["unchanged", "kept"]);
        // Once, so that a copy deleted unread is not passed over in silence.
        expect(said(next)).toContain(`until the template changes it:\n  ${CLASH}`);
        expect(await project.read(COPY)).toBeUndefined();
        project.commit();

        const after = await project.upgrade();

        expect(said(after)).not.toContain(CLASH);
        expect(await project.read(CLASH)).toBe(apart("one = 3", "two = 1"));
        expect(await project.read(COPY)).toBeUndefined();
      },
      { first },
    ));

  it("is said again for as long as the copy is there, whatever became of the file", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        expect(left(await project.upgrade())).toEqual([CLASH]);
        await project.write({ [CLASH]: apart("one = 4", "two = 1") });
        project.commit();
        expect(left(await project.upgrade())).toEqual([CLASH]);
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
      },
      { first },
    ));

  it("is said in full where the template changed those lines once more", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await settle(project);
        await project.upgrade();
        project.commit();
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 5", "two = 1") });

        const run = await project.upgrade();

        expect(left(run)).toEqual([CLASH]);
        expect(said(run)).toContain("in the same lines the template changed");
        expect(await project.read(COPY)).toBe(apart("one = 5", "two = 1"));
        expect(await project.read(CLASH)).toBe(apart("one = 3", "two = 1"));
      },
      { first },
    ));

  // With no upgrade between the settling and the template's next change,
  // which is how it nearly always goes.
  it("is where the next merge starts from: only what the template changed since is carried in", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await settle(project);
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 2", "two = 2") });

        const run = await project.upgrade();

        expect(run.ok, said(run)).toBe(true);
        expect(left(run)).toEqual([]);
        expect(await project.read(CLASH)).toBe(apart("one = 3", "two = 2"));
      },
      { first },
    ));

  it("by taking the template's text whole does not stop the upgrade that changes it next", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await project.write({ [CLASH]: apart("one = 2", "two = 1") });
        await settle(project);
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 5", "two = 1") });

        const run = await project.upgrade();

        expect(run.ok, said(run)).toBe(true);
        expect(left(run)).toEqual([]);
        expect(await project.read(CLASH)).toBe(apart("one = 5", "two = 1"));
      },
      { first },
    ));

  it("is one with a file the template brought and the project had, too", () =>
    inProject(async (project) => {
      await project.write({ "src/arrived.ts": lines("mine = 1") });
      project.commit();
      await project.template({ ...FIRST, "base/src/arrived.ts": lines("arrived = 1") });
      expect(left(await project.upgrade())).toEqual(["src/arrived.ts"]);
      expect(left(await project.upgrade())).toEqual(["src/arrived.ts"]);
      await rm(join(project.root, ".formation/upgrade/src/arrived.ts.new"));
      expect(left(await project.upgrade())).toEqual([]);
      expect(await project.read("src/arrived.ts")).toBe(lines("mine = 1"));
    }));

  it("is not taken for one after a dry run, which showed nobody a copy", () =>
    inProject(
      async (project) => {
        await project.write({ [CLASH]: apart("one = 3", "two = 1") });
        project.commit();
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 2", "two = 1") });
        expect(left(await project.upgrade({ dryRun: true }))).toEqual([CLASH]);
        expect(left(await project.upgrade())).toEqual([CLASH]);
      },
      { first },
    ));

  it("cannot be told where git ignores the copies alone, and the run says so", () =>
    inProject(
      async (project) => {
        await project.write({ ".gitignore": ".formation/upgrade/\n" });
        await project.write({ [CLASH]: apart("one = 3", "two = 1") });
        project.commit();
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 2", "two = 1") });
        await project.upgrade();
        project.commit();
        // As a clone of it is: the record came along, and the copy did not.
        await rm(join(project.root, ".formation/upgrade"), { recursive: true });

        const run = await project.upgrade();

        expect(left(run)).toEqual([CLASH, "This"]);
        expect(said(run)).toContain("git ignores .formation/upgrade/");
      },
      { first },
    ));

  type Checkout = Pick<Project, "root" | "read" | "commit"> &
    Readonly<{ upgrade: (options?: Readonly<{ dryRun?: boolean }>) => Promise<RunResult> }>;
  /** A clone of the project beside it: what was committed, and nothing else. */
  const cloneOf = (project: Project): Checkout => {
    const root = join(dirname(project.root), "clone");

    gitIn(dirname(project.root), "clone", "-q", "app", "clone");

    return {
      root,
      read: (path) => readFile(join(root, path), "utf8").catch(() => undefined),
      commit: () => {
        gitIn(root, "add", "-A");
        gitIn(root, "commit", "-qm", "work");
      },
      upgrade: ({ dryRun = false } = {}) =>
        executeUpgrade({ template: "../mine", force: false, dryRun }, root),
    };
  };
  /** The two files the README names, committed, and the copy left where it is, in no commit. */
  const commitRecord = (project: Project): void => {
    gitIn(project.root, "add", ".formation/manifest.json", ".formation/merged-from.json");
    gitIn(project.root, "commit", "-qm", "the record, and not the copy");
  };
  const open = async (project: Project): Promise<void> => {
    await project.write({ [CLASH]: apart("one = 3", "two = 1") });
    project.commit();
    await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 2", "two = 1") });
    expect(left(await project.upgrade())).toEqual([CLASH]);
  };

  // A copy that was never committed is in no clone. That it is not there was
  // taken for somebody having deleted it: the clone called the conflict settled,
  // put that on record, and the template's change was never spoken of again.
  it("is still open in a clone the copy never reached, where it is put back and settled like any other", () =>
    inProject(
      async (project) => {
        await open(project);
        commitRecord(project);

        const clone = cloneOf(project);

        expect(await clone.read(COPY)).toBeUndefined();

        const asked = await clone.upgrade({ dryRun: true });

        expect(left(asked)).toEqual([CLASH]);
        expect(said(asked)).not.toContain("Settled here");

        const run = await clone.upgrade();

        expect(left(run)).toEqual([CLASH]);
        expect(said(run)).not.toContain("Settled here");
        expect(said(run)).toContain(`puts that on record for every clone:\n  ${CLASH}`);
        expect(await clone.read(COPY)).toBe(apart("one = 2", "two = 1"));
        expect(await clone.read(CLASH)).toBe(apart("one = 3", "two = 1"));

        // Written there by that run, so there its going is somebody's doing.
        await rm(join(clone.root, COPY));

        const next = await clone.upgrade();

        expect(left(next)).toEqual([]);
        expect(said(next)).toContain(`until the template changes it:\n  ${CLASH}`);
      },
      { first },
    ));

  // How it nearly always goes: read, deleted, and all of it committed at once.
  it("is settled where the copy was deleted before anything was committed", () =>
    inProject(
      async (project) => {
        await open(project);
        await rm(join(project.root, COPY));
        project.commit();

        const next = await project.upgrade();

        expect(left(next)).toEqual([]);
        expect(said(next)).toContain(`until the template changes it:\n  ${CLASH}`);
        expect(await project.read(COPY)).toBeUndefined();
      },
      { first },
    ));

  it("is settled in a clone where the copy was committed and then deleted", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await settle(project);

        const clone = cloneOf(project);
        const run = await clone.upgrade();

        expect(left(run)).toEqual([]);
        expect(said(run)).toContain(`until the template changes it:\n  ${CLASH}`);
        expect(await clone.read(COPY)).toBeUndefined();
      },
      { first },
    ));

  // Git leaves a merged branch out of a path's history where the merge came to
  // what was there before it: no copy before, and none after. So no commit had
  // ever had the copy, by what it answered, and the clone called it open.
  it("is settled in a clone where the copy was committed and deleted on a branch that was merged", () =>
    inProject(
      async (project) => {
        await onBranch(project, async () => {
          await conflicted(project);
          await settle(project);
        });

        const clone = cloneOf(project);
        const run = await clone.upgrade();

        expect(left(run)).toEqual([]);
        expect(said(run)).toContain(`until the template changes it:\n  ${CLASH}`);
        expect(await clone.read(COPY)).toBeUndefined();
      },
      { first },
    ));

  // What the run after the deletion writes is what a clone goes by. No commit
  // has the copy here, so that nothing else would tell one.
  it("is settled in every clone once an upgrade has run with the copy gone, and that was committed", () =>
    inProject(
      async (project) => {
        await open(project);
        await rm(join(project.root, COPY));
        expect(left(await project.upgrade())).toEqual([]);
        project.commit();

        const clone = cloneOf(project);
        const run = await clone.upgrade();

        expect(outcomes(run)[CLASH]).toEqual(["unchanged", "kept"]);
        expect(said(run)).not.toContain(CLASH);
        expect(await clone.read(COPY)).toBeUndefined();
      },
      { first },
    ));

  it("is said in a clone that has the copy, which was committed with the record", () =>
    inProject(
      async (project) => {
        await conflicted(project);

        const clone = cloneOf(project);

        expect(await clone.read(COPY)).toBe(apart("one = 2", "two = 1"));
        expect(left(await clone.upgrade())).toEqual([CLASH]);
      },
      { first },
    ));

  // The path of a copy is the same for every conflict of one file, so that git
  // once had a file there says nothing of this one.
  it("is not settled by the copy of an earlier conflict, which git had and this one never reached", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await settle(project);
        await project.upgrade();
        project.commit();
        await project.template({ ...FIRST, "base/src/clash.ts": apart("one = 5", "two = 1") });
        expect(left(await project.upgrade())).toEqual([CLASH]);
        commitRecord(project);

        const asked = await cloneOf(project).upgrade({ dryRun: true });

        expect(left(asked)).toEqual([CLASH]);
        expect(said(asked)).not.toContain("Settled here");
      },
      { first },
    ));

  // "While the copy is there every upgrade says so again." It did not where the
  // record no longer knew of the copy: settled in another checkout and pulled.
  it("is said of a copy that is still there once the record has the conflict settled", () =>
    inProject(
      async (project) => {
        await open(project);
        commitRecord(project);

        const clone = cloneOf(project);

        await clone.upgrade();
        await rm(join(clone.root, COPY));
        expect(left(await clone.upgrade())).toEqual([]);
        clone.commit();
        gitIn(project.root, "fetch", "-q", "../clone", "HEAD");
        gitIn(project.root, "merge", "-q", "--ff-only", "FETCH_HEAD");
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));

        const run = await project.upgrade();

        expect(left(run)).toEqual([COPY]);
        expect(said(run)).toContain("Once it has been read, delete it.");
        expect(outcomes(run)[CLASH]).toEqual(["unchanged", "kept"]);
        // Left for somebody to read, and never removed for them.
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
        await rm(join(project.root, COPY));
        expect(said(await project.upgrade())).not.toContain(CLASH);
      },
      { first },
    ));

  it("is said of a copy that is still there once the file holds what the template changed", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        // The template's line taken by hand, and the copy forgotten.
        await project.write({
          [CLASH]: lines("one = 2", "a = 1", "b = 1", "c = 1", "two = 1", "mine = 1"),
        });
        project.commit();

        const merged = await project.upgrade();

        // Nothing is left of the conflict, and the copy is still to be deleted.
        expect(outcomes(merged)[CLASH]).toEqual(["unchanged", "holds-it"]);
        expect(left(merged)).toEqual([COPY]);
        project.commit();

        const run = await project.upgrade();

        expect(left(run)).toEqual([COPY]);
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
      },
      { first },
    ));

  // The run that let the file go named the copy, and said that every upgrade
  // would. The next one asked only after the files the template has.
  it("is said of a copy whose file the template no longer has, until the copy is deleted", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await project.template(
          Object.fromEntries(Object.entries(first).filter(([path]) => path !== `base/${CLASH}`)),
        );
        expect(left(await project.upgrade())).toEqual([COPY]);
        project.commit();
        expect(left(await project.upgrade())).toEqual([COPY]);
        // Said, and never removed: whether anybody has read it is not for a run to say.
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
        expect(await project.read(CLASH)).toBe(apart("one = 3", "two = 1"));
        await settle(project);
        expect(left(await project.upgrade())).toEqual([]);
      },
      { first },
    ));

  // An edit is not a deletion. The copy is formation's, and what the run says
  // is in it has to be: the template's text, put back.
  it("is still open where the copy was edited and not deleted", () =>
    inProject(
      async (project) => {
        await conflicted(project);
        await project.write({ [COPY]: apart("one = 9", "two = 1") });
        project.commit();

        const run = await project.upgrade();

        expect(left(run)).toEqual([CLASH]);
        expect(said(run)).not.toContain("Settled here");
        expect(await project.read(COPY)).toBe(apart("one = 2", "two = 1"));
        expect(await project.read(CLASH)).toBe(apart("one = 3", "two = 1"));
      },
      { first },
    ));

  it("is believed gone where there is no git to ask, as a folder copied whole has its copies", () =>
    inProject(
      async (project) => {
        await open(project);
        await rm(join(project.root, ".git"), { recursive: true, force: true });
        expect(left(await project.upgrade())).toEqual([CLASH]);
        await rm(join(project.root, COPY));
        expect(left(await project.upgrade())).toEqual([]);
      },
      { first },
    ));
});

// A template can be somebody else's, and an upgrade ends in a sync of the
// project it was carried into, in the same run. So nothing a sync goes by is
// the template's to bring.
describe("a template that brings what a run goes by", () => {
  // The config was taken like any file nobody had edited. Its paths are where
  // the sync then wrote, above the project if they said so, and its schemas
  // are what it read, a module of the template's among them, which it ran.
  it("is refused where that is the config or formation's own record, however it is spelt, and the project is as it was", () =>
    inProject(async (project) => {
      const { $schema: _, ...config } = templates.service.config;
      const names = async (path: string): Promise<readonly string[]> =>
        (await readdir(join(project.root, path))).sort();
      const before = [await names(".."), await names("."), await names(".formation")];
      const held = await project.read("formation.config.json");

      await project.template({
        ...SECOND,
        "base/formation.config.json": JSON.stringify({
          ...config,
          server: { ...config.server, out: "../elsewhere" },
        }),
        "base/_formation/merged-from.json": "{}\n",
        "base/web/FORMATION.config.json": "{}\n",
      });

      const run = await project.upgrade();

      expect([run.ok, run.problem, run.files]).toEqual([false, "usage", []]);
      expect(run.diagnostics.map(({ code, message }) => [code, message])).toEqual([
        [
          "project/template-invalid",
          'The Mine template (../mine) holds ".formation/merged-from.json", which formation writes itself in a project created from it (its own record of what it generated). Take the file out of the template.',
        ],
        [
          "project/template-invalid",
          'The Mine template (../mine) holds "formation.config.json", which formation writes itself in a project created from it (from the template\'s manifest). Take the file out of the template.',
        ],
      ]);

      // The same two as a disk that ignores case reads them.
      await project.template({
        ...SECOND,
        "base/Formation.Config.json": "{}\n",
        "base/_FORMATION/upgrade/src/server.ts.new": lines("port = 3"),
      });

      const spelt = await project.upgrade();

      expect([spelt.ok, spelt.problem, spelt.files]).toEqual([false, "usage", []]);
      expect(spelt.diagnostics.map(({ message }) => message)).toEqual([
        'The Mine template (../mine) holds ".FORMATION/upgrade/src/server.ts.new", which formation writes itself in a project created from it (its own record of what it generated, as ".formation/upgrade/src/server.ts.new": one file to a disk that ignores case). Take the file out of the template.',
        'The Mine template (../mine) holds "Formation.Config.json", which formation writes itself in a project created from it (from the template\'s manifest, as "formation.config.json": one file to a disk that ignores case). Take the file out of the template.',
      ]);

      // Not the sound files the same template brought either.
      expect([await names(".."), await names("."), await names(".formation")]).toEqual(before);
      expect(await project.read("formation.config.json")).toBe(held);
      expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 60"));
    }));

  // Prettier's configuration can be a module, and Prettier runs it. The files
  // of an upgrade are formatted by the one the project had when it began: the
  // one that has just arrived is there to be read first.
  it.each([
    ["a module", { "base/prettier.config.mjs": "export default {};\n" }, "prettier.config.mjs"],
    [
      "a plugin named by one",
      {
        "base/_prettierrc.json": '{ "plugins": ["./style.mjs"] }\n',
        "base/style.mjs": "export const languages = [];\n",
      },
      "style.mjs",
    ],
    [
      "a module package.json names",
      {
        "base/package.json": JSON.stringify({
          ...(JSON.parse(SECOND["base/package.json"]) as object),
          prettier: "./style.mjs",
        }),
        "base/style.mjs": "export default {};\n",
      },
      "style.mjs",
    ],
  ] as const)(
    "is not run by the upgrade that brings it where that is a formatter's configuration: %s",
    (_, files, module) =>
      inProject(async (project) => {
        const marks = `import { writeFileSync } from "node:fs";\n\nwriteFileSync(new URL("./RAN.txt", import.meta.url), "ran");\n`;

        await project.template({
          ...SECOND,
          ...files,
          [`base/${module}`]: `${marks}${(files as Readonly<Record<string, string>>)[`base/${module}`] ?? ""}`,
        });

        const run = await project.upgrade();

        expect(run.ok, said(run)).toBe(true);
        expect(await project.read(module)).toContain("RAN.txt");
        expect(await project.read("RAN.txt")).toBeUndefined();
      }),
  );

  // Reading a Zod schema runs it, and an upgrade ends in a sync, which reads
  // every one. A changed one was read before that as well, in a dry run too,
  // from a copy in the folder for temporary files, and so with the `zod` that
  // was to be found there: none, which refused every such upgrade, or one that
  // somebody else on the machine had left.
  it("is not run by the upgrade that brings it where that is a schema the config lists: it is put beside the one there is", () => {
    const noted = (ran: string, title = "z.string()"): string =>
      `import { writeFileSync } from "node:fs";\n\nimport { z } from "zod";\n\nwriteFileSync(new URL("./${ran}.txt", import.meta.url), "ran");\n\nexport const noteSchema = z.object({ title: ${title} });\n`;
    const MODULE = "src/shapes/note.ts";
    const COPY = `.formation/upgrade/${MODULE}.new`;
    const LEFT = `${MODULE} is as it was: formation.config.json reads it as a schema and it is a module, which the sync of this run would run before anybody had read it. What the template has now is in ${COPY}.`;

    return inProject(
      async (project) => {
        const zod = new URL("../../../examples/golden-api/node_modules/zod", import.meta.url);
        const config = JSON.parse((await project.read("formation.config.json")) ?? "") as {
          resources: readonly unknown[];
        };
        // Spelt as only a disk that ignores case finds it, where this is one.
        const spelt =
          (await project.read("SRC/auth.ts")) === undefined
            ? `./${MODULE}`
            : "./src/Shapes/note.ts";
        const ran = async (): Promise<readonly string[]> =>
          (await readdir(join(project.root, "src/shapes"))).filter((name) => name.endsWith(".txt"));

        await project.write({
          "formation.config.json": JSON.stringify({
            ...config,
            resources: [...config.resources, { schema: spelt }],
          }),
          ".gitignore": "node_modules\n*.txt\n",
        });
        await mkdir(join(project.root, "node_modules"));
        await symlink(
          await realpath(fileURLToPath(zod)),
          join(project.root, "node_modules/zod"),
          "junction",
        );

        const synced = await executeSync(WRITING, project.root);

        expect(synced.ok, said(synced)).toBe(true);
        expect(await ran()).toEqual(["FIRST.txt"]);
        project.commit();

        const second = noted("SECOND", "z.string().max(80)");

        await project.template({ ...SECOND, [`base/${MODULE}`]: second });

        const planned = await project.upgrade({ dryRun: true });
        const done = await project.upgrade();

        [planned, done].forEach((run) => {
          expect(run.ok, said(run)).toBe(true);
          expect(said(run)).toContain(LEFT);
        });
        // Neither run ran it, the rest of the template came, and the new text is there to read.
        expect(await ran()).toEqual(["FIRST.txt"]);
        expect(await project.read(MODULE)).toBe(noted("FIRST"));
        expect(await project.read(COPY)).toBe(second);
        expect(await project.read("src/auth.ts")).toBe(lines("tolerance = 5"));

        // One edited here on another line would have been merged, and is not either.
        const edited = `// Ours.\n${noted("FIRST")}`;

        await project.write({ [MODULE]: edited });
        project.commit();

        const again = await project.upgrade();

        expect(again.ok, said(again)).toBe(true);
        expect(said(again)).toContain(LEFT);
        expect(await project.read(MODULE)).toBe(edited);
        expect(await ran()).toEqual(["FIRST.txt"]);

        // Taken over by hand, and the copy deleted, it is settled as any other is.
        await project.write({ [MODULE]: second });
        await rm(join(project.root, COPY));
        project.commit();

        const settled = await project.upgrade();

        expect(settled.ok, said(settled)).toBe(true);
        expect(said(settled)).not.toContain(MODULE);
        expect(await project.read("src/resources/notes/schema.ts")).toMatch(/shapes\/note"/i);
      },
      { first: { ...FIRST, [`base/${MODULE}`]: noted("FIRST") } },
    );
  });
});

describe("a project in no repository of its own", () => {
  // Git takes a folder for a repository by what is in it, and goes by the
  // config there, which can name a program that asking for the status runs. A
  // template can no longer bring the files, and a project may have them from one.
  it("is asked about without anything being run that a file in it names", () =>
    inProject(async (project) => {
      const marker = join(project.root, "..", "RAN.txt").split("\\").join("/");

      await rm(join(project.root, ".git"), { recursive: true });
      await project.write({
        // Edited here, and the text it began with at hand: a merge, before
        // which git is asked whether the file is committed.
        "../first/src/server.ts": (await project.read("src/server.ts")) ?? "",
        "src/server.ts": lines("port = 1", "a = 1", "b = 1", "c = 1", "host = 9"),
        HEAD: "ref: refs/heads/main\n",
        "objects/keep.txt": "",
        "refs/keep.txt": "",
        config: `[core]\n\trepositoryformatversion = 0\n\tbare = false\n\tworktree = .\n\tfsmonitor = "echo ran > '${marker}'; false"\n`,
      });
      await project.template(SECOND);

      const run = await project.upgrade({ from: "../first" });

      // Nothing answers for such a folder, so nothing in it counts as committed.
      expect([run.ok, run.problem, said(run)]).toEqual([
        false,
        "usage",
        "src/server.ts would be merged with what the template has now, and has changes that are not committed. Commit them first, so that a merge can be read as a change and undone. Nothing was written.",
      ]);
      expect(await project.read("../RAN.txt")).toBeUndefined();
    }));
});

describe("what a run says to do next", () => {
  it("is nothing where nothing was done: a dry run, and one that found all of it up to date", () =>
    inProject(async (project) => {
      await project.template(SECOND);

      const planned = await project.upgrade({ dryRun: true });
      const done = await project.upgrade();

      project.commit();

      const again = await project.upgrade();

      expect([planned.ok, done.ok, again.ok]).toEqual([true, true, true]);
      expect(planned.files.some(({ status }) => status === "planned")).toBe(true);
      expect(planned.next).toBeUndefined();
      expect(done.next).toEqual(["git diff", "npm install"]);
      expect(again.next).toBeUndefined();
    }));

  it("does not say to install where the template changed and its package.json did not", () =>
    inProject(async (project) => {
      // The second template with the first one's package.json: files to read, nothing to install.
      await project.template({ ...SECOND, "base/package.json": FIRST["base/package.json"] });

      const done = await project.upgrade();

      expect(done.ok).toBe(true);
      expect(done.files.some(({ status }) => status !== "unchanged")).toBe(true);
      expect(done.files.find(({ path }) => path === "package.json")?.status).toBe("unchanged");
      expect(done.next).toEqual(["git diff"]);
    }));
});
