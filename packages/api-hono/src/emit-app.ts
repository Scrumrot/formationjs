import { answeredOnHono, composeAppWith } from "@formationjs/server-kit";

import { headerOf, linesOf } from "./emit-routes.js";

/**
 * The module that mounts a project's resources on one Hono app. Everything
 * about it that is not Hono (the repositories, their factories, the list of
 * paths, its description of itself) is the kit's `composeAppWith`; these are the
 * six things that are.
 *
 * And one that is the app's to say, because only the app that is asked says it:
 * what a route is looked for by. Hono decodes a path first, so `/%6Frders` was
 * `/orders`. That is a second spelling of an address, and a rule made in front
 * of the service by its path (a proxy's, a firewall's) never saw it. The app is
 * made to look by the path as it was sent (`sent`), so a route's own words
 * match only as they are written. A key is still decoded, where it is read.
 */
export const composeApp = composeAppWith({
  imports: [`import { Hono } from "hono";`],
  appType: "Hono",
  declarations: [
    "/**",
    " * The path of a request as it was sent, which is what a route is looked for by.",
    " *",
    " * Left to itself Hono decodes the path first, and `/%6Frders` is then `/orders`:",
    " * an address with a second spelling, which a rule in front of this service that",
    " * goes by the path was never shown. Looked for as it was sent, a route's own",
    " * words match only as they are written. A key is decoded where it is read",
    " * (`c.req.param`), so `/tags/50%25` is still the tag `50%`.",
    " *",
    " * And it is read from the request as Node took it in, which `@hono/node-server`",
    " * passes along as `env.incoming`. What serves a Hono app hands it a URL, and a",
    " * URL has its steps that go nowhere taken out: `/a/../orders` arrived as",
    " * `/orders`, one spelling more. A request line may give the address whole,",
    " * scheme and host first (RFC 9112, 3.2.2), and the path is then what follows",
    " * them. Asked any other way (`app.request(...)` in a test, a runtime that is",
    " * not Node), there is only the URL to go by.",
    " *",
    " * It is the app that is asked which says this. Mounted in an app of your own",
    ' * (`yours.route("/", createApp(...))`), these routes are looked for as yours',
    " * looks: make it with `getPath` too.",
    " */",
    "const sent = (request: Request, options?: { env?: unknown }): string => {",
    "const target: unknown = (options?.env as { incoming?: { url?: unknown } } | undefined)?.incoming",
    "?.url;",
    "",
    `if (typeof target !== "string") return new URL(request.url).pathname;`,
    "",
    String.raw`const [path = ""] = target.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/);`,
    "",
    `return path === "" ? "/" : path;`,
    "};",
    "",
  ],
  // With Hono's handling of an error made the kit's: see `answeredOnHono`.
  create: ["const app = new Hono({ getPath: sent });", ...answeredOnHono],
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
