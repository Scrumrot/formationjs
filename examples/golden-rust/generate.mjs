// Regenerates every golden Rust resource with the CLI as built. The output
// under src, typescript and web is committed, and so is the one tree this
// writes into the example beside it (examples/golden's
// src/generated/zustand-mui9-axum): a diff in any of them after a generator
// change is that change's effect on real output, reviewable as code.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { emitAxumGraph } from "@formationjs/api-axum";
import { emitGraphRoutes } from "@formationjs/api-hono";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { isGuarded, resolveAccess, resourceFromForm, targetFromForm } from "@formationjs/resource";
import { emitGraph, emitGraphSchema, graphSchemaOf } from "@formationjs/server-kit";
import { format } from "prettier";

const cli = fileURLToPath(new URL("../../packages/cli/dist/bin.js", import.meta.url));

const formation = (...args) =>
  // The goldens are regenerated wholesale; nobody hand-edits them.
  execFileSync(process.execPath, [cli, "resource", ...args, "--force"], { stdio: "inherit" });

// The golden API's resources that are read from a schema document, each from
// the very file the TypeScript trees are generated from: what the two
// languages are held to is one schema's meaning, so it has to be one schema.
// What each is there for is said where they are first listed
// (examples/golden-api/generate.mjs).
//
// The four that are missing are authored Zod schemas, which this target does
// not take: see packages/api-axum/src/index.ts.
const shared = [
  ["../golden/schemas/order.json"],
  ["../golden-api/schemas/product.json", "--key", "sku"],
  ["../golden-api/schemas/library.yaml", "--select", "Book"],
  ["../golden-api/schemas/device.json"],
  ["../golden-api/schemas/seat.json", "--key", "number"],
  ["../golden-api/schemas/tag.json", "--key", "slug"],
];

// And one of this project's own: a record made of what those six do not have.
// A field named for a word Rust keeps, two that fold to one name, options that
// make no variant names, null inside a document. It is generated twice, so
// that the spec has a TypeScript service to hold the Rust one to.
//
// And two of the golden API's that it only typechecks: a record of which a
// client says nothing, and one that is its key and nothing else. They are the
// least a schema can say, and what is generated for them is the least there
// is: a create that inserts no value, a replace with nothing to set. Here
// they are run.
const own = [
  ["schemas/oddity.json"],
  ["../golden-api/schemas/visit.json"],
  ["../golden-api/schemas/token.json"],
];

// With the database, so that each module also holds its table and the
// repository trait implemented on it, and with its description of its routes,
// which the spec holds to the one the TypeScript module gives.
//
// And with its web side, in a folder of its own: the client that calls those
// routes and what it is typed by, which are TypeScript whatever answers. It
// comes out of this run, the one that writes the Rust, and not out of the
// TypeScript twin's below. The spec then puts that client in front of the
// running Rust service (`spec/web.test.ts`), and holds its text to the twin's
// (`spec/web-text.test.ts`).
[...shared, ...own].forEach((args) =>
  formation(
    ...args,
    "--api",
    "axum",
    "--db",
    "postgres",
    "--client",
    "fetch",
    "--openapi",
    "--out",
    "src",
    "--web-out",
    "web",
  ),
);
// One of those resources again, with everything a browser is given: the
// form, the table and the pages, for zustand and MUI. This project has no
// React to typecheck them with, so they are written where there is one, as
// a tree of examples/golden beside the tree the same schema and the same
// flags give with the routes in TypeScript (`src/web-side.test.ts` there
// holds the two to each other). It is this script that writes it and not
// that example's, because a run that writes Rust formats it, and that needs
// the toolchain this project pins. The Rust it writes is the module the run
// above wrote, to the letter: the server's flags are the same.
formation(
  "../golden/schemas/order.json",
  "--api",
  "axum",
  "--db",
  "postgres",
  "--client",
  "fetch",
  "--openapi",
  "--state",
  "zustand",
  "--ui",
  "mui@9",
  "--list",
  "page",
  "--out",
  "src",
  "--web-out",
  "../golden/src/generated/zustand-mui9-axum/resources",
);

// And a project whose records point at each other (linked/), made the way
// the golden API's is (examples/golden-api/linked): a member holds the key of
// a team, of another member, of a badge and of a desk. A project, because
// which resources there are is only known in one. The team, the badge and the
// desk are read from that project's own schemas. The member there is Zod,
// which this target does not take, so its schemas/member.json here is the JSON
// Schema that Zod describes it as. The crate takes the project in as two
// modules (src/lib.rs), and the spec holds it to the TypeScript one
// (spec/linked.test.ts).
execFileSync(process.execPath, [cli, "sync", "--force"], {
  stdio: "inherit",
  cwd: fileURLToPath(new URL("./linked", import.meta.url)),
});

// And a project whose lists can be followed (followed/): one that asks who is
// calling and puts what it sends on record, one anybody may follow that is
// keyed by a number, and the record the stories of a followed list are told
// about (laws/stories.ts). Two more say when they were last changed, and so tell their
// followers of that as well: a draft, which is written over HTTP, and a gauge, which the
// stories are told about (laws/changed-stories.ts). Its modules are a folder down (src/followed), so
// that the crate has them beside the linked project and not in its place
// (src/lib.rs). The crate asks it what a story does not reach
// (tests/following.rs) and runs its handlers for the stories
// (src/bin/stories.rs).
//
// The same project again with its routes in TypeScript (typescript/followed),
// from the same schemas and the same rules, so that the spec has a Hono
// service to hold the Rust one to (spec/following.test.ts). It says "wake":
// "never" where the Rust one says nothing, because that is what a list
// followed in Rust is: the Rust server has no wake yet.
["./followed", "./typescript/followed"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(project, import.meta.url)),
  }),
);

// And the linked project again, asking who is calling, with a rule of every kind
// on a list and on one record, and putting what is read on record (guarded/). Its
// records point at each other across those rules: anyone may list the members,
// and each one's team, mentor and desk ask something of the caller. It is there
// for the GraphQL below, which has to keep to all of it, and is over the linked
// project's schemas so that whatever that one is asked can be asked of this one
// too. Three more are there for what a write is handed, a field of every kind
// between them: an order, whose create, changes and delete are each open to
// somebody else, a product, whose key its client chooses, and an oddity, which
// anyone may write. The same project with its routes in TypeScript is typescript/guarded,
// from the same schemas and the same rules.
//
// And the linked project's four resources again, under the guarded project's
// rules and with reads on record, as a federated subgraph (joined/). It is made by
// sync alone, its graph with the rest, so what the CLI writes of a Rust subgraph is
// what the spec asks (spec/subgraph.test.ts). Its twin in TypeScript is
// examples/golden-api/joined/hono: the same schemas and the same rules.
["./guarded", "./typescript/guarded", "./joined"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(project, import.meta.url)),
  }),
);

// With everything a run can be asked for, though the spec only asks the
// routes: this schema was written to be awkward, and it is as awkward for the
// TypeScript emitters, whose output for it is typechecked here.
own.forEach((args) =>
  formation(
    ...args,
    "--api",
    "hono",
    "--db",
    "postgres",
    "--client",
    "fetch",
    "--openapi",
    "--out",
    "typescript",
  ),
);

// ---- GraphQL ----------------------------------------------------------------------
//
// Three graphs over what is above, each with a TypeScript one beside it for the
// spec to hold it to: the linked project's four resources, whose records point at
// each other, and eight of this crate's own, which between them have a field of
// every kind a schema can give one (spec/graphql.test.ts), and the guarded
// project's seven, which ask who is calling and put what is read on record
// (spec/graphql-callers.test.ts, and spec/graphql-writes.test.ts for what the
// first and the last of the three write).
//
// The second reads and writes nothing. Its resources were generated each on
// its own, and so each declares what an entry on record is: one graph has one
// record, and is refused over them with a mutation. Each is handed over with
// two operations, and `graphSchemaOf` then makes a schema with no `Mutation`.
// So the module a graph with nothing to write has is held here too.
//
// The emitters are called here and not through the CLI: these three were made before it
// wrote a graph beside axum, and the second is over resources that are no one project.
// What the CLI adds to a file is added here, in its words.
// A graph the CLI wrote is in joined/.

const here = fileURLToPath(new URL(".", import.meta.url));

const HEADER = `// Generated by @formationjs/cli. The next run writes this file again, and stops if it was
// edited: code of your own goes in a file beside it.
`;

const valueOf = (what, outcome) => {
  if (outcome.kind === "failed") {
    throw new Error(`${what}: ${outcome.diagnostics.map((each) => each.message).join("\n")}`);
  }
  return outcome.value;
};

/** The files of the emitter's answer, or an end to the run with what it refused. */
const filesOf = (what, { files, diagnostics }) => {
  const errors = diagnostics.filter((each) => each.severity === "error");

  if (errors.length > 0) {
    throw new Error(`${what}: ${errors.map((each) => each.message).join("\n")}`);
  }
  return files;
};

const EVERY = ["list", "read", "create", "update", "delete"];

/**
 * The rules of each resource of a project for each of its operations, as its
 * config has them, in the order of `entries`: which are held to being the
 * config's own resources, so that none is handed another's rules.
 */
const rulesIn = (config, entries) => {
  const { resources } = JSON.parse(readFileSync(join(here, config), "utf8"));
  const [asked, told] = [entries, resources].map((all) =>
    all.map(({ schema }) => schema.split("/").at(-1)).join(),
  );

  if (asked !== told) throw new Error(`${config} has ${told}, and the graph is over ${asked}`);

  return resources.map(({ schema, access }) => {
    const resolved = resolveAccess(access, EVERY);

    if (resolved.kind !== "resolved") throw new Error(`${schema}: an operation has no rule`);

    return resolved.access;
  });
};

/** Schemas as resources with these operations, told of one another as a project's are. */
const resourcesOf = (entries, operations) => {
  const forms = entries.map(({ schema, key }) => {
    const document = JSON.parse(readFileSync(join(here, schema), "utf8"));

    return {
      form: valueOf(schema, fromJsonSchema(document, { name: document.title })),
      options: { operations, ...(key === undefined ? {} : { key }) },
    };
  });
  const others = forms.flatMap(({ form, options }) => targetFromForm(form, options));

  return forms.map(({ form, options }) =>
    valueOf(form.name, resourceFromForm(form, { ...options, others })),
  );
};

/** Writes a folder's files over whatever the last run left in it. */
const writeFolder = (folder, files) => {
  rmSync(join(here, folder), { recursive: true, force: true });
  files.forEach(({ path, content }) => {
    const file = join(here, folder, path);

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, HEADER + content);
  });
};

/**
 * One graph in both languages. `rust` and `typescript` are the folders, and
 * where in each the handlers of a resource are. `repositories` is a module
 * that says what the TypeScript one reads from, where no app module does.
 *
 * `audit` is the module of the crate that says what an entry holds, for a graph
 * that writes. One without it reads and does nothing else.
 *
 * `guarded` is said of a project that asks who is calling and keeps its reads: its
 * config, and the module of the crate that says who a caller is. The rules come from the config the handlers were generated from, so the
 * graph cannot be told of others.
 */
const graphIn = async ({ entries, rust, typescript, repositories = [], audit, guarded }) => {
  const audited = guarded === undefined ? undefined : "reads-and-writes";
  const rules = guarded === undefined ? [] : rulesIn(guarded.config, entries);
  const resources = resourcesOf(entries, audit === undefined ? ["list", "read"] : EVERY);
  const schema = valueOf(rust.folder, graphSchemaOf(resources));

  writeFolder(
    rust.folder,
    filesOf(
      rust.folder,
      emitAxumGraph({
        served: resources.map((resource, at) => ({
          resource,
          module: `${rust.modules}::${resource.plural.toLowerCase()}`,
          ...(guarded === undefined
            ? {}
            : {
                access: { from: guarded.app, challenge: "Bearer", access: rules[at] },
              }),
        })),
        ...(audited === undefined ? {} : { audited }),
        ...(audit === undefined ? {} : { audit: { from: audit } }),
      }),
    ),
  );

  const input = {
    schema,
    served: resources.map((resource, at) => ({
      resource,
      name: resource.plural.toLowerCase(),
      handlers: typescript.handlers(resource.plural.toLowerCase()),
      guarded: guarded !== undefined && isGuarded(rules[at]),
    })),
    app: typescript.app,
    ...(audited === undefined ? {} : { audited }),
  };

  writeFolder(
    typescript.folder,
    await Promise.all(
      [
        { path: "schema.ts", content: emitGraphSchema(schema) },
        { path: "graph.ts", content: emitGraph(input) },
        {
          path: "routes.ts",
          content: emitGraphRoutes({
            app: typescript.app,
            identifies: guarded !== undefined,
            records: audit !== undefined,
          }),
        },
        ...repositories,
      ].map(async ({ path, content }) => ({
        path,
        // Named, since prettier writes an arrow's type parameter another way where
        // it cannot tell the file from a `.tsx` one.
        content: await format(content, { filepath: path, printWidth: 100 }),
      })),
    ),
  );
};

await graphIn({
  entries: [
    { schema: "../golden-api/linked/schemas/team.json" },
    { schema: "../golden-api/linked/schemas/badge.json", key: "code" },
    { schema: "../golden-api/linked/schemas/desk.json", key: "number" },
    { schema: "linked/schemas/member.json" },
  ],
  rust: { folder: "linked/src/graphql", modules: "crate::resources" },
  typescript: {
    folder: "typescript/graphql/linked",
    app: "../../../../golden-api/linked/src/app",
    handlers: (name) => `../../../../golden-api/linked/src/${name}/handlers`,
  },
  audit: "crate::app",
});
await graphIn({
  // Every resource of `shared` and `own` but the books, whose document is YAML
  // and says nothing the others do not.
  entries: [
    { schema: "../golden/schemas/order.json" },
    { schema: "../golden-api/schemas/product.json", key: "sku" },
    { schema: "../golden-api/schemas/device.json" },
    { schema: "../golden-api/schemas/seat.json", key: "number" },
    { schema: "../golden-api/schemas/tag.json", key: "slug" },
    { schema: "schemas/oddity.json" },
    { schema: "../golden-api/schemas/visit.json" },
    { schema: "../golden-api/schemas/token.json" },
  ],
  rust: { folder: "src/graphql", modules: "crate" },
  typescript: {
    folder: "typescript/graphql/own",
    app: "./repositories",
    handlers: (name) =>
      ["oddities", "visits", "tokens"].includes(name)
        ? `../../${name}/handlers`
        : `../../../../golden-api/src/generated/${name}/handlers`,
  },
  repositories: [
    {
      path: "repositories.ts",
      content: [
        ...["Order", "Product", "Device", "Seat", "Tag"].map(
          (name) =>
            `import type { ${name}Repository } from "../../../../golden-api/src/generated/${name.toLowerCase()}s/repository";`,
        ),
        `import type { OddityRepository } from "../../oddities/repository";`,
        `import type { TokenRepository } from "../../tokens/repository";`,
        `import type { VisitRepository } from "../../visits/repository";`,
        "",
        "/** The storage of each resource, as an app module says it where there is one. */",
        "export type Repositories = Readonly<{",
        ...["Order", "Product", "Device", "Seat", "Tag", "Visit", "Token"].map(
          (name) => `${name.toLowerCase()}s: ${name}Repository;`,
        ),
        "oddities: OddityRepository;",
        "}>;",
        "",
      ].join("\n"),
    },
  ],
});

await graphIn({
  entries: [
    { schema: "../golden-api/linked/schemas/team.json" },
    { schema: "../golden-api/linked/schemas/badge.json", key: "code" },
    { schema: "../golden-api/linked/schemas/desk.json", key: "number" },
    { schema: "linked/schemas/member.json" },
    { schema: "../golden/schemas/order.json" },
    { schema: "../golden-api/schemas/product.json", key: "sku" },
    { schema: "schemas/oddity.json" },
  ],
  rust: {
    folder: "guarded/src/guarded/graphql",
    modules: "crate::guarded::resources",
  },
  typescript: {
    folder: "typescript/graphql/guarded",
    app: "../../guarded/src/app",
    handlers: (name) => `../../guarded/src/${name}/handlers`,
  },
  audit: "crate::guarded::app",
  guarded: { config: "guarded/formation.config.json", app: "crate::guarded::app" },
});

const written = ["linked/src/graphql", "src/graphql", "guarded/src/guarded/graphql"].flatMap(
  (folder) =>
    ["mod.rs", "graph.rs", "routes.rs", "schema.rs"].map((file) => join(here, folder, file)),
);

execFileSync("rustfmt", ["--edition", "2024", ...written], { stdio: "inherit", cwd: here });
