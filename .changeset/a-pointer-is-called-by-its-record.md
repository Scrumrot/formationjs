---
"@formationjs/ingest-json-schema": patch
"@formationjs/cli": patch
---

A field that holds another record's key (`x-formation-references`) is labelled by the record where its schema gives it no title: `roomId` is "Room", and no longer "Room Id". The picker drawn for it shows the room by what it is known by, so the label was the one place the key showed, in the form, the filter and the list's heading. A `title` in the schema is kept as written, and a field that points at no record keeps its `Id`.

`schema/blank-allowed` is not said of a field no client sends: one that is `readOnly`, or that the service writes the caller into (`x-formation-caller`). No form holds such a field, so none leaves it blank, and the note was printed on every run of a project that keeps who wrote a record.
