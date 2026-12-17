---
"@formationjs/cli": patch
"@formationjs/core": patch
"@formationjs/db-postgres": patch
"@formationjs/ingest-json-schema": patch
"@formationjs/framework-react": patch
"@formationjs/project": patch
"@formationjs/resource": patch
"@formationjs/server-kit": patch
"@formationjs/state-kit": patch
"@formationjs/state-formstand": patch
"@formationjs/state-tanstack-form": patch
---

A third round of edge cases, each found by a reviewer and reproduced or read against the source
before it was fixed.

What a run writes and keeps:

- A dead run's lock is cleared in place, by one run at a time, and is never moved: two runs that
  both found it dead could each take it away and both go on.
- A file that differs from what would be written only in its line endings is left alone, so a
  checkout with `\r\n` no longer stops `formation upgrade` or is rewritten by every run.
- `formation upgrade` takes the files it removed off the project's record.
- An import from a folder whose name starts with a dot is written as a relative path, and not as
  the name of a package.
- A layer's blocks file saved with a byte order mark is still read as blocks. It was taken for a
  whole README and replaced the base's.
- `formation adopt` refuses `--db` where no routes are asked for, in place of dropping it without
  a word; refuses `--out` in `.formation`, as a config now is for `out`, `app` and `migrations`
  there; says where a folder further down than `src` is declared in words that are Rust; and reads
  a crate written a key to a line (`serde.features = ["derive"]`).
- `formation create` holds a Rust project's `--name` to npm's rules only where the project has a
  `package.json` the name goes in.

What is read from a schema:

- A union's branches are not chosen by a property whose name no field can have (`"a.b"`): the
  validator written for it threw as its module loaded.
- A file of one of several types (`z.file().mime([...])`) is read as a file.
- A union with a word that is the empty text is not read as words beside a list.
- An outside API's path with a `.` or `..` segment is not one a client is written for; a write
  whose body is not sent as JSON is passed over, and says so; and a list is paged only by
  parameters that are counted, so a `size` of `S`, `M` or `L` is no longer taken for a page size.
- A pattern with a character outside the basic plane is not read with its two halves apart.
- An example is not written out past 10,000 characters or 1,000 items, is on its step as the
  validator finds, and holds no text a table cannot.

What is generated:

- A field whose column would be the same as a long key's, once both are cut to 63 bytes, keeps
  apart from it.
- A rename's recipe leaves the text a `CHECK` compares with as it was.
- A form reads a record's date with no time as that day in the reader's own zone (it opened as the
  day before west of Greenwich), and writes a year below 1000 with four digits.
- An optional section inside a section of one branch of a union is left out, while blank, in the
  branch that lets it be.
- With formstand and TanStack Form, what a server or a rule of the union's own says at a union's
  path is shown beside its picker with a branch chosen. It was shown nowhere.
- The printer looks a name up among a module's own imports, so a reference called `constructor`
  no longer stops it.
- The warning about an input validator derived with `.omit()` says that a schema wrapped whole
  (`.readonly()`) has none.
