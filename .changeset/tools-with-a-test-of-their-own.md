---
"@formationjs/cli": patch
"@formationjs/project": patch
---

A project that turns on its tools for an agent has a test of them. `"mcp": "tools"` gave a project `src/mcp/` and nothing that asked it anything. A created TypeScript project now has `test/mcp.test.ts`, which is skipped until `formation.config.json` has the key and runs from then on. It asks the service on a port what an agent would, and holds each tool to its route: the same answer to the same caller, the same entry on record, and nothing for a page in a browser. It asks about a resource the project has, whatever that is. How it finds a caller is in `test/callers.ts`, written for the way the project was created asking who that is.

The project's README has a section that says how to hand the endpoint to an agent: the address, what a caller sends, how to get a token while developing, and what an MCP client is given. It also says that a token runs out and nothing renews it.

**In a project you have,** `formation upgrade` brings both test files and the section. `sync` does not: they are the template's.
