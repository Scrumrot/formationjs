import type { FieldNode, FieldShape } from "@formationjs/core";
import { ZOD_DATE, ZOD_DATE_TIME } from "@formationjs/core";
import type { Audited, RecordScopes, ResourceOptions } from "@formationjs/resource";
import { EVERY_RECORD, resourceFromForm } from "@formationjs/resource";
import { DECIMAL_PATTERN } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import type { AxumInput, AxumOutput } from "./index.js";
import { emitAxumResource } from "./index.js";
import {
  asPlainName,
  docLines,
  pascalName,
  rustFloat,
  rustString,
  snakeName,
  uniquely,
} from "./rust.js";

// The branches of the emitter, as text. Whether the text *compiles and
// answers as it should* is asserted where a compiler and a running service
// are: `examples/golden-rust` builds every golden resource and every subset
// of the operations under clippy with warnings denied, and holds the running
// service to the answers the TypeScript one gives.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<
    Pick<FieldNode, "optional" | "nullable" | "readOnly" | "defaultValue" | "caller">
  > = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };

const options = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: String(value) })),
});

const emit = (
  fields: readonly FieldNode[],
  resourceOptions: ResourceOptions = {},
  name = "Order",
  schemaOrigin: "authored" | "generated" = "generated",
): AxumOutput => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, resourceOptions);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return emitAxumResource({ resource: outcome.value, schemaOrigin });
};

const fileOf = (output: AxumOutput, path: string): string =>
  output.files.find((file) => file.path === path)?.content ?? "";

const errorsOf = (output: AxumOutput): readonly string[] =>
  output.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.message);

describe("who may", () => {
  const guarded = (
    access: AxumInput["access"],
    resourceOptions: ResourceOptions = {},
  ): AxumOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      resourceOptions,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      audit: { from: "crate::app" },
      ...(access === undefined ? {} : { access }),
    });
  };
  const rules: NonNullable<AxumInput["access"]> = {
    from: "crate::app",
    challenge: "ClientCertificate",
    access: {
      list: { kind: "anyone" },
      read: { kind: "signed-in" },
      create: { kind: "roles", roles: ["maintainer"] },
      update: { kind: "roles", roles: ["maintainer", "lead"] },
      delete: { kind: "roles", roles: ["maintainer"] },
    },
  };

  it("is one table per resource, read by name, as the config states it", () => {
    const handlers = fileOf(guarded(rules), "handlers.rs");

    expect(handlers).toContain(
      [
        "const MAY_LIST: crate::app::Grant = crate::app::Grant::Anyone;",
        "const MAY_READ: crate::app::Grant = crate::app::Grant::SignedIn;",
        'const MAY_CREATE: crate::app::Grant = crate::app::Grant::Roles(&["maintainer"]);',
        'const MAY_UPDATE: crate::app::Grant = crate::app::Grant::Roles(&["maintainer", "lead"]);',
        'const MAY_DELETE: crate::app::Grant = crate::app::Grant::Roles(&["maintainer"]);',
      ].join("\n"),
    );
    expect(handlers).toContain("pub use crate::app::{Caller, Identify};");
    // Declared once, by the app: a second `Caller` would be a second type.
    expect(handlers).not.toContain("pub enum Caller");
  });

  it("is asked before anything else about a request is looked at", () => {
    const handlers = fileOf(guarded(rules), "handlers.rs");

    expect(handlers).toContain(
      [
        "pub async fn read<R: OrderRepository>(caller: &Caller, repository: &R, raw: &str) -> Result<OrderAnswer, OrderStorageError> {",
        "if let Some(denied) = refusal(caller, MAY_READ) {",
        "return Ok(denied);",
        "}",
      ].join("\n"),
    );
    // A revise is an update, and is asked by the same rule.
    expect(handlers.split("refusal(caller, MAY_UPDATE)")).toHaveLength(3);
    expect(handlers.split("refusal(caller, MAY_DELETE)")).toHaveLength(2);
  });

  it("is asked before a byte of the body is read", () => {
    const output = guarded(rules);
    const handlers = fileOf(output, "handlers.rs");
    const routes = fileOf(output, "routes.rs");

    // The routes hand a body over as a future and wait for none themselves.
    // Awaited in the route, a body was read whole before the handler that
    // refuses the caller had been asked.
    // A file of records, the same.
    expect(routes).toContain("handlers::create(&caller, &*repository, body_of(request)).await\n");
    expect(routes).toContain(
      "handlers::create_from_csv(&caller, &*repository, file_of(request)).await\n",
    );
    expect(routes).not.toContain("file_of(request).await");
    expect(routes.split("let body = body_of(request);")).toHaveLength(3);
    expect(routes).not.toContain("body_of(request).await");
    // And each handler that takes one waits for it after it has asked.
    expect(handlers).toContain(
      [
        "pub async fn create<R: OrderRepository>(caller: &Caller, repository: &R, body: impl Future<Output = OrderBody>) -> Result<OrderAnswer, OrderStorageError> {",
        "if let Some(denied) = refusal(caller, MAY_CREATE) {",
        "return Ok(denied);",
        "}",
        "",
        "let input = match accepted(body.await) {",
      ].join("\n"),
    );
    expect(handlers.split("body.await")).toHaveLength(4);
    expect(
      handlers
        .split("body.await")
        .slice(0, -1)
        .every((ahead) =>
          ahead.slice(ahead.lastIndexOf("pub async fn ")).includes("refusal(caller, "),
        ),
    ).toBe(true);
    // Named, and not left to the prelude: a module is also built by crates of
    // an edition that has no `Future` in it.
    expect(handlers).toContain("use std::future::Future;");
  });

  it("tells a caller it could not identify to come back identified, and one it could that they may not", () => {
    const output = guarded(rules);
    const handlers = fileOf(output, "handlers.rs");
    const routes = fileOf(output, "routes.rs");

    expect(handlers).toContain("OrderAnswer::Refused(OrderProblem::Unauthenticated) => 401,");
    expect(handlers).toContain("OrderAnswer::Refused(OrderProblem::Forbidden) => 403,");
    // Nobody is told which roles would have done: that is not theirs to learn.
    expect(handlers).toContain("(_, Caller::Anonymous) => Some(UNAUTHENTICATED),");
    expect(handlers).toContain('pub const CHALLENGE: &str = "ClientCertificate";');
    expect(routes).toContain("[(header::WWW_AUTHENTICATE, handlers::CHALLENGE)],");
  });

  it("has the routes find out who is calling, and answer 500 when they could not", () => {
    const routes = fileOf(guarded(rules), "routes.rs");

    expect(routes).toContain(
      "pub fn order_routes<R: OrderRepository, A: Audit, I: Identify>(repository: R, audit: A, identify: I) -> Router {",
    );
    expect(routes).toContain(".with_state((Arc::new(repository), audit, identify))");
    expect(routes).toContain(
      [
        "let Some(caller) = who(&identify, &headers).await else {",
        "return StatusCode::INTERNAL_SERVER_ERROR.into_response();",
        "};",
      ].join("\n"),
    );
    expect(routes).toContain("handlers::read(&caller, &*repository, &key_in(&uri))");
  });

  // The first of two is what `HeaderMap::get` answers with, and behind a proxy
  // that adds its header where it should replace the caller's, that is the
  // caller's own.
  it("has the routes read a header that was sent twice as one that was not sent", () => {
    const routes = fileOf(guarded(rules), "routes.rs");

    expect(routes).toContain("fn sent_once(headers: &HeaderMap, name: &str) -> Option<String> {");
    expect(routes).toContain("let mut sent = headers.get_all(name).iter();");
    expect(routes).toContain("(Some(value), None) => value.to_str().ok().map(str::to_string),");
    expect(routes).toContain("let named = |name: &str| sent_once(headers, name);");
    expect(routes).not.toContain(".get(name)");
  });

  it("puts who tried on record, those who were refused as much as anyone", () => {
    const output = guarded(rules);

    expect(fileOf(output, "handlers.rs")).toContain("caller: Some(caller.clone()),");
    expect(fileOf(output, "routes.rs")).toContain(
      "handlers::recorded(&audit, AuditOperation::Remove, &caller, Some(&key), &arrived, answer)",
    );
  });

  it("closes an operation the rules leave out, and does not open it", () => {
    const handlers = fileOf(
      guarded({ ...rules, access: { read: { kind: "signed-in" } } }),
      "handlers.rs",
    );

    // Roles, and none named: nobody holds one of none.
    expect(handlers).toContain(
      "const MAY_CREATE: crate::app::Grant = crate::app::Grant::Roles(&[]);",
    );
  });

  it("asks nobody who they are where every operation is open to anyone", () => {
    const everyone = { kind: "anyone" } as const;
    const output = guarded({
      ...rules,
      access: {
        list: everyone,
        read: everyone,
        create: everyone,
        update: everyone,
        delete: everyone,
      },
    });
    const handlers = fileOf(output, "handlers.rs");

    expect(handlers).not.toContain("Caller");
    expect(handlers).not.toContain("Unauthenticated");
    expect(fileOf(output, "routes.rs")).not.toContain("Identify");
    // The project's entries have a place for who tried, and this has nobody to put there.
    expect(handlers).toContain("caller: None,");
    // What the app is told of it is still its rules, so the app can say them.
    expect(output.mount?.access).toEqual(
      Object.fromEntries(
        ["list", "read", "create", "update", "delete"].map((operation) => [operation, everyone]),
      ),
    );
  });

  it("is not asked by a resource generated on its own, which has no rules", () => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      {},
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const output = emitAxumResource({ resource: outcome.value, schemaOrigin: "generated" });
    const handlers = fileOf(output, "handlers.rs");

    expect(handlers).not.toContain("Caller");
    // Its own entries have no place for a caller: there is no such type here.
    expect(handlers).not.toContain("caller:");
    expect(output.mount?.access).toBeUndefined();
  });
});

// A body can stop arriving for a reason that is neither its length nor the
// time: the connection went, or what arrived was not the chunks it said it
// was. The TypeScript bindings answer that 400, as a body that is not one.
// Here every such read was `TooLarge`, 413, and a file's `Malformed` was a
// value no route could hand over. Which failure is the limit is axum's to
// say (its extractor's rejection names it), so a body is read by that.
describe("a body that stopped arriving part way", () => {
  const routes = fileOf(emit([field("total", text)]), "routes.rs");

  it("is a file that is malformed, and too large only where it was over the limit", () => {
    expect(routes).toContain(
      [
        "async fn file_of(mut request: Request) -> OrderFile {",
        "DefaultBodyLimit::max(MAX_CSV_BYTES).apply(&mut request);",
        "",
        "match Bytes::from_request(request, &()).await {",
        "Ok(bytes) => OrderFile::Bytes(bytes.to_vec()),",
        "Err(error) if out_of_time(&error) => OrderFile::TimedOut,",
        "Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => OrderFile::TooLarge,",
        "Err(_) => OrderFile::Malformed,",
        "}",
        "}",
      ].join("\n"),
    );
  });

  it("is a JSON body that is malformed, the same", () => {
    expect(routes).toContain("Err(_) => return OrderBody::Malformed,");
    // No read answers 413 for whatever stopped it: only the limit does.
    expect(routes).not.toMatch(/Err\(_\) => (?:return )?Order(?:Body|File)::TooLarge/);
    expect(routes).not.toContain("to_bytes");
  });

  it("names what it reads a body with, and nothing of it where no route reads one", () => {
    expect(routes).toContain("use axum::body::Bytes;\n");
    expect(routes).toContain(
      "use axum::extract::rejection::{BytesRejection, FailedToBufferBody, QueryRejection};\n",
    );
    expect(routes).toContain(
      "use axum::extract::{ConnectInfo, DefaultBodyLimit, FromRequest, OriginalUri, Query, Request, State};\n",
    );

    const listed = fileOf(
      emit([field("total", text)], { operations: ["list", "read"] }),
      "routes.rs",
    );

    expect(listed).toContain("use axum::extract::rejection::QueryRejection;\n");
    expect(listed).toContain("use axum::extract::{Query, State};\n");
    expect(listed).not.toMatch(/Bytes|DefaultBodyLimit|FromRequest/);

    const written = fileOf(emit([field("total", text)], { operations: ["update"] }), "routes.rs");

    expect(written).toContain(
      "use axum::extract::rejection::{BytesRejection, FailedToBufferBody};\n",
    );
    expect(written).not.toContain("file_of");
  });
});

// A body was read as JSON whatever the request called it: the routes take
// the bytes and parse them, and axum's own `Json`, which asks, is not what
// reads them. A page of another site can have a browser send text that reads
// as JSON, so the routes ask what a body is called themselves, first.
describe("a body the request did not call JSON", () => {
  const output = emit([field("total", text)]);
  const routes = fileOf(output, "routes.rs");
  const handlers = fileOf(output, "handlers.rs");

  it("is not read: the routes ask what it is called before they take a byte of it", () => {
    const reading = routes.slice(routes.indexOf("async fn body_of("));

    expect(reading.indexOf("handlers::sends_json(")).toBeGreaterThan(-1);
    expect(reading.indexOf("handlers::sends_json(")).toBeLessThan(
      reading.indexOf("Bytes::from_request("),
    );
    // And nothing reads JSON out of a request anywhere else in the module.
    expect(routes.match(/serde_json::from_/g)).toHaveLength(1);
    expect(routes).not.toMatch(/\bJson\(.*\): Json</);
  });

  it("is answered 415 with the sentence the TypeScript output says, wherever a body is read", () => {
    expect(handlers).toContain("Unsupported,");
    expect(handlers).toContain("UnsupportedMediaType { message: &'static str },");
    expect(handlers).toContain(
      "OrderAnswer::Refused(OrderProblem::UnsupportedMediaType { .. }) => 415,",
    );
    expect(handlers).toContain(
      'const NOT_SAID_JSON: &str = "The body was not read: the request\'s Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json, or a file of records, with Content-Type: text/csv.";',
    );
    // A create and a replace through `accepted`, and a revise by itself.
    expect(handlers.match(/OrderBody::Unsupported => return /g)).toHaveLength(2);
    expect(handlers).toContain(
      [
        "pub fn sends_json(content_type: Option<&str>) -> bool {",
        "content_type.is_some_and(|value| {",
        "value.split(';').next().unwrap_or_default().trim_matches([' ', '\\t']).eq_ignore_ascii_case(",
        '"application/json",',
        ")",
        "})",
        "}",
      ].join("\n"),
    );
  });

  // `HeaderMap::get` answers the first of several lines and says nothing of
  // the rest, so a body under `Content-Type: application/json` and then
  // `Content-Type: text/plain` was read, and a file under `text/csv` first was
  // imported. Every TypeScript route answers that request 415 and reads
  // nothing (`contentTypeOf` in server-kit's `emit-body.ts`): what stood in
  // front may have gone by the last line. Whether the service answers so is
  // for `examples/golden-rust`, where there is a compiler; this is the text.
  it("is one whose request has two Content-Type lines: two are none, as in the TypeScript output", () => {
    expect(routes).toContain(
      [
        "fn content_type_of(headers: &HeaderMap) -> Option<&str> {",
        "let mut said = headers.get_all(header::CONTENT_TYPE).iter();",
        "",
        "match (said.next(), said.next()) {",
        "(Some(value), None) => value.to_str().ok(),",
        "_ => None,",
        "}",
        "}",
      ].join("\n"),
    );
    // Both readers ask it: a record as JSON, and a file of records.
    expect(routes).toContain(
      [
        "async fn body_of(mut request: Request) -> OrderBody {",
        "if !handlers::sends_json(content_type_of(request.headers())) {",
        "return OrderBody::Unsupported;",
        "}",
      ].join("\n"),
    );
    expect(routes).toContain(
      [
        "let answer = if handlers::sends_csv(content_type_of(&headers)) {",
        "handlers::create_from_csv(&*repository, file_of(request)).await",
        "} else {",
        "handlers::create(&*repository, body_of(request)).await",
        "};",
      ].join("\n"),
    );
    // And it is declared once, wherever a body is read and whoever is asked.
    const followed = resourceFromForm(
      {
        name: "Order",
        fields: [
          field("total", text),
          // What puts a list in the order its records were made in, which is
          // what can be followed.
          field(
            "createdAt",
            { kind: "date", time: true, encoding: "iso-string" },
            { readOnly: true },
          ),
        ],
        diagnostics: [],
      },
      { follow: true },
    );

    if (followed.kind === "failed") throw new Error(JSON.stringify(followed.diagnostics));

    const shapes = [
      output,
      emit([field("total", text)], { operations: ["read", "update"] }),
      emit([field("total", text)], { operations: ["create"] }),
      // A list that is followed, behind a sign-in: the routes that read the
      // most headers there are.
      emitAxumResource({
        resource: followed.value,
        schemaOrigin: "generated",
        database: "postgres",
        audit: { from: "crate::app" },
        access: {
          from: "crate::app",
          challenge: "Bearer",
          access: {
            list: { kind: "signed-in" },
            read: { kind: "signed-in" },
            create: { kind: "signed-in" },
            update: { kind: "signed-in" },
            delete: { kind: "signed-in" },
          },
        },
      }),
    ].map((one) => fileOf(one, "routes.rs"));

    expect(shapes).toHaveLength(4);
    shapes.forEach((module) => {
      expect(module.split("fn content_type_of(")).toHaveLength(2);
      expect(module).toContain("use axum::http::{HeaderMap,");
      // Nothing in a module of routes reads the first line of several.
      expect(module).not.toMatch(/\.get\(header::/);
      expect(module.match(/handlers::sends_(json|csv)\(content_type_of\(/g)?.length).toBe(
        module.match(/handlers::sends_(json|csv)\(/g)?.length,
      );
    });
  });

  it("is declared nowhere that no operation reads a body", () => {
    const reading = emit([field("total", text)], { operations: ["list", "read", "delete"] });

    expect(fileOf(reading, "routes.rs")).not.toContain("content_type_of");

    expect(fileOf(reading, "handlers.rs")).not.toContain("sends_json");
    expect(fileOf(reading, "handlers.rs")).not.toContain("Unsupported");
    expect(fileOf(reading, "routes.rs")).not.toContain("sends_json");
  });
});

// Every failure to read a body was once a body too large, 413. A body whose
// request ran out of time is not that: whoever sent it was answered 408 by
// whatever keeps the time, and the record of who changed what has to say the
// same. What keeps the time is not the module's to know (a created project's
// `src/timeout.rs`, or anything else that wraps the body), so the two agree
// on the standard library alone: an I/O error of the kind `TimedOut`.
describe("a body that was cut off by time", () => {
  const output = emit([field("total", text)]);
  const routes = fileOf(output, "routes.rs");
  const handlers = fileOf(output, "handlers.rs");

  it("is told from one that was too large by what the read failed with", () => {
    expect(routes).toContain(
      [
        "async fn body_of(mut request: Request) -> OrderBody {",
        "if !handlers::sends_json(content_type_of(request.headers())) {",
        "return OrderBody::Unsupported;",
        "}",
        "",
        "DefaultBodyLimit::max(MAX_BODY_BYTES).apply(&mut request);",
        "",
        "let bytes = match Bytes::from_request(request, &()).await {",
        "Ok(bytes) => bytes,",
        "Err(error) if out_of_time(&error) => return OrderBody::TimedOut,",
        "Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => return OrderBody::TooLarge,",
        "Err(_) => return OrderBody::Malformed,",
        "};",
      ].join("\n"),
    );
    // Looked for down the chain of causes: axum wraps what a body failed
    // with, and so may whatever wrapped the body.
    expect(routes).toContain("fn out_of_time(error: &(dyn std::error::Error + 'static)) -> bool {");
    expect(routes).toContain(".is_some_and(|error| error.kind() == std::io::ErrorKind::TimedOut)");
    expect(routes).toContain("error.source()");
  });

  it("is answered 408 wherever a body is read, which is what goes on record", () => {
    expect(handlers).toContain("OrderAnswer::Refused(OrderProblem::TimedOut) => 408,");
    expect(handlers).toContain("OrderBody::TimedOut => return Err(OrderProblem::TimedOut),");
    expect(handlers).toContain(
      "OrderBody::TimedOut => return Ok(OrderAnswer::Refused(OrderProblem::TimedOut)),",
    );
  });

  it("asks for no crate to do it", () => {
    expect(routes).not.toMatch(/tower_http|http_body|hyper/);
  });

  it("is nothing a resource that reads no body knows of", () => {
    const readOnly = emit([field("total", text)], { operations: ["list", "read", "delete"] });

    expect(fileOf(readOnly, "routes.rs")).not.toContain("out_of_time");
    expect(fileOf(readOnly, "handlers.rs")).not.toContain("TimedOut");
  });
});

// What went wrong is the operator's to read, and where it is said is the
// crate's to choose: an event is heard only in a crate that lists `tracing`
// and sets up a subscriber, and the emitter can see neither.
describe("how a route says why it answered 500", () => {
  const emitted = (logs?: AxumInput["logs"]): AxumOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      {},
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      audit: { from: "crate::app" },
      // Guarded, so that both things a route can fail at are written: its
      // storage, and finding out who is calling.
      access: {
        from: "crate::app",
        challenge: "ClientCertificate",
        access: { list: { kind: "signed-in" }, read: { kind: "signed-in" } },
      },
      ...(logs === undefined ? {} : { logs }),
    });
  };
  const said = (routes: string, macro: string): number =>
    routes.split(`${macro}("orders: {error}");`).length - 1;

  it("prints a line on standard error where nobody chose, which asks nothing of the crate", () => {
    const routes = fileOf(emitted(), "routes.rs");

    // Storage, finding out who is calling, and the entry of a request whose
    // sender could not be found out, where that could not be kept.
    expect(said(routes, "eprintln!")).toBe(3);
    // No file names the crate: a module generated on its own compiles in a
    // crate that has never heard of it.
    expect(emitted().files.some((file) => file.content.includes("tracing"))).toBe(false);
    expect(emitted("stderr")).toEqual(emitted());
  });

  it("says it as an event where that is asked for, and writes nothing else differently", () => {
    const events = emitted("tracing");
    const routes = fileOf(events, "routes.rs");

    expect(said(routes, "tracing::error!")).toBe(3);
    expect(routes).not.toContain("eprintln!");
    // The macro is the whole of the difference, in the one file that says it.
    expect({
      ...events,
      files: events.files.map((file) => ({
        ...file,
        content: file.content.replaceAll("tracing::error!(", "eprintln!("),
      })),
    }).toEqual(emitted());
  });
});

describe("what is put on record", () => {
  const recording = (
    audit?: Readonly<{ from: string }>,
    resourceOptions: ResourceOptions = {},
  ): AxumOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      resourceOptions,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      ...(audit === undefined ? {} : { audit }),
    });
  };

  it("is declared by the handlers of a resource with nothing over it", () => {
    const handlers = fileOf(recording(), "handlers.rs");

    expect(handlers).toContain("pub struct AuditEntry {");
    expect(handlers).toContain("pub trait Audit: Clone + Send + Sync + 'static {");
    expect(handlers).toContain("impl Audit for ToOutput {");
    expect(handlers).toContain("impl Audit for Unrecorded {");
    // Of this resource, and said so.
    expect(handlers).toContain("one attempt to change an order");
  });

  it("is taken from the app that declares it, in a project", () => {
    const handlers = fileOf(recording({ from: "crate::app" }), "handlers.rs");

    expect(handlers).toContain(
      "pub use crate::app::{Arrived, Audit, AuditEntry, AuditError, AuditOperation, Claimed, ToOutput, Unrecorded};",
    );
    // One declaration in a crate: a second would be a second type.
    expect(handlers).not.toContain("pub struct AuditEntry {");
    expect(handlers).not.toContain("use time::");
  });

  it("is read off the answer, with the key a create made", () => {
    const handlers = fileOf(recording(), "handlers.rs");

    expect(handlers).toContain("pub async fn recorded<A: Audit>(");
    expect(handlers).toContain(
      "Ok(OrderAnswer::Created { record, .. }) => Some(record.id.clone()),",
    );
    expect(handlers).toContain("key: made.or_else(|| key.map(str::to_string)),");
    expect(handlers).toContain('resource: "orders",');
    // Storage that failed is answered 500, and that is what goes on record.
    expect(handlers).toContain("status: attempt.as_ref().map_or(500, OrderAnswer::status),");
  });

  it("spells a number a create made as the text an address would", () => {
    const outcome = resourceFromForm(
      { name: "Seat", fields: [field("number", whole), field("row", text)], diagnostics: [] },
      { key: "number" },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    expect(
      fileOf(
        emitAxumResource({ resource: outcome.value, schemaOrigin: "generated" }),
        "handlers.rs",
      ),
    ).toContain("Ok(SeatAnswer::Created { record, .. }) => Some(record.number.to_string()),");
  });

  it("has no create to read a key off, where nothing is created", () => {
    const handlers = fileOf(
      recording(undefined, { operations: ["read", "delete"] }),
      "handlers.rs",
    );

    expect(handlers).toContain("key: key.map(str::to_string),");
    expect(handlers).not.toContain("let made");
  });

  it("is put there by every route that changes a record, and by no other", () => {
    const routes = fileOf(recording(), "routes.rs");

    expect(routes).toContain(
      "pub fn order_routes<R: OrderRepository, A: Audit>(repository: R, audit: A) -> Router {",
    );
    expect(routes).toContain(".with_state((Arc::new(repository), audit))");
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Create, None, &arrived, answer).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Update, Some(&key), &arrived, answer).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Revise, Some(&key), &arrived, answer).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Remove, Some(&key), &arrived, answer).await;",
    );
    // A list and a read take the state and leave the audit unnamed.
    expect(routes).toContain(
      "varied(send(handlers::list(&*repository, &query, accept.as_deref()).await))",
    );
    expect(routes).toContain("send(handlers::read(&*repository, &key_in(&uri)).await)");
    expect(routes.split("handlers::recorded(")).toHaveLength(5);
  });

  it("is nothing at all for a resource that changes no record", () => {
    const readOnly = recording(undefined, { operations: ["list", "read"] });

    expect(fileOf(readOnly, "handlers.rs")).not.toContain("Audit");
    expect(fileOf(readOnly, "routes.rs")).not.toContain("Audit");
    expect(fileOf(readOnly, "routes.rs")).toContain(
      "pub fn order_routes<R: OrderRepository>(repository: R) -> Router {",
    );
    expect(readOnly.mount?.writes).toBe(false);
    expect(recording().mount?.writes).toBe(true);
  });
});

describe("text as Rust source", () => {
  it("writes a string literal Rust reads back as the same text", () => {
    expect(rustString('say "hi"')).toBe('"say \\"hi\\""');
    expect(rustString("a\\b")).toBe('"a\\\\b"');
    expect(rustString("line\nbreak\ttab")).toBe('"line\\nbreak\\ttab"');
    // JSON would write `\u0000`, which is an error in Rust.
    expect(rustString("a\u0000b")).toBe('"a\\u{0}b"');
    // Made from its number: the character itself, in this file, is a line
    // nobody can see the end of.
    expect(rustString(`a${String.fromCodePoint(0x2028)}b`)).toBe('"a\\u{2028}b"');
    // What is plainly printable is written as it is, in any alphabet.
    expect(rustString("名前 é 😀")).toBe('"名前 é 😀"');
  });

  it("writes a whole number as the float a bound is compared as", () => {
    expect(rustFloat(5)).toBe("5.0");
    expect(rustFloat(0.5)).toBe("0.5");
    expect(rustFloat(-3)).toBe("-3.0");
    expect(rustFloat(1e21)).toBe("1e+21");
  });

  it("names a field in snake case, whatever case the property is in", () => {
    expect(snakeName("placedAt", "field_1")).toBe("placed_at");
    expect(snakeName("display_name", "field_1")).toBe("display_name");
    expect(snakeName("APIKey", "field_1")).toBe("api_key");
    expect(snakeName("2fa", "field_1")).toBe("_2fa");
    expect(snakeName("名前", "field_1")).toBe("名前");
    // Nothing a name can be made of.
    expect(snakeName("+", "field_3")).toBe("field_3");
  });

  it("writes a word Rust keeps as the raw identifier it still is, or with an underscore", () => {
    expect(snakeName("type", "field_1")).toBe("r#type");
    expect(snakeName("match", "field_1")).toBe("r#match");
    // These four cannot be written raw.
    expect(snakeName("self", "field_1")).toBe("self_");
    expect(snakeName("crate", "field_1")).toBe("crate_");
  });

  it("names a variant only from text that makes a name", () => {
    expect(pascalName("in-progress")).toBe("InProgress");
    expect(pascalName("USD")).toBe("Usd");
    expect(pascalName("1st")).toBeUndefined();
    expect(pascalName("+")).toBeUndefined();
    expect(pascalName("")).toBeUndefined();
    expect(pascalName("self")).toBeUndefined();
    // By its letters, where it is spelled with what cannot be seen; and by
    // nothing, where that is all it is.
    expect(pascalName(`a${String.fromCodePoint(0x200d)}b`)).toBe("AB");
    expect(pascalName(String.fromCodePoint(0x3164))).toBeUndefined();
    expect(pascalName(String.fromCodePoint(0x1160, 0xfe0f))).toBeUndefined();
  });

  it("tells two names that fold to one apart, in the order they came", () => {
    expect(uniquely(["display_name", "display_name", "display_name"])).toEqual([
      "display_name",
      "display_name_2",
      "display_name_3",
    ]);
    // A number already taken by a property's own name is passed over.
    expect(uniquely(["a", "a_2", "a"])).toEqual(["a", "a_2", "a_3"]);
  });
});

describe("the files", () => {
  it("is a module of five parts, and an example where a body is read", () => {
    const output = emit([field("total", whole)]);

    expect(output.folder).toBe("orders");
    expect(output.files.map((file) => file.path)).toEqual([
      "mod.rs",
      "model.rs",
      "repository.rs",
      "handlers.rs",
      "routes.rs",
      "example.rs",
    ]);
    // Compiled for tests alone, so that a binary that never calls it is not
    // told it has a function nobody uses.
    expect(fileOf(output, "mod.rs")).toContain("#[cfg(test)]\npub mod example;");
  });

  it("has no example, and no reader, for a resource nothing is written to", () => {
    const output = emit([field("total", whole)], { operations: ["list", "read"] });

    expect(output.files.map((file) => file.path)).not.toContain("example.rs");
    expect(fileOf(output, "mod.rs")).not.toContain("example");
    expect(fileOf(output, "model.rs")).not.toContain("parse_order_input");
    expect(fileOf(output, "model.rs")).not.toContain("OrderInput");
    expect(fileOf(output, "handlers.rs")).not.toContain("OrderBody");
    expect(fileOf(output, "routes.rs")).not.toContain("body_of");
  });

  it("names the module for the plural in snake case", () => {
    expect(emit([field("total", whole)], {}, "PurchaseOrder").folder).toBe("purchase_orders");
  });
});

describe("how a field is held", () => {
  const model = (fields: readonly FieldNode[]): string => fileOf(emit(fields), "model.rs");

  it("holds a field that may be left out as an Option that is left out again", () => {
    const source = model([field("note", text, { optional: true })]);

    expect(source).toContain(
      '#[serde(skip_serializing_if = "Option::is_none")]\npub note: Option<String>,',
    );
    expect(source).toContain('let note = optional(fields.get("note"), |value|');
  });

  it("holds null in a required field as a value, and in an optional one as nothing", () => {
    const source = model([
      field("closed", text, { nullable: true }),
      field("note", text, { optional: true, nullable: true }),
    ]);

    // Required: `None` is null, and is written out as null.
    expect(source).toContain("pub closed: Option<String>,");
    expect(source).toContain('let closed = nullable(fields.get("closed"), |value|');
    // Optional: a record's own field has one blank.
    expect(source).toContain('let note = blank(fields.get("note"), |value|');
  });

  it("keeps null apart from left out inside a document, where both can be stored", () => {
    const source = model([
      field("customer", {
        kind: "object",
        fields: [
          {
            ...field("nickname", text, { optional: true, nullable: true }),
            path: ["customer", "nickname"],
          },
        ],
      }),
    ]);

    expect(source).toContain("pub nickname: Option<Option<String>>,");
    expect(source).toContain(
      'let nickname = optional(fields.get("nickname"), |value| nullable(value, |value|',
    );
  });

  it("fills a field a body leaves out from the default the schema states, on a record's own fields", () => {
    const source = model([
      field("stock", whole, { optional: true, defaultValue: 0 }),
      field("status", options("draft", "live"), { optional: true, defaultValue: "draft" }),
    ]);

    expect(source).toContain('let stock = defaulted(fields.get("stock"), 0, |value|');
    expect(source).toContain(
      'let status = defaulted(fields.get("status"), OrderStatus::Draft, |value|',
    );
  });

  it("renames a field whose Rust name is not the property's", () => {
    const source = model([field("placedAt", text), field("type", text)]);

    expect(source).toContain('#[serde(rename = "placedAt")]\npub placed_at: String,');
    // A raw identifier is still the name it spells: nothing to rename.
    expect(source).toContain("pub r#type: String,");
    expect(source).not.toContain('rename = "type"');
  });

  it("does not let a property called `path` take the place of the reader's own path", () => {
    const source = model([field("path", text), field("after", text)]);

    expect(source).toContain('let path_ = text(fields.get("path"), &under(path, "path"), issues');
    // The next field still reads the path it was handed, not the text just read.
    expect(source).toContain('let after = text(fields.get("after"), &under(path, "after"), issues');
    expect(source).toContain("path: path_?,");
  });
});

describe("options", () => {
  const model = (shape: FieldShape): string => fileOf(emit([field("state", shape)]), "model.rs");

  it("declares an enum where every option is text that names a variant", () => {
    const source = model(options("draft", "in-progress", "USD"));

    expect(source).toContain("pub enum OrderState {");
    expect(source).toContain('#[serde(rename = "draft")]\nDraft,');
    expect(source).toContain('#[serde(rename = "in-progress")]\nInProgress,');
    expect(source).toContain(
      '&[("draft", OrderState::Draft), ("in-progress", OrderState::InProgress), ("USD", OrderState::Usd)]',
    );
  });

  it("names the choices to whoever sent none of them, unless the schema has a sentence for it", () => {
    const priced = {
      ...options("low", "high"),
      message: { text: "Pick one", authored: true },
    } as FieldShape;

    expect(model(options("low", "high"))).toContain('"Must be one of: low, high"');
    expect(model(options(1, 2.5))).toContain('"Must be one of: 1, 2.5"');
    expect(model(options("only"))).toContain('"Must be only"');
    expect(model(priced)).toContain('"Pick one"');
    expect(model(priced)).not.toContain("Must be");
  });

  // Options in scripts that are spelled with what cannot be seen, each
  // made from its numbers so that this file holds none of them.
  const at = (...points: readonly number[]): string => String.fromCodePoint(...points);
  const NON_JOINER = at(0x200c);
  const PERSIAN = at(0x645, 0x6cc, 0x200c, 0x62e, 0x648, 0x627, 0x647, 0x645);
  const HINDI = at(0x930, 0x915, 0x94d, 0x200d, 0x924);
  const KOREAN = at(0xb300, 0xae30);

  /**
   * Whether text holds a character nobody can see, asked of Unicode's
   * general categories here and of nothing the generator says: a hole in
   * its own answer would otherwise be the same hole in this test.
   */
  const UNSEEN =
    /[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\p{Noncharacter_Code_Point}]|(?! )\p{Zs}/u;
  const raw = (source: string): readonly string[] =>
    [...source.replace(/\n/g, "")]
      .filter((character) => UNSEEN.test(character))
      .map((character) => `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase()}`);

  /** Every string literal of a Rust file as the text it holds: a quote, a backslash, three named characters, a code point in braces. */
  const strings = (source: string): readonly string[] =>
    (source.match(/"(?:[^"\\\n]|\\.)*"/g) ?? []).map((literal) =>
      literal
        .slice(1, -1)
        .replace(/\\(?:u\{([0-9a-fA-F]+)\}|(.))/g, (_, point: string | undefined, named: string) =>
          point !== undefined
            ? String.fromCodePoint(Number.parseInt(point, 16))
            : ({ n: "\n", r: "\r", t: "\t" }[named] ?? named),
        ),
    );

  it("names a variant by an option's letters, and never with what cannot be seen in it", () => {
    // Unicode lets an identifier hold the two joiners, a variation selector
    // and the grapheme joiner (`XID_Continue`), and start with a Hangul
    // filler (`XID_Start`). Asked only that, each of these options was
    // written as a variant's name with the character in it, raw: beside a
    // string that escaped the same character, and in source rustc refuses.
    const source = model(options(PERSIAN, HINDI, KOREAN, `co${at(0xad)}operate`));

    expect(raw(source)).toEqual([]);
    expect(source).toContain("pub enum OrderState {");
    expect(source).toContain(
      `#[serde(rename = "${at(0x645, 0x6cc)}\\u{200c}${at(0x62e, 0x648, 0x627, 0x647, 0x645)}")]\n${PERSIAN.replace(NON_JOINER, "")},`,
    );
    expect(source).toContain(
      `#[serde(rename = "${at(0x930, 0x915, 0x94d)}\\u{200d}${at(0x924)}")]\n${at(0x930, 0x915, 0x94d, 0x924)},`,
    );
    expect(source).toContain(`\n${KOREAN},\n`);
    expect(source).toContain('#[serde(rename = "co\\u{ad}operate")]\nCoOperate,');
    // And the value each variant stands for is still the option, whole.
    expect(strings(source)).toEqual(
      expect.arrayContaining([PERSIAN, HINDI, KOREAN, `co${at(0xad)}operate`]),
    );
  });

  it.each([
    ["a Persian word with its non-joiner", PERSIAN],
    ["a Hindi word with a joiner", HINDI],
    ["a Hangul filler alone", at(0x3164)],
    ["a half-width Hangul filler alone", at(0xffa0)],
    ["a Korean word with a filler in it", `${at(0xb300)}${at(0x3164)}${at(0xae30)}`],
    ["a kanji in a registered form", at(0x8fbb, 0xe0100)],
    ["a Mongolian letter with a variation selector", at(0x182d, 0x180b)],
    ["a Mongolian word with its vowel separator", at(0x1820, 0x180e, 0x1820)],
    ["Cyrillic with a grapheme joiner", `${at(0x430)}${at(0x34f)}${at(0x431)}`],
    ["a heart with its variation selector", at(0x2764, 0xfe0f)],
    ["a letter and a tag", `a${at(0xe0061)}`],
    ["a tab", "\t"],
    ["a no-break space between two words", `${at(0x645)}${at(0xa0)}${at(0x646)}`],
    ["a zero-width space in a word", `${at(0x645)}${at(0x200b)}${at(0x646)}`],
  ])("writes no such character for %s, as a variant or as text", (_, option) => {
    const source = model(options(option, "plain"));

    expect(raw(source)).toEqual([]);
    expect(strings(source)).toContain(option);
  });

  it("holds options as text where what is left of one is no name, or is another's", () => {
    // What this does for any option that names nothing: the field is the
    // text it was sent as, checked against the list. A filler alone has no
    // letter left, a heart never had one, and the Persian word without its
    // non-joiner is another word, and an honest one, with the same letters.
    const held = [
      options(at(0x3164), "plain"),
      options(at(0x2764, 0xfe0f), "plain"),
      options("\t", "plain"),
      options(PERSIAN, PERSIAN.replace(NON_JOINER, "")),
    ].map(model);

    expect(held.map((source) => source.includes("pub enum"))).toEqual([false, false, false, false]);
    expect(held.map((source) => source.includes("pub state: String,"))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(held.flatMap(raw)).toEqual([]);
  });

  it("names no two variants Rust would take for one: each is in the composed form it compares names in", () => {
    // Rust puts an identifier into NFC before it compares it. A name that
    // is not in that form already is no name here, so two that differ here
    // differ to the compiler.
    const composed = at(0x439);
    const decomposed = at(0x438, 0x306);

    expect(pascalName(composed)).toBe(at(0x419));
    expect(pascalName(decomposed)).toBeUndefined();
    expect(pascalName(`${at(0x438)}${NON_JOINER}${at(0x306)}`)).toBeUndefined();
    expect(model(options(composed, decomposed))).not.toContain("pub enum");
  });

  it("makes no name of text too long to be one, and takes no time over asking", () => {
    // A Cyrillic letter and two hundred thousand combining marks: every
    // one of them a character an identifier may hold, and half a minute to
    // put into its composed form.
    const long = `${at(0x430)}${at(0x301, 0x323).repeat(100_000)}`;
    const started = performance.now();
    const named = pascalName(long);
    const source = model(options(long, "plain"));
    const took = performance.now() - started;

    expect(named).toBeUndefined();
    expect(source).toContain("pub state: String,");
    expect(took).toBeLessThan(3000);
    // As long as a name may be, it still is one.
    expect(pascalName(at(0x431).repeat(1024))).toBe(`${at(0x411)}${at(0x431).repeat(1023)}`);
    expect(pascalName(at(0x431).repeat(1025))).toBeUndefined();
  });

  it("gives a variant its capital by code point: a letter outside the basic plane has one too", () => {
    // Deseret, whose small letters are U+10428 on and whose capitals are
    // forty below. `charAt(0)` took half of the first letter, which has no
    // capital, and the variant was named all in small letters: a type's
    // name rustc refuses for its case, in every enum of the module.
    const small = at(0x10428, 0x10429, 0x1042a);

    expect(pascalName(small)).toBe(at(0x10400, 0x10429, 0x1042a));
    expect(pascalName(at(0x10400, 0x10401))).toBe(at(0x10400, 0x10429));
    expect(model(options(small, "plain"))).toContain(`\n${at(0x10400, 0x10429, 0x1042a)},\n`);
    // And in the basic plane it is what it always was.
    expect(["draft", "USD", at(0xe9, 0xe8), at(0x430, 0x431)].map(pascalName)).toEqual([
      "Draft",
      "Usd",
      at(0xc9, 0xe8),
      at(0x410, 0x431),
    ]);
  });

  it("says once, of names in letters that are not ASCII, where rustc takes an allow for its lints about them", () => {
    const notes = (output: AxumOutput): readonly string[] =>
      output.diagnostics
        .filter((entry) => entry.code === "emit/identifier-lints")
        .map((entry) => `${entry.severity}: ${entry.message}`);
    const cherokee = at(0x13a0, 0x13a1, 0x13a2);
    const greek = at(0x3b1, 0x3bf, 0x3bd);

    // Nothing of ASCII names, which is every schema's output as it was.
    expect(notes(emit([field("state", options("draft", "in-progress"))]))).toEqual([]);
    // Nor of an option that names no variant, and so no identifier.
    expect(notes(emit([field("state", options(at(0x2764, 0xfe0f), "plain"))]))).toEqual([]);
    expect(
      notes(
        emit([
          field("state", options(cherokee, "plain")),
          field("kind", options(greek, cherokee)),
          field(at(0x540d, 0x524d), text),
        ]),
      ),
    ).toEqual([
      `info: The Rust written for "Order" names 3 things in the schema's own letters, which are not ASCII: ${at(0x13a0, 0xab71, 0xab72)}, ${at(0x391, 0x3bf, 0x3bd)}, ${at(0x540d, 0x524d)}. rustc has lints for such names (uncommon_codepoints, mixed_script_confusables, confusable_idents) that speak for some alphabets and not for others, and it honours an allow for them only at the root of the crate, which is a file of yours that formation does not write. Where one of them fires and the project denies warnings, put this at the top of src/lib.rs (and of src/main.rs, where that declares modules of its own), under a comment saying that the names formation writes from a schema are the schema's words: #![allow(uncommon_codepoints, mixed_script_confusables, confusable_idents)]`,
    ]);
    // No file is given an attribute rustc would ignore, and warn of.
    expect(
      emit([field("state", options(cherokee, "plain"))]).files.filter((file) =>
        /allow\((?:uncommon_codepoints|mixed_script_confusables|confusable_idents)/.test(
          file.content,
        ),
      ),
    ).toEqual([]);
  });

  it("holds options as text where two would be one variant", () => {
    const source = model(options("in-progress", "in_progress"));

    expect(source).not.toContain("pub enum");
    expect(source).toContain("pub state: String,");
    expect(source).toContain(".map(String::from)");
  });

  it("holds whole numbers as integers, others as floats, and a mix as JSON", () => {
    expect(model(options(1, 2, 3))).toContain("pub state: i64,");
    expect(model(options(1, 2, 3))).toContain("&[(1.0, 1), (2.0, 2), (3.0, 3)]");
    expect(model(options(0.5, 1))).toContain("pub state: f64,");
    expect(model(options(0.5, 1))).toContain("&[(0.5, 0.5), (1.0, 1.0)]");
    expect(model(options("auto", 1))).toContain("pub state: Value,");
    expect(model(options("auto", 1))).toContain('&[Value::from("auto"), Value::from(1_i64)]');
  });
});

describe("the names a module declares", () => {
  it("gives a nested type another name than one the module already has", () => {
    // An object field called `input` would be `OrderInput`, which is what a
    // client sends.
    const source = fileOf(
      emit([
        field("input", { kind: "object", fields: [{ ...field("a", text), path: ["input", "a"] }] }),
      ]),
      "model.rs",
    );

    expect(source).toContain("pub struct OrderInput2 {");
    expect(source).toContain("pub input: OrderInput2,");
    expect(source.match(/pub struct OrderInput \{/g)).toHaveLength(1);
  });

  it("names a list's items in the singular, and a second type of that name by number", () => {
    const line: FieldShape = {
      kind: "object",
      fields: [{ ...field("sku", text), path: ["x", "sku"] }],
    };
    const source = fileOf(
      emit([field("line", line), field("lines", { kind: "array", of: line })]),
      "model.rs",
    );

    expect(source).toContain("pub line: OrderLine,");
    expect(source).toContain("pub lines: Vec<OrderLine2>,");
  });
});

describe("what is refused, and said", () => {
  it("refuses an authored validator, whose rules may be code", () => {
    const output = emit([field("total", whole)], {}, "Order", "authored");

    expect(output.files).toEqual([]);
    expect(errorsOf(output).join(" ")).toContain("z.toJSONSchema");
  });

  it("refuses a resource named for a type the module uses", () => {
    const output = emit([field("total", whole)], {}, "Option");

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'A Rust module cannot declare a type named "Option" beside the types it uses of that name. Choose another with --name (or "name" in a project\'s config).',
    ]);
  });

  it("refuses a field only the app can fill, which it has no way to ask for yet", () => {
    const output = emit([field("total", whole), field("status", text, { readOnly: true })]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output).join(" ")).toContain('a field only the app can fill ("status")');
  });

  // Until the Rust handlers and repositories keep them. Written without
  // them, the service would give every record to every caller under a config
  // that says otherwise, which is worse than not being written.
  it("refuses a resource whose config says which records a caller is given", () => {
    const outcome = resourceFromForm(
      {
        name: "Thread",
        fields: [field("title", text), field("members", { kind: "array", of: text })],
        diagnostics: [],
      },
      {},
    );
    const refused = (records: RecordScopes): AxumOutput =>
      outcome.kind === "failed"
        ? { folder: "", files: [], diagnostics: outcome.diagnostics }
        : emitAxumResource({ resource: outcome.value, schemaOrigin: "generated", records });
    const output = refused({
      read: { kind: "list-field", field: "members" },
      update: { kind: "list-field", field: "members" },
      delete: { kind: "all" },
      seen: [],
    });

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'The axum target cannot yet generate a resource whose records are not every caller\'s alike: "Thread" states "records" in the project\'s config. Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.',
    ]);
    // Stated, and every record: still refused. What a rule says is the
    // TypeScript side's to read until this side reads any, and a config is
    // not to mean one thing in one language and nothing in the other.
    expect(refused(EVERY_RECORD).files).toEqual([]);
  });

  // A list that can be followed was refused here too, until it was generated:
  // what is written for one, and what is still refused of it, is
  // `emit-follow.test.ts`.

  it("refuses a field the server fills with who is calling, and not as one the app fills", () => {
    const output = emit([
      field("body", text),
      field("author", text, { readOnly: true, caller: "creator" }),
    ]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'The axum target cannot yet generate a resource whose records are not every caller\'s alike: "Order" has a field the server fills with who is calling ("author", "x-formation-caller"). Which records a caller is given is generated for a TypeScript API (hono, express, fastify) and not yet for a Rust one: take it out, or generate this project with a TypeScript API.',
    ]);
  });

  // The table would refuse the second of two such rows, and a Rust service would
  // answer that as a fault of its own.
  it("refuses a resource with a unique constraint", () => {
    // Short enough for the index, or the resource is refused before it gets here.
    const short: FieldShape = { kind: "string", max: { value: 80 } };
    const named = (unique: FieldNode["unique"]): FieldNode => ({
      ...field("name", short),
      ...(unique === undefined ? {} : { unique }),
    });
    const output = emit([field("team", text), named({ within: [] })]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'The axum target cannot yet generate a resource with a unique constraint: "name" of "Order" is said to hold a value no other record has ("x-formation-unique"), and a Rust service would answer a value that is taken as a fault of its own (500). It is answered by a TypeScript API (hono, express, fastify) and not yet by a Rust one: take the keyword out, or generate this project with a TypeScript API.',
    ]);
    expect(emit([field("team", short), named({ within: ["team"] })]).files).toEqual([]);
    expect(errorsOf(emit([field("team", text), named(undefined)]))).toEqual([]);
  });

  // Until the Rust handlers hold a write to them. Written without them, the
  // service would take any word over any other under a schema that lists the
  // moves, which is worse than not being written.
  it("refuses a resource whose schema gives a field moves", () => {
    const status = (moves: FieldNode["moves"]): FieldNode => ({
      ...field("status", options("draft", "submitted", "approved")),
      defaultValue: "draft",
      ...(moves === undefined ? {} : { moves }),
    });
    const output = emit([
      field("title", text),
      status([
        { from: "draft", to: "submitted" },
        { from: "submitted", to: "approved" },
      ]),
    ]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'The axum target cannot yet generate a resource whose state has moves: "status" of "Order" says which of its words may follow which ("x-formation-moves"), and a Rust service would store any word over any other. The moves are held by a TypeScript API (hono, express, fastify) and not yet by a Rust one: take the keyword out, or generate this project with a TypeScript API.',
    ]);
    // A field that lists no move at all is still one that says no word may
    // follow another, and is refused as one that lists some.
    expect(emit([field("title", text), status([])]).files).toEqual([]);
    // And the same field with no keyword is written as it always was.
    expect(errorsOf(emit([field("title", text), status(undefined)]))).toEqual([]);
    // Whatever the resource can be asked to do: a create starts a record
    // where one starts, which a Rust create would not hold to either.
    expect(
      errorsOf(
        emit([field("title", text), status([{ from: "draft", to: "submitted" }])], {
          operations: ["list", "read", "create"],
        }),
      ),
    ).toHaveLength(1);
  });

  it("refuses a union rather than hold it as something it is not", () => {
    const output = emit([field("payment", { kind: "union", variants: [text, whole] })]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      "The axum target cannot generate a value that may be one of several shapes (a union) yet.",
    ]);
  });
});

describe("what a key decides", () => {
  it("mints a uuid, numbers, or stores under what was sent", () => {
    const added = fileOf(emit([field("total", whole)]), "repository.rs");
    const numbered = fileOf(
      emit([field("id", whole, { readOnly: true }), field("total", whole)]),
      "repository.rs",
    );
    const sent = fileOf(
      emit([field("sku", text), field("total", whole)], { key: "sku" }),
      "repository.rs",
    );

    expect(added).toContain("let key = uuid::Uuid::new_v4().to_string();");
    expect(added).not.toContain("Conflict");
    expect(numbered).toContain("held.last += 1;");
    expect(sent).toContain("let key = input.sku.clone();");
    expect(sent).toContain("return Ok(OrderCreated::Conflict);");
  });

  it("answers a conflict only where a client mints the key", () => {
    const minted = fileOf(emit([field("total", whole)]), "handlers.rs");
    const sent = fileOf(
      emit([field("sku", text), field("total", whole)], { key: "sku" }),
      "handlers.rs",
    );

    // A variant nothing constructs is one Rust reports.
    expect(minted).not.toContain("Conflict");
    expect(sent).toContain("OrderAnswer::Refused(OrderProblem::Conflict) => 409,");
    // Nor is a 409 promised where none can be answered: not in the handlers'
    // own account of themselves, and not in the routes'.
    expect(minted).toContain("create   201 with the record and its location, or 422 with issues");
    expect(minted).not.toContain("409");
    expect(sent).toContain(
      "create   201 with the record and its location, 422 with issues, or 409",
    );
    expect(fileOf(emit([field("total", whole)]), "routes.rs")).toContain(
      "create from a JSON body: 201 with a Location, or 422 with issues",
    );
    expect(fileOf(emit([field("total", whole)]), "routes.rs")).not.toContain("409");
    expect(
      fileOf(emit([field("sku", text), field("total", whole)], { key: "sku" }), "routes.rs"),
    ).toContain("create from a JSON body: 201 with a Location, 422 with issues, or 409");
    // And only a key a client mints can be one no address carries.
    expect(minted).not.toContain("unaddressable");
    expect(sent).toContain('if matches!(key, "" | "." | "..") {');
  });
});

describe("what narrows a list", () => {
  // That the Rust output *answers* as the TypeScript one does is asked of the
  // two running services (examples/golden-rust/spec/agreement.test.ts). These
  // are the branches of the emitter that project's resources do not all reach.
  const narrowed = emit([
    field("status", options("open", "shipped")),
    field("gift", { kind: "boolean" }, { optional: true }),
    field("lineCount", whole),
    field("type", text),
    field("price", { kind: "number", integer: false }),
  ]);

  it("declares the filter beside the query, each field as its own kind under its Rust name", () => {
    const repository = fileOf(narrowed, "repository.rs");

    expect(repository).toContain(
      "#[derive(Debug, Clone, Default, PartialEq, Eq)]\npub struct OrderFilter {",
    );
    expect(repository).toContain("pub status: Option<String>,");
    expect(repository).toContain("pub gift: Option<bool>,");
    expect(repository).toContain("pub line_count: Option<i64>,");
    // A word Rust keeps is still the field's name, as a raw identifier.
    expect(repository).toContain("pub r#type: Option<String>,");
    expect(repository).not.toContain("pub price: Option<");
    // Beside the ranges and what a field contains, each a member of the
    // query of its own.
    expect(repository).toContain(
      "pub filter: OrderFilter,\npub ranges: OrderRanges,\npub contains: OrderContains,\npub sort: Option<OrderSort>,\n}",
    );
  });

  it("compares a record as the JSON it is sent as, by the name each field has there", () => {
    const repository = fileOf(narrowed, "repository.rs");

    expect(repository).toContain(
      'filter.line_count.as_ref().is_none_or(|value| held.get("lineCount") == Some(&Value::from(*value)))',
    );
    expect(repository).toContain(
      'filter.r#type.as_ref().is_none_or(|value| held.get("type") == Some(&Value::from(value.as_str())))',
    );
    expect(repository).toContain(
      ".filter(|record| holds(&query.filter, &query.ranges, &query.contains, record))",
    );
    // The count is of what was found, not of what is held.
    expect(repository).toContain("let total = all.len();");
    expect(repository).not.toContain("total: held.records.len(),");
  });

  it("reads each kind of parameter from text, and refuses in the words TypeScript uses", () => {
    const handlers = fileOf(narrowed, "handlers.rs");

    // The filters, then the two ends of each range, then what text contains.
    expect(handlers).toContain(
      'const FILTERS: [&str; 9] = ["status", "gift", "lineCount", "type", "lineCount.from", "lineCount.to", "price.from", "price.to", "type.contains"];',
    );
    expect(handlers).toContain('"status" => filter.status = Some(value.to_string()),');
    expect(handlers).toContain('"true" => filter.gift = Some(true),');
    expect(handlers).toContain('_ => return Some("Must be true or false"),');
    expect(handlers).toContain('"lineCount" => match whole(value) {');
    expect(handlers).toContain('None => return Some("Must be a whole number"),');
    expect(handlers).toContain(
      'const UNKNOWN: &str = "Not something this list can be narrowed by";',
    );
    expect(handlers).toContain('Some("Given more than once")');
    expect(handlers).toContain('Some("Holds a character that cannot be stored")');
    expect(handlers).toContain(
      "pub async fn list<R: OrderRepository>(repository: &R, query: &[(String, String)], accept: Option<&str>)",
    );
  });

  it("refuses every parameter but the ones a list reads for itself, where no field narrows it", () => {
    const unnarrowed = emit([field("lines", { kind: "array", of: text })]);
    const handlers = fileOf(unnarrowed, "handlers.rs");
    const repository = fileOf(unnarrowed, "repository.rs");

    expect(handlers).toContain("fn unanswerable(query: &[(String, String)]) -> Vec<OrderIssue> {");
    expect(handlers).toContain("let mut issues = unanswerable(query);");
    // `sort` is read by its own reader, and is not one more name the list
    // does not have.
    expect(handlers).toContain(
      'if !matches!(name.as_str(), "limit" | "offset" | "after" | "sort") && !asked.contains(&name.as_str()) {',
    );
    expect(handlers).not.toContain("FILTERS");
    expect(handlers).not.toContain("OrderFilter");
    expect(repository).not.toContain("OrderFilter");
    expect(repository).not.toContain("OrderRange");
    expect(repository).not.toContain("fn holds");
    expect(repository).not.toContain("fn within");
    // No filter to hold, so the query is two numbers, a place and a sort. A
    // place holds JSON, so the query is cloned and not `Copy`.
    expect(repository).toContain(
      "#[derive(Debug, Clone, PartialEq)]\npub struct OrderListQuery {\npub limit: usize,\npub offset: usize,\npub after: Option<OrderPlace>,\npub sort: Option<OrderSort>,\n}",
    );
  });

  it("declares what a list refuses with even where no body is read", () => {
    const listOnly = emit([field("status", text)], { operations: ["list"] });

    expect(fileOf(listOnly, "model.rs")).toContain("pub struct OrderIssue {");
    expect(fileOf(listOnly, "handlers.rs")).toContain("Invalid { issues: Vec<OrderIssue> },");
    expect(fileOf(listOnly, "handlers.rs")).not.toContain("Malformed");
    expect(fileOf(listOnly, "handlers.rs")).toContain(
      "OrderAnswer::Refused(OrderProblem::Invalid { .. }) => 422,",
    );
    expect(fileOf(listOnly, "routes.rs")).toContain(
      "OrderAnswer::Refused(problem) => (status, Json(problem)).into_response(),",
    );
    expect(fileOf(listOnly, "routes.rs")).toContain(
      "varied(send(handlers::list(&*repository, &query, accept.as_deref()).await))",
    );
  });

  it("reads no query where nothing is listed", () => {
    const unlisted = emit(
      [field("status", text), field("price", { kind: "number", integer: false })],
      { operations: ["read", "create"] },
    );

    expect(fileOf(unlisted, "handlers.rs")).not.toContain("FILTERS");
    expect(fileOf(unlisted, "handlers.rs")).not.toContain("fn first");
    expect(fileOf(unlisted, "handlers.rs")).not.toContain("Regex");
    expect(fileOf(unlisted, "repository.rs")).not.toContain("OrderFilter");
    expect(fileOf(unlisted, "repository.rs")).not.toContain("OrderRange");
  });
});

describe("what narrows a list to a range", () => {
  // Whether a range *holds the records the TypeScript output and a database
  // say it does* is asked of the running services
  // (examples/golden-rust/spec/agreement.test.ts). These are the branches of
  // the emitter, and the lines a different rule would have to change.
  const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const fraction: FieldShape = { kind: "number", integer: false };
  const ranged = emit([
    field("status", text),
    field("lineCount", whole),
    field("price", fraction),
    field("dueOn", day, { optional: true }),
    field("placedAt", instant),
    field("createdAt", instant, { readOnly: true }),
  ]);

  it("declares a range for each field under the name the record has it by, apart from the filter", () => {
    const repository = fileOf(ranged, "repository.rs");

    expect(repository).toContain(
      [
        "#[derive(Debug, Clone, Default, PartialEq, Eq)]",
        "pub struct OrderRange<T> {",
        "pub from: Option<T>,",
        "pub to: Option<T>,",
        "}",
      ].join("\n"),
    );
    // Not `Eq`: a fraction is not, and one of these holds two.
    expect(repository).toContain(
      [
        "#[derive(Debug, Clone, Default, PartialEq)]",
        "pub struct OrderRanges {",
        "pub line_count: OrderRange<i64>,",
        "pub price: OrderRange<f64>,",
        // A day and a point in time as the text a query carries.
        "pub due_on: OrderRange<String>,",
        "pub placed_at: OrderRange<String>,",
        // The server's own stamp too, which the input has no field for.
        "pub created_at: OrderRange<String>,",
        "}",
      ].join("\n"),
    );
    expect(repository).toContain(
      [
        "#[derive(Debug, Clone, PartialEq)]",
        "pub struct OrderListQuery {",
        "pub limit: usize,",
        "pub offset: usize,",
        "pub after: Option<OrderPlace>,",
        "pub filter: OrderFilter,",
        "pub ranges: OrderRanges,",
        "pub contains: OrderContains,",
        "pub sort: Option<OrderSort>,",
        "}",
      ].join("\n"),
    );
    // The filter is what it was: no field of it is an end of a range.
    expect(repository).toContain(
      "pub struct OrderFilter {\npub status: Option<String>,\npub line_count: Option<i64>,\n}",
    );
  });

  it("keeps the ranges `Eq` where none is of fractions, and the query never", () => {
    const repository = fileOf(emit([field("lineCount", whole)]), "repository.rs");

    expect(repository).toContain(
      "#[derive(Debug, Clone, Default, PartialEq, Eq)]\npub struct OrderRanges {",
    );
    // The query holds a place, and a place holds what a record holds in the
    // field a list is sorted by, as JSON: a fraction is among what that can be,
    // whatever the ranges are of. So it is compared and not `Eq`, and it is
    // cloned and not `Copy`.
    expect(repository).toContain("#[derive(Debug, Clone, PartialEq)]\npub struct OrderListQuery {");
    expect(repository).toContain(
      [
        "#[derive(Debug, Clone, PartialEq)]",
        "pub struct OrderPlace {",
        "pub key: OrderKey,",
        "pub held: serde_json::Map<String, Value>,",
        "}",
      ].join("\n"),
    );
  });

  it("makes no name by putting two together, so a field called for an end of a range meets none", () => {
    // `total_from` is the schema's own field here, in the record and in the
    // filter. The range of `total` is `ranges.total`, and its least is
    // `.from` in that.
    const repository = fileOf(
      emit([field("total", whole), field("totalFrom", whole)]),
      "repository.rs",
    );

    expect(repository).toContain(
      "pub struct OrderFilter {\npub total: Option<i64>,\npub total_from: Option<i64>,\n}",
    );
    expect(repository).toContain(
      "pub struct OrderRanges {\npub total: OrderRange<i64>,\npub total_from: OrderRange<i64>,\n}",
    );
    expect(repository).toContain(
      'within(held.get("total").and_then(Value::as_i64), ranges.total.from, ranges.total.to)',
    );
    expect(repository).toContain(
      'within(held.get("totalFrom").and_then(Value::as_i64), ranges.total_from.from, ranges.total_from.to)',
    );
  });

  it("holds a record to both ends, a blank to neither, and a least above its most to nothing", () => {
    const repository = fileOf(ranged, "repository.rs");

    expect(repository).toContain(
      [
        // By its whole path, so that a resource may still be called `PartialOrd`.
        "fn within<T: std::cmp::PartialOrd>(held: Option<T>, from: Option<T>, to: Option<T>) -> bool {",
        "match held {",
        // Both ends in the range. A least above its most is two tests no value
        // passes, and no error.
        "Some(held) => from.is_none_or(|from| held >= from) && to.is_none_or(|to| held <= to),",
        // A blank is in no range, and in every list no range narrows.
        "None => from.is_none() && to.is_none(),",
        "}",
        "}",
      ].join("\n"),
    );
    expect(repository).toContain(
      "fn holds(filter: &OrderFilter, ranges: &OrderRanges, contains: &OrderContains, record: &Order) -> bool {\nif *filter == OrderFilter::default() && *ranges == OrderRanges::default() && *contains == OrderContains::default() {\nreturn true;\n}",
    );
  });

  it("compares each kind by its own rule, off the JSON a record is sent as", () => {
    const repository = fileOf(ranged, "repository.rs");

    expect(repository).toContain(
      [
        'filter.line_count.as_ref().is_none_or(|value| held.get("lineCount") == Some(&Value::from(*value)))',
        '&& within(held.get("lineCount").and_then(Value::as_i64), ranges.line_count.from, ranges.line_count.to)',
        // A fraction by value.
        '&& within(held.get("price").and_then(Value::as_f64), ranges.price.from, ranges.price.to)',
        // A day by its ISO text.
        '&& within(held.get("dueOn").and_then(Value::as_str), ranges.due_on.from.as_deref(), ranges.due_on.to.as_deref())',
        // A point in time as a sort compares one, and a null taken out first.
        '&& within(held.get("placedAt").filter(|value| !value.is_null()).map(moment), ranges.placed_at.from.as_deref().map(|from| (false, from)), ranges.placed_at.to.as_deref().map(|to| (false, to)))',
        '&& within(held.get("createdAt").filter(|value| !value.is_null()).map(moment), ranges.created_at.from.as_deref().map(|from| (false, from)), ranges.created_at.to.as_deref().map(|to| (false, to)))',
      ].join("\n"),
    );
    expect(repository).toContain("fn moment(held: &Value) -> (bool, &str) {");
    // Counted after the ranges and before the page is cut.
    expect(repository).toContain(
      ".filter(|record| holds(&query.filter, &query.ranges, &query.contains, record))\n.collect();\nlet total = all.len();",
    );
  });

  it("reads a point in time for a range of a field no list is sorted by", () => {
    // `-at` gives way to `at` as something to sort by, and still has a range.
    const repository = fileOf(emit([field("-at", instant), field("at", text)]), "repository.rs");

    expect(repository).toContain("fn moment(held: &Value) -> (bool, &str) {");
    expect(repository).toContain(
      'within(held.get("-at").filter(|value| !value.is_null()).map(moment)',
    );
  });

  it("is asked with the ranges alone where no field is a filter", () => {
    const only = emit([field("price", fraction)]);
    const repository = fileOf(only, "repository.rs");
    const handlers = fileOf(only, "handlers.rs");

    expect(repository).not.toContain("OrderFilter");
    expect(repository).toContain(
      "fn holds(ranges: &OrderRanges, record: &Order) -> bool {\nif *ranges == OrderRanges::default() {",
    );
    expect(repository).toContain(".filter(|record| holds(&query.ranges, record))");
    expect(repository).toContain(
      "pub offset: usize,\npub after: Option<OrderPlace>,\npub ranges: OrderRanges,\npub sort: Option<OrderSort>,\n}",
    );
    expect(handlers).toContain("let (ranges, mut issues) = narrowed(query);");
    expect(handlers).toContain(
      "fn narrowed(query: &[(String, String)]) -> (OrderRanges, Vec<OrderIssue>) {",
    );
    expect(handlers).toContain(
      "fn narrow(ranges: &mut OrderRanges, name: &str, value: &str) -> Option<&'static str> {",
    );
    expect(handlers).toContain("narrow(&mut ranges, name, value)");
    expect(handlers).toContain("ranges,\nsort,\n})");
    expect(handlers).not.toContain("unanswerable");
    expect(handlers).toMatch(/^use super::repository::\{[^}]*\bOrderRanges\b[^}]*\};$/m);
    expect(handlers).not.toMatch(/^use super::repository::\{[^}]*\bOrderFilter\b/m);
  });

  it("reads each end from its own parameter, and refuses in the words TypeScript uses", () => {
    const handlers = fileOf(ranged, "handlers.rs");

    expect(handlers).toContain(
      'const FILTERS: [&str; 13] = ["status", "lineCount", "lineCount.from", "lineCount.to", "price.from", "price.to", "dueOn.from", "dueOn.to", "placedAt.from", "placedAt.to", "createdAt.from", "createdAt.to", "status.contains"];',
    );
    // A whole number by the function a filter reads one with.
    expect(handlers).toContain(
      [
        '"lineCount.from" => match whole(value) {',
        "Some(value) => ranges.line_count.from = Some(value),",
        'None => return Some("Must be a whole number"),',
        "},",
        '"lineCount.to" => match whole(value) {',
        "Some(value) => ranges.line_count.to = Some(value),",
      ].join("\n"),
    );
    expect(handlers).toContain(
      [
        '"price.from" => match decimal(value) {',
        "Some(value) => ranges.price.from = Some(value),",
        'None => return Some("Must be a number"),',
      ].join("\n"),
    );
    expect(handlers).toContain(
      [
        '"dueOn.to" => match day(value) {',
        "Some(value) => ranges.due_on.to = Some(value),",
        'None => return Some("Must be a day, as YYYY-MM-DD"),',
      ].join("\n"),
    );
    expect(handlers).toContain(
      [
        '"createdAt.from" => match instant(value) {',
        "Some(value) => ranges.created_at.from = Some(value),",
        'None => return Some("Must be a date and time in UTC, as 2030-01-21T09:30:00Z"),',
      ].join("\n"),
    );
    // Through the one reading of a query every parameter gets: a name the
    // list does not have, one given twice and U+0000 are refused before a
    // value is read, a range's as a filter's.
    expect(handlers).toContain(
      "fn narrow(filter: &mut OrderFilter, ranges: &mut OrderRanges, contains: &mut OrderContains, name: &str, value: &str) -> Option<&'static str> {",
    );
    expect(handlers).toContain("let refused = if !FILTERS.contains(&name) {\nSome(UNKNOWN)");
    expect(handlers).toContain("narrow(&mut filter, &mut ranges, &mut contains, name, value)");
    expect(handlers).toContain("let (filter, ranges, contains, mut issues) = narrowed(query);");
    expect(handlers).toContain("filter,\nranges,\ncontains,\nsort,\n})");
  });

  it("reads a number, a day and a point in time by the patterns the TypeScript handlers use", () => {
    const handlers = fileOf(ranged, "handlers.rs");

    expect(handlers).toContain("use std::sync::LazyLock;");
    expect(handlers).toContain("use regress::Regex;");
    expect(handlers).toContain(
      `static DECIMAL_NUMBER: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r#"${DECIMAL_PATTERN}"#).ok());`,
    );
    expect(handlers).toContain(
      `static ISO_DAY: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r#"${ZOD_DATE}"#).ok());`,
    );
    expect(handlers).toContain(
      `static ISO_INSTANT: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r#"${ZOD_DATE_TIME}"#).ok());`,
    );
    // Not past what a number is: `1e999` parses, to infinity.
    expect(handlers).toContain(
      [
        "fn decimal(raw: &str) -> Option<f64> {",
        "reads_as(&DECIMAL_NUMBER, raw)",
        ".then(|| raw.parse::<f64>().ok())",
        ".flatten()",
        ".filter(|value| value.is_finite())",
        "}",
      ].join("\n"),
    );
    // Not the year no calendar a database keeps has.
    expect(handlers).toContain(
      '(reads_as(&ISO_DAY, raw) && !raw.starts_with("0000-")).then(|| raw.to_string())',
    );
    expect(handlers).toContain('if !reads_as(&ISO_INSTANT, raw) || raw.starts_with("0000-") {');
    // To the millisecond, in the one spelling a record holds, and rounded as
    // a record's own is when it is stored: to the microsecond through a
    // double, as a database rounds, and then cut.
    expect(handlers).toContain(
      [
        "let seconds = raw.get(..19)?;",
        "let fraction = raw.get(20..raw.len() - 1).unwrap_or_default();",
        'let micros = format!("0.{fraction}0")',
        ".parse::<f64>()",
        ".map_or(0.0, |part| (part * 1_000_000.0).round());",
        "let millis = (micros / 1000.0).floor();",
        "",
        "Some(if millis < 1000.0 {",
        'format!("{seconds}.{millis:03}Z")',
      ].join("\n"),
    );
    // Into the next second by a calendar, and out of the last year a spelling
    // has, not at all.
    expect(handlers).toContain(".and_then(|whole| whole.checked_add(Duration::SECOND))");
    expect(handlers).toContain('.unwrap_or_else(|| format!("{seconds}.999Z"))');
    expect(handlers).toContain("use time::Duration;");
    expect(handlers).toContain("use time::format_description::well_known::Rfc3339;");
  });

  it("declares what reads an end for the kinds this list has, and for no others", () => {
    const wholes = fileOf(emit([field("lineCount", whole)]), "handlers.rs");
    const days = fileOf(emit([field("dueOn", day)]), "handlers.rs");

    // A whole number is read without a pattern.
    expect(wholes).toContain("fn whole(raw: &str) -> Option<i64> {");
    expect(wholes).not.toContain("Regex");
    expect(wholes).not.toContain("LazyLock");
    expect(wholes).not.toContain("fn reads_as");
    expect(days).toContain("fn day(raw: &str) -> Option<String> {");
    expect(days).not.toContain("fn decimal");
    expect(days).not.toContain("fn instant");
    expect(days).not.toContain("fn whole(");
  });

  it("gives way to a filter that already has the name", () => {
    const taken = emit([field("total", whole), field("total.from", text)]);

    expect(fileOf(taken, "handlers.rs")).toContain(
      'const FILTERS: [&str; 3] = ["total", "total.from", "total.from.contains"];',
    );
    expect(fileOf(taken, "repository.rs")).not.toContain("OrderRange");
  });
});

describe("what narrows a list to the text a field contains", () => {
  // Whether it *finds the records the TypeScript output and a database find*
  // is asked of the running services (examples/golden-rust/spec/agreement.test.ts).
  // These are the lines a different rule would have to change.
  const searched = emit([
    field("title", text, { optional: true }),
    field("titleContains", text),
    field("owner", { kind: "string", format: "uuid" }),
  ]);

  it("declares what is asked of each field of text apart from the filter, under its own name", () => {
    const repository = fileOf(searched, "repository.rs");

    // `title_contains` is the schema's own field, so `.contains` is a
    // struct of its own and not a suffix on a name. A uuid has none.
    expect(repository).toContain(
      [
        "#[derive(Debug, Clone, Default, PartialEq, Eq)]",
        "pub struct OrderContains {",
        "pub title: Option<String>,",
        "pub title_contains: Option<String>,",
        "}",
      ].join("\n"),
    );
  });

  it("folds A to Z and nothing else, and finds a blank in nothing", () => {
    const repository = fileOf(searched, "repository.rs");

    expect(repository).toContain(
      [
        "fn found_in(held: Option<&str>, asked: Option<&str>) -> bool {",
        "asked.is_none_or(|asked| {",
        "held.is_some_and(|held| held.to_ascii_lowercase().contains(&asked.to_ascii_lowercase()))",
        "})",
        "}",
      ].join("\n"),
    );
    expect(repository).toContain(
      '&& found_in(held.get("title").and_then(Value::as_str), contains.title.as_deref())',
    );
    expect(repository).not.toContain("to_lowercase()");
  });

  it("reads the asked text as it came, up to 200 characters counted as code points", () => {
    const handlers = fileOf(searched, "handlers.rs");

    expect(handlers).toContain(
      [
        '"title.contains" => {',
        "if value.chars().count() > 200 {",
        'return Some("Must be at most 200 characters");',
        "}",
        "",
        "contains.title = Some(value.to_string());",
        "}",
      ].join("\n"),
    );
    expect(handlers).not.toContain('"owner.contains"');
    expect(handlers).toMatch(/^use super::repository::\{[^}]*\bOrderContains\b[^}]*\};$/m);
  });
});

describe("a list narrowed by a uuid, and read on from a cursor", () => {
  // That the two languages *answer alike*, cursor for cursor, is asked of the
  // running services (examples/golden-rust/spec/agreement.test.ts). These are
  // the lines of the emitter a different answer would have to change.
  const uuid: FieldShape = { kind: "string", format: "uuid" };
  const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
  // Text held to a length, so that a list sorted by it has a cursor.
  const short: FieldShape = { kind: "string", max: { value: 80 } };
  const emitted = emit([
    field("status", short),
    field("thread", uuid, { optional: true }),
    field("price", { kind: "number", integer: false }, { optional: true }),
    field("createdAt", instant, { readOnly: true }),
  ]);
  const handlers = fileOf(emitted, "handlers.rs");
  const repository = fileOf(emitted, "repository.rs");

  it("reads a uuid or refuses it, and compares it in either case", () => {
    expect(handlers).toContain(
      [
        '"thread" => match uuid_of(value) {',
        "Some(value) => filter.thread = Some(value),",
        'None => return Some("Must be a uuid"),',
        "},",
      ].join("\n"),
    );
    expect(handlers).toContain("is_uuid.then(|| raw.to_ascii_lowercase())");
    expect(repository).toContain(
      '&& filter.thread.as_ref().is_none_or(|value| held.get("thread").and_then(Value::as_str).is_some_and(|held| held.eq_ignore_ascii_case(value)))',
    );
  });

  it("asks for one record more than the page, shows the page, and says `next` where one came", () => {
    expect(handlers).toContain("limit: if csv { limit } else { limit + 1 },");
    expect(handlers).toContain(
      [
        "let next = (page.items.len() > limit)",
        ".then(|| page.items.get(limit - 1))",
        ".flatten()",
        ".and_then(|last| cursor_of(sort, last));",
        "",
        "page.items.truncate(limit);",
        "page.next = next;",
      ].join("\n"),
    );
    // Left out of the JSON where there is none, as the TypeScript page leaves it out.
    expect(repository).toContain(
      [
        "pub struct OrderPage {",
        "pub items: Vec<Order>,",
        "pub total: usize,",
        '#[serde(skip_serializing_if = "Option::is_none")]',
        "pub next: Option<String>,",
        "}",
      ].join("\n"),
    );
    expect(repository).toContain("next: None,");
  });

  it("spells a cursor as the TypeScript routes do: the order, the key, what the order reads", () => {
    expect(handlers).toContain(
      [
        "match sort {",
        'None => vec!["createdAt"],',
        'Some(sort) if sort.by.name() == "id" => Vec::new(),',
        "Some(sort) => vec![sort.by.name()],",
        "}",
      ].join("\n"),
    );
    expect(handlers).toContain('Value::from(format!("{sign}{}", sort.by.name()))');
    // Its numbers as JavaScript writes them: serde_json would write a whole
    // number held as a fraction as `12.0`, and the same page a different `next`.
    expect(handlers).toContain(
      [
        "Some(",
        "json_text(&Value::Array(listed))",
        ".bytes()",
        '.map(|byte| format!("{byte:02x}"))',
        ".collect(),",
        ")",
      ].join("\n"),
    );
    expect(handlers).not.toContain("Value::Array(listed)\n.to_string()");
    // Read back as strictly: lower-case pairs, and a list of plain values.
    expect(handlers).toContain(
      "&& text.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));",
    );
    expect(handlers).toContain(
      "&& !listed.iter().any(|value| value.is_array() || value.is_object()) =>",
    );
  });

  it("holds every value of a cursor to what a record could hold there", () => {
    expect(handlers).toContain(
      [
        "match name {",
        '"createdAt" => value.as_str().and_then(instant).map(Value::from),',
        "\"status\" => value.as_str().filter(|text| !text.contains('\\0')).map(Value::from),",
        '"thread" => value.as_str().and_then(uuid_of).map(Value::from),',
        '"price" => value.is_number().then(|| value.clone()),',
        "_ => None,",
        "}",
      ].join("\n"),
    );
  });

  it("refuses a cursor given twice, with an offset, unreadable, or made under another order", () => {
    const at = (text: string): number => handlers.indexOf(text);
    const refused = (message: string): string => `return Err(refused("${message}"));`;

    expect(at(refused("Given more than once"))).toBeGreaterThan(-1);
    expect(at(refused("Given more than once"))).toBeLessThan(
      at(refused("Cannot be given with offset")),
    );
    expect(at(refused("Cannot be given with offset"))).toBeLessThan(
      at(refused("Not a cursor this list gave")),
    );
    expect(at(refused("Not a cursor this list gave"))).toBeLessThan(
      at(refused("Made for another order than the one asked for")),
    );
    expect(handlers).toContain(
      "/// A cursor is not signed, and that is deliberate. It names a place",
    );
  });

  it("finds what follows a place by the comparisons the list is sorted by", () => {
    expect(repository).toContain(
      [
        "fn follows(place: &OrderPlace, record: &Order, sort: Option<OrderSort>) -> bool {",
        "let before = match sort {",
        "Some(sort) => in_order(",
        "sort,",
        "placed_in(place, sort.by.name()).as_ref(),",
        "held_in(record, sort.by.name()).as_ref(),",
        "),",
        "None => made_at(place).cmp(&made(record)),",
        "};",
        "",
        "before.then_with(|| place.key.cmp(&record.id)) == Ordering::Less",
        "}",
      ].join("\n"),
    );
  });

  it("puts every uuid a place holds in lower case before it is compared, whatever the key is", () => {
    const folded = (key: string, held: string): string =>
      [
        "let mut held = place.held.clone();",
        "",
        'if let Some(Value::String(text)) = held.get_mut("thread") {',
        "text.make_ascii_lowercase();",
        "}",
        "",
        "let place = OrderPlace {",
        key,
        held,
        "};",
        "",
        "all.retain(|record| follows(&place, record, query.sort));",
      ].join("\n");
    const keyed = (shape: FieldShape, ...fields: readonly FieldNode[]): string =>
      fileOf(emit([field("sku", shape), ...fields], { key: "sku" }), "repository.rs");
    const thread = field("thread", uuid, { optional: true });

    // A uuid key and a uuid the list can be sorted by: a place is whatever the
    // caller wrote, a record holds both in lower case, and Postgres compares
    // the number. The key alone was folded once, and a list sorted by
    // `thread` then put a place's capitals before every record's small
    // letters, which no other repository does.
    expect(repository).toContain(folded("key: place.key.to_ascii_lowercase(),", "held,"));
    // The same uuid under a key that is not one. Text is cloned and a whole
    // number copied: neither has a case.
    expect(keyed(short, thread)).toContain(folded("key: place.key.clone(),", "held,"));
    expect(keyed(whole, thread)).toContain(folded("key: place.key,", "held,"));
    // A uuid key and no other uuid: the key is all there is to fold.
    expect(fileOf(emit([field("status", short)]), "repository.rs")).toContain(
      [
        "let place = OrderPlace {",
        "key: place.key.to_ascii_lowercase(),",
        "held: place.held.clone(),",
        "};",
        "",
        "all.retain(|record| follows(&place, record, query.sort));",
      ].join("\n"),
    );
    // No uuid anywhere in a place: it is compared as it came.
    expect(keyed(short, field("status", short))).toContain(
      "if let Some(place) = &query.after {\nall.retain(|record| follows(place, record, query.sort));\n}",
    );
    // In place and by ASCII: `to_lowercase` folds far more than a uuid has.
    expect(repository).not.toContain("to_lowercase()");
  });

  it("makes no cursor for a list sorted by text with no small maximum, and refuses one there", () => {
    const long = fileOf(
      emit([field("status", short), field("notes", text), field("body", text)]),
      "handlers.rs",
    );
    const at = (found: string): number => long.indexOf(found);
    const refused = (message: string): string => `return Err(refused("${message}"));`;

    expect(long).toContain(
      [
        "fn offset_only(sort: Option<OrderSort>) -> bool {",
        'sort.is_some_and(|sort| matches!(sort.by.name(), "notes" | "body"))',
        "}",
      ].join("\n"),
    );
    // Asked after an `offset` beside it, and before the cursor is read at all.
    expect(long).toContain(
      [
        "if offset_only(sort) {",
        refused("Cannot be given in this order, which is read on by offset"),
        "}",
      ].join("\n"),
    );
    expect(at(refused("Cannot be given with offset"))).toBeLessThan(at("if offset_only(sort) {"));
    expect(at("if offset_only(sort) {")).toBeLessThan(
      at("let Some(read) = cursor_in(value) else {"),
    );
    expect(long).toContain("let next = (page.items.len() > limit && !offset_only(sort))");
    // And no record more than the page is asked for there: no `next` will be
    // said, so one would be read and dropped.
    expect(long).toContain("limit: if csv || offset_only(sort) { limit } else { limit + 1 },");
    expect(long).not.toContain("limit: if csv { limit } else { limit + 1 },");
    // One such field is asked for as itself.
    expect(fileOf(emit([field("notes", text)]), "handlers.rs")).toContain(
      'sort.is_some_and(|sort| sort.by.name() == "notes")',
    );
    // And nothing asks where every order has a cursor.
    expect(handlers).not.toContain("offset_only");
    expect(handlers).not.toContain("which is read on by offset");
  });

  it("writes and reads no cursor where the key is text with no small maximum, and refuses `after`", () => {
    const keyed = emit(
      [
        field("slug", text),
        field("status", short),
        field("createdAt", instant, { readOnly: true }),
      ],
      { key: "slug" },
    );
    const routes = fileOf(keyed, "handlers.rs");

    // All that is left of reading on: `after` refused, in the words and the
    // order every list with no cursor refuses it in.
    expect(routes).toContain(
      [
        "fn after_of(query: &[(String, String)]) -> Option<OrderIssue> {",
        "let given = query",
        ".iter()",
        '.filter(|(name, _)| name == "after")',
        ".count();",
        "let message = match given {",
        "0 => None,",
        '1 if first(query, "offset").is_some() => {',
        'Some("Cannot be given with offset")',
        "}",
        '1 => Some("Cannot be given in this order, which is read on by offset"),',
        '_ => Some("Given more than once"),',
        "}?;",
      ].join("\n"),
    );
    expect(routes).toContain(
      ["if let Some(unplaced) = after_of(query) {", "issues.push(unplaced);", "}"].join("\n"),
    );
    // The page a caller asked for and no record more, never from a place,
    // and answered as the repository answered it.
    expect(routes).toContain(
      [
        "let page = repository",
        ".list(OrderListQuery {",
        "limit,",
        'offset: whole_number(first(query, "offset"), 0),',
        "// Never from a place: this list has no cursor to have named one (`after_of`).",
        "after: None,",
      ].join("\n"),
    );
    expect(routes).not.toContain("limit + 1");
    // Neither summary offers what every request for it is refused: the
    // handlers' says an offset and no cursor, and the routes' `?offset` alone.
    expect(routes).toContain(
      "//   list     200 with a page: limit (1 to 200, default 50), from an offset, narrowed by its filters, in the order `sort` asks for",
    );
    expect(routes).not.toContain("after a cursor");
    expect(fileOf(keyed, "routes.rs")).toContain("?offset, ?sort, and its filters");
    expect(fileOf(keyed, "routes.rs")).not.toContain("?after");
    expect(routes).not.toContain("page.next");
    expect(routes).not.toContain("page.items.truncate");
    // Nothing that makes a cursor or takes one apart: a function nothing
    // calls is a warning, and a warning is an error where this is checked.
    [
      "fn cursor_of",
      "fn cursor_in",
      "fn place_in",
      "fn placed",
      "fn held_under",
      "fn order_of",
      "fn offset_only",
      "OrderPlace",
    ].forEach((name) => expect(routes, name).not.toContain(name));
    // A page has no `next` to leave empty. The Postgres repository's page
    // is held to the same in its own file of tests.
    expect(fileOf(keyed, "repository.rs")).toContain(
      ["pub struct OrderPage {", "pub items: Vec<Order>,", "pub total: usize,", "}"].join("\n"),
    );
    expect(fileOf(keyed, "repository.rs")).not.toContain("next: None,");
    // The repository still reads on from a place, for code that calls it.
    expect(fileOf(keyed, "repository.rs")).toContain("pub after: Option<OrderPlace>,");
    expect(fileOf(keyed, "repository.rs")).toContain(
      "/// `limit` is how many records to return. The handlers never ask with `after`",
    );
    // A key held to the cap is a key with a cursor, as it was.
    const capped = emit(
      [field("slug", { kind: "string", max: { value: 256 } }), field("status", short)],
      { key: "slug" },
    );

    expect(fileOf(capped, "handlers.rs")).toContain(
      "fn cursor_of(sort: Option<OrderSort>, record: &Order) -> Option<String> {",
    );
    expect(fileOf(capped, "handlers.rs")).not.toContain("offset_only");
    expect(fileOf(capped, "repository.rs")).toContain("pub next: Option<String>,");
  });

  it("says where a new record lands in the list's own order, by what stamps a record", () => {
    const said = (...stamps: readonly FieldNode[]): string =>
      fileOf(emit([field("status", short), ...stamps]), "handlers.rs");
    const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
    const usually = "/// a new record is usually after the place reached and not always, since two";
    const again = [
      "/// the largest. So this list is watched for new records by reading it again,",
      "/// and not by reading on from a place that was kept.",
    ].join("\n");

    // Stamped with the moment it was made, a new record is last, usually.
    expect(handlers).toContain(usually);
    expect(handlers).not.toContain("lands anywhere");
    // With no stamp the list is in the order of its keys, and a new key is
    // as likely before a place as after it: the advice to read on from an
    // earlier place was untrue of such a list.
    expect(said()).toContain(
      "/// a new record lands anywhere. That order is the key alone, since no record",
    );
    expect(said()).toContain(again);
    expect(said()).not.toContain(usually);
    // Stamped with a day only, it is so among the records of its day.
    expect(said(field("createdOn", day, { readOnly: true }))).toContain(
      "/// a new record is anywhere among those of its day. That order goes by the day",
    );
    expect(said(field("createdOn", day, { readOnly: true }))).toContain(again);
  });

  it("keeps the place's name from a nested type that would have had it", () => {
    // An object or a choice in a field called `place`, and the items of a list
    // called `places`, would each be `OrderPlace`: what the repository calls
    // where a list is read on from. The nested type is numbered, as one named
    // for any other type of the module is, and the name it gets is held here
    // because a project's own code may name it.
    const room: FieldShape = {
      kind: "object",
      fields: [{ ...field("room", text), path: ["place", "room"] }],
    };
    const nested = emit([field("place", room)]);

    expect(fileOf(nested, "model.rs")).toContain("pub struct OrderPlace2 {");
    expect(fileOf(nested, "model.rs")).toContain("pub place: OrderPlace2,");
    expect(fileOf(nested, "repository.rs")).toContain(
      "pub struct OrderPlace {\npub key: OrderKey,",
    );
    expect(fileOf(emit([field("place", options("here", "there"))]), "model.rs")).toContain(
      "pub enum OrderPlace2 {",
    );
    expect(fileOf(emit([field("places", { kind: "array", of: room })]), "model.rs")).toContain(
      "pub places: Vec<OrderPlace2>,",
    );
    // Numbered where nothing is listed too, and no place is declared: the
    // names a module keeps are the same whatever its operations, so adding a
    // list later renames nothing.
    expect(
      fileOf(emit([field("place", room)], { operations: ["read", "create"] }), "model.rs"),
    ).toContain("pub struct OrderPlace2 {");
  });

  it("has none of it where nothing is listed", () => {
    const unlisted = emit([field("status", text)], { operations: ["read", "create"] });

    expect(fileOf(unlisted, "handlers.rs")).not.toContain("cursor_of");
    expect(fileOf(unlisted, "handlers.rs")).not.toContain("after_of");
    expect(fileOf(unlisted, "repository.rs")).not.toContain("OrderPlace");
  });
});

describe("what puts a list in order", () => {
  // Whether the order is *the one the TypeScript output and a database give*
  // is asked of the running services, for every field both ways
  // (examples/golden-rust/spec/agreement.test.ts). These are the branches of
  // the emitter, and the lines a different order would have to change.
  const instant: FieldShape = { kind: "date", time: true, encoding: "iso-string" };
  const day: FieldShape = { kind: "date", time: false, encoding: "iso-string" };
  const sortable = emit([
    field("status", options("open", "shipped")),
    field("gift", { kind: "boolean" }, { optional: true }),
    field("lineCount", whole),
    field("owner", { kind: "string", format: "uuid" }),
    field("dueOn", day, { optional: true }),
    field("placedAt", instant),
    field("lines", { kind: "array", of: text }),
    field("createdAt", instant, { readOnly: true }),
  ]);

  it("declares the fields as an enum, the key first, each handing back its name on the wire", () => {
    const repository = fileOf(sortable, "repository.rs");

    // A list has no order, and is not a variant.
    expect(repository).toContain(
      "pub enum OrderSortBy {\nId,\nStatus,\nGift,\nLineCount,\nOwner,\nDueOn,\nPlacedAt,\nCreatedAt,\n}",
    );
    expect(repository).toContain(
      "pub const ALL: [Self; 8] = [Self::Id, Self::Status, Self::Gift, Self::LineCount, Self::Owner, Self::DueOn, Self::PlacedAt, Self::CreatedAt];",
    );
    expect(repository).toContain('Self::LineCount => "lineCount",');
    expect(repository).toContain(
      "#[derive(Debug, Clone, Copy, PartialEq, Eq)]\npub struct OrderSort {\npub by: OrderSortBy,\npub descending: bool,\n}",
    );
  });

  it("compares what two records hold as JSON, each kind by its own rule", () => {
    const repository = fileOf(sortable, "repository.rs");

    expect(repository).toContain(
      "Ok(Value::Object(held)) => held.get(name).filter(|value| !value.is_null()).cloned(),",
    );
    expect(repository).toContain(
      "OrderSortBy::Id | OrderSortBy::Owner => left.as_str().cmp(&right.as_str()),",
    );
    expect(repository).toContain("OrderSortBy::Status => left.as_str().cmp(&right.as_str()),");
    expect(repository).toContain("OrderSortBy::Gift => left.as_bool().cmp(&right.as_bool()),");
    // 0 and -0 are one value, which `total_cmp` would tell apart.
    expect(repository).toContain(
      "OrderSortBy::LineCount => left.as_f64().partial_cmp(&right.as_f64()).unwrap_or(Ordering::Equal),",
    );
    expect(repository).not.toContain(".total_cmp(");
    expect(repository).toContain("OrderSortBy::DueOn => left.as_str().cmp(&right.as_str()),");
    expect(repository).toContain(
      "OrderSortBy::PlacedAt | OrderSortBy::CreatedAt => moment(left).cmp(&moment(right)),",
    );
  });

  it("turns round the comparison and never the list, so blanks stay last and ties in key order", () => {
    const repository = fileOf(sortable, "repository.rs");

    expect(repository).toContain(".map(|record| (held_in(record, sort.by.name()), record))");
    // One comparison, by which a list is sorted and a place is found in it.
    expect(repository).toContain(
      "keyed.sort_by(|(left, _), (right, _)| in_order(sort, left.as_ref(), right.as_ref()));",
    );
    expect(repository).toContain(
      [
        "fn in_order(sort: OrderSort, left: Option<&Value>, right: Option<&Value>) -> Ordering {",
        "match (left, right) {",
        "(Some(left), Some(right)) if sort.descending => compared(sort.by, right, left),",
        "(Some(left), Some(right)) => compared(sort.by, left, right),",
        "_ => left.is_none().cmp(&right.is_none()),",
        "}",
        "}",
      ].join("\n"),
    );
    expect(repository).not.toContain(".rev()");
    expect(repository).not.toContain(".reverse()");
  });

  it("lists in three steps: what the filter leaves, in order, cut to the page", () => {
    const stamped = fileOf(sortable, "repository.rs");
    const unstamped = fileOf(emit([field("total", whole)]), "repository.rs");

    // Oldest first where nothing was asked for and a record says when it was made.
    expect(stamped).toContain(
      [
        "match query.sort {",
        "// The list's own order: oldest first (`made`). Records made in the same",
        "// millisecond stay in key order, which is the order the map already has them",
        "// in.",
        "None => all.sort_by(|left, right| made(left).cmp(&made(right))),",
        "Some(sort) => all = sorted(all, sort),",
        "}",
      ].join("\n"),
    );
    // What that order reads of a record is in one function, which a place is
    // read by too: a stamp is text in one spelling, and orders as the instant.
    expect(stamped).toContain(
      [
        "fn made(record: &Order) -> [(bool, Option<&str>); 1] {",
        "[",
        "(false, Some(record.created_at.as_str())),",
        "]",
        "}",
      ].join("\n"),
    );
    // And where none does, the map's own order is the list's.
    expect(unstamped).toContain("if let Some(sort) = query.sort {\nall = sorted(all, sort);\n}");
    expect(unstamped).not.toContain("match query.sort");
    // Counted after the filter and before the page is cut, whichever it was.
    expect(unstamped).toContain(
      ".filter(|record| holds(&query.filter, &query.ranges, record))\n.collect();\nlet total = all.len();",
    );
    expect(unstamped).toContain(
      "items: all.into_iter().skip(query.offset).take(query.limit).cloned().collect(),\ntotal,",
    );
    // The same three steps where nothing narrows the list.
    expect(fileOf(emit([field("lines", { kind: "array", of: text })]), "repository.rs")).toContain(
      "let mut all: Vec<&Order> = held.records.values().collect();\nlet total = all.len();",
    );
  });

  it("declares a comparison only for the kinds of field there are", () => {
    const repository = fileOf(emit([field("total", whole)]), "repository.rs");

    // An arm nothing reaches, or a function nothing calls, is one Rust reports.
    expect(repository).not.toContain("fn moment");
    expect(repository).not.toContain("as_bool");
    expect(repository).toContain("OrderSortBy::Id => left.as_str().cmp(&right.as_str()),");
    expect(repository).toContain(
      "OrderSortBy::Total => left.as_f64().partial_cmp(&right.as_f64()).unwrap_or(Ordering::Equal),",
    );
  });

  it("orders an instant by its millisecond, and says what it relies on to", () => {
    const sent = fileOf(sortable, "repository.rs");
    const stamped = fileOf(
      emit([field("status", text), field("createdAt", instant, { readOnly: true })]),
      "repository.rs",
    );

    expect(sent).toContain("const SPELLED: usize = 24;");
    expect(sent).toContain(
      [
        "fn moment(held: &Value) -> (bool, &str) {",
        "match held.as_str() {",
        "Some(text) if text.len() == SPELLED => (false, text),",
        '_ => (true, ""),',
        "}",
        "}",
      ].join("\n"),
    );
    // Where a client sends one, there is one instant held as it was sent.
    expect(sent).toContain("/// 9999, which `as_stored` leaves as it was sent.");
    // And it is rounded to the microsecond through a double, as a database
    // rounds and as the TypeScript repository does. Rounding the digits put
    // `.1259995` at `.126`, where a database and that repository hold `.125`.
    expect(sent).toContain(
      [
        'let micros = format!("0.{fraction}0")',
        ".parse::<f64>()",
        ".map_or(0.0, |part| (part * 1_000_000.0).round());",
      ].join("\n"),
    );
    expect(sent).not.toContain("digits.get(6)");
    // Where only the server stamps them, there is none, and no `as_stored`
    // in the module to point at.
    expect(stamped).toContain("/// Nothing here writes one any other way.");
    expect(stamped).not.toContain("as_stored");
  });

  it("names a variant for every field, whatever the field is called", () => {
    const repository = fileOf(
      emit([
        field("displayName", text),
        field("display_name", text),
        field("+", text),
        field("self", text),
        field("sort", text),
        field("a_l_l", text),
      ]),
      "repository.rs",
    );

    // Two that fold to one name, one with no letter in it, one Rust keeps,
    // and one that would have been the constant that lists them all.
    expect(repository).toContain(
      "pub enum OrderSortBy {\nId,\nDisplayName,\nDisplayName2,\nField4,\nField5,\nSort,\nALL2,\n}",
    );
    expect(repository).toContain('Self::ALL2 => "a_l_l",');
    // What a request asks by is the field's own name, never the variant's.
    expect(repository).toContain('Self::DisplayName2 => "display_name",');
    expect(repository).toContain('Self::Field4 => "+",');
    expect(repository).toContain('Self::Field5 => "self",');
  });

  it("sorts by a field called `sort`, which no list is narrowed by", () => {
    const named = emit([field("sort", text), field("status", text)]);

    expect(fileOf(named, "handlers.rs")).toContain(
      'const FILTERS: [&str; 2] = ["status", "status.contains"];',
    );
    expect(fileOf(named, "repository.rs")).toContain('Self::Sort => "sort",');
    expect(fileOf(named, "repository.rs")).not.toContain("pub sort: Option<String>,");
  });

  it("keeps its two types' names from a nested type that would have had one", () => {
    const nested = emit([
      field("sort", { kind: "object", fields: [field("by", text)] }),
      field("status", text),
    ]);

    expect(fileOf(nested, "model.rs")).toContain("pub struct OrderSort2 {");
    expect(fileOf(nested, "repository.rs")).toContain(
      "pub struct OrderSort {\npub by: OrderSortBy,",
    );
    // And a resource cannot be called what the repository imports.
    expect(errorsOf(emit([field("total", whole)], {}, "Ordering")).join(" ")).toContain(
      'cannot declare a type named "Ordering"',
    );
  });

  it("reads `sort` as a filter is read: refused where it makes no sense, in the words TypeScript uses", () => {
    const handlers = fileOf(sortable, "handlers.rs");

    expect(handlers).toContain(
      "fn sort_of(query: &[(String, String)]) -> Result<Option<OrderSort>, OrderIssue> {",
    );
    expect(handlers).toContain('.filter(|(name, _)| name == "sort")');
    // Given twice is said before what it was given as.
    expect(handlers.indexOf('return Err(refused("Given more than once"));')).toBeGreaterThan(-1);
    expect(handlers.indexOf('return Err(refused("Given more than once"));')).toBeLessThan(
      handlers.indexOf('.strip_prefix("-")'),
    );
    // Looked for among the repository's own fields, and nowhere else.
    expect(handlers).toContain(
      "let named = |name: &str| OrderSortBy::ALL.into_iter().find(|by| by.name() == name);",
    );
    // As spelled first, and then without the sign: a field's own name may
    // start with it.
    expect(handlers).toContain(
      [
        "named(value)",
        ".map(|by| OrderSort { by, descending: false })",
        ".or_else(|| {",
        "value",
        '.strip_prefix("-")',
        ".and_then(named)",
        ".map(|by| OrderSort { by, descending: true })",
        "})",
        ".map(Some)",
        '.ok_or_else(|| refused("Not something this list can be sorted by"))',
      ].join("\n"),
    );
  });

  it("answers with what is wrong with the filters, and then with the order", () => {
    const narrowed = fileOf(sortable, "handlers.rs");
    const unnarrowed = fileOf(emit([field("lines", { kind: "array", of: text })]), "handlers.rs");
    const joined = [
      "// What is wrong with what narrows the list, then what is wrong with its order,",
      "// then with where it is read on from. A place is a place in an order, so where",
      "// the order asked for was refused there is none to read it in, and what is",
      "// wrong with the order is said alone.",
      "let (sort, after) = match sort_of(query) {",
      "Ok(sort) => (",
      "sort,",
      "after_of(query, sort).unwrap_or_else(|unplaced| {",
      "issues.push(unplaced);",
      "None",
      "}),",
      "),",
      "Err(unsorted) => {",
      "issues.push(unsorted);",
      "(None, None)",
      "}",
      "};",
      "",
      "if !issues.is_empty() {",
      "return Ok(OrderAnswer::Refused(OrderProblem::Invalid { issues }));",
      "}",
    ].join("\n");

    expect(narrowed).toContain(`let (filter, ranges, mut issues) = narrowed(query);\n${joined}`);
    expect(narrowed).toContain(
      "fn narrowed(query: &[(String, String)]) -> (OrderFilter, OrderRanges, Vec<OrderIssue>) {",
    );
    expect(narrowed).toContain("after,\nfilter,\nranges,\nsort,\n})");
    expect(unnarrowed).toContain(`let mut issues = unanswerable(query);\n${joined}`);
    expect(unnarrowed).toContain(
      'offset: whole_number(first(query, "offset"), 0),\nafter,\nsort,\n})',
    );
  });

  it("says in the summaries that a list is sorted", () => {
    expect(fileOf(sortable, "handlers.rs")).toContain(
      "//   list     200 with a page: limit (1 to 200, default 50), from an offset or after a cursor, narrowed by its filters, in the order `sort` asks for, or as CSV where `Accept` asks (limit up to 10000, the default); 422 for a parameter it does not have",
    );
    expect(fileOf(sortable, "routes.rs")).toContain("?offset or ?after, ?sort, and its filters");
  });

  it("sorts a list that is all a resource has", () => {
    const listOnly = emit([field("status", text)], { operations: ["list"] });

    expect(fileOf(listOnly, "repository.rs")).toContain("pub sort: Option<OrderSort>,");
    expect(fileOf(listOnly, "repository.rs")).toContain("fn sorted(");
    expect(fileOf(listOnly, "handlers.rs")).toContain("fn sort_of(");
  });

  it("has nothing of it where nothing is listed", () => {
    const unlisted = emit([field("status", text)], { operations: ["read", "create"] });

    expect(fileOf(unlisted, "repository.rs")).not.toContain("Sort");
    expect(fileOf(unlisted, "repository.rs")).not.toContain("use std::cmp::Ordering;");
    expect(fileOf(unlisted, "repository.rs")).not.toContain("fn sorted");
    expect(fileOf(unlisted, "handlers.rs")).not.toContain("sort_of");
    expect(fileOf(unlisted, "handlers.rs")).not.toContain("Sort");
  });
});

describe("a revise", () => {
  const revisable = emit([
    field("status", text),
    field("room", text, { nullable: true }),
    field("createdAt", { kind: "date", time: true, encoding: "iso-string" }, { readOnly: true }),
  ]);

  it("is part of the trait, generic over what a change refuses with", () => {
    const repository = fileOf(revisable, "repository.rs");

    expect(repository).toContain(
      "fn revise<E: Send, F: Fn(&Order) -> Result<OrderInput, E> + Send>(&self, key: OrderKey, change: F) -> impl Future<Output = Result<OrderRevised<E>, OrderStorageError>> + Send;",
    );
    expect(repository).toContain("pub enum OrderRevised<E> {");
    // In memory the lock is held from the record being found to its being
    // written over, so there is no "contended" for a revise to come to.
    expect(repository).toContain(
      "let Some(existing) = held.records.get(&key) else {\nreturn Ok(OrderRevised::Missing);",
    );
    expect(repository).toContain("let input = match change(existing) {");
    expect(repository).not.toContain("Contended");
  });

  it("puts together what is validated as the TypeScript handlers do", () => {
    const handlers = fileOf(revisable, "handlers.rs");

    expect(handlers).toContain('const OWNED: [&str; 2] = ["id", "createdAt"];');
    expect(handlers).toContain("fn revised_by(current: &Order, body: &Value) -> Value {");
    // `room` is in every record and may be null: null there is a value.
    expect(handlers).toContain(
      'fields.retain(|name, value| !value.is_null() || matches!(name.as_str(), "room"));',
    );
    expect(handlers).toContain("accepted(OrderBody::Json(revised_by(current, &body)))");
    expect(handlers).toContain("OrderRevised::Missing => NOT_FOUND,");
  });

  it("is the same address as a replace, by PATCH", () => {
    const routes = fileOf(revisable, "routes.rs");

    expect(routes).toContain("put(update::<R, A>).patch(revise::<R, A>)");
    expect(routes).toContain(
      "let answer = handlers::revise(&*repository, &key, body, if_match.as_deref()).await;",
    );
  });

  it("restores the record's own key where a client mints it", () => {
    const keyed = emit([field("slug", text), field("status", text)], { key: "slug" });
    const handlers = fileOf(keyed, "handlers.rs");

    expect(handlers).toContain('let key = fields.get("slug").cloned();');
    expect(handlers).toContain('fields.insert("slug".to_string(), key);');
    expect(handlers).toContain("fields.retain(|_, value| !value.is_null());");
    expect(handlers).not.toContain("OWNED");
  });

  it("is not there without an update", () => {
    const fixed = emit([field("status", text)], { operations: ["list", "read", "create"] });

    expect(fileOf(fixed, "repository.rs")).not.toContain("revise");
    expect(fileOf(fixed, "handlers.rs")).not.toContain("revised_by");
    expect(fileOf(fixed, "routes.rs")).not.toContain("patch");
  });
});

// What follows is each way a schema that is valid JSON Schema used to come
// out as Rust that did not build. The compiler's own word on each is in
// `examples/golden-rust/spec/shapes.test.ts`, which generates them and runs
// clippy; here it is the text.

const at = (point: number): string => String.fromCodePoint(point);

/** Half a surrogate pair with no other half, which JavaScript text can hold and Rust text cannot. */
const LONE = String.fromCharCode(0xd83d);

describe("text Rust source cannot hold as itself", () => {
  it("writes half a surrogate pair in a literal as the character Rust would make of it", () => {
    // `\u{d83d}` is not an escape Rust has: the literal did not compile.
    expect(rustString(`a${LONE}b`)).toBe('"a\\u{fffd}b"');
    // A whole pair is one character, and is written as it is.
    expect(rustString("😀")).toBe('"😀"');
    expect(rustString(at(0x202e))).toBe('"\\u{202e}"');
  });

  describe("half a surrogate pair where it is data", () => {
    // The half as a message says it: no terminal prints one.
    const SHOWN = ["\\", "u", "d83d"].join("");
    const refusal = (held: string): string =>
      `"Order" holds half of a surrogate pair in ${held}. JSON may hold one and Rust text cannot, so a Rust service could neither read it in a request nor keep it: it cannot serve this schema as written. Take the half out of the schema, or write the whole character.`;

    it("refuses a property named with one, which would be read out of another property's key", () => {
      // The two differ only in their halves. With each replaced they were two
      // fields of one struct, both renamed to one key.
      const output = emit([
        field(`a${LONE}`, text),
        field(`a${String.fromCharCode(0xd83e)}`, text),
      ]);

      expect(output.files).toEqual([]);
      expect(errorsOf(output)).toEqual([
        refusal(
          `the name of the property "a${SHOWN}", the name of the property "a${["\\", "u", "d83e"].join("")}"`,
        ),
      ]);
    });

    it("refuses one at any depth, in a document and in the documents of a list", () => {
      const inner: FieldShape = {
        kind: "object",
        fields: [{ ...field(`b${LONE}`, text), path: ["a", `b${LONE}`] }],
      };

      expect(errorsOf(emit([field("a", inner)]))).toEqual([
        refusal(`the name of the property "b${SHOWN}"`),
      ]);
      expect(errorsOf(emit([field("a", { kind: "array", of: inner })]))).toEqual([
        refusal(`the name of the property "b${SHOWN}"`),
      ]);
    });

    it("refuses an option, a default and a pattern that hold one, and says which", () => {
      // An option matched as U+FFFD is one no client can send. The resource
      // refuses such an option for every target before this one is asked
      // (`resource/option-unstorable`: no storage takes it either), so the
      // resource is derived with an option it takes and handed over holding
      // the half: what this target says of a resource made some other way.
      const holding = (name: string, shape: FieldShape): AxumOutput => {
        const outcome = resourceFromForm(
          { name: "Order", fields: [field(name, options("x"))], diagnostics: [] },
          {},
        );

        if (outcome.kind === "failed") throw new Error("resource did not derive");

        return emitAxumResource({
          resource: { ...outcome.value, fields: [field(name, shape)] },
          schemaOrigin: "generated",
        });
      };

      expect(() => emit([field("choice", options("x", `x${LONE}`))])).toThrow(
        "resource did not derive",
      );
      expect(errorsOf(holding("choice", options("x", `x${LONE}`)))).toEqual([
        refusal('an option of "choice"'),
      ]);
      // A `const` is an enum of one option.
      expect(errorsOf(holding("fixed", options(`x${LONE}`)))).toEqual([
        refusal('an option of "fixed"'),
      ]);
      expect(
        errorsOf(emit([field("note", text, { optional: true, defaultValue: `x${LONE}` })])),
      ).toEqual([refusal('the default of "note"')]);
      expect(
        errorsOf(
          emit([
            field(
              "tags",
              { kind: "array", of: text },
              { optional: true, defaultValue: ["a", `b${LONE}`] },
            ),
          ]),
        ),
      ).toEqual([refusal('the default of "tags"')]);
      expect(
        errorsOf(emit([field("code", { kind: "string", pattern: { value: `^${LONE}` } })])),
      ).toEqual([refusal('the pattern of "code"')]);
      expect(
        errorsOf(
          emit([
            field("choice", {
              kind: "enum",
              options: [{ value: "x", label: "x" }],
              message: { text: `not ${LONE}`, authored: true },
            }),
          ]),
        ),
      ).toEqual([refusal('the message of "choice"')]);
    });

    it("refuses an example the schema gives, which the generated example would be made from", () => {
      expect(errorsOf(emit([{ ...field("note", text), examples: [`x${LONE}`] }]))).toEqual([
        refusal('an example of "note"'),
      ]);
    });

    it("takes a whole pair anywhere, and half of one in a description", () => {
      const outcome = resourceFromForm(
        {
          name: "Order",
          description: `An order ${LONE}.`,
          fields: [
            { ...field("a😀", options("x😀")), description: `Said ${LONE}.` },
            field("note", text, { optional: true, defaultValue: "😀" }),
          ],
          diagnostics: [],
        },
        {},
      );

      if (outcome.kind === "failed") throw new Error("resource did not derive");

      const output = emitAxumResource({
        resource: outcome.value,
        schemaOrigin: "generated",
        database: "postgres",
        openapi: true,
      });

      expect(errorsOf(output)).toEqual([]);
      // Said in a comment as what Rust would make of it, and nowhere as data.
      expect(fileOf(output, "model.rs")).toContain("/// An order \\u{fffd}.");
      expect(fileOf(output, "model.rs")).toContain("/// Said \\u{fffd}.");
      expect(
        output.files
          .filter((file) => file.path !== "openapi.rs")
          .flatMap((file) => file.content.split("\n"))
          .filter((line) => line.includes("fffd") && !line.startsWith("//")),
      ).toEqual([]);
    });
  });

  it("ends a comment's line wherever the text ends one, and leaves no carriage return in it", () => {
    expect(docLines(`one\r\ntwo\rthree\nfour${at(0x2028)}five${at(0x2029)}six`)).toEqual([
      "/// one",
      "/// two",
      "/// three",
      "/// four",
      "/// five",
      "/// six",
    ]);
    expect(docLines("")).toEqual([]);
    expect(docLines("  \n \r\n")).toEqual([]);
  });

  it("spells out in a comment what would turn the text round or cannot be seen", () => {
    expect(docLines(`a${at(0x202e)}b${at(0x2066)}c`)).toEqual(["/// a\\u{202e}b\\u{2066}c"]);
    expect(docLines(`a${at(0)}b\tc${LONE}`)).toEqual(["/// a\\u{0}b c\\u{fffd}"]);
    // A mark that Arabic and Hebrew prose is full of is not one Rust refuses,
    // and is spelled out all the same: nobody reading the comment can see it,
    // and no generated file holds what cannot be seen (the law in
    // `laws/characters.test.ts`). So is a space that is not the plain one.
    expect(docLines(`a${at(0x200e)}b`)).toEqual(["/// a\\u{200e}b"]);
    expect(docLines(`a${at(0x200b)}b${at(0xa0)}c${at(0xfe0f)}`)).toEqual([
      "/// a\\u{200b}b\\u{a0}c\\u{fe0f}",
    ]);
    // Nothing ends a line comment but the end of its line.
    expect(docLines('a */ b "# c \\')).toEqual(['/// a */ b "# c \\']);
  });

  it("keeps a line of prose from beginning a list, a quote, code or a footnote", () => {
    expect(
      docLines(
        ["- one", "* two", "+ three", "1. four", "2) five", "> six", "```", "~~~", "see [^1]"].join(
          "\n",
        ),
      ),
    ).toEqual([
      "/// \\- one",
      "/// \\* two",
      "/// \\+ three",
      "/// 1\\. four",
      "/// 2\\) five",
      "/// \\> six",
      "/// \\```",
      "/// \\~~~",
      "/// see \\[^1]",
    ]);
    // What only looks like one is left as it is.
    expect(docLines("-5 degrees\n1.5 times\na - b\n*bold*")).toEqual([
      "/// -5 degrees",
      "/// 1.5 times",
      "/// a - b",
      "/// *bold*",
    ]);
  });

  it("writes a description through that, on the record and on a field", () => {
    const outcome = resourceFromForm(
      {
        name: "Order",
        description: `An order.\r- placed${at(0x202e)}`,
        fields: [{ ...field("total", whole), description: "How much.\r\n> quoted" }],
        diagnostics: [],
      },
      {},
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const source = fileOf(
      emitAxumResource({ resource: outcome.value, schemaOrigin: "generated" }),
      "model.rs",
    );

    expect(source).toContain("///\n/// An order.\n/// \\- placed\\u{202e}\n");
    expect(source).toContain("/// How much.\n/// \\> quoted\npub total: i64,");
    expect(source).not.toContain("\r");
  });

  it("asks the record held in memory for a field by the name Rust reads, not the one JSON writes", () => {
    const source = fileOf(emit([field(`a${at(0)}b`, text)]), "repository.rs");

    // JSON spells the character `\u0000`, which is not an escape in Rust.
    expect(source).toContain('held.get("a\\u{0}b")');
  });
});

describe("a name Rust would not take", () => {
  const fields = [field("label", text)];

  it("names the module of a plural Rust keeps with an underscore after it", () => {
    expect(asPlainName("as")).toBe("as_");
    expect(asPlainName("self")).toBe("self_");
    expect(asPlainName("orders")).toBe("orders");
    expect(emit(fields, { plural: "As" }).folder).toBe("as_");
    expect(emit(fields, { plural: "Type" }).folder).toBe("type_");
    expect(emit(fields, { plural: "Self" }).folder).toBe("self_");
  });

  it("starts no name with a digit, and puts no underscore in the middle of one", () => {
    // "3D Model", as `pascalCase` makes a TypeScript name of it.
    const output = emit(fields, {}, "_3DModel");

    expect(errorsOf(output)).toEqual([]);
    expect(output.folder).toBe("_3_d_models");
    expect(fileOf(output, "routes.rs")).toContain("pub fn _3_d_model_routes<");
    expect(fileOf(output, "example.rs")).toContain("pub fn _3_d_model_example() -> ");
    // After another word the digit starts nothing, and an underscore there is
    // one Rust reports: `Memory_3DModelRepository`, `parse__3_d_model_input`.
    expect(fileOf(output, "repository.rs")).toContain("pub struct Memory3DModelRepository {");
    expect(fileOf(output, "model.rs")).toContain("pub fn parse_3_d_model_input(");
    expect(fileOf(output, "model.rs")).toContain("fn _3_d_model_input(");
  });

  it("gives a nested type another name than one the module imports", () => {
    const source = fileOf(
      emit(
        [field("lock", { kind: "object", fields: [{ ...field("a", text), path: ["lock", "a"] }] })],
        {},
        "Lazy",
      ),
      "model.rs",
    );

    expect(source).toContain("use std::sync::LazyLock;");
    expect(source).toContain("pub lock: LazyLock2,");
    expect(source).not.toContain("pub struct LazyLock {");
  });

  it("gives two readers two names, where two paths spell one", () => {
    const leaf = (...path: readonly string[]): FieldNode => ({ ...field("c", text), path });
    const source = fileOf(
      emit([
        field("a", {
          kind: "object",
          fields: [
            {
              ...field("b", { kind: "object", fields: [leaf("a", "b", "c")] }),
              path: ["a", "b"],
            },
          ],
        }),
        field("ab", { kind: "object", fields: [leaf("ab", "c")] }),
      ]),
      "model.rs",
    );

    expect(source).toContain("fn order_ab(value: Option<&Value>");
    expect(source).toContain("fn order_ab_2(value: Option<&Value>");
    expect(source.match(/^fn order_ab\(/gm)).toHaveLength(1);
  });

  it("gives a reader another name than a helper's", () => {
    // `Kind` and `of` come to `kind_of`, which is what says what a value is.
    const source = fileOf(
      emit(
        [field("of", { kind: "object", fields: [{ ...field("a", text), path: ["of", "a"] }] })],
        {},
        "Kind",
      ),
      "model.rs",
    );

    expect(source.match(/^fn kind_of\(/gm)).toHaveLength(1);
    expect(source).toContain("fn kind_of_2(value: Option<&Value>, path: &str");
  });

  it("gives a pattern another name than a constant the helpers declare", () => {
    const source = fileOf(
      emit(
        [field("safeInteger", { kind: "string", pattern: { value: "^a" } }), field("count", whole)],
        {},
        "Max",
      ),
      "model.rs",
    );

    expect(source).toContain("static MAX_SAFE_INTEGER2: Pattern =");
    expect(source.match(/^(?:static|const) MAX_SAFE_INTEGER:/gm)).toHaveLength(1);
  });
});

describe("a resource whose module is named as one of the files in it", () => {
  const fields = [field("label", text)];
  const ALLOWED = [
    "// A module of the same name as the one it is in, and meant. One of the two",
    "// names is a resource's own and the other is not, so neither gives way.",
    "#[allow(clippy::module_inception)]",
  ].join("\n");
  const declared = (name: string, plural?: string, database = false): string => {
    const outcome = resourceFromForm(
      { name, fields, diagnostics: [] },
      plural === undefined ? {} : { plural },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return fileOf(
      emitAxumResource({
        resource: outcome.value,
        schemaOrigin: "generated",
        openapi: true,
        ...(database ? { database: "postgres" as const } : {}),
      }),
      "mod.rs",
    );
  };

  it("tells clippy the one module of the folder's own name is meant, and leaves the others to it", () => {
    // `routes/routes.rs` and `handlers/handlers.rs`, by the plurals of two
    // ordinary names: clippy reports each, and a project that denies warnings
    // does not build.
    expect(declared("Route")).toContain(`${ALLOWED}\npub mod routes;\n`);
    expect(declared("Handler")).toContain(`${ALLOWED}\npub mod handlers;\n`);
    expect(declared("Route").match(/module_inception/g)).toHaveLength(1);
    expect(declared("Order")).not.toContain("module_inception");
  });

  it.each([
    ["Model", "model"],
    ["Example", "example"],
    ["Repository", "repository"],
    ["Openapi", "openapi"],
    ["Postgres", "postgres"],
  ])("does so for a plural somebody passed, %s", (plural, module) => {
    const source = declared("Order", plural, true);

    expect(source).toContain(`${ALLOWED}\npub mod ${module};\n`);
    expect(source.match(/module_inception/g)).toHaveLength(1);
    // The attribute that keeps the example to tests stays on the example.
    expect(source).toMatch(/#\[cfg\(test\)\]\n(?:\/\/ [^\n]*\n|#\[allow[^\n]*\n)*pub mod example;/);
  });
});

describe("what a model imports", () => {
  const document: FieldShape = {
    kind: "object",
    fields: [{ ...field("amount", whole), path: ["value", "amount"] }],
  };

  it("does not import the JSON value for a type that only has `Value` in its name", () => {
    // `StockValue`, the document under `value`, and `KeyValueStatus`, an
    // enum of a resource called `KeyValue`. Neither is `serde_json::Value`,
    // and where nothing reads a body nothing else is: the import was unused,
    // which the compiler reports.
    const stock = fileOf(
      emit([field("value", document)], { operations: ["list", "read"] }, "Stock"),
      "model.rs",
    );

    expect(stock).toContain("pub value: StockValue,");
    expect(stock).not.toContain("serde_json::Value");

    const keyed = fileOf(
      emit(
        [field("status", options("open", "shut"))],
        { operations: ["list", "read", "delete"] },
        "KeyValue",
      ),
      "model.rs",
    );

    expect(keyed).toContain("pub status: KeyValueStatus,");
    expect(keyed).not.toContain("serde_json::Value");
  });

  it("imports it where a field is held as JSON, however the type is wrapped", () => {
    const untyped: FieldShape = { kind: "unsupported", reason: "no type" };

    [
      field("payload", untyped),
      field("payload", untyped, { optional: true, nullable: true }),
      field("payloads", { kind: "array", of: untyped }, { optional: true }),
    ].forEach((held) => {
      expect(fileOf(emit([held], { operations: ["list", "read"] }, "Stock"), "model.rs")).toContain(
        "use serde_json::Value;",
      );
    });
  });
});

describe("a resource called Grant, where the project says who may", () => {
  it("stands beside the app's own `Grant`, which the handlers write by its whole path", () => {
    const outcome = resourceFromForm(
      { name: "Grant", fields: [field("status", text)], diagnostics: [] },
      {},
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    const output = emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      audit: { from: "crate::app" },
      access: {
        from: "crate::app",
        challenge: "ClientCertificate",
        access: { list: { kind: "anyone" }, create: { kind: "roles", roles: ["maintainer"] } },
      },
      library: true,
    });
    const handlers = fileOf(output, "handlers.rs");

    expect(errorsOf(output)).toEqual([]);
    // The record is imported under its own name, and nothing else is.
    expect(handlers).toMatch(/^use super::model::\{[^}]*\bGrant\b[^}]*\};$/m);
    expect(handlers).toContain("pub use crate::app::{Caller, Identify};");
    expect(handlers).toContain("const MAY_LIST: crate::app::Grant = crate::app::Grant::Anyone;");
    expect(handlers).toContain("fn refusal(caller: &Caller, grant: crate::app::Grant) -> ");
    expect(handlers).toContain(
      "(crate::app::Grant::Roles(enough), Caller::Identified { roles, .. }) => {",
    );
    // Every `Grant` that is not the record's is the app's, by its path.
    expect(
      handlers
        .split("\n")
        .filter((line) => !line.startsWith("//") && /(?<![\w:])Grant::/.test(line)),
    ).toEqual([]);
  });
});

describe("a schema of a size the compiler counts", () => {
  const nested = (depth: number): FieldShape =>
    depth === 0
      ? text
      : { kind: "object", fields: [{ ...field("a", nested(depth - 1)), path: ["a"] }] };
  const lists = (depth: number): FieldShape =>
    depth === 0 ? text : { kind: "array", of: lists(depth - 1) };

  it("holds an example as JSON in text, which a record of any width compiles as", () => {
    const example = fileOf(
      emit(Array.from({ length: 60 }, (_, index) => field(`f${index}`, whole))),
      "example.rs",
    );

    // `json!` goes three levels deeper for each property, of the 128 a macro
    // is allowed: 42 properties did not compile.
    expect(example).not.toContain("json!");
    expect(example).toContain('const CREATE: &str = r#"{\n  "f0": ');
    expect(example).toContain('const REPLACE: &str = r#"{\n  "f0": ');
    expect(example).toContain("create: read(CREATE),\nreplace: read(REPLACE),");
    expect(example).toContain("pub create: Value,\npub replace: Value,");
  });

  it("tests that the text is JSON, before the module of tests and not after it", () => {
    const example = fileOf(emit([field("total", whole)]), "example.rs");

    expect(example).toContain("assert!(serde_json::from_str::<Value>(CREATE).is_ok());");
    expect(example).toContain("assert!(serde_json::from_str::<Value>(REPLACE).is_ok());");
    // What a file declares after its tests is what clippy reports.
    expect(example.indexOf("fn every_text_held_here_is_json()")).toBeLessThan(
      example.indexOf("mod tests {"),
    );
  });

  it("generates documents a hundred deep, and refuses the next by name", () => {
    expect(errorsOf(emit([field("inner", nested(100))]))).toEqual([]);

    const output = emit([field("inner", nested(101))]);

    expect(output.files).toEqual([]);
    expect(errorsOf(output)).toEqual([
      'The fields of "Order" nest too deep for a Rust service: 101 levels as the compiler counts them (one for a document, three for a list, one for a field that may be left out and one for a field that may be null), and it stops near 128. The axum target generates up to 100, and fewer where it also describes the routes (--openapi), whose description nests deeper than the types do. Flatten the schema.',
    ]);
  });

  it("counts a list as three, and a field that may be left out or null as one each", () => {
    expect(errorsOf(emit([field("inner", lists(33))]))).toEqual([]);
    expect(errorsOf(emit([field("inner", lists(34))])).join(" ")).toContain("102 levels");
    expect(
      errorsOf(emit([field("inner", lists(33), { optional: true, nullable: true })])).join(" "),
    ).toContain("101 levels");
  });

  it("tells clippy a field's type is meant, where it holds more lists of lists than clippy takes", () => {
    const model = (depth: number): string =>
      fileOf(emit([field("grid", lists(depth), { optional: true })]), "model.rs");

    expect(model(5)).toContain(
      "#[allow(clippy::type_complexity)]\npub grid: Option<Vec<Vec<Vec<Vec<Vec<String>>>>>>,",
    );
    expect(model(4)).not.toContain("type_complexity");
  });

  it("takes nothing from the rules with none stated where a schema states them all", () => {
    const bounded: FieldShape = { kind: "array", of: text, min: { value: 1 }, max: { value: 3 } };
    const alone = fileOf(emit([field("tags", bounded)]), "model.rs");

    // `..List::ANY` after both of a list's rules is what clippy reports, and
    // a constant no reader names is what the compiler does.
    expect(alone).toContain("max: Some((3, ");
    expect(alone).not.toContain("..List::ANY");
    expect(alone).not.toContain("const ANY: List");

    const beside = fileOf(
      emit([field("tags", bounded), field("more", { kind: "array", of: text })]),
      "model.rs",
    );

    expect(beside).toContain("&List::ANY");
    expect(beside).toContain("const ANY: List = List {");

    const every = fileOf(
      emit([
        field("mail", {
          kind: "string",
          format: "email",
          min: { value: 3 },
          max: { value: 80 },
          pattern: { value: "^a" },
        }),
      ]),
      "model.rs",
    );

    expect(every).toContain("pattern: Some((&ORDER_MAIL, ");
    expect(every).not.toContain("..Text::ANY");
    expect(every).not.toContain("const ANY: Text");
  });
});

// The same, in a project that says reads are kept too (`"audit":
// "reads-and-writes"` under `"server"`). What is said above is what a project
// gets that leaves the setting out, and that must stay so to the character.
describe("what is put on record where the project keeps reads too", () => {
  const emitted = (
    audited: Audited | undefined,
    resourceOptions: ResourceOptions = {},
    more: Partial<Pick<AxumInput, "audit" | "access">> = {},
  ): AxumOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      resourceOptions,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      ...more,
      ...(audited === undefined ? {} : { audited }),
    });
  };
  const signedIn = { kind: "signed-in" } as const;
  const asking: Pick<AxumInput, "audit" | "access"> = {
    audit: { from: "crate::app" },
    access: {
      from: "crate::app",
      access: {
        list: signedIn,
        read: signedIn,
        create: signedIn,
        update: signedIn,
        delete: signedIn,
      },
      challenge: "Bearer",
    },
  };
  const SHAPES: readonly ResourceOptions[] = [
    {},
    { operations: ["list", "read"] },
    { operations: ["read", "create"] },
    { operations: ["list", "delete"] },
    { operations: ["create"] },
  ];

  it("is put there by the routes that read, as by the ones that change a record", () => {
    const routes = fileOf(emitted("reads-and-writes"), "routes.rs");

    // A list names no record. A read names the one its address did.
    expect(routes).toContain(
      "let answer = handlers::list(&*repository, &query, accept.as_deref()).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::List, None, &arrived, answer).await;",
    );
    expect(routes).toContain("let answer = handlers::read(&*repository, &key).await;");
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Read, Some(&key), &arrived, answer).await;",
    );
    // The four that change a record, and the two that read one.
    expect(routes.split("handlers::recorded(")).toHaveLength(7);
  });

  it("names the two reads among what an entry can say was asked for", () => {
    const handlers = fileOf(emitted("reads-and-writes"), "handlers.rs");

    expect(handlers).toMatch(/pub enum AuditOperation \{[^}]*\bList,[^}]*\bRead,[^}]*\bCreate,/);
    expect(handlers).toContain("one request about an order");
    expect(fileOf(emitted(undefined), "handlers.rs")).not.toMatch(/\bList,/);
  });

  it("says who asked, where the resource asks who is calling", () => {
    const routes = fileOf(emitted("reads-and-writes", {}, asking), "routes.rs");

    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::List, &caller, None, &arrived, answer).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::recorded(&audit, AuditOperation::Read, &caller, Some(&key), &arrived, answer).await;",
    );
  });

  it("is on record for a resource that changes nothing, which then takes somewhere to put it", () => {
    const readOnly = emitted("reads-and-writes", { operations: ["list", "read"] });

    expect(fileOf(readOnly, "routes.rs")).toContain(
      "pub fn order_routes<R: OrderRepository, A: Audit>(repository: R, audit: A) -> Router {",
    );
    expect(fileOf(readOnly, "handlers.rs")).toContain("pub async fn recorded<A: Audit>(");
    // Nothing is created, so no key is read off an answer.
    expect(fileOf(readOnly, "handlers.rs")).toContain("key: key.map(str::to_string),");
    // What the app goes by to hand it the audit: it reads, and writes nothing.
    expect(readOnly.mount?.writes).toBe(false);
    expect(readOnly.mount?.reads).toBe(true);
  });

  it("puts on record only the reads a resource has", () => {
    const routes = fileOf(
      emitted("reads-and-writes", { operations: ["read", "create"] }),
      "routes.rs",
    );

    expect(routes).toContain("AuditOperation::Read");
    expect(routes).not.toContain("AuditOperation::List");
  });

  it.each(SHAPES)(
    "writes what it always wrote where the setting is left out, or says writes: %j",
    (resourceOptions) => {
      [{}, asking].forEach((more) => {
        const leftOut = emitted(undefined, resourceOptions, more);

        // Every file, to the character, and everything else that is handed back.
        expect(emitted("writes", resourceOptions, more)).toEqual(leftOut);
        expect(fileOf(leftOut, "routes.rs")).not.toContain("AuditOperation::List");
        expect(fileOf(leftOut, "routes.rs")).not.toContain("AuditOperation::Read");
      });
    },
  );

  it.each(SHAPES)("changes nothing but the handlers and the routes: %j", (resourceOptions) => {
    const others = (output: AxumOutput): AxumOutput["files"] =>
      output.files.filter((file) => file.path !== "handlers.rs" && file.path !== "routes.rs");

    expect(others(emitted("reads-and-writes", resourceOptions))).toEqual(
      others(emitted(undefined, resourceOptions)),
    );
  });
});

// How a request arrived: which request it was and where it came from, which
// the routes find out and every entry says. The same parts under the same
// names as the TypeScript output's, read from the same headers and held to
// the same bounds: the two are held to one line where both are run (the
// golden Rust example's spec, and each template's own tests). What is tested
// here is what is written.
describe("how a request arrived, in what is put on record", () => {
  const emitted = (
    audited: Audited | undefined,
    resourceOptions: ResourceOptions = {},
    more: Partial<Pick<AxumInput, "audit" | "access">> = {},
  ): AxumOutput => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      resourceOptions,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return emitAxumResource({
      resource: outcome.value,
      schemaOrigin: "generated",
      ...more,
      ...(audited === undefined ? {} : { audited }),
    });
  };
  const signedIn = { kind: "signed-in" } as const;
  const asking: Pick<AxumInput, "audit" | "access"> = {
    audit: { from: "crate::app" },
    access: {
      from: "crate::app",
      access: {
        list: signedIn,
        read: signedIn,
        create: signedIn,
        update: signedIn,
        delete: signedIn,
      },
      challenge: "Bearer",
    },
  };

  it("is declared with the entry it goes into, where the entry is declared", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");

    expect(handlers.split("pub struct Arrived {")).toHaveLength(2);
    expect(handlers.split("pub struct Claimed {")).toHaveLength(2);
    expect(handlers.indexOf("pub struct Arrived {")).toBeLessThan(
      handlers.indexOf("pub struct AuditEntry {"),
    );
    // Written out as its own parts beside the entry's, and last.
    expect(handlers).toMatch(
      /pub status: u16,[^}]*pub returned: Option<usize>,[^}]*#\[serde\(flatten\)\]\npub arrived: Arrived,\n\}/,
    );
  });

  it("is taken from the app that declares it, in a project, and declared nowhere else", () => {
    const handlers = fileOf(
      emitted(undefined, {}, { audit: { from: "crate::app" } }),
      "handlers.rs",
    );

    expect(handlers).toContain("pub use crate::app::{Arrived, Audit,");
    expect(handlers).not.toContain("pub struct Arrived {");
    expect(handlers).not.toContain("uuid::Uuid::new_v4()");
  });

  it("is written out under the names the TypeScript output writes, each left out when it is absent", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");
    const arrived = handlers.slice(
      handlers.indexOf("pub struct Arrived {"),
      handlers.indexOf("const FORWARDED_FOR_KEPT"),
    );

    // `request`, `peer`, `claimed`, and under that `forwardedFor`, `requestId`
    // and `traceId`: in the order they are declared in, which is the order
    // they are written in.
    expect([...arrived.matchAll(/^pub (\w+): /gm)].map((found) => found[1])).toEqual([
      "request",
      "peer",
      "claimed",
      "forwarded_for",
      "request_id",
      "trace_id",
    ]);
    expect(arrived).toContain('#[serde(rename_all = "camelCase")]\npub struct Claimed {');
    // Everything but the id itself may be absent, and is then not written.
    expect(arrived.split('#[serde(skip_serializing_if = "Option::is_none")]')).toHaveLength(6);
    expect(arrived).toContain("pub request: String,");
  });

  it("makes the id itself, with the crate a key is minted with, and reads it from no header", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");

    expect(handlers).toContain("request: uuid::Uuid::new_v4().to_string(),");
    expect(handlers).toContain(
      'request_id: header("x-request-id").filter(|value| given_id(value)),',
    );
    // By its whole path: nothing is imported for it, so nothing more is a
    // name a resource cannot have.
    expect(handlers).not.toMatch(/^use uuid/m);
    expect(handlers).not.toMatch(/^use std::net/m);
  });

  it("holds what a header said to the bounds the TypeScript output holds it to", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");

    expect(handlers).toContain("const FORWARDED_FOR_KEPT: usize = 5;");
    expect(handlers).toContain("(2..=53).contains(&part.len())");
    expect(handlers).toContain('.all(|byte| byte.is_ascii_hexdigit() || b":.[]".contains(&byte))');
    expect(handlers).toContain("(1..=128).contains(&value.len())");
    expect(handlers).toContain('b"+./:;=@_-".contains(&byte)');
    // Not through `header`, which reads text or nothing: see the next case.
    expect(handlers).toContain("forwarded_for: nearest_addresses(forwarded),");
    expect(handlers).not.toContain('header("x-forwarded-for")');
    // The trace id as bytes too, and held to the shape of a field and not
    // of an id: see the case after next.
    expect(handlers).toContain("trace_id: traced.and_then(leading_fields),");
    expect(handlers).not.toContain('header("x-amzn-trace-id")');
    expect(handlers).toContain('b"+./:=@_-".contains(byte)');
  });

  it("reads what a header said of where a request came from, from its end", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");
    const nearest = handlers.slice(
      handlers.indexOf("fn nearest_addresses(value: &[u8]) -> Option<String> {"),
      handlers.indexOf("fn given_id("),
    );

    // From the right, which is the end a proxy writes at, and lazily: a part
    // is found only when the one after it was kept, so what a caller sent
    // ahead of what is kept is never looked at. What that does with a header
    // is checked where it runs: the generated project's own tests, and the
    // spec that asks this output and the TypeScript one the same things.
    expect(nearest).toContain(".rsplit(|byte| *byte == b',')");
    expect(nearest).not.toContain(".split(");
    // Each part is text or it is no address, a part at a time: a byte that is
    // not plain text stops the walk where it is, and costs nothing kept
    // before it was reached.
    expect(nearest).toContain(
      [
        ".map_while(|part| {",
        "std::str::from_utf8(part)",
        ".ok()",
        ".map(|part| part.trim_matches(' '))",
        ".filter(|part| an_address(part))",
        "})",
        ".take(FORWARDED_FOR_KEPT)",
      ].join("\n"),
    );
    // In the order they arrived, and written one way.
    expect(nearest).toContain('kept.iter().rev().copied().collect::<Vec<_>>().join(", ")');
    // Nothing asks how long the whole header is: an earlier rule did, and a
    // caller could then blank what a proxy wrote by sending a long one.
    expect(nearest).not.toContain("value.len()");
  });

  it("reads a trace id from its start, and no further than can be kept", () => {
    const handlers = fileOf(emitted(undefined), "handlers.rs");
    const leading = handlers.slice(
      handlers.indexOf("fn leading_fields(value: &[u8]) -> Option<String> {"),
      handlers.indexOf("impl Arrived {"),
    );

    // From the left, which is where a load balancer writes its own field, and
    // lazily: a field is looked at only when the one before it was kept, and
    // nothing past the first 129 bytes is looked at at all. What that does
    // with a header is checked where it runs, as for the case above.
    expect(leading).toContain("let end = value[..value.len().min(129)]");
    expect(leading).toContain(
      [
        ".split(|byte| *byte == b';')",
        ".map_while(|field| a_trace_field(field).then_some(field.len()))",
      ].join("\n"),
    );
    expect(leading).toContain(".take_while(|end| *end <= 128)");
    expect(leading).not.toContain(".rsplit(");
  });

  it("writes an IPv4 address that came in over IPv6 as the IPv4 address it is, without its port", () => {
    expect(fileOf(emitted(undefined), "handlers.rs")).toContain(
      "peer: peer.map(|peer| peer.to_canonical().to_string()),",
    );
    expect(fileOf(emitted(undefined), "routes.rs")).toContain(
      "peer.map(|Extension(ConnectInfo(peer))| peer.ip()),",
    );
  });

  it("is handed to what records and to no operation, so what an operation takes is what it took", () => {
    const handlers = fileOf(emitted("reads-and-writes", {}, asking), "handlers.rs");

    expect(handlers).toMatch(
      /pub async fn recorded<A: Audit>\(\naudit: &A,\noperation: AuditOperation,\ncaller: &Caller,\nkey: Option<&str>,\narrived: &Arrived,\nattempt: /,
    );
    expect(handlers).toContain("arrived: arrived.clone(),");
    // Named by `recorded`, by what records a request whose sender could not
    // be found out, and by nothing else in the module.
    expect(handlers.split("&Arrived").length).toBe(3);
  });

  // `who` failed before any handler was asked, so nothing was put on record
  // and the answer named no request.
  it("is found out for a request whose sender could not be, which is then on record and named", () => {
    const made = emitted(undefined, {}, asking);
    const handlers = fileOf(made, "handlers.rs");
    const routes = fileOf(made, "routes.rs");

    expect(handlers).toContain(
      [
        "pub async fn unidentified<A: Audit>(",
        "audit: &A,",
        "operation: AuditOperation,",
        "key: Option<&str>,",
        "arrived: &Arrived,",
        ") -> Result<(), OrderStorageError> {",
        "audit",
        ".record(AuditEntry {",
        'resource: "orders",',
        "operation,",
        "key: key.map(str::to_string),",
        "caller: None,",
        "status: 500,",
      ].join("\n"),
    );
    expect(routes).toContain(
      [
        "let Some(caller) = who(&identify, &headers).await else {",
        "return unidentified(&audit, AuditOperation::Create, None, &arrived_of(&headers, peer)).await;",
        "};",
      ].join("\n"),
    );
    expect(routes).toContain(
      "return unidentified(&audit, AuditOperation::Revise, Some(&key_in(request.uri())), &arrived_of(&headers, peer)).await;",
    );
    expect(routes).toContain(
      "return unidentified(&audit, AuditOperation::Remove, Some(&key_in(&uri)), &arrived_of(&headers, peer)).await;",
    );
    expect(routes).toContain("naming(arrived, StatusCode::INTERNAL_SERVER_ERROR.into_response())");
    // Nobody to find out, nothing to say of them.
    expect(fileOf(emitted(undefined), "routes.rs")).not.toContain("unidentified");
    expect(fileOf(emitted(undefined), "handlers.rs")).not.toContain("unidentified");
  });

  it("is found out by each route that is put on record, and by no other", () => {
    const writes = fileOf(emitted(undefined), "routes.rs");
    const reads = fileOf(emitted("reads-and-writes"), "routes.rs");
    const made = "let arrived = arrived_of(&headers, peer);";

    // Create, replace, revise and remove; and a list and a read beside them
    // where reads are kept.
    expect(writes.split(made)).toHaveLength(5);
    expect(reads.split(made)).toHaveLength(7);
    expect(writes.split("peer: Option<Extension<ConnectInfo<SocketAddr>>>,")).toHaveLength(5);
    // A route that is not put on record is the route it was.
    expect(writes).toContain(
      "varied(send(handlers::list(&*repository, &query, accept.as_deref()).await))",
    );
    expect(writes).toContain("send(handlers::read(&*repository, &key_in(&uri)).await)");
  });

  it("asks for the address as something that may not be there, so a request without one is answered", () => {
    const routes = fileOf(emitted(undefined), "routes.rs");

    // axum's own `ConnectInfo` extractor answers a request with no address
    // itself, with a 500. Taken this way, the entry just has none.
    expect(routes).toContain(
      "fn arrived_of(headers: &HeaderMap, peer: Option<Extension<ConnectInfo<SocketAddr>>>) -> Arrived {",
    );
    expect(routes).not.toMatch(/^ConnectInfo\(\w+\): ConnectInfo<SocketAddr>,$/m);
  });

  it("reads the headers so that one sent twice is one not sent, whether or not anybody is asked who they are", () => {
    const open = fileOf(emitted(undefined), "routes.rs");
    const guarded = fileOf(emitted(undefined, {}, asking), "routes.rs");

    expect(open).toContain("&|name| sent_once(headers, name),");
    // And where the request is said to have come from as the bytes that
    // arrived, every line of it in the order they came, joined as one list:
    // never through `to_str`, which would refuse the whole line for one byte
    // of what a caller sent first.
    expect(open).toContain(
      [
        "let forwarded = headers",
        '.get_all("x-forwarded-for")',
        ".iter()",
        ".map(HeaderValue::as_bytes)",
        ".collect::<Vec<_>>()",
        ".join(&b',');",
      ].join("\n"),
    );
    // And the trace id as the bytes of its one line, where one line of it
    // arrived: it is not known which of two a load balancer wrote.
    expect(open).toContain(
      [
        'let mut traced = headers.get_all("x-amzn-trace-id").iter();',
        "let traced = match (traced.next(), traced.next()) {",
        "(Some(value), None) => Some(value.as_bytes()),",
        "_ => None,",
        "};",
      ].join("\n"),
    );
    // Declared once either way: a module with two would not compile.
    expect(open.split("fn sent_once(")).toHaveLength(2);
    expect(guarded.split("fn sent_once(")).toHaveLength(2);
  });

  it("names the request in every answer of a route that is put on record", () => {
    const routes = fileOf(emitted("reads-and-writes", {}, asking), "routes.rs");

    expect(routes).toContain(
      'const REQUEST_ID: HeaderName = HeaderName::from_static("x-request-id");',
    );
    expect(routes).toContain("response.headers_mut().insert(REQUEST_ID, id);");
    // Five that end in it as they are, and a create, which adds where the
    // record now lives first.
    expect(routes.split("naming(&arrived, send(answer))")).toHaveLength(6);
    expect(routes).toContain("naming(&arrived, response)");
  });

  it("is nothing at all in the routes of a resource with nothing to put on record", () => {
    const routes = fileOf(emitted(undefined, { operations: ["list", "read"] }), "routes.rs");

    expect(routes).not.toContain("Arrived");
    expect(routes).not.toContain("arrived");
    expect(routes).not.toContain("ConnectInfo");
    expect(routes).not.toContain("sent_once");
    expect(routes).not.toContain("SocketAddr");
  });
});

// How many records a list handed over: the one thing an entry says of what a
// read was answered with.
describe("how many records a list handed over, in what is put on record", () => {
  const handlersOf = (audited: Audited | undefined, resourceOptions: ResourceOptions = {}) => {
    const outcome = resourceFromForm(
      { name: "Order", fields: [field("status", text)], diagnostics: [] },
      resourceOptions,
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");

    return fileOf(
      emitAxumResource({
        resource: outcome.value,
        schemaOrigin: "generated",
        ...(audited === undefined ? {} : { audited }),
      }),
      "handlers.rs",
    );
  };

  it("is read off the page a list was answered with, where lists are put on record", () => {
    const handlers = handlersOf("reads-and-writes");

    expect(handlers).toContain("Ok(OrderAnswer::Listed(page)) => Some(page.items.len()),");
    expect(handlers).toContain("\nreturned,\n");
  });

  it("is declared and always empty where they are not, so that what builds an entry compiles either way", () => {
    const handlers = handlersOf(undefined);

    expect(handlers).toContain("pub returned: Option<usize>,");
    expect(handlers).toContain("\nreturned: None,\n");
    expect(handlers).not.toContain("Some(page.items.len())");
  });

  it("is always empty in a resource with no list, though its reads are kept", () => {
    const handlers = handlersOf("reads-and-writes", { operations: ["read", "create"] });

    expect(handlers).toContain("\nreturned: None,\n");
    // How many records a file stored is said where a create is, off its answer.
    expect(handlers).toContain("Ok(OrderAnswer::Imported { created }) => Some(*created),");
    expect(handlersOf("reads-and-writes", { operations: ["read", "update"] })).toContain(
      "\ncreated: None,\narrived: arrived.clone(),",
    );
  });

  it("is left out of the line when there is none to say", () => {
    expect(handlersOf("reads-and-writes")).toContain(
      '#[serde(skip_serializing_if = "Option::is_none")]\npub returned: Option<usize>,',
    );
  });
});

describe("a record's version", () => {
  const all = emit([field("total", whole)]);
  const handlers = fileOf(all, "handlers.rs");
  const routes = fileOf(all, "routes.rs");
  const repository = fileOf(all, "repository.rs");

  it("is a tag made of the record as it is answered, with no crate and nothing stored", () => {
    expect(handlers).toContain("pub fn version_of(record: &Order) -> String {");
    // FNV-1a, 64 bits: the offset it starts from and the prime it multiplies by.
    expect(handlers).toContain(".fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {");
    expect(handlers).toContain("(hash ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3)");
    // Quoted, as an `ETag` writes a strong tag.
    expect(handlers).toContain('format!("\\"{hash:016x}\\"")');
    expect(repository).not.toContain("version");
  });

  it("goes out with every record, and with no page of them", () => {
    expect(routes.match(/\[\(header::ETAG, handlers::version_of\(&record\)\)\],/g)).toHaveLength(2);
    expect(routes).toContain("OrderAnswer::Listed(page) => (status, Json(page)).into_response(),");
  });

  it("is read off every line of If-Match, so that one sent twice is not one never sent", () => {
    expect(routes).toContain("fn if_match_of(headers: &HeaderMap) -> Option<String> {");
    expect(routes).toContain(".get_all(header::IF_MATCH)");
    expect(routes).toContain('Some(named.join(","))');
    expect(routes).toContain(
      "let answer = handlers::update(&*repository, &key, body, if_match.as_deref()).await;",
    );
    expect(routes).toContain(
      "let answer = handlers::remove(&*repository, &key, if_match.as_deref()).await;",
    );
  });

  it("holds a replace, a revise and a delete to the version they name, and answers 412", () => {
    expect(handlers).toContain("fn matches(if_match: &str, record: &Order) -> bool {");
    // Printable ASCII, spaces and tabs or nothing, as the TypeScript output reads it.
    expect(handlers).toContain(
      "if !if_match.bytes().all(|byte| byte == b'\\t' || (b' '..=b'~').contains(&byte)) {",
    );
    // Read as a list of tags in their quotes, or a `*` that stands alone, and
    // never cut at commas: one inside a tag's quotes is part of the tag.
    expect(handlers).toContain("fn tags(listed: &str) -> Option<Vec<&str>> {");
    expect(handlers).toContain('let tag = tag.strip_prefix("W/").unwrap_or(tag);');
    expect(handlers).toContain(
      "|| tags(if_match).is_some_and(|tags| tags.iter().any(|tag| *tag == version))",
    );
    // The one list cut at commas is `Accept`, which has no quotes in it.
    expect(handlers.replace("accept.split(',')", "")).not.toContain(".split(',')");
    expect(handlers).toContain("OrderAnswer::Refused(OrderProblem::Changed) => 412,");
    expect(handlers.match(/Err\(OrderProblem::Changed\)/g)).toHaveLength(3);
    // A write that names no version is the write it always was.
    expect(handlers).toContain(
      "return Ok(repository.update(key, input).await?.map_or(NOT_FOUND, OrderAnswer::Found));",
    );
    expect(handlers).toContain("return Ok(if repository.remove(key).await? {");
  });

  it("removes a record that is asked about first under the lock it is read under", () => {
    expect(repository).toContain(
      "fn remove_if<E: Send, F: Fn(&Order) -> Result<(), E> + Send>(&self, key: OrderKey, parting: F) -> impl Future<Output = Result<OrderRemoved<E>, OrderStorageError>> + Send;",
    );
    expect(repository).toContain(
      ["pub enum OrderRemoved<E> {", "Removed,", "Refused(E),", "Missing,", "}"].join("\n"),
    );
    expect(repository).toContain(
      [
        "if let Err(refusal) = parting(existing) {",
        "return Ok(OrderRemoved::Refused(refusal));",
        "}",
      ].join("\n"),
    );
  });

  it("is said only by what answers a record, and asked only of what writes over one", () => {
    const listed = emit([field("total", whole)], { operations: ["list"] });
    const made = emit([field("total", whole)], { operations: ["list", "create"] });
    const removed = emit([field("total", whole)], { operations: ["delete"] });

    expect(fileOf(listed, "handlers.rs")).not.toContain("version_of");
    expect(fileOf(listed, "routes.rs")).not.toContain("ETAG");
    // A create answers a record and writes over none.
    expect(fileOf(made, "handlers.rs")).toContain("pub fn version_of");
    expect(fileOf(made, "handlers.rs")).not.toContain("fn matches");
    expect(fileOf(made, "handlers.rs")).not.toContain("Changed");
    expect(fileOf(made, "routes.rs")).not.toContain("IF_MATCH");
    // A delete answers none, and is held to the version of one.
    expect(fileOf(removed, "handlers.rs")).toContain("fn matches");
    expect(fileOf(removed, "routes.rs")).toContain("IF_MATCH");
    expect(fileOf(removed, "routes.rs")).not.toContain("ETAG");
  });
});

describe("a list asked for as CSV", () => {
  const listOnly = emit([field("status", text)], { operations: ["list"] });
  const readOnly = emit([field("status", text)], { operations: ["read"] });

  it("is an answer of its own, with the file, its name, its rows and the total", () => {
    const handlers = fileOf(listOnly, "handlers.rs");

    expect(handlers).toContain("Exported {");
    expect(handlers).toContain("const CSV_LIMIT: usize = 10_000;");
    expect(handlers).toContain('const COLUMNS: &[&str] = &["id", "status"];');
    expect(handlers).toContain("const FORMULA: [char; 6] = ['=', '+', '-', '@', '\\t', '\\r'];");
    // Held beside the code to the cells the TypeScript output writes.
    expect(handlers).toContain("#[cfg(test)]\nmod csv_tests {");
    expect(handlers.trimEnd().endsWith("}")).toBe(true);
  });

  it("is sent with its type, its name and the total, and every list answer says it varies by Accept", () => {
    const routes = fileOf(listOnly, "routes.rs");

    expect(routes).toContain('HeaderName::from_static("x-total-count")');
    expect(routes).toContain("header::CONTENT_DISPOSITION");
    expect(routes).toContain('"text/csv; charset=utf-8"');
    expect(routes).toContain("fn varied(mut response: Response) -> Response {");
    expect(routes).toContain("let accept = accept_of(&headers);");
  });

  it("writes text as its JSON in a column that may hold text or something else", () => {
    const output = emit(
      [field("status", text), field("payload", { kind: "unsupported", reason: "no type" })],
      { operations: ["list"] },
    );
    const loose = fileOf(output, "handlers.rs");

    expect(loose).toContain('const AS_JSON: &[&str] = &["payload"];');
    expect(loose).toContain("fn json_cell(value: Option<&Value>) -> String {");
    expect(loose).toContain("if AS_JSON.contains(column) {");
    // Held to the TypeScript output's cells by a test of its own, in the
    // module the others are in.
    expect(loose).toContain("fn writes_text_as_its_json_where_json_is_read() {");
    expect(loose.trimEnd().endsWith("}")).toBe(true);
    // And nowhere where every column holds one type.
    expect(fileOf(listOnly, "handlers.rs")).not.toContain("AS_JSON");
    // The app publishes the same columns, for a test that writes the cell it expects.
    expect(output.mount?.textAsJson).toEqual(["payload"]);
    expect(listOnly.mount?.textAsJson).toEqual([]);
    expect(fileOf(listOnly, "handlers.rs")).not.toContain("json_cell");
  });

  it("is nowhere in a resource that is not listed", () => {
    expect(fileOf(readOnly, "handlers.rs")).not.toContain("csv");
    expect(fileOf(readOnly, "routes.rs")).not.toContain("varied");
  });
});
