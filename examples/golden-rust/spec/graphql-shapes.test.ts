import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

import type { AxumGraphInput } from "@formationjs/api-axum";
import { emitAxumGraph } from "@formationjs/api-axum";
import { generateProject } from "@formationjs/cli";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { Access, Operation } from "@formationjs/resource";
import { resolveAccess, resourceFromForm, targetFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { SourceFile } from "./crate";
import { CLIPPY, complaintsOf, declaring, scratchCrate, SLOW } from "./crate";

// Every way of writing a graph compiles, with nothing left over.
//
// A graph is written with a caller where a resource asks for one, and with a
// record where the project keeps its reads, and with neither, or either alone.
// What it has no use for is left out, and leaving out too little is a warning in
// Rust, and too much an error. The committed graphs are the two ends: the linked
// project's has neither and the guarded one's has both. So the four are compiled
// here, each over a project of its own, with resources that are asked for in
// every way there is: by a rule and by none, listed and not read, read and not
// listed.
//
// In the 2021 edition, as the other scratch crates are: the committed ones are
// compiled in the 2024 one, and a graph may be written into either.

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

type Kept = "writes" | "reads-and-writes";

type Entry = Readonly<{
  schema: string;
  key?: string;
  operations: readonly Operation[];
  /** Who may read it, in a project that asks. */
  read: "anyone" | "signed-in" | readonly string[];
}>;

const LINKED = "../../golden-api/linked/schemas";
const ENTRIES: readonly Entry[] = [
  { schema: `${LINKED}/team.json`, operations: ["read"], read: ["auditor"] },
  { schema: `${LINKED}/badge.json`, key: "code", operations: ["list"], read: "anyone" },
  { schema: `${LINKED}/desk.json`, key: "number", operations: ["list", "read"], read: "anyone" },
  { schema: "../linked/schemas/member.json", operations: ["list", "read"], read: "signed-in" },
];

const PROJECTS: readonly (readonly [module: string, asks: boolean, audited: Kept])[] = [
  ["neither", false, "writes"],
  ["who_alone", true, "writes"],
  ["record_alone", false, "reads-and-writes"],
  ["both", true, "reads-and-writes"],
];

const valueOf = <T>(
  outcome: Readonly<{ kind: "ok"; value: T }> | Readonly<{ kind: "failed" }>,
): T => {
  if (outcome.kind === "failed") throw new Error("a schema did not derive");

  return outcome.value;
};

/** The resources a graph is over, as the project's are, told of one another. */
const resources = () => {
  const forms = ENTRIES.map(({ schema, key, operations }) => {
    const document = JSON.parse(readFileSync(here(schema), "utf8")) as Readonly<{ title: string }>;

    return {
      form: valueOf(fromJsonSchema(document, { name: document.title })),
      options: { operations, ...(key === undefined ? {} : { key }) },
    };
  });
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));

  return forms.map(({ form, options }) => valueOf(resourceFromForm(form, { ...options, others })));
};

const accessOf = ({ read, operations }: Entry): Access => {
  const resolved = resolveAccess({ read }, operations);

  if (resolved.kind !== "resolved") throw new Error("an operation has no rule");

  return resolved.access;
};

const graphOf = (module: string, asks: boolean, audited: Kept): AxumGraphInput => {
  const from = `crate::${module}::app`;

  return {
    served: resources().map((resource, at) => ({
      resource,
      module: `crate::${module}::resources::${resource.plural.toLowerCase()}`,
      ...(asks
        ? { access: { from, challenge: "Bearer", access: accessOf(ENTRIES[at] as Entry) } }
        : {}),
    })),
    audited,
    audit: { from },
  };
};

const configOf = (
  module: string,
  asks: boolean,
  audited: Kept,
): Parameters<typeof generateProject>[0] => ({
  server: {
    api: "axum",
    db: "postgres",
    out: `src/${module}/resources`,
    app: `src/${module}/app.rs`,
    audit: audited,
    ...(asks ? { auth: "oidc" as const } : {}),
  },
  resources: ENTRIES.map(({ schema, key, operations, read }) => ({
    schema: here(schema),
    operations: [...operations],
    ...(key === undefined ? {} : { key }),
    ...(asks ? { access: { read: typeof read === "string" ? read : [...read] } } : {}),
  })),
});

describe("every way of writing a graph, in Rust", () => {
  it(
    "compiles beside the project it is over, with nothing left over",
    async () => {
      const crate = await scratchCrate("graphs");
      const written = await Promise.all(
        PROJECTS.map(async ([module, asks, audited]): Promise<readonly SourceFile[]> => {
          const project = await generateProject(configOf(module, asks, audited), crate.root);
          const graph = emitAxumGraph(graphOf(module, asks, audited));

          expect(
            [...project.diagnostics, ...graph.diagnostics]
              .filter(({ severity }) => severity === "error")
              .map(({ message }) => message),
          ).toEqual([]);

          const source = graph.files.find(({ path }) => path === "graph.rs")?.content ?? "";

          // Each is the graph it is here for.
          expect([module, source.includes("Caller"), source.includes("AuditEntry")]).toEqual([
            module,
            asks,
            audited === "reads-and-writes",
          ]);

          return [
            ...(project.kind === "ok" ? project.value.files : []),
            ...graph.files.map(({ path, content }) => ({
              path: `src/${module}/graphql/${path}`,
              content,
            })),
            {
              path: `src/${module}/mod.rs`,
              content: "pub mod app;\npub mod graphql;\npub mod resources;\n",
            },
          ];
        }),
      );

      expect(written.flat().filter(({ path }) => basename(path) === "graph.rs")).toHaveLength(4);
      await crate.write([...written.flat(), declaring(PROJECTS.map(([module]) => module))]);

      const { code, output } = await crate.cargo(CLIPPY);

      expect(complaintsOf(output)).toEqual([]);
      expect(code).toBe(0);
    },
    SLOW,
  );
});
