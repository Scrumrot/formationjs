import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, it } from "vitest";

// How much of one resource's Java stands in another's.
//
// SonarQube's default gate lets 3% of new code be duplicated, and it counts
// ten statements in a row that are in two places. A project's second resource
// is where that shows, and the rest of them after it: every resource this
// project has is compared with all the others at once, and with the kit.
//
// In statements this counts as SonarQube counts Java: a statement ends at a
// semicolon or a brace, every text is taken for the same one, and a file's
// package and imports are left out (`JavaStatementBuilder`, in its source). It
// is counted harder in two ways, so that this fails first: over the tests'
// sources too, and with the resources' names taken for one name as well as not.
//
// And it is counted in lines, which no gate does and which is how the Rust
// target was measured. A statement of SQL is one text to a scanner, whatever it
// says, and is read by a person line by line.

/** How many statements, or lines, in a row are a run. */
const RUN = 10;

/**
 * What may stand in two places, in a hundred: as written, and with the names
 * taken for one. The first pair is the gate's. The second is where the project
 * is, held so that a piece of the kit written into each resource would show.
 * With the names taken for one, what is left is the frame of each class: a
 * controller, a repository and two tests are nothing else.
 */
const MOST = { statements: [3, 3], lines: [6, 27] } as const;

type Module = Readonly<{
  /** The folder: `orders`, or `kit`. */
  name: string;
  files: readonly string[];
}>;

const sources = (["main", "test"] as const).map((source) =>
  fileURLToPath(new URL(`../src/${source}/java/golden`, import.meta.url)),
);

const modules: readonly Module[] = readdirSync(sources[0] ?? "", { withFileTypes: true })
  // `callers` is who calls in this example, and nothing that a project is given.
  .filter((entry) => entry.isDirectory() && entry.name !== "callers")
  .map(({ name }) => ({
    name,
    files: sources.flatMap((root) =>
      readdirSync(join(root, name)).map((file) => readFileSync(join(root, name, file), "utf8")),
    ),
  }));

const resources = modules.filter(({ name }) => name !== "kit");

/** What a file is counted in: what ends in a semicolon or opens a block, or its lines. */
type Unit = "statements" | "lines";

const AT: Readonly<Record<Unit, RegExp>> = { statements: /[;{}]/, lines: /\n/ };

/**
 * A file in those, without its comments. A text is any other text, as a
 * scanner has it. But one of several lines, which is SQL here, is its lines
 * where lines are counted: they are read by whoever reads the file, and are as
 * much the same or not as any others.
 */
const partsOf = (source: string, unit: Unit): readonly string[] =>
  source
    .split('"""')
    .map((piece, at) =>
      at % 2 === 1
        ? unit === "lines"
          ? piece
          : ""
        : piece.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "").replace(/"(?:\\.|[^"\\])*"/g, '""'),
    )
    .join('""')
    // An annotation is a statement of its own to the scanner.
    .replace(/@\w+(?:\([^)]*\))?/g, (note) => (unit === "lines" ? note : `;${note};`))
    .split(AT[unit])
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part !== "" && !/^(?:import|package) /.test(part));

const runsOf = (parts: readonly string[]): readonly string[] =>
  parts.slice(RUN - 1).map((_, at) => parts.slice(at, at + RUN).join("\n"));

type Counts = Readonly<{ all: number; twice: number }>;

/** How many parts are in a run that is among the others', of how many. */
const counted = (
  files: readonly string[],
  others: readonly string[],
  unit: Unit,
): readonly Counts[] => {
  const elsewhere = new Set(others.flatMap((file) => runsOf(partsOf(file, unit))));

  return files.map((file) => {
    const parts = partsOf(file, unit);
    const runs = runsOf(parts).map((run) => elsewhere.has(run));

    return {
      all: parts.length,
      twice: parts.filter((_, at) => runs.slice(Math.max(0, at - RUN + 1), at + 1).includes(true))
        .length,
    };
  });
};

const inAHundred = (counts: readonly Counts[]): number =>
  (100 * counts.reduce((total, count) => total + count.twice, 0)) /
  counts.reduce((total, count) => total + count.all, 0);

/** The record's name, and its folder's, taken for one that every resource has. */
const unnamed = ({ name, files }: Module): Module => {
  const record = files.flatMap(
    (file) => /public final class (\w+)Resource \{/.exec(file)?.[1] ?? [],
  )[0];

  if (record === undefined) return { name, files };

  return {
    name,
    files: files.map((file) =>
      file
        .replaceAll(record, "Thing")
        .replaceAll(name, "things")
        .replaceAll(record.toLowerCase(), "thing"),
    ),
  };
};

/**
 * What a module is compared by. In statements every file is compared with every
 * other, the kit's too, as the scanner does. In lines a resource is compared
 * with the others and the kit: a record and its input name the same fields one
 * below the other, which is one statement and many lines.
 */
const comparedIn = (all: readonly Module[], unit: Unit): readonly Module[] =>
  unit === "lines"
    ? all
    : all.flatMap(({ name, files }) =>
        files.map((file, at) => ({ name: `${name} ${at}`, files: [file] })),
      );

/** What of every module stands in another. */
const shared = (all: readonly Module[], unit: Unit): number => {
  const compared = comparedIn(all, unit);

  return inAHundred(
    compared
      .filter(({ name }) => name !== "kit")
      .flatMap((one) =>
        counted(
          one.files,
          compared.filter((other) => other !== one).flatMap(({ files }) => files),
          unit,
        ),
      ),
  );
};

it("has every resource the Rust example has, and the four that point at each other", () => {
  expect(resources).toHaveLength(19);
  resources.forEach(({ files }) => expect(files.length).toBeGreaterThan(8));
});

it.each(["statements", "lines"] as const)(
  "no more of it is in two places than a scanner lets be, in %s",
  (unit) => {
    const found = [shared(modules, unit), shared(modules.map(unnamed), unit)];
    // The measure finds what is there to be found: everything beside a copy of
    // itself. In statements that is the kit, since no file of a resource's has
    // ten of them to be in two places.
    const copied = modules.flatMap((one) => [one, { ...one, name: `${one.name} again` }]);
    const all = shared(copied, unit);

    if (process.env["GOLDEN_JAVA_FIGURES"] !== undefined) {
      process.stderr.write(`${unit}, shared: ${found.join("% and ")}%, beside a copy: ${all}%\n`);
    }
    expect(all).toBeGreaterThan(50);
    found.forEach((figure, at) => expect(figure).toBeLessThan(MOST[unit][at] ?? 0));
  },
);
