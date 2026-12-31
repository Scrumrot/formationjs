import { CONTAINED, composeAppWith, contained } from "@formationjs/server-kit";

/**
 * The module that mounts a project's resources on one Fastify instance.
 * Everything about it that is not Fastify (the repositories, their factories,
 * the list of paths, its description of itself) is the kit's `composeAppWith`;
 * what follows is what is.
 *
 * A resource's routes are a plugin, and registering one is not done until the
 * instance is ready. Nothing here waits for that: `listen` does, and so does
 * `inject`, which are the two ways an instance is ever asked anything. So
 * `createApp` hands back an instance, at once, as it does for every other
 * framework.
 *
 * The instance is made with two options, and the first is the reason this
 * binding has a declaration of its own. Fastify decodes a path before it looks
 * for a route, and answers one it cannot decode itself, with a 400 in its own
 * words. A resource's routes cannot change that: no route is found, so none
 * of their code runs. The instance can, by rewriting the path first, and the
 * app module is where the instance is made. So a project created on Fastify
 * answers such a key the way a project on Hono or Express does (it names no
 * record: 404, from the handlers), and the one place the difference is left
 * is routes registered by hand on an instance made without the option.
 *
 * The second is for the same reason, about a key that is long. Fastify's
 * router matches no parameter over 100 characters and answers the request
 * itself (414, in fastify 5.12), so the handlers never see it: nothing says
 * the record is not there, and nothing is put on record of an attempt to
 * change it, where a project on Hono or Express keeps an entry for the 404
 * its handlers gave. With the limit lifted the key reaches the handlers like
 * any other. It goes under `routerOptions`: the same option beside the
 * others is deprecated in fastify 5 and warns when the instance is made.
 *
 * And the instance is told how to answer a failure. Left to itself Fastify
 * answers a 500 with the failure's own message, in every environment, and
 * with no logger (which is how an instance is made here) writes it nowhere:
 * what a database said of a statement went to whoever sent the request, and
 * the operator was told nothing. That is the wrong way round, and it is an
 * instance's to say, as the two options are.
 *
 * The handler lets through an error that carries a 4xx, which is how Fastify
 * raises a refusal of its own. It cannot tell such an error from a failure of
 * somebody's code that carries the same, and is not what keeps one from being
 * answered as the other: each generated route is, by handing on an error that
 * carries nothing (`contained`, from the kit, which this module has for the
 * one route of its own that asks `identify`).
 */
export const composeApp = composeAppWith({
  imports: [
    `import Fastify from "fastify";`,
    `import type { FastifyInstance, FastifyPluginCallback } from "fastify";`,
  ],
  appType: "FastifyInstance",
  declarations: [
    "/**",
    " * A path in which every escape that cannot be decoded is escaped once more.",
    " *",
    " * Fastify decodes a path before it looks for a route, and one it cannot decode",
    " * (`%zz`, or bytes that are not UTF-8) it answers itself: a 400, in its own",
    " * words. But such a key is only a key that names no record, and saying so is",
    " * the handlers' business. Escaped again, the text decodes to what was sent,",
    " * and reaches a route like any other key.",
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
    "/**",
    " * Whether a path writes the fixed words of the route it was matched to as the",
    " * route writes them.",
    " *",
    " * Fastify decodes a path before it looks for a route, so `/%6Frders` is matched",
    " * to `/orders`: an address with a second spelling, which a rule in front of this",
    " * service that goes by the path was never shown. A part of the route that is a",
    " * parameter is not a fixed word, and a key may be sent encoded.",
    " *",
    " * The path is what the router took for it: without the scheme and host a",
    " * request line may give first (RFC 9112, 3.2.2), and without what follows a",
    " * `?` or a `#`. Read some other way than the router reads it, a path is one",
    " * whose words are not the route's, and nothing is at it.",
    " */",
    "const asWritten = (route: string | undefined, url: string): boolean => {",
    String.raw`const [path = ""] = url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, "").split(/[?#]/);`,
    `const parts = path.split("/");`,
    "",
    `return (route ?? path).split("/").every((word, at) => /[:*(]/.test(word) || word === parts[at]);`,
    "};",
    "",
  ],
  create: [
    "const app = Fastify({",
    "// Before a route is looked for: see `decodable`. The query is not a route's",
    "// to decode, and is left as it was sent.",
    "rewriteUrl: (request) => {",
    `const [path = "", ...query] = (request.url ?? "").split("?");`,
    "",
    `return [decodable(path), ...query].join("?");`,
    "},",
    "// A key of any length reaches its route. Left to itself Fastify's router",
    "// matches no parameter over 100 characters and answers the request itself,",
    "// so no handler says the record is not there and nothing is put on record",
    "// of the attempt. That limit is for a route whose parameter is matched by a",
    "// pattern, and no route generated here has one: give a route of your own",
    "// that does a length in its pattern. What bounds a key here is what bounds",
    "// a request, which is Node's to say (16 KiB of request line and headers,",
    "// unless it is started with another figure).",
    "routerOptions: { maxParamLength: Number.MAX_SAFE_INTEGER },",
    "});",
    "",
    "// What a caller is told of a failure here: that there was one. Left to itself",
    "// Fastify answers a 500 with the failure's own message, which can be what a",
    "// database said of a statement, and writes it nowhere. Why it failed is the",
    "// operator's to read, so it is written to this process's output, and the",
    "// answer is Fastify's own without it. A refusal of Fastify's own (a 4xx: a",
    "// body in a type it does not read, say) is answered as Fastify words it.",
    "// So is an error with a 4xx that a route of your own raises. What a route",
    "// generated here fails with never comes with one: it is written down where",
    "// it failed, and what arrives here in its place carries nothing.",
    "app.setErrorHandler((error: unknown, _request, reply) => {",
    `const status = typeof error === "object" && error !== null && "statusCode" in error ? error.statusCode : undefined;`,
    "",
    `if (typeof status === "number" && status >= 400 && status < 500) return reply.send(error);`,
    "",
    "console.error(error);",
    "",
    `return reply.status(500).send({ statusCode: 500, error: "Internal Server Error", message: "Internal Server Error" });`,
    "});",
  ],
  json: (path, expression) => [`app.get(${JSON.stringify(path)}, async () => (${expression}));`],
  caller: (path) => [
    `app.get(${JSON.stringify(path)}, (request, reply) =>`,
    "// Whatever `identify` fails with is kept from Fastify, as it is in every",
    "// resource's routes.",
    `${CONTAINED}(async () => {`,
    "// Who somebody is changes with the request that asks: no cache keeps it.",
    `void reply.header("cache-control", "no-store");`,
    "",
    "// Read from the request as Node took it in (`request.raw`): a header sent twice",
    "// is one not sent, which `request.headers` could no longer tell.",
    "return identify((name) => sentOnce(request.raw.rawHeaders, name));",
    "}),",
    ");",
  ],
  callerDeclarations: contained("Fastify"),
  // `register` answers with something that can be awaited. It is not awaited,
  // on purpose (see above), and `void` says that it was not forgotten.
  mount: (path, routes) => `void app.register(${routes}, { prefix: ${JSON.stringify(path)} });`,
  // An instance cannot be registered on another. A plugin can, and it is how
  // an app that was there before formation takes these routes in.
  apart: {
    type: "FastifyPluginCallback",
    open: [
      "(app, _options, done) => {",
      "// An address is spelled one way: see `asWritten`. Asked once a route is found,",
      "// and of every route registered here, and answered as a path nothing is at.",
      `app.addHook("onRequest", (request, reply, next) => {`,
      "if (asWritten(request.routeOptions.url, request.url)) next();",
      "else reply.callNotFound();",
      "});",
      "",
    ].join("\n"),
    close: ["done();", "};"],
    add: (routes) => `void app.register(${routes});`,
    said: [
      "Everything the app answers, as a plugin: for an app of your own to register,",
      "under whatever path it likes (`app.register(appRoutes(repositories), { prefix:",
      '"/api" })`). `createApp` registers it on an instance made for it.',
      "",
      "Three things are an instance's to decide and no plugin's. Made without the options",
      "`createApp` gives, yours answers a key that cannot be decoded, and one longer than",
      "its `maxParamLength`, before any of these routes is asked. And it answers a failure",
      "as it was made to: left to itself, Fastify tells the caller the failure's own",
      "message. Give it an error handler like `createApp`'s. A failure of these routes is",
      "safe either way: it is written to the process's errors where it failed, and what",
      "your instance is handed in its place says only that there was one.",
    ],
  },
});
