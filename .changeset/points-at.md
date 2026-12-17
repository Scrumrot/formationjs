---
"@formationjs/core": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/framework-react": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

One record can point at another. A field says which resource its value is the key of, with
`"x-formation-references": "Customer"` on the property in JSON Schema or OpenAPI and the same
key in a Zod `.meta()`. It is read in a project, where the other resource is known, and held
there to that resource's key: `resource/reference-unusable` where the project has no such
resource, the field holds another type, the field is the record's own key or is inside a nested
value, or the schema was read alone by `formation resource`.

The column has a foreign key (`on delete restrict`) and an index, and a migration drops foreign
keys first and adds them last, so tables may point at each other. A create or a write whose
field names no record is answered 422 at that field (`There is no customer with this key`). A
delete of a record something still points at is answered 409
`{ "error": "referenced", "by": { "resource", "field" } }`, which the client's `remove` replies
as `referenced` and the description states. The in-memory repositories of a project keep the
same rules, and a Rust service answers as a TypeScript one does. An example whose record has to
point is published by the app module apart from the rest, as `linked` (`linked()` in Rust), each
with the records it `needs` first, and a created project's tests make them. The form has no
picker yet and a list shows the key: that half comes next.

A key of a schema that starts `x-formation-` and that formation does not have now stops the run
(`schema/keyword-unknown`), as does one said of something that is not a field or holding what is
not a name (`schema/keyword-unusable`). Any other `x-` key is passed over as before.

What changes for code written against the generated output: a TypeScript repository's `update`
resolves `{ kind: "updated", record } | { kind: "missing" }` where it resolved the record or
`undefined`, for every resource; a resource that points adds `dangling` to what `create`,
`update` and `revise` come to, and one that is pointed at adds `referenced` to what `remove`
does, in both languages. A Rust resource with no reference to or from it is written as it was.
