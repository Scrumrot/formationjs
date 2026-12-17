---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/client-fetch": minor
"@formationjs/core": minor
"@formationjs/framework-react": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A list is also a CSV file. `GET /<plural>` with an `Accept` that names `text/csv` (in any
case, with any parameters, and not with `q=0`) is answered with the same records as CSV:
narrowed, sorted and refused by the same code, with `offset` as before and a `limit` of up
to 10,000, which is also its default. Any other `Accept`, `*/*` among them, is answered
JSON as before. The answer is `text/csv; charset=utf-8` with `Content-Disposition:
attachment; filename="<plural>.csv"` and the list's total in `X-Total-Count`, and every
list answer now carries `Vary: Accept`. What serves a full-stack project's app hands
`Accept` on to the service (`SENT_ON`, in `src/front.ts`), which it did not before: a
project created earlier takes that with `formation upgrade`, or by adding `accept` to
`API_FORWARD_HEADERS`, and until it does its Export button is answered JSON and says so.

The file starts with a UTF-8 byte order mark, then a header row of the record's top-level
fields, and every row ends with CR LF. Null or nothing is an empty cell and empty text is
`""`. Numbers and true or false are written as the JSON writes them, and a group or a list
is its JSON text. So is text in a field that may hold text or something else (one of
several types, or of none that is said): it is written as JSON, in quotes, which is how a
file taken in reads such a field. Text is quoted where it holds a quote, a comma or a line break, starts or
ends with a space, or is empty. Text that starts with `=`, `+`, `-`, `@`, a tab or a
carriage return has a `'` put before it and is quoted, so that a spreadsheet does not run
it. So has text with quotes of its own before one of those (`'=1` is written `''=1`), so
that taking one quote off a guarded cell gives back what was written. Hono, Express, Fastify and axum write the same bytes; the Rust service writes numbers
as JavaScript does (`12`, not `12.0`). The OpenAPI description of a list's 200 has
`text/csv` beside `application/json`, and its two headers.

The client has `listCsv(query?)` beside `list`: it takes what `list` takes, sends
`Accept: text/csv`, and replies `ok` with `csv`, `rows` and `total`, or the failures `list`
has. The generated list page has an Export button beside New that asks for the list as it
is narrowed and sorted, from its start and with no `limit`, and hands the browser the file
to save. Where the file holds fewer records than the list has, the page says so with the
numbers. Created projects test the CSV of every resource that can be listed, beside its
JSON list, in memory and on Postgres, in TypeScript and in Rust.

What changes for code written against the generated output: a handlers module's `list`
takes `accept` (the request's `Accept`, or `undefined`) after the URL, and before `arrived`
where reads are put on record; the Rust `handlers::list` takes `accept: Option<&str>` after
the query. Its answer type has a variant for the file. A list page's hook returns
`exportList` where the client can ask for CSV, and the binding's `can` has `export`. A resource
can no longer be called `FORMULA` or `UNQUOTED`, which the handlers module now declares.
