---
"@formationjs/cli": minor
"@formationjs/project": patch
---

`formation upgrade` keeps the range a project has for `@formationjs/cli`, where it used to write its own over it, and warns when that range leaves out the version that ran. `--cli` still sets another. It says of each file what became of it, lists every line of `package.json` it changed, and gives one path a line for what was deleted and not brought back. The command it suggests with `--from` holds every flag the project was created with, and for a project made from a checkout it says to run that checkout's. It says that `.formation/merged-from.json` has to be committed, as a created project's README now does.
