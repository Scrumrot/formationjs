---
"@formationjs/core": minor
"@formationjs/framework-react": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

The pages of an app go by a resource's `records`. Where a rule says whose a record is to
update or to delete, Edit and Remove are left out of the rows that are not the viewer's,
and Edit of a record in view that is not. They were offered on every record, and the
service answered `403`.

The service decides, as it did, and nothing generated for it changes. A page goes by
the record as it was read: where that has changed since, a button may be missing, or may be
there and be refused, until the list is read again. Where the viewer has no subject the
button is offered. A resource with no such rule is written exactly as it was.

For whoever writes a UI adapter: a table's action may carry `offered`, the expression that
says whether its button is drawn in that row. In a list page, `may.edit` and `may.remove`
take a function of the record as well as a yes or no, for a resource with such a rule.
