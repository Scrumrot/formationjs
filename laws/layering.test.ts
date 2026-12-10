import type { GeneratedFile } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { laidOver, laidOverIn } from "../packages/project/src/template.js";
import type { Gen } from "./kit.js";
import { derive, holds, oneOf, shaped, someOf } from "./kit.js";

/**
 * A template is a base and the layers chosen over it, and laying one over
 * another is the only thing that ever happens to them.
 *
 * So it is worth knowing what kind of thing that operation is. These laws say
 * it is the plainest kind there is: it has a layer that does nothing (the
 * empty one), doing it twice is doing it once, and it does not matter how
 * three layers are grouped. Together those are why a template's choices can
 * be thought about one at a time, and why a choice whose layer has no files
 * needs no special case anywhere.
 *
 * What it is not is indifferent to order: the later layer wins. That is a law
 * too.
 *
 * And it does not care where in the project it happens. A template may be
 * put together from files that go under a folder of the project (a web app
 * under `web/`), so two layers laid in such a folder have to come to what
 * they come to at the root, the merged file included. That is what makes
 * "under a folder" a matter of paths and nothing else.
 *
 * The last law is the edge of that one. A `package.json` is merged at the
 * root and in the folders the operation is told hold a package, and in no
 * other: anywhere else it is a file like the ones beside it. That is what
 * keeps a template of somebody's own, which is told of no folder, coming
 * to what it came to before there was such a thing.
 */

type Layer = readonly GeneratedFile[];

const PATHS = ["src/app.ts", "src/main.ts", "Dockerfile", "README.md", ".gitignore"] as const;

const TEXTS = ["hono\n", "express\n", "fastify\n", ""] as const;

/**
 * A `package.json` as a template's layers hold one: the same kind of value at
 * the same key in every layer. Layers that disagreed on that (a string in one
 * where another has an object) would not group freely, and no template has
 * them: the file's shape is npm's and not a layer's to change.
 */
const manifest: Gen<string> = (seed, size) =>
  JSON.stringify({
    ...someOf(shaped({ name: oneOf(["a-service", "an-app"]), type: oneOf(["module"]) }), 50)(
      derive(seed, 0),
      size,
    ),
    scripts: someOf(
      shaped({
        build: oneOf(["tsc", "vite build"]),
        start: oneOf(["node dist/main.js", "node dist/server.js"]),
        test: oneOf(["vitest run"]),
      }),
      50,
    )(derive(seed, 1), size),
    dependencies: someOf(
      shaped({
        hono: oneOf(["^4.10.0", "^4.11.0"]),
        express: oneOf(["^5.1.0"]),
        zod: oneOf(["^4.6.7", "^4.7.0"]),
        pg: oneOf(["^8.16.0"]),
      }),
      50,
    )(derive(seed, 2), size),
  });

const layer: Gen<Layer> = (seed, size) => [
  ...PATHS.filter((_, at) => derive(seed, at) % 3 === 0).map((path, at) => ({
    path,
    content: oneOf(TEXTS)(derive(seed, 20 + at), size),
  })),
  ...(derive(seed, 40) % 2 === 0
    ? [{ path: "package.json", content: manifest(derive(seed, 41), size) }]
    : []),
];

const three: Gen<Readonly<{ base: Layer; one: Layer; two: Layer }>> = shaped({
  base: layer,
  one: layer,
  two: layer,
});

const MANY = 300;

/** What a set of files holds, whatever order they are in: a `package.json` by its value. */
const held = (files: Layer): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    files.map((file) => [
      file.path,
      file.path === "package.json" ? (JSON.parse(file.content) as unknown) : file.content,
    ]),
  );

/** A layer's files where they land when the layer goes under a folder. */
const under = (folder: string, files: Layer): Layer =>
  files.map((file) => ({ path: `${folder}/${file.path}`, content: file.content }));

describe("laying one layer of a template over another", () => {
  it("is left as it was by a layer with nothing in it, under it or over it", async () => {
    await holds(
      layer,
      (files) => {
        expect(held(laidOver(files, []))).toEqual(held(files));
        expect(held(laidOver([], files))).toEqual(held(files));
      },
      MANY,
    );
  });

  it("is done once however often the same layer is laid", async () => {
    await holds(
      three,
      ({ base, one }) => {
        const once = laidOver(base, one);

        expect(held(laidOver(once, one))).toEqual(held(once));
      },
      MANY,
    );
  });

  it("comes out the same however three layers are grouped", async () => {
    await holds(
      three,
      ({ base, one, two }) => {
        expect(laidOver(laidOver(base, one), two)).toEqual(laidOver(base, laidOver(one, two)));
      },
      MANY,
    );
  });

  it("gives a file to the last layer that has it, and keeps every file some layer has", async () => {
    await holds(
      three,
      ({ base, one, two }) => {
        const result = held(laidOver(laidOver(base, one), two));
        const last = (path: string): string | undefined =>
          [two, one, base].flatMap((files) => files.filter((file) => file.path === path))[0]
            ?.content;

        expect(Object.keys(result).sort()).toEqual(
          [...new Set([base, one, two].flat().map((file) => file.path))].sort(),
        );
        expect(PATHS.filter((path) => result[path] !== last(path))).toEqual([]);
      },
      MANY,
    );
  });

  it("merges the one file every layer has a stake in: a later layer adds to it and overrules, and takes nothing out", async () => {
    await holds(
      three,
      ({ base, one }) => {
        const read = (files: Layer): Readonly<Record<string, Readonly<Record<string, string>>>> =>
          (held(files)["package.json"] ?? {}) as Readonly<
            Record<string, Readonly<Record<string, string>>>
          >;
        const [below, over, result] = [read(base), read(one), read(laidOver(base, one))];
        const names = (manifests: typeof below): readonly string[] =>
          Object.keys(manifests.dependencies ?? {});

        // Every dependency either layer names is there, at the later layer's
        // version where both name it.
        expect([...names(result)].sort()).toEqual(
          [...new Set([...names(below), ...names(over)])].sort(),
        );
        expect(
          names(over).filter((name) => result.dependencies?.[name] !== over.dependencies?.[name]),
        ).toEqual([]);
        // And, where two layers were merged, in the order npm keeps them, so
        // the file reads as one somebody kept. A file only one layer has is
        // that layer's own, and is left as its author wrote it.
        const mergedFromTwo = [base, one].every((files) =>
          files.some((file) => file.path === "package.json"),
        );

        expect(mergedFromTwo ? names(result) : []).toEqual(
          mergedFromTwo ? [...names(result)].sort() : [],
        );
      },
      MANY,
    );
  });

  it("is the same in a folder that holds a package as at the root: laid under one, or laid and then put under it", async () => {
    await holds(
      three,
      ({ base, one, two }) => {
        // To the letter, and so the `package.json` too: were it merged only
        // at the root, the one in the folder would be the later layer's
        // alone here, and the base's dependencies gone from it.
        ["web", "apps/web"].forEach((folder) => {
          const laid = laidOverIn([folder]);

          expect(laid(laid(under(folder, base), under(folder, one)), under(folder, two))).toEqual(
            under(folder, laidOver(laidOver(base, one), two)),
          );
          // Being told of a folder takes nothing from the root: what is
          // laid there comes to what it came to before.
          expect(laid(laid(base, one), two)).toEqual(laidOver(laidOver(base, one), two));
        });
        // And a layer in a folder leaves the root's files alone, its
        // `package.json` among them: two manifests meet only at one path.
        const beside = laidOverIn(["web"])(base, under("web", one));

        expect(held(beside.filter((file) => !file.path.startsWith("web/")))).toEqual(held(base));
        expect(beside.filter((file) => file.path.startsWith("web/"))).toEqual(under("web", one));
      },
      MANY,
    );
  });

  it("merges a package.json nowhere it was not told of: in any other folder the later layer's is the file", async () => {
    /** A layer as plain replacement makes it: no file of it merged with anything. */
    const replaced = (below: Layer, over: Layer): Layer => [
      ...below.map((file) => over.find((candidate) => candidate.path === file.path) ?? file),
      ...over.filter((file) => !below.some((existing) => existing.path === file.path)),
    ];

    await holds(
      three,
      ({ base, one }) => {
        // Told of no folder, which is every template that is one directory:
        // a manifest in a folder is a file like the ones beside it. That is
        // what it was before a template could be laid over anything, and a
        // template of somebody's own must come to what it always came to.
        expect(laidOver(under("fixtures", base), under("fixtures", one))).toEqual(
          replaced(under("fixtures", base), under("fixtures", one)),
        );
        // And told of one folder, that is the folder, not one inside it or
        // one beside it.
        ["web/fixtures", "docs"].forEach((other) => {
          expect(laidOverIn(["web"])(under(other, base), under(other, one))).toEqual(
            replaced(under(other, base), under(other, one)),
          );
        });
      },
      MANY,
    );
  });
});

/**
 * A Markdown file is the other one that is not plain replacement: a layer's
 * may be blocks, whose lines go into the file below where that file names
 * them (`packages/project/src/blocks.ts`). The three laws at the top have to
 * hold of that too, or a README would depend on how a template's layers
 * happened to be grouped, and a choice with nothing to say in it would need
 * a case of its own.
 *
 * So the same three, over layers that each may have such a file, in every
 * kind there is: a document that marks places, one that marks none, blocks
 * for some of the places and for places nobody marked, and the two kinds of
 * file that are wrong (marks that cannot be read, and a file that says it is
 * blocks and has words outside them). The wrong ones are here on purpose.
 * Laying never fails, and what it makes of a wrong file has to group as
 * freely as what it makes of a right one, since it is laid before anybody
 * is told the file is wrong.
 *
 * Kept apart from the layers above, whose last law is that a file is
 * replaced whole everywhere a `package.json` is not merged: of a Markdown
 * file that is blocks, that is exactly what is not so.
 */
const mark = (name: string): string => `<!-- formation:block ${name} -->`;
const END = "<!-- formation:end -->";
const text = (...lines: readonly string[]): string => `${lines.join("\n")}\n`;

const MARKDOWN = [
  text(
    "# A",
    "",
    mark("who"),
    "",
    "Nobody.",
    "",
    END,
    "",
    "## B",
    "",
    mark("how"),
    END,
    "",
    "End.",
  ),
  text("# A", "", mark("who"), "", "Somebody else's default.", "", END),
  text("# A", "", "Nothing marked."),
  text("<!-- formation:blocks -->", "", mark("who"), "", "A token.", "", END),
  text("<!-- formation:blocks -->", "", mark("how"), "", "By hand.", "", END, "", mark("new"), END),
  text(
    "<!-- formation:blocks -->",
    "",
    mark("who"),
    "",
    "A certificate.",
    "",
    END,
    "",
    mark("new"),
    "",
    "More.",
    "",
    END,
  ),
  text("# A", "", mark("who"), "never closed"),
  text("<!-- formation:blocks -->", "", "Words outside.", "", mark("who"), END),
  "",
] as const;

const marked: Gen<Layer> = (seed, size) => [
  ...layer(derive(seed, 60), size),
  ...(derive(seed, 61) % 4 === 0
    ? []
    : [{ path: "GUIDE.md", content: oneOf(MARKDOWN)(derive(seed, 62), size) }]),
];

const threeMarked: Gen<Readonly<{ base: Layer; one: Layer; two: Layer }>> = shaped({
  base: marked,
  one: marked,
  two: marked,
});

describe("laying a layer whose Markdown file may be blocks", () => {
  it("is left as it was by a layer with nothing in it, under it or over it", async () => {
    await holds(
      marked,
      (files) => {
        expect(held(laidOver(files, []))).toEqual(held(files));
        expect(held(laidOver([], files))).toEqual(held(files));
      },
      MANY,
    );
  });

  it("is done once however often the same layer is laid", async () => {
    await holds(
      threeMarked,
      ({ base, one }) => {
        const once = laidOver(base, one);

        expect(held(laidOver(once, one))).toEqual(held(once));
      },
      MANY,
    );
  });

  it("comes out the same however three layers are grouped, to the byte", async () => {
    await holds(
      threeMarked,
      ({ base, one, two }) => {
        expect(laidOver(laidOver(base, one), two)).toEqual(laidOver(base, laidOver(one, two)));
      },
      MANY,
    );
  });

  it("is the same in a folder of the project as at its root", async () => {
    await holds(
      threeMarked,
      ({ base, one, two }) => {
        const laid = laidOverIn(["web"]);

        expect(laid(laid(under("web", base), under("web", one)), under("web", two))).toEqual(
          under("web", laidOver(laidOver(base, one), two)),
        );
      },
      MANY,
    );
  });
});
