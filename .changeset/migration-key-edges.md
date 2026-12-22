---
"@formationjs/db-postgres": patch
---

Three migrations that stopped, or left a table held twice.

- A key that changes type in the sync that drops a field pointing at it: the field's
  foreign key was left to the drop of its column, which comes after the change of type, and
  Postgres refused the change (`foreign key constraint ... cannot be implemented`). The key
  is dropped first, with a line that says why.
- The same where the whole table that points is dropped in that sync: tables are dropped
  last, and its key is now let go of first.
- The statements offered for a rename, in place of a drop and an add, renamed the column
  and left the foreign key and index it had under their old names. The file's end then
  added the new column's beside them, and the column was held by two keys, one of which no
  later migration knew to drop. The recipe drops the old pair.
