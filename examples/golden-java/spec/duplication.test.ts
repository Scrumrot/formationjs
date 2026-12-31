import { readFileSync } from "node:fs";

import { emitSpringResource } from "@formationjs/api-spring";
import type { ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { expect, it } from "vitest";

// How much of one resource's Java stands in another's.
//
// SonarQube's default gate lets 3% of new code be duplicated, and it counts
// ten statements in a row that are in two places. A project's second resource
// is where that shows, so two are generated here and compared: the order this
// project serves, and the golden API's product, which has a key of the
// client's and stamps of the server's. The product is generated for this alone
// and is not written anywhere.
//
// Counted harder than a scanner does, so that this fails first: over the
// tests' sources too, with imports in, every text taken for the same one, and
// with the two resources' names taken for one name as well as not. Counted in
// lines too, which is how the Rust target was measured.

/** How many statements, or lines, in a row are a run. */
const RUN = 10;

/** What the gate lets stand in two places, in a hundred. */
const MOST = 3;

/**
 * And in lines with the names taken for one, which no gate counts. What is
 * found that way is the imports and the frame of a class. It is held so that a
 * piece of the kit written into each resource would show.
 */
const RENAMED_LINES = 10;

const javaOf = (schema: string, options: ResourceOptions = {}): readonly string[] => {
  const document = JSON.parse(readFileSync(new URL(schema, import.meta.url), "utf8")) as {
    title: string;
  };
  const form = fromJsonSchema(document, { name: document.title });

  if (form.kind === "failed") throw new Error(`${schema} is not read`);

  const resource = resourceFromForm(form.value, options);

  if (resource.kind === "failed") throw new Error(`${schema} is no resource`);

  return emitSpringResource({
    resource: resource.value,
    schemaOrigin: "generated",
    basePackage: "golden",
    database: "postgres",
  }).files.flatMap(({ path, content }) => (path.endsWith(".java") ? [content] : []));
};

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
    .split(AT[unit])
    .map((part) => part.replace(/\s+/g, " ").trim())
    .filter((part) => part !== "");

const runsOf = (parts: readonly string[]): readonly string[] =>
  parts.slice(RUN - 1).map((_, at) => parts.slice(at, at + RUN).join("\n"));

/** How many parts in a hundred are in a run that is among the other's. */
const shared = (files: readonly string[], others: readonly string[], unit: Unit): number => {
  const elsewhere = new Set(others.flatMap((file) => runsOf(partsOf(file, unit))));
  const counts = files.map((file) => {
    const parts = partsOf(file, unit);
    const runs = runsOf(parts).map((run) => elsewhere.has(run));

    return {
      all: parts.length,
      twice: parts.filter((_, at) => runs.slice(Math.max(0, at - RUN + 1), at + 1).includes(true))
        .length,
    };
  });
  const sum = (of: "all" | "twice"): number =>
    counts.reduce((total, count) => total + count[of], 0);

  return (100 * sum("twice")) / sum("all");
};

const unnamed = (files: readonly string[], name: string): readonly string[] =>
  files.map((file) => file.replaceAll(name, "Thing").replaceAll(name.toLowerCase(), "thing"));

/** The worse of the two ways round, as written and with the names taken for one. */
const figures = (
  orders: readonly string[],
  products: readonly string[],
  unit: Unit,
): readonly number[] =>
  [
    [orders, products] as const,
    [unnamed(orders, "Order"), unnamed(products, "Product")] as const,
  ].map(([one, other]) => Math.max(shared(one, other, unit), shared(other, one, unit)));

it.each(["statements", "lines"] as const)(
  "a second resource repeats less of the first than a scanner lets it, in %s",
  (unit) => {
    const orders = javaOf("../../golden/schemas/order.json");
    const products = javaOf("../../golden-api/schemas/product.json", { key: "sku" });
    const all = [orders, products].map((files) =>
      files.reduce((total, file) => total + partsOf(file, unit).length, 0),
    );
    const found = figures(orders, products, unit);

    if (process.env["GOLDEN_JAVA_FIGURES"] !== undefined) {
      process.stderr.write(`${unit}: ${all.join(" and ")}, shared: ${found.join("% and ")}%\n`);
    }
    // Something was compared, and the measure finds what is there to be found.
    expect(Math.min(...all)).toBeGreaterThan(50);
    expect(shared(orders, orders, unit)).toBeGreaterThan(50);
    found.forEach((figure, at) =>
      expect(figure).toBeLessThan(at === 1 && unit === "lines" ? RENAMED_LINES : MOST),
    );
  },
);
