// Regenerates every golden resource with the CLI as built. The output under
// src/generated, src/express and src/fastify is committed: a diff there after a generator
// change is that change's effect on real output, reviewable as code.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../packages/cli/dist/bin.js", import.meta.url));

// One resource per way a record can be identified and owned, because that is
// what the generated code branches on:
//   order    no key in the schema, so a uuid is added; nothing server-owned
//   product  a key the client mints (a SKU), and two stamped timestamps
//   book     a key the database numbers, read from an OpenAPI document
//   ticket   an authored Zod schema with a server-owned field nothing can fill
//   meeting  an authored Zod schema whose two sides differ: dates held as Date
//            objects, and defaults the validator fills in
//
// And three for the keys a client can mint that the first five do not have.
// What a client mints, a client can get wrong in ways a URL cannot carry, and
// each kind of key goes wrong in its own way:
//   device   a uuid, which is one key however its letters are cased. It also
//            carries what a table can refuse and a validator cannot: a field
//            with no type, an enum past 32 bits, defaults that break their rules
//   seat     a whole number, which a URL reads as digits and nothing else
//   tag      free text with no pattern to keep "." or "" out; and property
//            names that fold to one column name, or have no ASCII letter
//
// And two for what a validator says of itself once it is asked to describe
// itself. Zod writes a schema to stand alone, and refers from its root; in an
// API's description the schema is one part of a document with a root of its
// own:
//   category a schema that contains itself, which refers to "#"
//   customer a schema with parts it names, and a name itself: "#/$defs/..."
const resources = [
  ["../golden/schemas/order.json"],
  ["schemas/product.json", "--key", "sku"],
  ["schemas/library.yaml", "--select", "Book"],
  ["schemas/ticket.ts"],
  ["schemas/meeting.ts"],
  ["schemas/device.json"],
  ["schemas/seat.json", "--key", "number"],
  ["schemas/tag.json", "--key", "slug"],
  ["schemas/category.ts"],
  ["schemas/customer.ts"],
];

resources.forEach((args) =>
  execFileSync(
    process.execPath,
    [
      cli,
      "resource",
      ...args,
      "--api",
      "hono",
      "--db",
      "postgres",
      "--client",
      "fetch",
      "--openapi",
      "--out",
      "src/generated",
      // The goldens are regenerated wholesale; nobody hand-edits them.
      "--force",
    ],
    { stdio: "inherit" },
  ),
);

// The same resources again, for a second API framework. This time they
// are a project (formation.config.json, `formation sync`), so the module that
// mounts them is generated and typechecked too. No database and no client are
// asked for: the spec hands these routes the repositories generated above,
// which is the claim that routes know a repository's type and nothing more.
execFileSync(process.execPath, [cli, "sync", "--force"], { stdio: "inherit" });

// And once more, for a third. One run per resource and no project: this tree
// is only its routes and what they are bound to, which is what the spec needs
// to put the same questions to a third framework. The module that mounts a
// project's resources on Fastify is checked where a project is: the golden
// app made with `--api fastify`.
resources.forEach((args) =>
  execFileSync(
    process.execPath,
    [cli, "resource", ...args, "--api", "fastify", "--openapi", "--out", "src/fastify", "--force"],
    { stdio: "inherit" },
  ),
);

// And a project whose records point at each other (linked/): a member holds
// the key of a team, of another member, of a badge and of a desk. A project,
// because which resources there are is only known in one, and on Postgres,
// because a foreign key is what keeps the pointers there. Its tests put the
// same questions to the repositories in memory and to the tables in Postgres.
execFileSync(process.execPath, [cli, "sync", "--force"], {
  stdio: "inherit",
  cwd: fileURLToPath(new URL("./linked", import.meta.url)),
});

// And lists that are followed (followed/). One project, made three times with
// nothing different but `api`, so that the spec can hold the three frameworks
// to the same bytes: messages and alerts in threads, for callers who hold a
// role, each given those of their own threads, with reads on record. The list
// of messages says no more than that it is followed, so it keeps to its turn.
// The list of alerts asks for the wake (`"wake": "shows-writes"`). Only the one
// on Hono has a database and a client, since neither changes with the
// framework. Three lists tell changes as well, since their records say when they
// were last changed: a remark is kept by the thread it points at, a memo by whose it
// is, and a circular by who is listed on it, which is each kind of rule there is.
// And `open`, for everything the first is not: nobody has to be
// known, a stamp is held as a `Date` with another after it in the list's
// order, and a key is a number.
["hono", "express", "fastify", "open"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(`./followed/${project}`, import.meta.url)),
  }),
);

// And a project where one resource is harder to read than what points at it
// (guarded/): anyone may list the receipts, and reading the ledger a receipt
// is entered in asks a role. It is there for what GraphQL answers when a
// handler refuses one record, or the record a field of a list points at: a
// caller who lacks the role, and nobody at all. No other project here has a
// `read` that asks a role. In memory, since who may read is decided before
// storage is asked, and with reads on record. A receipt also has an enum and
// a day, for what is answered of a stored value that is not one.
//
// Made three times, with nothing different but `api`: on Hono at its root, and
// on Express and on Fastify in a folder each beside its sources. GraphQL is
// answered by one module under all three and reached through a binding of each
// framework's own, and the spec sends the three the same requests and holds
// them to the same answers (`src/graphql-bindings.test.ts`).
["", "express", "fastify"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(`./guarded/${project}`, import.meta.url)),
  }),
);

// And records with a state (moved/): a field whose schema says which of its
// words may follow which ("x-formation-moves"). A create stores the word a
// record starts as, and a replace or a revise changes the word only by a move
// that is listed. A claim is its owner's to change, and approving or rejecting
// one asks a role besides ("moves" in the config); a permit is under a key its
// maker chooses, with a state a body may leave out, and its two moves ask a
// role and that a caller is known.
//
// Made three times with nothing different but `api`, since the moves are asked
// inside the change each framework's handler hands its repository. Only the
// one on Hono has a database, a client and tools for an agent. And `open`, for
// a project that asks nobody anything: the moves are the schema's, and are
// held where there is no guard to hang them on. Its parcel has for states the
// three names every object has, and its stage is said in Zod.
["hono", "express", "fastify", "open"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(`./moved/${project}`, import.meta.url)),
  }),
);

// And a federated subgraph (joined/): `"graphql": "subgraph"`, which a gateway
// joins to other services. Teams, badges, desks and members, with a rule of
// every kind on a list and on one record and with reads on record: the schemas
// of linked/ under the rules of the guarded project of examples/golden-rust, so
// that what is asked of this one can be asked of the same project in another
// language. A gateway asks for records by their keys, and the handlers say who
// may have one (`src/subgraph.test.ts`).
//
// Made three times with nothing different but `api`, the one on Hono with a
// database besides. And `talks`, the service it is composed with, as a gateway
// composes two: a thread is given to those it lists, and a message can be
// listed and not read by its key, so it is no entity.
["hono", "express", "fastify", "talks"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(`./joined/${project}`, import.meta.url)),
  }),
);

// And values no two records share (unique/): `"x-formation-unique"`. A course
// has one alone, and one it may lack; its state has moves, and its list is
// followed. A section has one within the course it points at, and a moment
// within a room, both of which it may lack. A locker is under a key its maker
// chooses, so that a key that is taken and a label that is taken are told
// apart. And two resources not every caller is given the records of, which is
// where a value that is taken could tell of one: a folder's name is its own
// within its maker's, and a paper's label within the folder it is seen through.
// A paper may also name a second folder, for a field that points at a hidden
// record and can change. And a club names its callers, of which one can be taken
// out, with a poster that everybody in it is given and only its maker changes.
//
// Made three times with nothing different but `api`, the one on Hono with a
// database, a client, GraphQL and tools for an agent besides. Each run warns of
// every resource here that its create takes no file of records.
["hono", "express", "fastify"].forEach((project) =>
  execFileSync(process.execPath, [cli, "sync", "--force"], {
    stdio: "inherit",
    cwd: fileURLToPath(new URL(`./unique/${project}`, import.meta.url)),
  }),
);
