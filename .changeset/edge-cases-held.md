---
"@formationjs/server-kit": patch
"@formationjs/api-axum": patch
---

Three more edge cases, in the generated routes of both languages.

`If-Match` is read as HTTP writes a list of tags, each in its quotes, or as `*` alone. It was cut
at every comma, so the one tag `"a,*,b"` was read as holding a `*` and wrote over a record it did
not name; `W/*` and a `*` beside a tag matched any record too. Each now names no version
and is answered 412.

A date-time in the last second of 9999 whose fraction is a whole second once it is kept to a
millionth (`9999-12-31T23:59:59.9999995Z`) is refused with a 422. It was taken, stored as the
year 10000, and spelled three ways by the two services and the database; the validator then
refused the stored record on every later write.

A Rust service reads a pattern that has JavaScript's `u` flag (one that uses `\p{…}`, say) a
character at a time, as the TypeScript validator does. It was read by UTF-16 halves, so
`^\p{L}.$` found no letter in a letter from outside the first sixty-five thousand characters.
