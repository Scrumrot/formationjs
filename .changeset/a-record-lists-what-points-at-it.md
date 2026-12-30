---
"@formationjs/core": patch
"@formationjs/cli": patch
"@formationjs/framework-react": patch
"@formationjs/project": patch
"@formationjs/state-kit": patch
"@formationjs/ui-mui": patch
"@formationjs/ui-shadcn": patch
---

A record's page lists the records that point at it. A list page shows every record of its resource and knows no one parent, so a reply's had no New button and a notice's page said nothing of its replies. An app with a thread and its messages had to write that screen by hand.

```json
{
  "schema": "schemas/notice.json",
  "layout": { "under": [{ "list": "replies", "by": "noticeId" }] }
}
```

- **The list is held to the record.** It is the other resource's own list page, always narrowed to this record, whatever its controls hold. The field has no column and no control there, Export is of these records, and a followed list tells only of these.
- **New is there.** A form that is given the field is given this record. A form that asks for it opens with it filled in. There is no Import there, since each row of a file says for itself what it points at.
- **Who sees it** is whoever `access` lets list the other resource.

`under` needs `app` under `web`, which is where one resource's page is drawn inside another's. An entry that cannot be drawn is refused at its place in the config, with the reason. With no `under` every file is written as it was.

The browser's run of a new project makes a record under another where the config lists one, and looks for it on that page and on no other's. A project that already has the run keeps the one it was created with.
