import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  CONTAINED,
  GRAPH_FACTORY,
  GRAPH_MODULE,
  GRAPH_PATH,
  GRAPH_ROUTES_FACTORY,
  IDENTIFY_TYPE,
  arrivalImport,
  arrivalOf,
  contained,
  nodeBodyImport,
  nodeBodyOf,
  sentOnce,
} from "@formationjs/server-kit";
import type { GraphRoutesInput } from "@formationjs/server-kit";

import { arrival, ownParser } from "./emit-routes.js";

/**
 * The one route that answers GraphQL, as a Fastify plugin to register at its
 * address (`app.register(createGraphRoutes(repositories), { prefix:
 * "/graphql" })`).
 *
 * A binding and nothing more, as a resource's routes are. What a request is
 * answered is decided by the kit's graph module, which has no Fastify in it.
 * What is written here is how Fastify hands over a request's parts, and every
 * part is handed over by the lines a resource's routes are written with: the
 * plugin's own parser leaves a body unread, the body is counted as it arrives
 * off Node's request and read only where the request says it is JSON
 * (`nodeBodyOf`, the kit's), a header that says who is calling is read so
 * that one sent twice is one not sent (`sentOnce`), and how the request
 * arrived is read from the socket (`arrival`).
 *
 * It has to answer what the Hono binding answers, to the byte, so two things
 * a resource's routes leave to Fastify are taken from it here.
 *
 * - **A type that is no media type.** Fastify reads a request's
 *   `Content-Type` before it has anything to hand the body to, and answers
 *   one it cannot read as a media type itself (`json`, or nothing at all
 *   between the colon and the line's end): 415, in its own words. The plugin
 *   has an error handler of its own for that one refusal, which answers what
 *   the route answers: the kit's 415, for a body that was not read. Anything
 *   else it is handed goes on to the app's own handler, unchanged.
 * - **A slash after the address.** Under a prefix, Fastify gives a route at
 *   `/` two addresses, with the slash and without. The route says it has the
 *   one (`prefixTrailingSlash`), so `/graphql/` is an address nothing is
 *   served at, as it is on Hono.
 *
 * What is left to Fastify is what it answers where no route is asked at all:
 * a GET, a HEAD or any other method at the address, which finds no route and
 * is answered 404 in Fastify's words, as every address the app has nothing at
 * is. Hono answers those 404 in its own.
 *
 * And a failure, of `identify`, of a handler or of the record, is answered by
 * the app's error handler, which the app module formation generates has
 * answer 500 and no more. What that handler is handed is not what failed.
 * Fastify reads a status, headers and a code off an error, and a failure can
 * carry all three: one with a 4xx was answered as a refusal of Fastify's
 * own, in the failure's words, and one with the code of the refusal this
 * plugin answers itself had the plugin ask the graph a second time. The route
 * runs inside the kit's `contained` (`emit-failure.ts` there says why), which
 * writes the failure down and hands on an error that says nothing. So the
 * plugin's own error handler is only ever handed what Fastify raised.
 *
 * One thing is not the route's to do, and the generated comment says so.
 * A body that was refused unread, or past the limit, is let run out so that
 * its answer can be read, and it runs out for as long as the client sends it.
 * Ending that is for what serves the app: a created project's `closing`
 * listener (`src/timeout.ts`) closes the connection such an answer went out
 * on. `@hono/node-server` cuts such a connection off itself after half a
 * second, which is why this is said under Express and Fastify and not there.
 *
 * A POST and nothing else. A query in the address of a GET is one a link on
 * any page can have a browser send, and one a proxy keeps in its log.
 */
export const emitGraphRoutes = ({ app, identifies, records }: GraphRoutesInput): string =>
  [
    // Node's own: the id a request is given is made with it (`arrivalOf`).
    ...(records ? [arrivalImport] : []),
    nodeBodyImport,
    "",
    `import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";`,
    "",
    `import type { ${[...(records ? [ARRIVED_TYPE, AUDIT_TYPE] : []), ...(identifies ? [IDENTIFY_TYPE] : []), "Repositories"].join(", ")} } from ${JSON.stringify(app)};`,
    `import { MALFORMED, MAX_BODY_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, ${GRAPH_FACTORY}, sendsJson } from "./${GRAPH_MODULE}";`,
    "",
    ...nodeBodyOf,
    ...contained("Fastify"),
    ...(identifies || records ? sentOnce : []),
    ...(records ? [...arrivalOf, ...arrival] : []),
    "/**",
    " * Whether what Fastify refused a request for was its `Content-Type`: one it",
    " * could not read as a media type. Fastify says which refusal it is in the",
    " * `code` of the error it raises.",
    " */",
    "const noMediaType = (refused: unknown): boolean =>",
    `typeof refused === "object" &&`,
    "refused !== null &&",
    `"code" in refused &&`,
    `refused.code === "FST_ERR_CTP_INVALID_MEDIA_TYPE";`,
    "",
    "/**",
    " * The route that answers GraphQL, to register at its one address:",
    " *",
    ` *     app.register(${GRAPH_ROUTES_FACTORY}(repositories${identifies ? ", identify" : ""}${records ? ", audit" : ""}), { prefix: ${JSON.stringify(GRAPH_PATH)} });`,
    " *",
    " *   POST /  one request, as JSON: 200 with `data`, and `errors` for each field a",
    " *           handler refused; 400, 408, 413, 415 or 422 for a request that was",
    " *           not run, as a route answers the same refusal",
    " *",
    " * A POST and nothing else: a GET is not answered, whatever its address holds.",
    " * Nor is the address with a slash after it.",
    ` * What a request is answered is decided in \`./${GRAPH_MODULE}\`, which has no Fastify in it.`,
    " * This module hands it a request's parts and sends back what it says. A",
    " * failure (a database that is down, say) is a 500 from whatever answers a",
    " * failure in the app this is registered on. What it failed with is written",
    ` * down here first, and kept from Fastify: see \`${CONTAINED}\`.`,
    " *",
    " * A body that is refused (not said to be JSON, or over the limit) is let run",
    " * out unread, so that its answer can be read. Whatever serves this app should",
    " * then close the connection that answer went out on. A project formation",
    " * creates does: its `src/listen.ts` lists the `closing` listener of its",
    " * `src/timeout.ts`. Served by a server of your own, add that listener or one",
    " * like it. Without it the rest of a refused body is read and dropped for as",
    " * long as the client goes on sending it: Fastify sets no limit on how long a",
    " * request may take to arrive (`requestTimeout`) unless it is given one.",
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
          " * `audit` is where what a request asks is put on record, by the handlers it",
          " * asks, all under the one request: what a route would have put there and",
          " * nothing else. Left out, nothing is, which is for a test and not for a",
          " * server.",
        ]
      : []),
    " */",
    `export const ${GRAPH_ROUTES_FACTORY} =`,
    `(${["repositories: Repositories", ...(identifies ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(records ? [`audit?: ${AUDIT_TYPE}`] : [])].join(", ")}): FastifyPluginAsync =>`,
    // `async`, with or without an `await` in it: a plugin that returns no
    // promise has to call a callback instead, and this one has nothing to
    // wait for.
    "async (app) => {",
    `const graph = ${GRAPH_FACTORY}(repositories${records ? ", audit" : ""});`,
    "/**",
    " * What a request is answered: its parts handed over, and what the graph says",
    ` * sent back. Inside \`${CONTAINED}\`, so that whatever it fails with is no error`,
    " * the handler below could take for one of Fastify's.",
    " */",
    `const answered = (request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> =>`,
    `${CONTAINED}(async () => {`,
    "const answer = await graph({",
    "body: await bodyOf(request.raw),",
    ...(identifies
      ? [
          "// Read from the request as Node took it in (`request.raw`): a header sent",
          "// twice is one not sent, which `request.headers` could no longer tell.",
          "// `async`, so that an `identify` that throws where it stands has failed as",
          "// one that rejects has.",
          "who: async () => identify((name) => sentOnce(request.raw.rawHeaders, name)),",
        ]
      : []),
    ...(records ? ["arrived: arrival(request, reply),"] : []),
    "});",
    "",
    "// What to come back with, where a handler could not tell who was asking.",
    `if (answer.challenge !== undefined) void reply.header("www-authenticate", answer.challenge);`,
    "",
    "// What a query answers changes with who asks and with every write: no",
    "// cache keeps it.",
    `return reply.code(answer.status).header("cache-control", "no-store").send(answer.body);`,
    "});",
    "",
    "// Fastify reads and parses a JSON body before a route is asked, and answers",
    "// one it refuses itself: one that is not JSON, one with nothing in it, one",
    "// that holds a prototype key. Inside this plugin, and nowhere else in the",
    "// app, a body of any type is left unread instead, and the route reads it",
    "// off the request (`bodyOf`). A plugin is a scope of its own, so the app's",
    "// other routes keep the parsers they had.",
    // The statements a resource's routes are written with, under words of this
    // route's own: there the body is read once a handler knows the caller may
    // send one, and here it is read first.
    ...ownParser.filter((line) => !line.startsWith("//")),
    "// Fastify reads a request's `Content-Type` before it asks that parser, and",
    "// answers one that is no media type itself: 415, in its own words. Such a",
    "// request is answered here as the route answers it, which is as one whose",
    "// body was not said to be JSON and was not read. Anything else Fastify hands",
    "// over is the app's to answer, and goes on to it as it came. A failure of the",
    "// route itself is never that refusal, whatever code it carried: it comes here",
    "// as the error `contained` made of it, which has none.",
    "app.setErrorHandler(async (refused: unknown, request, reply) => {",
    "if (!noMediaType(refused)) throw refused;",
    "",
    "return answered(request, reply);",
    "});",
    "",
    "// At the address and not at the address with a slash after it, which is",
    "// what Fastify adds for a route at `/` under a prefix unless it is told.",
    `app.post("/", { prefixTrailingSlash: "no-slash" }, answered);`,
    "};",
    "",
  ].join("\n");
