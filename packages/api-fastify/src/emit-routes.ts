import type { Operation, Resource } from "@formationjs/resource";
import { cursorOrders, supports } from "@formationjs/resource";
import type { ApiAdapter, ApiAdapterInput } from "@formationjs/server-kit";
import { answersRecord } from "@formationjs/server-kit";
import type { CallerArgument } from "@formationjs/server-kit";
import {
  ARRIVAL_OF,
  ARRIVED_TYPE,
  AUDIT_ENTRY_TYPE,
  AUDIT_TYPE,
  IDENTIFY_TYPE,
  REQUEST_ID_HEADER,
  ROUTES_MODULE,
  access,
  UNIDENTIFIED,
  arrivalImport,
  askedFor,
  askedLines,
  arrivalOf,
  auditNote,
  followArgument,
  followNote,
  follows,
  FOLLOWING_TYPE,
  keyText,
  nounOf,
  onRecord,
  putsOnRecord,
  readsBody,
  sentOnce,
} from "@formationjs/server-kit";

/**
 * A resource's HTTP surface, as a Fastify plugin to register wherever the
 * resource lives (`app.register(createOrderRoutes(repository), { prefix:
 * "/orders" })`).
 *
 * Like every API adapter, this is a binding and nothing more. What each
 * operation answers is decided by the kit's handlers module; what is written
 * here is how Fastify hands over a request's parts and how an answer becomes
 * Fastify's reply.
 *
 * Two things about Fastify decide the shape of the output.
 *
 * - **A body.** Fastify parses a JSON body before a route is asked, and
 *   answers one it cannot parse, one over its own limit and one of a type it
 *   has no parser for, in its own words. So the plugin takes Fastify's parsers
 *   out and puts one of its own in, which reads any body as text and counts
 *   it against the limit the handlers declare. That is possible without
 *   touching the rest of the app because a plugin is a scope of its own:
 *   parsers changed inside it are changed for its routes alone. Whatever is
 *   wrong with a body is then a marker passed in the body's place, and the
 *   handlers answer it as they do for any other binding.
 * - **A plugin, not a router.** Fastify has no router object to hand back. A
 *   set of routes is a function that is given an instance and adds to it, so
 *   that is what the factory returns.
 *
 * One thing is left to Fastify that the other bindings take on, because a
 * plugin cannot reach it. Fastify decodes a path before it looks for a route,
 * and answers one it cannot decode (`/orders/%zz`) itself, with a 400: no
 * route is found for it, so no route's code runs. The other bindings hand
 * such a key to a handler, which says it names no record (404). The golden
 * project pins the difference by name (examples/golden-api/src/routes.test.ts).
 * It is a difference for routes registered by hand only: the instance can be
 * made to rewrite a path first, and the app module generated for a project
 * makes it so (see `emit-app.ts`).
 * Fastify also reads the bytes of a body as UTF-8 and looks at no header that
 * says otherwise, as Hono does and Express does not.
 *
 * Where a resource asks who is calling, the routes are handed the app's
 * `identify` beside the repository, and each one finds the caller before it
 * calls its handler. Whether the caller may is the handler's first question
 * and its answer. The one thing sent from here is the `WWW-Authenticate`
 * header of a 401, whose value the answer carries.
 *
 * The headers `identify` reads are read from `request.raw.rawHeaders`, through
 * the kit's `sentOnce`, and not from `request.headers`: a header sent twice is
 * then one not sent (the kit's `emit-headers.ts` says why). Fastify hands on
 * Node's own request, so the request as it arrived is always there, and
 * `inject`, which has no socket, makes up the same list out of what it is
 * given.
 *
 * Where a request is put on record, its route also finds out how it arrived
 * and hands the handler that last: see `arrival`.
 */

/**
 * How a request arrived, for a route whose request is put on record: the kit's
 * `arrivalOf` (`emit-arrival.ts` there says what is in it and why), handed the
 * two things that are Fastify's to find.
 *
 * The headers are read from where they are for `identify`:
 * `request.raw.rawHeaders`, the lines as Node took them in. `arrivalOf` is
 * handed the lines themselves, since it reads an id through `sentOnce` and
 * where the request is said to have come from as it arrived.
 *
 * The address is the socket's (`request.raw.socket.remoteAddress`), and not
 * `request.ip`. That one is the socket's address only until somebody sets
 * `trustProxy`, and from then on it is read out of `X-Forwarded-For`: a
 * setting made for some other reason would turn what the record calls the
 * server's own knowledge into a header's word, and nothing in an entry would
 * show it had.
 *
 * `inject` has no socket and makes one up, with an address of its own
 * choosing (127.0.0.1, unless the test says another). So a test that asks the
 * app that way reads a `peer` that is `inject`'s word. The generated comment
 * says so: it is the one place an entry names an address no connection had.
 *
 * The id goes out as a header from here, set before the handler is asked, so
 * the answer carries it whatever the answer turns out to be.
 */
const arrival: readonly string[] = [
  "/**",
  " * How a request arrived, to go on record with what it is answered: the id",
  " * this service gives it, the address it came from, and what its headers",
  ` * said of either. The id is sent back as the \`${REQUEST_ID_HEADER}\` header of the answer,`,
  " * whatever the answer is, so a caller's report can be joined to the entry.",
  " *",
  " * The address is the one at the other end of the socket. It is not",
  " * `request.ip`, which Fastify reads out of a header once `trustProxy` is set.",
  " * Asked through `inject`, which has no connection, it is the address `inject`",
  " * makes up (127.0.0.1 unless a test names another).",
  " */",
  `const arrival = (request: FastifyRequest, reply: FastifyReply): ${ARRIVED_TYPE} => {`,
  `const arrived = ${ARRIVAL_OF}(request.raw.rawHeaders, request.raw.socket.remoteAddress);`,
  "",
  `void reply.header(${JSON.stringify(REQUEST_ID_HEADER)}, arrived.request);`,
  "",
  "return arrived;",
  "};",
  "",
];

/** Whether any route reads a key out of the path. */
const addressesOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "delete");

/**
 * A list that is followed: a body that goes on, handed to Fastify as the stream
 * it is. Ahead of the rest, and with the one header a refusal to open one has.
 */
const eventsSent: readonly string[] = [
  "// The list followed: events, for as long as it is.",
  `if ("events" in answer) return reply.code(200).headers(EVENT_HEADERS).send(answer.events);`,
  `if ("retryAfter" in answer) void reply.header("retry-after", String(answer.retryAfter));`,
  "",
];

/** The route's own part of following a list: who asks for it, and for which requests. */
const followed = (guarded: boolean): readonly string[] => [
  "// Or as events that go on, where `Accept` asks to follow it. A GET alone: a HEAD",
  "// has no body to wait for, and is answered as the page would be.",
  `if (request.method === "GET" && asksForEvents(request.headers.accept))`,
  `return send(request, reply, await handlers.follow(${guarded ? "() => caller(request), " : ""}request.url, arrival(request, reply)));`,
  "",
];

/**
 * Turning an answer into a reply. Each branch is emitted only when the
 * resource has the operation that produces it: comparing a status the answer
 * type does not have is a compile error in the project the code lands in.
 */
const send = ({ resource, server }: ApiAdapterInput): readonly string[] => [
  "/** Fastify's reply for an answer. Everything it says was decided in `./handlers`. */",
  "const send = (",
  `${supports(resource, "create") ? "request" : "_request"}: FastifyRequest,`,
  "reply: FastifyReply,",
  `answer: ${follows(resource) ? server.names.followAnswerType : server.names.answerType},`,
  "): FastifyReply => {",
  ...(follows(resource) ? eventsSent : []),
  ...(supports(resource, "list")
    ? [
        "// A list as a file: what to save it as, and how many records the list has in",
        "// all, which the file cannot say of itself.",
        `if ("csv" in answer)`,
        "return reply",
        ".code(200)",
        ".headers({",
        `"content-type": "text/csv; charset=utf-8",`,
        `"content-disposition": \`attachment; filename="\${answer.filename}"\`,`,
        `"x-total-count": String(answer.total),`,
        "})",
        ".send(answer.csv);",
      ]
    : []),
  ...(supports(resource, "delete")
    ? ["if (answer.status === 204) return reply.code(204).send();"]
    : []),
  ...(supports(resource, "create")
    ? [
        "// A create's 201 has a location, and a file of records' has none.",
        `if ("location" in answer) {`,
        "// The path the request came to is the path these routes are registered",
        "// under, as it was asked for and not as a pattern.",
        `const [path = ""] = request.url.split("?");`,
        "",
        `void reply.header("location", \`\${path.replace(/\\/$/, "")}/\${answer.location}\`);`,
        "}",
      ]
    : []),
  ...(answersRecord(resource)
    ? [
        "// A record's version, for a caller to send back as `If-Match`.",
        `if ("etag" in answer) void reply.header("etag", answer.etag);`,
      ]
    : []),
  ...(server.guard === undefined
    ? []
    : [
        "// What to come back with. A 401 that does not say leaves a client to guess.",
        `if (answer.status === 401) void reply.header("www-authenticate", answer.challenge);`,
      ]),
  "",
  "return reply.code(answer.status).send(answer.body);",
  "};",
  "",
];

/**
 * Reading a body, emitted only where an operation takes one.
 *
 * The read goes one chunk per call to itself, with no loop and no variable
 * reassigned. It is not recursion that can run out of stack: every call
 * follows an `await`, which starts it on a fresh one.
 *
 * Past the limit it stops keeping what arrives and lets the rest run out
 * unread. A body is the connection it arrives on: left with bytes nobody
 * takes, a client that sends all of a body before it reads a reply waits on a
 * server that has stopped listening. The iterator is asked not to destroy the
 * stream when it is let go of, for the same reason the Hono binding does not
 * cancel one: destroying it closes the connection the answer has yet to go
 * out on.
 */
const bodyOf: readonly string[] = [
  "/**",
  " * A body as text, counted as it arrives and kept no further once it is over",
  " * the limit: then `TOO_LARGE`. Reading all of it first and measuring it after",
  " * would hold whatever was sent in memory, which is what a limit is there to",
  " * prevent. A length the request states is not asked for: it is only a claim.",
  " */",
  "const textOf = async (payload: IncomingMessage): Promise<string | typeof TOO_LARGE> => {",
  "const chunks = payload.iterator({ destroyOnReturn: false });",
  "const decoder = new TextDecoder();",
  "// One chunk per turn, carrying the text so far and how many bytes it took.",
  "const read = async (text: string, size: number): Promise<string | typeof TOO_LARGE> => {",
  "const chunk = await chunks.next();",
  "",
  "if (chunk.done === true) return `${text}${decoder.decode()}`;",
  "",
  "const bytes: Uint8Array = chunk.value;",
  "",
  "if (size + bytes.byteLength > MAX_BODY_BYTES) {",
  "// The rest is let run out unread, and the stream is not destroyed: the",
  "// answer has yet to go out on the connection it is.",
  "await chunks.return?.();",
  "payload.resume();",
  "",
  "return TOO_LARGE;",
  "}",
  "",
  "return read(`${text}${decoder.decode(bytes, { stream: true })}`, size + bytes.byteLength);",
  "};",
  "",
  `return read("", 0);`,
  "};",
  "",
  "/**",
  " * Whether a body could not be read because the request was out of time:",
  " * whether what the read failed with, or anything that names as its cause, has",
  " * the code `ETIMEDOUT`. Whatever serves these routes ends a request that way",
  " * when its time is up, and the code is all the two have to agree on.",
  " */",
  "const outOfTime = (cause: unknown): boolean =>",
  `typeof cause === "object" &&`,
  "cause !== null &&",
  `(("code" in cause && cause.code === "ETIMEDOUT") || ("cause" in cause && outOfTime(cause.cause)));`,
  "",
  "/**",
  " * A request's body as JSON, read off the request as Node has it when this is",
  " * called and not before. In its place, `TOO_LARGE` for a body over the limit,",
  " * `TIMED_OUT` for one the request ran out of time before reading, and",
  " * `MALFORMED` for one that is not JSON or was not sent: what each is answered",
  " * with is the handlers' to say.",
  " *",
  " * Only a body the request says is JSON (`sendsJson`). Any other is not read",
  " * at all, and `UNSUPPORTED` is passed in its place: asked first, before a",
  " * byte of it is taken, so that a body a page of another site had a browser",
  " * send, which cannot be called JSON, is never parsed.",
  " */",
  "const bodyOf = async (payload: IncomingMessage): Promise<unknown> => {",
  `if (!sendsJson(payload.headers["content-type"])) return UNSUPPORTED;`,
  "",
  "try {",
  "const text = await textOf(payload);",
  "",
  "return text === TOO_LARGE ? TOO_LARGE : (JSON.parse(text) as unknown);",
  "} catch (cause) {",
  "// Out of time, or else not JSON, nothing at all, or a body that stopped",
  "// arriving part way: no JSON was sent.",
  "return outOfTime(cause) ? TIMED_OUT : MALFORMED;",
  "}",
  "};",
  "",
];

/**
 * Reading a file of records, emitted only where a create takes one: off the
 * request as Node has it, as `bodyOf` reads a JSON body, as bytes counted to
 * `MAX_CSV_BYTES` and kept no further. The chunks are kept as they arrive and
 * joined once, at the end: a file joined a chunk at a time would be copied
 * whole for every chunk.
 */
const fileOf: readonly string[] = [
  "/**",
  " * Room for what has arrived of a body and for what is arriving: at least",
  " * twice the room there was, so that however small the chunks are, what is",
  " * copied in all is no more than twice what arrived; and never more room than",
  " * a file may be.",
  " */",
  "const roomFor = (held: Uint8Array, size: number, end: number): Uint8Array => {",
  "const room = new Uint8Array(Math.min(MAX_CSV_BYTES, Math.max(end, held.byteLength * 2)));",
  "",
  "room.set(held.subarray(0, size));",
  "",
  "return room;",
  "};",
  "",
  "/**",
  " * A body as bytes, counted as it arrives and kept no further once it is over",
  " * `MAX_CSV_BYTES`: then `TOO_LARGE`.",
  " *",
  " * A turn for each chunk, and none of them waiting on the next. A turn that",
  " * answered with the turn after it would be held until the last had answered,",
  " * and a body can be sent a byte at a time: five million turns, held at once.",
  " * So each asks for the next and is done with. What has arrived is kept in one",
  " * place, which is written into and made larger when it is full (`roomFor`),",
  " * and not as a list of chunks, which would be as long as the turns.",
  " */",
  "const bytesOf = (payload: IncomingMessage): Promise<Uint8Array | typeof TOO_LARGE> =>",
  "new Promise((resolve, reject) => {",
  "const chunks = payload.iterator({ destroyOnReturn: false });",
  "const turn = (held: Uint8Array, size: number): void => {",
  "chunks",
  ".next()",
  ".then(async (chunk) => {",
  "if (chunk.done === true) {",
  "resolve(held.subarray(0, size));",
  "",
  "return;",
  "}",
  "",
  "const bytes: Uint8Array = chunk.value;",
  "const end = size + bytes.byteLength;",
  "",
  "if (end > MAX_CSV_BYTES) {",
  "// Let run out unread, and not destroyed, as `textOf` does.",
  "await chunks.return?.();",
  "payload.resume();",
  "resolve(TOO_LARGE);",
  "",
  "return;",
  "}",
  "",
  "const room = end <= held.byteLength ? held : roomFor(held, size, end);",
  "",
  "room.set(bytes, size);",
  "turn(room, end);",
  "})",
  ".catch(reject);",
  "};",
  "",
  "turn(new Uint8Array(0), 0);",
  "});",
  "",
  "/**",
  " * A request's body as the bytes of a file of records, read off the request as",
  " * Node has it when this is called and not before. In its place, `TOO_LARGE`",
  " * for one over `MAX_CSV_BYTES`, `TIMED_OUT` for one the request ran out of time",
  " * before reading, and `MALFORMED` for one that stopped arriving part way.",
  " */",
  "const fileOf = async (",
  "payload: IncomingMessage,",
  "): Promise<Uint8Array | typeof TOO_LARGE | typeof TIMED_OUT | typeof MALFORMED> => {",
  "try {",
  "return await bytesOf(payload);",
  "} catch (cause) {",
  "return outOfTime(cause) ? TIMED_OUT : MALFORMED;",
  "}",
  "};",
  "",
];

/**
 * The parser reads nothing, which is the point of it. Fastify runs a parser
 * before a route's handler, so a parser that read the body would have read
 * it before anybody had asked whether the caller may send one. This one hands
 * the request on as it is, and a route reads the body off `request.raw`
 * when the handlers ask for it (`bodyOf`).
 *
 * `done` with nothing, and not the payload: `request.body` is then
 * `undefined` for every request, and nothing in the app mistakes a stream
 * for a parsed body.
 */
const ownParser: readonly string[] = [
  "// Fastify reads and parses a JSON body before a route is asked, and answers",
  "// one it refuses itself. Inside this plugin, and nowhere else in the app, a",
  "// body of any type is left unread instead: a route hands the handlers a way",
  "// of reading it (`bodyOf`), which they call once they know the caller may.",
  "// A plugin is a scope of its own, so the app's other routes keep the parsers",
  "// they had.",
  "app.removeAllContentTypeParsers();",
  "app.addContentTypeParser(",
  `"*",`,
  "(_request: FastifyRequest, _payload: IncomingMessage, done: (refused: null) => void) => {",
  "done(null);",
  "},",
  ");",
  "",
];

/**
 * `who` is the caller as a handler's first argument, with its comma, where the
 * resource asks who is calling, and nothing where it does not. It is told
 * which route it is in, and the record the route names where it names one:
 * a route that is put on record asks in a way that can say what was tried
 * should the caller not be found out (`askedFor`, in the kit).
 *
 * `how` is how the request arrived as a handler's last argument, with its
 * comma, for an operation that is put on record, and nothing for one that is
 * not: its handler takes none.
 */
const routes = (
  key: string,
  who: CallerArgument,
  how: (operation: Operation) => string,
  followed: readonly string[],
): Readonly<Record<Operation, readonly string[]>> => {
  const params = `{ Params: Readonly<{ ${keyText(key)}: string }> }`;
  const own = access("request.params", key);

  return {
    list: [
      `app.get("/", async (request, reply) => {`,
      "// One address with two answers, JSON and CSV, chosen by `Accept`: whatever",
      "// keeps answers must keep them apart by it. Added to what the answer varies",
      "// by already, where a hook before this route said so: taken off, a",
      "// `Vary: Origin` would be an answer for one origin kept for every other.",
      `const varies = reply.getHeader("vary");`,
      "",
      `void reply.header("vary", varies === undefined ? "Accept" : \`\${[varies].flat().join(", ")}, Accept\`);`,
      "",
      ...followed,
      "return send(",
      "request,",
      "reply,",
      // The URL as it was sent, and not `request.query`: the handlers read the
      // query themselves, so that every binding's list was asked the same thing.
      `await handlers.list(${who("list", "list")}request.url, request.headers.accept${how("list")}),`,
      ");",
      "});",
    ],
    read: [
      `app.get<${params}>("/:${key}", async (request, reply) =>`,
      `send(request, reply, await handlers.read(${who("read", "read", own)}${own}${how("read")})),`,
      ");",
    ],
    create: [
      `app.post("/", async (request, reply) =>`,
      // A body is handed over as a way of reading it. The handlers call it once
      // they know the caller may, so one who may not is refused with it unread.
      // A body whose `Content-Type` is `text/csv` is a file of records, and any
      // other is a create's, read as JSON as it always was.
      "send(",
      "request,",
      "reply,",
      `sendsCsv(request.headers["content-type"])`,
      `? await handlers.createFromCsv(${who("create", "create")}() => fileOf(request.raw)${how("create")})`,
      `: await handlers.create(${who("create", "create")}() => bodyOf(request.raw)${how("create")}),`,
      "),",
      ");",
    ],
    update: [
      `app.put<${params}>("/:${key}", async (request, reply) =>`,
      `send(request, reply, await handlers.update(${who("update", "update", own)}${own}, () => bodyOf(request.raw), request.headers["if-match"]${how("update")})),`,
      ");",
      `app.patch<${params}>("/:${key}", async (request, reply) =>`,
      `send(request, reply, await handlers.revise(${who("update", "revise", own)}${own}, () => bodyOf(request.raw), request.headers["if-match"]${how("update")})),`,
      ");",
    ],
    delete: [
      `app.delete<${params}>("/:${key}", async (request, reply) =>`,
      `send(request, reply, await handlers.remove(${who("delete", "remove", own)}${own}, request.headers["if-match"]${how("delete")})),`,
      ");",
    ],
  };
};

/**
 * One line per route for the factory's doc comment. The path column is as
 * wide as the longer of the two paths, which depends on the resource's name.
 */
const routeSummary = (resource: Resource, key: string): Readonly<Record<Operation, string>> => {
  const one = `/:${key}`;
  const collection = "/".padEnd(one.length);

  return {
    // `?after` is named only where some order of the list has a cursor
    // (`cursorOrders`). Where none has, every `after` is a 422, and a summary
    // that offered one would disagree with the handlers beside it.
    list: `GET    ${collection}  a page of records: ?limit (1 to 200, default 50), ${
      cursorOrders(resource).kind === "none" ? "?offset" : "?offset or ?after"
    }, ?sort, and its filters; as CSV for an Accept of text/csv`,
    read: `GET    ${one}  one record, with its version as its ETag, or 404`,
    // A 409 is promised only where a create can come to one: where the client
    // mints the key, and may send one that is taken. It is what the API's
    // description says, too.
    create:
      resource.key.mintedBy === "client"
        ? `POST   ${collection}  create from a JSON body: 201 with a Location, 422 with issues, or 409; from a text/csv one, every record or none`
        : `POST   ${collection}  create from a JSON body: 201 with a Location, or 422 with issues; from a text/csv one, every record or none`,
    update: [
      `PUT    ${one}  replace from a JSON body: 200, 422 with issues, 404, 409, or 412`,
      ` *   PATCH  ${one}  replace the fields a JSON body names: 200, 422 with issues, 404, 409, or 412`,
    ].join("\n"),
    delete: `DELETE ${one}  204, 404, 409, or 412`,
  };
};

export const emitRoutes = (input: ApiAdapterInput): string => {
  const { resource, server } = input;
  const factory = server.names.routesFactory;
  const key = server.names.keyParameter;
  const summary = routeSummary(resource, key);
  const guarded = server.guard !== undefined;
  // Whether the routes take somewhere to put what the resource is asked on
  // record: its writes, and its reads too in a project that keeps those. The
  // kit's answer, which is the one the handlers were written by.
  const recorded = putsOnRecord(resource, server.audited);
  const route = routes(
    key,
    askedFor(guarded, server.audited, { request: "request", both: "request, reply" }),
    (operation) => (onRecord(operation, server.audited) ? ", arrival(request, reply)" : ""),
    follows(resource) ? followed(guarded) : [],
  );

  return [
    // Node's own: the id a request is given is made with it (`arrivalOf`).
    ...(recorded || follows(resource) ? [arrivalImport] : []),
    ...(readsBody(resource) ? [`import type { IncomingMessage } from "node:http";`] : []),
    ...(recorded || follows(resource) || readsBody(resource) ? [""] : []),
    `import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";`,
    "",
    `import { ${[...(readsBody(resource) ? ["MALFORMED", "MAX_BODY_BYTES", ...(supports(resource, "create") ? ["MAX_CSV_BYTES"] : []), "TIMED_OUT", "TOO_LARGE", "UNSUPPORTED"] : []), ...(follows(resource) ? ["EVENT_HEADERS", "asksForEvents"] : []), server.names.handlersFactory, ...(supports(resource, "create") ? ["sendsCsv"] : []), ...(readsBody(resource) ? ["sendsJson"] : []), ...(guarded && recorded ? [UNIDENTIFIED] : [])].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${[...(recorded ? [ARRIVED_TYPE, AUDIT_TYPE] : follows(resource) ? [ARRIVED_TYPE] : []), ...(guarded && recorded ? [AUDIT_ENTRY_TYPE] : []), ...(follows(resource) ? [FOLLOWING_TYPE] : []), ...(guarded ? [IDENTIFY_TYPE] : []), follows(resource) ? server.names.followAnswerType : server.names.answerType].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${server.names.repositoryType} } from "./${server.repositoryModule}";`,
    "",
    ...send(input),
    ...(readsBody(resource) ? bodyOf : []),
    ...(supports(resource, "create") ? fileOf : []),
    // A header is read for two things: to find out who is calling, and to put
    // on record what a request's headers said of where it came from.
    ...(guarded || recorded || follows(resource) ? sentOnce : []),
    ...(recorded || follows(resource) ? [...arrivalOf, ...arrival] : []),
    "/**",
    ` * The ${nounOf(resource)} routes, to register under the resource's own path:`,
    " *",
    ` *     app.register(${factory}(repository${guarded ? ", identify" : ""}${recorded ? ", audit" : ""}), { prefix: "/${resource.slug}" });`,
    " *",
    ...resource.operations.map((operation) => ` *   ${summary[operation]}`),
    " *",
    ` * What each one answers is decided in \`./${server.handlersModule}\`, which has no Fastify in it.`,
    " * This module hands it a request's parts and sends back what it says. A",
    " * handler that rejects (a database that is down, say) goes to Fastify's own",
    " * error handling.",
    ...(addressesOne(resource)
      ? [
          " *",
          " * One answer is Fastify's and not a handler's: a path it cannot decode",
          ` * (\`/${resource.slug}/%zz\`) finds no route, and Fastify answers it with a 400.`,
          " * An instance made to rewrite such a path first (`rewriteUrl`) hands it to a",
          " * route like any other key. The app module formation generates for a project",
          " * makes its instance that way.",
        ]
      : []),
    ...(guarded
      ? [
          " *",
          " * `identify` is how the app finds out who sent a request. Every route asks it",
          " * first and hands the handler what it says; whether that caller may is the",
          " * handler's to decide.",
        ]
      : []),
    ...auditNote(resource, guarded, server.audited),
    ...(follows(resource) ? followNote : []),
    " */",
    `export const ${factory} =`,
    `(${[`repository: ${server.names.repositoryType}`, ...(guarded ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(recorded ? [`audit?: ${AUDIT_TYPE}`] : []), ...(follows(resource) ? [`following?: ${FOLLOWING_TYPE}`] : [])].join(", ")}): FastifyPluginAsync =>`,
    // `async`, with or without an `await` in it: a plugin that returns no
    // promise has to call a callback instead, and this one has nothing to
    // wait for.
    "async (app) => {",
    `const handlers = ${server.names.handlersFactory}(repository${recorded ? ", audit" : ""}${followArgument(resource)});`,
    ...(guarded
      ? [
          "// Who sent a request: the app's `identify`, handed a way of reading a header",
          "// in which one sent twice is one not sent. Read from the request as Node took",
          "// it in (`request.raw`): `request.headers` has already joined the two, or kept",
          "// the first. `inject` fills the same list in, one entry for each value given.",
          "// `async`, so that an `identify` that throws where it stands has failed as",
          "// one that rejects has.",
          "const caller = async (request: FastifyRequest) =>",
          "identify((name) => sentOnce(request.raw.rawHeaders, name));",
          ...(recorded
            ? askedLines({
                parameters: "request: FastifyRequest, reply: FastifyReply",
                request: "request",
                both: "request, reply",
              })
            : []),
        ]
      : []),
    "",
    ...(readsBody(resource) ? ownParser : []),
    ...resource.operations.flatMap((operation) => route[operation]),
    "};",
    "",
  ].join("\n");
};

export const fastifyAdapter: ApiAdapter = (input) => ({
  module: ROUTES_MODULE,
  routes: input.server.names.routesFactory,
  files: [{ path: `${ROUTES_MODULE}.ts`, content: emitRoutes(input) }],
  diagnostics: [],
  publicValues: [input.server.names.routesFactory],
  publicTypes: [],
});
