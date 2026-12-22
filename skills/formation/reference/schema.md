# Shape the schema, not the output

Part of the formation skill: [SKILL.md](../SKILL.md) says when to read this.

The generated code is decided by the schema. To change the output, change the schema and run again. These are the levers:

| To get this                                       | Write this in the schema                                                      |
| ------------------------------------------------- | ----------------------------------------------------------------------------- |
| a field the client may not send (key, timestamps) | JSON Schema `readOnly: true`, or Zod `.readonly()`                            |
| a timestamp the server stamps                     | a read-only date named `createdAt` or `updatedAt`                             |
| a value the server sets itself                    | a read-only field with a default, not in `required`                           |
| a default applied when a field is left out        | `default` on an optional field                                                |
| a key the client mints (a SKU, a slug)            | a required key field that is not read-only                                    |
| a list that can be narrowed by a field            | a top-level text, boolean or integer field that is not read-only or a secret  |
| a list that can be narrowed to a range of a field | a top-level integer, number, date or date-time field, read-only ones included |
| a list that can be sorted by a field              | a top-level field of one value: text, number, boolean or date                 |
| a label that is not the field name                | `title`                                                                       |
| helper text under a control                       | `description`                                                                 |
| a select with readable options                    | `oneOf` of `{ const, title }`, or `enum` with `x-enumNames`                   |
| a check constraint in the table                   | `minimum`, `maximum`, `minLength`, `maxLength`, `enum`, `minItems`            |
| a branch picker in a form                         | a discriminated union (`z.discriminatedUnion`, or a `discriminator`)          |
| one picker for "one of these words, or a list"    | `anyOf` of an `enum` and one array (its `title` names the list in the picker) |

A value the server sets itself ("status starts as open") is JSON Schema `readOnly: true` with `default` on a field that is not listed in `required`, or Zod `.default("open").readonly()`. Every repository fills it from the default. Listed in `required` with no way to fill it, the field is asked of a `managed` function instead (see `resource/managed-unfilled`).

A default is applied only when it is a text, a number, a boolean or an enum value that the field itself allows. One it refuses (`minimum: 5, default: 1`; a text on a number; a value outside the `enum`; no email address on `format: email`; a URL written with spaces around it; a whole number past 9007199254740991; text holding U+0000) is not applied by the table or the generated validator, and the run warns `resource/default-ignored`. `multipleOf` is the one rule a default is not held to: a default off its step is still applied. A Zod `.default()` puts the field in every record, so its column is `not null`, with the default stated where it is such a value.

Write a schema's names as plain typed text. A property name at any depth, an entry of `required`, a discriminator's `propertyName`, every keyword, a schema's title where it names the schema, a `--name`, a `--plural`, everything in `formation.config.json` and a path given to `add` are names, so none of them may hold a character that cannot be seen or cannot be told from a plain space: no zero-width space or joiner, no direction mark, no no-break or other special space, no control or private-use character, no byte-order mark inside the text, and no combining mark as the first character. Do not paste such text from a web page, a PDF or a chat without retyping it, and do not write one on purpose (no soft hyphen to break a long name, no no-break space to keep two words together). Where the user's language needs such a character inside a word (Persian, Urdu, Hindi, Bengali, Sinhala, Mongolian, an emoji), give the property a plain name and put the text as it is written in its `title`. A value (an enum option, a `const`, a discriminator value, a key of a discriminator's `mapping`, a default, an example) and anything shown (a description, a title, an option's label) is data: it may hold such a character where it is meant, is kept exactly, and is written into the generated code as an escape. Do not put one in a value unless the user's data holds it, since whoever types the value back has to type it too. Keep one alphabet to a word, and save every schema file and the config as UTF-8.

A Zod schema that an API will validate must accept JSON, and JSON carries a date as text. A plain `z.date()` rejects any body that sends the field, which is every body when the field is required. Use `z.coerce.date()` to accept ISO text and hold a `Date` (stored as an instant, `timestamptz`), or `z.iso.datetime()` or `z.iso.date()` to hold the text itself. The run warns `resource/not-json` about a plain `z.date()`, and about a file, when the resource has a create or an update.

`formation suggest <schema>` reads the schema's names for what its keywords do not say, and prints each as one of the levers above or a flag: a plural the rule gets wrong (`--plural People`), a field that reads as the key (`--key sku`), a date that reads as a stamp, a text that reads as several lines or as a secret. It is optional and it is the only command that uses a network: it sends the record's name and description and each field's name, kind, title and description to TypeSafe's API, and needs a key in `TYPESAFE_API_KEY`. Do not run it where the schema may not leave the machine; `--dry-run` prints the request and sends nothing. It writes nothing. With `--json`, read `suggested.suggestions`: each is `{ kind, field?, message, change, evidence }`, where `change` is the flag to pass or the keyword to write. A suggestion is a reading of a name and can be wrong: apply one only where it agrees with what the user has said of the data, and say which you applied.
