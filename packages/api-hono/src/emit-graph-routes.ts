import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  GRAPH_FACTORY,
  GRAPH_MODULE,
  GRAPH_PATH,
  GRAPH_ROUTES_FACTORY,
  IDENTIFY_TYPE,
  arrivalImport,
  arrivalOf,
  sentOnce,
} from "@formationjs/server-kit";

import { arrival, bodyOf, headerOf, linesOf } from "./emit-routes.js";

/**
 * The one route that answers GraphQL, as a Hono app to mount at its address
 * (`app.route("/graphql", createGraphRoutes(repositories))`).
 *
 * A binding and nothing more, as a resource's routes are. What a request is
 * answered is decided by the kit's graph module, which has no Hono in it.
 * What is written here is how Hono hands over a request's parts, and every
 * part is handed over by the lines a resource's routes are written with: the
 * body is counted as it arrives and read only where the request says it is
 * JSON (`bodyOf`), a header that says who is calling is read so that one sent
 * twice is one not sent (`headerOf`), and how the request arrived is read
 * from Node's own request (`arrival`). So a request to this route is refused
 * for what a request to any other is, and a fix to how one is read is a fix
 * to this.
 *
 * A POST and nothing else. A query in the address of a GET is one a link on
 * any page can have a browser send, and one a proxy keeps in its log.
 */
export type GraphRoutesInput = Readonly<{
  /** Where the app module is, from this one, without an extension: its types are declared there. */
  app: string;
  /** Whether anything the graph answers for asks who is calling, and so whether the route takes `identify`. */
  identifies: boolean;
  /** Whether what the graph reads goes on record, and so whether the route takes `audit`. */
  records: boolean;
}>;

export const emitGraphRoutes = ({ app, identifies, records }: GraphRoutesInput): string =>
  [
    // Node's own: the id a request is given is made with it (`arrivalOf`).
    ...(records ? [arrivalImport, ""] : []),
    `import { Hono } from "hono";`,
    `import type { Context } from "hono";`,
    "",
    `import type { ${[...(records ? [ARRIVED_TYPE, AUDIT_TYPE] : []), ...(identifies ? [IDENTIFY_TYPE] : []), "Repositories"].join(", ")} } from ${JSON.stringify(app)};`,
    `import { MALFORMED, MAX_BODY_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, ${GRAPH_FACTORY}, sendsJson } from "./${GRAPH_MODULE}";`,
    "",
    ...bodyOf,
    ...(identifies || records ? [...sentOnce, ...linesOf] : []),
    ...(identifies ? headerOf : []),
    ...(records ? [...arrivalOf, ...arrival] : []),
    "/**",
    " * The route that answers GraphQL, to mount at its one address:",
    " *",
    ` *     app.route(${JSON.stringify(GRAPH_PATH)}, ${GRAPH_ROUTES_FACTORY}(repositories${identifies ? ", identify" : ""}${records ? ", audit" : ""}));`,
    " *",
    " *   POST /  one query, as JSON: 200 with `data`, and `errors` for each field a",
    " *           handler refused; 400, 408, 413, 415 or 422 for a request that was",
    " *           not run, as a route answers the same refusal",
    " *",
    " * A POST and nothing else: a GET is not answered, whatever its address holds.",
    ` * What a request is answered is decided in \`./${GRAPH_MODULE}\`, which has no Hono in it.`,
    " * This module hands it a request's parts and sends back what it says.",
    ...(identifies
      ? [
          " *",
          " * `identify` is how the app finds out who sent a request. It is asked once",
          " * for a request, where the query reaches anything that asks, and what it",
          " * says is handed to every handler the query asks.",
        ]
      : []),
    ...(records
      ? [
          " *",
          " * `audit` is where what a query reads is put on record: an entry for each",
          " * handler it asks, all under the one request, as a route writes them. Left",
          " * out, nothing is, which is for a test and not for a server.",
        ]
      : []),
    " */",
    `export const ${GRAPH_ROUTES_FACTORY} = (${["repositories: Repositories", ...(identifies ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(records ? [`audit?: ${AUDIT_TYPE}`] : [])].join(", ")}): Hono => {`,
    "const app = new Hono();",
    `const graph = ${GRAPH_FACTORY}(repositories${records ? ", audit" : ""});`,
    "",
    `app.post("/", async (c) => {`,
    "const answer = await graph({",
    "body: await bodyOf(c),",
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
    "// What to come back with, where a handler could not tell who was asking.",
    `if (answer.challenge !== undefined) c.header("WWW-Authenticate", answer.challenge);`,
    "",
    "// What a query answers changes with who asks and with every write: no",
    "// cache keeps it.",
    `return c.json(answer.body, answer.status, { "cache-control": "no-store" });`,
    "});",
    "",
    "return app;",
    "};",
    "",
  ].join("\n");
