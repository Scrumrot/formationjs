import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  IDENTIFY_TYPE,
  TOOLS_FACTORY,
  TOOLS_MODULE,
  TOOLS_PATH,
  TOOLS_ROUTES_FACTORY,
  answeredOnHono,
  arrivalImport,
  arrivalOf,
  sentOnce,
} from "@formationjs/server-kit";
import type { ToolRoutesInput } from "@formationjs/server-kit";

import { arrival, bodyOf, headerOf, linesOf } from "./emit-routes.js";

/**
 * The one route that answers an agent's tools, as a Hono app to mount at its
 * address (`app.route("/mcp", createRoutesForTools(repositories, info))`).
 *
 * A binding and nothing more, as a resource's routes are and as the route
 * that answers GraphQL is. What a request is answered is decided by the kit's
 * tools module, which has no Hono in it. What is written here is how Hono
 * hands over a request's parts, and every part is handed over by the lines a
 * resource's routes are written with: the body is counted as it arrives and
 * read only where the request says it is JSON (`bodyOf`), a header that says
 * who is calling is read so that one sent twice is one not sent (`headerOf`),
 * and how the request arrived is read from Node's own request (`arrival`). So
 * a request to this route is refused for what a request to any other is, and
 * a fix to how one is read is a fix to this.
 *
 * Every method is routed here, and the module says which it answers: a
 * client of the protocol asks for a stream with a GET and ends a session with
 * a DELETE, and is owed an answer that says there is neither.
 */
export const emitToolRoutes = ({ app, identifies, records }: ToolRoutesInput): string =>
  [
    // Node's own: the id a request is given is made with it (`arrivalOf`).
    ...(records ? [arrivalImport, ""] : []),
    `import { Hono } from "hono";`,
    `import type { Context } from "hono";`,
    "",
    `import type { ${["ApiInfo", ...(records ? [ARRIVED_TYPE, AUDIT_TYPE] : []), ...(identifies ? [IDENTIFY_TYPE] : []), "Repositories"].join(", ")} } from ${JSON.stringify(app)};`,
    `import { MALFORMED, MAX_BODY_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, ${TOOLS_FACTORY}, sendsJson } from "./${TOOLS_MODULE}";`,
    "",
    ...bodyOf,
    ...(identifies || records ? sentOnce : []),
    ...linesOf,
    "/**",
    " * Every value a request carries under a header's name, which is given in",
    " * lower case: none for a header that was not sent, and each line of one sent",
    " * more than once. For what is asked of a header by whether it is there at",
    " * all, where reading one sent twice as one not sent would let it through.",
    " */",
    "const sent = (c: Context, name: string): readonly string[] => {",
    "const lines = linesOf(c);",
    "",
    "return lines.filter((_, at) => at % 2 === 1 && lines[at - 1]?.toLowerCase() === name);",
    "};",
    "",
    ...(identifies ? headerOf : []),
    ...(records ? [...arrivalOf, ...arrival] : []),
    "/**",
    " * The route that answers an agent's tools, to mount at its one address:",
    " *",
    ` *     app.route(${JSON.stringify(TOOLS_PATH)}, ${TOOLS_ROUTES_FACTORY}(repositories, info${identifies ? ", identify" : ""}${records ? ", audit" : ""}));`,
    " *",
    " *   POST /  one JSON-RPC message of the Model Context Protocol, as JSON: 200",
    " *           with its answer, also where a tool's handler refused the call; 202",
    " *           for a notification; 400, 403, 408, 413 or 415 for a request no",
    " *           message was read from",
    " *   any other method  405, with `Allow: POST`",
    " *",
    ` * What a request is answered is decided in \`./${TOOLS_MODULE}\`, which has no Hono in it.`,
    " * This module hands it a request's parts and sends back what it says.",
    " * `info` is the name and version the service says of itself.",
    ...(identifies
      ? [
          " *",
          " * `identify` is how the app finds out who sent a request. It is asked for a",
          " * call of a tool whose resource asks, and what it says is handed to the",
          " * handler, as a route hands it.",
        ]
      : []),
    ...(records
      ? [
          " *",
          " * `audit` is where what a tool does is put on record, by the handler it asks,",
          " * as the same request to a route is. Left out, nothing is, which is for a",
          " * test and not for a server.",
        ]
      : []),
    " */",
    `export const ${TOOLS_ROUTES_FACTORY} = (${["repositories: Repositories", "info: ApiInfo", ...(identifies ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(records ? [`audit?: ${AUDIT_TYPE}`] : [])].join(", ")}): Hono => {`,
    "const app = new Hono();",
    ...answeredOnHono,
    `const tools = ${TOOLS_FACTORY}(repositories, info${records ? ", audit" : ""});`,
    "",
    `app.all("/", async (c) => {`,
    "const answer = await tools({",
    "method: c.req.method,",
    "sent: (name) => sent(c, name),",
    "// Asked for by the module, and only for a request it answers.",
    "body: () => bodyOf(c),",
    ...(identifies
      ? [
          "// `async`, so that an `identify` that throws where it stands has failed as",
          "// one that rejects has.",
          "who: async () => identify(headerOf(c)),",
        ]
      : []),
    ...(records ? ["arrived: arrival(c),"] : []),
    "});",
    "",
    "// What a call answers changes with who asks and with every write: no cache",
    "// keeps it.",
    `c.header("cache-control", "no-store");`,
    "",
    "// A notification: taken, with nothing to say.",
    "if (answer.status === 202) return c.body(null, 202);",
    "",
    "// Which method is answered, for a request that used another.",
    `if (answer.allow !== undefined) c.header("Allow", answer.allow);`,
    "// What to come back with, where a handler could not tell who was asking.",
    `if (answer.challenge !== undefined) c.header("WWW-Authenticate", answer.challenge);`,
    "",
    "return c.json(answer.body, answer.status);",
    "});",
    "",
    "return app;",
    "};",
    "",
  ].join("\n");
