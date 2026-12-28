---
"@formationjs/api-axum": minor
"@formationjs/cli": minor
"@formationjs/client-fetch": minor
"@formationjs/db-postgres": minor
"@formationjs/framework-react": minor
"@formationjs/project": minor
"@formationjs/resource": minor
"@formationjs/server-kit": minor
---

A followed list tells a record that changed, to whoever asks. It sent new records only, so an edited message did not reach the other window.

Where a resource's records carry a required, read-only `updatedAt` that is a date and time, `GET /messages?changes=true` with `Accept: text/event-stream` also sends an event `changed`, with the record as it is by then. In the client that is `client.follow({ changes: true }, onEvent)` and an event whose `kind` is `changed`. A date and time in place of `true` leaves out what the list had before it. Nobody is sent a change who did not ask, so a client written before goes on as it was. A list whose records carry no `updatedAt` is written as it was.

A change is read as a new record is: for the caller as they are at that moment, by the rule under `"records"`, asked once more when the batch has come, and put on record before it is sent. It comes in a batch of its own, after what is new has been sent. A list that keeps records from somebody keeps to its turn for a change as it does for a new record, so a change that is not a caller's shows them nothing. Where a write wakes a list, an update, a replace and a move wake whoever asked. Several changes between two looks are told once. What a connection remembers of changes counts in the room there was. One that asked costs two statements a turn and not one. If either what is new or what was changed has to rest, neither is read, so a bulk update of more than 10,000 records a caller is given holds their new records for about half a minute.

**Where the web and the API are deployed apart, deploy the service first.** A service generated before 0.8.0 refuses `changes` with a 422. A page that asks it for changes says that it has stopped checking, and a client's `follow` ends.

A record that was deleted is still not told, nor one that stopped being the caller's. A field that marks a record as taken back is a change, and is told. A record that became the caller's can come as `changed` without having come before: keep records by key.

`use<Name>Follow` takes `onChanged`, and asks for changes only where it is given one. The generated page of a followed list counts what somebody else changed beside what is new, "2 new, 1 changed", with the same Refresh. What the page itself changed is not counted. Through the cache a change marks what is held as stale, as a new record does.

A Rust API (`"api": "axum"`) sends the same bytes at its turns.

**A repository written by hand for a followed resource with an `updatedAt` has one method more to give**, `changed`, beside `follow`: the records in the order they were last changed in, after a place. It does not compile until it does. The generated ones have it after the next `formation sync`.

The browser's run of an app (`--tests playwright`) changes a record elsewhere, and looks for the page to say so.
