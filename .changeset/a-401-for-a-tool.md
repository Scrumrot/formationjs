---
"@formationjs/server-kit": minor
"@formationjs/project": patch
---

A call to a tool (`POST /mcp`) by a caller the handler could not identify is
answered on HTTP 401, with the route's `WWW-Authenticate` and the same result
in its body as before. It was a 200 whose result said `unauthenticated`, and an
MCP client signs in again on the status and on nothing a result says: one whose
token had run out went on calling and was refused each time. Every other
refusal is still a 200 with `isError`. A project gains this at its next `sync`.
A client that read the refusal out of a 200 has to read the status.
