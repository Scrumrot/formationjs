---
"@formationjs/cli": patch
---

A generated file is formatted until formatting it again changes nothing. One pass of Prettier did not always land there: in a resource with a field that points at another record, the table and the details view were written in a layout the project's own `prettier --check` then refused. Run `formation sync` to have them written as the check expects.
