---
"@formationjs/framework-react": minor
"@formationjs/cli": minor
"@formationjs/project": minor
---

A project whose `web` section names an `app` gets a second module beside it,
`resource-map.tsx`: what the app is made of, for a screen that is no resource's own page.

`resources[name]` holds each resource's title and path, key, client maker, form, details,
pages, the fields its form is `given`, what it points at and whether it can be followed,
each typed as the resource's own files type it. `givenExactly(...fields)` names the
resources whose form is given those fields and no others. `Create` is a resource's form
with the save, the server's errors and the emptying done (not of what somebody typed since), and `DetailsOf` draws a record of
any resource from the pair `Create` answers with. A schema added to the config is in the
map after the next sync, with nothing written by hand.

It is a new file. `pages.tsx` does not import it and is written as it was.
