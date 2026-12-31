import { CONTAINED, composeAppWith, contained } from "@formationjs/server-kit";

/**
 * The module that mounts a project's resources on one Express app. Everything
 * about it that is not Express (the repositories, their factories, the list of
 * paths, its description of itself) is the kit's `composeAppWith`; these are the
 * seven things that are.
 *
 * The app is made to answer a failure as Express does in production, wherever
 * it runs. Left to `NODE_ENV`, which the Dockerfile sets and `node
 * dist/server.js` on a host does not, a 500 was a page with the failure's own
 * words and where in the code it was thrown: what a database said of a
 * statement, to whoever sent the request. A setting and not an error
 * middleware of this module's own: a middleware answers in place of the app's,
 * and this leaves Express's in place, logging as it logs.
 *
 * The setting is about the words of a 500. Which status a failure is answered
 * with is not the app's to settle, since Express reads one off the error it is
 * handed: that is settled where the failure is raised, in each route
 * (`contained`, from the kit, which this module has for the one route of its
 * own that asks `identify`).
 */
export const composeApp = composeAppWith({
  imports: [`import express from "express";`, `import type { Express } from "express";`],
  appType: "Express",
  mountDeclarations: [
    "/**",
    " * A resource's routes, answering at the path they are mounted at and not at that",
    " * path with a slash after it.",
    " *",
    " * Express mounts routes under a prefix, and what is left of `/orders/` and of",
    " * `/orders` once the prefix is taken off is the same `/`: no setting of a router",
    " * tells them apart. So `/orders/` was a second spelling of `/orders`, which a rule",
    " * in front of this service that goes by the path was never shown. Asked here by",
    " * the address as it was sent, it is handed on, to whatever else the app has and",
    " * then to Express's own answer for a path nothing is at.",
    " */",
    "const alone =",
    "(routes: express.RequestHandler): express.RequestHandler =>",
    "(request, response, next) => {",
    `const [path] = request.originalUrl.split("?");`,
    "",
    "if (path === `${request.baseUrl}/`) next();",
    "else routes(request, response, next);",
    "};",
    "",
  ],
  create: [
    "const app = express();",
    "",
    "// An address is spelled one way. Left to itself Express takes `/ORDERS` and",
    "// `/health/` for `/orders` and `/health`, and a rule in front of this service",
    "// that goes by the path is never shown those. Set before anything is mounted:",
    "// the app reads both when it first looks for a route.",
    `app.enable("case sensitive routing");`,
    `app.enable("strict routing");`,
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
    `app.get(${JSON.stringify(path)}, (request, response) =>`,
    "// Whatever `identify` fails with is kept from Express, as it is in every",
    "// resource's routes.",
    `${CONTAINED}(async () => {`,
    "// Who somebody is changes with the request that asks: no cache keeps it.",
    "// And who they are is read from the request as Node took it in: a header sent",
    "// twice is one not sent, which `request.get` could no longer tell.",
    `response.set("cache-control", "no-store").json(await identify((name) => sentOnce(request.rawHeaders, name)));`,
    "}),",
    ");",
  ],
  callerDeclarations: contained("Express"),
  mount: (path, routes) => `app.use(${JSON.stringify(path)}, alone(${routes}));`,
});
