// Regenerates every golden Rust resource with the CLI as built. The output
// under src, typescript and web is committed, and so is the one tree this
// writes into the example beside it (examples/golden's
// src/generated/zustand-mui9-axum): a diff in any of them after a generator
// change is that change's effect on real output, reviewable as code.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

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
