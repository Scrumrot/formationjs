---
"@formationjs/core": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/schema-zod": minor
"@formationjs/state-kit": minor
"@formationjs/state-zustand": minor
"@formationjs/state-formstand": minor
"@formationjs/state-react-hook-form": minor
"@formationjs/state-tanstack-form": minor
"@formationjs/cli": minor
---

A value that is one of some words or a list (`anyOf` of an `enum` and one array, or
`z.union([z.enum([...]), z.array(...)])`) has a control. It was read as a field with none.
A form draws it as one picker, with an option for each word and one for the list (named by
the array's `title`), and the list's rows under it while the list is chosen. What is held
and sent is the word or the list itself. The validator written for it says what an unpicked
select says while it is neither, and what the list or the row says once it is a list.

A resource with such a field stores it as one `jsonb` column and checks it in the API as
that choice.

The config's schema names its lists of roles ("Named roles"), so a form generated from it
has a control for every key.
