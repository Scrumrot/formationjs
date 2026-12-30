---
"@formationjs/core": patch
"@formationjs/cli": patch
"@formationjs/project": patch
---

A record's page draws a field that may have one of several shapes. The form could fill one in and `<Name>Details` left it out, so a person could write a value that no page showed them back. What the form can fill in, the page now shows, in the schema's order and with the schema's labels.

- **Shapes told apart by a property** (`oneOf` with a `discriminator`, `z.discriminatedUnion`): under the field's name, which shape the value has, in the words of the form's picker, and then that shape's fields and no other's.
- **A word or a list:** the word beside the field's name, or the list under it.
- **A list of either** is drawn item by item.

One that may be absent or null, and is, is said to be not set, or is left out with its name under `"detailsBlank": "hide"`. `layout.details` may name such a field, and the run says so where it does not.

A field whose shapes nothing tells apart has no picker in the form. It is still left out of the page, and the component's comment says why. A table still has no column for any of these.

**In a project you have,** the next `sync` writes `<Name>Details.tsx` again where a schema has such a field. A view of it that you wrote beside the component now shows it a second time.

The browser's run of a new project looks on a record's page for what it typed in such a field. A project that already has the run keeps the one it was created with.
