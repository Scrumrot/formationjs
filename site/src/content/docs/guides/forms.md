---
title: Forms
description: Generate a typed React form from a schema with formation generate, choose what holds its state and what draws it, and use it in a component.
sidebar:
  order: 2
---

`formation generate` writes a React form from a schema. After this page you can choose a
stack for it, know what each file it writes is for, wire it to a server, and run it again
when the schema changes.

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

[See it work](/formationjs/see-it-work/) shows this form running, with the files beside it.

## Choosing a stack

Two flags are required. `--state` is what holds the form's values, and `--ui` is what draws
the controls. They are independent: any state library goes with any UI library, and the
form component reads the same whichever you pick.

| `--state`         | What it writes                                                     | Your app installs                             |
| ----------------- | ------------------------------------------------------------------ | --------------------------------------------- |
| `zustand`         | a whole zustand store in `store.ts`, about 150 lines yours to read | `zustand` 5                                   |
| `formstand`       | a formstand form in `form.ts`, with its hooks wrapped              | `formstand` and `zustand` 5; needs React 19   |
| `react-hook-form` | a form made with `createFormControl` in `form.ts`                  | `react-hook-form` 7 and `@hookform/resolvers` |
| `tanstack-form`   | a TanStack Form `FormApi` in `form.ts`                             | `@tanstack/react-form` 1                      |

| `--ui`   | What draws the controls                                                |
| -------- | ---------------------------------------------------------------------- |
| `mui`    | `@mui/material` 9, which your app installs and themes. Same as `mui@9` |
| `mui@7`  | `@mui/material` 7                                                      |
| `shadcn` | the shadcn/ui components already copied into your app (see below)      |

Every app also needs `react` and `zod` 4.

With `shadcn`, formation copies no components in. It imports them from the alias in your
`components.json` (`@/components/ui` unless it says otherwise), and after the run it lists
the components the form uses and the command for any you lack:

```text
Uses these shadcn/ui components: alert button field input select switch textarea
Add any your project lacks: npx shadcn@latest add alert button field input select switch textarea
```

Other values are listed by `formation describe` as planned (Formik, React Final Form,
Mantine, Vuetify) and refused by name. See [Stacks](/formationjs/reference/stacks/).

## The files

| File                    | What it is for                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------- |
| `schema.ts`             | the Zod validator: your own schema re-exported, or one generated from a document    |
| `store.ts` or `form.ts` | the state, and one hook per kind of control (`store.ts` for zustand)                |
| `controls.tsx`          | the UI library's controls, bound to those hooks                                     |
| `<Name>Form.tsx`        | the form: a section for each nested object, a component per list, the submit button |
| `index.ts`              | what the folder exports                                                             |

The files import nothing of formation's: they are yours, and run without it. Some things
they do for you:

- **Typed paths.** A hook given a path the schema does not have does not compile.
- **One field re-renders at a time.** Each control subscribes to its own value.
- **Honest blanks.** A required number starts empty, not at `0`. A cleared optional field
  goes back to `undefined`, a cleared nullable one to `null`.
- **Nothing dropped.** A field with no control (a record, a tuple, a file, an external
  `$ref`) stays in the state and the schema, leaves a `TODO` in the component, and is
  reported when the run ends.

Where the form folder goes is `--out` (default `./src/components/forms`), and its name is
`--name` (`--name Profile` gives `ProfileForm`).

## Using the form

```tsx
import { SignupForm } from "./components/forms/SignupForm";

<SignupForm onSubmit={async (data) => api.save(data)} />;
```

`onSubmit` is called only with values that passed validation, typed as the schema's
output: a number is a number, not the text somebody typed.

**Errors from the server.** `onSubmit` may return what the server found wrong, as a list of
`{ path, message }` with dotted paths (`lines.0.sku`). The form shows each message beside
its field. A message about a field the form draws no control for is shown as the form's own
error, with its path, and is never dropped. A client that formation generated already
answers in that shape:

```tsx
<OrderForm
  onSubmit={async (data) => {
    const reply = await orders.create(data);

    if (reply.kind === "invalid") return reply.issues;
  }}
/>
```

**Editing a record.** Every form folder exports `<name>ValuesFrom`, and the form's hook has a
`reset` that takes what it returns:

```tsx
const form = useOrderForm();

form.reset(orderValuesFrom(record));
```

The record may be one fresh off the wire, where dates are text. A field the record lacks
opens blank, not at the schema's default. `reset()` with nothing gives a blank form again.

**Other props.** `submitLabel` changes the button's text (default `Submit`). Hand the form
`onCancel` and it draws a Cancel button beside it, for a form in a dialog.

## A form that posts to generated routes

If the form sends what it holds to routes formation wrote, generate it with the resource
instead (`formation resource --state <id> --ui <id>`). That form has no control for a field
the server owns, such as a key it makes or a `readOnly` timestamp, and it is checked by the
routes' own validator, so the two cannot disagree.
[Resources](/formationjs/guides/resources/) has the rest.

## `--tests`

`--tests` takes a list of test runners, and in version 0.5.0 every runner it lists
(`vitest`, `jest`, `playwright`) is planned and not built. Asking for one is refused:

```text
test runner "vitest" is on the roadmap but not implemented yet.
```

## When the schema changes

Run the same command again. formation records a hash of each file it wrote in
`.formation/manifest.json`, and on the next run:

- a file nobody edited is written again;
- if any file was edited since formation wrote it, and would change, the whole run is
  refused and nothing is written:

```text
Refusing to overwrite a file changed since formation wrote it:
  src/components/forms/SignupForm/controls.tsx
Nothing was written. Re-run with --force to replace it.
```

`--force` overwrites those edits. `--dry-run` runs everything, says what it would write,
and writes nothing. Commit `.formation/manifest.json`, so the rule holds for your
teammates too.

Files are formatted with your project's own Prettier configuration, so your formatter
leaves them as they were. Two runs in one directory take turns: a second waits up to ten
seconds for the first, then fails and says which run is in the way.

## Only React and TypeScript, for now

`--framework` takes `react` and `--syntax` takes `ts`. Vue, Svelte, Solid, Preact, Angular
and Lit, and JavaScript output, are listed as planned.
