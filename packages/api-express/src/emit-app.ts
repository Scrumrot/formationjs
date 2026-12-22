import { composeAppWith } from "@formationjs/server-kit";

/**
 * The module that mounts a project's resources on one Express app. Everything
 * about it that is not Express (the repositories, their factories, the list of
 * paths, its description of itself) is the kit's `composeAppWith`; these are the
 * six things that are.
 *
 * The app is made to answer a failure as Express does in production, wherever
 * it runs. Left to `NODE_ENV`, which the Dockerfile sets and `node
 * dist/server.js` on a host does not, a 500 was a page with the failure's own
 * words and where in the code it was thrown: what a database said of a
 * statement, to whoever sent the request. A setting and not an error
 * middleware of this module's own: a middleware answers in place of the app's,
 * and this leaves Express's in place, logging as it logs.
 */
export const composeApp = composeAppWith({
  imports: [`import express from "express";`, `import type { Express } from "express";`],
  appType: "Express",
  create: [
    "const app = express();",
    "",
    "// Express names itself in a header on every response unless told not to.",
    `app.disable("x-powered-by");`,
    "// What a caller is told of a failure here: that there was one. Left to",
    "// `NODE_ENV`, Express answers a 500 anywhere but in production with the",
    "// failure's own words and where in the code it was thrown, which can be what",
    "// a database said of a statement. Why it failed is the operator's to read,",
    "// and is written to this process's output as it was.",
    `app.set("env", "production");`,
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
