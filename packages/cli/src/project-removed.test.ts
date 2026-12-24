import { access, copyFile, mkdir, readFile, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { Project } from "./project.test-kit.js";
import { create, fixture, inDirectory, inProject, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";
import { hashOf } from "./write.js";

// What a sync does with a file the project no longer generates: which it
// removes, which it leaves, and what it says of each.
//
// One of the files `project.ts` is tested in: `project.test-kit.ts` says why
// there are several, names them, and holds what they share.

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
