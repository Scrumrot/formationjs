---
"@formationjs/api-hono": patch
"@formationjs/server-kit": patch
---

A body under two `Content-Type` lines is not read on Hono, whatever the first line says. A generated Hono route asked Hono for the header, which is the two lines joined by a comma, and read the part before the first semicolon: `application/json, text/plain` was refused, but `application/json; charset=utf-8` followed by a second line was read as JSON, and `text/csv; charset=utf-8` followed by a second line as a file of records. Express and Fastify already refused both. The generated routes now count the lines of the request as Node took it in (`c.env.incoming`, from `@hono/node-server`), for a resource's routes, the route that answers GraphQL and the one that answers an agent's tools: two lines are a 415 and the body is not read. Asked without Node's request (`app.request(...)` in a test, another runtime) there is only the joined value to go by, as for a header that says who is calling. Found by a review of 2026-12-25. Run `formation sync` to have it in a project.
