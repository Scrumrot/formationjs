---
"@formationjs/core": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

Where a resource's fields go is data in the config: `layout` on a resource entry.

A generated form listed a schema's fields in the schema's order, in one column, and the
only way to change that was to edit the generated file, which the next `formation sync`
then refused to write over. `layout` says it in `formation.config.json` instead:

```json
{
  "schema": "schemas/supplier.json",
  "layout": {
    "form": [
      { "title": "Company", "columns": 2, "fields": ["name", "taxId", "notes"], "wide": ["notes"] },
      { "title": "Contact", "columns": 2, "fields": ["email", "phone"] }
    ],
    "list": ["name", "status", "email"]
  }
}
```

`form` is the form's sections in order, each with its fields, an optional title, one to
three columns and the fields that take a whole row. `list` is the table's columns. It is
structure and never position, and the same layout is drawn under `mui`, `mui@7`, `mui@9`
and `shadcn`. Columns become one on a narrow screen. A record's own page is read in the
same sections, and the dialog the form opens in widens with its columns.

A field the form's layout does not name is never dropped: it is drawn after the sections,
and the run says which (`project/layout-unplaced`). A name that is not a field the form
or the table can show, a field named twice and an unknown key are each refused with
`project/config-invalid` at their place in the config. Only top-level fields are placed.
With no `layout` a resource is written byte for byte as it was.

For an adapter written outside this repository: `UiAdapter` has a new member,
`formSection`, which draws one section. An adapter without it no longer compiles.
