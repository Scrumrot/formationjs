---
"@formationjs/cli": patch
"@formationjs/framework-react": patch
"@formationjs/project": patch
"@formationjs/resource": patch
"@formationjs/server-kit": patch
"@formationjs/ui-shadcn": patch
---

What runs in a browser keeps to what its page draws and what the README says.

The browser's run of an app (`--tests playwright`) passes where a config changes what a record's page shows. Where `layout.details` names the fields, it looks for the text of those and of no other. It moves a record only where the resource has `update`, which is where the page has the buttons. And it fills in a field that may have one of several shapes (`oneOf`), and does not look for it on a record's page, which shows none. Before, it failed for all three.

A config or a schema that begins with a byte order mark, as some editors on Windows save one, is read by a created project's own tests, its browser run and its `npm run dev` as `formation` reads it. Before, `sync` took the file and `test/app.test.ts` did not load. `formation upgrade` brings the changed files to a project that is there already, where nobody has edited them. `formation generate` also takes a marked OpenAPI document and a marked `components.json` for what they are.

With `"data": "tanstack-query"` and `x-formation-moves`, the buttons on a record's page that move it along are disabled while the page draws what the cache held, until the routes have answered that page. The buttons on a list's rows were so already.

`use<Name>Follow` that has `ended` stays so until `again()` is called. Before, hiding and showing the tab tried it again. Once it has caught up, a new connection goes on with the keys of the newest 20,000 records it told, and of the 20,000 changed last where it is given `onChanged`. Before, it kept those of every one since the page was opened. The page of a followed list keeps the newest thousand, and says "1000+ new" where there are as many.

Over a list, the box that picks a record by a uuid says "Must be a uuid" beside itself and sends nothing, where a search failed and what is typed is no uuid. With shadcn/ui, Clear beside a box that picks a record puts the keyboard back in the box.

`resource/label-unusable`, for a name that is no field, offers only the fields that can be the label.
