---
"@formationjs/core": minor
"@formationjs/cli": minor
---

A record's page leaves out the key the service makes: a UUID the schema marks
`readOnly`. It led the page with 36 characters nobody reads, and it is in the
page's address. A table and a stream left it out already. It is still shown
where the resource's `layout` names it under `details`, where the key is a
number or one somebody wrote, and where the record has nothing else to show.
`assembleDetails` takes the key's name as `key`, and leaves the field in where
it is not given. The component's comment says what was left out. A project
gains this at its next `sync`.

`formation upgrade` says to run `npm install` only where it changed
`package.json`. It said so after every upgrade, also one that changed a README.
