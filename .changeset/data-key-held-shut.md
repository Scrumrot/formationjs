---
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/framework-react": minor
"@formationjs/server-kit": minor
"@formationjs/client-fetch": minor
---

`"data"` under `"web"` in `formation.config.json` is a known key: what the generated pages keep answers in, one cache for a caller. Nothing can be asked for with it yet. The registry names two libraries, `tanstack-query` and `redux-toolkit`, and both are on its roadmap, so a config that names either is refused at `web.data` and nothing is written. A project with no `"data"` is written exactly as it was.

What is behind the key is built: a module of hooks for each resource (`queries.ts`) that its two pages read and write through, a module beside the pages (`data.tsx`) that holds one cache for whoever is looking, and the pages drawn under it. None of it is reached from a config until a library is let through, and no package is installed.

A client's adapter can now name the update's second method (`revised`), so that whatever has to know every method that writes can.
