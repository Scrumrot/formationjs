import { composeAppWith } from "@formationjs/server-kit";

/**
 * The module that mounts a project's resources on one Express app. Everything
 * about it that is not Express (the repositories, their factories, the list of
 * paths, its description of itself) is the kit's `composeAppWith`; these are the
 * six things that are.
 */
export const composeApp = composeAppWith({
  imports: [`import express from "express";`, `import type { Express } from "express";`],
  appType: "Express",
  create: [
    "const app = express();",
    "",
    "// Express names itself in a header on every response unless told not to.",
    `app.disable("x-powered-by");`,
  ],
  json: (path, expression) => [
    `app.get(${JSON.stringify(path)}, (_request, response) => {`,
    `response.json(${expression});`,
    "});",
  ],
  caller: (path) => [
    `app.get(${JSON.stringify(path)}, async (request, response) => {`,
    "// Who somebody is changes with the request that asks: no cache keeps it.",
    "// And who they are is read from the request as Node took it in: a header sent",
    "// twice is one not sent, which `request.get` could no longer tell.",
    `response.set("cache-control", "no-store").json(await identify((name) => sentOnce(request.rawHeaders, name)));`,
    "});",
  ],
  mount: (path, routes) => `app.use(${JSON.stringify(path)}, ${routes});`,
});
