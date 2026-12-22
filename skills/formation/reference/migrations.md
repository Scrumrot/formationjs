# Migrations

Part of the formation skill: [SKILL.md](../SKILL.md) says when to read this.

When a schema change changes a table, `formation sync` writes the next numbered file in `migrations/`. Treat it as a draft to review, never as done:

- Read it. A run that writes one that deletes data says so with a `migration/destructive` diagnostic, and the file lists what it destroys at the top.
- `migration/not-attempted` means the file has a `TODO(formation)` block whose statements are commented out: a change of type that Postgres cannot convert or that would round, re-spell or guess at stored values, or any change of key. Until you finish it by hand the table disagrees with the schema, and no later sync writes it again. Say how each stored value converts in place of the three dots (or make the change of key yourself), then uncomment the statements, in the order given.
- If you renamed a field, the migration has an add and a drop. Above the add, commented out under `If it was "<old>":`, is the whole rename. To keep the column's data, delete the add and the drop of the old column and put every statement listed there in their place: the `rename column`, one `rename constraint` per check, and any `drop constraint` or `add constraint` for a rule that changed with the rename. A bare `rename column` leaves the checks under their old names, and the next migration that touches one fails.
- A new required field fails on a table with rows, on purpose. Give the column a default in the migration, or add it nullable, fill it, then set it `not null`.
- A migration written by hand is named like `0007_add_index.sql`: four digits, an underscore, then lower-case letters, digits and underscores, ending in `.sql`. A `.sql` file named any other way is never applied; the server and `npm run migrate` both name the files they will never apply.
- Each file is applied as one transaction. So a file must not hold its own `BEGIN`, `COMMIT` or `ROLLBACK`, nor a statement that cannot run inside a transaction (`CREATE INDEX CONCURRENTLY`, `VACUUM`).
- Apply it with `npm run migrate`, from the project's root: run anywhere else it fails, because there is no `migrations/` directory there. Starting the server sets up a database that has no tables at all. It never changes any other: with migrations pending it stops and says to run `npm run migrate`. A database that has tables and no `formation_migrations` ledger is migrated only by that script.
- Commit `migrations/snapshot.json` with the migrations. It is formation's record of the tables the last migration left behind, not a cache: never edit it and never delete it. If it is missing while numbered migrations exist, sync fails with `migration/snapshot-invalid` (under `problem: "input"`, although no schema is at fault). Restore it from version control; the message says how to recover when it was never committed.
- Never delete a migration that has been applied anywhere.
