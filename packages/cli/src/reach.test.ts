import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import type { Look, Seen, Survey } from "./reach.js";
import {
  identitiesOf,
  keysToSee,
  lookFrom,
  mayRemoveFolder,
  surveyOf,
  verdictOn,
} from "./reach.js";

// What a run asks the disk before it removes anything, held to two disks
// that are neither of them the one these tests run on: one that folds case,
// as every Windows disk and most macOS ones do, and one that does not. The
// decisions are functions of what was seen, so a disk here is a list of the
// files on it and a rule for when two names are one.
//
// That the real disk is asked rightly is the last part of this file, and
// that a run goes by the answers is `deliver.test.ts`.

type Disk = Readonly<{
  /** Every file, as it was named when it was made. */
  files: readonly string[];
  /** Directories that are links to somewhere else. */
  links?: readonly string[];
  /** Whether `Src` and `src` are one name. */
  folds: boolean;
}>;

/**
 * A disk made of a list of names. What tells two files apart on it is the
 * name the file was made under, as the disk compares names: so two spellings
 * lead to one identity exactly when the disk takes them for one name.
 */
const diskOf =
  ({ files, links = [], folds }: Disk): Look =>
  (key) => {
    const spelt = (path: string): string => (folds ? path.toLowerCase() : path);
    const at = spelt(key);
    const file = files.find((name) => spelt(name) === at);
    const holder = files.find((name) => spelt(name).startsWith(`${at}/`));
    const seen: Seen = links.map(spelt).includes(at)
      ? { kind: "link" }
      : file !== undefined
        ? { kind: "file", identity: `file ${spelt(file)}` }
        : holder !== undefined || at === ""
          ? { kind: "directory", identity: `directory ${at}` }
          : { kind: "absent" };

    return Promise.resolve(seen);
  };

const FOLDING = [true, false] as const;

/** Everything one judgement needs, looked at as a run looks at it. */
const judged = async (
  disk: Disk,
  candidates: readonly string[],
  {
    produced = [],
    apart = [],
  }: Readonly<{ produced?: readonly string[]; apart?: readonly string[] }>,
): Promise<readonly string[]> => {
  const survey = await surveyOf(keysToSee(candidates, [...produced, ...apart]), diskOf(disk));

  return candidates.map((key) => {
    const verdict = verdictOn(key, {
      survey,
      written: identitiesOf(produced, survey),
      apart: identitiesOf(apart, survey),
    });

    return verdict.kind === "linked" ? `linked through ${verdict.through}` : verdict.kind;
  });
};

describe("a file the record says this run stopped writing", () => {
  const OLD = ["src/resources/tasks/model.ts", "src/resources/tasks/routes.ts"];
  const NEW = OLD.map((key) => key.replace("src/resources", "src/Resources"));

  it("is the file this run writes, on a disk where a change of case is no change of place", async () => {
    // `"out": "src/resources"` became `"src/Resources"`. The record names the
    // old spelling, the run writes the new, and both lead to the same files:
    // removed as orphans, they were the files the run had just reported.
    expect(await judged({ files: OLD, folds: true }, OLD, { produced: NEW })).toEqual([
      "same",
      "same",
    ]);
  });

  it("is another file on a disk that tells the two apart, and is not left there for good", async () => {
    // Before the run, when nothing is at the new place yet.
    expect(await judged({ files: OLD, folds: false }, OLD, { produced: NEW })).toEqual([
      "removable",
      "removable",
    ]);
    // And after one, when both folders are really there.
    expect(await judged({ files: [...OLD, ...NEW], folds: false }, OLD, { produced: NEW })).toEqual(
      ["removable", "removable"],
    );
  });

  it.each(FOLDING)(
    "is told from a module renamed only in case the same way (folding: %s)",
    async (folds) => {
      expect(
        await judged({ files: ["src/app.ts"], folds }, ["src/app.ts"], {
          produced: ["src/App.ts"],
        }),
      ).toEqual([folds ? "same" : "removable"]);
    },
  );

  it.each(FOLDING)(
    "is removable when it is nothing this run writes (folding: %s)",
    async (folds) => {
      expect(
        await judged({ files: [...OLD, "src/api/tasks/model.ts"], folds }, OLD, {
          produced: ["src/api/tasks/model.ts", "src/api/tasks/routes.ts"],
        }),
      ).toEqual(["removable", "removable"]);
    },
  );

  it("is in the migrations directory under any name the disk takes for it", async () => {
    const files = ["migrations/0001_create_tasks.sql", "migrations/snapshot.json"];
    const cased = ["Migrations/0001_create_tasks.sql", "MIGRATIONS/snapshot.json"];

    expect(await judged({ files, folds: true }, cased, { apart: ["migrations"] })).toEqual([
      "apart",
      "apart",
    ]);
    // Where case tells them apart those are other directories, with other
    // files in them or none.
    expect(
      await judged({ files: [...files, ...cased], folds: false }, cased, {
        apart: ["migrations"],
      }),
    ).toEqual(["removable", "removable"]);
    // And under its own name it is that directory on any disk.
    expect(
      await judged({ files, folds: false }, ["migrations/sub/0002.sql", ...files], {
        apart: ["migrations"],
      }),
    ).toEqual(["apart", "apart", "apart"]);
  });

  it.each(FOLDING)(
    "is never reached through a link, wherever the link leads (folding: %s)",
    async (folds) => {
      const disk = {
        files: ["src/linked/victim.txt", "src/deep/linked/a/b.txt", "src/plain/kept.ts"],
        links: ["src/linked", "src/deep/linked"],
        folds,
      };

      expect(
        await judged(
          disk,
          ["src/linked/victim.txt", "src/deep/linked/a/b.txt", "src/plain/kept.ts"],
          {},
        ),
      ).toEqual(["linked through src/linked", "linked through src/deep/linked", "removable"]);
    },
  );

  it("is not removed where it is itself a link", async () => {
    expect(
      await judged({ files: ["src/a.ts"], links: ["src/b.ts"], folds: false }, ["src/b.ts"], {}),
    ).toEqual(["linked through src/b.ts"]);
  });

  it("stops at the first thing in the way, from the project's root down", async () => {
    // A link above the migrations directory decides, and is what is said.
    expect(
      await judged(
        { files: ["db/migrations/0001.sql"], links: ["db"], folds: false },
        ["db/migrations/0001.sql"],
        { apart: ["db/migrations"] },
      ),
    ).toEqual(["linked through db"]);
  });

  it("is looked for links from the directory the config names down, where it is outside the project", async () => {
    const keys = ["../shared/tasks/model.ts", "../shared/linked/model.ts"];
    const seen = (links: readonly string[]): Promise<Survey> =>
      surveyOf(keysToSee(keys, []), diskOf({ files: keys, links, folds: false }));
    const disks = async (links: readonly string[]): Promise<Parameters<typeof verdictOn>[1]> => ({
      survey: await seen(links),
      written: new Set<string>(),
      apart: new Set<string>(),
    });
    // The project is reached through a link, as a temporary directory on
    // macOS is. That is above the directory the config named, and is not
    // what the config's word is about.
    const reached = await disks(["..", "../shared/linked"]);

    expect(verdictOn("../shared/tasks/model.ts", reached, "../shared")).toEqual({
      kind: "removable",
    });
    expect(verdictOn("../shared/linked/model.ts", reached, "../shared")).toEqual({
      kind: "linked",
      through: "../shared/linked",
    });
    // The named directory is taken as the config gave it, a link or not, as
    // the writes of the same run take it.
    const named = await disks(["../shared"]);

    expect(verdictOn("../shared/tasks/model.ts", named, "../shared")).toEqual({
      kind: "removable",
    });
    // And the same of the folders: beneath the named directory, from it down.
    expect(mayRemoveFolder("../shared/tasks", reached.survey, new Set(), "../shared")).toBe(true);
    expect(mayRemoveFolder("../shared/linked", reached.survey, new Set(), "../shared")).toBe(false);
    expect(mayRemoveFolder("../shared/tasks", named.survey, new Set(), "../shared")).toBe(true);
    // Never the link itself, named or not.
    expect(mayRemoveFolder("../shared", named.survey, new Set())).toBe(false);
  });

  it("is taken through a directory the config names that is a link, and through no other", async () => {
    const keys = ["gen/tasks/model.ts", "gen/linked/model.ts", "web/gen/tasks/client.ts"];
    const survey = await surveyOf(
      keysToSee(keys, []),
      diskOf({ files: keys, links: ["gen", "gen/linked", "web"], folds: false }),
    );
    const disks = { survey, written: new Set<string>(), apart: new Set<string>() };

    // `"out": "gen"`, a junction to a package beside the project. The run
    // writes through it; refusing to remove through it left every dropped
    // resource there for good.
    expect(verdictOn("gen/tasks/model.ts", disks, "gen")).toEqual({ kind: "removable" });
    // What holds a named directory is part of the path the config gave.
    expect(verdictOn("web/gen/tasks/client.ts", disks, "web/gen")).toEqual({ kind: "removable" });
    // A link beneath one is nobody's word for anything.
    expect(verdictOn("gen/linked/model.ts", disks, "gen")).toEqual({
      kind: "linked",
      through: "gen/linked",
    });
    // And with no named directory above the file, every link on the way
    // from the project's root is in the way: the config has moved off it.
    expect(verdictOn("gen/tasks/model.ts", disks)).toEqual({ kind: "linked", through: "gen" });
    expect(mayRemoveFolder("gen/tasks", survey, new Set(), "gen")).toBe(true);
    expect(mayRemoveFolder("gen/tasks", survey, new Set())).toBe(false);
    expect(mayRemoveFolder("gen", survey, new Set())).toBe(false);
  });

  it("is still in the migrations directory where a named directory is above that", async () => {
    const keys = ["gen/migrations/0001.sql"];
    const survey = await surveyOf(
      keysToSee(keys, ["gen/migrations"]),
      diskOf({ files: keys, folds: false }),
    );

    expect(
      verdictOn(
        "gen/migrations/0001.sql",
        { survey, written: new Set(), apart: identitiesOf(["gen/migrations"], survey) },
        "gen",
      ),
    ).toEqual({ kind: "apart" });
  });

  it("is one of this run's own files before it is anything else, by whatever path the record names it", async () => {
    // The config named `gen`, a link, and now names where the link leads.
    // The record's paths go through the link, to the files this run writes.
    const disk: Look = (key) =>
      Promise.resolve(
        key === "gen"
          ? { kind: "link" }
          : key.endsWith("model.ts")
            ? { kind: "file", identity: "the one model" }
            : { kind: "directory", identity: key },
      );
    const survey = await surveyOf(
      keysToSee(["gen/tasks/model.ts"], ["../pkg-gen/tasks/model.ts"]),
      disk,
    );

    expect(
      verdictOn("gen/tasks/model.ts", {
        survey,
        written: identitiesOf(["../pkg-gen/tasks/model.ts"], survey),
        apart: new Set(),
      }),
    ).toEqual({ kind: "same" });
  });

  it("is no file where the record names a directory", async () => {
    expect(
      await judged(
        { files: ["src/resources/tasks/model.ts"], folds: false },
        ["src", "schemas"],
        {},
      ),
    ).toEqual(["directory", "removable"]);
  });

  it("is removable, to be found missing where it is read, when nothing is there", async () => {
    expect(await judged({ files: [], folds: false }, ["src/gone/model.ts"], {})).toEqual([
      "removable",
    ]);
  });

  it("is left where anything on the way could not be looked at, or was not", async () => {
    const refusing: Look = (key) =>
      Promise.resolve(
        key === "src/locked"
          ? { kind: "unknown", cause: "EPERM: operation not permitted" }
          : { kind: "directory", identity: key },
      );
    const survey = await surveyOf(keysToSee(["src/locked/model.ts"], []), refusing);
    const disks = { survey, written: new Set<string>(), apart: new Set<string>() };

    expect(verdictOn("src/locked/model.ts", disks)).toEqual({
      kind: "unknown",
      cause: "EPERM: operation not permitted",
    });
    // Nothing is removed on the strength of a question nobody asked.
    expect(verdictOn("src/elsewhere/model.ts", disks).kind).toBe("unknown");
  });
});

describe("a directory emptied by what a run removed", () => {
  const seen = (disk: Disk, keys: readonly string[]): Promise<Survey> =>
    surveyOf(keysToSee(keys, [""]), diskOf(disk));

  it("is never the directory the config names now under its old spelling", async () => {
    const files = ["src/resources/tasks/model.ts"];
    const keys = ["src/resources/tasks/x", "src/Resources/x"];
    const folding = await seen({ files, folds: true }, keys);
    const telling = await seen(
      { files: [...files, "src/Resources/tasks/model.ts"], folds: false },
      keys,
    );

    expect(
      mayRemoveFolder(
        "src/resources",
        folding,
        identitiesOf(["src/Resources", "src", ""], folding),
      ),
    ).toBe(false);
    // On a disk that tells them apart it is a real second folder, and goes.
    expect(
      mayRemoveFolder(
        "src/resources",
        telling,
        identitiesOf(["src/Resources", "src", ""], telling),
      ),
    ).toBe(true);
    // A folder beneath either is nobody's top.
    expect(
      mayRemoveFolder(
        "src/resources/tasks",
        folding,
        identitiesOf(["src/Resources", "src", ""], folding),
      ),
    ).toBe(true);
  });

  it.each(FOLDING)(
    "is never a link, and never reached through one (folding: %s)",
    async (folds) => {
      const survey = await seen(
        { files: ["src/linked/deep/victim.txt", "src/plain/a.ts"], links: ["src/linked"], folds },
        ["src/linked/deep/victim.txt", "src/plain/a.ts"],
      );
      const kept = identitiesOf([""], survey);

      // The junction itself was removed, named in the record as a directory
      // the config used to put resources in.
      expect(mayRemoveFolder("src/linked", survey, kept)).toBe(false);
      expect(mayRemoveFolder("src/linked/deep", survey, kept)).toBe(false);
      expect(mayRemoveFolder("src/plain", survey, kept)).toBe(true);
    },
  );

  it("is never one that was not seen to be a directory", async () => {
    const survey = await seen({ files: ["src/a.ts"], folds: false }, ["src/a.ts"]);
    const kept = identitiesOf([""], survey);

    expect(mayRemoveFolder("src/missing", survey, kept)).toBe(false);
    expect(mayRemoveFolder("src/a.ts", survey, kept)).toBe(false);
    // The project's root is a directory like any other to the disk, and is
    // kept by being named as one.
    expect(mayRemoveFolder("src", survey, identitiesOf(["src"], survey))).toBe(false);
  });
});

describe("looking", () => {
  it("asks about each key once, however many questions need the answer", async () => {
    const counting = vi.fn<Look>(() => Promise.resolve({ kind: "absent" }));

    await surveyOf(keysToSee(["a/b/c.ts", "a/b/d.ts", "a/e.ts"], ["a", "a/b/c.ts"]), counting);

    expect(counting.mock.calls.map(([key]) => key).sort()).toEqual([
      "a",
      "a/b",
      "a/b/c.ts",
      "a/b/d.ts",
      "a/e.ts",
    ]);
  });
});

describe("the real disk", () => {
  const inDirectory = async (body: (root: string) => Promise<void>): Promise<void> => {
    const root = await mkdtemp(join(tmpdir(), "formation-reach-"));

    try {
      await body(root);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  };

  it("tells a file from a directory from nothing, and one file from another", () =>
    inDirectory(async (root) => {
      await mkdir(join(root, "src/tasks"), { recursive: true });
      await writeFile(join(root, "src/tasks/a.ts"), "a\n", "utf8");
      await writeFile(join(root, "src/tasks/b.ts"), "a\n", "utf8");

      const look = lookFrom(root);
      const [a, b, folder, top, none, under] = await Promise.all(
        [
          "src/tasks/a.ts",
          "src/tasks/b.ts",
          "src/tasks",
          "",
          "src/none.ts",
          "src/tasks/a.ts/x",
        ].map(look),
      );

      expect([a?.kind, b?.kind, folder?.kind, top?.kind, none?.kind, under?.kind]).toEqual([
        "file",
        "file",
        "directory",
        "directory",
        "absent",
        // Beneath a file there is nothing, which is not the same as not knowing.
        "absent",
      ]);
      // The same text is not the same file.
      expect(a).not.toEqual(b);
      // And a path spelt the long way round is.
      expect(await look("src/../src/tasks/./a.ts")).toEqual(a);
    }));

  it("takes two spellings for one file exactly when this disk does", () =>
    inDirectory(async (root) => {
      await mkdir(join(root, "src"));
      await writeFile(join(root, "src/Model.ts"), "a\n", "utf8");

      const look = lookFrom(root);
      const [made, cased, folder, casedFolder] = await Promise.all(
        ["src/Model.ts", "src/model.ts", "src", "SRC"].map(look),
      );
      // Asked of the disk, and not of the platform's name: a macOS volume can
      // be either kind, and so can a Windows directory.
      const folds = cased?.kind === "file";

      expect(made?.kind).toBe("file");
      expect(cased).toEqual(folds ? made : { kind: "absent" });
      expect(casedFolder).toEqual(folds ? folder : { kind: "absent" });
    }));

  it("sees a link to a directory as a link, and not as the directory", (context) =>
    inDirectory(async (root) => {
      await mkdir(join(root, "project/src"), { recursive: true });
      await mkdir(join(root, "elsewhere"));
      await writeFile(join(root, "elsewhere/victim.txt"), "theirs\n", "utf8");

      // A junction on Windows, which needs no privilege there; a symbolic
      // link anywhere else. Where neither can be made there is nothing to see.
      const made = await symlink(
        join(root, "elsewhere"),
        join(root, "project/src/linked"),
        "junction",
      ).then(
        () => true,
        () => false,
      );

      if (!made) {
        context.skip("this environment cannot create a junction or a symbolic link");
        return;
      }

      const look = lookFrom(join(root, "project"));

      expect(await look("src/linked")).toEqual({ kind: "link" });
      // Through it the file is seen, as anything that removed it would reach it.
      expect((await look("src/linked/victim.txt")).kind).toBe("file");
      expect(
        verdictOn("src/linked/victim.txt", {
          survey: await surveyOf(keysToSee(["src/linked/victim.txt"], []), look),
          written: new Set(),
          apart: new Set(),
        }),
      ).toEqual({ kind: "linked", through: "src/linked" });
    }));
});
