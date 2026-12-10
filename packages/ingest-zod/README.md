# @formationjs/ingest-zod

Reads a Zod schema module into FormIR, through the project's own copy of zod.

A module is a `.ts` or `.js` file, or one that says what kind of module it is in its
extension: `.mts`, `.cts`, `.mjs`, `.cjs`. Reading one means running it. The schema is
never copied out of it: the `schema.ts` a generator writes re-exports it from the module
it was read from, and from a `.mts`, `.cts`, `.mjs` or `.cjs` module by the `.mjs` or
`.cjs` extension such a module has to be imported by.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
