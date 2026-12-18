---
title: Writing a schema
description: What to write in a schema to get the form, the table and the routes you want, and what formation refuses or warns about.
sidebar:
  order: 1
---

A schema is the one thing you write. After this page you can write one in any of the three
languages formation reads, predict what each keyword turns into, and read what a run says
about it.

## The three inputs

formation reads JSON Schema, an OpenAPI document or a Zod module. It tells which from the
file's extension:

| File                                         | Read as                              |
| -------------------------------------------- | ------------------------------------ |
| `.json`, `.yaml`                             | a JSON Schema or an OpenAPI document |
| `.ts`, `.js`, `.mts`, `.cts`, `.mjs`, `.cjs` | a module that exports a Zod schema   |
| anything else                                | say which with `--schema`            |

```bash
formation generate ./schemas/profile.ts --state zustand --ui mui
formation generate ./api/order.json --state zustand --ui mui
formation generate ./api/openapi.yaml --state zustand --ui mui --select NewPet
```

- **A document with several schemas** (an OpenAPI document, say) needs `--select`, with a
  schema's name or a JSON pointer (`#/components/schemas/NewPet`).
- **A Zod module** with several exports needs `--export <name>`. Left out, formation takes
  the default export, or else the only schema. The module is run with your project's own
  `zod` (version 4), so `zod` has to be installed there.
- **`--schema`** is `zod`, `json-schema` or `openapi`, for a file whose extension does not
  say.

In a project's `formation.config.json` the same three are `library`, `select` and `export`
on a resource ([Configuration](/formationjs/reference/configuration/)).

A schema needs at least one property. One with none is refused (`resource/no-fields`).

### Zod schemas

A Zod schema is not copied. The generated `schema.ts` re-exports it from your module, so
refinements, transforms and custom messages keep working. A JSON Schema or OpenAPI input
gets a Zod schema generated for it, with messages written for the person filling in the
form.

Two things to know about Zod in front of an API:

- **JSON carries a date as text.** A plain `z.date()` rejects every body that sends the
  field. Use `z.coerce.date()` to accept ISO text and hold a `Date`, or `z.iso.datetime()`
  or `z.iso.date()` to hold the text itself. The run warns `resource/not-json` about a
  plain `z.date()`.
- **The Rust target does not take Zod.** A Zod schema can hold a rule as code, which
  generated Rust could not restate, so `--api axum` needs a JSON Schema or OpenAPI
  document.

## What each keyword becomes

This schema:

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

given to `formation resource probe.json --api hono --db postgres` writes this table
(shortened):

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

and says two things about it: `address` is stored as one `jsonb` column
(`resource/stored-as-document`), and the pattern on `code` is checked by the API and not by
the table (`resource/constraint-not-enforced`). The schema had no key, so a uuid `id` was
added.

The same rules, keyword by keyword:

| In the schema                                  | In the form                      | In the table                                | In the routes                                  |
| ---------------------------------------------- | -------------------------------- | ------------------------------------------- | ---------------------------------------------- |
| `"type": "string"`                             | a text input                     | `text`                                      | a list can be narrowed by it and sorted by it  |
| `"format": "email"`                            | an email input                   | `text`                                      | checked as an email address                    |
| `"format": "password"`                         | a password input                 | `text`                                      | not a filter, not a sort; no column in a list  |
| `"format": "multiline"`                        | a text box of several lines      | `text`                                      | as any text                                    |
| `"format": "date"`                             | a date picker                    | `date`                                      | a range (`due.from`, `due.to`), and a sort     |
| `"format": "date-time"`                        | a date and time input            | `timestamptz`                               | a range, and a sort                            |
| `"type": "integer"`                            | a number input                   | `bigint`, unless bounds make it fit in less | a filter, a range and a sort                   |
| `"type": "number"`                             | a number input                   | `double precision`                          | a range and a sort, not a filter               |
| `"type": "boolean"`                            | a switch                         | `boolean`                                   | a filter and a sort                            |
| `"enum"`                                       | a list to choose from            | a `check ... in (...)` constraint           | a filter                                       |
| `minLength`, `maxLength`, `minimum`, `maximum` | a message beside the field       | a `check` constraint                        | a `422` with that message                      |
| `pattern`                                      | a message beside the field       | nothing: a comment says so                  | a `422`                                        |
| `required`                                     | the field is marked required     | `not null`                                  | a `422` when it is missing                     |
| an object                                      | a section of the form            | one `jsonb` column                          | validated by the API                           |
| an array                                       | a list of rows to add and remove | an array column, or `jsonb` for objects     | validated by the API                           |
| `title`                                        | the field's label                |                                             |                                                |
| `description`                                  | helper text under the control    |                                             |                                                |
| `"readOnly": true`                             | no control in a resource's form  |                                             | not accepted from a client                     |
| `default`                                      | the value the form starts at     |                                             | filled in when a field is left out (see below) |

A list is narrowed and sorted only by top-level fields. Labels for the options of a choice
come from `oneOf` of `{ "const", "title" }`, or from `enum` with `x-enumNames`. An
option that is the empty text (`""`) is warned about from 0.6.0 (`emit/blank-option`): a
control holds nothing chosen as the empty text, so that option, picked, looks like no
choice. A
discriminated union (`z.discriminatedUnion`, or `oneOf` with a `discriminator`) is drawn as
a picker for the branch and then that branch's fields.

A value that is one of some words or a list, with nothing but the value to say which, is
drawn the same way from 0.3.0:

```json
"read": {
  "anyOf": [
    { "enum": ["anyone", "signed-in"] },
    { "type": "array", "title": "Named roles", "minItems": 1, "items": { "type": "string" } }
  ]
}
```

The picker offers "Anyone", "Signed In" and "Named roles", and the rows of the list stand
under it while the list is what is chosen. The array's `title` is what the picker calls
it; without one it is "A list". The form sends `"anyone"` or `["editor", "admin"]`, as
the schema has it. In Zod that is `z.union([z.enum(["anyone", "signed-in"]), z.array(z.string())])`.
It is the one choice without a discriminator that is drawn: any other (two lists, free text
beside a list, two objects) has nothing to tell its branches apart by, is reported, and
gets no control.

A section the schema does not require is left out of what the form submits while nothing
in it is filled in, so what an optional section requires is required only of somebody who
starts filling it in. A switch that is off counts as nothing. A list that may be left out
and needs a row (`minItems`) is left out the same way while it has none; any other list
is sent empty. A form generated by 0.1.0 checks a blank section as it stands, so a required field in an
optional section is required of everybody: 0.2.0 fixes that, and generating the form
again is what takes the fix.

## Keys, stamps and values the server sets

| To get this                                  | Write this                                                                                |
| -------------------------------------------- | ----------------------------------------------------------------------------------------- |
| a uuid key the server makes                  | nothing: with no `id` and no `--key`, a uuid `id` is added                                |
| a key of your own (a SKU, a slug)            | a required field that is not read-only, and `--key sku` (or `"key": "sku"` in the config) |
| a key the server makes from a field you name | a read-only or optional field: a uuid, or the next number for a whole number              |
| a timestamp the server stamps                | a read-only date-time named `createdAt` or `updatedAt`                                    |
| a value the server sets itself               | `"readOnly": true` and a `default`, not in `required`                                     |
| a default when a field is left out           | `default` on a field that is not required                                                 |
| example records for tests                    | `examples` on a property or on the schema                                                 |
| a field that holds another record's key      | `"x-formation-references": "Customer"` on the property, in a project (below)              |

In Zod, `.readonly()` is `"readOnly": true`, and `.default("open").readonly()` is a value
the server sets.

Naming a field with `--key` that the schema does not have is an error, `--key id` included.
A key the server makes as a uuid cannot carry a rule a uuid does not meet (a short
`maxLength`, a pattern, an email format): that is refused with `resource/key-unusable`.

One kind of field needs your code: a field that is read-only, required, not the key, not a
timestamp, and has no default. formation cannot know its value, so the run warns
`resource/managed-unfilled` and the repositories ask for a `managed` function that returns
it. [Resources](/formationjs/guides/resources/) says where it goes.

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

The value is the other resource's name, as its schema is named. It is read in a project,
where `formation.config.json` lists both schemas, and the field is held to three things:

- the project has a resource of that name;
- the field holds what that resource's key is: a uuid, a whole number or text;
- the field is one of the record's own, at the top of the schema, and is not its key.

A field that may be null or left out points at nothing when it is. A record may point at
another of its own kind (a member's mentor), and two resources may point at each other.

What follows from it, the foreign key and what the routes then answer, is in
[Resources](/formationjs/guides/resources/#one-record-that-points-at-another).

`x-formation-` is formation's own namespace, and a key in it that formation does not have
stops the run: a hint that is misspelt and passed over is a rule you believe is kept. Any
other `x-` key in your schema is yours and is left alone.

## What is refused, and why

A refused run writes nothing. The message names the place and says what to do.

- **`resource/no-fields`**: the schema has no properties.
- **`resource/key-unusable`**: the key cannot identify a record. It is missing, it is not
  text or a whole number, it may be null, or the server would make it and its own rules
  exclude a uuid.
- **`resource/reference-unusable`**: a field points at a resource the project does not
  have, does not hold what that resource's key is, is the record's own key, or is inside a
  nested value. Or the schema was read alone, by `formation resource`, where there are no
  other resources to point at.
- **`schema/keyword-unknown`**, **`schema/keyword-unusable`**: a key starting
  `x-formation-` that formation does not have, or one it has that is said of something
  that is not a field or does not hold a resource's name.
- **`resource/name-reserved`**: the resource's name is one the generated code already uses
  (`Record`, `Response`, `Promise`, `Date`, `Row` and others). Pass another `--name`.
- **`resource/plural-unusable`**: the plural has no letter from a to z and no digit, and
  the folder and the path are made of those. Pass a `--plural` that has some.
- **`schema/hidden-character`**: a name holds a character that cannot be seen or cannot be
  told from a space (a zero-width space, a direction mark, a no-break space). Names become
  code, and such a character makes a name that is not the one a reviewer reads. Retype the
  name; if your language needs the character, give the property a plain name and put the
  text in its `title`.
- **`schema/look-alike`**: two names side by side read as one (`name` beside the same word
  with a full-width n). Rename one.
- **`schema/unreadable`**: the file could not be read or parsed, a Zod module could not be
  loaded, or `--select` or `--export` found nothing. A file saved as UTF-16 is refused here,
  with the way to save it as UTF-8.

## What is warned about

A warning does not stop the run. Each one is worth reading.

- **`schema/blank-allowed`**: a required text accepts an empty string, because the schema
  sets no `minLength`.
- **`schema/dialect-approximated`**: a rule nothing generated checks, so a value it would
  refuse is accepted. Keywords that are not read include `uniqueItems`, `not`,
  `if`/`then`/`else`, `minProperties` and `patternProperties`.
- **`schema/unsupported-node`**, **`schema/ref-unresolved`**: a field formation could not
  read, such as an external or recursive `$ref`. It is kept in the schema and the state,
  stored as `jsonb`, and left as a `TODO(formation)` comment in the form. Nothing is
  dropped silently.
- **`resource/default-ignored`**: a default its own field refuses (one below the
  `minimum`, outside the `enum`, of another type). No layer applies it.
- **`resource/stored-as-document`**: a nested object or a list of objects is one `jsonb`
  column. Decide whether that is right before the table ships.
- **`resource/constraint-not-enforced`**: a rule the API checks and the table does not.
- **`resource/column-name-shared`**: two fields that fold to one column name
  (`displayName` and `display_name`). Each gets a column named with a fingerprint.
- **`schema/text-escaped`**: a value or a label holds characters that cannot be seen. It
  is kept exactly, and written into the code as escapes so a reviewer can see them.

Search the generated code for `TODO(formation)` to find what is left for you.

## What is not here yet

- A search for the record a field points at by anything but a label of text. From 0.6.0
  a form picks it with a combobox that narrows every record up to 200, and past that
  asks the server as somebody types where the record's label is text
  ([Resources](/formationjs/guides/resources/#one-record-that-points-at-another)). Past
  200 records whose label is a number, a choice or none, the field is the key, as typed.
- A record deleted along with the one it points at, a list of keys held in a table
  between two resources, and a nested object split into a table of its own.
- Rules about whose record it is. A rule is about an operation on a resource (who may
  read, who may write, who may delete), and not about which records.
