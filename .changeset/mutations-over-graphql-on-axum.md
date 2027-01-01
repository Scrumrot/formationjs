---
"@formationjs/api-axum": minor
---

`emitAxumGraph` writes: `POST /graphql` on a Rust service answers mutations. A resource
handed over with `create`, `update` or `delete` among its operations has the fields of
`Mutation` the TypeScript service has, in the same schema text:
`createTeam(input)`, `replaceTeam(id, input, ifMatch)`, `reviseTeam(id, input, ifMatch)`
and `deleteTeam(id, ifMatch)`, and `etag` on each record that can be changed or deleted.

- Each asks the handler its route asks, with the caller and the version, and is put on
  record as the route puts it. So validation, the access rule, a version that is no longer
  held, the row lock and the retry over PostgreSQL are the ones the routes have.
- The writes of a request are made one after another, and what is asked of one is read
  before the next is begun. A request with several is not atomic: one that is refused
  leaves the others made. After a failure of the service nothing more is written.
- A request may ask for ten writes. They are counted with everything else it asks for
  before any is made, and one that is over any limit writes nothing. The inputs of a
  request may together be as long as the body of a route, however often its document names
  one variable.
- A document may hand its fields and fragments ten thousand values and directives in all
  (`MAX_GIVEN`), counted wherever a fragment is spread and for every operation. One that
  says each thing once holds under half of that. A whole number sent for a key is taken
  only while it is exact (up to 2^53 - 1), and refused past that.

A graph with a mutation puts it on record in every project. So `emitAxumGraph` needs
`audit`, the module that declares an entry, wherever a resource can be written, and the
`create_graph` it writes takes the `Audit` as its second argument. A resource with
`x-formation-moves`, with a field for who is calling, or with a field only the app can
fill on create is refused by name, as `emitAxumResource` refuses it. A project cannot ask
for GraphQL on Rust yet: `"graphql"` beside `--api axum` is still refused.
