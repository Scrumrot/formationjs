---
title: Forms
description: Generate a typed React form from a schema with formation generate, choose what holds its state and what draws it, and use it in a component.
sidebar:
  order: 2
---

`formation generate` writes a React form from a
[schema](/formationjs/reference/glossary/#schema): a description of the data, in JSON
Schema, OpenAPI or Zod. After this page you can choose a stack for it, know what each file
it writes is for, wire it to a server, and run it again when the schema changes.

## One schema, one command

This is `schemas/signup.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Signup",
  "description": "Somebody asking for a place at a workshop.",
  "type": "object",
  "required": ["name", "email", "track", "seats"],
  "properties": {
    "name": { "type": "string", "minLength": 1, "maxLength": 80 },
    "email": { "type": "string", "format": "email", "maxLength": 254 },
    "track": { "type": "string", "enum": ["forms", "servers", "deployment"], "default": "forms" },
    "seats": { "type": "integer", "minimum": 1, "maximum": 4, "default": 1 },
    "arrivesOn": { "type": "string", "format": "date" },
    "newsletter": { "type": "boolean", "default": false },
    "notes": { "type": "string", "maxLength": 500 }
  }
}
```

Install formation in your app as a development dependency. It writes files and is not
needed to run them.

```bash
npm install --save-dev @formationjs/cli
```

Then one command writes the form:

```bash
npx formation generate schemas/signup.json --state zustand --ui mui
```

```text
Generated SignupForm (Zustand + MUI 9)
  wrote  src/components/forms/SignupForm/schema.ts
  wrote  src/components/forms/SignupForm/store.ts
  wrote  src/components/forms/SignupForm/controls.tsx
  wrote  src/components/forms/SignupForm/SignupForm.tsx
  wrote  src/components/forms/SignupForm/index.ts

formation generate schemas/signup.json \
  --state zustand \
  --ui mui@9 \
  --schema json-schema \
  --framework react \
  --out ./src/components/forms
```

The last lines are the whole command, with every choice spelled out, to run it again the
same way.

## What is written

This is the component in `SignupForm.tsx`, as that command wrote it:

```tsx
/** Somebody asking for a place at a workshop. */
export const SignupForm = ({ onSubmit, submitLabel = "Submit", onCancel }: SignupFormProps) => {
  const form = useSignupForm();

  return (
    <Box component="form" noValidate onSubmit={form.handleSubmit(onSubmit)}>
      <Stack spacing={2}>
        <TextControl path="name" label="Name" required />
        <TextControl path="email" label="Email" required type="email" />
        <ChoiceControl
          path="track"
          label="Track"
          options={[
            { value: "forms", label: "Forms" },
            { value: "servers", label: "Servers" },
            { value: "deployment", label: "Deployment" },
          ]}
          required
        />
        <NumberControl path="seats" label="Seats" required inputMode="numeric" />
        <DateControl path="arrivesOn" label="Arrives On" />
        <BooleanControl path="newsletter" label="Newsletter" />
        <TextControl path="notes" label="Notes" multiline />
        {form.error !== undefined ? <Alert severity="error">{form.error}</Alert> : null}
        <Stack direction="row" spacing={2}>
          <Button type="submit" variant="contained" disabled={form.submitting}>
            {submitLabel}
          </Button>
          {onCancel !== undefined ? (
            <Button type="button" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
        </Stack>
      </Stack>
    </Box>
  );
};
```

The fields are in the schema's order. Each rule of the schema is a line of `schema.ts`,
with a message for the person filling in the form:

```ts
export const signupSchema = z.object({
  name: z.string().min(1, "Required").max(80, "Must be at most 80 characters"),
  email: z.email("Enter a valid email address").max(254, "Must be at most 254 characters"),
  track: z.enum(["forms", "servers", "deployment"], "Select an option"),
  seats: z
    .number("Enter a number")
    .int("Must be a whole number")
    .min(1, "Must be at least 1")
    .max(4, "Must be at most 4"),
  arrivesOn: z.iso.date("Enter a date").optional(),
  newsletter: z.boolean().optional(),
  notes: z.string().max(500, "Must be at most 500 characters").optional(),
});
```

[See it work](/formationjs/see-it-work/) shows this form running, with the files beside it.

### The files

| File                    | What it is for                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `schema.ts`             | the Zod validator (see below)                                                       |
| `store.ts` or `form.ts` | the state, and one hook per kind of control (`store.ts` for zustand)                |
| `controls.tsx`          | the UI library's controls, bound to those hooks                                     |
| `<Name>Form.tsx`        | the form: a section for each nested object, a component per list, the submit button |
| `index.ts`              | what the folder exports                                                             |

What `schema.ts` holds depends on what you gave. If you gave a Zod schema, it is
re-exported from your own module, so your refinements and messages keep working. If you
gave a JSON Schema or OpenAPI file, a Zod schema is generated from it, as above.

The files import nothing of formation's, so your app runs without it. They are source in
your repository, to read and to commit. A later run writes them again from the schema, and
stops if you have edited one. So code of your own goes in a file beside them, and
[When the schema changes](#when-the-schema-changes) says what to do if you have edited one
already.

Some things the files do for you:

- **Typed paths.** A hook given a path the schema does not have does not compile.
- **One field re-renders at a time.** Each control subscribes to its own value.
- **Honest blanks.** A required number starts empty, not at `0`. A cleared optional field
  goes back to `undefined`, a cleared nullable one to `null`.
- **Nothing dropped.** Some fields get no control: a record, a tuple, a file, or a `$ref`
  to another file. Such a field stays in the state and the schema. A `TODO(formation)`
  comment marks its place in the component, and the run names it. Drawing it is yours to
  do.

What is left for you to write:

- **What happens to the values.** The form calls your `onSubmit` and sends nothing itself.
- **A control for a field formation could not draw**, if the schema has one.
- **Tests of the form.** None are written ([Not built yet](#not-built-yet)).

Where the form folder goes is `--out` (default `./src/components/forms`), and its name is
`--name` (`--name Profile` gives `ProfileForm`).

## Choosing a stack

A [stack](/formationjs/reference/glossary/#stack) is the set of libraries the code is
written for. For a form, two flags are required. `--state` is what holds the form's values,
and `--ui` is what draws the controls. They are independent: any state library goes with
any UI library, and the form component reads the same whichever you pick.

| `--state`         | What it writes                                                 | Your app installs                             |
| ----------------- | -------------------------------------------------------------- | --------------------------------------------- |
| `zustand`         | a whole zustand store in `store.ts`, and no form library       | `zustand` 5                                   |
| `formstand`       | a formstand form in `form.ts`, with hooks over formstand's own | `formstand` and `zustand` 5; needs React 19   |
| `react-hook-form` | a form made with `createFormControl` in `form.ts`              | `react-hook-form` 7 and `@hookform/resolvers` |
| `tanstack-form`   | a TanStack Form `FormApi` in `form.ts`                         | `@tanstack/react-form` 1                      |

[formstand](https://scrumrot.github.io/formstand/) is a form library for React 19 that
keeps its state in zustand. The state file is the long one. For the signup form above it
is 500 to 660 lines under each of the four, comments included.

| `--ui`   | What draws the controls                                                |
| -------- | ---------------------------------------------------------------------- |
| `mui`    | `@mui/material` 9, which your app installs and themes. Same as `mui@9` |
| `mui@7`  | `@mui/material` 7                                                      |
| `shadcn` | the shadcn/ui components already copied into your app (see below)      |

Every app also needs `react` and `zod` 4.

With `shadcn`, this command copies no components in. It imports them from the alias in your
`components.json` (`@/components/ui` unless it says otherwise), and after the run it lists
the components the form uses and the command for any you lack:

```text
Uses these shadcn/ui components: alert button field input select switch textarea
Add any your project lacks: npx shadcn@latest add alert button field input select switch textarea
```

Formik, React Final Form, Mantine and Vuetify are
[planned](/formationjs/reference/glossary/#planned): formation knows the name and has not
built it. Asking for one is refused, and nothing is written:

```text
error state library "formik" is on the roadmap but not implemented yet. [stack/incompatible]
```

`npx formation describe` prints every choice and whether it is built, as JSON.
[Stacks](/formationjs/reference/stacks/) has the same list as a table.

## Using the form

```tsx
import { SignupForm } from "./components/forms/SignupForm";

<SignupForm onSubmit={async (data) => api.save(data)} />;
```

`onSubmit` is called only with values that passed validation, typed as the schema's
output: a number is a number, not the text somebody typed. While the promise it returns is
pending, the submit button is disabled.

**Errors from the server.** `onSubmit` may return what the server found wrong, as a list of
`{ path, message }` with dotted paths (`lines.0.sku`). The form shows each message beside
its field, until that field is edited. A message about a field the form draws no control
for is shown as the form's own error, with its path, and is never dropped.

```tsx
<SignupForm
  onSubmit={async (data) => {
    const reply = await api.signUp(data);

    if (!reply.ok) return reply.issues;
  }}
/>
```

**When `onSubmit` throws**, the form shows nothing, and the error goes to the console. To
say something under the form, catch the error and return one message with the path `""`:

```tsx
<SignupForm
  onSubmit={async (data) => {
    try {
      await api.save(data);
    } catch {
      return [{ path: "", message: "Could not save. Try again." }];
    }
  }}
/>
```

**One form for each module.** The form's state is made once, when its module loads, and
not inside the component. Two things follow. `useSignupForm()` called in your component
and the `<SignupForm>` you draw are the same form, so nothing is passed between them. And
the state outlives the component: what somebody typed is still there when the form is
drawn again, until you call `reset()`.

**Emptying the form after a save.** From 0.7.0 `onSubmit` is handed a second argument, a
function that says whether the form still holds what was sent. Ask it before you empty the
form, because somebody may have typed on while the save was out:

```tsx
const form = useSignupForm();

<SignupForm
  onSubmit={async (data, still) => {
    await api.save(data);

    if (still()) form.reset();
  }}
/>;
```

A bare `form.reset()` there would wipe what was typed since. A number somebody has begun
and not finished (`3e`, a lone `-`) counts as typed. What `onSubmit` returns after the
form was reset is about values the form no longer holds, and is not shown.

**Editing a record.** Every form folder exports `<name>ValuesFrom`, and the form's hook
has a `reset` that takes what it returns. Here a button opens the form on a record, and a
save closes it again:

```tsx
import { useState } from "react";
import {
  SignupForm,
  type SignupStored,
  signupValuesFrom,
  useSignupForm,
} from "./components/forms/SignupForm";

export type EditSignupProps = Readonly<{
  record: SignupStored;
  onSave: (data: unknown) => Promise<void>;
}>;

export const EditSignup = ({ record, onSave }: EditSignupProps) => {
  const form = useSignupForm();
  const [open, setOpen] = useState(false);

  const edit = () => {
    form.reset(signupValuesFrom(record));
    setOpen(true);
  };

  return open ? (
    <SignupForm
      onSubmit={async (data) => {
        await onSave(data);
        setOpen(false);
      }}
      submitLabel="Save"
      onCancel={() => setOpen(false)}
    />
  ) : (
    <button type="button" onClick={edit}>
      Edit
    </button>
  );
};
```

You can pass the record as your server sent it, as JSON. Where the form holds a date as a
`Date`, the text is read back into one. A field the record lacks opens blank, not at the
schema's default. What the form has no field for, such as an id, is left behind. `reset()`
with nothing gives a blank form again.

The form closes only when `onSave` has finished without throwing. To show what the server
found wrong, return its issues from `onSubmit` as above, and call `setOpen(false)` only
when there are none.

**Other props.** `submitLabel` changes the button's text (default `Submit`). Hand the form
`onCancel` and it draws a Cancel button beside it, for a form in a dialog. Cancel calls
your function and does not reset the form.

## Changing what the form draws

Change the schema, or write a component beside the generated ones. Do not edit a generated
file for this: the next run would stop at it.

- **The order of the fields** is the order of the schema's properties.
- **A label** is the property's `title`, and the helper text under a control is its
  `description`. [Writing a schema](/formationjs/guides/schemas/) has the whole table.
- **The look** is your own: your MUI theme, or the shadcn/ui components in your app.
- **A control of your own** uses the same hooks the generated controls do. There is one
  for each kind of control the form has (`useSignupText`, `useSignupNumber` and so on), in
  `store.ts` or `form.ts`:

```tsx
import { useSignupText } from "./components/forms/SignupForm/store";

export const NameInput = () => {
  const field = useSignupText("name");

  return (
    <label>
      Name
      <input
        name={field.name}
        value={field.value}
        onChange={(event) => field.setValue(event.target.value)}
        onBlur={field.onBlur}
      />
      {field.error !== undefined ? <span role="alert">{field.error}</span> : null}
    </label>
  );
};
```

A form of your own can mix such controls with the generated ones from `controls.tsx`. Its
`<form>` takes `useSignupForm().handleSubmit(onSubmit)` as its `onSubmit`, as the
generated component above does.

In a project, [`layout`](/formationjs/reference/glossary/#layout) in the config file puts
a form's fields in sections and columns with no file edited.
[Projects](/formationjs/guides/projects/) has it.

## A form that posts to generated routes

formation can also write the server side of one kind of record: its table, its routes and
a typed [client](/formationjs/reference/glossary/#client) that calls them. It calls all
of that a [resource](/formationjs/reference/glossary/#resource). If your form posts to
routes like those, generate the form with them:

```bash
npx formation resource schemas/signup.json --api hono --db postgres --client fetch --state zustand --ui mui
```

That form has no control for a field the server owns, such as a key it makes or a
`readOnly` timestamp. It is checked by the routes' own validator, so the form and the
routes cannot disagree. [Resources](/formationjs/guides/resources/) has the rest.

The client's `invalid` answer already carries its issues as `{ path, message }`, so they
can be returned as they are:

```tsx
import { createSignupClient } from "./server/signups/client";
import { SignupForm } from "./server/signups/SignupForm";

const client = createSignupClient({ url: "/signups" });

<SignupForm
  onSubmit={async (data) => {
    const reply = await client.create(data);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>;
```

`url` is where your server mounts the routes.

### `outcome.ts`: every answer, not only `invalid`

That snippet shows one answer of several. The client may also say that the caller is not
signed in, that the record was changed by somebody else, or that the server could not be
reached, and the form should say so.

From 0.7.0, a project has that written for it. A project is an app with a
[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json) that
lists its schemas, such as one made by `npx create-formation`. There, each resource that
has a form and a client also has `outcome.ts`. Its one function takes what the client
answered and returns what `onSubmit` returns. In a project made from the `fullstack`
template, the first one is `src/resources/tasks/outcome.ts`:

```tsx
import { createTaskClient } from "./resources/tasks/client";
import { TaskForm } from "./resources/tasks/TaskForm";
import { taskOutcome } from "./resources/tasks/outcome";

const client = createTaskClient({ url: "/api/tasks" });

<TaskForm onSubmit={async (data) => taskOutcome(await client.create(data))} />;
```

- A saved record returns nothing, and the form shows no error.
- What the server found wrong with a field goes beside that field.
- Every other answer is one sentence under the form, in the words the resource's own
  generated pages use: "The server could not be reached. Check your connection and try
  again."

A second argument replaces the sentence for one kind of answer:

```tsx
taskOutcome(await client.create(data), {
  unreachable: "You are offline. The task is not saved yet.",
});
```

The kinds are the ones that resource's client can answer, so a kind the client does not
have does not compile. To use the saved record, read the reply before you hand it over: it
is `reply.record` where `reply.kind` is `"created"` or `"replaced"`.

`formation resource` run by itself, outside a project, writes no `outcome.ts`. There the
check for `invalid` above is yours to write.

### A form that is given a value

Sometimes the screen already knows a value the schema asks for. A message belongs to a
thread, and the screen that writes one knows which thread. The form should not ask for the
thread's id.

From 0.7.0, a project says so in `formation.config.json`, with `given` under the
resource's `layout`:

```json
{
  "schema": "schemas/message.json",
  "layout": { "given": ["threadId"] }
}
```

After `npx formation sync`, which writes the generated code again from the config, the
form draws no control for `threadId` and takes it as a required prop, typed from the
schema:

```tsx
<MessageForm
  given={{ threadId }}
  onSubmit={async (data) => messageOutcome(await client.create(data))}
/>
```

- **The given values are checked and sent** with what is typed. `data` holds `threadId`.
- **An error about a given field** has no control to stand beside. It is shown as the
  form's own error, named by the field's label.
- **The resource's list page loses its New and Import buttons**, and the run says so. A
  page of the whole list knows no one thread, so it has no value to give. Edit stays,
  because the record has the value. Draw the form for a new record on a screen of your own.
- **A field is given or drawn, not both.** A name in `given` cannot also be in a section
  of the layout's `form`. A given field has to be a top-level field that a client writes:
  one the server fills is refused.

From 0.8.0 a project gives a form one field by itself: a
[state with moves](/formationjs/guides/schemas/#a-field-that-is-a-records-state), where the
page for one record makes the moves. The list's page passes the value for you, and keeps
its New button. A screen of your own that draws such a form has to pass it in `given`. A
form made by `formation generate` alone still has a control for the state, and offers every
word.

**When the given value changes**, the form keeps what somebody typed and sends it with the
new value. A screen that draws one form for one thread after another usually wants the
other behaviour, and asks for it with `startsAgain`. What was typed is then gone each time
the form is drawn and each time `given` holds something else:

```tsx
<MessageForm
  given={{ threadId }}
  startsAgain
  onSubmit={async (data) => messageOutcome(await client.create(data))}
/>
```

The same values in a new object do not count as something else, so `given={{ threadId }}`
written inline is safe.

## When the schema changes

Run the same command again. formation records a hash of each file it wrote in
`.formation/manifest.json`, and on the next run:

- a file nobody edited is written again;
- if any file was edited since formation wrote it, the whole run is refused and nothing is
  written. An edited file that already holds exactly what this run would write is the
  exception: it stops nothing.

```text
Refusing to overwrite a file changed since formation wrote it:
  src/components/forms/SignupForm/controls.tsx
Nothing was written. Run it again with --diff to see the lines that would be lost. --force replaces the file and discards them. Code of your own goes in a file beside a generated one.
```

`--force` throws your edits to those files away. Before you use it, see what they are. Run
the same command with `--diff`, which writes nothing:

```text
Refusing to overwrite a file changed since formation wrote it:
  src/components/forms/SignupForm/controls.tsx
    @@ -206,3 +206,4 @@
         />
       );
     };
    +// mine
    This file draws a screen. What it draws follows from the schema and the flags the
    command was given, and a part of your own goes in a component beside it.
Nothing was written. --force replaces the file and discards these lines.
```

A line that begins `+` is yours. To keep it, move it into a file of your own beside the
form's folder, then run with `--force`.
[When you have edited a generated file](/formationjs/guides/projects/#when-you-have-edited-a-generated-file)
is the full answer.

`--dry-run` runs everything, says what it would write, and writes nothing. Commit
`.formation/manifest.json`, so the rule holds for your teammates too.

Files are formatted with your project's own Prettier configuration, so your formatter
leaves them as they were. It is found as Prettier finds it, beside the file or in a folder
above, and one that is a module (`prettier.config.mjs`) is run. Two runs in one directory
take turns: a second waits up to ten
seconds for the first, then fails and says which run is in the way.

## Not built yet

Each of these is planned. Asking for one is refused by name, and nothing is written.

- **Tests for the form.** `--tests` takes a list of test runners (`vitest`, `jest`), and in
  version 0.8.0 neither is built:

  ```text
  error test runner "vitest" is on the roadmap but not implemented yet. [stack/incompatible]
  ```

  Playwright runs a whole app, so it is asked for where a project is created
  ([Projects](/formationjs/guides/projects/#running-it)).

- **Other frameworks.** `--framework` takes `react` only. Vue, Svelte, Solid, Preact,
  Angular and Lit are planned.
- **JavaScript output.** `--syntax` takes `ts` only.
