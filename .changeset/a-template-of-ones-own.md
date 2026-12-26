---
"@formationjs/cli": minor
"@formationjs/project": minor
"@formationjs/ingest-json-schema": patch
---

A template of your own is held to more before anybody creates from it, and a project created from one can be upgraded without being taken apart.

**`formation upgrade` keeps what is the project's.** A file that `formation.config.json` lists as a resource's schema is never removed, also where the template no longer has it: the run says it was kept. It was removed before, with the resource still listed, and the project no longer synced. Where the template changed a schema in a way that does not go with the project's config, the run is refused before anything is written. A dry run says the same, where it used to say all was well.

**A project's record says which template of your own it came from**, by the template's label. Its directory is not recorded, since that differs from one machine to the next, so `--template <directory>` is given each time, and a run without it says so. `--template` naming another template than the one on record is refused, as problem `usage`, before anything is planned. That is another label, another id, or one of formation's own for one of yours and the other way round. The new `--change-template` says it is meant, and the project goes by that template from then on. A template whose label changed needs it once too. A project created before this has no label on record, and its first upgrade writes it.

The advice about `--from` gives the whole command for a template of your own, and says that the template has to be as it was when it wrote the project's files. An upgrade that changed nothing, or was a dry run, no longer ends in what to do next.

**`formation check-template` finds what `create` stops at, and more:**

- It formats every file, and names one that does not parse, with its layer. `create` says the same. It said such a file was generated, and a bug in formation.
- A folder that is neither `base` nor an option the manifest lists (`auths/`) is an error, with the name it was likely meant to have. A folder of notes in a template has to move out of it, or begin with a dot.
- A `node_modules` or a `.git` inside a layer is an error, where all of it went into every project.
- A template with no `package.json` (or `Cargo.toml`) over the generated code is an error, with what one has to list.
- A tsconfig under which relative imports end in `.js`, with a config that does not have them written so, is a warning. An `auth` choice that no layer has a file for is said.
- A package that nothing lists is one finding, and not one for each file that imports it.

The first three stop `create` and `upgrade` as well. A refusal about a template of your own calls it by its label, with the directory behind it.

A required field with `x-formation-references` is no longer named among those that accept an empty string: no record has an empty key.

`TEMPLATES.md` gained how a project is brought up to a changed template, what the generated code asks of a `tsconfig.json` and which packages of types it needs, and the rule about a write from another site, exactly.
