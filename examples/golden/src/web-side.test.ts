import { readFile, readdir } from "node:fs/promises";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The web side of a resource whose routes are in Rust
// (`src/generated/zustand-mui9-axum`), held to the same resource generated
// with its routes in TypeScript (`src/generated/zustand-mui9`): the same
// schema and the same flags, but for `--api`.
//
// The other specs here render a resource's form, table and pages and drive
// them against its own routes, in process. This tree has no routes to do that
// with, and does not need its own run of them: what it draws is the text the
// tree beside it draws. That is what this spec says, file by file, and it
// names every place the two are not the same text, which is where a type is
// imported from. `tsc` then says the difference is sound: this tree compiles
// alone (`tsconfig.zustand-mui9-axum.json`, which includes that tree and
// nothing else, this file not excepted: it is typechecked with the specs of
// the tree beside it).

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const WEB = here("./generated/zustand-mui9-axum/resources/orders");
const BESIDE = here("./generated/zustand-mui9/resources/orders");

/** Every file under a folder, by its path from there, in order. */
const filesIn = async (folder: string): Promise<readonly string[]> =>
  (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) =>
      `${entry.parentPath}/${entry.name}`
        .replace(/\\/g, "/")
        .slice(folder.replace(/\\/g, "/").length + 1),
    )
    .sort();

/**
 * A statement that imports types, and nothing else, from one of the modules
 * the types of a list and of an issue are declared in: the repository and the
 * handlers where there is a server beside the file, the module of types where
 * there is not. Whole, with the line it ends, however the formatter broke it.
 */
const TYPE_IMPORT = /^import type \{([^}]*)\} from "\.\/(repository|handlers|types)";\n/gm;

type Parted = Readonly<{
  /** The file with those statements taken out: every other character, in its place. */
  rest: string;
  /** What each of them imports, and from which module, in the order they are written. */
  taken: readonly Readonly<{ from: string; types: readonly string[] }>[];
}>;

/**
 * A file as the two things this spec holds apart: where its types come from,
 * and everything else. Two files whose `rest` is the same text are the same
 * lines in the same order, each as often, once those statements are out of
 * both. Asking only which lines one has that the other lacks would let a line
 * that moved, or was written twice, pass for no difference at all.
 */
const parted = async (folder: string, file: string): Promise<Parted> => {
  const source = await readFile(`${folder}/${file}`, "utf8");

  return {
    rest: source.replace(TYPE_IMPORT, ""),
    taken: [...source.matchAll(TYPE_IMPORT)].map((match) => ({
      from: match[2] ?? "",
      types: (match[1] ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter((name) => name !== ""),
    })),
  };
};

/** Every type a file takes from those modules, whichever statement names it. */
const typesOf = (file: Parted): readonly string[] => file.taken.flatMap((taken) => taken.types);

/** What is drawn, and what holds what is drawn: the same text in both trees. */
const SAME = [
  "OrderDetails.tsx",
  "OrderDetailsPage.tsx",
  "OrderForm/OrderForm.tsx",
  "OrderForm/controls.tsx",
  "OrderForm/index.ts",
  "OrderForm/schema.ts",
  "OrderForm/store.ts",
  "OrderListPage.tsx",
  "model.ts",
  "schema.ts",
  "useOrderDetailsPage.ts",
];

describe("the web side of a resource whose routes are in Rust", () => {
  it("holds what a browser is sent, and nothing that is a server", async () => {
    const [web, beside] = [await filesIn(WEB), await filesIn(BESIDE)];

    expect(web).toEqual(
      [
        ...SAME,
        "OrderListTable.tsx",
        "client.ts",
        "index.ts",
        "types.ts",
        "useOrderListPage.ts",
      ].sort(),
    );
    // What the tree beside it has that this does not is its server, and the
    // example bodies for trying one by hand.
    expect(beside.filter((file) => !web.includes(file))).toEqual([
      "example.ts",
      "handlers.ts",
      "repository.ts",
      "routes.ts",
    ]);
    // And what this has that it does not is where those modules' types went.
    expect(web.filter((file) => !beside.includes(file))).toEqual(["types.ts"]);
  });

  it.each(SAME)("has %s as the text it is beside TypeScript routes", async (file) => {
    expect(await readFile(`${WEB}/${file}`, "utf8")).toBe(
      await readFile(`${BESIDE}/${file}`, "utf8"),
    );
  });

  it("has the table and the list page's hook but for where one type is imported from", async () => {
    // A table's headings sort its list, and the hook holds what the list is
    // narrowed and sorted by: both are typed by what a list takes, which is
    // declared in the repository where there is one.
    const table = [
      await parted(WEB, "OrderListTable.tsx"),
      await parted(BESIDE, "OrderListTable.tsx"),
    ] as const;
    const hook = [
      await parted(WEB, "useOrderListPage.ts"),
      await parted(BESIDE, "useOrderListPage.ts"),
    ] as const;

    // Everything else, to the character: the same lines, in the same order.
    expect(table[0].rest).toBe(table[1].rest);
    expect(hook[0].rest).toBe(hook[1].rest);
    // And the one statement names the same types, from the other module.
    expect(table[0].taken).toEqual([{ from: "types", types: ["OrderSort"] }]);
    expect(table[1].taken).toEqual([{ from: "repository", types: ["OrderSort"] }]);
    expect(hook[0].taken).toEqual([{ from: "types", types: ["OrderFilter", "OrderSort"] }]);
    expect(hook[1].taken).toEqual([{ from: "repository", types: ["OrderFilter", "OrderSort"] }]);
  });

  it("has the client but for that, in one statement where there were two modules to name", async () => {
    const [web, beside] = [await parted(WEB, "client.ts"), await parted(BESIDE, "client.ts")];

    expect(web.rest).toBe(beside.rest);
    expect(beside.taken).toEqual([
      { from: "repository", types: ["OrderFilter", "OrderPage", "OrderSort"] },
      // An issue, and an issue at a row of a file of records.
      { from: "handlers", types: ["OrderIssue", "OrderRowIssue"] },
    ]);
    // The same types in the same order, from the one module.
    expect(web.taken).toEqual([{ from: "types", types: typesOf(beside) }]);
  });

  it("is told apart from its neighbour by a line that moved or was written twice", async () => {
    // The helper above, held to what it is for: a file that has every line
    // of another and no line more is still another file.
    const source = await readFile(`${BESIDE}/OrderListTable.tsx`, "utf8");
    const lines = source.split("\n");
    const first = lines.findIndex((line) => line.startsWith("export "));
    const moved = [...lines.slice(0, first), ...lines.slice(first + 1), lines[first] ?? ""];
    const twice = [...lines.slice(0, first + 1), ...lines.slice(first)];

    expect(first).toBeGreaterThan(0);
    expect(moved.join("\n").replace(TYPE_IMPORT, "")).not.toBe(source.replace(TYPE_IMPORT, ""));
    expect(twice.join("\n").replace(TYPE_IMPORT, "")).not.toBe(source.replace(TYPE_IMPORT, ""));
    // Both of which hold the same set of lines as the file they were made from.
    expect(moved.filter((line) => !lines.includes(line))).toEqual([]);
    expect(twice.filter((line) => !lines.includes(line))).toEqual([]);
  });

  it("declares in its module of types only what those statements import", async () => {
    const types = await readFile(`${WEB}/types.ts`, "utf8");

    expect([...types.matchAll(/^export type (\w+)/gm)].map((match) => match[1])).toEqual([
      "OrderFilter",
      "OrderSort",
      "OrderPage",
      "OrderIssue",
      "OrderRowIssue",
    ]);
    // Types alone: there is nothing in it for a browser to download and run.
    expect(types).not.toMatch(/^(export )?(const|function|let|var|class|enum) /m);
  });

  it("imports nothing that is not in the tree, but for the libraries a browser is sent", async () => {
    const files = await filesIn(WEB);
    /** Everything a file names as a module: after `from`, after a bare `import`, inside `import()`. */
    const named = async (
      file: string,
    ): Promise<readonly Readonly<{ file: string; specifier: string }>[]> =>
      [
        ...(await readFile(`${WEB}/${file}`, "utf8")).matchAll(
          /(?:\bfrom\s+|\bimport\s*\(?\s*)"([^"]+)"/g,
        ),
      ].map((match) => ({ file, specifier: match[1] ?? "" }));
    const imports = (await Promise.all(files.map(named))).flat();
    const relative = imports.filter(({ specifier }) => specifier.startsWith("."));
    /**
     * The file in the tree a relative specifier lands on, as a path from the
     * tree's root, or nothing: a module, a module's `.tsx`, or a folder's index.
     * A path that climbs out of the tree normalizes to one that begins `..`,
     * which is no file in it, so that is refused here and not by luck.
     */
    const landing = ({
      file,
      specifier,
    }: Readonly<{ file: string; specifier: string }>): string | undefined => {
      const target = posix.normalize(posix.join(posix.dirname(file), specifier));

      return [`${target}.ts`, `${target}.tsx`, `${target}/index.ts`, `${target}/index.tsx`].find(
        (candidate) => files.includes(candidate),
      );
    };

    // There are some, or the check below would hold of a tree of no imports.
    expect(relative.length).toBeGreaterThan(10);
    expect(relative.filter((entry) => landing(entry) === undefined)).toEqual([]);
    // And the same check does refuse the two ways out there are: up and
    // across into the tree beside this one, and a module this tree lacks.
    expect(
      landing({
        file: "client.ts",
        specifier: "../../../zustand-mui9/resources/orders/repository",
      }),
    ).toBeUndefined();
    expect(landing({ file: "OrderForm/store.ts", specifier: "../repository" })).toBeUndefined();
    expect(landing({ file: "OrderForm/store.ts", specifier: "../model" })).toBe("model.ts");

    // What is left is packages. No framework that serves, and no driver for
    // a database.
    expect(
      [
        ...new Set(
          imports
            .filter(({ specifier }) => !specifier.startsWith("."))
            .map(({ specifier }) => specifier),
        ),
      ].sort(),
    ).toEqual(["@mui/material", "react", "zod", "zustand"]);
  });
});
