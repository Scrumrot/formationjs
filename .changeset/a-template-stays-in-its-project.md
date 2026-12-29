---
"@formationjs/cli": patch
"@formationjs/mcp": patch
"@formationjs/project": patch
---

A template can no longer write outside the project it is used for. Two names did. A folder named `_.` is written as `..`, so its files went into the folder above the project. A folder named `_GIT` is the project's own repository on a disk that ignores case, so a file in `_GIT/hooks` was one git runs. `create` and `upgrade` wrote both, and `check-template` called the template sound. All three now refuse the template and write nothing, with the file's name. The same is asked of the paths in the template's config, and of names that Windows reads as another: `git~1`, `.git.`, `aux.ts`, a colon or a backslash in a name.

**A template of your own with such a name in it is refused from this release.** `formation check-template` names each one.

A link among a template's option folders is refused, as a link in a layer was. `auth` linked to a folder somewhere else on the machine had what is there copied into the project, also through the MCP server, and a dry run gave the text back.

In a `fullstack` project with `"mcp": "tools"`, a page can no longer call the tools through what serves the app. The tools refuse a request that carries `Origin` or `Sec-Fetch-Site`, and `src/front.ts` hands neither on, so a page of the app's own origin was answered at `/api/mcp`. The front now answers the 403 itself. **A project made before this keeps its `src/front.ts` until `formation upgrade` brings the new one.**

A resource called Asset has its records at `/assets/<key>`, which is also the folder the build keeps its files in, and what serves the built app answered such an address 404 on a reload or from a link. A browser that visits an address there is now given the app. A script or a picture that is missing is still 404.

The MCP server formats with the Prettier configuration there is at each run. It kept the one it first found, so files written after a `.prettierrc` was added were laid out the old way, and the next sync took them for edited. A configuration that is a module is still read once.

An argument of the wrong kind, or a required one left out, is answered by an MCP tool as every other failure is, with `"problem": "usage"` and what is wrong with it. It was a bare text beginning `MCP error -32602`.

The documents now say that Prettier's configuration is looked for above the MCP server's directory too, and that one that is a module is run. The `create_project` tool no longer says that `rust-fullstack-single` takes no `auth`: it takes all three.
