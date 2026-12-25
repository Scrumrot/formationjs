/**
 * Reading a JSON body off Node's own request, for a binding whose framework
 * hands that request on: a resource's routes on Fastify, and the route that
 * answers GraphQL on Fastify and on Express. One text for all of them, so
 * that a fix to how a body is read is a fix to each.
 *
 * It is the kit's and not a framework's because nothing in it is a
 * framework's. What it reads is `IncomingMessage`, counted as it arrives
 * against the limit the handlers declare, and what it hands over is the body
 * as JSON or one of the four markers a handler answers.
 *
 * The bytes are read as UTF-8, which is what JSON is defined to be, and no
 * header that says otherwise is looked at: not a `charset` in `Content-Type`
 * and not a `Content-Encoding`. A body is then one text to this service and
 * to whatever stood in front of it and read it first. A parser that decodes
 * by the charset a request declares reads the same bytes as other text than
 * a proxy did, and one that inflates reads text a proxy never saw.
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
 *
 * What is let run out is still taken off the connection, for as long as the
 * client sends it. Ending that is not a route's to do, since the answer is
 * still on its way: it is for whatever serves the app, once the answer is
 * written. A created project's `src/listen.ts` does it, with the `closing`
 * listener of its `src/timeout.ts`. The generated comment says so, for an app
 * that is served some other way.
 *
 * Whether a body is JSON is asked of the request's `Content-Type` where it has
 * one line of it (`contentTypeOf`). Node's own `headers` keeps the first of
 * two and says nothing of the second, and `@hono/node-server` hands on both,
 * joined, which is a media type or none by whether the first line had a
 * parameter: a body under two lines was read on Express and Fastify, and on
 * Hono where the first said `application/json; charset=utf-8`. Two lines are
 * none, on all three. The Hono binding counts the lines itself (`contentTypeOf`
 * in its `emit-routes.ts`), since what it is handed is not Node's request.
 */

/** What a module that reads a body this way imports for it: Node's name for a request. */
export const nodeBodyImport = `import type { IncomingMessage } from "node:http";`;

/** The name generated code calls it by. */
export const CONTENT_TYPE_OF = "contentTypeOf";

/**
 * How a request's `Content-Type` is read, by every binding on Node's own
 * request: from the header lines as they arrived, so that two of them can be
 * told from one. Apart from `nodeBodyOf`, which has it, for a binding that
 * reads a body some other way and asks the same question first: a resource's
 * routes on Express.
 */
export const contentTypeOf: readonly string[] = [
  "/**",
  " * What a request says its body is: its `Content-Type`, where it has one line",
  " * of it, out of every header line of the request as Node's HTTP server took",
  " * it in (`rawHeaders`: a name, its value, the next name, and so on).",
  " *",
  " * `undefined` for a request with two such lines, whatever they say and even",
  " * where they agree. Node keeps the first and says nothing of the second, and",
  " * whatever stood in front of this service may have gone by the last: one",
  " * body, taken for two types. So two are none, under every framework, and",
  " * the body is not read.",
  " */",
  `const ${CONTENT_TYPE_OF} = (raw: readonly string[]): string | undefined => {`,
  `const said = raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === "content-type");`,
  "",
  "return said.length === 1 ? said[0] : undefined;",
  "};",
  "",
];

/**
 * The declarations: `textOf`, `outOfTime`, `contentTypeOf` and `bodyOf`. They
 * name `MALFORMED`, `MAX_BODY_BYTES`, `TIMED_OUT`, `TOO_LARGE`, `UNSUPPORTED`
 * and `sendsJson`, which the module they are written into imports from the
 * module that answers (a resource's handlers, or the graph).
 */
export const nodeBodyOf: readonly string[] = [
  "/**",
  " * A body as text, counted as it arrives and kept no further once it is over",
  " * the limit: then `TOO_LARGE`. Reading all of it first and measuring it after",
  " * would hold whatever was sent in memory, which is what a limit is there to",
  " * prevent. A length the request states is not asked for: it is only a claim.",
  " *",
  " * What is over the limit is not kept, and is still taken off the connection",
  " * for as long as the client sends it, so that the answer can be read by a",
  " * client that sends all of a body first. Ending that is for whatever serves",
  " * the app: it should close the connection an answer went out on before its",
  " * request's body was read to the end. A project formation creates does, with",
  " * the `closing` listener of its `src/timeout.ts`. Under a server of your own",
  " * that has no such listener, a refused body is read and dropped until the",
  " * client stops, or until Node gives up on the request (`requestTimeout`:",
  " * five minutes on a server Node was left to make, and no limit at all on one",
  " * Fastify made, unless either was told another).",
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
  ...contentTypeOf,
  "/**",
  " * A request's body as JSON, read off the request as Node has it when this is",
  " * called and not before. In its place, `TOO_LARGE` for a body over the limit,",
  " * `TIMED_OUT` for one the request ran out of time before reading, and",
  " * `MALFORMED` for one that is not JSON or was not sent: what each is answered",
  " * with is the handlers' to say.",
  " *",
  " * Only a body the request says is JSON (`sendsJson`), and says once",
  " * (`contentTypeOf`). Any other is not read at all, and `UNSUPPORTED` is",
  " * passed in its place: asked first, before a byte of it is taken, so that a",
  " * body a page of another site had a browser send, which cannot be called",
  " * JSON, is never parsed.",
  " */",
  "const bodyOf = async (payload: IncomingMessage): Promise<unknown> => {",
  `if (!sendsJson(${CONTENT_TYPE_OF}(payload.rawHeaders))) return UNSUPPORTED;`,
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
