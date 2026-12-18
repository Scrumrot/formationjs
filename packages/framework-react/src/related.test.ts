import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { RelatedField } from "./related.js";
import { RELATED_TYPES, labelOf, relatedOptionsType } from "./related.js";

// What a page writes about another resource's records, asked two ways: of the
// compiler, for the type a page is handed that resource by, and by running
// the expression that reads one of its records as what it is called. Neither
// shows in the text alone: the type was right to read and did not take the
// record Zod types, and the expression drew a link with nothing in it.

const customer = (label?: string): RelatedField => ({
  field: "customerId",
  key: "string",
  to: { noun: "customer", key: "id", ...(label === undefined ? {} : { label }) },
});

/**
 * What the compiler says of a module, under the two settings every template
 * has and the reviewer's finding turns on. All of it, and not a chosen few
 * numbers: the module is whole, so anything said of it is a fault.
 */
const faults = (source: string): readonly string[] => {
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts"],
    types: [],
    strict: true,
    exactOptionalPropertyTypes: true,
    noEmit: true,
    skipLibCheck: true,
  };
  const host = ts.createCompilerHost(options);
  const program = ts.createProgram({
    rootNames: ["/page/related.ts"],
    options,
    host: {
      ...host,
      fileExists: (path) => path === "/page/related.ts" || host.fileExists(path),
      readFile: (path) => (path === "/page/related.ts" ? source : host.readFile(path)),
      getSourceFile: (path, version, ...rest) =>
        path === "/page/related.ts"
          ? ts.createSourceFile(path, source, version)
          : host.getSourceFile(path, version, ...rest),
    },
  });

  return ts
    .getPreEmitDiagnostics(program)
    .map((entry) => `TS${entry.code} ${ts.flattenDiagnosticMessageText(entry.messageText, " ")}`);
};

/**
 * A page's types for one field, and an app handing it the client generated
 * for the other resource. The record is written as Zod infers one: a field
 * that may be left out is `?: T | undefined`, whatever the project's settings.
 */
const handed = (related: RelatedField, record: string): string =>
  [
    // React's and the browser's, which the page has; all that is asked of
    // either here is a name.
    "type HTMLElement = unknown;",
    "type MouseEvent<Target> = Readonly<{ target: Target }>;",
    RELATED_TYPES,
    relatedOptionsType("OrderListPageRelated", "order", [related]),
    `type Customer = ${record};`,
    "type CustomerClient = Readonly<{",
    "  list: (query?: Readonly<{ limit?: number; offset?: number }>) => Promise<",
    '    | Readonly<{ kind: "ok"; page: Readonly<{ items: readonly Customer[]; total: number }> }>',
    '    | Readonly<{ kind: "unreachable"; cause: unknown }>',
    "  >;",
    "  read: (id: string) => Promise<",
    '    | Readonly<{ kind: "found"; record: Customer; version?: string }>',
    '    | Readonly<{ kind: "not_found" }>',
    "  >;",
    "}>;",
    "declare const client: CustomerClient;",
    "export const related: OrderListPageRelated = { customerId: { client } };",
  ].join("\n");

describe("the type a page is handed another resource by", () => {
  it("takes a record whose label may be left out, as Zod types one", () => {
    // `nickname?: string | number | null` does not take `string | undefined`
    // under `exactOptionalPropertyTypes`, which every template sets (TS2375).
    expect(
      faults(handed(customer("nickname"), "{ id: string; nickname?: string | undefined }")),
    ).toEqual([]);
    expect(relatedOptionsType("OrderListPageRelated", "order", [customer("nickname")])).toContain(
      "customerId?: Related<string, Readonly<{ id: string; nickname?: string | number | null | undefined }>> | undefined;",
    );
  }, 60_000);

  it("takes one whose label is always there, one that may be null, and one with no label", () => {
    expect(faults(handed(customer("name"), "{ id: string; name: string }"))).toEqual([]);
    expect(
      faults(handed(customer("name"), "{ id: string; name?: string | null | undefined }")),
    ).toEqual([]);
    expect(faults(handed(customer("rank"), "{ id: string; rank: number }"))).toEqual([]);
    expect(faults(handed(customer(), "{ id: string; name: string }"))).toEqual([]);
  }, 60_000);

  it("is a check that can fail: a record of another shape is refused", () => {
    expect(
      faults(handed(customer("name"), "{ id: string; name: boolean }")).map((fault) =>
        fault.slice(0, 6),
      ),
    ).toEqual(["TS2322"]);
  }, 60_000);
});

describe("what a record another one points at is called", () => {
  /** The emitted expression, run over one record. */
  const called = (related: RelatedField, item: unknown): unknown =>
    (
      new Function(
        `${ts.transpileModule(`const labelOf = (item: any) => ${labelOf(related)};`, {}).outputText}\nreturn labelOf;`,
      )() as (item: unknown) => unknown
    )(item);

  it("is its label", () => {
    expect(called(customer("name"), { id: "c1", name: "Ada" })).toBe("Ada");
    expect(called(customer("rank"), { id: "c1", rank: 0 })).toBe("0");
    // As it is held: the text is not the page's to tidy.
    expect(called(customer("name"), { id: "c1", name: " Ada " })).toBe(" Ada ");
  });

  it("is its key where it has no label, or holds nothing in it", () => {
    expect(called(customer(), { id: "c1", name: "Ada" })).toBe("c1");
    expect(called(customer("name"), { id: "c1" })).toBe("c1");
    expect(called(customer("name"), { id: "c1", name: null })).toBe("c1");
  });

  it("is its key where the label is the empty text, or only space: a link nobody can see is no link", () => {
    expect(called(customer("name"), { id: "c1", name: "" })).toBe("c1");
    expect(called(customer("name"), { id: "c1", name: "   " })).toBe("c1");
    expect(called(customer("name"), { id: "c1", name: "\t\n\u00a0" })).toBe("c1");
    expect(called(customer("name"), { id: 7, name: "" })).toBe("7");
  });
});
