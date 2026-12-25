/**
 * What a generated route does with a failure of something it was handed, for
 * a binding whose framework reads an error it is given: Express and Fastify.
 *
 * A route is handed three things that are not formation's: a repository,
 * `identify`, and somewhere to put entries on record. Any of them can fail
 * with an error that carries more than a message. An error from an HTTP
 * client or from an SDK often has the status of the answer it was given
 * (`status`, `statusCode`) and that answer's headers. Express and Fastify
 * both read those off an error they are handed, as how the request should be
 * answered. So a service behind this one that said 403 had this one say 403
 * to its own caller, with the headers the error carried, and on Fastify with
 * the error's message as the body: what a database or another service said,
 * sent to whoever asked. Fastify's own handling is also chosen by the `code`
 * of an error, which an error from anywhere can have.
 *
 * Neither framework can be told to stop. Whether an error is a framework's
 * own refusal of a request or a failure of somebody's code cannot be read off
 * the error, since everything about it can be copied. What is known is where
 * it was raised. So it is settled there: everything a route does is done
 * inside `contained`, and whatever that fails with is replaced before the
 * framework sees it.
 *
 * - What failed is written to the process's errors, as it is, for whoever
 *   runs the service. From here, and not left to the framework: the
 *   framework is handed an error that says nothing, so whatever it writes
 *   says nothing either, and Fastify, made with no logger, writes nothing
 *   at all.
 * - The write is guarded. A value can be made that fails when it is printed
 *   (`util.inspect.custom`), and `console.error` lets that second error out.
 *   Unguarded, it left by the `catch` in place of the error that says
 *   nothing, with whatever status it carried: the one way round all of this.
 * - The framework is handed an `Error` with a fixed message and nothing else:
 *   no status, no headers, no code and no cause. It answers that as it
 *   answers any failure, which is a 500, in the app formation generates and
 *   in an app of somebody's own that mounted these routes.
 *
 * It costs a second line. The framework, or the app's own handling of an
 * error, may write down the error it was handed as well: one that says a
 * request failed, after the one that says why.
 *
 * The frameworks' own refusals are not touched. A body a parser of theirs
 * cannot read, or one over their limit, is refused before a route is asked,
 * so it is never inside `contained`.
 *
 * The Hono binding needs less, and has it too (`answeredOnHono`). Hono reads
 * one thing off an error it is handed, a method (`getResponse`), and answers
 * every other with a 500 in its own words. So there the failure is not
 * replaced on its way to the framework: each generated app is given the
 * handler Hono asks, which writes the failure down and answers that 500
 * whatever the error has.
 */

/** The name generated code calls it by. */
export const CONTAINED = "contained";

/** The message of the error a framework is handed: the words of the status it answers with. */
export const FAILED_MESSAGE = "Internal Server Error";

/**
 * Writing a failure down, where it may be anything at all. `cause` is the
 * name the lines around these call it by.
 */
const WRITTEN: readonly string[] = [
  "// Guarded: a value can be made that fails when it is printed, and what it",
  "// failed with would leave here in place of what is meant to.",
  "try {",
  "console.error(cause);",
  "} catch {",
  `console.error("A route failed with something that could not be printed.");`,
  "}",
];

/**
 * What a generated Hono app is given after it is made, as `app`: Hono's own
 * handling of an error, with the one thing it reads off an error taken out.
 *
 * Given to every app the Hono binding makes (a resource's routes, the
 * graph's, and the app that mounts them), and not to the outermost alone.
 * Hono asks the handler of the app a route was declared on, also once that
 * app is mounted in another, so routes mounted in an app of somebody's own
 * are covered as well.
 */
export const answeredOnHono: readonly string[] = [
  "// Hono answers an error that has a `getResponse` method with what the method",
  "// returns. Its own `HTTPException` has one, and so may an error from anything",
  "// built on Hono: a failure of storage, of finding out who is calling or of",
  "// the record that carried one would be answered as the failure said. So a",
  "// failure of these routes is answered here. It is written down for whoever",
  "// runs the service, and answered with the 500 Hono gives any other error.",
  "app.onError((cause, c) => {",
  ...WRITTEN,
  "",
  `return c.text(${JSON.stringify(FAILED_MESSAGE)}, 500);`,
  "});",
];

/**
 * The declaration, for a module with a route in it. `framework` is the name
 * the comment calls the framework by.
 */
export const contained = (framework: "Express" | "Fastify"): readonly string[] => [
  "/**",
  ` * What a route does, with whatever it fails with kept from ${framework}.`,
  " *",
  " * A route is handed things that are not this module's: storage, a way to find",
  " * out who is calling, somewhere to put entries on record. Any of them can fail",
  " * with an error that carries more than a message. One from an HTTP client or",
  " * an SDK often has the status it was answered with (`status`, `statusCode`)",
  ` * and that answer's headers, and ${framework} reads those off an error it is handed`,
  " * as how to answer the request. A 403 from a service behind this one was then",
  " * this service's 403 to its own caller.",
  " *",
  " * So what failed is written to this process's errors here, as it is, for",
  ` * whoever runs the service. ${framework} is handed an error that says nothing in`,
  " * its place: no status, no headers, no code and no cause. It answers that as",
  ` * it answers any failure, with a 500. Whatever writes down the errors ${framework}`,
  " * is handed writes that one too: a line that says a request failed, after the",
  " * one that says why.",
  " */",
  `const ${CONTAINED} = async <Answer>(route: () => Promise<Answer>): Promise<Answer> => {`,
  "try {",
  "return await route();",
  "} catch (cause) {",
  ...WRITTEN,
  "",
  `throw new Error(${JSON.stringify(FAILED_MESSAGE)});`,
  "}",
  "};",
  "",
];
