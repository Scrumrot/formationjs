---
"@formationjs/client-fetch": patch
"@formationjs/server-kit": patch
"@formationjs/framework-react": patch
"@formationjs/api-axum": patch
"@formationjs/cli": patch
---

Faults in generated clients, pages and servers.

- A resource that only deletes, pointed at by another, got a client that did not compile.
- A label that is an optional field did not compile under `exactOptionalPropertyTypes`,
  which every template sets. A label that is empty, or only spaces, shows the key.
- A pointing field with `format: "password"` is not asked about by the pages.
- `AuditEntry` in `app.ts` has `created`, as the handlers write it.
- Two resources whose names meet in the API's description (`Order` beside `OrderRow`, both
  filing `OrderRowIssue`) are refused at sync in TypeScript projects too, naming both. One
  overwrote the other. This is a new refusal: rename one of the two.
- The client's CSV helpers: a file with LF line ends was counted as -1 rows, an empty
  `X-Total-Count` was read as 0, and `text/csvx` was taken for CSV.
- A list is answered as CSV where `Accept` names `text/csv` and does not weigh JSON more.
  `application/json, text/csv;q=0.1` was answered CSV and is now answered JSON, in both
  languages. A comma inside a quoted parameter no longer ends its entry.
- The memory repository stores a file of records whole or not at all, where the app's own
  code throws for one row.
- `If-Match` with many tags works the record's version out once.
