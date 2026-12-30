import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { publishedOf } from "./project.js";

// What a Rust project's run in a browser is told, held to what its service was
// generated with and to what the TypeScript service of the same schema
// publishes. A run that is told less finds less to try, and passes.

const EXAMPLES = resolve(import.meta.dirname, "../../../examples");

/** The JSON a constant of a generated example holds, read as the service's own tests read it. */
const constantIn = (rust: string, name: string): unknown => {
  const [, text] = new RegExp(`const ${name}: &str = r(?:#+)?"([\\s\\S]*?)"#*;`).exec(rust) ?? [];

  if (text === undefined) throw new Error(`no ${name} in the example`);

  return JSON.parse(text);
};

/** What the comma-separated words of a Rust list are. */
const wordsIn = (list: string): readonly string[] =>
  [...list.matchAll(/"([^"]*)"/g)].map(([, word = ""]) => word);

describe("what a Rust project publishes for its run in a browser", () => {
  const made: string[] = [];

  afterEach(async () => {
    await Promise.all(made.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
  });

  it("is what the TypeScript service of the same schema publishes of itself", async () => {
    const module = `${EXAMPLES}/golden-app-fullstack/src/app.ts`;
    const theirs = (await import(module)) as Readonly<Record<string, unknown>> &
      Readonly<{
        resources: readonly string[];
        listable: readonly string[];
        examples: readonly Readonly<{ resource: string; accepted: unknown }>[];
        linked: readonly Readonly<{ resource: string }>[];
      }>;
    const ours = await publishedOf(join(EXAMPLES, "golden-app-axum-fullstack"));
    // It has three resources more: one for a form that is given a field
    // (`layout.given`), one for the fields of several shapes, which a
    // service in Rust takes none of, and one that a page draws as a stream.
    const both = (name: string): boolean => !["replies", "helpdesks", "comments"].includes(name);

    expect(ours.resources).toEqual(["tasks", "notices"]);
    expect(ours.examples).toHaveLength(2);
    expect(ours).toEqual({
      ...Object.fromEntries(Object.keys(ours).map((name) => [name, theirs[name]])),
      // The validator is a function of the service's, and nothing asks for it here.
      examples: theirs.examples
        .filter(({ resource }) => both(resource))
        .map(({ accepted: _, ...example }) => example),
      resources: theirs.resources.filter(both),
      listable: theirs.listable.filter(both),
      linked: theirs.linked.filter(({ resource }) => both(resource)),
    });
    // And only those are passed over.
    expect(theirs.resources).toEqual(["tasks", "notices", "replies", "helpdesks", "comments"]);
  });

  it("has the bodies the service's own examples have, and what each needs made first", async () => {
    const root = join(EXAMPLES, "golden-rust", "linked");
    const app = await readFile(join(root, "src", "app.rs"), "utf8");
    const { resources, examples, linked, listable } = await publishedOf(root);
    const both = [...examples.map((example) => ({ ...example, needs: [] })), ...linked];

    expect(resources).toEqual(
      wordsIn(/pub const RESOURCES: \[&str; \d+\] = \[([^\]]*)\]/.exec(app)?.[1] ?? ""),
    );
    expect(linked.map(({ resource }) => resource)).toEqual(["members"]);
    expect(both).toHaveLength(resources.length);
    expect(listable).toEqual(resources);

    // Each as `app.rs` lists it, in whatever lines it is laid out in.
    both.forEach(({ resource, key, operations, needs }) => {
      expect(app.replace(/\s+/g, " ")).toMatch(
        new RegExp(
          `ResourceExample \\{ resource: "${resource}", key: "${key}", operations: &\\[ ?${operations.map((one) => `"${one}"`).join(", ")},? ?\\]`,
        ),
      );
      needs.forEach(({ field, of }) =>
        expect(app.replace(/\s+/g, " ")).toMatch(
          new RegExp(`ExampleNeed \\{ field: "${field}", of: "${of}",? \\}`),
        ),
      );
    });
    expect(app.split("ExampleNeed {").length - 1).toBe(
      // And one for the type's own declaration.
      linked.flatMap(({ needs }) => needs).length + 1,
    );

    await Promise.all(
      both.map(async ({ resource, bodies, refused }) => {
        const module = resource.replaceAll("-", "_");
        const rust = await readFile(join(root, "src", "resources", module, "example.rs"), "utf8");

        expect(bodies.create, resource).toEqual(constantIn(rust, "CREATE"));
        expect(bodies.replace, resource).toEqual(constantIn(rust, "REPLACE"));
        expect(refused, resource).toEqual(constantIn(rust, "REFUSED"));
      }),
    );
  });

  /** The Rust example's service and schema, with this said of its one resource. */
  const saying = async (
    auth: string,
    entry: Readonly<Record<string, unknown>>,
    api = "axum",
  ): Promise<string> => {
    const root = await mkdtemp(join(tmpdir(), "formation-published-"));

    made.push(root);
    await mkdir(join(root, "schemas"));
    await cp(
      join(EXAMPLES, "golden-app-axum-fullstack", "schemas", "task.json"),
      join(root, "schemas", "task.json"),
    );
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        server: {
          api,
          auth,
          out: "src/resources",
          app: api === "axum" ? "src/app.rs" : "src/app.ts",
        },
        resources: [{ schema: "schemas/task.json", ...entry }],
      }),
    );

    return root;
  };

  it("says who may do what, each role once", async () => {
    const root = await saying("oidc", {
      operations: ["list", "create", "delete"],
      access: { read: "signed-in", create: ["lead", "clerk"], delete: ["lead"] },
    });

    expect(await publishedOf(root)).toMatchObject({
      authentication: "oidc",
      callerPath: "/whoami",
      grants: { tasks: { list: "signed-in", create: ["lead", "clerk"], delete: ["lead"] } },
      roles: ["clerk", "lead"],
      listable: ["tasks"],
    });
  });

  it("leaves a resource with no list out of the ones that can be listed", async () => {
    const root = await saying("none", { operations: ["read", "create"] });

    expect(await publishedOf(root)).toMatchObject({ resources: ["tasks"], listable: [] });
  });

  it("stops, and does not answer with nothing, where the project cannot be read", async () => {
    await expect(publishedOf(join(EXAMPLES, "golden-rust"))).rejects.toThrow("There is no");
    await expect(
      publishedOf(await saying("none", { schema: "schemas/none.json" })),
    ).rejects.toThrow();
    await expect(publishedOf(await saying("none", {}, "hono"))).rejects.toThrow("TypeScript");
  });
});
