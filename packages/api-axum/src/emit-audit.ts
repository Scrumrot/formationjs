import type { Audited, Operation, Resource } from "@formationjs/resource";
import { isRead } from "@formationjs/resource";
import {
  ADDRESS_AT_LEAST,
  ADDRESS_AT_MOST,
  ADDRESS_MARKS,
  FORWARDED_FOR_KEPT,
  GIVEN_ID_AT_MOST,
  GIVEN_ID_MARKS,
  GIVEN_REQUEST_ID_HEADER,
  REQUEST_ID_HEADER,
  TRACE_FIELD_MARKS,
} from "@formationjs/server-kit";

import { rustString } from "./rust.js";

/**
 * What is put on record of an attempt to change a record, in Rust: the entry,
 * where entries go, and the two places they go when nobody says.
 *
 * It is the `AuditEntry` and `Audit` of the TypeScript output. There, every
 * handlers module declares the two for itself and the app declares them again,
 * and one value is all of them at once, because a TypeScript type is its
 * shape. A Rust type is its name. Declared once per resource, an entry for a
 * task and an entry for an order would be two types, and something that keeps
 * entries would have to be written once for each.
 *
 * So they are declared once, by whoever stands over the resources:
 *
 * - In a project that is its app module, which mounts every resource and is
 *   handed where entries go. Each resource's handlers take the types from
 *   there, and one thing keeps the entries of all of them.
 * - A resource generated on its own has no app to take them from, and a
 *   folder that did not compile until something outside it was written would
 *   not be a resource generated on its own. Its handlers declare them.
 *
 * The same text either way, which is why it is here and not in either
 * emitter. Whoever includes it brings into scope what it uses: `Future` and
 * `std::io::Write`, serde's `Serialize`, and `OffsetDateTime` and
 * `format_description` from `time`.
 *
 * With them is how a request arrived (`Arrived`): which request it was and
 * where it came from, which every entry says. It is the `Arrived` of the
 * TypeScript output, with the same parts under the same names, read from the
 * same headers and held to the same bounds, so that the line an entry is
 * written as is the same line whichever service wrote it. The server kit's
 * `emit-arrival.ts` says what is in it and why, and the bounds are taken from
 * there and not restated.
 *
 * Unlike the TypeScript output, what makes one (`Arrived::of`) is declared
 * here, once, and not in each resource's routes. It needs nothing of axum: it
 * is handed a way of reading a header, as `Identify` is, and an address. So
 * it can stand where the types do, and one function reads those headers for
 * every resource. It names `uuid` and `std::net` by their whole paths, and
 * brings nothing more into scope.
 */

/** Where the audit types are declared, when it is not the resource's own handlers. */
export type AuditSource = Readonly<{
  /** The module, as a path from the crate: `crate::app`. */
  from: string;
}>;

/** What a handler can be asked to do that changes a record, as an entry names it. */
type Attempt = "Create" | "Update" | "Revise" | "Remove";

/**
 * Exhaustive on purpose: a new operation has to say whether it changes a
 * record, or it would be one nothing puts on record.
 */
const ATTEMPTS: Readonly<Record<Operation, readonly Attempt[]>> = {
  list: [],
  read: [],
  create: ["Create"],
  update: ["Update", "Revise"],
  delete: ["Remove"],
};

/**
 * Whether anything the resource does changes a record. In a project that
 * keeps a record of its writes alone, one that does not has nothing to put on
 * record, and its routes take nowhere to put it.
 */
export const writes = (resource: Resource): boolean =>
  resource.operations.some((operation) => ATTEMPTS[operation].length > 0);

/** Whether a project's record holds what was only read, beside what was changed. */
export const keepsReads = (audited: Audited | undefined): boolean => audited === "reads-and-writes";

/**
 * Whether anything the resource does is put on record, and so whether its
 * routes take somewhere to put it: a write, or a read in a project that keeps
 * those too (`Audited`). The one question the handlers, the routes and the app
 * ask, so that none of them can answer it apart from the others: a router
 * that held an `audit` its handlers were never written to take does not
 * compile, and one that was not handed the `audit` its handlers want does
 * not either.
 */
export const putsOnRecord = (resource: Resource, audited?: Audited): boolean =>
  writes(resource) || (keepsReads(audited) && resource.operations.some(isRead));

/** Every name the declarations export, for a module that takes them from elsewhere. */
export const AUDIT_NAMES: readonly string[] = [
  "Arrived",
  "Audit",
  "AuditEntry",
  "AuditError",
  "AuditOperation",
  "Claimed",
  "ToOutput",
  "Unrecorded",
];

/**
 * How a request arrived, and what makes one. The comments on the fields are
 * the TypeScript type's, said of Rust.
 */
const arrived: readonly string[] = [
  "/// How a request arrived: which request it was, and where it came from. The",
  "/// routes make one for each request that is put on record, and it goes on",
  "/// record with what the request was answered.",
  "///",
  "/// Two kinds of thing are in it, and they are kept apart. `request` and `peer`",
  "/// are this service's own knowledge. `claimed` is what the request's headers",
  "/// said, which is the word of whoever wrote them: a proxy in front, where there",
  "/// is one that writes over what a caller sent, and otherwise the caller, who can",
  "/// write anything there. Nothing may decide anything from `claimed`: it is on",
  "/// record to be read beside a proxy's own log, and for nothing else.",
  "#[derive(Debug, Clone, PartialEq, Eq, Serialize)]",
  "pub struct Arrived {",
  "/// The id this service gave the request: a random UUID, made as the request",
  `/// arrived, and sent back as the \`${REQUEST_ID_HEADER}\` header of its answer. It is how`,
  "/// an entry is joined to the other lines about the same request, and to what",
  "/// a caller reports. It is unique and it is not a secret. It is never taken",
  "/// from a header: a caller who chose it could give two requests one id.",
  "pub request: String,",
  "/// The address at the other end of the connection, as the server itself has",
  "/// it and never as a header says. Behind a proxy that is the proxy's address.",
  "/// An IPv4 address that came in over IPv6 is written as the IPv4 address it",
  "/// is. `None` where whatever serves the routes did not say: it is read from",
  "/// `ConnectInfo<SocketAddr>` among the request's extensions, which a server",
  "/// puts there as it accepts a connection and a test that asks the app in",
  "/// process does not. No address is made up in its place.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub peer: Option<String>,",
  "/// What the request's own headers said. `None` where they said nothing that",
  "/// is kept.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub claimed: Option<Claimed>,",
  "}",
  "",
  "/// What a request's own headers said of where it came from and which request",
  "/// it was. Each part is there only where its header said what such a header",
  "/// should, and is left out otherwise. An id is read from a header that",
  "/// arrived exactly once, and `X-Forwarded-For` from every line of it. None is",
  "/// ever a reason to refuse a request, and nothing may decide anything from one.",
  "#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]",
  '#[serde(rename_all = "camelCase")]',
  "pub struct Claimed {",
  `/// The end of the request's \`X-Forwarded-For\`: the addresses it ends with, ${FORWARDED_FOR_KEPT} at`,
  "/// most, in the order they arrived and with `, ` between. Every line of it",
  "/// is read, in the order the lines arrived, as one list. A proxy adds the",
  "/// address it was reached from to the end, so the right-most is what the",
  "/// proxy nearest this service saw. Any to its left is only as good as the",
  "/// proxy that passed it on. With no proxy in front, all of it is the caller's",
  "/// own word.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub forwarded_for: Option<String>,",
  "/// `X-Request-Id` as it arrived: an id something in front gave the request,",
  `/// ${GIVEN_ID_AT_MOST} characters at most. Given, and not made here: \`request\` is this`,
  "/// service's.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub request_id: Option<String>,",
  "/// The start of the request's `X-Amzn-Trace-Id`: the fields it begins with,",
  `/// as many as fit in ${GIVEN_ID_AT_MOST} characters with \`;\` between, up to the first that`,
  `/// is not 1 or more letters, digits or \`${TRACE_FIELD_MARKS.split("").join(" ")}\`. An AWS load balancer`,
  "/// puts its own field first and keeps a caller's after it, so behind one what",
  "/// is kept begins with what it names the request by in its own log, whatever",
  "/// a caller added. With no load balancer in front, all of it is the caller's",
  "/// own word.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub trace_id: Option<String>,",
  "}",
  "",
  "/// The most addresses kept of an `X-Forwarded-For`, counted from its end. More",
  "/// proxies than stand between a caller and a service, and what bounds the line",
  "/// an entry is written on: five of the longest addresses there are, with `, `",
  "/// between, are 273 characters.",
  `const FORWARDED_FOR_KEPT: usize = ${FORWARDED_FOR_KEPT};`,
  "",
  "/// Whether one part of an `X-Forwarded-For`, with the spaces beside it gone,",
  `/// is an address: ${ADDRESS_AT_LEAST} to ${ADDRESS_AT_MOST} characters of hex digits, colons, dots and square`,
  "/// brackets. That is what an IPv4 or an IPv6 address is written in, and what",
  "/// one is written in with a port after it, as a proxy told to keep the",
  "/// caller's port writes it: `203.0.113.9:54321`, `[2001:db8::1]:54321`. Whether",
  "/// anybody has such an address is not asked. What is kept out is everything",
  "/// else: a quote, a word, a byte that is not plain text, whatever would read",
  "/// as more than an address to something that reads the line it is written on.",
  "fn an_address(part: &str) -> bool {",
  `(${ADDRESS_AT_LEAST}..=${ADDRESS_AT_MOST}).contains(&part.len())`,
  "&& part",
  ".bytes()",
  `.all(|byte| byte.is_ascii_hexdigit() || b${rustString(ADDRESS_MARKS)}.contains(&byte))`,
  "}",
  "",
  "/// What the end of an `X-Forwarded-For` says: the addresses it ends with, in",
  "/// the order they arrived, or nothing where it does not end with one.",
  "///",
  "/// Read from the right, because that is the end proxies write at. Each adds",
  "/// the address it was reached from after whatever arrived, so the right-most",
  "/// part is what the proxy nearest this service saw, and anything to its left is",
  "/// only as good as the proxy that passed it on. With no proxy in front, all of",
  "/// it is the caller's own word. So the parts are walked leftwards from the",
  "/// last: each that is an address is kept, until one is not or",
  "/// `FORWARDED_FOR_KEPT` are. One that ends with a comma ends with a part that",
  "/// is no address, and nothing of it is kept.",
  "///",
  "/// It is handed every line of the header as one list: the lines joined with a",
  "/// comma, in the order they arrived, which is what several lines of a list",
  "/// mean (RFC 9110, section 5.3). A proxy may add its address as a line of its",
  "/// own, after whatever arrived, and a caller's own line is then to the left",
  "/// of it like anything else a caller sends.",
  "///",
  "/// What is to the left of where that stops is never read. A caller can put",
  "/// anything there, and as much of it as the server takes, without changing",
  "/// what is kept of what a proxy wrote after it: a rule that asked the whole",
  "/// header to be addresses let a caller take a proxy's address off the record",
  "/// by sending something else ahead of it, and one that kept nothing of two",
  "/// lines let them do it by sending a line.",
  "///",
  "/// It is handed the header's bytes, and not text. Every header the routes",
  "/// read but this one and the trace id is read as text or not at all, and for",
  "/// each of those that is right: it either decides something or is one value",
  "/// that whatever sets it writes over. This one is a list that",
  "/// proxies add to, so what a caller sent and what a proxy added after it are",
  "/// one line, and refusing the line for a byte in the caller's part would",
  "/// throw away the proxy's. So a part that is not text, or not plain text, is",
  "/// a part that is no address, and the walk stops at it like at any other.",
  "///",
  "/// Less than one pass over a header the server has already bounded: hyper",
  "/// refuses a request whose head does not fit the 417,792 bytes its HTTP/1",
  "/// reader will buffer (8,192 + 100 * 4,096, in 1.13) before a route sees it.",
  "/// The parts are found from the end, one at a time, and no further left than",
  "/// the first that is not kept.",
  "fn nearest_addresses(value: &[u8]) -> Option<String> {",
  "let kept: Vec<&str> = value",
  ".rsplit(|byte| *byte == b',')",
  ".map_while(|part| {",
  "std::str::from_utf8(part)",
  ".ok()",
  ".map(|part| part.trim_matches(' '))",
  ".filter(|part| an_address(part))",
  "})",
  ".take(FORWARDED_FOR_KEPT)",
  ".collect();",
  "",
  "// Found last first, and written in the order they arrived.",
  `(!kept.is_empty()).then(|| kept.iter().rev().copied().collect::<Vec<_>>().join(", "))`,
  "}",
  "",
  `/// An id as something in front may have given a request one: 1 to ${GIVEN_ID_AT_MOST}`,
  `/// characters, each a letter, a digit or one of \`${GIVEN_ID_MARKS.split("").join(" ")}\`.`,
  "/// A UUID is that, and so is what an AWS load balancer writes. No space, no",
  "/// quote, no backslash, and nothing a reader of logs takes for the end of a",
  "/// field or of a line.",
  "fn given_id(value: &str) -> bool {",
  `(1..=${GIVEN_ID_AT_MOST}).contains(&value.len())`,
  "&& value",
  ".bytes()",
  `.all(|byte| byte.is_ascii_alphanumeric() || b${rustString(GIVEN_ID_MARKS)}.contains(&byte))`,
  "}",
  "",
  "/// Whether one field of an `X-Amzn-Trace-Id` may be kept: 1 or more letters,",
  `/// digits or \`${TRACE_FIELD_MARKS.split("").join(" ")}\`. The marks an id is written in, without the`,
  "/// semicolon that parts the fields.",
  "fn a_trace_field(field: &[u8]) -> bool {",
  "!field.is_empty()",
  "&& field",
  ".iter()",
  `.all(|byte| byte.is_ascii_alphanumeric() || b${rustString(TRACE_FIELD_MARKS)}.contains(byte))`,
  "}",
  "",
  "/// What the start of an `X-Amzn-Trace-Id` says: the fields it begins with,",
  `/// joined with \`;\`, as many as are ${GIVEN_ID_AT_MOST} characters or fewer together, or nothing`,
  "/// where its first field is not one that may be kept.",
  "///",
  "/// Read from the left, because that is where an AWS load balancer writes: it",
  "/// puts its own field ahead of whatever a caller sent, and keeps that after",
  "/// it. So the fields are kept from the first, until one is not of an id's",
  "/// shape (an empty one among them) or would take what is kept past its",
  "/// bound. Whatever a caller added after the balancer's field is then cut off",
  "/// where it stops fitting, and never costs the record the balancer's own: a",
  "/// rule that kept the header whole or not at all let a caller take the id the",
  "/// balancer wrote off the record by adding one long or odd field.",
  "///",
  "/// It is handed the header's bytes, for the reason `nearest_addresses` is: a",
  "/// byte in what a caller added must not cost the record what the balancer",
  "/// wrote ahead of it. A field that holds one is not of an id's shape, and the",
  "/// reading stops at it.",
  "///",
  `/// The fields are found from the left, one at a time, and no further than the`,
  `/// first that is not kept, in the first ${GIVEN_ID_AT_MOST + 1} bytes and no more. Nothing that could`,
  `/// be kept is lost by that: a field the cut runs through ends at byte ${GIVEN_ID_AT_MOST + 1}, and`,
  "/// kept would make what is kept that long at least, past the bound, so it",
  "/// never is. Every field before it ends before the cut, with a semicolon",
  "/// after it that is inside what was looked at, and so is whole.",
  "fn leading_fields(value: &[u8]) -> Option<String> {",
  `let end = value[..value.len().min(${GIVEN_ID_AT_MOST + 1})]`,
  ".split(|byte| *byte == b';')",
  ".map_while(|field| a_trace_field(field).then_some(field.len()))",
  "// How long what is kept is, with each field more: the fields are",
  "// contiguous from the start, with one `;` between each two.",
  ".scan(0, |end, length| {",
  "*end += length + 1;",
  "Some(*end - 1)",
  "})",
  `.take_while(|end| *end <= ${GIVEN_ID_AT_MOST})`,
  ".last()?;",
  "",
  "// Only letters, digits and marks are kept, so it is text.",
  "std::str::from_utf8(&value[..end]).ok().map(str::to_string)",
  "}",
  "",
  "impl Arrived {",
  "/// How a request arrived. `header` reads one of the request's headers, so",
  "/// that one sent twice is one not sent, `forwarded` is every line of the",
  "/// request's `X-Forwarded-For` as it arrived, joined with commas in the order",
  "/// they came (empty where it sent none), `traced` is its `X-Amzn-Trace-Id` as",
  "/// it arrived, where it arrived on exactly one line, and `peer` is the address",
  "/// at the other end of its connection, where whatever serves the routes said.",
  "///",
  "/// The id is made here and nowhere read: a random UUID, which is unique",
  "/// across every copy of this service and every restart with nothing to",
  "/// keep count of.",
  "///",
  "/// The id a header gave is held to its shape, and one that is not of it is",
  "/// left out. Of where the request is said to have come from the end is",
  "/// kept, where it ends with an address (`nearest_addresses`, which says why",
  "/// that header comes as bytes), and of the trace id the start, where it",
  "/// starts with a field of an id's shape (`leading_fields`). The request is",
  "/// answered as it would have been either way: nothing here refuses anything,",
  "/// and nothing reads what this returns but the record.",
  "pub fn of(header: &dyn Fn(&str) -> Option<String>, forwarded: &[u8], traced: Option<&[u8]>, peer: Option<std::net::IpAddr>) -> Self {",
  "let claimed = Claimed {",
  "forwarded_for: nearest_addresses(forwarded),",
  `request_id: header(${rustString(GIVEN_REQUEST_ID_HEADER)}).filter(|value| given_id(value)),`,
  "trace_id: traced.and_then(leading_fields),",
  "};",
  "",
  "Self {",
  "request: uuid::Uuid::new_v4().to_string(),",
  "// A server that listens on IPv6 and IPv4 at once is told an IPv4 caller's",
  "// address as an IPv6 one (`::ffff:192.0.2.7`). It is written as the IPv4",
  "// address it is, which is how a server on IPv4 alone would have had it.",
  "peer: peer.map(|peer| peer.to_canonical().to_string()),",
  "claimed: Some(claimed).filter(|claimed| *claimed != Claimed::default()),",
  "}",
  "}",
  "}",
  "",
];

/**
 * The declarations. `subject` is whose attempts they are of, as the comment
 * says it: "a task" in a resource's own handlers, "a record" in an app that
 * keeps the entries of every resource.
 *
 * `identified` is whether a `Caller` is declared beside these, which it is
 * in a project's app and is not in a resource generated on its own. An entry
 * then has a place for who tried, filled in by a resource that asks who is
 * calling and left empty by one whose every operation is open to anyone.
 *
 * `audited` is what the project puts on record. Where that is its reads as
 * well, an entry can say a list or a read was asked for, and the comments say
 * what the entries then are. Left out, it is the writes, and the text is the
 * text written before there was a choice, to the character.
 */
export const auditDeclarations = (
  subject: string,
  identified = false,
  audited?: Audited,
): readonly string[] => [
  ...arrived,
  keepsReads(audited)
    ? "/// What was asked for, as an entry names it."
    : "/// What was tried, as an entry names it.",
  "#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]",
  '#[serde(rename_all = "lowercase")]',
  "pub enum AuditOperation {",
  ...(keepsReads(audited)
    ? [
        "/// A page of records. It names no record: an entry says how many it handed",
        "/// over, and not which.",
        "List,",
        "/// One record, by its key.",
        "Read,",
      ]
    : []),
  "Create,",
  "/// A replace: every field, from the body.",
  "Update,",
  "/// The fields a body names, and no others.",
  "Revise,",
  "Remove,",
  "}",
  "",
  ...(keepsReads(audited)
    ? [
        `/// What is put on record of one request about ${subject}: what was asked for, of`,
        "/// which record, and what it was answered with. Every request has one: one",
        "/// that only reads as much as one that changes something, and those that were",
        "/// refused as much as those that were answered.",
        "///",
        '/// Reads are kept because formation.config.json says so (`"audit":',
        '/// "reads-and-writes"` under `"server"`). Most of what is kept is then reads,',
        "/// and every entry names who asked, so who may read the entries is as much",
        "/// to decide as who may read the records.",
      ]
    : [
        `/// What is put on record of one attempt to change ${subject}: what was tried, on`,
        "/// which record, and what it was answered with. Every attempt has one, those",
        "/// that were refused as much as those that changed something.",
      ]),
  "///",
  "/// It holds nothing of what a record holds. Entries are kept longer than the",
  "/// records they are about and read by more people, so what was written is",
  "/// looked up in the record, by the key the entry gives.",
  "///",
  "/// And it says how the request arrived (`Arrived`): the id this service gave it,",
  "/// the address it came from, and what its headers said of either. Those are",
  "/// addresses, which are personal data where the people are: who may read the",
  "/// entries is to be decided with that in mind.",
  "#[derive(Debug, Clone, PartialEq, Eq, Serialize)]",
  "pub struct AuditEntry {",
  "/// Which resource, by the name its routes are served under.",
  "pub resource: &'static str,",
  "pub operation: AuditOperation,",
  ...(keepsReads(audited)
    ? [
        "/// Which record: as the address named it, or as a create made it. `None`",
        "/// for a list, which names none, and for a create that made none.",
      ]
    : [
        "/// Which record: as the address named it, or as a create made it. `None`",
        "/// for a create that made none.",
      ]),
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub key: Option<String>,",
  ...(identified
    ? [
        keepsReads(audited)
          ? "/// Who asked, as the app identified them. `None` for a resource that asks"
          : "/// Who tried, as the app identified them. `None` for a resource that asks",
        "/// nobody who they are, because everything it does is open to anyone.",
        '#[serde(skip_serializing_if = "Option::is_none")]',
        "pub caller: Option<Caller>,",
      ]
    : []),
  ...(keepsReads(audited)
    ? [
        "/// What it was answered with. Something was changed for the 200, 201 and 204",
        "/// of an operation that changes a record, and for nothing else.",
      ]
    : [
        "/// What the attempt was answered with. Something was changed for 200, 201",
        "/// and 204, and for nothing else.",
      ]),
  "pub status: u16,",
  // Declared whatever the project keeps, where the TypeScript entry has it
  // only in a project that keeps its reads. An absent property is nothing to
  // a TypeScript value, and a missing field is a Rust literal that does not
  // compile: a project's tests are written once, build entries, and are
  // compiled again when the project's config says to keep reads.
  ...(keepsReads(audited)
    ? [
        "/// How many records were handed over: the length of the page a list was",
        "/// answered with. There for a list that was answered with one (200), and",
        "/// `None` for everything else. Which records, and what they hold, is not",
        "/// said.",
      ]
    : [
        "/// How many records a list handed over. Lists are not put on record here,",
        "/// so this is `None` in every entry. It is declared all the same: what",
        "/// builds an entry is then the same text whether or not reads are kept.",
      ]),
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub returned: Option<usize>,",
  "/// How many records a file of them stored: a create that took one in, and",
  "/// was answered 201. `None` for everything else. What they hold is not said.",
  '#[serde(skip_serializing_if = "Option::is_none")]',
  "pub created: Option<usize>,",
  "/// How the request arrived. Written out as its own parts, beside the",
  "/// entry's: an entry is one flat line but for what `claimed` holds.",
  "#[serde(flatten)]",
  "pub arrived: Arrived,",
  "}",
  "",
  "/// Why an entry could not be kept.",
  "pub type AuditError = Box<dyn std::error::Error + Send + Sync>;",
  "",
  ...(keepsReads(audited)
    ? [
        "/// Where entries go. It is waited for before the request is answered, so a",
        "/// request is on record by the time whoever made it hears what came of it.",
        "/// Should it fail, the request is answered as failed: a read is then told",
        "/// nothing of what it asked for, and what a write changed stays changed. An",
        "/// entry that must never be lost has to be written with the change itself,",
        "/// by the repository, and not after.",
      ]
    : [
        "/// Where entries go. It is waited for before the request is answered, so an",
        "/// attempt is on record by the time whoever made it hears what came of it.",
        "/// Should it fail, the request is answered as failed, although what it changed",
        "/// stays changed: an entry that must never be lost has to be written with the",
        "/// change itself, by the repository, and not after.",
      ]),
  "///",
  "/// `Clone`, because every resource's routes hold one. Something that keeps",
  "/// entries holds a handle on where it keeps them (a pool, an `Arc`), and a",
  "/// copy of it is another handle on the same place.",
  "pub trait Audit: Clone + Send + Sync + 'static {",
  "fn record(&self, entry: AuditEntry) -> impl Future<Output = Result<(), AuditError>> + Send;",
  "}",
  "",
  "/// Entries to the process's own output, a line of JSON each, with when.",
  '/// Whatever collects the process\'s output keeps them, and `"log": "audit"` is',
  "/// what tells them from everything else it prints.",
  "#[derive(Debug, Clone, Copy, Default)]",
  "pub struct ToOutput;",
  "",
  "/// An entry as the line it is written as.",
  "#[derive(Serialize)]",
  "struct AuditLine<'a> {",
  "log: &'static str,",
  "/// When, as ISO text in UTC, to the millisecond.",
  "at: String,",
  "#[serde(flatten)]",
  "entry: &'a AuditEntry,",
  "}",
  "",
  "impl Audit for ToOutput {",
  "async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {",
  "let at = OffsetDateTime::now_utc().format(format_description!(",
  '"[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"',
  "))?;",
  'let line = serde_json::to_string(&AuditLine { log: "audit", at, entry: &entry })?;',
  "",
  "// Written, and not printed: output that has gone away is an entry that was",
  "// not kept, which is an answer to give and not a reason to stop the process.",
  'writeln!(std::io::stdout().lock(), "{line}")?;',
  "",
  "Ok(())",
  "}",
  "}",
  "",
  "/// Entries to nowhere. For a test of what an operation answers, and not for a",
  "/// server.",
  "#[derive(Debug, Clone, Copy, Default)]",
  "pub struct Unrecorded;",
  "",
  "impl Audit for Unrecorded {",
  "async fn record(&self, _entry: AuditEntry) -> Result<(), AuditError> {",
  "Ok(())",
  "}",
  "}",
  "",
];
