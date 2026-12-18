---
"@formationjs/cli": patch
"@formationjs/mcp": patch
"@formationjs/project": patch
---

`formation schemas` reads a dump by where its words stand.

- A check on more than one column, a check with `OR` in it, and a default built from an
  expression are said (`dump/check-dropped`, `dump/default-dropped`) and write nothing. A
  cast was cut off at the first `::` and the rest dropped, so each became a rule or a
  default on one field that the database does not hold.
- A comment ending `~*/` no longer swallows the rest of the file. A column named
  `exclude`, a `NOT NULL` after `ON DELETE SET DEFAULT`, and a column whose type is in
  another schema are read. A hand-written `serial` is not null and numbered by the
  database. An `ENUM` with no values leaves its column out and says so, and a table made
  with `LIKE` is left out and said.
- Narrower than before: a column cast to a type that changes its value
  (`(n)::bigint >= 0`) is no longer read as a rule on the column.

`--diff`, and `changes` over MCP: two files that differ only in their line ends (CRLF, or
LF) are said in one sentence, where every line was shown as gone and come, and a very long
file no longer takes seconds. `create_project` with `changes` sets the project beside its
own folder and not the server's.

A README that begins with a byte order mark keeps its blocks.
