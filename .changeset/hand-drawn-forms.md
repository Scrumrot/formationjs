---
"@formationjs/core": minor
"@formationjs/state-kit": minor
"@formationjs/state-zustand": minor
"@formationjs/state-formstand": minor
"@formationjs/state-react-hook-form": minor
"@formationjs/state-tanstack-form": minor
"@formationjs/framework-react": minor
"@formationjs/ui-mui": minor
"@formationjs/ui-shadcn": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

What an app wrote by hand to draw a generated form or record on a screen of its own.

- **The client's answer as the form's outcome.** Every resource of a project with a form
  and a client that saves it has an `outcome.ts`:
  `onSubmit={async (data) => answerOutcome(await client.create(data))}`. What the server
  found wrong goes to its field, and the rest is said under the form in the words the
  resource's own pages use. A second argument replaces any of those sentences.
- **A form that starts again.** What is typed is kept when `given` changes and when the form
  is drawn again, under every `state`. With the new prop `startsAgain` the form is emptied
  each time it is drawn and each time `given` holds something else.
- **A save that is answered late.** What a submit is answered with after the form was reset is
  about something the form no longer holds, and is dropped, under every `state`: it was shown
  on whatever the form was on by then. The form can be sent again as soon as it is reset, and
  "submitting" is then the new submit's alone. `onSubmit` is handed a second argument, a
  function that says whether the form still holds what was sent, to ask before emptying it.
  A number begun since and not finished (`3e`, a lone `-`) counts as typed. On a list
  page, a save answered after its dialog was cancelled and the form opened on another record
  no longer shuts that one, and Save pressed on a row that was out of date counts as typing
  in it does: the form is not put on the newer record under it, so a refusal is said.
- **Details that leave out what is blank.** `"detailsBlank": "hide"` under a resource's
  `layout` leaves out a field that holds nothing, its name with it, on the record's page and
  in `<Name>Details`. `false` and `0` are values and are shown. `"show"`, the default, is
  what was written before.

Every form's state module changes for the late answers, and its `onSubmit` type with it, and
so does the hook of every list page with a form (`use<Name>ListPage.ts`). What a state module
holds beside its form is named after the form (`profileFormResets`), so that it is not in the
way of a schema exported by a short name: one exported as `resolver` did not compile under
react-hook-form, and now does. The other files a resource already had are written exactly as
they were where none of the rest is used; `outcome.ts` is a new one beside them. For whoever writes a state adapter: the handler
given to `handleSubmit` takes the second argument. For whoever writes a UI adapter: `details` is handed one more kind of part (`held`), and may be handed `present` on
an entry and on a list's item, `filled` on a list, and `blank` on the record.
