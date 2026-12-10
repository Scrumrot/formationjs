# @formationjs/schema-zod

Emits a Zod validator from FormIR, for inputs that describe data but cannot check it.

It also builds that validator where formation runs (`zodSchemaOf`), and says what it says
of itself as JSON Schema (`saidOfFields`). That is for a target with no Zod to run: a Rust
service is described by what the validator of the TypeScript service would have said, and
that can only be asked of a validator that exists. A test runs the source the first
writes and holds it to what the second builds. It is the one reason this package depends
on `zod`.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
