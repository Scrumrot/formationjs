---
"@formationjs/core": minor
"@formationjs/state-kit": minor
"@formationjs/state-zustand": minor
"@formationjs/state-formstand": minor
"@formationjs/state-react-hook-form": minor
"@formationjs/state-tanstack-form": minor
"@formationjs/framework-react": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

A form can be given a field it does not ask for, and what a record shows can be chosen:
`given` and `details` under a resource's `layout`.

A message belongs to a thread, and the screen that writes one knows which. The generated
form drew a control for the thread's id all the same.

```json
{
  "schema": "schemas/message.json",
  "layout": {
    "given": ["threadId"],
    "details": ["body", "author", "sentAt"]
  }
}
```

- `given` is top-level fields a client writes. The form draws no control for one. It takes
  their values as a required prop, `<MessageForm given={{ threadId }} onSubmit={save} />`,
  typed from the schema, and checks and sends them with what is typed. What the schema or
  the server says of one is the form's own error, under the field's label. It works with
  every `state` and every `ui`.
- The resource's list page has no value to give, so it has no New button and no Import, and
  the run says so. Edit stays, with the record's own values.
- A given value is sent as it was given, a group that holds only `false` too. An edit
  neither removes a field the schema names from the record nor adds one the record did
  not have. Two things are the schema's and stay so. A missing field it states a default
  for is saved with that default, as one left out of any request is. And a group is read
  by the fields it names: a key beyond them, which only a Zod `looseObject` keeps, is
  not sent back by an edit, in a given group as in a drawn one.
- `details` is what one record read on its own shows, in order. A field not named is not
  shown. Without it the details are the form's sections, as before.
- Refused, each with what to write instead: a name that is no top-level field, a given
  field the server fills in, a field in both `given` and a section of `form`, a detail
  with nothing to show as text, and a name twice.

A resource with neither is written exactly as it was. For whoever writes an adapter:
`StateAdapterInput` has an optional `given`, and a state adapter that is handed one answers
with `binding.given`. One that does not know of it writes a form that is given nothing.
