import type { Audited, Operation, Resource } from "@formationjs/resource";
import { cursorOrders, supports } from "@formationjs/resource";
import {
  FORWARDED_FOR_HEADER,
  GIVEN_TRACE_ID_HEADER,
  REQUEST_ID_HEADER,
} from "@formationjs/server-kit";

import type { AccessSource } from "./emit-access.js";
import { guards, sentOnce } from "./emit-access.js";
import { keepsReads, putsOnRecord } from "./emit-audit.js";
import {
  followNames,
  followRouteNote,
  followRoutes,
  followed,
  followedList,
} from "./emit-follow.js";
import { addressesOne, conditional, conflicts, refuses } from "./emit-handlers.js";
import { readsBody } from "./emit-model.js";
import type { AxumLogs } from "./logs.js";
import { DEFAULT_AXUM_LOGS, sayFailed } from "./logs.js";
import type { RustNames } from "./names.js";
import { rustString } from "./rust.js";

/**
 * A resource's HTTP surface, as an axum `Router` to nest wherever the
 * resource lives (`Router::new().nest("/orders", order_routes(repository))`).
 *
 * Like every API adapter, this is a binding and nothing more. What each
 * operation answers is decided by the handlers module; what is written here
 * is how axum hands over a request's parts and how an answer becomes axum's
 * response.
 *
 * Three things about axum decide the shape of the output, and each is there
 * so that a request is answered in the handlers' words and not in axum's.
 *
 * - **A body.** axum's `Json` extractor answers a body it cannot parse, one
 *   with no JSON content type and one over its own limit itself, each in its
 *   own text. So a route takes the request whole and reads the body here: up
 *   to the limit the handlers declare and no further, as UTF-8 whatever a
 *   header claims, then as JSON. Whatever is wrong with it is a value passed
 *   in the body's place.
 * - **A key.** axum's extractors for a path parameter (`Path`, and
 *   `RawPathParams` too, which decodes what it hands over) answer one that is
 *   not UTF-8 once decoded with a 400, and read `%zz` as the text `%zz`. So a
 *   key is taken from the path itself, as the segment it was sent as, and
 *   decoded here: one that cannot be decoded is handed over as it was sent,
 *   which is what the other bindings do with it.
 * - **An address.** A nested router is shown the path with its own prefix
 *   taken off, which is not an address a client can use. The `Location` of a
 *   created record is built from the path the request was sent to.
 *
 * A resource that changes records is also handed where each attempt is put on
 * record, and every route that changes one puts it there before it answers.
 * That is the routes' to do and not something to leave to whoever mounts
 * them, for the reason the TypeScript bindings give: a resource whose writes
 * go unrecorded looks exactly like one whose writes are recorded, until
 * somebody asks who changed what.
 *
 * A route that puts its request on record also finds out how it arrived
 * (`arrived_of`), hands that to what records it, and names the request in
 * its answer (`naming`). The handlers themselves are not handed it: they are
 * free functions that answer, and the one function that records is the one
 * with an entry to write it into. So what an operation takes is what it took,
 * and `handlers::recorded` gains one parameter.
 */

/**
 * How a request arrived, for a route that puts its request on record, and the
 * answer that names it.
 *
 * The address is asked for as an extension that may not be there
 * (`Option<Extension<ConnectInfo<SocketAddr>>>`), and not with axum's
 * `ConnectInfo` extractor. That one answers a request with no such extension
 * itself, with a 500: every test that asks the app in process would be
 * refused, and so would every request of a server somebody wrote without it.
 * An entry with no address in it is the honest record of both.
 *
 * Whoever serves the routes puts the extension there: axum's own
 * `into_make_service_with_connect_info::<SocketAddr>()`, or what a project's
 * `src/listen.rs` does as it accepts each connection.
 */
export const arriving: readonly string[] = [
  "/// How a request arrived, to go on record with what it is answered: the id",
  "/// this service gives it, the address it came from, and what its headers",
  "/// said of either (`Arrived`, where the handlers are).",
  "///",
  "/// The address is the one whatever serves these routes says the connection",
  "/// came from, as a `ConnectInfo<SocketAddr>` among the request's extensions,",
  "/// and never one a header names. Where it says nothing (a test that asks the",
  "/// app in process, a server that was not told to) the entry says nothing of",
  "/// where the request came from.",
  "///",
  "/// The id a header gave the request is read as every header here is: once,",
  "/// and as text (`sent_once`). The two that something in front adds to are",
  "/// handed on as the bytes that arrived, whatever they are, since a byte in",
  "/// what a caller sent must not cost the record what a proxy added beside it.",
  "/// `X-Forwarded-For` is every line of it, joined with commas in the order the",
  "/// lines arrived, which is what several lines of a list mean (RFC 9110,",
  "/// section 5.3): a proxy may add its address as a line of its own, after the",
  "/// caller's, and `Arrived::of` reads the list from its end. `X-Amzn-Trace-Id`",
  "/// is its one line, and two lines of it are none, since it is not known which",
  "/// a load balancer wrote: `Arrived::of` reads it from its start.",
  "fn arrived_of(headers: &HeaderMap, peer: Option<Extension<ConnectInfo<SocketAddr>>>) -> Arrived {",
  "let forwarded = headers",
  `.get_all(${rustString(FORWARDED_FOR_HEADER)})`,
  ".iter()",
  ".map(HeaderValue::as_bytes)",
  ".collect::<Vec<_>>()",
  ".join(&b',');",
  `let mut traced = headers.get_all(${rustString(GIVEN_TRACE_ID_HEADER)}).iter();`,
  "let traced = match (traced.next(), traced.next()) {",
  "(Some(value), None) => Some(value.as_bytes()),",
  "_ => None,",
  "};",
  "",
  "Arrived::of(",
  "&|name| sent_once(headers, name),",
  "&forwarded,",
  "traced,",
  "peer.map(|Extension(ConnectInfo(peer))| peer.ip()),",
  ")",
  "}",
  "",
  `/// The header an answer names its request in: \`${REQUEST_ID_HEADER}\`.`,
  `const REQUEST_ID: HeaderName = HeaderName::from_static(${rustString(REQUEST_ID_HEADER.toLowerCase())});`,
  "",
  "/// A response that names the request it answers, by the id that is on record",
  "/// for it, so a caller's report can be joined to the entry. Whatever the",
  "/// answer is: one that failed is the one somebody is most likely to ask about.",
  "fn naming(arrived: &Arrived, mut response: Response) -> Response {",
  "// An id made here is always fit to be a header's value. Were it ever not,",
  "// the answer would go out without one, and not fail for want of it.",
  "if let Ok(id) = HeaderValue::from_str(&arrived.request) {",
  "response.headers_mut().insert(REQUEST_ID, id);",
  "}",
  "",
  "response",
  "}",
  "",
];

const send = (
  resource: Resource,
  names: RustNames,
  guarded: boolean,
  logs: AxumLogs,
): readonly string[] => {
  const found = supports(resource, "read") || supports(resource, "update");

  return [
    "/// axum's response for an answer. Everything it says was decided in `handlers`.",
    `fn send(answer: Result<${names.answer}, ${names.storageError}>) -> Response {`,
    "let answer = match answer {",
    "Ok(answer) => answer,",
    "Err(error) => {",
    "// Storage failed. What went wrong is the operator's to read and not a",
    "// client's.",
    sayFailed(logs, `${resource.slug}: {error}`),
    "return StatusCode::INTERNAL_SERVER_ERROR.into_response();",
    "}",
    "};",
    "let status = StatusCode::from_u16(answer.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);",
    "",
    "match answer {",
    ...(supports(resource, "list")
      ? [
          `${names.answer}::Listed(page) => (status, Json(page)).into_response(),`,
          "// A list as a file: what to save it as, and how many records the list has in",
          "// all, which the file cannot say of itself.",
          `${names.answer}::Exported {`,
          "text,",
          "filename,",
          "total,",
          "..",
          "} => (",
          "status,",
          "[",
          `(header::CONTENT_TYPE, "text/csv; charset=utf-8".to_string()),`,
          `(header::CONTENT_DISPOSITION, format!("attachment; filename=\\"{filename}\\"")),`,
          "(TOTAL_COUNT, total.to_string()),",
          "],",
          "text,",
          ")",
          ".into_response(),",
        ]
      : []),
    ...(found
      ? [
          "// A record goes out with its version, for whoever means to write over it",
          "// to send back.",
          `${names.answer}::Found(record) => (`,
          "status,",
          "[(header::ETAG, handlers::version_of(&record))],",
          "Json(record),",
          ")",
          ".into_response(),",
        ]
      : []),
    ...(supports(resource, "create")
      ? [
          "// How many records a file of them stored: all of them.",
          `${names.answer}::Imported { created } => (status, Json(serde_json::json!({ "created": created }))).into_response(),`,
          "// Where the record now lives is added by the route that created it,",
          "// which is the one that knows what address it was asked at.",
          `${names.answer}::Created { record, .. } => (`,
          "status,",
          "[(header::ETAG, handlers::version_of(&record))],",
          "Json(record),",
          ")",
          ".into_response(),",
        ]
      : []),
    ...(supports(resource, "delete")
      ? [`${names.answer}::Removed => status.into_response(),`]
      : []),
    ...(guarded
      ? [
          "// A 401 says what to come back with (RFC 9110, 15.5.2). What that is was",
          "// decided by how the project identifies its callers.",
          `${names.answer}::Refused(problem @ ${names.problem}::Unauthenticated) => (`,
          "status,",
          "[(header::WWW_AUTHENTICATE, handlers::CHALLENGE)],",
          "Json(problem),",
          ")",
          ".into_response(),",
        ]
      : []),
    ...(refuses(resource, guarded)
      ? [`${names.answer}::Refused(problem) => (status, Json(problem)).into_response(),`]
      : []),
    "}",
    "}",
    "",
  ];
};

/**
 * The reading of `If-Match`. Every line of it, and not the one line that
 * other headers are read as (`sent_once`): a header sent twice and then
 * passed over would be a write held to a version going through held to none,
 * which is the one way this must not fail.
 */
const ifMatchOf: readonly string[] = [
  "/// The versions a write names as the ones it may go over: every `If-Match`",
  "/// line there is, as the one list they spell, or `None` where there is none.",
  "/// A line that is not text names no version, and so a write that sent one is",
  "/// held to a version the record cannot be.",
  "fn if_match_of(headers: &HeaderMap) -> Option<String> {",
  "let named: Vec<&str> = headers",
  ".get_all(header::IF_MATCH)",
  ".iter()",
  '.map(|line| line.to_str().unwrap_or(""))',
  ".collect();",
  "",
  "if named.is_empty() {",
  "None",
  "} else {",
  'Some(named.join(","))',
  "}",
  "}",
  "",
];

/**
 * How a read that did not reach a body's end is told apart, as the arms of a
 * `match` on what axum's own `Bytes` extractor refused it with: out of time,
 * over the limit, or neither.
 *
 * Every failure was once `TooLarge`, then every one but a timeout. But a body
 * also stops for reasons that are neither: the connection went, or what
 * arrived was not the chunks it said it was. The TypeScript bindings answer
 * that 400, as a body that is not what it should be, and these answered 413,
 * so that a file's `Malformed` was a value no route could hand over.
 *
 * Which failure was the limit is axum's to say and not this module's: it
 * knows the type the limit fails with (`http_body_util::LengthLimitError`),
 * which a generated crate does not list among what it depends on, and its
 * extractor says so in the rejection (`LengthLimitError`). So the body is
 * read by that extractor, with the limit the handlers declare put on the
 * request first (`DefaultBodyLimit::apply`), in place of `to_bytes`, whose
 * error does not say which it was. Both rejections are `non_exhaustive`, and
 * one axum adds later is a body that was not read: `unread`.
 */
const unreadArms = (timedOut: string, tooLarge: string, unread: string): readonly string[] => [
  `Err(error) if out_of_time(&error) => ${timedOut},`,
  `Err(BytesRejection::FailedToBufferBody(FailedToBufferBody::LengthLimitError(_))) => ${tooLarge},`,
  `Err(_) => ${unread},`,
];

/**
 * A file of records, read as a body is, to its own limit, and handed over as
 * the bytes it is: the handlers say where a file stops being UTF-8.
 */
const fileOf = (names: RustNames): readonly string[] => [
  "/// A request's body as the bytes of a file of records: read up to the limit",
  "/// the handlers declare for one and no further, and handed over unread, as a",
  "/// body is (`body_of`), and refused the same way: `TimedOut`, `TooLarge`, or",
  "/// `Malformed` for one that stopped arriving part way.",
  `async fn file_of(mut request: Request) -> ${names.file} {`,
  "DefaultBodyLimit::max(MAX_CSV_BYTES).apply(&mut request);",
  "",
  "match Bytes::from_request(request, &()).await {",
  `Ok(bytes) => ${names.file}::Bytes(bytes.to_vec()),`,
  ...unreadArms(`${names.file}::TimedOut`, `${names.file}::TooLarge`, `${names.file}::Malformed`),
  "}",
  "}",
  "",
];

/**
 * How a request's `Content-Type` is read, by both of the routes' readers of a
 * body: a record as JSON (`body_of`) and a file of records (a create).
 *
 * One line of it, or none. `HeaderMap::get` answers the first of several and
 * says nothing of the rest, so a body sent under `application/json` and then
 * `text/plain` was read as JSON, where every TypeScript route has answered
 * 415 since 0.8.0 (`contentTypeOf` in server-kit's `emit-body.ts`). The two
 * outputs are one API, and the reason is the same in both. Not `sent_once`,
 * which is written only into routes that ask who is calling or keep a record,
 * and which copies the text it answers.
 */
const contentTypeOf: readonly string[] = [
  "/// What a request says its body is: its `Content-Type`, where it has one line",
  "/// of it. `None` for a request with two such lines, whatever they say and",
  "/// even where they agree: asked for one, the headers answer the first and say",
  "/// nothing of the second, and whatever stood in front of this service may",
  "/// have gone by the last. One body, taken for two types. So two are none, as",
  "/// in the TypeScript output, and the body is not read. A line that is not",
  "/// plain text is none as well.",
  "fn content_type_of(headers: &HeaderMap) -> Option<&str> {",
  "let mut said = headers.get_all(header::CONTENT_TYPE).iter();",
  "",
  "match (said.next(), said.next()) {",
  "(Some(value), None) => value.to_str().ok(),",
  "_ => None,",
  "}",
  "}",
  "",
];

/**
 * What a reader of a JSON body is written for: the type it answers, the module
 * that declares that type and its limits, and what the doc comment says of
 * when the body is read, which is the caller's to know.
 */
type BodyReader = Readonly<{ body: string; from: string; read: readonly string[] }>;

/**
 * The functions that read a request's body as JSON: `body_of`, and the two it
 * asks. A resource's routes and the one route that answers GraphQL
 * (`emit-graph.ts`) read a body with the same lines, so that a request to
 * either is refused for the same thing, and a fix to one is a fix to both.
 */
export const jsonBodyOf = ({ body, from, read }: BodyReader): readonly string[] => [
  ...contentTypeOf,
  "/// A request body as the handlers take one: read up to the limit they declare",
  "/// and no further, as UTF-8 whatever a header claims of its letters, and",
  "/// parsed as JSON. Whatever is wrong with it is a value, and theirs to answer.",
  "///",
  `/// Only a body the request says is JSON (\`${from}::sends_json\`). Any other is`,
  "/// not read at all, and is `Unsupported`: asked first, before a byte of it is",
  "/// taken, so that a body a page of another site had a browser send, which",
  "/// cannot be called JSON, is never parsed. axum's own `Json` asks the same of",
  "/// a request, and answers one it refuses itself, in words of its own. What",
  "/// the request says is its one `Content-Type` line (`content_type_of`).",
  "///",
  ...read,
  "///",
  "/// A body that could not be read to its end is one of three things. Read past",
  "/// the time the request was given, which whatever serves these routes says",
  "/// with an error whose cause is a `std::io::Error` of kind `TimedOut`: that",
  "/// is `TimedOut`, and nothing else is. Longer than the limit, which axum's own",
  "/// reading of a body says with the rejection it has for it: `TooLarge`. And",
  "/// anything else that stopped the read (the connection went, or what arrived",
  "/// was not what it said it was) is a body that is not one: `Malformed`.",
  "///",
  "/// The limit is put on the request for axum's `Bytes` extractor to read by,",
  "/// in place of any the app has set for every route: this is the one the",
  `/// ${from === "handlers" ? "handlers declare" : `\`${from}\` module declares`}.`,
  `async fn body_of(mut request: Request) -> ${body} {`,
  `if !${from}::sends_json(content_type_of(request.headers())) {`,
  `return ${body}::Unsupported;`,
  "}",
  "",
  "DefaultBodyLimit::max(MAX_BODY_BYTES).apply(&mut request);",
  "",
  "let bytes = match Bytes::from_request(request, &()).await {",
  "Ok(bytes) => bytes,",
  ...unreadArms(
    `return ${body}::TimedOut`,
    `return ${body}::TooLarge`,
    `return ${body}::Malformed`,
  ),
  "};",
  "let text = String::from_utf8_lossy(&bytes);",
  "",
  "// A byte order mark is not part of the text it marks.",
  "serde_json::from_str(text.strip_prefix('\\u{FEFF}').unwrap_or(&text))",
  `.map_or(${body}::Malformed, ${body}::Json)`,
  "}",
  "",
  "/// Whether a read failed because the time was up: whether the error, or",
  "/// anything it says caused it, is a `std::io::Error` of kind `TimedOut`. The",
  "/// error a read fails with is wrapped once by each thing the body passed",
  "/// through, so the cause is looked for all the way down. Found with the",
  "/// standard library alone, so that what puts a clock on a body and these",
  "/// routes need no type in common.",
  "fn out_of_time(error: &(dyn std::error::Error + 'static)) -> bool {",
  "let mut cause = Some(error);",
  "",
  "while let Some(error) = cause {",
  "if error",
  ".downcast_ref::<std::io::Error>()",
  ".is_some_and(|error| error.kind() == std::io::ErrorKind::TimedOut)",
  "{",
  "return true;",
  "}",
  "",
  "cause = error.source();",
  "}",
  "",
  "false",
  "}",
  "",
];

/** A resource's: its handlers are handed the body still to be read. */
const bodyOf = (names: RustNames): readonly string[] =>
  jsonBodyOf({
    body: names.body,
    from: "handlers",
    read: [
      "/// Nothing is read until this is awaited, and a route does not await it: it",
      "/// hands the handlers the future, and they wait for it only after they have",
      "/// asked whether the caller may. A caller who may not is told so with what",
      "/// they sent left unread.",
    ],
  });

/**
 * What a list reads of a request beside its query, and what it says beside
 * its answer: the `Accept` a CSV is asked for by, and that the answer depends
 * on it.
 */
const listing: readonly string[] = [
  "/// The header a list answered as CSV says how many records the list has in.",
  'const TOTAL_COUNT: HeaderName = HeaderName::from_static("x-total-count");',
  "",
  "/// What a request's `Accept` header holds: every line of it, joined with",
  "/// commas, which is what several lines of a list mean (RFC 9110, section 5.3).",
  "/// `None` where none was sent, and where a line of it is not text: the",
  "/// TypeScript output reads such a header as none, and the two answer one",
  "/// request alike.",
  "fn accept_of(headers: &HeaderMap) -> Option<String> {",
  "let lines = headers",
  ".get_all(header::ACCEPT)",
  ".iter()",
  ".map(|line| line.to_str().ok())",
  ".collect::<Option<Vec<_>>>()?;",
  "",
  "if lines.is_empty() {",
  "None",
  "} else {",
  'Some(lines.join(","))',
  "}",
  "}",
  "",
  "/// A list's answer, saying that it depends on `Accept`: one address has two",
  "/// answers, JSON and CSV, and whatever keeps answers must keep them apart by it.",
  "/// Added as a line of its own, beside whatever the answer varies by already.",
  "fn varied(mut response: Response) -> Response {",
  "response",
  ".headers_mut()",
  '.append(header::VARY, HeaderValue::from_static("Accept"));',
  "",
  "response",
  "}",
  "",
];

const keyIn: readonly string[] = [
  "/// The key a path ends in, as the text a client meant: its last segment, with",
  "/// the percent-encoding undone. A segment that cannot be decoded is handed over",
  "/// as it was sent. Whether that names a record is the handlers' to say.",
  "fn key_in(uri: &Uri) -> String {",
  "let raw = uri.path().rsplit('/').next().unwrap_or_default();",
  "",
  "decoded(raw).unwrap_or_else(|| raw.to_string())",
  "}",
  "",
  "/// A path segment with its percent-encoding undone, or `None` when a `%` is",
  "/// not followed by two hex digits or the bytes it spells are not UTF-8.",
  "fn decoded(raw: &str) -> Option<String> {",
  "let mut bytes = raw.bytes();",
  "let mut text = Vec::with_capacity(raw.len());",
  "",
  "while let Some(byte) = bytes.next() {",
  "if byte == b'%' {",
  "let high = char::from(bytes.next()?).to_digit(16)?;",
  "let low = char::from(bytes.next()?).to_digit(16)?;",
  "",
  "text.push((high * 16 + low) as u8);",
  "} else {",
  "text.push(byte);",
  "}",
  "}",
  "",
  "String::from_utf8(text).ok()",
  "}",
  "",
];

/**
 * What a resource's routes hold beside the repository: where attempts go on
 * record, for one that changes records, and how to find out who is asking,
 * for one that asks.
 *
 * `reads` is whether a route that only reads puts itself on record as well,
 * which is the project's to say (`Audited`). It is never so where `records`
 * is not: with nowhere to put an entry there is nothing to put.
 */
type Holding = Readonly<{ records: boolean; guarded: boolean; reads: boolean }>;

const typeParameters = ({ records, guarded }: Holding): readonly string[] => [
  "R",
  ...(records ? ["A"] : []),
  ...(guarded ? ["I"] : []),
];

const turbofishOf = (holding: Holding): string => `::<${typeParameters(holding).join(", ")}>`;

/**
 * The state one route takes. Every route is handed all of it, and names only
 * what it uses: a route that changes nothing takes the audit and does not
 * name it.
 */
const stateOf = ({ records, guarded }: Holding, audits: boolean): string => {
  const parts = [
    "repository",
    ...(records ? [audits ? "audit" : "_"] : []),
    ...(guarded ? ["identify"] : []),
  ];
  const types = ["Arc<R>", ...(records ? ["A"] : []), ...(guarded ? ["I"] : [])];

  return parts.length === 1
    ? "State(repository): State<Arc<R>>,"
    : `State((${parts.join(", ")})): State<(${types.join(", ")})>,`;
};

/**
 * Who sent a request, for routes that ask. It is the routes that find out and
 * the handlers that decide what the answer means, as it is the routes that
 * read a body and the handlers that say whether it will do.
 */
const who = (resource: Resource, logs: AxumLogs): readonly string[] => [
  "/// Who sent a request, as whatever these routes were handed makes of its",
  "/// headers. `None` when that could not be found out, which is this server's",
  "/// failure and is answered as one: the reason is the operator's to read and",
  "/// not the caller's.",
  "async fn who<I: Identify>(identify: &I, headers: &HeaderMap) -> Option<Caller> {",
  "let named = |name: &str| sent_once(headers, name);",
  "",
  "match identify.identify(&named).await {",
  "Ok(caller) => Some(caller),",
  "Err(error) => {",
  sayFailed(logs, `${resource.slug}: {error}`),
  "None",
  "}",
  "}",
  "}",
  "",
];

/**
 * What a request whose sender could not be found out is answered with, in a
 * resource that puts requests on record: the 500 it always was, once the
 * request is on record, and naming it.
 *
 * Without it such a request was neither. `who` failed before any handler was
 * asked, so nothing was put on record and the answer named no request: with
 * the provider's keys out of reach, every attempt to change a record went by
 * unrecorded, which is when somebody most wants to know what was tried.
 */
const unidentified = (resource: Resource, logs: AxumLogs): readonly string[] => [
  "/// What a request whose sender could not be found out is answered with: a 500,",
  "/// once the request is on record, that names it as any other answer does. The",
  "/// entry says what was asked for and of which record, by nobody named.",
  "async fn unidentified<A: Audit>(",
  "audit: &A,",
  "operation: AuditOperation,",
  "key: Option<&str>,",
  "arrived: &Arrived,",
  ") -> Response {",
  "// An entry that could not be kept is said, as a failure of storage is. The",
  "// answer is the same 500 either way.",
  "if let Err(error) = handlers::unidentified(audit, operation, key, arrived).await {",
  sayFailed(logs, `${resource.slug}: {error}`),
  "}",
  "",
  "naming(arrived, StatusCode::INTERNAL_SERVER_ERROR.into_response())",
  "}",
  "",
];

const handlersFor = (
  names: RustNames,
  holding: Holding,
): Readonly<Record<Operation, readonly string[]>> => {
  const { records, guarded, reads } = holding;
  const generic = `<${[
    `R: ${names.repository}`,
    ...(records ? ["A: Audit"] : []),
    ...(guarded ? ["I: Identify"] : []),
  ].join(", ")}>`;
  const recordingState = stateOf(holding, true);
  // A route that only reads names the audit where its reads are kept, and
  // takes it unnamed where they are not.
  const state = reads ? recordingState : stateOf(holding, false);
  const headers = guarded ? ["headers: HeaderMap,"] : [];
  // What a route that is put on record takes beside: the headers, whether or
  // not it asks who is calling, and where the connection came from.
  const arriving = ["headers: HeaderMap,", "peer: Option<Extension<ConnectInfo<SocketAddr>>>,"];
  // Found out after the caller is, and before anything is asked of the
  // repository: it is made once, handed to what records, and then named in
  // the answer.
  const arrived = "let arrived = arrived_of(&headers, peer);";
  // Asked before the request is looked at any further. What the answer means
  // for the operation is the handler's to say, and it is the first thing the
  // handler says.
  const identifying = guarded
    ? [
        "let Some(caller) = who(&identify, &headers).await else {",
        "return StatusCode::INTERNAL_SERVER_ERROR.into_response();",
        "};",
      ]
    : [];
  // The same, in a route that is put on record: a caller that could not be
  // found out is then on record too, as what was tried and of which record,
  // and its answer names the request (`unidentified`). `key` is the record
  // the address names, as the route reads it, or `None`.
  const asking = (operation: string, key: string): readonly string[] =>
    guarded
      ? [
          "let Some(caller) = who(&identify, &headers).await else {",
          `return unidentified(&audit, AuditOperation::${operation}, ${key}, &arrived_of(&headers, peer)).await;`,
          "};",
        ]
      : [];
  const caller = guarded ? "&caller, " : "";

  return {
    list: [
      `async fn list${generic}(`,
      state,
      // The headers whatever else it does with them: `Accept` is read from them.
      ...(reads ? arriving : ["headers: HeaderMap,"]),
      "query: Result<Query<Vec<(String, String)>>, QueryRejection>,",
      ") -> Response {",
      ...(reads ? asking("List", "None") : identifying),
      ...(reads ? [arrived] : []),
      "// A query that cannot be read at all is read as none: a list has a default",
      "// for both of the parameters that page it. What was sent is handed over whole,",
      "// each parameter as often as it was given: which of them the list has is the",
      "// handlers' to say.",
      "let query = query.map(|Query(query)| query).unwrap_or_default();",
      "let accept = accept_of(&headers);",
      ...(reads
        ? [
            `let answer = handlers::list(${caller}&*repository, &query, accept.as_deref()).await;`,
            // A list names no record. How many it handed over is read off the
            // answer by what records it, and nothing else of what it answered
            // with: an entry holds nothing of what the records hold.
            `let answer = handlers::recorded(&audit, AuditOperation::List, ${caller}None, &arrived, answer).await;`,
            "",
            "varied(naming(&arrived, send(answer)))",
          ]
        : [
            "",
            `varied(send(handlers::list(${caller}&*repository, &query, accept.as_deref()).await))`,
          ]),
      "}",
      "",
    ],
    read: reads
      ? [
          `async fn read${generic}(${[state, ...arriving, "uri: Uri"].join(" ")}) -> Response {`,
          ...asking("Read", "Some(&key_in(&uri))"),
          arrived,
          "let key = key_in(&uri);",
          `let answer = handlers::read(${caller}&*repository, &key).await;`,
          `let answer = handlers::recorded(&audit, AuditOperation::Read, ${caller}Some(&key), &arrived, answer).await;`,
          "",
          "naming(&arrived, send(answer))",
          "}",
          "",
        ]
      : [
          `async fn read${generic}(${[state, ...headers, "uri: Uri"].join(" ")}) -> Response {`,
          ...identifying,
          ...(guarded ? [""] : []),
          `send(handlers::read(${caller}&*repository, &key_in(&uri)).await)`,
          "}",
          "",
        ],
    create: [
      `async fn create${generic}(`,
      recordingState,
      ...arriving,
      "OriginalUri(uri): OriginalUri,",
      "request: Request,",
      ") -> Response {",
      ...asking("Create", "None"),
      arrived,
      // The body is handed over unread: a future the handler waits for once it
      // knows the caller may go on, and never where it refuses first.
      // A body whose `Content-Type` is `text/csv` is a file of records, and any
      // other is a create's, which `body_of` reads as JSON where it says it is.
      "let answer = if handlers::sends_csv(content_type_of(&headers)) {",
      `handlers::create_from_csv(${caller}&*repository, file_of(request)).await`,
      "} else {",
      `handlers::create(${caller}&*repository, body_of(request)).await`,
      "};",
      `let answer = handlers::recorded(&audit, AuditOperation::Create, ${caller}None, &arrived, answer).await;`,
      "// The path the request was sent to is the path these routes are nested",
      "// under, as it was asked for and not as a pattern.",
      "let location = match &answer {",
      `Ok(${names.answer}::Created { location, .. }) => {`,
      "HeaderValue::from_str(&format!(\"{}/{location}\", uri.path().trim_end_matches('/'))).ok()",
      "}",
      "_ => None,",
      "};",
      "let mut response = send(answer);",
      "",
      "if let Some(location) = location {",
      "response.headers_mut().insert(header::LOCATION, location);",
      "}",
      "",
      "naming(&arrived, response)",
      "}",
      "",
    ],
    update: [
      `async fn update${generic}(`,
      recordingState,
      ...arriving,
      "request: Request,",
      ") -> Response {",
      ...asking("Update", "Some(&key_in(request.uri()))"),
      arrived,
      "let key = key_in(request.uri());",
      "let if_match = if_match_of(&headers);",
      "let body = body_of(request);",
      `let answer = handlers::update(${caller}&*repository, &key, body, if_match.as_deref()).await;`,
      `let answer = handlers::recorded(&audit, AuditOperation::Update, ${caller}Some(&key), &arrived, answer).await;`,
      "",
      "naming(&arrived, send(answer))",
      "}",
      "",
      `async fn revise${generic}(`,
      recordingState,
      ...arriving,
      "request: Request,",
      ") -> Response {",
      ...asking("Revise", "Some(&key_in(request.uri()))"),
      arrived,
      "let key = key_in(request.uri());",
      "let if_match = if_match_of(&headers);",
      "let body = body_of(request);",
      `let answer = handlers::revise(${caller}&*repository, &key, body, if_match.as_deref()).await;`,
      `let answer = handlers::recorded(&audit, AuditOperation::Revise, ${caller}Some(&key), &arrived, answer).await;`,
      "",
      "naming(&arrived, send(answer))",
      "}",
      "",
    ],
    delete: [
      `async fn remove${generic}(${[recordingState, ...arriving, "uri: Uri"].join(" ")}) -> Response {`,
      ...asking("Remove", "Some(&key_in(&uri))"),
      arrived,
      "let key = key_in(&uri);",
      "let if_match = if_match_of(&headers);",
      `let answer = handlers::remove(${caller}&*repository, &key, if_match.as_deref()).await;`,
      `let answer = handlers::recorded(&audit, AuditOperation::Remove, ${caller}Some(&key), &arrived, answer).await;`,
      "",
      "naming(&arrived, send(answer))",
      "}",
      "",
    ],
  };
};

/**
 * One line per route for the factory's doc comment. The path column is as
 * wide as the longer of the two paths, which depends on the resource's name.
 */
const routeSummary = (resource: Resource, key: string): Readonly<Record<Operation, string>> => {
  const one = `/{${key}}`;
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
    // mints the key, and may send one that is taken.
    create: conflicts(resource)
      ? `POST   ${collection}  create from a JSON body: 201 with a Location, 422 with issues, or 409; from a text/csv one, every record or none`
      : `POST   ${collection}  create from a JSON body: 201 with a Location, or 422 with issues; from a text/csv one, every record or none`,
    update: [
      `PUT    ${one}  replace from a JSON body: 200, 422 with issues, 404, or 412`,
      `/// PATCH  ${one}  replace the fields a JSON body names: 200, 422 with issues, 404, or 412`,
    ].join("\n"),
    delete: `DELETE ${one}  204, 404, or 412`,
  };
};

const METHODS: Readonly<Record<Operation, Readonly<{ method: string; handler: string }>>> = {
  list: { method: "get", handler: "list" },
  read: { method: "get", handler: "read" },
  create: { method: "post", handler: "create" },
  update: { method: "put", handler: "update" },
  delete: { method: "delete", handler: "remove" },
};

/** `.route(path, get(a::<R>).post(b::<R>))` for the operations that share a path, or nothing. */
const route = (
  resource: Resource,
  path: string,
  among: readonly Operation[],
  holding: Holding,
): readonly string[] => {
  const here = resource.operations.filter((operation) => among.includes(operation));
  const turbofish = turbofishOf(holding);

  return here.length === 0
    ? []
    : [
        `.route(${rustString(path)}, ${here
          .map((operation, index) => {
            const { method, handler } = METHODS[operation];

            // An update is two methods on the one path: a replace and a revise.
            return `${index === 0 ? "" : "."}${method}(${handler}${turbofish})${operation === "update" ? `.patch(revise${turbofish})` : ""}`;
          })
          .join("")})`,
      ];
};

export const emitRoutes = (
  resource: Resource,
  names: RustNames,
  access?: AccessSource,
  // How a route says why it answered 500: see `logs.ts`.
  logs: AxumLogs = DEFAULT_AXUM_LOGS,
  // What the project puts on record: its writes, or its reads as well. Left
  // out, its writes, and the module is the one written before there was a
  // choice, to the character.
  audited?: Audited,
  // Where `Following` is declared, for a resource with something over it that
  // declares it: a project's app module. Left out, the resource's handlers do.
  following?: string,
): string => {
  const reads = readsBody(resource);
  const creates = supports(resource, "create");
  const lists = supports(resource, "list");
  const key = names.keyParameter;
  const summary = routeSummary(resource, key);
  const records = putsOnRecord(resource, audited);
  const guarded = guards(access);
  const holding: Holding = { records, guarded, reads: records && keepsReads(audited) };
  const follows = followed(resource);
  // What the routes of a followed list are written by. `Following` is named by
  // its whole path where an app declares it, and taken from the handlers where
  // they do.
  const followedBy = {
    guarded,
    reads: holding.reads,
    logs,
    given: following === undefined ? "handlers::Following" : `${following}::Following`,
  };
  const plain = handlersFor(names, holding);
  const emitted = follows ? { ...plain, list: followedList(plain.list, names, followedBy) } : plain;
  const handed = [
    "repository",
    ...(records ? ["audit"] : []),
    ...(guarded ? ["identify"] : []),
    ...(follows ? ["following"] : []),
  ];
  // What the routes hold as their state: all of that but what following is given.
  const held = handed.filter((name) => name !== "following");
  // The first method on a path is a function of `axum::routing`; the rest
  // are methods of what it returns.
  const routing = [
    ...new Set(
      [
        resource.operations.find((operation) => operation === "list" || operation === "create"),
        resource.operations.find(
          (operation) => operation === "read" || operation === "update" || operation === "delete",
        ),
      ].flatMap((operation) => (operation === undefined ? [] : [METHODS[operation].method])),
    ),
  ].sort();
  const extract = [
    ...(records ? ["ConnectInfo"] : []),
    // What a body is read with: see `unreadArms`.
    ...(reads ? ["DefaultBodyLimit", "FromRequest"] : []),
    ...(creates ? ["OriginalUri"] : []),
    ...(lists ? ["Query"] : []),
    ...(reads ? ["Request"] : []),
    "State",
  ];

  // What axum refuses a body with, and a query: named so that which it was can
  // be read off it.
  const rejections = [
    ...(reads ? ["BytesRejection", "FailedToBufferBody"] : []),
    ...(lists ? ["QueryRejection"] : []),
  ];

  return [
    // Where a connection came from, for a route that puts its request on record.
    ...(records ? ["use std::net::SocketAddr;"] : []),
    "use std::sync::Arc;",
    "",
    ...(follows ? ["use axum::body::{Body, Bytes};"] : reads ? ["use axum::body::Bytes;"] : []),
    ...(rejections.length === 0
      ? []
      : [
          `use axum::extract::rejection::${rejections.length === 1 ? (rejections[0] ?? "") : `{${rejections.join(", ")}}`};`,
        ]),
    `use axum::extract::{${extract.join(", ")}};`,
    `use axum::http::{${[...(guarded || records || lists ? ["HeaderMap"] : []), ...(records || lists ? ["HeaderName"] : []), ...(creates || records || lists ? ["HeaderValue"] : []), ...(follows ? ["Method"] : []), "StatusCode", ...(addressesOne(resource) ? ["Uri"] : []), ...(creates || guarded || addressesOne(resource) || lists ? ["header"] : [])].join(", ")}};`,
    "use axum::response::{IntoResponse, Response};",
    `use axum::routing::${routing.length === 1 ? (routing[0] ?? "") : `{${routing.join(", ")}}`};`,
    `use axum::{${[...(records || follows ? ["Extension"] : []), "Json", "Router"].join(", ")}};`,
    "",
    `use super::handlers::{${["self", ...(records ? ["Arrived", "Audit", "AuditOperation"] : []), ...(guarded ? ["Caller", "Identify"] : []), ...(reads ? ["MAX_BODY_BYTES"] : []), ...(supports(resource, "create") ? ["MAX_CSV_BYTES"] : []), names.answer, ...(reads ? [names.body] : []), ...(supports(resource, "create") ? [names.file] : []), ...(guarded ? [names.problem] : []), ...(follows ? [followNames(names).answer, followNames(names).followers, followNames(names).next] : [])].join(", ")}};`,
    `use super::repository::{${names.repository}, ${names.storageError}};`,
    "",
    ...send(resource, names, guarded, logs),
    // A header is read for two things: to find out who is calling, and to put
    // on record what a request's headers said of where it came from.
    ...(guarded || records ? sentOnce : []),
    ...(guarded ? who(resource, logs) : []),
    ...(records ? arriving : []),
    ...(guarded && records ? unidentified(resource, logs) : []),
    ...(reads ? bodyOf(names) : []),
    ...(supports(resource, "create") ? fileOf(names) : []),
    ...(lists ? listing : []),
    ...(addressesOne(resource) ? keyIn : []),
    ...(conditional(resource) ? ifMatchOf : []),
    ...(follows ? followRoutes(resource, names, followedBy) : []),
    ...resource.operations.flatMap((operation) => emitted[operation]),
    `/// The ${names.noun} routes, to nest under the resource's own path:`,
    "///",
    // Marked as text: an indented or unmarked block in a doc comment is Rust
    // that `cargo test` compiles and runs.
    "/// ```text",
    `/// Router::new().nest("/${resource.slug}", ${names.routes}(${handed.join(", ")}))`,
    "///",
    ...resource.operations.map((operation) => `/// ${summary[operation]}`),
    "/// ```",
    "///",
    "/// What each one answers is decided in `handlers`, which has no axum in it.",
    "/// This module hands it a request's parts and sends back what it says.",
    ...(!records
      ? []
      : keepsReads(audited)
        ? [
            "///",
            "/// `audit` is where every request is put on record, one that only reads as",
            "/// much as one that changes a record: what was asked for, of which record,",
            "/// and what it was answered with. `ToOutput` writes each as a line of the",
            "/// process's output. `Unrecorded` keeps none, which is for a test and not",
            "/// for a server.",
          ]
        : [
            "///",
            "/// `audit` is where every attempt to change a record is put on record: what",
            "/// was tried, on which record, and what it was answered with. `ToOutput`",
            "/// writes each as a line of the process's output. `Unrecorded` keeps none,",
            "/// which is for a test and not for a server.",
          ]),
    ...(guarded
      ? [
          "///",
          "/// `identify` is how to find out who sent a request. Every route asks it,",
          "/// and the handlers say what the answer means: 401 for a caller it could not",
          "/// identify where the operation is not open to anyone, 403 for one it could",
          "/// who holds none of the roles the operation asks for.",
        ]
      : []),
    ...(follows ? followRouteNote : []),
    `pub fn ${names.routes}<${[`R: ${names.repository}`, ...(records ? ["A: Audit"] : []), ...(guarded ? ["I: Identify"] : [])].join(", ")}>(${["repository: R", ...(records ? ["audit: A"] : []), ...(guarded ? ["identify: I"] : []), ...(follows ? [`following: ${followedBy.given}`] : [])].join(", ")}) -> Router {`,
    "Router::new()",
    ...route(resource, "/", ["list", "create"], holding),
    ...route(resource, `/{${key}}`, ["read", "update", "delete"], holding),
    // Who follows the list is handed to its route beside the state, and not in it:
    // every other route takes the state as it always did.
    ...(follows ? [`.layer(Extension(${followNames(names).followers}::new(following)))`] : []),
    held.length === 1
      ? ".with_state(Arc::new(repository))"
      : `.with_state((Arc::new(repository), ${held.slice(1).join(", ")}))`,
    "}",
    "",
  ].join("\n");
};
