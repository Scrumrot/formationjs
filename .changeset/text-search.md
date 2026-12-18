---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/framework-react": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A list is narrowed to the records whose text contains some. `GET /<plural>?<field>.contains=<text>`
is offered for each of the client's own top-level fields of text, in schema order: not a
choice, a date, a uuid or a secret, and not where a parameter the list already reads has
that name. The letters A to Z match in either case and nothing else is folded or
normalised, so the same records are found in memory and on Postgres, from TypeScript and
from Rust; the asked text has to appear in the field's text as a run of its code points,
and `%`, `_`, `\` and a quote are themselves. A record that holds nothing in the field is
never found, empty text finds every record that holds some, and it narrows with the
filters and ranges beside it. One given twice, one of a field that has none, one with a
NUL in it, and text past 200 characters (`Must be at most 200 characters`) are answered 422.

On Postgres it is `strpos` over `translate`, never `like`, `ilike` or `lower()`, and it
reads every row the other filters leave: no index is made for it. `/openapi.json`
describes each, the client's filter takes `"<field>.contains"` as it takes the ends of a
range, a CSV of the list is narrowed the same way, and the list page's box of text asks
for what a field contains where it asked for its exact value (a uuid's box still asks for
the exact value).
