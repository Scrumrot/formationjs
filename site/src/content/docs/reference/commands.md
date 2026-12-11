---
title: Commands
description: Every command of the formation command-line tool, as the tool itself describes them.
---

What follows is what `npx formation --help` and each command's own `--help` print, for
version 0.1.0. Nobody wrote this page: `scripts/check-docs.mjs --write` did, from the
tool, and the site's checks fail when the two differ.

## `formation`

```text
Usage: formation [options] [command]

Generate the code that follows from a schema: a form, a resource's server side,
a whole project.

Options:
  -V, --version                        output the version number
  -h, --help                           display help for command

Commands:
  generate [options] <schema>          generate a form from a schema using
                                       explicit flags
  resource [options] <schema>          generate a resource's server side from a
                                       schema: routes, repository, table
  create [options] <directory>         start a new project from a template, with
                                       its first resource generated
  check-template [options] <template>  check a template before anybody creates
                                       from it: every combination of its options
                                       is put together and generated from, and
                                       each project is read for a file imported
                                       and not there, a package imported and not
                                       listed, and a variable formation does not
                                       have. Writes nothing
  sync [options]                       regenerate every resource in
                                       formation.config.json and the app that
                                       mounts them, and write a migration when a
                                       table changed. With a "web" section in
                                       the config, also each resource's web side
                                       (its form, its table, its pages) and the
                                       module that lists the pages: beside the
                                       routes where those are TypeScript, and
                                       where they are Rust in a folder of its
                                       own under the directory that section's
                                       "out" names
  add [options] <schema>               add a resource to formation.config.json,
                                       then sync: its folder, its place in the
                                       app and, with a "web" section, its web
                                       side and its page
  suggest [options] <schema>           ask what a schema's names seem to mean
                                       that its keywords do not say (the plural,
                                       the field that identifies a record, a
                                       date the server should stamp, a text that
                                       is a paragraph or a secret) and print
                                       each as a flag to pass or a keyword to
                                       write; writes nothing and changes
                                       nothing. The one command that uses a
                                       network: it sends the record's name and
                                       description and each field's name, kind,
                                       title, description and options to
                                       TypeSafe (api.typesafe.ai), with the key
                                       in TYPESAFE_API_KEY. No other command
                                       reads what it says
  describe                             print what this CLI can generate, as
                                       JSON: commands, flags, choices, outputs
  wizard                               pick a stack interactively, then generate
                                       and print the equivalent command
  help [command]                       display help for command
```

## `formation generate`

```text
Usage: formation generate [options] <schema>

generate a form from a schema using explicit flags

Arguments:
  schema                     a Zod schema module, or a JSON Schema / OpenAPI
                             document (.json, .yaml)

Options:
  --state <id>               what holds the form's values (zustand, formstand,
                             react-hook-form, tanstack-form)
  --ui <id>                  UI library; MUI may be pinned to a major (mui,
                             mui@7, mui@9, shadcn)
  --schema <id>              what the input is written in (zod, json-schema,
                             openapi); inferred
  --framework <id>           target framework (default: "react")
  --syntax <ts|js>           output syntax (default: "ts")
  --select <name|#/pointer>  document inputs: which schema to generate from
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              base name for the form, default derived from the
                             schema
  --tests <runners>          comma-separated test runners (default: [])
  --out <dir>                directory the form's folder is created in (default:
                             "./src/components/forms")
  --force                    overwrite files that were edited after formation
                             wrote them (default: false)
  --dry-run                  run the whole pipeline and report, but write
                             nothing (default: false)
  --json                     print one JSON document describing the run (files
                             included) and nothing else (default: false)
  -h, --help                 display help for command
```

## `formation resource`

```text
Usage: formation resource [options] <schema>

generate a resource's server side from a schema: routes, repository, table

Arguments:
  schema                     a Zod schema module, or a JSON Schema / OpenAPI
                             document (.json, .yaml)

Options:
  --api <id>                 API framework the routes are written for (hono,
                             express, fastify, or axum for Rust)
  --db <id>                  database the table is written for (postgres)
  --client <id>              a typed client for the routes (fetch); needs --api,
                             and beside --api axum --web-out as well
  --openapi                  also describe the routes, as part of an OpenAPI
                             document; needs --api
  --state <id>               also write the form for what a client may send:
                             what holds its values (zustand, formstand,
                             react-hook-form, tanstack-form); needs --ui and
                             --api, and beside --api axum --web-out as well
  --ui <id>                  what draws that form, and the table; MUI may be
                             pinned to a major (mui, mui@7, mui@9, shadcn);
                             needs --state or --list
  --list <kind>              also write a view of the records the client's list
                             returns: table, or page for the table and the page
                             it is managed on, which narrows the list by a
                             field's value and to a range of a number or a date,
                             puts it in order from a column's heading, opens a
                             row to be read, and opens the form where --state
                             asks for one, and a page for one record by its key;
                             needs --ui and --client, and beside --api axum
                             --web-out as well
  --schema <id>              what the input is written in (zod, json-schema,
                             openapi); inferred
  --select <name|#/pointer>  document inputs: which schema to generate from
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              the resource's name, default derived from the
                             schema
  --key <field>              the field that identifies a record, default id
                             (added if absent)
  --plural <Name>            the plural, when adding an s is wrong (Person:
                             People)
  --operations <list>        comma-separated subset of
                             list,read,create,update,delete (default: [])
  --out <dir>                directory the resource's folder is created in
                             (default: "./src/server")
  --web-out <dir>            beside --api axum only: directory the folder of the
                             resource's web side is created in, which is the
                             TypeScript that calls the Rust routes and nothing
                             that is a server (schema.ts, model.ts and index.ts
                             whatever is asked for, types.ts for a resource that
                             can be listed or that takes a body it can refuse,
                             client.ts with --client, and the form, the table
                             and the page where --state, --ui and --list ask for
                             them); --client, --state and --list need it there,
                             and beside a TypeScript API, which writes all of
                             that under --out, it is refused; it has to be a
                             folder apart from --out, neither inside the other
  --logs <how>               beside --api axum only: how a route says why it
                             answered 500: stderr for a line on standard error,
                             which is what leaving it out means, or tracing for
                             an event of the tracing crate, which the crate then
                             has to list among its dependencies and set up a
                             subscriber for
  --audit <what>             beside --api only: what the routes put on record:
                             writes for an entry of every attempt to change a
                             record, refused ones too, which is what leaving it
                             out means, or reads-and-writes for an entry of
                             every list and every read as well; that makes the
                             record much larger, and every entry names who asked
  --force                    overwrite files that were edited after formation
                             wrote them (default: false)
  --dry-run                  run the whole pipeline and report, but write
                             nothing (default: false)
  --json                     print one JSON document describing the run (files
                             included) and nothing else (default: false)
  -h, --help                 display help for command
```

## `formation create`

```text
Usage: formation create [options] <directory>

start a new project from a template, with its first resource generated

Arguments:
  directory        where the new project goes; created if it is not there

Options:
  --template <id>  what kind of project: service, rust-service for Rust,
                   fullstack or rust-fullstack for either with a React app in
                   front of it, rust-fullstack-single for the Rust one as a
                   single container that serves its own app, or the directory of
                   a template of your own (./my-template) (default: "service")
  --api <id>       what answers HTTP, where the template leaves it open (hono,
                   express, fastify)
  --auth <id>      how the service finds out who is calling, where the template
                   leaves it open (none, oidc, client-certificate)
  --name <name>    the package name, by npm's rules for a new package; default
                   the directory's name
  --cli <range>    the version range of @formationjs/cli the project depends on
  --force          write into a directory that already has files in it,
                   replacing files of the same name (default: false)
  --dry-run        run the whole pipeline and report, but write nothing
                   (default: false)
  --json           print one JSON document describing the run (files included)
                   and nothing else (default: false)
  -h, --help       display help for command
```

## `formation check-template`

```text
Usage: formation check-template [options] <template>

check a template before anybody creates from it: every combination of its
options is put together and generated from, and each project is read for a file
imported and not there, a package imported and not listed, and a variable
formation does not have. Writes nothing

Arguments:
  template       the directory of a template (./my-template), or the id of one
                 of formation's own

Options:
  --cli <range>  the version range of @formationjs/cli a project would depend on
  --json         print one JSON document describing the run (files included) and
                 nothing else (default: false)
  -h, --help     display help for command
```

## `formation sync`

```text
Usage: formation sync [options]

regenerate every resource in formation.config.json and the app that mounts them,
and write a migration when a table changed. With a "web" section in the config,
also each resource's web side (its form, its table, its pages) and the module
that lists the pages: beside the routes where those are TypeScript, and where
they are Rust in a folder of its own under the directory that section's "out"
names

Options:
  --force     overwrite files that were edited after formation wrote them
              (default: false)
  --dry-run   run the whole pipeline and report, but write nothing (default:
              false)
  --json      print one JSON document describing the run (files included) and
              nothing else (default: false)
  -h, --help  display help for command
```

## `formation add`

```text
Usage: formation add [options] <schema>

add a resource to formation.config.json, then sync: its folder, its place in the
app and, with a "web" section, its web side and its page

Arguments:
  schema                     a Zod schema module, or a JSON Schema / OpenAPI
                             document (.json, .yaml)

Options:
  --schema <id>              what the input is written in (zod, json-schema,
                             openapi); inferred
  --select <name|#/pointer>  document inputs: which schema to generate from
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              the resource's name, default derived from the
                             schema
  --key <field>              the field that identifies a record, default id
                             (added if absent)
  --plural <Name>            the plural, when adding an s is wrong (Person:
                             People)
  --operations <list>        comma-separated subset of
                             list,read,create,update,delete (default: [])
  --force                    overwrite files that were edited after formation
                             wrote them (default: false)
  --dry-run                  run the whole pipeline and report, but write
                             nothing (default: false)
  --json                     print one JSON document describing the run (files
                             included) and nothing else (default: false)
  -h, --help                 display help for command
```

## `formation suggest`

```text
Usage: formation suggest [options] <schema>

ask what a schema's names seem to mean that its keywords do not say (the plural,
the field that identifies a record, a date the server should stamp, a text that
is a paragraph or a secret) and print each as a flag to pass or a keyword to
write; writes nothing and changes nothing. The one command that uses a network:
it sends the record's name and description and each field's name, kind, title,
description and options to TypeSafe (api.typesafe.ai), with the key in
TYPESAFE_API_KEY. No other command reads what it says

Arguments:
  schema                     a Zod schema module, or a JSON Schema / OpenAPI
                             document (.json, .yaml)

Options:
  --schema <id>              what the input is written in (zod, json-schema,
                             openapi); inferred
  --select <name|#/pointer>  document inputs: which schema to read
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              the resource's name, default derived from the
                             schema
  --key <field>              the field that identifies a record, if that is
                             settled: not asked about
  --plural <Name>            the plural, if that is settled: not asked about
  --model <id>               the version of the model that answers
  --dry-run                  print the request exactly as it would be sent, and
                             send nothing; needs no key (default: false)
  --json                     print one JSON document describing the run (files
                             included) and nothing else (default: false)
  -h, --help                 display help for command
```

## `formation describe`

```text
Usage: formation describe [options]

print what this CLI can generate, as JSON: commands, flags, choices, outputs

Options:
  -h, --help  display help for command
```

## `formation wizard`

```text
Usage: formation wizard [options]

pick a stack interactively, then generate and print the equivalent command

Options:
  -h, --help  display help for command
```
