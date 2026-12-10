# @formationjs/project

A project's config file, and the templates a new project starts from.

## The config file

`formation.config.json` names a project's resources and what each is generated for. It is
JSON, so it is read without running code and a tool can rewrite it. Its keys are a closed
set, and an unknown one is refused.

- `$schema` is optional: where an editor finds a JSON Schema for the file. It has to be a
  non-empty string. It means nothing to formation, `formation add` keeps it, and it is
  written first.
- `server` holds `api`, `db`, `client`, `auth`, `out`, `app`, `migrations`, `openapi` and
  `logs` (how a Rust project's routes say why they answered 500: `stderr`, which is what
  leaving it out means, or `tracing`). What those may name is the CLI's to say, as below.
- `web` is optional: what is written for a browser, for every resource. It holds `ui`
  (what draws, and the one key it must have), `state` (what holds a form's values: given,
  each resource gets its form), `list` (`table` or `page`) and `app` (where to write the
  module that lists every resource's page). Which libraries those may
  name is not this package's to say: it reads and writes the section, and the CLI asks
  the registry.
- `resources` is a list. Each entry is a `schema` path and, as wanted, `library`, `select`,
  `export`, `name`, `key`, `plural` and `operations`.

`openapi` is the path the app serves its description at, and it has to be a plain path:
one or more segments, each a slash followed by letters, digits, `.`, `-`, `_` or `~`, with
no trailing slash and no `.` or `..` segment. In a project whose app is generated it may
not be `/health`, which the app answers itself, and may not be at or under a resource's
path. For the same reason no resource of such a project can be served under `/health`:
give it another `plural`.

A config that breaks one of these is refused with `project/config-invalid`, problem
`usage`, and nothing is written.

## Templates

A template is a `base/` folder and one folder per choice of each option it leaves open. A
project is the base with the chosen folders laid over it, file replacing file, with
the `package.json` at the root the one file that is merged.

Three of this package's own are put together from more than their own directory:
`fullstack`; `rust-fullstack`, which is the same over `rust-service` with two of the
parts placed in a folder (`web`), since the root is the crate's; and
`rust-fullstack-single`, which is `rust-service` with the app's part alone placed
there, because its service serves the built app itself. `fullstack`
holds what is about that one project and is read laid over `service` and over three
_parts_ (`parts/web-app`, `parts/web-front`, `parts/web-door`): directories laid out as a
template is, with no manifest, that nothing can be created from. Each is read layer for
layer by the same rule, in the order given, and the template's own files come last.
`builtIn(id).below` lists what is underneath, each with its directory and, where its
files go in a folder of the project and not at its root, that folder as `under`;
`readTemplate` takes the list, and merges the `package.json` at the root of such a
folder as it does the project's own. `partIds` and `parts` say which parts there are. A
template in a directory of somebody else's is always whole.

A template's variables (`name`, `cli`, `api`, each written between double braces) are
substituted as text. Into a `.json` file a value is written as the content of a JSON
string, so a placeholder in a template's `.json` file has to sit inside a string, and no
value can break the file or add a key of its own. Everywhere else (the README, a `.ts`
file) the value is inserted as it is.

A template is also a directory anybody can write. `formation.template.json` at its root
says what it is: `formation` (the format, `1`), `label`, `summary`, `config` (the
`formation.config.json` its projects start with, every option at its default) and
`options` (each with its choices, the default first). `parseTemplate(text, source)` reads
one, `loadTemplate(directory, name)` reads a directory and checks it against its manifest,
and `builtIn(id)` is one of this package's own as the same value. Every failure is a
`project/template-invalid`. Nothing of a template is run to read it: a starter schema has
to be a document, a path may not leave the directory it starts in, and a link or a file
that is not UTF-8 text is refused when the files are read. The guide is
[TEMPLATES.md](./TEMPLATES.md), in this package.

A project's name has to follow npm's rules for the name of a new package.
`packageNameProblem(name)` answers which rule a name breaks, or `undefined` for a name
that breaks none. `formation create` refuses a `--name` that breaks one with
`project/name-invalid`.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
