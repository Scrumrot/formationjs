---
"@formationjs/cli": minor
"@formationjs/project": minor
---

`formation.config.json` has a JSON Schema. `@formationjs/cli` exports it as `configSchema()` and
ships it as `formation.config.schema.json` at the package's root, for a config's `$schema` to
point at. It is built from the lists the config is checked against (`@formationjs/project` now
exports the key lists), so a config formation takes is one the schema takes. A project
created from the `service` or `fullstack` template starts with `$schema` pointing at the
copy it installs.
