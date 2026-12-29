---
"@formationjs/core": patch
"@formationjs/ui-mui": patch
"@formationjs/cli": patch
---

A generated list has no column for a key the service makes. A UUID that no client sends (`readOnly`, `"format": "uuid"`) was the first column of every list and the widest, and on a phone it was all a row showed. It is left out where nobody chose the columns and the record has something else to show. A row is still keyed by it and its buttons are still named by it, the record's own page still shows it, and the table's comment says how to have the column: name the key in the resource's `layout`, under `list`. A key a client writes, a number, and a key that is no UUID keep their column.

Under MUI a column of long text keeps a width of its own, as it already did under shadcn. In a table too wide for a phone it was the column that gave way, and a message came out two words to a line.
