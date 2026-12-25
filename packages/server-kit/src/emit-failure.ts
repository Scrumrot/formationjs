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
 *   runs the service. From here, and not left to the framework: Express
 *   writes only the `stack` of what it is handed, and Fastify, made with no
 *   logger, writes nothing.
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
 * The Hono binding has none of this. Hono reads one thing off an error it is
 * handed, a method (`getResponse`), and answers every other with a 500 in
 * its own words.
 */

/** The name generated code calls it by. */
export const CONTAINED = "contained";

/** The message of the error a framework is handed: the words of the status it answers with. */
export const FAILED_MESSAGE = "Internal Server Error";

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
  "console.error(cause);",
  "",
  `throw new Error(${JSON.stringify(FAILED_MESSAGE)});`,
  "}",
  "};",
  "",
];
