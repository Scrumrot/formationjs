---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/client-fetch": minor
"@formationjs/core": minor
"@formationjs/framework-react": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

The generated list page has an Import button. It is drawn beside Export, as Export is,
where the resource's client has `createFromCsv` and the page can create, and is left out
for whoever `may.create` says may not, as New is. It opens the browser's own file picker
(one file, `.csv` or `text/csv`) and sends the file picked to the create as it is: its
bytes, so that a file that is not UTF-8 is refused at the row it stops being so, and not
stored with stand-in characters. A file past 5 MiB is not sent, and the page says it can
be sent in parts. While a file is on its way the button is disabled and says
`Importing...`, and a second pick sends nothing. The same file picked twice is sent twice.

What came of it is said over the list, where the problem banner is, until it is dismissed
or another file is picked: how many records were stored (`Stored 12 tasks.`), as a notice
and not an error, with the list read again from its start as it is narrowed and sorted;
or that nothing was stored, and why, as an alert: each issue by its row (the header is
row 1), its column and its message, the first 10 of them and how many there are; the row
where the file stops being CSV or UTF-8; or the size. Any other refusal is said as the
page says it elsewhere. MUI draws it in an `Alert` with its close button, and shadcn/ui
in its `Alert` with a Dismiss button. The created full-stack projects' own tests take a
file in through the page and read the record in the list after, against the TypeScript
service and the Rust one.

What changes for code written against the generated output: the client's `createFromCsv`
takes `string | Blob`, so a `File` is sent as its bytes. A client adapter's `calls` has
`imported` beside `exported`. A list page's binding has `can.import`, and its hook
returns `importFile`, `picker`, `picked`, `importing`, `imported` and `dismissImport`
where it holds; `ListPageSite` has `import`, which a UI adapter of somebody else's draws
or leaves out. A resource can no longer be called `Blob`, which the client now names.
