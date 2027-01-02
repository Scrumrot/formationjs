# Golden project: the Rust target

The resources `formation resource --api axum` generates, committed, compiled and run.

`src/` holds nine generated modules and two files that are not generated: `lib.rs`, which
lists the modules, and `main.rs`, the smallest server that mounts them, in memory or on a
Postgres server it is told about. Six of the nine are generated from the very schema
files the golden API's TypeScript trees are generated from (`examples/golden-api`). One,
`oddities`, is from a schema of this project's own, written to hold everything the six do
not: a field named for a word Rust keeps, two that fold to one name, options that make no
variant names, null inside a document. The last two are the least a schema can say: a
record a client sends nothing of, and one that is its key and nothing else. `typescript/`
holds those three as TypeScript resources, so that there is something to compare their
Rust with.

`followed/` is a project and not a resource: five resources whose lists can be followed
(`"follow": true`), two of which say when a record was last changed and so tell that too,
their app and their migrations, written by `formation sync` from the
config in it, with callers identified and reads put on record. It is compiled into this
crate as `crate::followed` (`src/followed.rs`). `typescript/followed/` is the same project
with a Hono API, to hold its answers against. `src/followed.rs`, `tests/following.rs` and
`src/bin/stories.rs` are written by hand.

`guarded/` is the linked project again (`linked/`: four resources whose records point at
each other), with callers identified, an access rule of every kind on a list and on one
record, and reads put on record. Three resources more are there to be written: an order,
a product and an oddity. It is compiled in as `crate::guarded` (`src/guarded.rs`,
by hand), and `typescript/guarded/` is the same project with a Hono API. Three graphs are
written over what is here, each in Rust and in TypeScript (`typescript/graphql/`): over
`linked/`, over eight of the resources in `src/`, which it only reads, and over
`guarded/`.

`web/` holds the web side of all nine: what the same run writes for a browser when it is
told where (`--client fetch --web-out web`). Each folder is a typed client, the validator
and the types it is written in terms of, and nothing that is a server.

## What is checked

```
pnpm golden:rust
```

1. **It is what the generator writes.** The modules are regenerated; CI fails if that
   changes a committed file.
2. **It compiles, with nothing left over.** `cargo fmt --check`, then clippy over every
   target with warnings denied, then `cargo test`, which runs the test each generated
   example module carries: the generated reader accepts the generated example.
3. **Every subset of the operations compiles too.** 248 modules, for 31 subsets of the
   five operations across eight kinds of record, in one crate under clippy
   (`spec/subsets.test.ts`). That crate is the 2021 edition, where this project is the
   2024 one, so the output is compiled under both. So do the schemas that are valid and
   once came out as Rust that did not build (`spec/shapes.test.ts`): a property named
   for a function the reader calls, a record too wide for a macro, a name Rust keeps or
   will not start with, text Rust source cannot hold as itself, a resource named as one
   of its own files or as something its modules import, and types as deep as the
   generator writes them. That depth is a hundred documents one inside another where
   the routes are not described, and 47 where they are (`--openapi`): the description
   nests two levels to a document and is refused first. Each is the smallest schema that
   did it, compiled under clippy and then run through the tests its own modules carry.
   The same spec builds a project (resources under `src/resources`, the module that
   declares them, the app that mounts them, rules about who may call) whose resources
   are named for crates and modules the app itself uses, and it gives a record each
   name the generator refuses a resource, to see that every one of them fails to build:
   a name is refused only where the compiler would have refused the output.
4. **The Rust service answers as the TypeScript one does** (`spec/agreement.test.ts`),
   keeping its records in memory, and again keeping them in the Postgres server
   `GOLDEN_DATABASE_URL` names, through the generated table and repository. CI names one.
   Both are generated from one schema and asked the same things: every value of each
   example replaced by each of 124 stand-ins, on a create and on a replace; a
   record's whole life as a transcript; bodies that are not JSON or not text; a list
   asked for with every spelling of a number. The status, the address of a created
   record and the body are compared, down to the wording of each issue.
5. **Where the two differ is a list, and it is the whole list.** The same file ends with
   each known difference, pinned from both sides.
6. **The web side is the TypeScript resource's own client** (`spec/web-text.test.ts`).
   `schema.ts` and `model.ts` are the text of the TypeScript resource generated from the
   same schema. `client.ts` is too, but for one statement: it imports from `types.ts` the
   types that resource declares in `repository.ts` and `handlers.ts`, and every
   declaration in `types.ts` is in one of those two files word for word. The folder
   imports nothing from outside itself but Zod, and it is the spec's check of those
   imports that holds it to having nothing of a server in it. `pnpm typecheck` does not:
   it compiles `web/` in one program with `typescript/` and `spec/`, which says each file
   is sound and not that the folder stands alone.
7. **That client and the Rust service understand each other** (`spec/web.test.ts`). The
   generated client calls the running Rust service, in memory and on Postgres, and takes
   a record through its whole life: created, created again (a conflict where the client
   names the key, a second record where the server does), listed, narrowed, narrowed to a
   range, sorted, paged, read, replaced, revised, removed, read again, and refused with
   the issues at their paths. The same life is then lived by the same client in front of
   the TypeScript routes, and the two are held to be one.

8. **A followed list is the TypeScript one, chunk for chunk** (`spec/following.test.ts`).
   The stories the law tells the TypeScript handlers (`laws/stories.ts`: records made at
   random, seen late, by two clocks that disagree, over a reader that stalls and a
   connection that is cut) are told to the Rust handlers, through `src/bin/stories.rs` and
   a pipe, and the two answers are held to be the same text in the same chunks. So are the
   stories of a list that is asked for changes (`laws/changed-stories.ts`). The
   running service is then asked what Hono is asked, and on Postgres a write that begins
   first and commits last is still sent. What a story cannot reach is asked in Rust
   (`tests/following.rs`), with a clock the test moves: a role lost between two turns, a
   credential that is somebody else's by now, a batch that cannot be put on record, the
   seventh connection of a caller, a place given up at a hang-up, four statements at
   once; a token that expires while a statement waits for one of those four places, at a
   turn and at the first answer; what four followers remember between them over one burst,
   and that it is given back; that twenty followers with no name, each left unread where it
   rests, keep no room from a reader who has one; and a connection nobody reads, which gives
   up what it holds when its life is over. Then thirty-seven faults are planted, one at a
   time, in a copy of
   the generated Rust,
   and each has to be found: by the compiler, by a test named for it, or by a story named
   for it.
9. **Every followed subset compiles too** (`spec/subsets.test.ts`, `spec/shapes.test.ts`):
   each subset of the operations that has a list, for three kinds of key, each resource on
   its own; a project that puts writes alone on record; and followed resources named for
   what a followed module uses elsewhere (`Method`, `Drop`, `Semaphore`, `Turn`), under
   an app and alone. The names a followed resource is refused are held to the compiler as
   the others are.
10. **`POST /graphql` answers as the TypeScript one does** (`spec/graphql.test.ts`):
    several hundred requests, good and hostile, are sent to both and compared to the character, in
    memory and on Postgres. Where a library makes the two differ is a list, in
    `spec/graphql-requests.ts`. `spec/graphql-callers.test.ts` sends the same requests to
    the guarded project as each kind of caller (nobody, no role, one role, the other, both)
    and compares the audit entries too, entry for entry. `spec/graphql-shapes.test.ts`
    compiles a graph with callers, with a record, with both and with neither, and with
    each kind of write alone. `spec/graphql-writes.test.ts` sends some hundred and sixty
    mutations to both as each kind of caller, and after each one compares every record
    stored as well. What no answer shows is asked in Rust (`tests/graphql.rs`,
    `tests/graphql_callers.rs`): how often storage and the caller are asked, when an entry
    is written, and what is not written after a failure. `tests/held.rs` asks that a
    mutation PostgreSQL ended is made again.

11. **A subgraph answers a gateway as the TypeScript one does** (`spec/subgraph.test.ts`).
    `joined/` is four of the resources under the rules of the guarded project, as a
    federated subgraph, written by `formation sync` alone. The service that runs is sent
    every request of `spec/subgraph-requests.ts`, and its answers and entries are held to
    that list and to the service of `examples/golden-api/joined/hono`. Its schema is
    composed as a gateway's is, alone and with the TypeScript service beside it. How often
    a record is read, and when its entry is written, is asked in `tests/subgraph.rs`.

## The toolchain

`rust-toolchain.toml` pins the Rust the output is built and formatted with. The generated
files are laid out by `rustfmt`, and a newer one that breaks a line elsewhere would
otherwise read as the generator having changed.

The generated code itself does not need this version. It is written for the 2021 edition
onward, and the subsets check compiles it as that. What has not been tried is an older
compiler: the crates it uses set their own minimum, and that is the one that binds.
