---
"@formationjs/api-fastify": minor
"@formationjs/cli": minor
"@formationjs/core": minor
"@formationjs/project": minor
"@formationjs/server-kit": minor
---

`formation adopt` brings formation into an app it did not create. It reads what the app is
built with, writes a config to match and generates into one folder of its own, changing no
file that was there. Who may call the routes is asked for (`--auth`) and never assumed.

`"imports": "js"` (or `"ts"`) under `server` ends relative imports in generated files, for a
project checked with `"module": "NodeNext"` or run by Node unbuilt.

The app module of a Fastify project exports `appRoutes`, its routes as a plugin, for an app of
your own to register.
