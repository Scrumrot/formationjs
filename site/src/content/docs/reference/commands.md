---
title: Commands
description: Every command of the formation command-line tool, as the tool itself describes them.
---

What follows is what `npx formation --help` and each command's own `--help` print, for
version 0.8.1. Nobody wrote this page: `scripts/check-docs.mjs --write` did, from the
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
                                       is put together, generated from and
                                       formatted as create does it, and each
                                       project is read for a file imported and
                                       not there, a package imported and not
                                       listed, a name taken from a generated
                                       file that does not export it, and a
                                       variable formation does not have. Writes
                                       nothing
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
  adopt [options]                      bring formation into an app it did not
                                       create: reads package.json or Cargo.toml
                                       for what the app is built with, writes
                                       formation.config.json to match, and
                                       generates into a folder of its own.
                                       Changes no file that is there. What
                                       cannot be told from them is asked for
                                       with a flag, and who may call the routes
                                       always is (--auth)
  schemas [options] <dump>             write a JSON Schema for each table of a
                                       database that exists, from a dump of its
                                       schema, ready for formation add. Each
                                       holds only what the dump states (types,
                                       NOT NULL, defaults, checks, the key,
                                       foreign keys, comments), and every run
                                       says what the dump did not say or what
                                       could not be carried over, with what to
                                       write if the answer is yes. Reads the
                                       file and nothing else: no database is
                                       connected to. A schema it writes is yours
                                       from then on, and is not replaced without
                                       --force
  upgrade [options]                    carry what has changed in the template a
                                       project was created from into the
                                       project, then sync. A file nobody edited
                                       is replaced, one edited here and changed
                                       there is merged, and one that cannot be
                                       merged is left as it is with the
                                       template's version put beside it
  add [options] <schema>               add a resource to formation.config.json,
                                       then sync: its folder, its place in the
                                       app and, with a "web" section, its web
                                       side and its page. For a schema the
                                       config has already, the flags given
                                       change its entry and the rest of the
                                       entry is kept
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
  describe [options]                   print what this CLI can generate, as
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
  --select <name|#/pointer>  for a JSON Schema or OpenAPI file that holds
                             several schemas: the one to generate from, by its
                             name (Pet) or a pointer (#/components/schemas/Pet)
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              base name for the form, default derived from the
                             schema
  --tests <runners>          comma-separated test runners for the form: vitest,
                             jest. Neither is built yet, so each is refused. A
                             browser's run is of a whole app: see create
  --out <dir>                directory the form's folder is created in (default:
                             "./src/components/forms")
  --force                    overwrite files that were edited after formation
                             wrote them (default: false)
  --dry-run                  run the whole pipeline and report, but write
                             nothing (default: false)
  --verbose                  list the files that are as they were too, which are
                             otherwise counted, and every note (default: false)
  --diff                     a dry run that also shows the lines each file would
                             lose and gain. A new migration is shown whole,
                             before the other files. Writes nothing (default:
                             false)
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
  --client <id>              a typed client for the routes (fetch): the ones
                             --api writes (beside --api axum it needs --web-out
                             as well), or without --api the ones the schema's
                             own OpenAPI document describes
  --openapi                  also describe the routes, as part of an OpenAPI
                             document; needs --api
  --state <id>               also write the form for what a client may send:
                             what holds its values (zustand, formstand,
                             react-hook-form, tanstack-form); needs --ui, and
                             --api or --client, and beside --api axum --web-out
                             as well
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
  --select <name|#/pointer>  for a JSON Schema or OpenAPI file that holds
                             several schemas: the one to generate from, by its
                             name (Pet) or a pointer (#/components/schemas/Pet)
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              the resource's name, default derived from the
                             schema
  --key <field>              the field that identifies a record, default id
                             (added if absent)
  --plural <Name>            the plural, when adding an s is wrong (Person:
                             People)
  --operations <list>        comma-separated subset of
                             list,read,create,update,delete. Left out, all five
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
  --verbose                  list the files that are as they were too, which are
                             otherwise counted, and every note (default: false)
  --diff                     a dry run that also shows the lines each file would
                             lose and gain. A new migration is shown whole,
                             before the other files. Writes nothing (default:
                             false)
  --json                     print one JSON document describing the run (files
                             included) and nothing else (default: false)
  -h, --help                 display help for command
```

## `formation create`

```text
Usage: formation create [options] <directory>

start a new project from a template, with its first resource generated

Arguments:
  directory            where the new project goes; created if it is not there

Options:
  --template <id>      what kind of project: service, rust-service for Rust,
                       fullstack or rust-fullstack for either with a React app
                       in front of it, rust-fullstack-single for the Rust one as
                       a single container that serves its own app, or the
                       directory of a template of your own (./my-template)
                       (default: "service")
  --api <id>           what answers HTTP, where the template leaves it open
                       (hono, express, fastify)
  --auth <id>          how the service finds out who is calling, where the
                       template leaves it open (none, oidc, client-certificate)
  --ui <id>            what draws the app, where the template leaves it open
                       (mui, shadcn), written as "ui" under "web" in the config.
                       For fullstack, rust-fullstack and rust-fullstack-single.
                       shadcn is shadcn/ui on Tailwind, its components written
                       into src/components/ui (web/src/components/ui in a
                       project in Rust) as files of the project. Left out, mui
  --tests <id>         a run of the whole app in a browser, for a template that
                       has one (none, playwright): npm run test:e2e then opens
                       every page, makes, changes and removes a record of each
                       resource, in light, in dark and at a phone's width. For
                       the templates with an app, fullstack and the two over a
                       Rust service (there after a cargo build, in web/),
                       whichever way it asks who is calling: with --auth oidc
                       the run signs somebody in at the development provider,
                       and with client-certificate it stands in for the proxy.
                       Left out, or none, the project has no such tests and
                       downloads no browser
  --data <id>          what the app's pages read and write through, for a
                       template with a web app (none, tanstack-query): one cache
                       for whoever is looking, written as "data" under "web" in
                       the config, with its package listed in package.json. Left
                       out, or none, each page keeps what it was answered
  --graphql <id>       a second surface beside the routes, for an API a graph is
                       built beside (none, graph): reads answered at POST
                       /graphql, written as "graphql" under "server" in the
                       config, with its package listed in package.json. Left
                       out, or none, the routes are the one surface
  --mcp <id>           tools for an agent beside the routes, for an API they are
                       built beside (none, tools): the service's own MCP
                       endpoint at POST /mcp, a tool to list, read and create
                       for each resource, through the handlers the routes ask,
                       written as "mcp" under "server" in the config. No package
                       is added. Left out, or none, there is no such endpoint
  --resources <files>  comma-separated JSON Schema or OpenAPI documents the
                       project begins with (thread.json,message.json), each a
                       resource, in place of the template's example task. A
                       resource is named by its schema's title, or by the file
                       where it has none. Each is copied into schemas/ and
                       listed in formation.config.json in the order given, and
                       the first migration makes their tables. A schema whose
                       field points at another (x-formation-references) may come
                       before or after it, and both have to be given. For
                       formation's own templates. Left out, the project begins
                       with the task
  --name <name>        the package name, by npm's rules for a new package;
                       default the directory's name
  --cli <range>        the version range of @formationjs/cli the project depends
                       on
  --force              write into a directory that already has files in it,
                       replacing files of the same name (default: false)
  --dry-run            run the whole pipeline and report, but write nothing
                       (default: false)
  --verbose            list the files that are as they were too, which are
                       otherwise counted, and every note (default: false)
  --json               print one JSON document describing the run (files
                       included) and nothing else (default: false)
  -h, --help           display help for command
```

## `formation check-template`

```text
Usage: formation check-template [options] <template>

check a template before anybody creates from it: every combination of its
options is put together, generated from and formatted as create does it, and
each project is read for a file imported and not there, a package imported and
not listed, a name taken from a generated file that does not export it, and a
variable formation does not have. Writes nothing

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
  --verbose   list the files that are as they were too, which are otherwise
              counted, and every note (default: false)
  --diff      a dry run that also shows the lines each file would lose and gain.
              A new migration is shown whole, before the other files. Writes
              nothing (default: false)
  --json      print one JSON document describing the run (files included) and
              nothing else (default: false)
  -h, --help  display help for command
```

## `formation adopt`

```text
Usage: formation adopt [options]

bring formation into an app it did not create: reads package.json or Cargo.toml
for what the app is built with, writes formation.config.json to match, and
generates into a folder of its own. Changes no file that is there. What cannot
be told from them is asked for with a flag, and who may call the routes always
is (--auth)

Options:
  --auth <id>        who may call the generated routes: none (no route asks),
                     oidc or client-certificate. Required where routes are
                     written: it is never assumed for an app that may already
                     have records behind it
  --api <id>         what answers HTTP, where it is not plain or not installed
                     yet, or none
  --db <id>          what stores records (postgres), or none
  --ui <id>          what draws pages (mui, mui@7, shadcn), or none
  --state <id>       what holds a form's values, or none for no forms
  --out <directory>  the folder to generate into. Left out, formation inside the
                     app's source folder: src/formation where there is a src,
                     formation where there is none
  --dry-run          run the whole pipeline and report, but write nothing
                     (default: false)
  --verbose          list the files that are as they were too, which are
                     otherwise counted, and every note (default: false)
  --diff             a dry run that also shows the lines each file would lose
                     and gain. A new migration is shown whole, before the other
                     files. Writes nothing (default: false)
  --json             print one JSON document describing the run (files included)
                     and nothing else (default: false)
  -h, --help         display help for command
```

## `formation schemas`

```text
Usage: formation schemas [options] <dump>

write a JSON Schema for each table of a database that exists, from a dump of its
schema, ready for formation add. Each holds only what the dump states (types,
NOT NULL, defaults, checks, the key, foreign keys, comments), and every run says
what the dump did not say or what could not be carried over, with what to write
if the answer is yes. Reads the file and nothing else: no database is connected
to. A schema it writes is yours from then on, and is not replaced without
--force

Arguments:
  dump            what pg_dump --schema-only printed, as plain SQL: a dump of a
                  database's tables, never a connection to it

Options:
  --out <dir>     the directory the schemas are written in (default: "schemas")
  --table <list>  comma-separated tables to write a schema for, each by its name
                  or schema.name. Left out, every table
  --force         replace schemas that are there already (default: false)
  --dry-run       run the whole pipeline and report, but write nothing (default:
                  false)
  --verbose       list the files that are as they were too, which are otherwise
                  counted, and every note (default: false)
  --diff          a dry run that also shows the lines each file would lose and
                  gain. A new migration is shown whole, before the other files.
                  Writes nothing (default: false)
  --json          print one JSON document describing the run (files included)
                  and nothing else (default: false)
  -h, --help      display help for command
```

## `formation upgrade`

```text
Usage: formation upgrade [options]

carry what has changed in the template a project was created from into the
project, then sync. A file nobody edited is replaced, one edited here and
changed there is merged, and one that cannot be merged is left as it is with the
template's version put beside it

Options:
  --template <id>     the template the project was created from, where its
                      record does not say: one created before version 0.4, and,
                      each time, a template of your own, by its directory
  --change-template   with --template: the project goes by that template from
                      now on, where it was created from another. Without this,
                      another template than the one on record is refused
                      (default: false)
  --from <directory>  a fresh project made with the version that created this
                      one, to merge from where an edited file's first text is
                      not in the project's git history
  --cli <range>       the version range of @formationjs/cli the project is to
                      depend on; default the one it has
  --force             overwrite generated files that were edited, as sync does.
                      Never a file of the template's (default: false)
  --dry-run           run the whole pipeline and report, but write nothing
                      (default: false)
  --verbose           list the files that are as they were too, which are
                      otherwise counted, and every note (default: false)
  --diff              a dry run that also shows the lines each file would lose
                      and gain. A new migration is shown whole, before the other
                      files. Writes nothing (default: false)
  --json              print one JSON document describing the run (files
                      included) and nothing else (default: false)
  -h, --help          display help for command
```

## `formation add`

```text
Usage: formation add [options] <schema>

add a resource to formation.config.json, then sync: its folder, its place in the
app and, with a "web" section, its web side and its page. For a schema the
config has already, the flags given change its entry and the rest of the entry
is kept

Arguments:
  schema                     a Zod schema module, or a JSON Schema / OpenAPI
                             document (.json, .yaml)

Options:
  --schema <id>              what the input is written in (zod, json-schema,
                             openapi); inferred
  --select <name|#/pointer>  for a JSON Schema or OpenAPI file that holds
                             several schemas: the one to generate from, by its
                             name (Pet) or a pointer (#/components/schemas/Pet)
  --export <name>            Zod inputs: which export holds the schema
  --name <Name>              the resource's name, default derived from the
                             schema
  --key <field>              the field that identifies a record, default id
                             (added if absent)
  --plural <Name>            the plural, when adding an s is wrong (Person:
                             People)
  --operations <list>        comma-separated subset of
                             list,read,create,update,delete. Left out, all five
                             for a new resource
  --all                      document inputs: add every schema in the document
                             that can be a resource, and say which were passed
                             over (default: false)
  --except <list>            with --all: comma-separated names of schemas to
                             leave out
  --like <resource>          the name of a resource already in the config.
                             Copies the parts of its entry that a schema does
                             not say: its label, operations, access, records,
                             moves, follow and layout. Never its schema, name,
                             plural or key, and never a wake it asked for. A
                             flag given here wins over what is copied, and a
                             copied part that names a field this schema does not
                             have is refused, not dropped
  --without <list>           with --like: comma-separated parts not to copy
                             (label, operations, access, records, moves, follow,
                             layout, or one part of it: layout.form,
                             layout.given, layout.list, layout.details,
                             layout.detailsBlank)
  --force                    overwrite files that were edited after formation
                             wrote them (default: false)
  --dry-run                  run the whole pipeline and report, but write
                             nothing (default: false)
  --verbose                  list the files that are as they were too, which are
                             otherwise counted, and every note (default: false)
  --diff                     a dry run that also shows the lines each file would
                             lose and gain. A new migration is shown whole,
                             before the other files. Writes nothing (default:
                             false)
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
  --select <name|#/pointer>  for a JSON Schema or OpenAPI file that holds
                             several schemas: the one to read, by its name (Pet)
                             or a pointer (#/components/schemas/Pet)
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
  --json      taken for callers that add it to every command: describe prints
              JSON either way (default: false)
  -h, --help  display help for command
```

## `formation wizard`

```text
Usage: formation wizard [options]

pick a stack interactively, then generate and print the equivalent command

Options:
  -h, --help  display help for command
```
