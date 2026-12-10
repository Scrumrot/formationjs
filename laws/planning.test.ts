import type { ProjectConfig, ResourceEntry } from "@formationjs/project";
import { parseConfig, serializeConfig, withResource } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import type { Manifest, PendingFile } from "../packages/cli/src/write.js";
import {
  emptyManifest,
  fingerprintOf,
  orphansOf,
  parseManifest,
  planRemovals,
  planWrites,
  settleManifest,
} from "../packages/cli/src/write.js";
import type { Gen } from "./kit.js";
import { between, constant, derive, either, holds, listOf, oneOf, shaped, someOf } from "./kit.js";
import { anyJson } from "./schemas.js";

/**
 * Running twice is running once.
 *
 * A project is regenerated for as long as it lives, by people who did not
 * make it, and the rule they are promised is that a run touches what
 * formation wrote and nobody has edited since, and nothing else. What decides
 * that is kept apart from the disk (`write.ts`), so it can be held here
 * against any set of files and any history of them, with no filesystem.
 */

const MANY = 200;

// ---- A project's config --------------------------------------------------------

const entry: Gen<ResourceEntry> = (seed, size) =>
  ({
    schema: oneOf(["schemas/task.json", "schemas/order.json", "api.yaml", "src/models.ts"])(
      derive(seed, 0),
      size,
    ),
    ...someOf(
      shaped({
        library: oneOf(["zod", "json-schema", "openapi"]),
        select: oneOf(["Task", "Order", "#/components/schemas/Order"]),
        export: oneOf(["taskSchema", "orderSchema"]),
        name: oneOf(["Task", "PurchaseOrder"]),
        key: oneOf(["id", "sku"]),
        plural: oneOf(["Tasks", "People"]),
        operations: listOf(oneOf(["list", "read", "create", "update", "delete"]), 5),
        access: constant({ read: "signed-in", write: ["maintainer"] }),
      }),
      35,
    )(derive(seed, 1), size),
  }) as ResourceEntry;

const config: Gen<ProjectConfig> = (seed, size) =>
  ({
    ...(derive(seed, 0) % 4 === 0
      ? { $schema: "./node_modules/formation/config.schema.json" }
      : {}),
    server: {
      out: oneOf(["src/resources", "src", "server/api"])(derive(seed, 1), size),
      ...someOf(
        shaped({
          api: oneOf(["hono", "express", "fastify", "axum"]),
          db: constant("postgres"),
          client: constant("fetch"),
          auth: oneOf(["none", "oidc", "client-certificate"]),
          app: constant("src/app.ts"),
          migrations: constant("migrations"),
          openapi: constant("openapi.json"),
        }),
        50,
      )(derive(seed, 2), size),
    },
    ...(derive(seed, 3) % 2 === 0
      ? {
          web: {
            ui: oneOf(["mui", "shadcn"])(derive(seed, 4), size),
            ...someOf(
              shaped({
                state: oneOf(["zustand", "formstand"]),
                list: oneOf(["table", "page"]),
                // Where the web side goes beside a service in another
                // language. Here it is one more key that has to come back.
                out: constant("web/src/resources"),
                app: constant("src/web/pages.tsx"),
              }),
              50,
            )(derive(seed, 5), size),
          },
        }
      : {}),
    resources: listOf(entry, 4)(derive(seed, 6), size),
  }) as ProjectConfig;

describe("a project's config", () => {
  it("is read back as what was written: nothing is lost on the way through the file", async () => {
    // `formation add` reads the file, changes it and writes it back. A key
    // that did not survive that was taken out of somebody's file by a command
    // that was asked to add a resource.
    await holds(
      config,
      (written) => {
        const read = parseConfig(serializeConfig(written), "formation.config.json");

        expect(read.kind === "ok" ? read.value : read.diagnostics).toEqual(written);
      },
      MANY,
    );
  });

  it("is written the same way however often it goes through the file", async () => {
    await holds(
      config,
      (written) => {
        const once = serializeConfig(written);
        const read = parseConfig(once, "formation.config.json");

        expect(read.kind === "ok" ? serializeConfig(read.value) : "").toBe(once);
      },
      MANY,
    );
  });

  it("holds a resource once, however often it is added", async () => {
    await holds(
      shaped({ config, entry }),
      ({ config: before, entry: added }) => {
        const once = withResource(before, added);

        expect(withResource(once, added)).toEqual(once);
      },
      MANY,
    );
  });

  it("is refused or read for anything a file might hold, and never by throwing", async () => {
    await holds(
      anyJson,
      (value) => {
        expect(["ok", "failed"]).toContain(
          parseConfig(JSON.stringify(value) ?? "", "formation.config.json").kind,
        );
      },
      MANY,
    );
  });
});

// ---- What a run writes ------------------------------------------------------------

const KEYS = [
  "src/resources/tasks/routes.ts",
  "src/resources/tasks/TaskListPage.tsx",
  "src/resources/orders/routes.ts",
  "src/app.ts",
  "migrations/snapshot.json",
  "package.json",
] as const;

const TEXTS = [
  "export const a = 1;\n",
  "export const a = 2;\n",
  '{"a":1,"b":[2]}',
  "{}",
  "",
] as const;

/** What a run would write: some of the files, each with some content. */
const produced: Gen<ReadonlyMap<string, string>> = (seed, size) =>
  new Map(
    KEYS.filter((_, at) => derive(seed, at) % 3 !== 0).map((key, at) => [
      key,
      oneOf(TEXTS)(derive(seed, 50 + at), size),
    ]),
  );

/** What is on disk, by path. */
type Disk = ReadonlyMap<string, string>;

/** A disk somebody has been at: some of what a run wrote changed, some deleted, some files of their own. */
const disturbed =
  (after: Disk): Gen<Disk> =>
  (seed, size) =>
    new Map(
      [...KEYS].flatMap((key, at): readonly (readonly [string, string])[] => {
        const there = after.get(key);
        const what = between(0, 5)(derive(seed, at), size);

        return what === 0
          ? [[key, "edited by hand\n"]]
          : what === 1
            ? []
            : there === undefined
              ? []
              : [[key, there]];
      }),
    );

const pending = (files: ReadonlyMap<string, string>, disk: Disk): readonly PendingFile[] =>
  [...files].map(([key, content]) => ({ key, content, existing: disk.get(key) }));

/** The disk after a plan's writes are made. */
const written = (disk: Disk, writes: readonly PendingFile[]): Disk =>
  new Map([...disk, ...writes.map((file) => [file.key, file.content] as const)]);

const without = (disk: Disk, keys: readonly string[]): Disk =>
  new Map([...disk].filter(([key]) => !keys.includes(key)));

const SCOPE = { under: [""], apart: [], yielded: [] };

/**
 * One run, as `sync` makes one: plan the writes, plan what to remove of what
 * the last run generated and this one did not, do both, record it. `blocked`
 * where a file somebody edited is in the way, which changes nothing.
 */
const run = (
  files: ReadonlyMap<string, string>,
  disk: Disk,
  manifest: Manifest,
  force: boolean,
): Readonly<{ disk: Disk; manifest: Manifest; changed: readonly string[]; blocked: boolean }> => {
  const plan = planWrites(pending(files, disk), manifest, force);

  if (plan.kind === "blocked") return { disk, manifest, changed: [], blocked: true };

  const orphans = orphansOf(manifest, [...files.keys()], SCOPE);
  const removals = planRemovals(
    orphans.map((key) => ({ key, existing: disk.get(key) })),
    manifest,
  );

  return {
    disk: without(written(disk, plan.writes), removals.remove),
    manifest: settleManifest(plan.manifest, orphans, [...files.keys()]),
    changed: [...plan.writes.map((file) => file.key), ...removals.remove],
    blocked: false,
  };
};

type History = Readonly<{
  first: ReadonlyMap<string, string>;
  second: ReadonlyMap<string, string>;
  seed: number;
}>;

const history: Gen<History> = shaped({ first: produced, second: produced, seed: between(0, 9999) });

describe("what a run writes", () => {
  it("changes nothing the second time: a run after a run finds every file as it left it", async () => {
    await holds(
      history,
      ({ first }) => {
        const once = run(first, new Map(), emptyManifest, false);
        const twice = run(first, once.disk, once.manifest, false);

        expect(twice.changed).toEqual([]);
        expect(twice.disk).toEqual(once.disk);
        expect(twice.manifest).toEqual(once.manifest);
      },
      MANY,
    );
  });

  it("leaves the disk as generating from nothing would, when nobody has edited anything", async () => {
    // Where a project has been does not show in where it is: a run after a
    // change to the config ends where a fresh run of the new config ends.
    await holds(
      history,
      ({ first, second }) => {
        const before = run(first, new Map(), emptyManifest, false);
        const after = run(second, before.disk, before.manifest, false);

        expect(after.blocked).toBe(false);
        expect(after.disk).toEqual(run(second, new Map(), emptyManifest, false).disk);
      },
      MANY,
    );
  });

  it("never writes over, and never removes, a file somebody has edited", async () => {
    await holds(
      history,
      ({ first, second, seed }) => {
        const before = run(first, new Map(), emptyManifest, false);
        const disk = disturbed(before.disk)(seed, 8);
        const edited = [...disk].filter(([key, text]) => before.disk.get(key) !== text);
        const after = run(second, disk, before.manifest, false);

        expect(
          edited.filter(([key, text]) => after.disk.get(key) !== text && second.get(key) !== text),
        ).toEqual([]);
      },
      MANY,
    );
  });

  it("writes all of it or none of it", async () => {
    await holds(
      history,
      ({ first, second, seed }) => {
        const before = run(first, new Map(), emptyManifest, false);
        const disk = disturbed(before.disk)(seed, 8);
        const after = run(second, disk, before.manifest, false);

        // Blocked, the disk is the one it found. Not blocked, everything the
        // run produces is there as produced.
        expect(
          after.blocked
            ? after.disk === disk
            : [...second].every(([key, text]) => {
                const there = after.disk.get(key);

                return (
                  there !== undefined && fingerprintOf(key, there) === fingerprintOf(key, text)
                );
              }),
        ).toBe(true);
      },
      MANY,
    );
  });

  it("with --force, ends where a run from nothing ends for every file it produces", async () => {
    await holds(
      history,
      ({ first, second, seed }) => {
        const before = run(first, new Map(), emptyManifest, false);
        const after = run(second, disturbed(before.disk)(seed, 8), before.manifest, true);

        expect(after.blocked).toBe(false);
        expect(
          [...second].filter(([key, text]) => {
            const there = after.disk.get(key);

            return there === undefined || fingerprintOf(key, there) !== fingerprintOf(key, text);
          }),
        ).toEqual([]);
      },
      MANY,
    );
  });
});

describe("the record of what was written", () => {
  it("is read from anything a file might hold, and never by throwing", async () => {
    await holds(
      either<string | undefined>([
        constant(undefined),
        oneOf([
          "",
          "{",
          "null",
          "[]",
          '{"files":3}',
          '{"files":{"a":1,"b":"c"},"fromConfig":["a",2]}',
        ]),
        (seed, size) => JSON.stringify(anyJson(seed, size)),
      ]),
      (text) => {
        expect(parseManifest(text).version).toBe(1);
      },
      MANY,
    );
  });

  it("knows a file by what it holds: a line ending is not an edit, and neither is a JSON file laid out again", async () => {
    await holds(
      anyJson,
      (value) => {
        const compact = JSON.stringify(value) ?? "null";
        const spread = JSON.stringify(value, undefined, 4) ?? "null";

        expect(fingerprintOf("snapshot.json", spread)).toBe(
          fingerprintOf("snapshot.json", compact),
        );
        expect(fingerprintOf("routes.ts", "a\r\nb\r\n")).toBe(fingerprintOf("routes.ts", "a\nb\n"));
      },
      MANY,
    );
  });
});
