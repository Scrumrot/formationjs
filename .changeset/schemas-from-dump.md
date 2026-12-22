---
"@formationjs/cli": patch
---

Faults in `formation schemas`, which writes schemas from a database dump.

- A column whose type is named for something every JavaScript object has (`"valueOf"`,
  `constructor`) stopped the run, or wrote `"type": [null, "null"]`. It is left out and said,
  as any type the command does not know.
- A default that goes on past an operator, `IS` or `FROM`, or is a `CASE ... END`
  (`DEFAULT CASE WHEN x IS NOT NULL THEN 1 END`), had its `NOT NULL` read as the column's,
  and the column was written as refusing null.
- A check on a `bigint` past 2^53 (`balance <= '9007199254740993'::bigint`) was written as a
  bound one smaller than the table's. It is left out and said.
- A comment opened inside another straight after a `*` (`1*/*/* */`) closed too early, and a
  table written inside the comment was read as a table.
- An escape string's octal, hex and Unicode escapes (`E'\x09'`, `E'^\x41+$'`) were read as
  letters: `x09`. They are read as Postgres reads them. One that is no character by itself
  (a byte past ASCII, a NUL, half a surrogate pair) is not guessed at: no default, check or
  comment is taken from that string.
