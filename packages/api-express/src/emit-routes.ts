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
  CONTAINED,
  CONTENT_TYPE_OF,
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
  contained,
  contentTypeOf,
  followArgument,
  followNote,
  follows,
  FOLLOWING_TYPE,
  nounOf,
  onRecord,
  putsOnRecord,
  readsBody,
  sentOnce,
  takesCsv,
} from "@formationjs/server-kit";

/**
 * A resource's HTTP surface, as an Express router to mount wherever the
 * resource lives (`app.use("/orders", createOrderRoutes(repository))`).
 *
 * Like every API adapter, this is a binding and nothing more. What each
 * operation answers is decided by the kit's handlers module; what is written
 * here is how Express hands over a request's parts and how an answer becomes
 * Express's response.
 *
 * Three things about Express decide the shape of the output. The first two
 * are one fact seen twice: Express answers some requests itself, before a
 * route is asked, in HTML. A binding that let it would be serving a second
 * API beside the handlers'.
 *
 * - **A body.** `express.json()` answers a body it cannot parse, and every
 *   Express parser raises an error for a body it refuses (over its limit, in a
 *   charset or an encoding it does not know), which Express answers with a
 *   page of its own. So the generated routes read a body as text, run that
 *   parser themselves instead of listing it as middleware, and parse the text
 *   themselves. Whatever went wrong is then a marker passed in the body's
 *   place, and the handlers answer it as they do for any other binding.
 * - **A key.** Express decodes a route parameter while it matches the route,
 *   and answers one it cannot decode (`%zz`) with a 400 page. The router
 *   escapes such a key once more before matching, so it decodes to the text
 *   that was sent and a handler says what that key is: one that names no
 *   record.
 * - **A rejection.** The handlers are `async`, and it is Express 5 that passes
 *   a rejected one on to its error handling. Under Express 4 a failing
 *   database would be an unhandled rejection, so the output is for Express 5.
 *   What Express is passed is not what a route failed with. Express reads a
 *   status and headers off an error it is handed, and a failure of storage,
 *   of `identify` or of the record can carry both, so every route runs inside
 *   the kit's `contained` (`emit-failure.ts` there says why): the failure is
 *   written down, and Express is handed an error that says nothing.
 *
 * What is left to Express, and so can differ from another binding, is how the
 * bytes of a body become text: its parser inflates a compressed body and
 * honours the charset a request declares. Neither changes which answer a
 * handler gives for the text it is handed. What a request says its body is, is
 * not left to it: `request.get` answers with the first of two `Content-Type`
 * lines, so the header is read from the lines as they arrived, and two are
 * none (the kit's `contentTypeOf`). Express also answers `OPTIONS`
 * itself for a path these routes are on, which is not a request any handler
 * is asked about. The golden project pins each of these differences by name
 * (examples/golden-api/src/routes.test.ts).
 *
 * Where a resource asks who is calling, the routes are handed the app's
 * `identify` beside the repository, and each one finds the caller before it
 * calls its handler. That is all of it a binding does: whether the caller may
 * is the handler's first question, and what a refusal says is the handler's
 * answer. The one thing sent from here is the `WWW-Authenticate` header of a
 * 401, whose value the answer carries.
 *
 * The headers `identify` reads are read from `request.rawHeaders`, through
 * the kit's `sentOnce`, and not through `request.get`: a header sent twice is
 * then one not sent (the kit's `emit-headers.ts` says why). Express is always
 * on Node's HTTP server, so the request as it arrived is always there, and
 * nothing here has a second way of reading.
 *
 * Where a request is put on record, its route also finds out how it arrived
 * and hands the handler that last: see `arrival`.
 */

/**
 * How a request arrived, for a route whose request is put on record: the kit's
 * `arrivalOf` (`emit-arrival.ts` there says what is in it and why), handed the
 * two things that are Express's to find.
 *
 * The headers are read from where they are for `identify`:
 * `request.rawHeaders`, the lines as Node took them in. `arrivalOf` is handed
 * the lines themselves, since it reads an id through `sentOnce` and where the
 * request is said to have come from as it arrived.
 *
 * The address is the socket's (`request.socket.remoteAddress`), and not
 * `request.ip`. That one is the socket's address only until somebody sets
 * `trust proxy`, and from then on it is read out of `X-Forwarded-For`: a
 * setting made for some other reason would turn what the record calls the
 * server's own knowledge into a header's word, and nothing in an entry would
 * show it had.
 *
 * The id goes out as a header from here, set before the handler is asked, so
 * the answer carries it whatever the answer turns out to be.
 */
export const arrival: readonly string[] = [
  "/**",
  " * How a request arrived, to go on record with what it is answered: the id",
  " * this service gives it, the address it came from, and what its headers",
  ` * said of either. The id is sent back as the \`${REQUEST_ID_HEADER}\` header of the answer,`,
  " * whatever the answer is, so a caller's report can be joined to the entry.",
  " *",
  " * The address is the one at the other end of the socket. It is not",
  " * `request.ip`, which Express reads out of a header once `trust proxy` is set.",
  " */",
  `const arrival = (request: Request, response: Response): ${ARRIVED_TYPE} => {`,
  `const arrived = ${ARRIVAL_OF}(request.rawHeaders, request.socket.remoteAddress);`,
  "",
  `response.set(${JSON.stringify(REQUEST_ID_HEADER)}, arrived.request);`,
  "",
  "return arrived;",
  "};",
  "",
];

/** Whether any route reads a key out of the path. */
const addressesOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "delete");

/**
 * A list that is followed: a body that goes on, piped into the response, which
 * ends the one when the other ends whichever way that comes about. What it was
 * cut off by is not said here: the handlers have logged it, and somebody who
 * hung up is not a failure.
 *
 * `fromWeb` is typed by Node's own name for a stream and the answer by the
 * platform's, and they are one thing.
 */
const eventsSent: readonly string[] = [
  "// The list followed: events, for as long as it is. A reader who hangs up ends",
  "// it, and what cut it off has been logged where it happened.",
  `if ("events" in answer) {`,
  "response.status(200).set(EVENT_HEADERS);",
  "pipeline(",
  "Readable.fromWeb(answer.events as Parameters<typeof Readable.fromWeb>[0], { highWaterMark: 0 }),",
  "response,",
  "() => undefined,",
  ");",
  "return;",
  "}",
  `if ("retryAfter" in answer) response.set("Retry-After", String(answer.retryAfter));`,
  "",
];

/** The route's own part of following a list: who asks for it, and for which requests. */
const followed = (guarded: boolean): readonly string[] => [
  "// Or as events that go on, where `Accept` asks to follow it. A GET alone: a HEAD",
  "// has no body to wait for, and is answered as the page would be.",
  `if (request.method === "GET" && asksForEvents(request.get("Accept"))) {`,
  `send(response, await handlers.follow(${guarded ? "() => caller(request), " : ""}request.originalUrl, arrival(request, response)));`,
  "return;",
  "}",
];

/**
 * Turning an answer into a response. Each branch is emitted only when the
 * resource has the operation that produces it: comparing a status the answer
 * type does not have is a compile error in the project the code lands in.
 */
const send = ({ resource, server }: ApiAdapterInput): readonly string[] => [
  "/** Express's response for an answer. Everything it says was decided in `./handlers`. */",
  `const send = (response: Response, answer: ${follows(resource) ? server.names.followAnswerType : server.names.answerType}): void => {`,
  ...(follows(resource) ? eventsSent : []),
  ...(supports(resource, "list")
    ? [
        "// A list as a file: what to save it as, and how many records the list has in",
        "// all, which the file cannot say of itself.",
        `if ("csv" in answer) {`,
        "response",
        ".status(200)",
        ".set({",
        `"Content-Type": "text/csv; charset=utf-8",`,
        `"Content-Disposition": \`attachment; filename="\${answer.filename}"\`,`,
        `"X-Total-Count": String(answer.total),`,
        "})",
        ".send(answer.csv);",
        "return;",
        "}",
      ]
    : []),
  ...(supports(resource, "delete")
    ? ["if (answer.status === 204) {", "response.status(204).end();", "return;", "}"]
    : []),
  ...(supports(resource, "create")
    ? [
        "// `baseUrl` is the path these routes were mounted under.",
        ...(takesCsv(resource)
          ? ["// A create's 201 has a location, and a file of records' has none."]
          : []),
        `if ("location" in answer) response.location(\`\${response.req.baseUrl}/\${answer.location}\`);`,
      ]
    : []),
  ...(answersRecord(resource)
    ? [
        "// A record's version, for a caller to send back as `If-Match`.",
        `if ("etag" in answer) response.set("ETag", answer.etag);`,
      ]
    : []),
  ...(server.guard === undefined
    ? []
    : [
        "// What to come back with. A 401 that does not say leaves a client to guess.",
        `if (answer.status === 401) response.set("WWW-Authenticate", answer.challenge);`,
      ]),
  "",
  "response.status(answer.status).json(answer.body);",
  "};",
  "",
];

/**
 * Making a key decodable, emitted only where a route reads one.
 *
 * The alternatives were worse. A route matched by a regular expression with
 * nothing captured is never decoded, but then the path would not say
 * `/:orderKey`, and that name is the kit's, shared with every binding. An
 * error handler at the end of the router does see the failed decode, but by
 * then no route has run, and it would have to choose a handler by method: the
 * routing, written twice.
 *
 * It rewrites `request.url`, which is how Express itself tells a router what
 * is left of a path, and only a path Express was about to refuse is changed.
 */
const decodable: readonly string[] = [
  "/**",
  " * A path in which every escape Express cannot decode is escaped once more.",
  " *",
  " * Express decodes a key out of the path while it looks for a route, and one it",
  " * cannot decode (`%zz`, or bytes that are not UTF-8) it answers itself: a 400,",
  " * as a page of its own. But such a key is only a key that names no record, and",
  " * saying so is the handlers' business. Escaped again, the text decodes to what",
  " * was sent, and reaches a handler like any other key.",
  " */",
  "const decodable = (path: string): string =>",
  "path.replace(/(?:%[0-9A-Fa-f]{2})+|%/g, (escaped) => {",
  "try {",
  "decodeURIComponent(escaped);",
  "",
  "return escaped;",
  "} catch {",
  `return escaped.replace(/%/g, "%25");`,
  "}",
  "});",
  "",
];

const useDecodable: readonly string[] = [
  "// Before any route is matched: see `decodable`. The query is not a route's to",
  "// decode, and is left as it was sent.",
  "router.use((request, _response, next) => {",
  `const [path = "", ...query] = request.url.split("?");`,
  "",
  `request.url = [decodable(path), ...query].join("?");`,
  "next();",
  "});",
];

/**
 * Reading a body, emitted only where an operation takes one.
 *
 * The parser is Express's own and is called, not mounted. Mounted, it hands a
 * body it refuses to Express's error handling, and that is where the HTML
 * came from. Called, its refusal arrives in a callback this module wrote.
 *
 * One thing Express's error handling did is kept, because it was doing it for
 * a reason: before answering, it lets the unread rest of the request run out.
 * The parser stops reading where it refuses and leaves the stream paused. If
 * the answer went out with the stream still paused, a client that sends all
 * of a body before it reads a reply would wait on a server that had stopped
 * listening. Unpiped first, because a compressed body is piped into an
 * inflater, and resuming a piped stream would buffer all of it there.
 */
const bodyOf: readonly string[] = [
  ...contentTypeOf,
  "/**",
  " * Reads a body as text, so that it is `bodyOf` that parses it. Left to",
  " * `express.json()`, a body that is not JSON would be answered by Express, in",
  " * its own words, before a route was asked. It reads up to the limit the",
  " * handlers declare, and no further. Whatever type the request claims: `bodyOf`",
  " * has asked that by the time this is run, and runs it for JSON alone.",
  " */",
  "const asText = text({ type: () => true, limit: MAX_BODY_BYTES });",
  "",
  "/**",
  " * Whether what the parser refused a body for was its size. The parser says why",
  " * in the `type` of the error it raises.",
  " */",
  "const tooLarge = (refused: unknown): boolean =>",
  `typeof refused === "object" &&`,
  "refused !== null &&",
  `"type" in refused &&`,
  `refused.type === "entity.too.large";`,
  "",
  "/**",
  " * What the parser read as JSON, or `MALFORMED` when it is not JSON or there was",
  " * no body. A body that an app-wide parser has already turned into a value is",
  " * used as it is.",
  " *",
  " * Bytes are not such a value. They are what `express.raw()` leaves, where an",
  " * app of somebody's own lists it ahead of these routes, and are read as the",
  " * text they are. Taken for a parsed body, a record sent as JSON was refused",
  " * for lacking every field, and a change to one was answered as made and",
  " * changed nothing. Asked of the value and not of where it was made",
  " * (`instanceof`): bytes are bytes whichever set of globals their `Buffer`",
  " * came from.",
  " */",
  "const jsonOf = (body: unknown): unknown => {",
  "const text =",
  `typeof body === "string"`,
  "? body",
  ": ArrayBuffer.isView(body)",
  "? new TextDecoder().decode(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))",
  ": undefined;",
  "",
  "if (text === undefined) return body === undefined ? MALFORMED : body;",
  "",
  "try {",
  "return JSON.parse(text) as unknown;",
  "} catch {",
  "return MALFORMED;",
  "}",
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
  " * A request's body as JSON. In its place, `TOO_LARGE` for a body over the",
  " * limit, `TIMED_OUT` for one the request ran out of time before reading, and",
  " * `MALFORMED` for one that is not JSON: what each is answered with is the",
  " * handlers' to say.",
  " *",
  " * The parser is run from here and not listed as a route's middleware, because",
  " * of what it does with a body it refuses (one over the limit, or in a charset",
  " * or an encoding it does not know). It raises an error, and Express answers an",
  " * error with a page of its own before the route is asked. Run from here, a",
  " * refusal is a value: the size is `TOO_LARGE`, and anything else means no JSON",
  " * could be read, which is `MALFORMED`.",
  " *",
  " * Out of time is not in what the parser says. To it, a request that was ended",
  " * while it read is one whose client went away, whatever ended it, and one that",
  " * was ended before it began has no body to parse, which is no refusal at all.",
  " * So the request itself is asked what it was ended with (`errored`), and",
  " * asked first.",
  " *",
  " * Only a body the request says is JSON (`sendsJson`), and says once",
  " * (`contentTypeOf`). Any other is not read at all, and `UNSUPPORTED` is",
  " * passed in its place: asked first, before a byte of it is taken, so that a",
  " * body a page of another site had a browser send, which cannot be called",
  " * JSON, is never parsed.",
  " * That holds for a body an app-wide parser has already read too: a form that",
  " * `express.urlencoded()` turned into a value is not a create's body.",
  " */",
  "const bodyOf = (request: Request, response: Response): Promise<unknown> =>",
  `!sendsJson(${CONTENT_TYPE_OF}(request.rawHeaders))`,
  "? Promise.resolve(UNSUPPORTED)",
  ": new Promise((resolve) => {",
  "asText(request, response, (refused?: unknown) => {",
  "if (refused !== undefined) {",
  "// The parser stopped reading where it refused. What is still on its way is",
  "// let run out unread, which is what Express does before it answers an error",
  "// itself: a connection left holding a body nobody reads serves nothing else.",
  "request.unpipe();",
  "request.resume();",
  "}",
  "",
  "resolve(",
  "outOfTime(request.errored) || outOfTime(refused)",
  "? TIMED_OUT",
  ": refused === undefined",
  "? jsonOf(request.body)",
  ": tooLarge(refused)",
  "? TOO_LARGE",
  ": MALFORMED,",
  ");",
  "});",
  "});",
  "",
];

/**
 * Reading a file of records, emitted only where a create takes one: by the
 * same parser run the same way as `bodyOf`, Express's `raw`, which hands over
 * the bytes as they were sent, up to `MAX_CSV_BYTES`. Bytes and not text: a
 * file that is not UTF-8 is refused on the row where it stops being text,
 * which the handlers find out from the bytes.
 */
const fileOf: readonly string[] = [
  "/**",
  " * Reads a body as bytes, whatever type the request claims for it, up to the",
  " * limit the handlers declare for a file of records, and no further.",
  " */",
  "const asBytes = raw({ type: () => true, limit: MAX_CSV_BYTES });",
  "",
  "/**",
  " * What the parser read, as bytes. A body an app-wide parser has already read",
  " * as text is that text's bytes; anything else, no body among it, is a file of",
  " * nothing.",
  " *",
  " * Whether it is bytes is asked of the value (`ArrayBuffer.isView`) and not of",
  " * where it was made (`instanceof Uint8Array`). The parser hands over a",
  " * `Buffer` of Node's own, and code that runs with another set of globals,",
  " * as a test under jsdom does, has a `Uint8Array` that Node's is no instance",
  " * of: every file was then read as a file of nothing. What is handed on is a",
  " * view of the same bytes, not a copy.",
  " */",
  "const bytesIn = (body: unknown): Uint8Array =>",
  "ArrayBuffer.isView(body)",
  "? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)",
  `: typeof body === "string"`,
  "? new TextEncoder().encode(body)",
  ": new Uint8Array(0);",
  "",
  "/**",
  " * A request's body as the bytes of a file of records. In its place, `TOO_LARGE`",
  " * for one over `MAX_CSV_BYTES`, `TIMED_OUT` for one the request ran out of time",
  " * before reading, and `MALFORMED` for one the parser could not read: run as",
  " * `bodyOf` runs its parser, and for the same reasons.",
  " */",
  "const fileOf = (",
  "request: Request,",
  "response: Response,",
  "): Promise<Uint8Array | typeof TOO_LARGE | typeof TIMED_OUT | typeof MALFORMED> =>",
  "new Promise((resolve) => {",
  "asBytes(request, response, (refused?: unknown) => {",
  "if (refused !== undefined) {",
  "// Let run out unread, as `bodyOf` does.",
  "request.unpipe();",
  "request.resume();",
  "}",
  "",
  "resolve(",
  "outOfTime(request.errored) || outOfTime(refused)",
  "? TIMED_OUT",
  ": refused === undefined",
  "? bytesIn(request.body)",
  ": tooLarge(refused)",
  "? TOO_LARGE",
  ": MALFORMED,",
  ");",
  "});",
  "});",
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
  // Whether a create also takes a file of records, as CSV (`takesCsv`).
  files: boolean,
): Readonly<Record<Operation, readonly string[]>> => ({
  list: [
    `router.get("/", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    "// One address with two answers, JSON and CSV, chosen by `Accept`: whatever",
    "// keeps answers must keep them apart by it. `vary` adds to what the answer",
    "// varies by already, and takes nothing off.",
    `response.vary("Accept");`,
    ...followed,
    "send(",
    "response,",
    // The URL as it was sent, and not `request.query`: the handlers read the
    // query themselves, so that every binding's list was asked the same thing.
    `await handlers.list(${who("list", "list")}request.originalUrl, request.get("Accept")${how("list")}),`,
    ");",
    "}),",
    ");",
  ],
  read: [
    `router.get("/:${key}", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    `send(response, await handlers.read(${who("read", "read", access("request.params", key))}${access("request.params", key)}${how("read")}));`,
    "}),",
    ");",
  ],
  create: [
    `router.post("/", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    // A body is handed over as a way of reading it. The handlers call it once
    // they know the caller may, so one who may not is refused with it unread.
    // A body whose `Content-Type` is `text/csv` is a file of records, and any
    // other is a create's, read as JSON as it always was.
    "send(",
    "response,",
    ...(files
      ? [
          `sendsCsv(${CONTENT_TYPE_OF}(request.rawHeaders))`,
          `? await handlers.createFromCsv(${who("create", "create")}() => fileOf(request, response)${how("create")})`,
          `: await handlers.create(${who("create", "create")}() => bodyOf(request, response)${how("create")}),`,
        ]
      : [
          `await handlers.create(${who("create", "create")}() => bodyOf(request, response)${how("create")}),`,
        ]),
    ");",
    "}),",
    ");",
  ],
  update: [
    `router.put("/:${key}", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    "send(",
    "response,",
    `await handlers.update(${who("update", "update", access("request.params", key))}${access("request.params", key)}, () => bodyOf(request, response), request.get("If-Match")${how("update")}),`,
    ");",
    "}),",
    ");",
    `router.patch("/:${key}", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    "send(",
    "response,",
    `await handlers.revise(${who("update", "revise", access("request.params", key))}${access("request.params", key)}, () => bodyOf(request, response), request.get("If-Match")${how("update")}),`,
    ");",
    "}),",
    ");",
  ],
  delete: [
    `router.delete("/:${key}", (request, response) =>`,
    `${CONTAINED}(async () => {`,
    "send(",
    "response,",
    `await handlers.remove(${who("delete", "remove", access("request.params", key))}${access("request.params", key)}, request.get("If-Match")${how("delete")}),`,
    ");",
    "}),",
    ");",
  ],
});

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
    create: `POST   ${collection}  create from a JSON body: 201 with a Location, ${
      resource.key.mintedBy === "client" ? "422 with issues, or 409" : "or 422 with issues"
    }${takesCsv(resource) ? "; from a text/csv one, every record or none" : ""}`,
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
    askedFor(guarded, server.audited, { request: "request", both: "request, response" }),
    (operation) => (onRecord(operation, server.audited) ? ", arrival(request, response)" : ""),
    follows(resource) ? followed(guarded) : [],
    takesCsv(resource),
  );

  return [
    // Node's own: the id a request is given is made with it (`arrivalOf`).
    ...(recorded || follows(resource) ? [arrivalImport] : []),
    ...(follows(resource) ? [`import { Readable, pipeline } from "node:stream";`] : []),
    ...(recorded || follows(resource) ? [""] : []),
    `import { ${["Router", ...(takesCsv(resource) ? ["raw"] : []), ...(readsBody(resource) ? ["text"] : [])].join(", ")} } from "express";`,
    `import type { ${[...(readsBody(resource) || guarded || recorded || follows(resource) ? ["Request"] : []), "Response"].join(", ")} } from "express";`,
    "",
    `import { ${[...(readsBody(resource) ? ["MALFORMED", "MAX_BODY_BYTES", ...(takesCsv(resource) ? ["MAX_CSV_BYTES"] : []), "TIMED_OUT", "TOO_LARGE", "UNSUPPORTED"] : []), ...(follows(resource) ? ["EVENT_HEADERS", "asksForEvents"] : []), server.names.handlersFactory, ...(takesCsv(resource) ? ["sendsCsv"] : []), ...(readsBody(resource) ? ["sendsJson"] : []), ...(guarded && recorded ? [UNIDENTIFIED] : [])].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${[...(recorded ? [ARRIVED_TYPE, AUDIT_TYPE] : follows(resource) ? [ARRIVED_TYPE] : []), ...(guarded && recorded ? [AUDIT_ENTRY_TYPE] : []), ...(follows(resource) ? [FOLLOWING_TYPE] : []), ...(guarded ? [IDENTIFY_TYPE] : []), follows(resource) ? server.names.followAnswerType : server.names.answerType].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${server.names.repositoryType} } from "./${server.repositoryModule}";`,
    "",
    ...send(input),
    ...contained("Express"),
    ...(addressesOne(resource) ? decodable : []),
    ...(readsBody(resource) ? bodyOf : []),
    ...(takesCsv(resource) ? fileOf : []),
    // A header is read for two things: to find out who is calling, and to put
    // on record what a request's headers said of where it came from.
    ...(guarded || recorded || follows(resource) ? sentOnce : []),
    ...(recorded || follows(resource) ? [...arrivalOf, ...arrival] : []),
    "/**",
    ` * The ${nounOf(resource)} routes, to mount under the resource's own path:`,
    " *",
    ` *     app.use("/${resource.slug}", ${factory}(repository${guarded ? ", identify" : ""}${recorded ? ", audit" : ""}));`,
    " *",
    ...resource.operations.map((operation) => ` *   ${summary[operation]}`),
    " *",
    ` * What each one answers is decided in \`./${server.handlersModule}\`, which has no Express in it.`,
    " * This module hands it a request's parts and sends back what it says. A",
    " * handler that rejects (a database that is down, say) is a 500 from Express's",
    " * own error handling, which is where Express 5 sends any async handler that",
    " * does. What it rejected with is written down here first, and kept from",
    ` * Express: see \`${CONTAINED}\`.`,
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
    `export const ${factory} = (${[`repository: ${server.names.repositoryType}`, ...(guarded ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(recorded ? [`audit?: ${AUDIT_TYPE}`] : []), ...(follows(resource) ? [`following?: ${FOLLOWING_TYPE}`] : [])].join(", ")}): Router => {`,
    "// A route's own words as they are written, and no slash after a key: left to",
    "// itself a router takes `/A1/Close/` for `/a1/close`. See `alone` in the app",
    "// module for the one spelling this cannot refuse.",
    "const router = Router({ caseSensitive: true, strict: true });",
    `const handlers = ${server.names.handlersFactory}(repository${recorded ? ", audit" : ""}${followArgument(resource)});`,
    ...(guarded
      ? [
          "// Who sent a request: the app's `identify`, handed a way of reading a header",
          "// in which one sent twice is one not sent. Read from the request as Node took",
          "// it in, which Express always has: `request.get` has already joined the two.",
          "// `async`, so that an `identify` that throws where it stands has failed as",
          "// one that rejects has.",
          "const caller = async (request: Request) =>",
          "identify((name) => sentOnce(request.rawHeaders, name));",
          ...(recorded
            ? askedLines({
                parameters: "request: Request, response: Response",
                request: "request",
                both: "request, response",
              })
            : []),
        ]
      : []),
    "",
    ...(addressesOne(resource) ? [...useDecodable, ""] : []),
    ...resource.operations.flatMap((operation) => route[operation]),
    "",
    "return router;",
    "};",
    "",
  ].join("\n");
};

export const expressAdapter: ApiAdapter = (input) => ({
  module: ROUTES_MODULE,
  routes: input.server.names.routesFactory,
  files: [{ path: `${ROUTES_MODULE}.ts`, content: emitRoutes(input) }],
  diagnostics: [],
  publicValues: [input.server.names.routesFactory],
  publicTypes: [],
});
