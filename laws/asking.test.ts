import type { ServerStack } from "@formationjs/registry";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { holds } from "./kit.js";
import { filesOf, made } from "./made.js";
import { anySchema } from "./schemas.js";

/**
 * Every generated route that reads a body asks what the body is called
 * first, and reads none that is not called what it takes.
 *
 * A page on any site can have a browser send a body of its choosing to an
 * address it knows, with whatever the browser holds for that address (a
 * certificate, a cookie), as long as the body goes under one of three types
 * that are not JSON. Routes that read a body as JSON whatever it was called
 * could be written to that way, and the generated routes once did. That they
 * ask now is one of the two things between such a page and a record (the
 * other is where a request arrives, in a created project), so it is held
 * for every schema and every framework, and not for the ones somebody
 * thought to write down.
 *
 * The claims are about the shape of the routes module, and are made of the
 * module as a compiler reads it, where there is one to ask:
 *
 * - a handler is handed one way of reading a JSON body, and no other;
 * - that way asks what the body is called before anything it reads with;
 * - nothing else in the module reads a body as JSON, or calls what does;
 * - a file of records is read only on the branch that asked for its type;
 * - and wherever the handlers take what was read, they first answer the one
 *   that was not.
 *
 * That the answer is 415, and that the same types are taken in both
 * languages, is asked where requests are sent: a created project's own
 * tests, and the golden APIs'.
 */

const TYPESCRIPT: readonly ServerStack[] = [
  { api: "hono", database: "postgres", client: "fetch" },
  { api: "express", database: "postgres", client: "fetch" },
  { api: "fastify", database: "postgres", client: "fetch" },
];

const RUST: ServerStack = { api: "axum", database: "postgres" };

/** The handlers' operations that take a JSON body, and the one that takes a file. */
const TAKES_JSON = ["handlers.create", "handlers.update", "handlers.revise"];
const TAKES_FILE = "handlers.createFromCsv";

/**
 * What a routes module reads a body as JSON with, in any of the three
 * frameworks: its own helpers, the language's parser, and each framework's
 * way of handing over a body it has already read.
 */
const READS = [
  "textOf",
  "asText",
  "jsonOf",
  "JSON.parse",
  "c.req.json",
  "c.req.text",
  "c.req.parseBody",
  "c.req.formData",
  "request.json",
  "request.text",
];

/** Every call in a module: what is called, as written, where, and the call itself. */
const callsIn = (
  source: ts.SourceFile,
): readonly Readonly<{ called: string; at: number; node: ts.CallExpression }>[] => {
  const found = (node: ts.Node): readonly ts.CallExpression[] => [
    ...(ts.isCallExpression(node) ? [node] : []),
    ...node.getChildren(source).flatMap(found),
  ];

  return found(source).map((node) => ({
    called: node.expression.getText(source),
    at: node.getStart(source),
    node,
  }));
};

/** Where a module declares a name at its top, as a range of its text, or nothing. */
const declared = (
  source: ts.SourceFile,
  name: string,
): Readonly<{ from: number; to: number }> | undefined =>
  source.statements
    .flatMap((statement) =>
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.filter(
            (declaration) => declaration.name.getText(source) === name,
          )
        : [],
    )
    .map((declaration) => ({ from: declaration.getStart(source), to: declaration.getEnd() }))[0];

const within = (at: number, range: Readonly<{ from: number; to: number }> | undefined): boolean =>
  range !== undefined && at >= range.from && at < range.to;

/** What is wrong with how a TypeScript routes module reads bodies: nothing, where it holds. */
const faultsOf = (routes: string): readonly string[] => {
  const source = ts.createSourceFile("routes.ts", routes, ts.ScriptTarget.ES2022, true);
  const calls = callsIn(source);
  const bodyOf = declared(source, "bodyOf");
  const jsonOf = declared(source, "jsonOf");
  const handed = calls.filter(({ called }) => TAKES_JSON.includes(called));
  const files = calls.filter(({ called }) => called === TAKES_FILE);
  const reads = calls.filter(({ called }) => READS.includes(called));
  const asked = calls.find(({ called, at }) => called === "sendsJson" && within(at, bodyOf));

  return [
    // A handler is handed `() => bodyOf(...)`, and nothing else to read with.
    ...handed
      .filter(
        ({ node }) =>
          node.arguments.filter((argument) =>
            /^\(\) => bodyOf\([^()]*\)$/.test(argument.getText(source)),
          ).length !== 1,
      )
      .map(({ called }) => `${called} is not handed bodyOf to read with`),
    ...(handed.length > 0 && asked === undefined
      ? ["bodyOf does not ask what the body is called"]
      : []),
    // Whatever reads is called from inside `bodyOf`, after it asked. The one
    // parser outside it is `jsonOf`'s own, which only `bodyOf` calls.
    ...reads
      .filter(
        ({ called, at }) =>
          !(called === "JSON.parse" && within(at, jsonOf)) &&
          !(within(at, bodyOf) && asked !== undefined && asked.at < at),
      )
      .map(({ called }) => `${called} reads a body that was not asked about`),
    // A file is read only where the request said it was one.
    ...files
      .filter(({ node }) => {
        const choice = node.parent.parent;

        return !(
          ts.isConditionalExpression(choice) &&
          choice.condition.getText(source).startsWith("sendsCsv(") &&
          within(node.getStart(source), {
            from: choice.whenTrue.getStart(source),
            to: choice.whenTrue.getEnd(),
          })
        );
      })
      .map(() => `${TAKES_FILE} is reached without asking whether a file was sent`),
  ];
};

/**
 * One function of a Rust module, from its signature to the brace that ends
 * it: the one that closes the first it opens. Counted, since the module is
 * as the generator wrote it and not as a formatter would lay it out. Neither
 * function this is asked for holds a brace in a string that is not closed in
 * the same string.
 */
const rustFunction = (module: string, name: string): string => {
  const from = module.indexOf(`fn ${name}(`);
  const opens = from < 0 ? -1 : module.indexOf("{", from);
  // How deep each character leaves the braces, and the first that leaves none.
  const ends = [...module.slice(Math.max(opens, 0))].reduce<
    Readonly<{ depth: number; at: number | undefined }>
  >(
    (held, letter, at) =>
      held.at !== undefined
        ? held
        : letter === "{"
          ? { depth: held.depth + 1, at: undefined }
          : letter === "}"
            ? { depth: held.depth - 1, at: held.depth === 1 ? at : undefined }
            : held,
    { depth: 0, at: undefined },
  ).at;

  return opens < 0 || ends === undefined ? "" : module.slice(from, opens + ends + 1);
};

/** How often one text holds another. */
const count = (text: string, part: string): number => text.split(part).length - 1;

/** The same, of a Rust routes module, which no parser here reads: asked of its text. */
const rustFaultsOf = (routes: string): readonly string[] => {
  const bodyOf = rustFunction(routes, "body_of");
  const fileOf = rustFunction(routes, "file_of");
  const asked = bodyOf.indexOf("handlers::sends_json(");
  const elsewhere = routes.replace(bodyOf, "").replace(fileOf, "");
  const handed = routes.match(/handlers::(?:create|update|revise)\([^;]*;/g) ?? [];

  return [
    ...(handed.length > 0 && (asked < 0 || asked > bodyOf.indexOf("from_request("))
      ? ["body_of does not ask what the body is called before it reads it"]
      : []),
    // A handler is handed `body_of(request)`, there or on the line before.
    ...handed
      .filter((call) => !/\bbody_of\(request\)|, body, /.test(call))
      .map((call) => `not handed body_of to read with: ${call}`),
    ...(count(routes, "let body = body_of(request);") !== count(routes, ", body, ")
      ? ["a body is handed over that body_of did not make"]
      : []),
    // Nothing reads a request's bytes, or JSON out of them, anywhere else.
    ...["from_request(", "serde_json::from_", ".into_body()", "to_bytes("]
      .filter((reader) => elsewhere.includes(reader))
      .map((reader) => `${reader} reads a body outside body_of and file_of`),
    // axum's own extractors of a body, which would read one unasked.
    ...[/\bJson\([^)]*\): Json</, /: (?:Bytes|String|Form<[^>]*>),\n/]
      .filter((extractor) => extractor.test(routes))
      .map((extractor) => `a route takes a body with ${String(extractor)}`),
    // A file is read only on the branch that asked.
    ...(count(routes, "file_of(request)") !==
    count(routes, "if handlers::sends_csv(content_type_of(&headers))")
      ? ["file_of is reached without asking whether a file was sent"]
      : []),
    // What the body is called is one line of the headers. `get` answers the
    // first of two and says nothing of the second.
    ...(routes.includes(".get(header::CONTENT_TYPE)")
      ? ["the first of several Content-Type lines is believed"]
      : []),
  ];
};

describe("a route that reads a body asks what the body is called first", () => {
  it("in every TypeScript framework: one way of reading JSON, which asks before it reads", async () => {
    await holds(anySchema, async (schema) => {
      const outcomes = await Promise.all(TYPESCRIPT.map((server) => made(schema, { server })));

      expect(
        outcomes.flatMap((outcome, at) =>
          outcome.kind === "ok"
            ? faultsOf(filesOf(outcome.value).get("routes.ts") ?? "").map(
                (fault) => `${TYPESCRIPT[at]?.api ?? ""}: ${fault}`,
              )
            : [],
        ),
      ).toEqual([]);
    });
  });

  it("in Rust: one way of reading JSON, which asks before it reads, and no extractor that reads unasked", async () => {
    await holds(anySchema, async (schema) => {
      const outcome = await made(schema, { server: RUST });

      expect(
        outcome.kind === "ok" ? rustFaultsOf(filesOf(outcome.value).get("routes.rs") ?? "") : [],
      ).toEqual([]);
    });
  });

  it("and the handlers answer a body that was not read before they look at one that was", async () => {
    await holds(anySchema, async (schema) => {
      const [typescript, rust] = await Promise.all([
        made(schema, { server: TYPESCRIPT[0] ?? RUST }),
        made(schema, { server: RUST }),
      ]);
      const handlers =
        typescript.kind === "ok" ? (filesOf(typescript.value).get("handlers.ts") ?? "") : "";
      const inRust = rust.kind === "ok" ? (filesOf(rust.value).get("handlers.rs") ?? "") : "";

      // Each read of a JSON body is followed at once by the answer to one
      // that was not read.
      expect(count(handlers, "const body = await sent();")).toBe(
        count(
          handlers.replace(/\s+/g, " "),
          "const body = await sent(); if (body === UNSUPPORTED) return NOT_SAID_JSON;",
        ),
      );
      // In Rust a body is a value of one type, and the compiler holds every
      // `match` on it to all its variants: that the variant is there, and is
      // answered with the refusal, is all there is to ask.
      expect(count(inRust, "Body::Json(body) => body,")).toBe(
        count(inRust, "Body::Unsupported => return "),
      );
      expect(count(inRust, "Body::Unsupported => return ")).toBe(
        count(inRust, "UnsupportedMediaType { message: NOT_SAID_JSON }"),
      );
    });
  });

  it("is a law that can fail: a module that reads unasked is found out", () => {
    // The same checks, of modules with each rule taken out by hand. A law
    // that passes whatever it is shown holds nothing.
    const asking = [
      "const bodyOf = async (c: Context): Promise<unknown> => {",
      '  if (!sendsJson(c.req.header("Content-Type"))) return UNSUPPORTED;',
      "  return JSON.parse(await textOf(c.req.raw.body)) as unknown;",
      "};",
      'app.post("/", async (c) =>',
      "  send(",
      "    c,",
      '    sendsCsv(c.req.header("Content-Type"))',
      "      ? await handlers.createFromCsv(() => fileOf(c))",
      "      : await handlers.create(() => bodyOf(c)),",
      "  ),",
      ");",
    ].join("\n");

    expect(faultsOf(asking)).toEqual([]);
    expect(faultsOf(asking.replace(/^.*sendsJson.*\n/m, ""))).toEqual([
      "bodyOf does not ask what the body is called",
      "JSON.parse reads a body that was not asked about",
      "textOf reads a body that was not asked about",
    ]);
    expect(faultsOf(asking.replace("() => bodyOf(c)", "() => c.req.json()"))).toEqual([
      "handlers.create is not handed bodyOf to read with",
      "c.req.json reads a body that was not asked about",
    ]);
    expect(
      faultsOf(
        asking.replace(/sendsCsv\(c\.req\.header\("Content-Type"\)\)\n\s+\? (.*)\n\s+: .*,/, "$1,"),
      ),
    ).toEqual([`${TAKES_FILE} is reached without asking whether a file was sent`]);

    const rust = [
      "async fn body_of(mut request: Request) -> TaskBody {",
      "if !handlers::sends_json(content_type_of(request.headers())) {",
      "return TaskBody::Unsupported;",
      "}",
      "let bytes = match Bytes::from_request(request, &()).await {",
      "};",
      "serde_json::from_str(&text).map_or(TaskBody::Malformed, TaskBody::Json)",
      "}",
      "async fn create(request: Request) -> Response {",
      "let answer = handlers::create(&*repository, body_of(request)).await;",
      "}",
      "",
    ].join("\n");

    expect(rustFaultsOf(rust)).toEqual([]);
    expect(rustFaultsOf(rust.replace(/^if !handlers::sends_json[^]*?\n}\n/m, ""))).toEqual([
      "body_of does not ask what the body is called before it reads it",
    ]);
    expect(
      rustFaultsOf(
        rust.replace(
          "content_type_of(request.headers())",
          "request.headers().get(header::CONTENT_TYPE).and_then(|value| value.to_str().ok())",
        ),
      ),
    ).toEqual(["the first of several Content-Type lines is believed"]);
    expect(
      rustFaultsOf(
        rust.replace("request: Request) -> Response", "Json(body): Json<Value>) -> Response"),
      ),
    ).toHaveLength(1);
  });
});
