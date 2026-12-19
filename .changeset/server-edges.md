---
"@formationjs/server-kit": patch
"@formationjs/api-axum": patch
---

Faults in generated servers, the TypeScript and the Rust one answering a request alike.

- Rust and Postgres: a file of records (`POST` with `text/csv`) into a resource with a field
  whose name holds `$1` (`price$1`) read that field by a name no row has, and stored nothing
  or failed.
- TypeScript: `If-Match` with a byte past ASCII beside a `*` (`\xa0*`) let the write go over
  any record. It names nothing, as in Rust, and the write is answered 412.
- Both: `Accept: ;text/csv` was answered as CSV, the parameter taken for the type. An entry
  with nothing before its first semicolon names no type.
