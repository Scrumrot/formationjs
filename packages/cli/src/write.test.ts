import { describe, expect, it } from "vitest";

import type { Manifest, PendingFile } from "./write.js";
import {
  emptyManifest,
  fingerprintOf,
  hashOf,
  emptiedBy,
  keyKind,
  namedTop,
  orphansOf,
  outsideTop,
  parseManifest,
  placeKind,
  planRemovals,
  planWrites,
  settleManifest,
  straysOf,
} from "./write.js";

const file = (key: string, content: string, existing?: string): PendingFile => ({
  key,
  content,
  existing,
});

const wrote = (key: string, content: string): Manifest => ({
  version: 1,
  files: { [key]: hashOf(content) },
});

describe("planWrites", () => {
  it("writes a file that does not exist yet", () => {
    const plan = planWrites([file("a.ts", "new")], emptyManifest, false);

    expect(plan.kind === "ready" && plan.writes.map((entry) => entry.key)).toEqual(["a.ts"]);
  });

  it("regenerates a file nobody has touched since it was written", () => {
    const plan = planWrites([file("a.ts", "new", "old")], wrote("a.ts", "old"), false);

    expect(plan.kind === "ready" && plan.writes.map((entry) => entry.key)).toEqual(["a.ts"]);
  });

  it("refuses to overwrite a file edited after it was written", () => {
    const plan = planWrites([file("a.ts", "new", "old, then edited")], wrote("a.ts", "old"), false);

    expect(plan).toEqual({ kind: "blocked", edited: ["a.ts"] });
  });

  it("leaves a file that differs only in how its lines end, on record or not", () => {
    // A checkout on Windows, where git writes line endings its own way. The
    // fingerprint has always read the two as one file. This did not: with a
    // record every run rewrote the file and said it had, and with none the
    // file was somebody's edit and nothing was written at all.
    const theirs = "export const a = 1;\r\nexport const b = 2;\r\n";
    const ours = "export const a = 1;\nexport const b = 2;\n";

    for (const manifest of [wrote("a.ts", ours), emptyManifest]) {
      const plan = planWrites([file("a.ts", ours, theirs)], manifest, false);

      expect(plan.kind === "ready" && plan.writes).toEqual([]);
      expect(plan.kind === "ready" && plan.unchanged.map((entry) => entry.key)).toEqual(["a.ts"]);
    }

    // A line that changed is still a change, whatever the lines end in.
    expect(
      planWrites([file("a.ts", ours, theirs.replace("b = 2", "b = 3"))], wrote("a.ts", ours), false)
        .kind,
    ).toBe("blocked");
  });

  it("refuses to overwrite a file it has no record of writing", () => {
    // A hand-written file that happens to sit at the destination is somebody's
    // work, exactly like an edited one.
    const plan = planWrites([file("a.ts", "new", "hand-written")], emptyManifest, false);

    expect(plan.kind).toBe("blocked");
  });

  it("blocks the whole run when any one file is edited", () => {
    // All-or-nothing: a form with a fresh store and a stale component would
    // not compile.
    const plan = planWrites(
      [file("a.ts", "new", "edited"), file("b.ts", "new")],
      wrote("a.ts", "old"),
      false,
    );

    expect(plan).toEqual({ kind: "blocked", edited: ["a.ts"] });
  });

  it("overwrites an edited file under --force and records the new hash", () => {
    const plan = planWrites([file("a.ts", "new", "edited")], emptyManifest, true);

    expect(plan.kind === "ready" && plan.manifest.files["a.ts"]).toBe(hashOf("new"));
  });

  it("leaves an identical file alone", () => {
    const plan = planWrites([file("a.ts", "same", "same")], emptyManifest, false);

    expect(plan.kind === "ready" && plan.writes).toEqual([]);
    expect(plan.kind === "ready" && plan.unchanged.map((entry) => entry.key)).toEqual(["a.ts"]);
  });

  it("does not mistake a line-ending rewrite for an edit", () => {
    // git's autocrlf changes the bytes on checkout without anyone editing.
    const plan = planWrites(
      [file("a.ts", "three\n", "one\r\ntwo\r\n")],
      wrote("a.ts", "one\ntwo\n"),
      false,
    );

    expect(plan.kind).toBe("ready");
  });

  it("names the files --force replaced that formation had never written", () => {
    // `create --force` is not prompted by a list of files in the way, as every
    // other `--force` is, so it needs to be told which these were.
    const plan = planWrites(
      [
        file("README.md", "the template's", "my notes"),
        file("a.ts", "new", "old, then edited"),
        file("b.ts", "new"),
      ],
      wrote("a.ts", "old"),
      true,
    );

    expect(plan.kind === "ready" && plan.displaced).toEqual(["README.md"]);
  });
});

describe("a JSON file is the value it holds, not its bytes", () => {
  // What formation writes, and the same value after a formatter that puts
  // short arrays on one line and sorts nothing. Any byte change to
  // migrations/snapshot.json used to block every later sync until --force.
  const written = '{\n  "version": 1,\n  "migrations": [\n    "0001_create_tasks.sql"\n  ]\n}\n';
  const reflowed = '{ "migrations": ["0001_create_tasks.sql"], "version": 1 }\r\n';
  const key = "migrations/snapshot.json";

  it("leaves a reflowed file alone, and does not take it for an edit", () => {
    const plan = planWrites([file(key, written, reflowed)], emptyManifest, false);

    expect(plan.kind === "ready" && plan.writes).toEqual([]);
    expect(plan.kind === "ready" && plan.unchanged.map((entry) => entry.key)).toEqual([key]);
  });

  it("regenerates a reflowed file when its value has to change", () => {
    const first = planWrites([file(key, written)], emptyManifest, false);
    const next = written.replace("]", ', "0002_alter_tasks.sql"]');
    const plan = planWrites(
      [file(key, next, reflowed)],
      first.kind === "ready" ? first.manifest : emptyManifest,
      false,
    );

    expect(plan.kind === "ready" && plan.writes.map((entry) => entry.key)).toEqual([key]);
  });

  it("still refuses one whose value somebody changed", () => {
    const first = planWrites([file(key, written)], emptyManifest, false);
    const plan = planWrites(
      [file(key, written.replace("0001", "0009"), reflowed.replace("1 }", "2 }"))],
      first.kind === "ready" ? first.manifest : emptyManifest,
      false,
    );

    expect(plan).toEqual({ kind: "blocked", edited: [key] });
  });

  it("accepts a manifest from before JSON files were recorded by value", () => {
    // Such a manifest holds a hash of the text, which an untouched file still matches.
    const plan = planWrites(
      [file(key, written.replace("0001", "0002"), written)],
      wrote(key, written),
      false,
    );

    expect(plan.kind).toBe("ready");
  });

  it("compares a .json file that is not JSON as text, like any other file", () => {
    const commented = '{\n  // strict\n  "strict": true\n}\n';

    expect(fingerprintOf("tsconfig.json", commented)).toBe(hashOf(commented));
    expect(
      planWrites([file("tsconfig.json", commented, `${commented}\n`)], emptyManifest, false).kind,
    ).toBe("blocked");
  });

  it("does not extend the rule to files that are not JSON", () => {
    // Two spellings of one TypeScript value are two files.
    const plan = planWrites([file("a.ts", "[1]", "[ 1 ]")], emptyManifest, false);

    expect(plan.kind).toBe("blocked");
  });
});

describe("files a run stopped producing", () => {
  const manifest: Manifest = {
    version: 1,
    files: {
      "src/server.ts": hashOf("entry"),
      "src/components/forms/TaskForm/index.ts": hashOf("form"),
      "src/resources/tasks/model.ts": hashOf("tasks"),
      "src/resources/customers/model.ts": hashOf("customers"),
      "src/app.ts": hashOf("app"),
      "migrations/0001_create_tasks.sql": hashOf("sql"),
    },
    fromConfig: ["src/resources/tasks/model.ts", "src/resources/customers/model.ts", "src/app.ts"],
  };

  it("finds what the last project run generated and this one did not", () => {
    expect(
      orphansOf(manifest, ["src/resources/tasks/model.ts", "src/app.ts"], {
        under: ["src/resources"],
        apart: [],
        yielded: [],
      }),
    ).toEqual(["src/resources/customers/model.ts"]);
  });

  it("never takes a template's file or a generated form for one, wherever `out` points", () => {
    // In a project whose `out` is `src`, the entry point and every form are
    // recorded, inside the output directory, and not produced by a sync.
    expect(
      orphansOf(manifest, ["src/resources/tasks/model.ts", "src/app.ts"], {
        under: ["src"],
        apart: [],
        yielded: [],
      }),
    ).toEqual(["src/resources/customers/model.ts"]);
  });

  it("finds none in a manifest no project run has written", () => {
    const { fromConfig: _fromConfig, ...legacy } = manifest;

    expect(orphansOf(legacy, [], { under: ["src"], apart: [], yielded: [] })).toEqual([]);
  });

  it("finds them wherever the last run put them, and not only where this one writes", () => {
    // The config's `out` has moved to `src/api` and its `app` has gone. Held
    // to the places this run names, all three were out of reach of the very
    // run that stopped writing them, and of every run after it.
    expect(orphansOf(manifest, [], { under: ["src/api"], apart: [], yielded: [] })).toEqual([
      "src/resources/tasks/model.ts",
      "src/resources/customers/model.ts",
      "src/app.ts",
    ]);
  });

  it("leaves what is in a directory that is kept apart, and what was recorded and never as from the config", () => {
    const moved: Manifest = {
      ...manifest,
      fromConfig: [
        ...(manifest.fromConfig ?? []),
        "migrations/0001_create_tasks.sql",
        "migrations",
      ],
    };

    expect(
      orphansOf(moved, manifest.fromConfig ?? [], {
        under: ["src/resources"],
        apart: ["migrations"],
        yielded: [],
      }),
    ).toEqual([]);
    // The entry point and the form are recorded, and are nobody's orphans.
    expect(orphansOf(manifest, [], { under: [""], apart: [], yielded: [] })).not.toContain(
      "src/server.ts",
    );
  });

  // Every key below was once followed. Each is recorded with a hash, as a
  // manifest edited to get a file removed would record it.
  const INSIDE = ["src/resources/tasks/model.ts", "..drafts/order.ts", "a b/c.d.ts", ".env.ts"];
  const OUTSIDE = ["../shared/tasks/model.ts", "../../x.ts", "D:/shared/tasks/model.ts"];
  const MALFORMED = [
    // Out of the project from inside it, which "does not begin with ../" let through.
    "src/../../CANARY.txt",
    "src/resources/../../../../CANARY.txt",
    "src/resources/../../../emptyish/only.txt",
    // A backslash is a separator on one platform and a character on the other.
    "..\\CANARY.txt",
    "src\\resources\\tasks\\model.ts",
    // Rooted, with either slash, and what a UNC path begins with.
    "/etc/model.ts",
    "\\Users\\CANARY.txt",
    "//server/share/model.ts",
    // On a drive, and not the path `relative` gives for one.
    "C:model.ts",
    "C:",
    // Another spelling of a file this run writes.
    "./src/resources/tasks/model.ts",
    "src//resources/tasks/model.ts",
    "src/./resources/tasks/model.ts",
    "src/resources/tasks/model.ts/",
    "src/resources/tasks/../tasks/model.ts",
    // And no path at all.
    "",
    ".",
    "..",
    "../..",
  ];

  it.each(INSIDE)("reads %j as a path in the project", (key) => {
    expect(keyKind(key)).toBe("inside");
  });

  it.each(OUTSIDE)("reads %j as a file outside the project, as formation records one", (key) => {
    expect(keyKind(key)).toBe("outside");
  });

  it.each(MALFORMED)("reads %j as nothing a run of formation recorded", (key) => {
    expect(keyKind(key)).toBe("malformed");
  });

  it("takes for an orphan a path in the project, and one outside it only under a directory the config names", () => {
    const keys = [...INSIDE, ...OUTSIDE, ...MALFORMED];
    const reaching: Manifest = {
      version: 1,
      files: Object.fromEntries(keys.map((key) => [key, hashOf(key)])),
      fromConfig: keys,
    };

    const under = (...tops: readonly string[]): readonly string[] =>
      orphansOf(reaching, [], { under: tops, apart: [], yielded: [] });

    // No directory in the project makes a path that climbs out of it one to
    // follow, and the root least of all.
    expect([under(""), under("src/resources")]).toEqual([INSIDE, INSIDE]);
    // The directory above the project is one a config can name (`"out":
    // ".."`), and holds what is beneath it by names: not what is above it.
    expect(under("..")).toEqual([...INSIDE, "../shared/tasks/model.ts"]);
    expect(under("../..")).toEqual([...INSIDE, "../../x.ts"]);
    expect(under("D:/", "D:")).toEqual([...INSIDE, "D:/shared/tasks/model.ts"]);
    // A directory outside the project that the config names is the config's
    // word for where its files are, and what is recorded under it is followed.
    expect(under("src/resources", "../shared")).toEqual([...INSIDE, "../shared/tasks/model.ts"]);
    expect(under("D:/shared")).toEqual([...INSIDE, "D:/shared/tasks/model.ts"]);
    // Under it, and not beside it under a name that begins the same way.
    expect(under("../share", "../shared/task", "D:/share")).toEqual(INSIDE);
    // Nothing malformed is followed for being spelt under one.
    expect(under("src", "src/resources", "..\\CANARY.txt")).toEqual(INSIDE);
    // And each of the others is said, once, as what it is.
    expect(straysOf(reaching, [], [])).toEqual({ outside: OUTSIDE, malformed: MALFORMED });
    expect(straysOf(reaching, [], ["../shared"]).outside).toEqual(OUTSIDE.slice(1));
    // But for a file this run writes there itself, which is no stray.
    expect(straysOf(reaching, ["../shared/tasks/model.ts"], []).outside).toEqual(OUTSIDE.slice(1));
  });

  it("names the directory an outside path is under: the nearest the config names, and never itself", () => {
    const tops = ["src/resources", "../shared", "../shared/web"];

    expect(outsideTop("../shared/tasks/model.ts", tops)).toBe("../shared");
    expect(outsideTop("../shared/web/tasks/client.ts", tops)).toBe("../shared/web");
    expect(outsideTop("../shared", tops)).toBeUndefined();
    expect(outsideTop("../elsewhere/model.ts", tops)).toBeUndefined();
    // A path in the project is under none of them, and needs none.
    expect(outsideTop("src/resources/tasks/model.ts", tops)).toBeUndefined();
    // And one that goes round is no path at all.
    expect(outsideTop("../shared/../CANARY.txt", tops)).toBeUndefined();
  });

  it("takes the directory above the project, and a drive's root, for directories a config can name", () => {
    // `"out": ".."` was read as no path at all, so nothing the run wrote
    // there was ever removed, and the warning said the config did not name it.
    expect(outsideTop("../tasks/model.ts", [".."])).toBe("..");
    expect(outsideTop("../../tasks/model.ts", ["../.."])).toBe("../..");
    expect(outsideTop("D:/tasks/model.ts", ["D:/"])).toBe("D:/");
    // By names from there down: what is above the directory is not in it.
    expect(outsideTop("../../tasks/model.ts", [".."])).toBeUndefined();
    expect(outsideTop("../tasks/model.ts", ["../.."])).toBeUndefined();
    expect(outsideTop("..", [".."])).toBeUndefined();
    // Nearer first, where one named directory holds another.
    expect(outsideTop("../shared/tasks/model.ts", ["..", "../shared"])).toBe("../shared");
    // And the folders tried beneath it are the ones beneath it.
    expect(
      emptiedBy(["../tasks/Form/index.ts"], { under: [".."], apart: [], yielded: [] }, [".."]),
    ).toEqual(["../tasks/Form", "../tasks"]);
  });

  it.each([
    ["", "inside"],
    ["src/resources", "inside"],
    ["..", "outside"],
    ["../..", "outside"],
    ["../shared/out", "outside"],
    ["D:", "outside"],
    ["D:/", "outside"],
    ["D:/shared/out", "outside"],
    ["src/..", "malformed"],
    ["../shared/../out", "malformed"],
    ["./src", "malformed"],
    ["src//out", "malformed"],
    ["src\\out", "malformed"],
    ["/srv/out", "malformed"],
    ["D:out", "malformed"],
    ["D://out", "malformed"],
  ] as const)("reads %j, as a directory the config names, as %s", (directory, kind) => {
    expect(placeKind(directory)).toBe(kind);
  });

  it("names the directory a path in the project is under, as it does for one outside", () => {
    const tops = ["gen", "web/src/resources", "../shared"];

    expect(namedTop("gen/tasks/model.ts", tops)).toBe("gen");
    expect(namedTop("web/src/resources/tasks/client.ts", tops)).toBe("web/src/resources");
    expect(namedTop("../shared/tasks/model.ts", tops)).toBe("../shared");
    // Not the directory itself, not one that begins the same way, and not a
    // file no named directory holds: those are walked from the project's root.
    expect(namedTop("gen", tops)).toBeUndefined();
    expect(namedTop("generated/tasks/model.ts", tops)).toBeUndefined();
    expect(namedTop("src/app.ts", tops)).toBeUndefined();
    // The root, where the config names it, holds every path in the project
    // and none outside it, not even one on a drive, which has no `..` in it.
    expect(namedTop("src/app.ts", [""])).toBe("");
    expect(namedTop("D:/tasks/model.ts", [""])).toBeUndefined();
    expect(namedTop("../tasks/model.ts", [""])).toBeUndefined();
  });

  it("does not take a second spelling of a file this run writes for that file: the disk is asked", () => {
    // By its name it is another file, and is a candidate. Whether it is the
    // same one is not a question a string answers (`reach.test.ts`).
    const cased: Manifest = {
      version: 1,
      files: { "src/Resources/tasks/model.ts": hashOf("tasks") },
      fromConfig: ["src/Resources/tasks/model.ts"],
    };

    expect(
      orphansOf(cased, ["src/resources/tasks/model.ts"], { under: [""], apart: [], yielded: [] }),
    ).toEqual(["src/Resources/tasks/model.ts"]);
  });

  it("removes only what is still as formation wrote it", () => {
    expect(
      planRemovals(
        [
          { key: "src/resources/customers/model.ts", existing: "customers" },
          { key: "src/resources/tasks/model.ts", existing: "tasks, then edited" },
          { key: "src/app.ts", existing: undefined },
        ],
        manifest,
      ),
    ).toEqual({
      remove: ["src/resources/customers/model.ts"],
      edited: ["src/resources/tasks/model.ts"],
      gone: ["src/app.ts"],
    });
  });

  it("forgets what is no longer formation's, and names what the run generated", () => {
    const settled = settleManifest(
      manifest,
      ["src/resources/customers/model.ts"],
      ["src/resources/tasks/model.ts", "src/app.ts"],
    );

    expect(Object.keys(settled.files)).not.toContain("src/resources/customers/model.ts");
    expect(settled.fromConfig).toEqual(["src/resources/tasks/model.ts", "src/app.ts"]);
  });

  it("records the directories a project run was told of, and keeps them through a run of another kind", () => {
    const settled = settleManifest(manifest, [], manifest.fromConfig, {
      folders: ["src/resources", "web/src"],
    });

    expect(settled.folders).toEqual(["src/resources", "web/src"]);
    expect(settleManifest(settled, [], undefined).folders).toEqual(["src/resources", "web/src"]);
    expect(
      settleManifest(settled, [], manifest.fromConfig, { folders: ["src/api"] }).folders,
    ).toEqual(["src/api"]);
    expect("folders" in settleManifest(manifest, [], manifest.fromConfig)).toBe(false);
  });

  it("records which file each key of the config named, and that a run named none", () => {
    const named = { "server.app": "src/app.ts" };
    const settled = settleManifest(manifest, [], manifest.fromConfig, { named });

    expect(settled.named).toEqual(named);
    expect(settleManifest(settled, [], undefined).named).toEqual(named);
    // None is recorded as none, and not left out: it is what tells the next
    // run that this manifest knows which file an `app` was.
    expect(settleManifest(settled, [], manifest.fromConfig, { named: {} }).named).toEqual({});
    expect("named" in settleManifest(manifest, [], manifest.fromConfig)).toBe(false);
  });

  it("records what a project run called each resource, and keeps it through a run of another kind", () => {
    const resources = ["ConsentForm", "Order"];
    const settled = settleManifest(manifest, [], manifest.fromConfig, { resources });

    expect(settled.resources).toEqual(resources);
    expect(settleManifest(settled, [], undefined).resources).toEqual(resources);
    // What the next project run calls them is what stays.
    expect(
      settleManifest(settled, [], manifest.fromConfig, { resources: ["Consent"] }).resources,
    ).toEqual(["Consent"]);
    // None is recorded as none, and not left out: that there is a list is
    // what says the names were read as this release reads them.
    expect(settleManifest(settled, [], manifest.fromConfig, { resources: [] }).resources).toEqual(
      [],
    );
    // And a run of another kind does not give a list to a record that has
    // none, which would say that of names nobody read.
    expect("resources" in settleManifest(manifest, [], undefined)).toBe(false);
  });

  it("keeps the list a project run made when a run of another kind writes the manifest", () => {
    expect(settleManifest(manifest, [], undefined).fromConfig).toEqual(manifest.fromConfig);
    // And adds none to a project that has only ever generated forms.
    expect("fromConfig" in settleManifest(emptyManifest, [], undefined)).toBe(false);
  });
});

describe("the folders to try once files are removed", () => {
  const scope = { under: ["src/resources", "web/src/resources"], apart: [], yielded: [] };

  it("tries every folder a removed file was in, deepest first, up to the directory the config names", () => {
    expect(
      emptiedBy(
        ["src/resources/products/Form/deep/only/field.ts", "src/resources/products/model.ts"],
        scope,
        [],
      ),
    ).toEqual([
      "src/resources/products/Form/deep/only",
      "src/resources/products/Form/deep",
      "src/resources/products/Form",
      "src/resources/products",
    ]);
  });

  it("tries a directory the config named last time and not this, and nothing above it", () => {
    expect(
      emptiedBy(["web/src/old/tasks/client.ts"], scope, ["src/resources", "web/src/old"]),
    ).toEqual(["web/src/old/tasks", "web/src/old"]);
  });

  it("never tries one the config names now, or one that holds it", () => {
    // The old directory was `web/src`, and the new one is inside it.
    expect(emptiedBy(["web/src/tasks/client.ts"], scope, ["web/src"])).toEqual(["web/src/tasks"]);
    expect(emptiedBy(["src/resources/mod.rs"], scope, ["src/resources"])).toEqual([]);
  });

  it("tries nothing for a file outside every such directory: a module's folder is the project's", () => {
    expect(emptiedBy(["web/src/web/pages.tsx", "src/app.rs"], scope, [])).toEqual([]);
  });

  it("reads an old directory that was the project's root as having held all of it", () => {
    expect(emptiedBy(["tasks/Form/index.ts", "app.ts"], scope, [""])).toEqual([
      "tasks/Form",
      "tasks",
    ]);
  });

  it("tries no directory outside the project on a manifest's word, and under one the config names only what is beneath it", () => {
    const beyond = ["../shared", "..", "/", "C:/Users", "src/../..", "src\\old", "./src", ""];

    // Named by the manifest as a directory the config used to fill.
    expect(emptiedBy(["../shared/tasks/model.ts"], scope, beyond)).toEqual([]);
    // Named by the config now: what is beneath it, and never the directory
    // itself or anything above it.
    expect(
      emptiedBy(
        ["../shared/tasks/Form/index.ts"],
        { under: ["../shared"], apart: [], yielded: [] },
        ["../shared", ".."],
      ),
    ).toEqual(["../shared/tasks/Form", "../shared/tasks"]);
    // And once the config names another, the old one is not followed.
    expect(
      emptiedBy(
        ["../shared/tasks/Form/index.ts"],
        { under: ["../shared-two"], apart: [], yielded: [] },
        ["../shared"],
      ),
    ).toEqual([]);
    // And a directory recorded in another spelling is not gone by.
    expect(emptiedBy(["src/old/tasks/model.ts"], scope, ["src/../src/old", "./src/old"])).toEqual(
      [],
    );
  });

  it("leaves every folder of a file the config named by itself, wherever the resources go", () => {
    const rooted = { under: [""], apart: [], yielded: [] };

    // With `out` the project's root every folder is under a directory the
    // config names, and a moved `lib/mod/app.ts` took `lib/mod` and `lib`.
    expect(emptiedBy(["lib/mod/app.ts"], rooted, [""], ["lib/mod/app.ts"])).toEqual([]);
    // A resource's folders still go.
    expect(
      emptiedBy(["lib/mod/app.ts", "tasks/Form/index.ts"], rooted, [""], ["lib/mod/app.ts"]),
    ).toEqual(["tasks/Form", "tasks"]);
  });
});

describe("parseManifest", () => {
  it("keeps which file each key named, and drops what is not a path", () => {
    expect(
      parseManifest('{"version":1,"files":{},"named":{"server.app":"src/app.ts","web.app":7}}')
        .named,
    ).toEqual({ "server.app": "src/app.ts" });
    expect(parseManifest('{"version":1,"files":{},"named":["src/app.ts"]}').named).toBeUndefined();
  });

  it("keeps the directories a project run recorded, and drops what is not a path", () => {
    expect(
      parseManifest('{"version":1,"files":{"a.ts":"abc"},"folders":["src/resources",7]}').folders,
    ).toEqual(["src/resources"]);
    expect("folders" in parseManifest('{"version":1,"files":{"a.ts":"abc"}}')).toBe(false);
  });

  it("keeps what the resources were called, and says nothing of a record that never held it", () => {
    expect(
      parseManifest('{"version":1,"files":{"a.ts":"abc"},"resources":["ConsentForm",7,"Order"]}')
        .resources,
    ).toEqual(["ConsentForm", "Order"]);
    expect(parseManifest('{"version":1,"files":{},"resources":[]}').resources).toEqual([]);
    // A record written before 0.8.1: no list, which is what that is told by.
    expect("resources" in parseManifest('{"version":1,"files":{"a.ts":"abc"}}')).toBe(false);
    expect(parseManifest('{"version":1,"files":{},"resources":"Order"}').resources).toBeUndefined();
  });

  it("keeps the list of files generated from the config", () => {
    expect(
      parseManifest('{"version":1,"files":{"a.ts":"abc"},"fromConfig":["a.ts",7]}').fromConfig,
    ).toEqual(["a.ts"]);
  });

  it("reads a missing or corrupt manifest as no record, rather than throwing", () => {
    expect(parseManifest(undefined)).toEqual(emptyManifest);
    expect(parseManifest("{ not json")).toEqual(emptyManifest);
    expect(parseManifest('{"files": 3}')).toEqual(emptyManifest);
  });

  it("keeps only well-formed entries", () => {
    expect(parseManifest('{"version":1,"files":{"a.ts":"abc","b.ts":7}}').files).toEqual({
      "a.ts": "abc",
    });
  });

  // Which of `data` and `graphql` a template's files were written with: what
  // `upgrade` lists packages by, and the flags of the command it prints.
  const recordOf = (template: unknown): Manifest["template"] =>
    parseManifest(JSON.stringify({ version: 1, files: {}, template })).template;

  it("reads which keys a template's files were written with, and an empty record as one that is there", () => {
    const template = { name: "app", files: [] };

    expect(recordOf({ ...template, keys: { data: "tanstack-query", graphql: "graph" } })).toEqual({
      ...template,
      keys: { data: "tanstack-query", graphql: "graph" },
    });
    expect(recordOf({ ...template, keys: { graphql: "graph" } })?.keys).toEqual({
      graphql: "graph",
    });
    // Written by a version that knows the keys, with neither: not the same
    // as no record, which an upgrade's command is worded by.
    expect(recordOf({ ...template, keys: {} })?.keys).toEqual({});
  });

  it("reads a record made before the keys were kept as one that names none", () => {
    // As 0.7.0 wrote it. No key is made up for it, and the rest is read.
    const old = { id: "fullstack", version: "0.7.0", cli: "^0.7.0", name: "app", files: ["a"] };

    expect(recordOf(old)).toEqual(old);
    expect(recordOf(old)).not.toHaveProperty("keys");
  });

  it("takes from the keys only the two names, and only text", () => {
    const template = { name: "app", files: [] };

    // A manifest is a file in a checkout: what it says ends on a command line.
    expect(
      recordOf({ ...template, keys: { data: 7, graphql: ["graph"], template: "../x", cli: "*" } })
        ?.keys,
    ).toEqual({});
    expect(recordOf({ ...template, keys: "tanstack-query" })).not.toHaveProperty("keys");
    expect(recordOf({ ...template, keys: ["data"] })).not.toHaveProperty("keys");
    expect(recordOf({ ...template, keys: null })).not.toHaveProperty("keys");
  });
});
