# @formationjs/resource

The Resource IR: a schema read as a stored entity with a key, server-owned fields and operations.

## What a schema has to be

A schema that cannot be a resource is refused with an error, before any code is emitted:

| Code                         | Refused                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `resource/no-fields`         | a schema with no properties. A schema whose only property is its key is fine                                                                                       |
| `resource/key-unusable`      | a key the schema does not have, one that is not text or a whole number, one that may be null, and a text key the server mints whose own rules a uuid does not meet |
| `resource/name-reserved`     | a name the generated modules already use for something else (`RESERVED_NAMES`)                                                                                     |
| `resource/plural-unusable`   | a plural with no letter from a to z and no digit in it: the folder and the path are made of those, and both would be empty                                         |
| `resource/option-unstorable` | an enum option holding a character no storage takes (U+0000, half a surrogate pair), named by the field that lists it                                              |

A resource that is derived can still carry warnings: `resource/managed-unfilled` (a
read-only field every record must have that nothing can fill, so the repositories take it
from a `managed` function), `resource/default-ignored` (a default its own field refuses:
one of the wrong kind, outside its options, breaking a rule or a format, a whole number no
layer holds exactly, or text no column stores; it is applied by no layer),
`resource/example-ignored` (a stated example its field refuses the same way, a day no
calendar has included) and `resource/read-only-nested` (`readOnly` inside a nested value,
which is not honored).

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
