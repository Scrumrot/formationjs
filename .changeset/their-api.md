---
"@formationjs/cli": minor
"@formationjs/core": minor
"@formationjs/ingest-json-schema": minor
"@formationjs/client-fetch": minor
"@formationjs/registry": minor
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/framework-react": minor
---

A web side for an API that is somebody else's. A `client` asked for with no `api` calls the
routes the schema's own OpenAPI document describes, and the run writes the client, the forms
and the pages, and no server. It finds a record's routes by what they answer with, pages by
the API's own parameters, and says which operations it cannot call and why
(`schema/no-routes`, `schema/route-passed-over`).
