---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/db-postgres": minor
"@formationjs/client-fetch": minor
"@formationjs/api-axum": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A list is read on from a cursor.

A list was paged by `offset` alone. A record created or deleted between two pages moved
every record after it, and the next page showed one twice or left one out. Now a page
says where the one after it starts:

- A page is `{ items, total, next? }`. `next` is a cursor, there exactly when at least one
  record follows the page in the order the list is in.
- `GET /<plural>?after=<cursor>` answers the records that follow that place, in the `sort`
  asked for or the list's own order. `limit` works as before, and `total` still counts
  everything the filters leave.
- Read from `next` to `next`, a list shows once every record that was there when the
  reading began and is still there. A record written meanwhile may be shown or not. Under
  a `sort` by a field the write changes (`updatedAt`, on every write) it takes its new
  place, and is shown again or not at all.
- Where a new record lands in the list's own order turns on whether records are stamped
  with the moment they were made (a read-only `createdAt`). Where they are, a new record
  is usually after the place reached and not always: two made in one millisecond come in
  the order of their keys, and Postgres stamps a record when its transaction began. To
  watch such a list for new records, read on from an earlier `next` and drop what was
  already seen, since a record can land just behind the last place. Where they are not,
  the list is in the order of its keys and a new record lands anywhere in it, so one may
  sort before any place a reader has kept and is never shown to it. Watch such a list by
  reading it again, or give the schema a `createdAt`. A stamp that is a day and not a
  moment leaves the records of one day in key order, and the same is so among them. The
  generated comments, the client's and the OpenAPI description of `after` say which of
  the three a list is.
- Not every order has a cursor, and not every list. A cursor holds the key of the page's
  last record and what that record holds in the sort field, and has to fit a URL. So
  both have to be short: a uuid, a number, a date, or text the schema holds to a
  `maxLength` of 256 or fewer. A list sorted by text with no `maxLength`, or one over
  256, is read on by `offset` alone: a page of it says no `next` whether or not records
  follow, and `after` is a 422 that says
  `Cannot be given in this order, which is read on by offset`. Wherever an order has a
  cursor, a page with no `next` is the last. The OpenAPI description names the sorts
  that have none, and the client's `list` does not compile with `after` beside one.
- A resource whose key is text with no `maxLength`, or one over 256, has no cursor in
  any order, its own included, since every cursor holds the key. Its pages have no
  `next`, `after` is always a 422, the OpenAPI description has neither, and the
  client's `list` takes no `after` and its page type has no `next`. Its list is read on
  by `offset`, as before this release. Give the key a `maxLength` of 256 or fewer to
  have a cursor. A key the server mints is a uuid, and always has one.
- A cursor is good for the order it was made under. With another `sort`, with an `offset`
  beside it, or where it is not a cursor these routes made, the answer is a 422 at `after`.
- A cursor is opaque and not signed. It names a place (the last record's key, and what that
  record holds in the field the list is sorted by) and grants nothing a filter could not
  ask for. Every value in one is held to what a record could hold before a repository sees
  it.
- The client's `list` takes `after`, and the `page` of its `ok` reply has `next`. A list
  asked for as CSV reads `after` the same way and has nowhere to say `next`.
- The same in Rust (`--api axum`), cursor for cursor: the two are held to the same answers.
- The generated list page still pages by offset.

For a repository of your own, in TypeScript: the list query has an optional `after`, a
place typed `<Name>Place` (the key, and the fields an order reads), and the routes now ask
for one record more than a page shows, to learn whether a page follows (not under a sort
that has no cursor, where they ask for the page alone). Until a repository
reads `after`, a list read by cursor starts over on every page. In Rust the page struct
has a new `next`, which a repository of your own answers `None` before it compiles. The
list query struct has a new `after` (an `Option<<Name>Place>`), and nothing makes a
repository read it: until yours does, a list read by cursor starts over on every page
there too, and the compiler does not say so. For a resource with no cursor the query
has `after` all the same, for code that calls the repository itself, the routes never
ask with it or for a record more than the page, and the page has no `next` in either
language.

What else changes for a project that regenerates:

- A field named `after` no longer narrows a list, since the parameter is now the list's
  own.
- A project created earlier has a `test/app.test.ts` (Rust: `tests/app.rs`) that asks a
  list for each value a record holds, and expects the record back or a refusal that says
  the field is no filter. A field named `after` is now refused as no cursor, and that
  test fails. Take the template's new test with `formation upgrade`: `sync` alone does
  not write it.
- In Rust a resource's module now declares `<Name>Place`. A nested type that had that
  name (an object or a choice in a field called `place`, or the items of a list called
  `places`) is `<Name>Place2` after regenerating, so rename its uses.
- A URL with two question marks before its query (`/orders??limit=1`) names a parameter
  `?limit`. The TypeScript routes read it as `limit`, and now refuse it with a 422 at
  `?limit`, as the Rust routes always did.
