---
"@formationjs/api-axum": patch
---

Two writes made at the same moment to records that point at each other are no
longer answered 500 by a Rust service on PostgreSQL. A revise locked the whole
row it read (`for update`), and the foreign key check of another revise waited
for that lock, so the database ended one of the two (SQLSTATE `40P01`). A revise
now locks the row for all but its key (`for no key update`), which it does not
change, and both are made.

Two removes of such records still each wait for the other. The one the database
ends is made again, twice at most, and both are answered 409. The same holds
for every revise and every remove held to a version, for a file of records, and
for `40001`. So `change` and `parting`, which a repository is handed, may be
asked more than once for one write. A project gains this at its next `sync`.
