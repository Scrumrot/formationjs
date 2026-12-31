---
"@formationjs/server-kit": minor
"@formationjs/api-axum": patch
---

`Described`, the options `describeResource` takes for a server whose answers
differ, has one field more: `files`, whether a list is also a file of its
records and a create also takes one in, as CSV. Where it is `false` the OpenAPI
document describes neither. A caller that passes a `Described` has to say it;
one that passes nothing gets `true`, as before. What is written for a
TypeScript or a Rust service is unchanged.
