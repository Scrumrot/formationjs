import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  CONTAINED,
  CONTENT_TYPE_OF,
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

import { arrival } from "./emit-routes.js";

/**
 * The one route that answers GraphQL, as an Express router to mount at its
 * address (`app.use("/graphql", createGraphRoutes(repositories))`).
 *
 * A binding and nothing more, as a resource's routes are. What a request is
 * answered is decided by the kit's graph module, which has no Express in it.
 * What is written here is how Express hands over a request's parts: a header
 * that says who is calling is read so that one sent twice is one not sent
 * (`sentOnce`), and how the request arrived is read from the socket
 * (`arrival`), each by the lines a resource's routes are written with.
 *
 * It has to answer what the Hono binding answers, to the byte, so three
 * things a resource's routes leave to Express are taken from it here.
 *
 * - **A body.** A resource's routes read one with Express's own parser, which
 *   inflates a compressed body and decodes by the charset the request
 *   declares. This route reads the bytes off Node's request itself, as UTF-8
 *   and counted as they arrive (`nodeBodyOf`, the kit's, which the Fastify
 *   bindings read with too). A query is then one text to this service and to
 *   whatever stood in front of it and read it first: declared as UTF-16 or as
 *   EBCDIC, or compressed, it was a query Express ran and a proxy could not
 *   read. The one thing kept of Express's way is a body some parser of the
 *   app's has already read, which is used as that parser left it: see
 *   `queryBodyOf`.
 * - **The address.** Express finds a mounted router by the letters of its
 *   path whatever their case, and with or without a slash after it. So
 *   `/GraphQL` and `/graphql/` would both be this route, where on Hono and
 *   Fastify nothing is served at either, and a rule something in front keeps
 *   for `/graphql` is kept for neither. The router lets through a request to
 *   the address as it is written and no other: see `here`.
 * - **OPTIONS.** Express answers that itself for a path a route is on, with
 *   the methods the route takes. The same guard sends it on before the route
 *   is reached, so it is answered as any address the app has nothing at.
 *
 * What is left to Express is what it answers where no route is asked at all:
 * 404 as a page of its own, for a GET, a HEAD or any other method at the
 * address, as for every address the app has nothing at. Hono answers those
 * 404 in its own words. One more is Express's and is not taken from it: the
 * address with a letter of it written as an escape (`/%67raphql`). Express
 * looks for a router by the path as it was sent, so that is no address here,
 * where Hono and Fastify read it as `/graphql`. A request refused that
 * another framework would have answered is the safe way round.
 *
 * And a failure, of `identify`, of a handler or of the record, is answered by
 * Express's own error handling, which the app module formation generates has
 * answer 500 and no more. What Express is handed is not what failed: it reads
 * a status and headers off an error, and a failure can carry both. The route
 * runs inside the kit's `contained` (`emit-failure.ts` there says why), which
 * writes the failure down and hands on an error that says nothing.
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
    `import { Router } from "express";`,
    `import type { ${["Request", ...(records ? ["Response"] : [])].join(", ")} } from "express";`,
    "",
    `import type { ${[...(records ? [ARRIVED_TYPE, AUDIT_TYPE] : []), ...(identifies ? [IDENTIFY_TYPE] : []), "Repositories"].join(", ")} } from ${JSON.stringify(app)};`,
    `import { MALFORMED, MAX_BODY_BYTES, TIMED_OUT, TOO_LARGE, UNSUPPORTED, ${GRAPH_FACTORY}, sendsJson } from "./${GRAPH_MODULE}";`,
    "",
    ...nodeBodyOf,
    "/**",
    " * A request's body, for the query in it: read off the request as it arrives",
    " * (`bodyOf`), unless a parser the app listed ahead of this route has read it",
    " * already.",
    " *",
    " * A body can be read once. An app that parses one for every route",
    " * (`app.use(express.json())`) leaves what it made of it on `request.body` and",
    " * nothing on the wire, so that is what is used: under whatever limit that",
    " * parser kept, in whatever charset and encoding it read, and with a body it",
    " * refused answered by Express before this route is asked. A body of nothing",
    " * is then `{}`, which is what that parser makes of one.",
    " *",
    " * A parser that left text (`express.text()`) or bytes (`express.raw()`, as an",
    " * app lists that checks what a request was signed with) has left the parsing",
    " * to do, and it is done here: bytes are read as UTF-8, as a body off the wire",
    " * is, and the text is parsed. Bytes are not a parsed body. Taken for one, each",
    " * byte was a name the request does not have, and no query could be run. The",
    " * app module formation generates lists no parser.",
    " *",
    " * Only where the request says its body is JSON, and says it once, as for one",
    " * read here: a form another parser turned into a value is not a query, and is",
    " * answered as a body that was not read.",
    " */",
    "const queryBodyOf = async (request: Request): Promise<unknown> => {",
    "const kept: unknown = request.body;",
    "",
    `if (kept === undefined || !sendsJson(${CONTENT_TYPE_OF}(request.rawHeaders))) return bodyOf(request);`,
    "",
    "// Asked of the value and not of where it was made (`instanceof`): bytes are",
    "// bytes whichever set of globals their `Buffer` came from.",
    "const text =",
    `typeof kept === "string"`,
    "? kept",
    ": ArrayBuffer.isView(kept)",
    "? new TextDecoder().decode(new Uint8Array(kept.buffer, kept.byteOffset, kept.byteLength))",
    ": undefined;",
    "",
    "if (text === undefined) return kept;",
    "",
    "try {",
    "return JSON.parse(text) as unknown;",
    "} catch {",
    "return MALFORMED;",
    "}",
    "};",
    "",
    "/**",
    " * Whether a request came to this route's own address, as it is written:",
    ` * \`${GRAPH_PATH}\` at the end of where the router is mounted, and nothing after it.`,
    " *",
    " * Express finds a mounted router by the letters of its path whatever their",
    ` * case, and with or without a slash after them, so \`/GraphQL\` and \`${GRAPH_PATH}/\``,
    " * both reach this router. Neither is the address: whatever stands in front of",
    ` * this service and keeps a rule for \`${GRAPH_PATH}\` keeps none for those.`,
    " *",
    " * The router is not told where it was mounted, only which part of the path",
    " * as it was sent was taken for that (`baseUrl`). So what is held to its",
    ` * letters is the \`${GRAPH_PATH}\` the path ends in. Anything an app mounts it under`,
    " * comes before that, and is found as Express finds every path.",
    " *",
    " * The path is what is left of the address once what is not path is off it.",
    " * A request line may give the address whole, scheme and host first (`POST",
    ` * http://host${GRAPH_PATH}\`), which a server has to take, and Express does: it`,
    " * finds this router by the path in it. And a path ends where what is asked",
    " * after it begins (`?`), or at a `#`, which Express ends one at too. Compared",
    " * with all of that still on, a request Express had rightly brought here was",
    " * turned away.",
    " */",
    "const here = (request: Request): boolean => {",
    `const [path = ""] = request.originalUrl.replace(/^[a-z][a-z0-9+.-]*:\\/\\/[^/?#]*/i, "").split(/[?#]/);`,
    "",
    `return path === request.baseUrl && path.endsWith(${JSON.stringify(GRAPH_PATH)});`,
    "};",
    "",
    ...contained("Express"),
    ...(identifies || records ? sentOnce : []),
    ...(records ? [...arrivalOf, ...arrival] : []),
    "/**",
    " * The route that answers GraphQL, to mount at its one address:",
    " *",
    ` *     app.use(${JSON.stringify(GRAPH_PATH)}, ${GRAPH_ROUTES_FACTORY}(repositories${identifies ? ", identify" : ""}${records ? ", audit" : ""}));`,
    " *",
    " *   POST /  one request, as JSON: 200 with `data`, and `errors` for each field a",
    " *           handler refused; 400, 408, 413, 415 or 422 for a request that was",
    " *           not run, as a route answers the same refusal",
    " *",
    " * A POST and nothing else: a GET is not answered, whatever its address holds.",
    " * Nor is the address in other letters, or with a slash after it. It answers where",
    ` * the path it is mounted at ends in \`${GRAPH_PATH}\`, and nowhere else. What an app puts`,
    " * before that in the path is the app's own, and Express finds it in any case.",
    ` * What a request is answered is decided in \`./${GRAPH_MODULE}\`, which has no Express in it.`,
    " * This module hands it a request's parts and sends back what it says. A",
    " * failure (a database that is down, say) is a 500 from Express's own error",
    " * handling, which is where Express 5 sends any async handler that rejects.",
    " * What it failed with is written down here first, and kept from Express: see",
    ` * \`${CONTAINED}\`.`,
    " *",
    " * A body that is refused (not said to be JSON, or over the limit) is let run",
    " * out unread, so that its answer can be read. Whatever serves this app should",
    " * then close the connection that answer went out on. A project formation",
    " * creates does: its `src/listen.ts` lists the `closing` listener of its",
    " * `src/timeout.ts`. Served by a server of your own, add that listener or one",
    " * like it. Without it the rest of a refused body is read and dropped for as",
    " * long as the client goes on sending it, or until Node gives up on the",
    " * request (`requestTimeout`, five minutes unless the server was told another).",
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
    `export const ${GRAPH_ROUTES_FACTORY} = (${["repositories: Repositories", ...(identifies ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(records ? [`audit?: ${AUDIT_TYPE}`] : [])].join(", ")}): Router => {`,
    "const router = Router();",
    `const graph = ${GRAPH_FACTORY}(repositories${records ? ", audit" : ""});`,
    "",
    "// A POST to the address itself goes on to the route. Anything else leaves",
    "// this router as if it were not mounted, and is answered as the app answers",
    "// an address it has nothing at. Before the route, and not in it: Express",
    "// answers an OPTIONS itself once it has come to a route on the path.",
    "router.use((request, _response, next) => {",
    `if (request.method === "POST" && here(request)) next();`,
    `else next("router");`,
    "});",
    "",
    `router.post("/", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    "const answer = await graph({",
    "body: await queryBodyOf(request),",
    ...(identifies
      ? [
          "// Read from the request as Node took it in, which Express always has: a",
          "// header sent twice is one not sent, which `request.get` could no longer",
          "// tell. `async`, so that an `identify` that throws where it stands has",
          "// failed as one that rejects has.",
          "who: async () => identify((name) => sentOnce(request.rawHeaders, name)),",
        ]
      : []),
    ...(records ? ["arrived: arrival(request, response),"] : []),
    "});",
    "",
    "// What to come back with, where a handler could not tell who was asking.",
    `if (answer.challenge !== undefined) response.set("WWW-Authenticate", answer.challenge);`,
    "",
    "// What a query answers changes with who asks and with every write: no",
    "// cache keeps it.",
    `response.status(answer.status).set("cache-control", "no-store").json(answer.body);`,
    "}),",
    ");",
    "",
    "return router;",
    "};",
    "",
  ].join("\n");
