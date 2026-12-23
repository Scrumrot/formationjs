---
"@formationjs/api-hono": patch
"@formationjs/api-express": patch
"@formationjs/api-fastify": patch
---

The summary at the top of a generated `routes.ts` names `?after` beside `?offset`, now
that a list is read on from a cursor, where the list has one. For a list with no cursor
in any order (a key of text with no `maxLength`, or one over 256) it says `?offset`
alone, since every `after` there is a 422. The same in a generated `routes.rs`
(`--api axum`). The routes themselves are as they were: what a list answers is the
handlers' to say.
