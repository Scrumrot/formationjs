import { answeredOnHono, composeAppWith } from "@formationjs/server-kit";

import { headerOf, linesOf } from "./emit-routes.js";

/**
 * The module that mounts a project's resources on one Hono app. Everything
 * about it that is not Hono (the repositories, their factories, the list of
 * paths, its description of itself) is the kit's `composeAppWith`; these are the
 * six things that are.
 */
export const composeApp = composeAppWith({
  imports: [`import { Hono } from "hono";`],
  appType: "Hono",
  // With Hono's handling of an error made the kit's: see `answeredOnHono`.
  create: ["const app = new Hono();", ...answeredOnHono],
  json: (path, expression) => [`app.get(${JSON.stringify(path)}, (c) => c.json(${expression}));`],
  caller: (path) => [
    `app.get(${JSON.stringify(path)}, async (c) =>`,
    "// Who somebody is changes with the request that asks: no cache keeps it.",
    `c.json(await identify(headerOf(c)), 200, { "cache-control": "no-store" }),`,
    ");",
  ],
  // What `headerOf` is written in terms of. Apart from `imports` because the
  // declaration is: a type nothing names does not compile under
  // `noUnusedLocals`.
  callerImports: [`import type { Context } from "hono";`],
  // Hono's own way of getting at the request as it arrived. The kit writes
  // `sentOnce` above it.
  callerDeclarations: [...linesOf, ...headerOf],
  mount: (path, routes) => `app.route(${JSON.stringify(path)}, ${routes});`,
});
