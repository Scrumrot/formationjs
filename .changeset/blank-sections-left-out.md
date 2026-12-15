---
"@formationjs/state-kit": patch
"@formationjs/state-zustand": patch
"@formationjs/state-formstand": patch
"@formationjs/state-react-hook-form": patch
"@formationjs/state-tanstack-form": patch
---

A generated form no longer requires what an optional section requires while the section is
blank. A form holds every section always, so an optional object with a required field made
that field required of everybody, and the form could not be submitted without it. A section
the schema lets be left out is now left out of what is checked and handed to `onSubmit`
while nothing in it is filled in, and so is an optional list that needs a row (`minItems`)
while it has none. Once anything in the section is filled in, what it requires is required.
Run `formation generate` (or `formation sync`) again to get it.
