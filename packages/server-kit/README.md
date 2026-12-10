# @formationjs/server-kit

What every server adapter emits alike: the record model, the repository contract, an in-memory repository, the handlers every API adapter binds, and an example record made from the schema.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
