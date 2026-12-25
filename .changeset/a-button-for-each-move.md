---
"@formationjs/core": minor
"@formationjs/framework-react": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/cli": minor
---

The page for one record makes the moves of its state, from 0.8.0: a button for each move the record's word allows. Only for a resource whose schema lists moves (`"x-formation-moves"`), with a list page (`--list page`, or `"list": "page"` under `"web"`). A resource with none is generated as it was, byte for byte.

- Under the record, `<Name>DetailsPage` draws a group named "Move to" with a real button for each word the schema lists after the one the record holds, labelled as the record shows that word. At a word nothing follows there is no group. Under MUI and under shadcn/ui, asking the client itself or through the cache (`"data"`): the page's markup is one text either way.
- A press is one `PATCH` of that one field, with the version the record was read with. While it is under way every button is disabled, the one pressed says it is busy, and a second press asks nothing.
- A move that was made shows the record as the routes answered it, keeps its version, and is said in a `role="status"`. One that was not is said in a `role="alert"`, with a sentence for every reply. After any reply but one that says nothing was stored (a `401`, a `403`, a `422`, a `413`) the page reads the record again: after a move that was made, after `not_a_move` and a stale version, where the record is gone, and where no answer arrived. A `403` says the viewer may not and keeps the record. Where the record then cannot be read the page says that once, and a sentence is dropped once the record is read in another state. A record held without its state, where the schema does not require the field, is read as at the start word. An answer that arrives after the address has moved on is dropped. Where the button pressed is gone afterwards, focus is put on the sentence.
- Through the cache, a move tells it as every write does: the record is asked for again and the resource's lists are stale.
- The page takes an optional `may` prop, `{ edit, move: (to) => boolean }`, each allowed unless it answers `false`. A project's module of pages (`"app"` under `"web"`) fills it from the `update` grant, from whose the record is where `"records"` says, and from the grants of `"moves"`. It decides which buttons are drawn. The routes decide who may, and a refusal is said on the page.
- Where the page makes the moves, the resource's form no longer does: it is given the state as a field under `"layout"."given"` is, draws no control for it, and sends back the word it was handed. The list's page hands a new record the word a record starts as and an edit the record's own word, so New stays. An edit saved before the record's own answer has arrived asks for the record first, and is not sent over one that has changed since the list was read. A screen that draws `<Name>Form` itself now has to pass `given`, and `resource-map.tsx` lists the field. A form generated with no page for one record (`formation generate`) is unchanged and still offers every word.

What a button does not do: ask for a confirmation, take a note, send any other field, or move several records. A row of the list has none.

For anyone with a UI adapter of their own: `DetailsPageSite` gains an optional `moves`, set only for such a resource, and `DetailsPageBinding` an optional `moves` naming the type of `may`. An adapter that ignores them draws the page it drew before.
