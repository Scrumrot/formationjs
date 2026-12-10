/**
 * How generated code reads the headers that say who is calling: a header that
 * arrives more than once is read as one that did not arrive.
 *
 * `identify` is handed a way to read a header by name, and what it is handed
 * decides what a repeated header means. Behind a proxy that adds its header
 * where it should have written over the caller's, a request carries two under
 * one name, and one of them is whatever the caller chose to send. Nothing
 * says which. Left to a web framework, the answer is an accident of the
 * framework: Node keeps the first of two `authorization` headers and joins two
 * of most others with a comma, so one service believes the caller's own value
 * and the next makes up a subject out of both, which still passes for
 * "signed-in". So the answer is decided here, once, for every framework: two
 * is nobody.
 *
 * It cannot be decided from the joined value. A certificate's subject has
 * commas of its own (`CN=DOE.JANE.Q.1234567890,OU=STAFF,...`), and one value
 * that holds a comma is not two values. It has to be read from the request as
 * it arrived, which under Node is `rawHeaders`: every header line, a name and
 * then its value, in the order they came and as they were spelled. Express and
 * Fastify always have it. Hono has it when the app is served by
 * `@hono/node-server`, and what its binding does without it is said there.
 *
 * Two more things are decided with it, because each is a way for the lines
 * read to say less than the request did.
 *
 * A Node may keep a bounded number of a request's header lines and drop the
 * rest without a word (`server.maxHeadersCount`; 22.14 left as it comes was
 * seen to keep 1,023, where 22.23 and 26.13 refuse a request of more than a
 * thousand themselves). A caller who sends their own headers first
 * and enough others after them pushes what a proxy adds at the end past that
 * bound, and the lines kept then hold each name once: the caller's. So a
 * request that arrives with `HEADER_LINES` lines or more is nobody's,
 * whatever it says. See the constant.
 *
 * And a value is read only when every character of it is printable ASCII, a
 * space or a tab. Node hands over a byte above that as a character of its
 * own, where the Rust output refuses the header, and the two must not take
 * the same request for two different people.
 *
 * The declaration is the same text in every module that reads a caller's
 * headers, a resource's routes and the app's own, for the reason the caller's
 * types are: a resource's folder is whole on its own.
 */

/** The name generated code calls it by. */
export const SENT_ONCE = "sentOnce";

/**
 * How many header lines make a request too long to be asked who sent it. It
 * is the number hyper refuses a request past, which is what the Rust output
 * is served by, so the two give out at about the same place. Exported for
 * the tests that stand on either side of it.
 */
export const HEADER_LINES = 100;

/**
 * The declaration, for a module that asks who is calling. One that does not
 * must leave it out: an unused function does not compile under
 * `noUnusedLocals`.
 */
export const sentOnce: readonly string[] = [
  "/**",
  " * How many header lines a request may arrive with before nothing in it is",
  " * believed about who sent it.",
  " *",
  " * Node's HTTP server may keep a bounded number of a request's header lines",
  " * and drop the rest without saying so (`server.maxHeadersCount`; 22.14 left",
  " * as it comes was seen to keep 1,023, where 22.23 and 26.13 refuse a request",
  " * of more than a thousand themselves). What it hands over then",
  " * says nothing of what it dropped. A caller behind a proxy that adds its",
  " * headers after the caller's own can send their own subject, then enough",
  " * other lines that the proxy's fall past the bound: every name is then here",
  " * once, as the caller wrote it, and reads as if the proxy had. So the lines",
  " * are believed only while there are few enough that none can have been",
  " * dropped.",
  " *",
  " * A hundred is where hyper, which serves the Rust output, refuses a request",
  " * altogether, and no honest request comes near it: a browser sends a dozen or",
  " * two, and a proxy adds a handful. It holds for as long as the server's own",
  " * bound is not set below it. With `maxHeadersCount` under a hundred, Node",
  " * drops lines of a request this still reads, so do not set it lower without",
  " * lowering this to match.",
  " */",
  `const HEADER_LINES = ${HEADER_LINES};`,
  "",
  "/**",
  " * What a header says, out of every header line of a request as Node's HTTP",
  " * server took it in (`rawHeaders`: a name, its value, the next name, and so",
  " * on). `undefined` for a header that was not sent, and for one that was sent",
  " * more than once, however its name was cased each time.",
  " *",
  " * Also `undefined`, for every header, in a request that arrived with",
  " * `HEADER_LINES` lines or more: see there. And for a header whose value holds",
  " * anything but printable ASCII, spaces and tabs. A byte above those arrives",
  " * here as a character of its own, a no-break space among them, which trimming",
  " * would take for a space and a comparison would not: such a value is not",
  " * something to tidy up, and a service written in another language (the Rust",
  " * output refuses it outright) must not take the same request for somebody",
  " * else.",
  " *",
  " * It is how the headers that say who is calling are read. A proxy that adds",
  " * its header where it should have written over the caller's hands on two, and",
  " * one of them is the caller's own. Nothing says which, so neither is believed.",
  " * Read any other way that is lost: of two `authorization` headers Node keeps",
  " * the first, and two of most others it joins with a comma, which a",
  " * certificate's subject has several of already.",
  " */",
  `const ${SENT_ONCE} = (raw: readonly string[], name: string): string | undefined => {`,
  "const wanted = name.toLowerCase();",
  "const values = raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === wanted);",
  "const [value] = values;",
  "",
  "return raw.length < 2 * HEADER_LINES &&",
  "values.length === 1 &&",
  "value !== undefined &&",
  "/^[\\t\\x20-\\x7e]*$/.test(value)",
  "? value",
  ": undefined;",
  "};",
  "",
];
