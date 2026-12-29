---
title: Writing a schema
description: What to write in a schema to get the form, the table and the routes you want, and what formation refuses or warns about.
sidebar:
  order: 1
---

A schema is the one thing you write. After this page you can write one in any of the three
languages formation reads, predict what each keyword turns into, and read what a run says
about it.

Two commands read a schema. `formation generate` writes a form. `formation resource` writes
the server side of one kind of record, which formation calls a
[resource](/formationjs/reference/glossary/#resource): a table, the routes over it and a
client that calls them. What this page says about forms holds for both commands. The parts
about tables, routes and keys are only for a resource, and say so.

## The three inputs

formation reads JSON Schema, an OpenAPI document or a Zod module. It tells which from the
file's extension:

| File                                         | Read as                              |
| -------------------------------------------- | ------------------------------------ |
| `.json`, `.yaml`                             | a JSON Schema or an OpenAPI document |
| `.ts`, `.js`, `.mts`, `.cts`, `.mjs`, `.cjs` | a module that exports a Zod schema   |
| anything else                                | say which with `--schema`            |

```bash
npx formation generate ./schemas/profile.ts --state zustand --ui mui
npx formation generate ./api/order.json --state zustand --ui mui
npx formation generate ./api/openapi.yaml --state zustand --ui mui --select NewPet
```

- **A document with several schemas** (an OpenAPI document, say) needs `--select`. It takes
  a schema's name, or the schema's path inside the document written as a
  [JSON pointer](/formationjs/reference/glossary/#json-pointer)
  (`#/components/schemas/NewPet`).
- **A Zod module** with several exports needs `--export <name>`. Left out, formation takes
  the default export, or else the only schema. The module is run with your project's own
  `zod` (version 4), so `zod` has to be installed there.
- **`--schema`** is `zod`, `json-schema` or `openapi`, for a file whose extension does not
  say. TypeBox, Valibot, ArkType and Yup are planned: formation knows the names, has not
  built them, and refuses them.

For one form these flags are all you need. A whole project keeps the same three in its
[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json), the
file that lists its schemas, as `library`, `select` and `export` on each one
([Configuration](/formationjs/reference/configuration/)).

### Zod schemas

A Zod schema is not copied. The generated `schema.ts` re-exports it from your module, so
refinements, transforms and custom messages keep working. A JSON Schema or OpenAPI input
gets a Zod schema generated for it, with messages written for the person filling in the
form.

A short one, whole:

```ts
import { z } from "zod";

export const profileSchema = z
  .object({
    name: z.string().min(1, "Tell us your name").meta({ title: "Full name" }),
    email: z.email(),
    password: z.string().min(8),
    confirm: z.string().meta({ format: "password" }),
    bio: z.string().max(500).optional().describe("Shown on your public page."),
    tier: z.enum(["free", "team"]),
    birthday: z.coerce.date().optional(),
  })
  .refine((value) => value.password === value.confirm, {
    path: ["confirm"],
    message: "Passwords do not match",
  });
```

What Zod has no method for goes in `.meta()`, under the JSON Schema keyword's own name:

| To get this                   | Write this in Zod                |
| ----------------------------- | -------------------------------- |
| a label                       | `.meta({ title: "Full name" })`  |
| helper text under the control | `.describe("...")`               |
| a text box of several lines   | `.meta({ format: "multiline" })` |
| a password input              | `.meta({ format: "password" })`  |

A rule across fields, such as the password and its confirmation above, is a refinement.
Its message is shown at the field its `path` names.

Two things to know about Zod in front of an API:

- **JSON carries a date as text.** A plain `z.date()` rejects every body that sends the
  field. Use `z.coerce.date()` to accept ISO text and hold a `Date`, or `z.iso.datetime()`
  or `z.iso.date()` to hold the text itself. The run warns `resource/not-json` about a
  plain `z.date()`.
- **Routes in Rust do not take Zod.** formation can write a resource's routes in
  TypeScript or in Rust (`--api axum`). A Zod schema can hold a rule as code, which
  generated Rust could not restate, so `--api axum` needs a JSON Schema or OpenAPI
  document.

## What each keyword becomes

The same schema can give a form or a table and its routes. This schema:

```json
{
  "title": "Probe",
  "type": "object",
  "required": ["name"],
  "properties": {
    "name": { "type": "string", "title": "Full name", "minLength": 1, "maxLength": 80 },
    "notes": { "type": "string", "format": "multiline" },
    "secret": { "type": "string", "format": "password" },
    "tier": { "type": "string", "enum": ["free", "team"] },
    "count": { "type": "integer", "minimum": 0 },
    "price": { "type": "number" },
    "due": { "type": "string", "format": "date" },
    "address": { "type": "object", "properties": { "street": { "type": "string" } } },
    "code": { "type": "string", "pattern": "^[A-Z]{3}$" }
  }
}
```

given to `npx formation generate probe.json --state zustand --ui mui` draws these fields,
in the schema's order:

```tsx
<TextControl path="name" label="Full name" required />
<TextControl path="notes" label="Notes" multiline />
<TextControl path="secret" label="Secret" type="password" />
<ChoiceControl
  path="tier"
  label="Tier"
  options={[
    { value: "free", label: "Free" },
    { value: "team", label: "Team" },
  ]}
  clearable
/>
<NumberControl path="count" label="Count" inputMode="numeric" />
<NumberControl path="price" label="Price" />
<DateControl path="due" label="Due" />
<Stack spacing={2}>
  <Typography variant="subtitle1" component="h3">
    Address
  </Typography>
  <TextControl path="address.street" label="Street" />
</Stack>
<TextControl path="code" label="Code" />
```

and given to `npx formation resource probe.json --api hono --db postgres` writes this
table (shortened):

```sql
create table "probes" (
  "id" uuid primary key default gen_random_uuid(),
  "name" text not null
    constraint "probes_name_min_length" check (char_length("name") >= 1)
    constraint "probes_name_max_length" check (char_length("name") <= 80),
  "notes" text,
  "secret" text,
  "tier" text
    constraint "probes_tier_in" check ("tier" in ('free', 'team')),
  "count" bigint
    constraint "probes_count_min" check ("count" >= 0),
  "price" double precision,
  "due" date,
  -- a nested object, stored as one document; the API validates what is inside
  "address" jsonb,
  -- not checked here, only by the API: its pattern
  "code" text
);
```

The run that wrote the table says two things about it. `address` is stored as one `jsonb`
column, which is how Postgres holds JSON (`resource/stored-as-document`). And the pattern
on `code` is checked by the API and not by the table (`resource/constraint-not-enforced`).
The schema had no key, so a uuid `id` was added.

The same rules, keyword by keyword. The last column is about the route that answers the
list of records, `GET /probes` here. A filter narrows that list by a value of the field, a
range narrows it to values from one to another, and a sort puts it in the field's order.

| In the schema                                  | In the form                                                                                                    | In the table                                | In the routes                                  |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| `"type": "string"`                             | a text input                                                                                                   | `text`                                      | a filter and a sort                            |
| `"format": "email"`                            | an email input                                                                                                 | `text`                                      | checked as an email address                    |
| `"format": "uuid"`                             | a text input, or a list to pick a record from where it [points at one](#a-field-that-points-at-another-record) | `uuid`                                      | a filter (from 0.7.0) and a sort               |
| `"format": "password"`                         | a password input                                                                                               | `text`                                      | not a filter, not a sort; no column in a list  |
| `"format": "multiline"`                        | a text box of several lines                                                                                    | `text`                                      | as any text                                    |
| `"format": "date"`                             | a date picker                                                                                                  | `date`                                      | a range (`due.from`, `due.to`), and a sort     |
| `"format": "date-time"`                        | a date and time input                                                                                          | `timestamptz`                               | a range, and a sort                            |
| `"type": "integer"`                            | a number input                                                                                                 | `bigint`, unless bounds make it fit in less | a filter, a range and a sort                   |
| `"type": "number"`                             | a number input                                                                                                 | `double precision`                          | a range and a sort, not a filter               |
| `"type": "boolean"`                            | a switch                                                                                                       | `boolean`                                   | a filter and a sort                            |
| `"enum"`                                       | a list to choose from                                                                                          | a `check ... in (...)` constraint           | a filter and a sort                            |
| `minLength`, `maxLength`, `minimum`, `maximum` | a message beside the field                                                                                     | a `check` constraint                        | a `422` with that message                      |
| `pattern`                                      | a message beside the field                                                                                     | nothing: a comment says so                  | a `422`                                        |
| `required`                                     | the field is marked required                                                                                   | `not null`                                  | a `422` when it is missing                     |
| an object                                      | a section of the form                                                                                          | one `jsonb` column                          | validated by the API                           |
| an array                                       | a list of rows to add and remove                                                                               | an array column, or `jsonb` for objects     | validated by the API                           |
| `title`                                        | the field's label                                                                                              |                                             |                                                |
| `description`                                  | helper text under the control                                                                                  |                                             |                                                |
| `"readOnly": true`                             | no control in a resource's form                                                                                |                                             | not accepted from a client                     |
| `default`                                      | the value the form starts at                                                                                   |                                             | filled in when a field is left out (see below) |

A list of records is narrowed and sorted only by top-level fields.

Two controls are chosen without a `format`. Text with a `maxLength` of 256 or more gets a
text box of several lines. A property whose name ends in `password`, `passphrase` or
`passwd` gets a password input.

**A uuid as a filter.** From 0.7.0 the list is narrowed by any top-level uuid field a
client sends, the record's own key apart. `GET /messages?threadId=<uuid>` answers the
messages that hold that uuid, which is how to ask for the records that point at one. Capital
and small letters are the same uuid. A value that is no uuid is a `422`.

**Labels for the options of a choice** come from `x-enumNames` beside `enum`, one for each
option in order:

```json
"tier": { "type": "string", "enum": ["free", "team"], "x-enumNames": ["Free forever", "For a team"] }
```

or from `oneOf` of `{ "const", "title" }`:

```json
"plan": {
  "oneOf": [
    { "const": "m", "title": "Monthly" },
    { "const": "y", "title": "Yearly" }
  ]
}
```

### A value that is one of several shapes

A payment is by card or by invoice, and each has fields of its own. One field, here
`kind`, says which:

```json
"payment": {
  "oneOf": [
    {
      "type": "object",
      "title": "Card",
      "required": ["kind", "last4"],
      "properties": { "kind": { "const": "card" }, "last4": { "type": "string" } }
    },
    {
      "type": "object",
      "title": "Invoice",
      "required": ["kind", "poNumber"],
      "properties": { "kind": { "const": "invoice" }, "poNumber": { "type": "string" } }
    }
  ],
  "discriminator": { "propertyName": "kind" }
}
```

That is a discriminated union: a choice between shapes, told apart by one field. In Zod it
is `z.discriminatedUnion("kind", [...])`. The form draws a picker for which shape, and
under it the fields of the shape chosen. Choosing another shape starts that one blank.

The `discriminator` line may be left out where every shape has the same field with a
different `const` in each, as `kind` is here. formation finds that field itself.

**A word or a list.** Some values are one word from a set, or else a list. Here `read` is
`"anyone"`, `"signed-in"`, or a list of role names:

```json
"read": {
  "anyOf": [
    { "enum": ["anyone", "signed-in"] },
    { "type": "array", "title": "Named roles", "minItems": 1, "items": { "type": "string" } }
  ]
}
```

No field says which of the two it is, and the value alone is enough to tell. From 0.3.0
the form draws this as a picker too. It offers "Anyone", "Signed In" and "Named roles", and
while "Named roles" is chosen the rows of the list stand under it. The array's `title` is
what the picker calls the list. Without a `title` it is "A list". The form sends
`"anyone"` or `["editor", "admin"]`, as the schema has it. In Zod that is
`z.union([z.enum(["anyone", "signed-in"]), z.array(z.string())])`.

**Any other choice that no field tells apart gets no control.** Say `contact` is text or a
list of text:

```json
"contact": { "anyOf": [{ "type": "string" }, { "type": "array", "items": { "type": "string" } }] }
```

formation draws a picker only for the two cases above. Free text beside a list, two lists,
or two objects with no field that tells them apart get none. The run warns about the field
(`schema/unsupported-node`). The field stays in the schema and the state, and a
`TODO(formation)` comment marks its place in the form. Drawing it is yours to do.

### A section that may be left out

Say `address` is not in `required`, and inside it `street` is:

```json
"address": {
  "type": "object",
  "required": ["street"],
  "properties": {
    "street": { "type": "string", "minLength": 1 },
    "city": { "type": "string" },
    "leaveAtDoor": { "type": "boolean" }
  }
}
```

- Leave the whole section blank, and the form submits with no `address`. Nobody is asked
  for a street.
- Fill in any of it, a city for one, and `street` is required.
- A switch that is off does not count as filled in.

A list follows the same rule in one case. A list that may be left out and needs at least
one row (`minItems`) is left out while it has no rows. Any other list is sent empty.

If your form was generated by 0.1.0, it does not do this. It checks a blank section as it
stands, so a required field in an optional section is required of everybody. 0.2.0 fixed
that. Generate the form again to take the fix.

## Keys, stamps and values the server sets

This section is for a resource. A form by itself has no key and no server.

| To get this                                  | Write this                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| a uuid key the server makes                  | nothing: with no `id` and no `--key`, a uuid `id` is added                                                            |
| a key of your own (a SKU, a slug)            | a required field that is not read-only, and `--key sku` (or `"key": "sku"` in the config)                             |
| a key the server makes from a field you name | `--key` with the name of a field that is read-only or optional. Text gets a uuid, a whole number gets the next number |
| a timestamp the server stamps                | a read-only date-time named `createdAt` or `updatedAt`                                                                |
| a value the server sets itself               | `"readOnly": true` and a `default`, not in `required`                                                                 |
| who created the record, set by the server    | `"x-formation-caller": "creator"` on required, read-only text, in a project (below)                                   |
| a default when a field is left out           | `default` on a field that is not required                                                                             |
| example records for tests                    | `examples` on a property or on the schema                                                                             |
| a field that holds another record's key      | `"x-formation-references": "Customer"` on the property, in a project (below)                                          |
| a state, and which word may follow which     | `"x-formation-moves"` on a choice with a `default` (below)                                                            |

In Zod, `.readonly()` is `"readOnly": true`, and `.default("open").readonly()` is a value
the server sets.

Naming a field with `--key` that the schema does not have is an error, `--key id` included.
A key the server makes as a uuid cannot carry a rule a uuid does not meet (a short
`maxLength`, a pattern, an email format): that is refused with `resource/key-unusable`.

One kind of field needs your code. Say every document must have a `department`, and a
client may not send it: the field is read-only and required. It is not the key or a
timestamp, and it has no default, so formation cannot know its value. The run warns
`resource/managed-unfilled`. The generated code that reads and writes the records (the
[repository](/formationjs/reference/glossary/#repository)) then asks you for a function
named `managed` that returns the value. [Resources](/formationjs/guides/resources/) says
where it goes.

## A field that points at another record

An order has a customer. Say so on the field that holds the customer's key:

```json
"customerId": {
  "type": "string",
  "format": "uuid",
  "x-formation-references": "Customer"
}
```

In Zod the same key goes in `.meta()`:

```ts
customerId: z.uuid().meta({ "x-formation-references": "Customer" }),
```

The value is the other resource's name, as its schema is named. Its schema's title does
too, also where the resource is named without the title's last word: a schema titled
`Order Schema` is the resource `Order`, and a field may point at it by either (from 0.8.1).
It is read in a project,
where `formation.config.json` lists both schemas, and the field is held to three things:

- the project has a resource of that name;
- the field holds what that resource's key is: a uuid, a whole number or text;
- the field is one of the record's own, at the top of the schema, and is not its key.

A field that may be null or left out points at nothing when it is. A record may point at
another of its own kind (a member's mentor), and two resources may point at each other.

In a project's form, the field is a combobox that picks the record, from 0.6.0. With up to
200 records it narrows them in the browser as somebody types. With more than 200 it asks
the server as somebody types, if the other record's label is text. If that label is a
number or a choice, or there is none, the person types the key instead. The list page
narrows its list by the same combobox, from 0.8.0.

What follows from it, the foreign key and what the routes then answer, is in
[Resources](/formationjs/guides/resources/#one-record-that-points-at-another).

## A field that says who created the record

A message has an author, and a client must not be the one to say who that is. From 0.7.0
the server can write it. Mark a required, read-only text field:

```json
"author": {
  "type": "string",
  "readOnly": true,
  "x-formation-caller": "creator"
}
```

In Zod:

```ts
author: z.string().readonly().meta({ "x-formation-caller": "creator" }),
```

When a record is created, the server writes the caller's subject into the field, whatever
the body says. The [subject](/formationjs/reference/glossary/#subject) is what the sign-in
calls the caller. With tokens it is the token's `sub` claim, which can be an id and not a
person's name. With certificates it is the subject written in the certificate, whole.
Nothing changes the field after that, and no code of yours fills it. `"creator"` is the
only word the keyword takes.

The keyword is read in a project, and it is held to these:

- the field is at the top of the schema, is in `required`, is read-only, and is not the
  record's key;
- the field is text with no rule of its own (no `format`, no `pattern`, no `minLength` over
  1, no `maxLength` under 512), because a subject can be any text of up to 512 characters;
- the project asks who is calling: `"auth"` under `"server"` in `formation.config.json` is
  set, and is not `"none"`;
- the project's API is in TypeScript. With `"api": "axum"` the run refuses the keyword;
- creating a record is not open to `"anyone"`, who has no subject to write.

Anything else is refused with `resource/caller-unusable`, and the message says which.

The field is what a rule about records usually names. In `formation.config.json`,
[`records`](/formationjs/reference/glossary/#records) says which records a caller may see
and change. This lets every signed-in caller read every message, and only its author change one:

```json
{
  "schema": "schemas/message.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "all", "write": "author" }
}
```

[Signing in](/formationjs/guides/signing-in/) has the rules.

## A field that is a record's state

An expense is a draft, then submitted, then approved or rejected. From 0.8.0 the schema can
say which word may follow which, and the server holds every write to it. Mark a choice that
has a default:

```json
"status": {
  "type": "string",
  "enum": ["draft", "submitted", "approved", "rejected"],
  "default": "draft",
  "x-formation-moves": {
    "draft": ["submitted"],
    "submitted": ["approved", "rejected"],
    "rejected": ["draft"]
  }
}
```

In Zod it is the same key in `.meta()`, on an enum with a `.default()`.

- **Each key is a word of the field,** and its list is the words that may follow it. A word
  with no entry has no move out of it: `approved` here. Staying on a word is always allowed
  and is never listed.
- **The default is the word a record starts as.** A create that names another word is
  refused.
- **In the app,** the page for one record has a button for each word that may come next
  ([Resources in the browser](/formationjs/guides/resources-in-the-browser/#moving-a-records-state)).

What the routes answer is in
[Resources](/formationjs/guides/resources/#a-records-state). Who may make a move is said in
the project's config
([Signing in](/formationjs/guides/signing-in/#who-may-make-a-move)).

The field is held to these, and refused with `resource/moves-unusable` otherwise:

- it is at the top of the schema, and is text with a closed set of words;
- its default is one of those words, and it may not be null;
- it is not read-only, and is not filled with who is calling;
- every key and every listed word is one of the field's, and no word lists itself or lists
  one twice. From 0.8.1 that is asked of a key whose list is empty too (`"aproved": []`),
  which was dropped without a word;
- it is the only such field of the resource.

The moves hold that one field and nothing else of the record. `approved` does not close a
record: whoever may update it may still change its other fields.

## formation's own keywords

`x-formation-` is formation's own namespace, and it has three keywords:
`x-formation-references`, `x-formation-caller` and `x-formation-moves` (from 0.8.0). A key
in that namespace that formation does not have stops the run. If formation passed over a
misspelt keyword, you would believe a rule was kept when it was not. Any other `x-` key in
your schema is yours and is left alone.

## What is refused, and why

A refused run writes nothing. The message names the place and says what to do.

Any run, a form included:

- **`schema/unreadable`**: the file could not be read or parsed, a Zod module could not be
  loaded, or `--select` or `--export` found nothing. A file saved as UTF-16 is refused here,
  with the way to save it as UTF-8.
- **`schema/keyword-unknown`**: a key starting `x-formation-` that formation does not
  have. The message lists the ones it has.
- **`schema/keyword-unusable`**: one of the three keywords, used where it cannot be. It is
  on something that is not a field, or it holds a value it does not take.
  `x-formation-references` takes a resource's name, `x-formation-caller` takes
  `"creator"`, and `x-formation-moves` takes an object whose values are lists of words.
- **`schema/hidden-character`**: a name holds a character that cannot be seen or cannot be
  told from a space (a zero-width space, a direction mark, a no-break space). Names become
  code, and such a character makes a name that is not the one a reviewer reads. Retype the
  name. If your language needs the character, give the property a plain name and put the
  text in its `title`.
- **`schema/look-alike`**: two names side by side read as one (`name` beside the same word
  with a full-width n). Rename one.

Only when a table and routes are written:

- **`resource/no-fields`**: the schema has no properties. A resource needs at least one.
- **`resource/key-unusable`**: the key cannot identify a record. It is missing, it is not
  text or a whole number, it may be null, or the server would make it and its own rules
  exclude a uuid.
- **`resource/reference-unusable`**: a field points at a resource the project does not
  have, does not hold what that resource's key is, is the record's own key, or is inside a
  nested value. Or the schema was read alone, by `formation resource`, where there are no
  other resources to point at.
- **`resource/caller-unusable`**: a field marked `"x-formation-caller": "creator"` cannot
  be filled. The four things it is held to are listed
  [above](#a-field-that-says-who-created-the-record). A schema read alone, by
  `formation resource`, is refused here too: nothing there asks who is calling.
- **`resource/moves-unusable`**: a field with `"x-formation-moves"` cannot be a state. What
  it is held to is listed [above](#a-field-that-is-a-records-state).
- **`resource/name-reserved`**: the resource's name is one the generated code already uses
  (`Record`, `Response`, `Promise`, `Date`, `Row` and others). Pass another `--name`.
- **`resource/plural-unusable`**: the plural has no letter from a to z and no digit, and
  the folder and the path are made of those. Pass a `--plural` that has some.

## What is warned about

A warning does not stop the run. The run prints each of these on a line that begins `warn`
or `info`, with its code at the end. Each one is worth reading.

Any run, a form included:

- **`schema/blank-allowed`**: a required text accepts an empty string, because the schema
  sets no `minLength`. It is not said of a field with `x-formation-references` (from
  0.8.0), since no record has an empty key.
- **`schema/dialect-approximated`**: formation does not read this rule, so no generated
  code checks it. A value that breaks the rule is accepted. Among the keywords that are
  not read: `uniqueItems`, `not`, `if`/`then`/`else`, `minProperties` and
  `patternProperties`.
- **`schema/unsupported-node`**, **`schema/ref-unresolved`**: a field formation could not
  read, such as a recursive `$ref` or a `$ref` to another file. The field is kept in the
  schema and the state, and left as a `TODO(formation)` comment in the form. A resource
  stores it as `jsonb`. Nothing is dropped silently.
- **`schema/text-escaped`**: a value or a label holds characters that cannot be seen. It
  is kept exactly, and written into the code as escapes so a reviewer can see them.

Only when a table and routes are written:

- **`resource/default-ignored`**: a default its own field refuses (one below the
  `minimum`, outside the `enum`, of another type). No layer applies it.
- **`resource/stored-as-document`**: a nested object or a list of objects is one `jsonb`
  column. Decide whether that is right before the table ships.
- **`resource/constraint-not-enforced`**: a rule the API checks and the table does not.
- **`resource/column-name-shared`**: two fields that fold to one column name
  (`displayName` and `display_name`). Each gets a column named with a fingerprint, eight
  characters made from the field's own name (`display_name_d0016656`), so the two stay
  apart.

Search the generated code for `TODO(formation)` to find what is left for you.

## What is not here yet

- **A search by a label that is not text.** A form finds the record a field points at by
  its label, and past 200 records only a label of text can be searched. Where the label is
  a number or a choice, or there is none, the person types the key.
- **Three shapes of table.** A record deleted along with the one it points at. A list of
  keys held in a table between two resources. A nested object split into a table of its
  own.
- **Rules about whose record it is, in Rust.** A TypeScript project has them from 0.7.0,
  as `records` in its config
  ([above](#a-field-that-says-who-created-the-record)). A project whose API is `axum` is
  refused if it states `records` or marks a field `x-formation-caller`.
- **A state in Rust.** A resource whose schema has `x-formation-moves` is refused beside
  `"api": "axum"` (`emit/capability-unsupported`).
- **Two states in one resource,** or a rule that closes a whole record at some word.
- **A rule about records that names more than one field.** A rule names one field. There
  is no role that is given every record, and no "either of two fields".
