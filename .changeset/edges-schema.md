---
"@formationjs/ingest-json-schema": patch
"@formationjs/state-kit": patch
"@formationjs/cli": patch
---

Three faults in reading a schema and sending a form.

- `x-formation-references` (and each of formation's other keywords) said in two parts of
  an `allOf`, or on two alternatives of a union, with different values is an error,
  `schema/keyword-unusable`, that names both places. One of the two was taken in silence.
- A union inside a union: a field of the inner one was left out of what the form sends
  whenever the outer choice matched, whatever the inner choice was. Each field is now held
  to every choice it stands under.
- A YAML schema that uses a merge key (`<<: *shared`) is read as YAML reads it. The key
  was kept as a property named `<<`.
