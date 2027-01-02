import type { Operation, Resource } from "@formationjs/resource";
import { cursorOrders, supports } from "@formationjs/resource";
import type { ApiAdapter, ApiAdapterInput } from "@formationjs/server-kit";
import { answeredOnHono, answersRecord } from "@formationjs/server-kit";
import type { CallerArgument } from "@formationjs/server-kit";
import {
  ARRIVAL_OF,
  ARRIVED_TYPE,
  AUDIT_ENTRY_TYPE,
  AUDIT_TYPE,
  IDENTIFY_TYPE,
  REQUEST_ID_HEADER,
  ROUTES_MODULE,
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
  nounOf,
  onRecord,
  putsOnRecord,
  readsBody,
  sentOnce,
  takesCsv,
} from "@formationjs/server-kit";

/**
 * A resource's HTTP surface, as a Hono app to mount wherever the resource
 * lives (`app.route("/orders", createOrderRoutes(repository))`).
 *
 * This is a binding and nothing more. What each operation answers (which
 * status, what body) is decided by the kit's handlers module, which every API
 * adapter shares; all that is written here is how Hono hands over a request's
 * parts and how an answer becomes Hono's response. So the output is short, and
 * there is nothing in it for two adapters to disagree about.
 *
 * "Wherever the resource lives" is why the key's parameter is not called `id`.
 * Hono hands a route the parameters of the routes it is mounted under along
 * with its own, and one name can only mean one of them: under
 * `/shops/:id/products`, `c.req.param("id")` is the shop's. The parameter is
 * named by the kit after the resource (`:productKey`), the same in every
 * binding and in the API's description.
 *
 * Handing over a body is the one part with a decision in it, because a body
 * has to be read before a handler can be asked and reading is where a limit
 * belongs. The handlers declare the limit and the answer; this binding counts
 * the bytes as they arrive and passes a marker in the body's place.
 *
 * Where a resource asks who is calling, the routes are handed the app's
 * `identify` beside the repository, and each one finds the caller before it
 * calls its handler. Whether the caller may is the handler's first question
 * and its answer. The one thing sent from here is the `WWW-Authenticate`
 * header of a 401, whose value the answer carries.
 *
 * Finding the caller is reading headers, and how they are read is the one
 * thing about it this binding decides: see `linesOf` and `headerOf`.
 *
 * Where a request is put on record, its route also finds out how it arrived
 * and hands the handler that last: see `arrival`.
 */

/**
 * A request's header lines as they arrived, for a module that reads them: to
 * find out who is calling (a resource's routes, and the app's own), or to put
 * on record what they said of where the request came from. A header sent
 * more than once is read as one that was not sent (`sentOnce`, in the kit's
 * `emit-headers.ts`, says why), and that can only be told from the request as
 * it arrived.
 *
 * Hono is handed a Fetch `Request`, in which it has not arrived that way. Two
 * headers of one name are one value there, joined by a comma, and a
 * certificate's subject is one value full of commas. What kept them apart is
 * Node's, and `@hono/node-server` passes Node's request along as
 * `c.env.incoming`, so that is where they are read from. It is read as a
 * shape and not as that package's type: a resource's routes import Hono and
 * nothing else, and stay so.
 *
 * Without it (`app.request(...)` in a test, or a runtime that is not Node)
 * there is nothing to tell a repeat by, and two answers were possible. One was
 * to know nobody, which would make every test that asks the app in process a
 * test of an app that lets no one in. The other is the one taken: the
 * headers are read as Hono has them, each name once with its values joined,
 * and the generated comment says in so many words that a repeat is not seen
 * there. They are still put through `sentOnce`, as name and value lines, so
 * that what it refuses beside a repeat is refused there too: a value with
 * bytes outside ASCII, and a request of a hundred names. A project is served
 * through `@hono/node-server` (`src/listen.ts`), its tests ask it over HTTP,
 * and that is the path the check is on.
 */
export const linesOf: readonly string[] = [
  "/**",
  " * Every header line of a request: a name, its value, the next name, and so",
  " * on. It is what `sentOnce` reads a header out of, so that one sent more than",
  " * once is read as one that was not sent.",
  " *",
  " * That takes the request as it arrived, which is Node's to hand over.",
  " * `@hono/node-server` passes it along as `c.env.incoming`, and that is what",
  " * serves this app (`src/listen.ts`, in a project formation created).",
  " *",
  " * Asked any other way (`app.request(...)` in a test, a runtime that is not",
  " * Node), the app is handed a Fetch `Request` and nothing else. Its headers",
  " * have already been put together: two of one name are one value, joined by a",
  " * comma, and cannot be told from one value that holds a comma, as a",
  " * certificate's subject does. So there the headers are read as Hono has",
  " * them, a name and its joined value each, and a repeat is not seen. Nor is a",
  " * request's length in lines: what is counted is its names. Whatever serves",
  " * this app without Node's HTTP server has to refuse a request that repeats a",
  " * header, or carries more than it should, before the app is asked.",
  " */",
  "const linesOf = (c: Context): readonly string[] => {",
  "const raw: unknown = (c.env as { incoming?: { rawHeaders?: unknown } } | undefined)?.incoming",
  "?.rawHeaders;",
  "",
  `return Array.isArray(raw) && raw.every((part): part is string => typeof part === "string")`,
  "? raw",
  ": Object.entries(c.req.header()).flat();",
  "};",
  "",
];

/**
 * The way of reading a header that `identify` is handed, for a module that
 * asks who is calling: `sentOnce` over the lines above. Apart from them
 * because a module that puts requests on record and asks nobody who is
 * calling reads the lines and has no use for this, and a function nothing
 * calls does not compile under `noUnusedLocals`.
 */
export const headerOf: readonly string[] = [
  "/**",
  " * A way of reading one of a request's headers, to find out who sent it. A",
  " * header sent more than once is read as one that was not sent: see `sentOnce`,",
  " * and `linesOf` for where the lines come from.",
  " */",
  "const headerOf = (c: Context): ((name: string) => string | undefined) => {",
  "const arrived = linesOf(c);",
  "",
  "return (name) => sentOnce(arrived, name);",
  "};",
  "",
];

/**
 * How a request arrived, for a route whose request is put on record: the kit's
 * `arrivalOf` (`emit-arrival.ts` there says what is in it and why), handed the
 * two things that are Hono's to find.
 *
 * The headers are the lines `linesOf` finds, so what is said above of a
 * repeat is true of these too. `arrivalOf` is handed the lines themselves,
 * since it reads an id through `sentOnce` and where the request is said to
 * have come from as it arrived.
 *
 * The address at the other end is Node's socket's, by the same door the
 * header lines come through (`c.env.incoming`). Hono has no address of its
 * own to ask for, and the helper its Node server offers for one is that
 * package's: a resource's routes import Hono and nothing else. Asked without
 * Node's request (`app.request(...)`, another runtime) there is no socket,
 * and the entry has no `peer`. That is the honest record of it: none is made
 * up, and none is taken from a header in its place.
 *
 * The id goes out as a header from here, set on the context before the
 * handler is asked, so the answer carries it whatever the answer turns out to
 * be: Hono writes what a context was given onto the response it makes from
 * it, the one for a failure included.
 */
export const arrival: readonly string[] = [
  "/**",
  " * How a request arrived, to go on record with what it is answered: the id",
  " * this service gives it, the address it came from, and what its headers",
  ` * said of either. The id is sent back as the \`${REQUEST_ID_HEADER}\` header of the answer,`,
  " * whatever the answer is, so a caller's report can be joined to the entry.",
  " *",
  " * The address is the one at the other end of Node's socket, and never one a",
  " * header names. Asked without Node's request (`app.request(...)` in a test, a",
  " * runtime that is not Node) there is no socket to ask, and the entry says",
  " * nothing of where the request came from.",
  " */",
  `const arrival = (c: Context): ${ARRIVED_TYPE} => {`,
  "const peer: unknown = (",
  "c.env as { incoming?: { socket?: { remoteAddress?: unknown } } } | undefined",
  ")?.incoming?.socket?.remoteAddress;",
  `const arrived = ${ARRIVAL_OF}(linesOf(c), typeof peer === "string" ? peer : undefined);`,
  "",
  `c.header(${JSON.stringify(REQUEST_ID_HEADER)}, arrived.request);`,
  "",
  "return arrived;",
  "};",
  "",
];

/**
 * A list answered as CSV: the file as it is, with what the handlers said to
 * send with it. Ahead of the rest, which send a body as JSON.
 */
const csvSent: readonly string[] = [
  "// A list as a file: what to save it as, and how many records the list has in",
  "// all, which the file cannot say of itself.",
  `if ("csv" in answer)`,
  "return c.body(answer.csv, 200, {",
  `"Content-Type": "text/csv; charset=utf-8",`,
  `"Content-Disposition": \`attachment; filename="\${answer.filename}"\`,`,
  `"X-Total-Count": String(answer.total),`,
  "});",
];

/**
 * A list that is followed: a body that goes on, handed to Hono as the stream it
 * is. Ahead of the rest, and with the one header a refusal to open one has.
 */
const eventsSent: readonly string[] = [
  "// The list followed: events, for as long as it is.",
  `if ("events" in answer) return c.body(answer.events, 200, EVENT_HEADERS);`,
  `if ("retryAfter" in answer) c.header("Retry-After", String(answer.retryAfter));`,
  "",
];

/** The route's own part of following a list: who asks for it, and for which requests. */
const followed = (guarded: boolean): readonly string[] => [
  "// Or as events that go on, where `Accept` asks to follow it. A GET alone: a HEAD",
  "// has no body to wait for, and is answered as the page would be.",
  `if (c.req.method === "GET" && asksForEvents(c.req.header("Accept")))`,
  `return send(c, await handlers.follow(${guarded ? "() => caller(c), " : ""}c.req.url, arrival(c)));`,
  "",
];

/**
 * Turning an answer into a response. Each branch is emitted only when the
 * resource has the operation that produces it: comparing a status the answer
 * type does not have is a compile error in the project the code lands in.
 */
const send = ({ resource, server }: ApiAdapterInput): readonly string[] => [
  "/** Hono's response for an answer. Everything it says was decided in `./handlers`. */",
  `const send = (c: Context, answer: ${follows(resource) ? server.names.followAnswerType : server.names.answerType}): Response => {`,
  ...(follows(resource) ? eventsSent : []),
  ...(supports(resource, "list") ? csvSent : []),
  ...(supports(resource, "delete") ? ["if (answer.status === 204) return c.body(null, 204);"] : []),
  ...(supports(resource, "create")
    ? [
        // A create's 201 has a location, and a file of records' has none.
        `if ("location" in answer) {`,
        `c.header("Location", \`\${c.req.path.replace(/\\/$/, "")}/\${answer.location}\`);`,
        "}",
      ]
    : []),
  ...(answersRecord(resource)
    ? [
        "// A record's version, for a caller to send back as `If-Match`.",
        `if ("etag" in answer) c.header("ETag", answer.etag);`,
      ]
    : []),
  ...(server.guard === undefined
    ? []
    : [
        "// What to come back with. A 401 that does not say leaves a client to guess.",
        `if (answer.status === 401) c.header("WWW-Authenticate", answer.challenge);`,
      ]),
  "",
  "return c.json(answer.body, answer.status);",
  "};",
  "",
];

/**
 * Reading a body, emitted only where an operation takes one.
 *
 * `c.req.json()` was the whole of this once. It reads everything that was sent
 * before anything can measure it, so the routes had no limit at all. Hono's
 * own `bodyLimit` middleware was the rejected alternative: it answers a body
 * over the limit itself, and what such a body is answered with is the
 * handlers' to say, as it is for every other bad request.
 *
 * The read goes one chunk per call to itself, with no loop and no variable
 * reassigned. It is not recursion that can run out of stack: every call
 * follows an `await`, which starts it on a fresh one.
 *
 * Past the limit it stops reading and does not cancel the stream. Under
 * Node, a request's body is the socket: an adapter that passes a cancel
 * through destroys the connection, and the 413 is never delivered. What is
 * left unread is the server's to discard once the answer is out, which
 * `@hono/node-server` does and the other runtimes do themselves.
 */
export const bodyOf: readonly string[] = [
  "/**",
  " * What a request says its body is: its `Content-Type`, where it has one line",
  " * of it. `undefined` for a request with two, whatever they say and even where",
  " * they agree: whatever stood in front of this service may have gone by the",
  " * other one, and one body is not taken for two types.",
  " *",
  " * Two lines can only be told from one in the request as it arrived, which is",
  " * Node's to hand over (`c.env.incoming`, from `@hono/node-server`). What Hono",
  " * has is the two joined by a comma, and a first line with a parameter",
  " * (`application/json;a=b`) reads there as JSON with a longer parameter. Asked",
  " * any other way (`app.request(...)` in a test, a runtime that is not Node)",
  " * there is only the joined value to go by, and a repeat is not seen: whatever",
  " * serves this app without Node's HTTP server has to refuse it first.",
  " */",
  "const contentTypeOf = (c: Context): string | undefined => {",
  "const raw: unknown = (c.env as { incoming?: { rawHeaders?: unknown } } | undefined)?.incoming",
  "?.rawHeaders;",
  "",
  `if (!Array.isArray(raw) || !raw.every((part): part is string => typeof part === "string"))`,
  `return c.req.header("Content-Type");`,
  "",
  `const said = raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === "content-type");`,
  "",
  "return said.length === 1 ? said[0] : undefined;",
  "};",
  "",
  "/**",
  " * A body as text, counted as it arrives and read no further once it is over",
  " * the limit: then `TOO_LARGE`. Reading all of it first and measuring it after",
  " * would hold whatever was sent in memory, which is what a limit is there to",
  " * prevent. A length the request states is not asked for: it is only a claim.",
  " */",
  `const textOf = async (body: Request["body"]): Promise<string | typeof TOO_LARGE> => {`,
  "const reader = body?.getReader();",
  "const decoder = new TextDecoder();",
  "// One chunk per turn, carrying the text so far and how many bytes it took.",
  "const read = async (text: string, size: number): Promise<string | typeof TOO_LARGE> => {",
  "const chunk = await reader?.read();",
  "",
  "if (chunk === undefined || chunk.done) return `${text}${decoder.decode()}`;",
  "// The rest is left unread, and not cancelled: to some servers a cancelled",
  "// request is a connection to close, and the answer has yet to go out on it.",
  "if (size + chunk.value.byteLength > MAX_BODY_BYTES) return TOO_LARGE;",
  "",
  "return read(",
  "`${text}${decoder.decode(chunk.value, { stream: true })}`,",
  "size + chunk.value.byteLength,",
  ");",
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
  " * A request's body as JSON. In its place, `TOO_LARGE` for a body over the",
  " * limit, `TIMED_OUT` for one the request ran out of time before reading, and",
  " * `MALFORMED` for one that is not JSON: what each is answered with is the",
  " * handlers' to say.",
  " *",
  " * A body some middleware of the app's has already read cannot be read again.",
  " * Hono kept what was read, so that is used, under whatever limit applied then.",
  " *",
  " * Only a body the request says is JSON (`sendsJson`). Any other is not read",
  " * at all, and `UNSUPPORTED` is passed in its place: asked first, before a",
  " * byte of it is taken, so that a body a page of another site had a browser",
  " * send, which cannot be called JSON, is never parsed.",
  " */",
  "const bodyOf = async (c: Context): Promise<unknown> => {",
  "if (!sendsJson(contentTypeOf(c))) return UNSUPPORTED;",
  "",
  "try {",
  "const text = c.req.raw.bodyUsed ? await c.req.text() : await textOf(c.req.raw.body);",
  "",
  "return text === TOO_LARGE ? TOO_LARGE : (JSON.parse(text) as unknown);",
  "} catch (cause) {",
  "// Out of time, or else not JSON, or a body that stopped arriving part way:",
  "// no JSON was sent.",
  "return outOfTime(cause) ? TIMED_OUT : MALFORMED;",
  "}",
  "};",
  "",
];

/**
 * Reading a file of records, emitted only where a create takes one: as bytes,
 * counted as they arrive to `MAX_CSV_BYTES` and no further, as a JSON body is
 * counted to its own limit. Bytes and not text, because a file that is not
 * UTF-8 is refused on the row where it stops being text, which the handlers
 * find out from the bytes.
 *
 * The chunks are kept as they arrive and joined once, at the end: a file
 * joined a chunk at a time would be copied whole for every chunk.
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
  " * A body as bytes, counted as it arrives and read no further once it is over",
  " * `MAX_CSV_BYTES`: then `TOO_LARGE`.",
  " *",
  " * A turn for each chunk, and none of them waiting on the next. A turn that",
  " * answered with the turn after it would be held until the last had answered,",
  " * and a body can be sent a byte at a time: five million turns, held at once.",
  " * So each asks for the next and is done with. What has arrived is kept in one",
  " * place, which is written into and made larger when it is full (`roomFor`),",
  " * and not as a list of chunks, which would be as long as the turns.",
  " */",
  'const bytesOf = (body: Request["body"]): Promise<Uint8Array | typeof TOO_LARGE> =>',
  "new Promise((resolve, reject) => {",
  "const reader = body?.getReader();",
  "const turn = (held: Uint8Array, size: number): void => {",
  "// No body is a file of nothing.",
  "(reader === undefined ? Promise.resolve(undefined) : reader.read())",
  ".then((chunk) => {",
  "if (chunk === undefined || chunk.done) {",
  "resolve(held.subarray(0, size));",
  "",
  "return;",
  "}",
  "",
  "const end = size + chunk.value.byteLength;",
  "",
  "// The rest is left unread, and not cancelled, as for a JSON body.",
  "if (end > MAX_CSV_BYTES) {",
  "resolve(TOO_LARGE);",
  "",
  "return;",
  "}",
  "",
  "const room = end <= held.byteLength ? held : roomFor(held, size, end);",
  "",
  "room.set(chunk.value, size);",
  "turn(room, end);",
  "})",
  ".catch(reject);",
  "};",
  "",
  "turn(new Uint8Array(0), 0);",
  "});",
  "",
  "/**",
  " * A request's body as the bytes of a file of records. In its place, `TOO_LARGE`",
  " * for one over `MAX_CSV_BYTES`, `TIMED_OUT` for one the request ran out of time",
  " * before reading, and `MALFORMED` for one that stopped arriving part way.",
  " *",
  " * A body some middleware of the app's has already read is the bytes Hono kept,",
  " * held to the same limit.",
  " */",
  "const fileOf = async (",
  "c: Context,",
  "): Promise<Uint8Array | typeof TOO_LARGE | typeof TIMED_OUT | typeof MALFORMED> => {",
  "try {",
  "if (!c.req.raw.bodyUsed) return await bytesOf(c.req.raw.body);",
  "",
  "const kept = new Uint8Array(await c.req.arrayBuffer());",
  "",
  "return kept.byteLength > MAX_CSV_BYTES ? TOO_LARGE : kept;",
  "} catch (cause) {",
  "return outOfTime(cause) ? TIMED_OUT : MALFORMED;",
  "}",
  "};",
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
    `app.get("/", async (c) => {`,
    "// One address with two answers, JSON and CSV, chosen by `Accept`: whatever",
    "// keeps answers must keep them apart by it. Added to what the answer varies",
    "// by already, where something before this route said so: taken off, a",
    "// `Vary: Origin` would be an answer for one origin kept for every other.",
    `c.header("Vary", "Accept", { append: true });`,
    "",
    ...followed,
    // The URL and not Hono's reading of its query: the handlers read the query
    // themselves, so that every binding's list was asked the same thing.
    `return send(c, await handlers.list(${who("list", "list")}c.req.url, c.req.header("Accept")${how("list")}));`,
    "});",
  ],
  read: [
    `app.get("/:${key}", async (c) => send(c, await handlers.read(${who("read", "read", `c.req.param("${key}")`)}c.req.param("${key}")${how("read")})));`,
  ],
  // A body is handed over as a way of reading it. The handlers call it once
  // they know the caller may, so one who may not is refused with it unread.
  // A body whose `Content-Type` is `text/csv` is a file of records, and any other
  // is a create's, which `bodyOf` reads as JSON where it says it is JSON.
  create: [
    `app.post("/", async (c) =>`,
    "send(",
    "c,",
    ...(files
      ? [
          "sendsCsv(contentTypeOf(c))",
          `? await handlers.createFromCsv(${who("create", "create")}() => fileOf(c)${how("create")})`,
          `: await handlers.create(${who("create", "create")}() => bodyOf(c)${how("create")}),`,
        ]
      : [`await handlers.create(${who("create", "create")}() => bodyOf(c)${how("create")}),`]),
    "),",
    ");",
  ],
  update: [
    `app.put("/:${key}", async (c) =>`,
    `send(c, await handlers.update(${who("update", "update", `c.req.param("${key}")`)}c.req.param("${key}"), () => bodyOf(c), c.req.header("If-Match")${how("update")})),`,
    ");",
    `app.patch("/:${key}", async (c) =>`,
    `send(c, await handlers.revise(${who("update", "revise", `c.req.param("${key}")`)}c.req.param("${key}"), () => bodyOf(c), c.req.header("If-Match")${how("update")})),`,
    ");",
  ],
  delete: [
    `app.delete("/:${key}", async (c) =>`,
    `send(c, await handlers.remove(${who("delete", "remove", `c.req.param("${key}")`)}c.req.param("${key}"), c.req.header("If-Match")${how("delete")})),`,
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
    askedFor(guarded, server.audited, { request: "c", both: "c" }),
    (operation) => (onRecord(operation, server.audited) ? ", arrival(c)" : ""),
    follows(resource) ? followed(guarded) : [],
    takesCsv(resource),
  );

  return [
    // Node's own, and the one import here that is not Hono's: the id a request
    // is given is made with it (`arrivalOf`).
    ...(recorded || follows(resource) ? [arrivalImport, ""] : []),
    `import { Hono } from "hono";`,
    `import type { Context } from "hono";`,
    "",
    `import { ${[...(readsBody(resource) ? ["MALFORMED", "MAX_BODY_BYTES", ...(takesCsv(resource) ? ["MAX_CSV_BYTES"] : []), "TIMED_OUT", "TOO_LARGE", "UNSUPPORTED"] : []), ...(follows(resource) ? ["EVENT_HEADERS", "asksForEvents"] : []), server.names.handlersFactory, ...(takesCsv(resource) ? ["sendsCsv"] : []), ...(readsBody(resource) ? ["sendsJson"] : []), ...(guarded && recorded ? [UNIDENTIFIED] : [])].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${[...(recorded ? [ARRIVED_TYPE, AUDIT_TYPE] : follows(resource) ? [ARRIVED_TYPE] : []), ...(guarded && recorded ? [AUDIT_ENTRY_TYPE] : []), ...(follows(resource) ? [FOLLOWING_TYPE] : []), ...(guarded ? [IDENTIFY_TYPE] : []), follows(resource) ? server.names.followAnswerType : server.names.answerType].join(", ")} } from "./${server.handlersModule}";`,
    `import type { ${server.names.repositoryType} } from "./${server.repositoryModule}";`,
    "",
    ...send(input),
    ...(readsBody(resource) ? bodyOf : []),
    ...(takesCsv(resource) ? fileOf : []),
    // A header is read for two things: to find out who is calling, and to put
    // on record what a request's headers said of where it came from.
    ...(guarded || recorded || follows(resource) ? [...sentOnce, ...linesOf] : []),
    ...(guarded ? headerOf : []),
    ...(recorded || follows(resource) ? [...arrivalOf, ...arrival] : []),
    "/**",
    ` * The ${nounOf(resource)} routes, to mount under the resource's own path:`,
    " *",
    ` *     app.route("/${resource.slug}", ${factory}(repository${guarded ? ", identify" : ""}${recorded ? ", audit" : ""}));`,
    " *",
    ...resource.operations.map((operation) => ` *   ${summary[operation]}`),
    " *",
    ` * What each one answers is decided in \`./${server.handlersModule}\`, which has no Hono in it.`,
    " * This module hands it a request's parts and sends back what it says.",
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
    `export const ${factory} = (${[`repository: ${server.names.repositoryType}`, ...(guarded ? [`identify: ${IDENTIFY_TYPE}`] : []), ...(recorded ? [`audit?: ${AUDIT_TYPE}`] : []), ...(follows(resource) ? [`following?: ${FOLLOWING_TYPE}`] : [])].join(", ")}): Hono => {`,
    "const app = new Hono();",
    ...answeredOnHono,
    `const handlers = ${server.names.handlersFactory}(repository${recorded ? ", audit" : ""}${followArgument(resource)});`,
    ...(guarded
      ? [
          "// Who sent a request: the app's `identify`, handed a way of reading a header",
          "// in which one sent twice is one not sent. `async`, so that an `identify`",
          "// that throws where it stands has failed as one that rejects has.",
          "const caller = async (c: Context) => identify(headerOf(c));",
          ...(recorded ? askedLines({ parameters: "c: Context", request: "c", both: "c" }) : []),
        ]
      : []),
    "",
    ...resource.operations.flatMap((operation) => route[operation]),
    "",
    "return app;",
    "};",
    "",
  ].join("\n");
};

export const honoAdapter: ApiAdapter = (input) => ({
  module: ROUTES_MODULE,
  routes: input.server.names.routesFactory,
  files: [{ path: `${ROUTES_MODULE}.ts`, content: emitRoutes(input) }],
  diagnostics: [],
  publicValues: [input.server.names.routesFactory],
  publicTypes: [],
});
