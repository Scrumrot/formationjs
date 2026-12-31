import { ZOD_DATE, ZOD_DATE_TIME, article } from "@formationjs/core";
import type {
  Audited,
  ContainsField,
  FilterField,
  NewRecordPlace,
  Operation,
  RangeField,
  RangeKind,
  Resource,
  SortKind,
} from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CONTAINS,
  CONTAINS_MAX,
  CURSOR_MESSAGES,
  CURSOR_TEXT_MAX,
  FILTER_MESSAGES,
  LIST_PARAMETERS,
  RANGE_FROM,
  RANGE_TO,
  SORT_DESCENDING,
  SORT_MESSAGES,
  SORT_PARAMETER,
  fieldName,
  containsFields,
  cursorOrders,
  filterFields,
  holdsNull,
  inputFields,
  narrowsList,
  newRecordPlace,
  ownOrderFields,
  placeHeldFields,
  rangeFields,
  requiredInRecord,
  sortFields,
  supports,
} from "@formationjs/resource";
import {
  CSV_LIMIT,
  CSV_MEDIA_TYPE,
  DECIMAL_PATTERN,
  DEFAULT_LIMIT,
  JSON_MEDIA_TYPE,
  MAX_BODY_BYTES,
  MAX_LIMIT,
  csvColumns,
  csvFilename,
  csvSpelled,
  nounOf,
  unsupportedMessage,
} from "@formationjs/server-kit";

import type { AccessSource } from "./emit-access.js";
import { ACCESS_NAMES, grantSource, grantsOf, guards, mayName } from "./emit-access.js";
import type { AuditSource } from "./emit-audit.js";
import { AUDIT_NAMES, auditDeclarations, keepsReads, putsOnRecord } from "./emit-audit.js";
import { followHandlerTests, followHandlers, followNames, followed } from "./emit-follow.js";
import type { ModelPlan } from "./emit-model.js";
import { readsBody, refusesRequests } from "./emit-model.js";
import type { RustNames } from "./names.js";
import { referenceVariants } from "./names.js";
import { dangles, pinned, updateDangles } from "./references.js";
import { csvReading, fileTypes, importing, refusesImport, rowIssueStruct } from "./emit-import.js";
import { rustString } from "./rust.js";

/**
 * The handlers module: what each operation means over HTTP, with no web
 * framework in it.
 *
 * It is the module of the same name in the TypeScript output, in Rust: which
 * status answers a missing record, what a rejected body looks like, how a key
 * is read out of a URL, what a list does with a nonsense limit. An answer is
 * an enum, and a binding for a web framework turns it into that framework's
 * response and decides nothing.
 *
 * The numbers are the same numbers (a list of 50, at most 200; a body of at
 * most 100 kB; 64 levels of nesting). The first three are the TypeScript
 * emitter's own, taken from it, since a description of these routes states
 * them from there. The golden project holds the two outputs to each other, so
 * the fourth changed in one place and not the other is a failing test and
 * not a difference somebody finds in production.
 */

const MAX_DEPTH = 64;

/** Whether any operation addresses one record, and so reads a key out of the URL. */
export const addressesOne = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "delete");

/** Whether a create can find its key already taken: only where a client mints it. */
export const conflicts = (resource: Resource): boolean =>
  supports(resource, "create") && resource.key.mintedBy === "client";

/**
 * Whether a create has to look at the key before storing under it. A key the
 * client mints is the last segment of its record's address, and text or a
 * number can be something no address carries. A uuid cannot.
 */
const checksKey = (resource: Resource): boolean =>
  conflicts(resource) && resource.key.type !== "uuid";

/** The client's own fields a table holds in a `date` or `timestamptz` column. */
const storedDates = (resource: Resource, plan: ModelPlan): ModelPlan["input"] => {
  const dated = new Set(
    inputFields(resource)
      .filter((field) => field.shape.kind === "date" && field.shape.encoding === "iso-string")
      .map(fieldName),
  );

  return plan.input.filter((field) => dated.has(field.name));
};

/** Whether any operation has a failure to answer with. */
export const refuses = (resource: Resource, guarded = false): boolean =>
  guarded || refusesRequests(resource) || addressesOne(resource);

const problem = (resource: Resource, names: RustNames, guarded: boolean): readonly string[] =>
  !refuses(resource, guarded)
    ? []
    : [
        "/// What an answer that is not a success carries.",
        "#[derive(Debug, Clone, PartialEq, Serialize)]",
        `#[serde(tag = "error", rename_all = "snake_case")]`,
        `pub enum ${names.problem} {`,
        ...(guarded ? ["Unauthenticated,", "Forbidden,"] : []),
        ...(readsBody(resource)
          ? [
              "Malformed,",
              "TimedOut,",
              "TooLarge,",
              // The one refusal of a body that carries a sentence: see
              // `unsupportedMessage`, in the kit.
              "UnsupportedMediaType { message: &'static str },",
            ]
          : []),
        ...(refusesRequests(resource) ? [`Invalid { issues: Vec<${names.issue}> },`] : []),
        // A file of records: the row it stopped being one on, and its issues,
        // each with its row, the first of them and how many there were. Said
        // with the same words as the two above, which a client tells apart by
        // what comes with them.
        ...(supports(resource, "create")
          ? [
              `#[serde(rename = "malformed")]`,
              "MalformedFile { row: usize },",
              `#[serde(rename = "invalid")]`,
              `InvalidFile { issues: Vec<${names.rowIssue}>, total: usize },`,
            ]
          : []),
        ...(addressesOne(resource) ? ["NotFound,"] : []),
        ...(conflicts(resource) ? ["Conflict,"] : []),
        // Still there: something holds its key. What does is said, so that
        // whoever asked knows what to remove or point elsewhere first.
        ...(pinned(resource) ? [`Referenced { by: ${names.referrer} },`] : []),
        ...(conditional(resource) ? ["Changed,"] : []),
        "}",
        "",
      ];

/**
 * Whether a write can be held to a version of the record it writes over: a
 * replace, a revise and a delete can, and a create writes over nothing.
 */
export const conditional = (resource: Resource): boolean =>
  supports(resource, "update") || supports(resource, "delete");

/** Whether any answer carries one record, which is what has a version to say. */
export const answersRecord = (resource: Resource): boolean =>
  supports(resource, "read") || supports(resource, "update") || supports(resource, "create");

/**
 * A record's version, and the reading of `If-Match` against it.
 *
 * The version is a tag made of the record as it is answered, and held
 * nowhere: no column, nothing a repository has to keep, and a record written
 * by anything else (a migration, another service, somebody at a prompt) has
 * one all the same. It is FNV-1a over the record's JSON, which is a dozen
 * characters of arithmetic and no crate. It is not a secret and does not
 * have to resist anybody: a caller who makes one up has named a version the
 * record is not, and is told so.
 *
 * The tag is not the one a TypeScript server gives the same record, and need
 * not be. A version is handed back to the server that gave it.
 */
const versioning = (resource: Resource, names: RustNames): readonly string[] => [
  ...(answersRecord(resource) || conditional(resource)
    ? [
        `/// Which version ${article(names.noun)} ${names.noun} is: a tag that is the same exactly when the record is,`,
        "/// as an `ETag` writes one. A binding sends it with every record, and a caller",
        "/// sends it back as `If-Match` to write over that record and no other.",
        `pub fn version_of(record: &${names.record}) -> String {`,
        "// FNV-1a, 64 bits. A record that could not be written as JSON could not be",
        "// answered either, so the empty text it would be tagged as is never sent.",
        "let hash = serde_json::to_vec(record)",
        ".unwrap_or_default()",
        ".iter()",
        ".fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {",
        "(hash ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3)",
        "});",
        "",
        `format!("\\"{hash:016x}\\"")`,
        "}",
        "",
      ]
    : []),
  ...(conditional(resource)
    ? [
        "/// The tags of a list of them as HTTP writes one, each with its quotes and",
        "/// without the `W/` that marks one weak, or `None` where the text is no such",
        "/// list. Read tag by tag and never cut at commas: a comma inside a tag's",
        "/// quotes is part of the tag.",
        "fn tags(listed: &str) -> Option<Vec<&str>> {",
        "const BLANK: [char; 2] = [' ', '\\t'];",
        "let mut rest = listed;",
        "let mut found = Vec::new();",
        "",
        "loop {",
        "let tag = rest.trim_start_matches(BLANK);",
        `let tag = tag.strip_prefix("W/").unwrap_or(tag);`,
        "let end = tag.strip_prefix('\"')?.find('\"')? + 2;",
        "let after = tag[end..].trim_start_matches(BLANK);",
        "",
        "found.push(&tag[..end]);",
        "",
        "if after.is_empty() {",
        "return Some(found);",
        "}",
        "",
        "rest = after.strip_prefix(',')?;",
        "}",
        "}",
        "",
        "/// Whether a record is a version `If-Match` names. `*`, alone, is any record",
        "/// there is. Anything else is a list of tags, read as one or as nothing: cut",
        '/// at every comma, the one tag `"a,*,b"` held a `*` and wrote over a record',
        "/// it did not name. A tag marked weak (`W/`) is read as the tag it marks:",
        "/// something between a client and here may mark one, and it is still the",
        "/// version that was read. A header of anything but printable ASCII, spaces",
        "/// and tabs names nothing, as the TypeScript output reads one: `to_str` makes",
        '/// such a header "" before it is here, and this holds to that on its own.',
        `fn matches(if_match: &str, record: &${names.record}) -> bool {`,
        "if !if_match.bytes().all(|byte| byte == b'\\t' || (b' '..=b'~').contains(&byte)) {",
        "return false;",
        "}",
        "",
        "let version = version_of(record);",
        "",
        `if_match.trim_matches([' ', '\\t']) == "*"`,
        "|| tags(if_match).is_some_and(|tags| tags.iter().any(|tag| *tag == version))",
        "}",
        "",
      ]
    : []),
];

const answer = (resource: Resource, names: RustNames, guarded: boolean): readonly string[] => {
  const found = supports(resource, "read") || supports(resource, "update");

  return [
    "/// An HTTP answer, as data. A binding for a web framework turns this into that",
    "/// framework's response and decides nothing: not the status, not the body.",
    "///",
    "/// A record is held as it is, beside variants that hold next to nothing: an",
    "/// answer is made once per request and handed straight to a response, so a",
    "/// `Box` around the record would buy an allocation and save no copy.",
    "#[allow(clippy::large_enum_variant)]",
    "#[derive(Debug, Clone, PartialEq)]",
    `pub enum ${names.answer} {`,
    ...(supports(resource, "list")
      ? [
          "/// 200, with a page of records.",
          `Listed(${names.page}),`,
          "/// 200, with the list as CSV, for a request whose `Accept` asked for it.",
          "/// `text` is the file, `filename` what a browser saves it as (the",
          "/// `Content-Disposition`), `rows` how many records it holds, and `total` how",
          "/// many the list has as it was narrowed (the `X-Total-Count`), which the file",
          "/// cannot say of itself.",
          "Exported {",
          "text: String,",
          "filename: &'static str,",
          "rows: usize,",
          "total: usize,",
          "},",
        ]
      : []),
    ...(found ? ["/// 200, with the record.", `Found(${names.record}),`] : []),
    ...(supports(resource, "create")
      ? [
          "/// 201. `location` is the new record's key, as the last segment of its address.",
          `Created { record: ${names.record}, location: String },`,
          "/// 201, for a file of records: how many it stored, which is all of them.",
          "Imported { created: usize },",
        ]
      : []),
    ...(supports(resource, "delete") ? ["/// 204: done, with nothing to say.", "Removed,"] : []),
    ...(refuses(resource, guarded)
      ? ["/// Anything else: see `status`.", `Refused(${names.problem}),`]
      : []),
    "}",
    "",
    `impl ${names.answer} {`,
    "pub fn status(&self) -> u16 {",
    "match self {",
    ...(supports(resource, "list") || found
      ? [
          `${[
            ...(supports(resource, "list")
              ? [`${names.answer}::Listed(_)`, `${names.answer}::Exported { .. }`]
              : []),
            ...(found ? [`${names.answer}::Found(_)`] : []),
          ].join(" | ")} => 200,`,
        ]
      : []),
    ...(supports(resource, "create")
      ? [`${names.answer}::Created { .. } | ${names.answer}::Imported { .. } => 201,`]
      : []),
    ...(supports(resource, "delete") ? [`${names.answer}::Removed => 204,`] : []),
    ...(readsBody(resource)
      ? [
          supports(resource, "create")
            ? `${names.answer}::Refused(${names.problem}::Malformed | ${names.problem}::MalformedFile { .. }) => 400,`
            : `${names.answer}::Refused(${names.problem}::Malformed) => 400,`,
        ]
      : []),
    ...(guarded
      ? [
          `${names.answer}::Refused(${names.problem}::Unauthenticated) => 401,`,
          `${names.answer}::Refused(${names.problem}::Forbidden) => 403,`,
        ]
      : []),
    ...(addressesOne(resource)
      ? [`${names.answer}::Refused(${names.problem}::NotFound) => 404,`]
      : []),
    ...(readsBody(resource)
      ? [`${names.answer}::Refused(${names.problem}::TimedOut) => 408,`]
      : []),
    ...(conflicts(resource)
      ? [`${names.answer}::Refused(${names.problem}::Conflict) => 409,`]
      : []),
    ...(pinned(resource)
      ? [`${names.answer}::Refused(${names.problem}::Referenced { .. }) => 409,`]
      : []),
    ...(conditional(resource)
      ? [`${names.answer}::Refused(${names.problem}::Changed) => 412,`]
      : []),
    ...(readsBody(resource)
      ? [
          `${names.answer}::Refused(${names.problem}::TooLarge) => 413,`,
          `${names.answer}::Refused(${names.problem}::UnsupportedMediaType { .. }) => 415,`,
        ]
      : []),
    ...(refusesRequests(resource)
      ? [
          supports(resource, "create")
            ? `${names.answer}::Refused(${names.problem}::Invalid { .. } | ${names.problem}::InvalidFile { .. }) => 422,`
            : `${names.answer}::Refused(${names.problem}::Invalid { .. }) => 422,`,
        ]
      : []),
    "}",
    "}",
    "}",
    "",
  ];
};

/**
 * Whether a request says its body is JSON, for a binding to ask before it reads
 * one. `body` is the type it hands over in place of one it did not read. The
 * graph's module declares it as a resource's handlers do (`emit-graph.ts`).
 */
export const sendsJson = (body: string): readonly string[] => [
  "/// Whether a request's `Content-Type` says its body is JSON: whether its type is",
  `/// \`${JSON_MEDIA_TYPE}\`, in any case and whatever parameters follow it. A body is`,
  "/// read as JSON under that and under nothing else: not under no type at all, not",
  "/// under one that ends in `+json`, and not under the three a browser will send",
  "/// for a page of another site without asking the server first (`text/plain`,",
  "/// `application/x-www-form-urlencoded`, `multipart/form-data`). That is what",
  "/// this is for: a page of another site cannot have somebody's browser write",
  "/// here with what the browser holds for this address. The other thing that",
  "/// refuses such a write is where a request arrives (`src/cross_site.rs`, in a",
  "/// project).",
  "///",
  "/// A binding asks this before it reads a body, and hands over",
  `/// \`${body}::Unsupported\` in place of one it did not read.`,
  "pub fn sends_json(content_type: Option<&str>) -> bool {",
  "content_type.is_some_and(|value| {",
  "value.split(';').next().unwrap_or_default().trim_matches([' ', '\\t']).eq_ignore_ascii_case(",
  `${rustString(JSON_MEDIA_TYPE)},`,
  ")",
  "})",
  "}",
  "",
];

const body = (names: RustNames, both: boolean): readonly string[] => [
  "/// A request body, as a binding hands it over: the JSON it held, or what was",
  "/// wrong with it. A bad request is an ordinary value, so that it is answered",
  "/// here and in these words, whatever framework read it.",
  "///",
  "/// A handler is handed one still to be read, as a future, and waits for it",
  "/// only once nothing else about the request settles the answer. So a request",
  "/// refused for who sent it, or for a key that names no record, is answered",
  "/// without a byte of what came with it being read.",
  "#[derive(Debug, Clone, PartialEq)]",
  `pub enum ${names.body} {`,
  "Json(Value),",
  "/// The request did not say it was JSON (`sends_json`), and it was not read.",
  "Unsupported,",
  "/// It was not JSON.",
  "Malformed,",
  "/// It was more than `MAX_BODY_BYTES`.",
  "TooLarge,",
  "/// It had not all arrived when the time the request was given was up.",
  "/// Nothing was read of it, so nothing is known of what it would have said,",
  "/// and the request is answered as one that ran out of time (408) and put on",
  "/// record as that: it is what whoever sent it was told.",
  "TimedOut,",
  "}",
  "",
  "/// The most bytes a body may be (100 kB). A handler does not read a body",
  "/// itself and cannot count it, so the binding that reads it does, and stops",
  "/// reading there. The number is declared here, beside the answer, so that",
  "/// whatever binds these handlers refuses at the same size.",
  `pub const MAX_BODY_BYTES: usize = ${MAX_BODY_BYTES.toLocaleString("en-US").replace(/,/g, "_")};`,
  "",
  ...sendsJson(names.body),
  "/// What a body that was not read for what it was called is told (415).",
  `const NOT_SAID_JSON: &str = ${rustString(unsupportedMessage(both))};`,
  "",
];

const listing: readonly string[] = [
  `const DEFAULT_LIMIT: usize = ${DEFAULT_LIMIT};`,
  `const MAX_LIMIT: usize = ${MAX_LIMIT};`,
  "",
  "/// The largest whole number a query parameter is read as: 2^53 - 1.",
  "const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;",
  "",
  "/// A whole number from a query parameter, or the fallback when it is absent or",
  "/// not one. Read as generously as the TypeScript output reads it (`2.0`, `2e0`",
  "/// and `0x2` are all two), so that one URL means one page on either.",
  "fn whole_number(raw: Option<&str>, fallback: usize) -> usize {",
  "let raw = raw.map(str::trim).unwrap_or_default();",
  "let radix = match raw.get(..2).map(str::to_ascii_lowercase).as_deref() {",
  'Some("0x") => Some(16),',
  'Some("0o") => Some(8),',
  'Some("0b") => Some(2),',
  "_ => None,",
  "};",
  "let parsed = match radix {",
  "Some(radix) => raw",
  ".get(2..)",
  ".filter(|digits| digits.bytes().all(|digit| digit.is_ascii_alphanumeric()))",
  ".and_then(|digits| u64::from_str_radix(digits, radix).ok())",
  ".map(|parsed| parsed as f64),",
  "None => Some(raw)",
  ".filter(|raw| {",
  "raw.bytes()",
  ".all(|digit| digit.is_ascii_digit() || matches!(digit, b'.' | b'e' | b'E' | b'+' | b'-'))",
  "})",
  ".and_then(|raw| raw.parse::<f64>().ok()),",
  "};",
  "",
  "parsed",
  ".filter(|parsed| parsed.fract() == 0.0 && (0.0..=MAX_SAFE_INTEGER).contains(parsed))",
  ".map_or(fallback, |parsed| parsed as usize)",
  "}",
  "",
];

/**
 * What answers a list as CSV, in the words of the TypeScript output's own
 * (`csvHelpers` in `@formationjs/server-kit`): the same bytes for the same
 * records, which `examples/golden-rust` holds the two to.
 *
 * Two things are written here that the TypeScript output gets for nothing.
 * JavaScript writes a number one way, and serde_json another: `1.0` where
 * JavaScript writes `1`, `1e21` where it writes `1e+21`. A cell is written as
 * JavaScript writes it, a number inside a field's JSON too, so `json_text` is
 * a writer of JSON of its own, which leaves the rest (text, with its escapes,
 * and null, true and false) to serde_json, which writes those as JavaScript
 * does.
 */
const csvListing = (resource: Resource, names: RustNames): readonly string[] => {
  const spelled = csvSpelled(resource);

  return [
    "/// How many records a list answered as CSV holds when it is not told, and the",
    "/// most it will. Far past a page: a file of the records is asked for to have all",
    "/// of them, and one cut at 50 would look whole and not be. Bounded all the same,",
    "/// so that one request cannot have a table of any size written out at once. A",
    "/// list longer than this says so in `X-Total-Count`, and is had in parts with",
    "/// `offset`.",
    `const CSV_LIMIT: usize = ${CSV_LIMIT.toLocaleString("en-US").replace(/,/g, "_")};`,
    "",
    "/// The columns of the CSV: a record's fields, in the order its JSON has them.",
    `const COLUMNS: &[&str] = &[${csvColumns(resource).map(rustString).join(", ")}];`,
    "",
    ...(spelled.length === 0
      ? []
      : [
          "/// The columns that may hold text or something else, which a file taken in",
          "/// reads as JSON for that reason: text in one is written as its JSON, in",
          "/// quotes (`json_cell`), so that it is read back as the text it was.",
          `const AS_JSON: &[&str] = &[${spelled.map(rustString).join(", ")}];`,
          "",
        ]),
    "/// Whether a request's `Accept` header asks for the list as CSV: it names",
    `/// \`${CSV_MEDIA_TYPE}\`, in any case and whatever parameters it has, with a weight above`,
    "/// nothing, and does not weigh JSON more. A type with a wildcard in it is never",
    "/// a request for CSV: a client that has always been answered JSON goes on being",
    "/// answered JSON.",
    "///",
    "/// JSON's weight is what the header gives `application/json`, or failing that",
    "/// `application/*`, or failing that `*/*`: JSON is what anything else is",
    "/// answered with, so a wildcard speaks for it, the nearer one first. Named by",
    "/// none of them it weighs nothing. An entry with no weight weighs 1, one that",
    "/// states two weighs the less of them, and a type named twice weighs the most",
    "/// it was given.",
    "///",
    "/// The header is cut at the commas and semicolons that are outside quotes",
    "/// (`outside_quotes`), and one with a quote that is never closed is read as none.",
    "/// All of it as the TypeScript output reads it, to the letter: the two answer",
    "/// one request the same way.",
    "///",
    "/// `accept` is every line of the header, joined with commas, or `None` where",
    "/// none was sent or one was not text: such a header is read as none too.",
    "fn asks_for_csv(accept: Option<&str>) -> bool {",
    "let Some(entries) = accept.and_then(|accept| outside_quotes(accept, b',')) else {",
    "return false;",
    "};",
    "// Each entry as the type it names and its weight, in thousandths.",
    "let weighed: Vec<(String, u16)> = entries",
    ".iter()",
    ".filter(|entry| !entry.is_empty())",
    ".map(|entry| {",
    "let mut parts = outside_quotes(entry, b';')",
    ".unwrap_or_default()",
    ".into_iter()",
    ".map(|part| part.trim_matches([' ', '\\t']));",
    "let kind = parts.next().unwrap_or_default().to_ascii_lowercase();",
    "",
    "(kind, parts.filter_map(weight_of).min().unwrap_or(1000))",
    "})",
    ".collect();",
    "// The most a type was given, or nothing where no entry names it.",
    "let most = |kind: &str| {",
    "weighed",
    ".iter()",
    ".filter(|(named, _)| named == kind)",
    ".map(|(_, weight)| *weight)",
    ".max()",
    "};",
    `let csv = most(${rustString(CSV_MEDIA_TYPE)}).unwrap_or(0);`,
    'let json = most("application/json")',
    '.or_else(|| most("application/*"))',
    '.or_else(|| most("*/*"))',
    ".unwrap_or(0);",
    "",
    "csv > 0 && csv >= json",
    "}",
    "",
    "/// The pieces of a text between each `at` that is outside quotes, the empty ones",
    "/// too, or `None` where a quote is never closed: there is no telling where",
    "/// such a text's pieces end. In quotes a backslash takes the character after it",
    "/// with it, so a quote written after one does not close them. A parameter may",
    '/// hold a comma or a semicolon in quotes (`ext="a,b"`), and cut at every one the',
    "/// entry ended there, with a weight of nothing after it read as some other",
    "/// entry's. An empty piece is an entry of nothing, which the list leaves out,",
    "/// and the type of an entry that starts with a semicolon, which is none: left",
    "/// out, `;text/csv` was taken for CSV.",
    "fn outside_quotes(text: &str, at: u8) -> Option<Vec<&str>> {",
    "let mut pieces = Vec::new();",
    "let mut quoted = false;",
    "let mut escaped = false;",
    "let mut start = 0;",
    "",
    "for (index, byte) in text.bytes().enumerate() {",
    "if escaped {",
    "escaped = false;",
    "} else if quoted {",
    "escaped = byte == b'\\\\';",
    "quoted = byte != b'\"';",
    "} else if byte == b'\"' {",
    "quoted = true;",
    "} else if byte == at {",
    "pieces.push(&text[start..index]);",
    "start = index + 1;",
    "}",
    "}",
    "pieces.push(&text[start..]);",
    "",
    "(!quoted).then_some(pieces)",
    "}",
    "",
    "/// The weight a parameter of an entry in `Accept` states, in thousandths, so",
    "/// that nothing is compared as a fraction: `q=` and 0 or 1, with up to three",
    "/// decimals after a point, which for 1 are zeros, and `Q` as much as `q`.",
    "/// `None` for anything else, a weight written another way among it: such an",
    "/// entry weighs what one with no weight does.",
    "fn weight_of(parameter: &str) -> Option<u16> {",
    "let stated = parameter",
    '.strip_prefix("q=")',
    '.or_else(|| parameter.strip_prefix("Q="))?;',
    "let (whole, decimals) = stated.split_once('.').unwrap_or((stated, \"\"));",
    "let digits = decimals.len() <= 3 && decimals.bytes().all(|digit| digit.is_ascii_digit());",
    "",
    "match whole {",
    "\"1\" if digits && decimals.bytes().all(|digit| digit == b'0') => Some(1000),",
    '"0" if digits => format!("{decimals:0<3}").parse().ok(),',
    "_ => None,",
    "}",
    "}",
    "",
    "/// What a spreadsheet takes a cell for a formula by, where the cell starts with",
    "/// it: `=`, `+`, `-` and `@`, and a tab or a carriage return before one. Such a",
    "/// cell, made from text, has a `'` put before it and is quoted, so that a",
    "/// spreadsheet shows it and runs nothing: OWASP's defence against CSV",
    "/// injection, for a value somebody typed that a person who opens the file did",
    "/// not. A number or a true or false is never one, `-5` among them: it is",
    "/// written as it is.",
    "///",
    "/// Text that has quotes of its own before one of them is guarded as well,",
    "/// though no spreadsheet would run it. Whatever reads such a file back in as",
    "/// records takes one quote off text that starts so, and has what was written:",
    "/// left unguarded, `'=1` in the file would be read back as `=1`, whether it",
    "/// was written as that or as `'=1`.",
    "const FORMULA: [char; 6] = ['=', '+', '-', '@', '\\t', '\\r'];",
    "",
    "/// Text as a cell: guarded where it would be a formula, and quoted where it has",
    "/// to be to be read back as itself. That is text that holds a quote, a comma or",
    "/// a line break, that starts or ends with a space, which a reader may trim, and",
    "/// none at all, which would be read as nothing.",
    "fn text_cell(text: &str) -> String {",
    "let guarded = text.trim_start_matches('\\'').starts_with(FORMULA);",
    `let text = if guarded { format!("'{text}") } else { text.to_string() };`,
    "",
    "if guarded",
    "|| text.is_empty()",
    `|| text.contains(['"', ',', '\\r', '\\n'])`,
    "|| text.starts_with(' ')",
    "|| text.ends_with(' ')",
    "{",
    `format!("\\"{}\\"", text.replace('"', "\\"\\""))`,
    "} else {",
    "text",
    "}",
    "}",
    "",
    "/// A value as a cell, as the record's JSON holds it. Nothing (null, or no value",
    '/// at all) is an empty cell, and empty text is `""`, so the two are told apart.',
    "/// A number and a true or false are written as JavaScript writes them, unquoted.",
    "/// A list or an object is its JSON, as text.",
    "fn cell(value: Option<&Value>) -> String {",
    "match value {",
    "None | Some(Value::Null) => String::new(),",
    "Some(Value::Bool(value)) => value.to_string(),",
    "Some(Value::Number(number)) => number_text(number),",
    "Some(Value::String(text)) => text_cell(text),",
    "Some(value) => text_cell(&json_text(value)),",
    "}",
    "}",
    "",
    ...(spelled.length === 0
      ? []
      : [
          "/// A value as a cell of a column that is read back as JSON. Text is its JSON,",
          "/// in quotes: bare, `5` would come back a number and `open` would be refused.",
          "/// It starts with a quote, so no spreadsheet takes it for a formula and it has",
          "/// no guard put before it. Anything else is written as it is anywhere.",
          "fn json_cell(value: Option<&Value>) -> String {",
          "match value {",
          "Some(text @ Value::String(_)) => text_cell(&json_text(text)),",
          "value => cell(value),",
          "}",
          "}",
          "",
        ]),
    "/// A number as JavaScript writes one, which is how the TypeScript output's JSON",
    "/// writes it, so that a file is the same file whichever service wrote it. A",
    "/// whole number held as one is written as it is. One held as a fraction is",
    "/// written with the fewest digits that read back as it, as both languages",
    "/// write it, and without the `.0` serde_json would put after a whole one.",
    "/// From 10^21 up and under 10^-6 JavaScript writes the power of ten, with a",
    "/// sign before a positive one, and so does this. Nought is `0`, with no sign.",
    "fn number_text(number: &serde_json::Number) -> String {",
    "match number.as_f64() {",
    "Some(value) if number.is_f64() => {",
    "if value == 0.0 {",
    'return "0".to_string();',
    "}",
    "",
    "if (1e-6..1e21).contains(&value.abs()) {",
    "return value.to_string();",
    "}",
    "",
    'let written = format!("{value:e}");',
    "",
    "match written.split_once('e') {",
    `Some((digits, power)) if !power.starts_with('-') => format!("{digits}e+{power}"),`,
    "_ => written,",
    "}",
    "}",
    "_ => number.to_string(),",
    "}",
    "}",
    "",
    "/// A value's JSON, as JavaScript writes it: numbers by `number_text`, and the",
    "/// rest as serde_json writes it, which is as JavaScript does. It goes as deep",
    "/// as a record does, which is no deeper than a body may nest.",
    "fn json_text(value: &Value) -> String {",
    "match value {",
    "Value::Number(number) => number_text(number),",
    "Value::Array(items) => format!(",
    '"[{}]",',
    'items.iter().map(json_text).collect::<Vec<_>>().join(",")',
    "),",
    "Value::Object(fields) => format!(",
    '"{{{}}}",',
    "fields",
    ".iter()",
    '.map(|(name, value)| format!("{}:{}", Value::from(name.as_str()), json_text(value)))',
    ".collect::<Vec<_>>()",
    '.join(",")',
    "),",
    "value => value.to_string(),",
    "}",
    "}",
    "",
    "/// The records as CSV: a byte order mark, which is how a spreadsheet knows the",
    "/// file is UTF-8, then a row naming the columns, then a row for each record.",
    "/// Every row ends with CR LF, the last one too. Each record is read as its JSON,",
    "/// and each cell looked up in that by its column.",
    `fn csv_of(records: &[${names.record}]) -> String {`,
    'let header = COLUMNS.iter().copied().map(text_cell).collect::<Vec<_>>().join(",");',
    "let rows = records.iter().map(|record| {",
    "let written = serde_json::to_value(record).unwrap_or_default();",
    "",
    "COLUMNS",
    ".iter()",
    ...(spelled.length === 0
      ? [".map(|column| cell(written.get(column)))"]
      : [
          ".map(|column| {",
          "if AS_JSON.contains(column) {",
          "json_cell(written.get(column))",
          "} else {",
          "cell(written.get(column))",
          "}",
          "})",
        ]),
    ".collect::<Vec<_>>()",
    '.join(",")',
    "});",
    "",
    "std::iter::once(header)",
    ".chain(rows)",
    '.fold(String::from("\\u{FEFF}"), |mut text, row| {',
    "text.push_str(&row);",
    'text.push_str("\\r\\n");',
    "text",
    "})",
    "}",
    "",
  ];
};

// The parameters a list reads for itself, which are not asked of its filters:
// the three that page, and the one that says what order it is in.
const ownPattern = LIST_PARAMETERS.map((name) => rustString(name)).join(" | ");

/** The statements that read one parameter's text as its field's value. */
const narrowing = ({ name, kind }: FilterField, ident: string): readonly string[] => {
  // No `default` arm: a new kind of filter has to say how it is read from text.
  switch (kind) {
    case "text":
      return [`${rustString(name)} => filter.${ident} = Some(value.to_string()),`];
    case "boolean":
      return [
        `${rustString(name)} => match value {`,
        `"true" => filter.${ident} = Some(true),`,
        `"false" => filter.${ident} = Some(false),`,
        `_ => return Some(${rustString(FILTER_MESSAGES.boolean)}),`,
        "},",
      ];
    case "integer":
      return [
        `${rustString(name)} => match whole(value) {`,
        `Some(value) => filter.${ident} = Some(value),`,
        `None => return Some(${rustString(FILTER_MESSAGES.integer)}),`,
        "},",
      ];
    case "uuid":
      // Refused here where it is no uuid, which is before any repository is
      // asked: a database handed other text for a `uuid` column answers with
      // an error where it should find nothing.
      return [
        `${rustString(name)} => match uuid_of(value) {`,
        `Some(value) => filter.${ident} = Some(value),`,
        `None => return Some(${rustString(FILTER_MESSAGES.uuid)}),`,
        "},",
      ];
  }
};

/**
 * Whether these handlers write a cursor and read one back: whether the list
 * has an order that is read on from one (`cursorOrders`), which the
 * TypeScript handlers ask the same way. Where it has none, nothing that
 * makes or takes apart a cursor is written, and what is left is the few
 * lines that refuse `after`.
 */
const cursored = (resource: Resource): boolean =>
  supports(resource, "list") && cursorOrders(resource).kind !== "none";

/**
 * Whether the reading of a list's query reads a value of this kind out of
 * text: a cursor's, for a field a place holds or for its key, or for a uuid a
 * filter's. Asked by everything that declares what such a value is read
 * with, so that each is declared where something calls it and nowhere else.
 * A list with no cursor reads no place.
 */
const listReads = (resource: Resource, kind: SortKind): boolean =>
  supports(resource, "list") &&
  ((cursored(resource) &&
    (placeHeldFields(resource).some((field) => field.kind === kind) ||
      (kind === "uuid" && resource.key.type === "uuid"))) ||
    (kind === "uuid" && filterFields(resource).some((filter) => filter.kind === "uuid")));

/** A uuid out of text, where a list reads one: a filter's, or a cursor's. */
const uuidReading: readonly string[] = [
  "/// A uuid as text, or `None` for text that is none.",
  "///",
  "/// Lower case, whatever case it was spelled in. A uuid is a number, and a",
  "/// database compares the number and returns it in lower case, so that is the",
  "/// one spelling every repository is asked by.",
  "fn uuid_of(raw: &str) -> Option<String> {",
  "let is_uuid = raw.len() == 36",
  "&& raw.bytes().enumerate().all(|(at, byte)| match at {",
  "8 | 13 | 18 | 23 => byte == b'-',",
  "_ => byte.is_ascii_hexdigit(),",
  "});",
  "",
  "is_uuid.then(|| raw.to_ascii_lowercase())",
  "}",
  "",
];

/**
 * The function that reads an end of a range from text, and what a value it
 * cannot read is told. The functions are `rangeReading`'s, each emitted where
 * some range is of its kind.
 */
// Exhaustive on purpose: a new kind of range has to say how an end of one is read from text.
const BOUND_READERS: Readonly<Record<RangeKind, Readonly<{ reader: string; message: string }>>> = {
  // As a filter reads a whole number, by the same function: `quantity=7` and
  // `quantity.from=7` are one reading of `7`.
  integer: { reader: "whole", message: FILTER_MESSAGES.integer },
  number: { reader: "decimal", message: FILTER_MESSAGES.number },
  date: { reader: "day", message: FILTER_MESSAGES.day },
  instant: { reader: "instant", message: FILTER_MESSAGES.instant },
};

/**
 * The statements that read the text a field is asked to contain. It is the
 * text as it was sent, held to nothing a filter's text is not held to past
 * its length, which is counted in code points as the TypeScript handlers
 * count it.
 */
const searching = ({ parameter }: ContainsField, ident: string): readonly string[] => [
  `${rustString(parameter)} => {`,
  `if value.chars().count() > ${CONTAINS_MAX} {`,
  `return Some(${rustString(FILTER_MESSAGES.long)});`,
  "}",
  "",
  `contains.${ident} = Some(value.to_string());`,
  "}",
];

/** The statements that read the two ends of one range, each from its own parameter. */
const bounding = ({ kind, from, to }: RangeField, ident: string): readonly string[] =>
  [
    { parameter: from, end: "from" },
    { parameter: to, end: "to" },
  ].flatMap(({ parameter, end }) => [
    `${rustString(parameter)} => match ${BOUND_READERS[kind].reader}(value) {`,
    `Some(value) => ranges.${ident}.${end} = Some(value),`,
    `None => return Some(${rustString(BOUND_READERS[kind].message)}),`,
    "},",
  ]);

/** A pattern as a Rust raw string. None written here holds `"#`, which is what would end one early. */
const rawPattern = (source: string): string => `r#"${source}"#`;

/**
 * What the ends of a range are read with, for the kinds of range this list
 * has and no others: a function nothing calls is a warning, and a warning is
 * an error where this code is checked. A day and a point in time are read out
 * of a cursor by the same two functions, so each is also declared where a
 * place in this list holds one (`listReads`).
 *
 * The patterns are the TypeScript handlers' own, matched by the crate the
 * model matches a schema's patterns with (`regress`, which reads a pattern as
 * JavaScript does), over the text as it is: the two services take the same
 * text and refuse the same text, and nothing here restates what a day or a
 * number is in a second way that could come apart from the first.
 */
const rangeReading = (resource: Resource, ranges: readonly RangeField[]): readonly string[] => {
  const reads = (kind: RangeKind): boolean =>
    ranges.some((range) => range.kind === kind) ||
    ((kind === "date" || kind === "instant") && listReads(resource, kind));
  const pattern = (name: string, source: string): string =>
    `static ${name}: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(${rawPattern(source)}).ok());`;

  return [
    ...(reads("number") || reads("date") || reads("instant")
      ? [
          "/// Whether text is what a pattern says it is. A pattern that does not compile",
          "/// is held as nothing, and nothing is what it says.",
          "fn reads_as(pattern: &Option<Regex>, text: &str) -> bool {",
          "pattern",
          ".as_ref()",
          ".is_some_and(|pattern| pattern.find(text).is_some())",
          "}",
          "",
        ]
      : []),
    ...(reads("number")
      ? [
          "/// A number as a query spells one: digits, with a minus sign, a fraction or an",
          "/// exponent, or without.",
          pattern("DECIMAL_NUMBER", DECIMAL_PATTERN),
          "",
          "/// An end of a range of numbers, or `None` for text that is no number: anything",
          "/// the pattern does not take, and one past what a number is (`1e999`).",
          "fn decimal(raw: &str) -> Option<f64> {",
          "reads_as(&DECIMAL_NUMBER, raw)",
          ".then(|| raw.parse::<f64>().ok())",
          ".flatten()",
          ".filter(|value| value.is_finite())",
          "}",
          "",
        ]
      : []),
    ...(reads("date")
      ? [
          "/// A day a calendar has, as `YYYY-MM-DD`: the 30th of February is not one. It is",
          "/// the pattern a record's own days are validated by.",
          pattern("ISO_DAY", ZOD_DATE),
          "",
          "/// An end of a range of days, or `None` for text that is no day.",
          "///",
          "/// Nor is one in the year 0000. ISO text can spell that year and no calendar a",
          "/// database keeps has it, so no record holds such a day, and a database asked",
          "/// about one answers with an error where it should find nothing.",
          "fn day(raw: &str) -> Option<String> {",
          '(reads_as(&ISO_DAY, raw) && !raw.starts_with("0000-")).then(|| raw.to_string())',
          "}",
          "",
        ]
      : []),
    ...(reads("instant")
      ? [
          "/// A point in time as ISO text in UTC: a day a calendar has, a time to the",
          "/// second or finer, and `Z`. It is the pattern a record's own date-times are",
          "/// validated by.",
          pattern("ISO_INSTANT", ZOD_DATE_TIME),
          "",
          "/// An end of a range of points in time, or `None` for text that is none, the",
          "/// year 0000 included: no calendar a database keeps has it.",
          "///",
          "/// To the millisecond, in the one spelling a record holds a point in time in,",
          "/// and read as a record's own is when it is stored: rounded to the",
          "/// microsecond, which is what a database keeps, and then cut to the",
          "/// millisecond, which is what a record shows. So a record is in the range",
          "/// written with the very text it was sent as. Cut at the third digit instead,",
          "/// `.1239995` would be an end at `.123` for a record held at `.124`.",
          "///",
          "/// Rounded through a double, as a database rounds: `.1259995` is a little",
          "/// under the half there, and is `.125` to all of them. Read here, and not by",
          "/// each repository, so that every one of them is asked the same instant.",
          "fn instant(raw: &str) -> Option<String> {",
          'if !reads_as(&ISO_INSTANT, raw) || raw.starts_with("0000-") {',
          "return None;",
          "}",
          "",
          "// The pattern leaves only ASCII, the seconds ending at the 19th byte, and",
          "// after them `Z` alone or a point, digits and `Z`.",
          "let seconds = raw.get(..19)?;",
          "let fraction = raw.get(20..raw.len() - 1).unwrap_or_default();",
          'let micros = format!("0.{fraction}0")',
          ".parse::<f64>()",
          ".map_or(0.0, |part| (part * 1_000_000.0).round());",
          "let millis = (micros / 1000.0).floor();",
          "",
          "Some(if millis < 1000.0 {",
          'format!("{seconds}.{millis:03}Z")',
          "} else {",
          "// Rounded up into the next second, which only a calendar can name.",
          "// Out of the year 9999 there is none to name in a spelling every",
          "// repository reads, and the end stays at that year's last millisecond.",
          'OffsetDateTime::parse(&format!("{seconds}Z"), &Rfc3339)',
          ".ok()",
          ".and_then(|whole| whole.checked_add(Duration::SECOND))",
          ".and_then(|next| next.format(&Rfc3339).ok())",
          '.and_then(|next| next.get(..19).map(|next| format!("{next}.000Z")))',
          '.unwrap_or_else(|| format!("{seconds}.999Z"))',
          "})",
          "}",
          "",
        ]
      : []),
  ];
};

/** The parameters a query was sent with, each once, the ones a list reads for itself apart. */
const asked: readonly string[] = [
  "let mut asked: Vec<&str> = Vec::new();",
  "",
  "for (name, _) in query {",
  `if !matches!(name.as_str(), ${ownPattern}) && !asked.contains(&name.as_str()) {`,
  "asked.push(name);",
  "}",
  "}",
  "",
];

/**
 * Reading what order a list was asked for.
 *
 * `sort` is read like a filter and not like `limit`: one that makes no sense
 * is refused, where a limit that makes none falls back to its default. A list
 * in an order nobody asked for looks exactly like an answer, as a list that
 * was not narrowed does.
 *
 * The field's name is looked for among the list's own (the repository's enum
 * of them, which hands each one's name back) and nowhere else. There is no
 * second list of names here to fall out of step with it.
 *
 * What is wrong is the `Err`, as one issue: a `sort` has one thing wrong
 * with it or nothing. Given twice is said before what it was given as, which
 * is the order a filter is asked in.
 */
const sorting = (names: RustNames): readonly string[] => [
  "/// The order a list's query asks for: none, one of this list's, or what is wrong",
  `/// with the asking. \`${SORT_PARAMETER}\` names one field, with a \`${SORT_DESCENDING}\` before it for the largest`,
  "/// first. One that names anything else is refused and not passed over: a list in",
  "/// an order nobody asked for looks exactly like an answer.",
  `fn sort_of(query: &[(String, String)]) -> Result<Option<${names.sort}>, ${names.issue}> {`,
  "let mut values = query",
  ".iter()",
  `.filter(|(name, _)| name == ${rustString(SORT_PARAMETER)})`,
  ".map(|(_, value)| value.as_str());",
  "let Some(value) = values.next() else {",
  "return Ok(None);",
  "};",
  `let refused = |message: &str| ${names.issue} {`,
  `path: ${rustString(SORT_PARAMETER)}.to_string(),`,
  "message: message.to_string(),",
  "};",
  "",
  "if values.next().is_some() {",
  `return Err(refused(${rustString(FILTER_MESSAGES.repeated)}));`,
  "}",
  "",
  `let named = |name: &str| ${names.sortBy}::ALL.into_iter().find(|by| by.name() == name);`,
  "",
  "// As it is spelled, and then without the sign. A field's own name may start",
  "// with the sign, and where one does no field has the rest of it for a name,",
  "// so at most one of the two finds a field.",
  "named(value)",
  `.map(|by| ${names.sort} { by, descending: false })`,
  ".or_else(|| {",
  "value",
  `.strip_prefix(${rustString(SORT_DESCENDING)})`,
  ".and_then(named)",
  `.map(|by| ${names.sort} { by, descending: true })`,
  "})",
  ".map(Some)",
  `.ok_or_else(|| refused(${rustString(SORT_MESSAGES.unknown)}))`,
  "}",
  "",
];

/**
 * How what a cursor holds for one field is read as the record's own value: an
 * expression over `value`, the JSON the cursor held, that is the value as
 * JSON or `None` for anything no record holds there.
 *
 * The readings are the TypeScript handlers' (`placedReader` in
 * `@formationjs/server-kit`), kind for kind: a cursor one set of routes
 * refuses, the other refuses.
 */
// Exhaustive on purpose: a new kind of sort has to say how a place's value is read.
const PLACED_READERS: Readonly<Record<SortKind, string>> = {
  // No column holds U+0000. Half a surrogate pair is never in a Rust string:
  // the reader of the cursor's JSON has refused it by then.
  text: "value.as_str().filter(|text| !text.contains('\\0')).map(Value::from)",
  uuid: "value.as_str().and_then(uuid_of).map(Value::from)",
  // JSON holds no number that is not finite.
  number: "value.is_number().then(|| value.clone())",
  boolean: "value.is_boolean().then(|| value.clone())",
  date: "value.as_str().and_then(day).map(Value::from)",
  instant: "value.as_str().and_then(instant).map(Value::from)",
};

/** How a cursor's key is read as the record's own, likewise, as the key's own type. */
// Exhaustive on purpose: a new kind of key has to say how a cursor's is read.
const PLACED_KEYS: Readonly<Record<Resource["key"]["type"], string>> = {
  uuid: "value.as_str().and_then(uuid_of)",
  // A whole number a JSON number holds exactly, as the TypeScript handlers
  // read one: `7.0` is seven to both.
  integer:
    "value.as_f64().filter(|number| number.fract() == 0.0 && number.abs() <= MAX_SAFE_INTEGER).map(|number| number as i64)",
  string: "value.as_str().filter(|text| !text.contains('\\0')).map(str::to_string)",
};

/**
 * How the comment on `after_of` ends its sentence about a record made while
 * a list is read, in the list's own order: the TypeScript handlers' words
 * (`NEW_RECORD_NOTES` in `@formationjs/server-kit`, which says why there are
 * three), by where such a record lands (`newRecordPlace`).
 */
const NEW_RECORD_NOTES: Readonly<Record<NewRecordPlace, readonly string[]>> = {
  last: [
    "/// a new record is usually after the place reached and not always, since two",
    "/// made in one millisecond are in the order of their keys and a database stamps",
    "/// a record when its transaction began.",
  ],
  inItsDay: [
    "/// a new record is anywhere among those of its day. That order goes by the day",
    "/// a record was made and then by its key, and nothing makes a new record's key",
    "/// the largest. So this list is watched for new records by reading it again,",
    "/// and not by reading on from a place that was kept.",
  ],
  anywhere: [
    "/// a new record lands anywhere. That order is the key alone, since no record",
    "/// here is stamped with when it was made, and nothing makes a new record's key",
    "/// the largest. So this list is watched for new records by reading it again,",
    "/// and not by reading on from a place that was kept.",
  ],
};

/**
 * How many records a list with a cursor asks its repository for: one more
 * than the page wherever the page can say a `next`, and the page alone
 * wherever it cannot, as the TypeScript handlers ask (`limitAsked` there).
 */
const limitAsked = (resource: Resource): readonly string[] =>
  cursorOrders(resource).kind === "some"
    ? [
        "// One more than the page, where the page is JSON and in an order that has a",
        "// cursor: asked for and not shown. That it came back is how a page knows a",
        "// record follows it, and so that it has a `next` to answer. A file has",
        "// nowhere to say one, and a page in an order with no cursor says none, so",
        "// each asks for itself and no more.",
        "limit: if csv || offset_only(sort) { limit } else { limit + 1 },",
      ]
    : [
        "// One more than the page, where the page is JSON: asked for and not shown.",
        "// That it came back is how a page knows a record follows it, and so that it",
        "// has a `next` to answer. A file has nowhere to say one, and asks for itself.",
        "limit: if csv { limit } else { limit + 1 },",
      ];

/**
 * Writing a cursor and reading one back: where a list is read on from. The
 * layout is the TypeScript handlers' (`cursorHelpers` in
 * `@formationjs/server-kit`, which says why it is what it is): the order a
 * cursor was made under, the key of the record a page ended at, and what that
 * record holds in each field the order reads before the key
 * (`placeFields`), as a JSON list in hexadecimal.
 */
const cursoring = (resource: Resource, names: RustNames): readonly string[] => {
  const key = rustString(resource.key.name);
  const own = ownOrderFields(resource).map(({ name }) => rustString(name));
  const held = placeHeldFields(resource);
  // Where the key is one of the fields a list can be sorted by, a sort by it
  // reads nothing before the key.
  const byKey = sortFields(resource).some(({ name }) => name === resource.key.name);
  // Which orders a cursor is made for, which is the model's to say
  // (`cursorOrders`), so that these routes and the TypeScript ones offer a
  // cursor for the same orders. Most resources have one in every order, and
  // then nothing below asks.
  const orders = cursorOrders(resource);
  const byOffset =
    orders.kind === "some" ? orders.byOffset.map(({ name }) => rustString(name)) : [];
  const refused = (message: string): string => `return Err(refused(${rustString(message)}));`;

  // No order has a cursor: the key is text the schema holds to no length a
  // cursor has room for, and every cursor holds the key. So none is written,
  // none is read, and all that is left of reading on is saying so.
  if (orders.kind === "none") {
    return [
      `/// What is wrong with a query that asks to be read on from a cursor (\`${AFTER_PARAMETER}\`),`,
      "/// which is that it asks: this list has no cursor, in any order. A cursor holds",
      "/// the key of the record a page ended at, all of it, and comes back in a URL.",
      `/// The key here is text with no maximum length, or one over ${CURSOR_TEXT_MAX} characters,`,
      "/// so a `next` could be longer than a request's head may be, which a server",
      "/// refuses before any route runs. So no page says a `next`, whether or not a",
      "/// record follows it, and the list is read on by `offset`, as far as `total`.",
      "///",
      "/// Refused, and not passed over: a list from the start looks exactly like the",
      "/// page that was asked for. And in the words every order with no cursor is",
      "/// refused in, by every generator's routes: given twice, given with an",
      "/// `offset`, and then that this list is read on by `offset`.",
      `fn after_of(query: &[(String, String)]) -> Option<${names.issue}> {`,
      "let given = query",
      ".iter()",
      `.filter(|(name, _)| name == ${rustString(AFTER_PARAMETER)})`,
      ".count();",
      "let message = match given {",
      "0 => None,",
      '1 if first(query, "offset").is_some() => {',
      `Some(${rustString(CURSOR_MESSAGES.offset)})`,
      "}",
      `1 => Some(${rustString(CURSOR_MESSAGES.byOffset)}),`,
      `_ => Some(${rustString(FILTER_MESSAGES.repeated)}),`,
      "}?;",
      "",
      `Some(${names.issue} {`,
      `path: ${rustString(AFTER_PARAMETER)}.to_string(),`,
      "message: message.to_string(),",
      "})",
      "}",
      "",
    ];
  }

  return [
    ...(byOffset.length === 0
      ? []
      : [
          "/// Whether a list in this order is read on by `offset` alone, and never from a",
          "/// cursor. A cursor holds what the last record of a page holds in the sort",
          "/// field, all of it, and comes back in a URL. Text with no maximum length, or",
          `/// one over ${CURSOR_TEXT_MAX} characters, would make a \`next\` longer than a request's head`,
          "/// may be, which a server refuses before any route runs. So a page in such an",
          "/// order says no `next`, whether or not a record follows it, and `after` is",
          "/// refused there.",
          `fn offset_only(sort: Option<${names.sort}>) -> bool {`,
          // One name is asked for as itself: `matches!` with a single pattern
          // is an equality written the long way.
          byOffset.length === 1
            ? `sort.is_some_and(|sort| sort.by.name() == ${byOffset[0]})`
            : `sort.is_some_and(|sort| matches!(sort.by.name(), ${byOffset.join(" | ")}))`,
          "}",
          "",
        ]),
    "/// The fields a place in an order holds beside the key, in the order a cursor",
    "/// has them: what the list's own order reads before the key, or the one field a",
    "/// sort is by. A sort by the key reads nothing before it.",
    `fn held_under(sort: Option<${names.sort}>) -> Vec<&'static str> {`,
    "match sort {",
    `None => ${own.length === 0 ? "Vec::new()" : `vec![${own.join(", ")}]`},`,
    ...(byKey ? [`Some(sort) if sort.by.name() == ${key} => Vec::new(),`] : []),
    "Some(sort) => vec![sort.by.name()],",
    "}",
    "}",
    "",
    `/// An order as \`${SORT_PARAMETER}\` spells it, and null for the list's own: what a cursor says it`,
    "/// was made under.",
    `fn order_of(sort: Option<${names.sort}>) -> Value {`,
    "sort.map_or(Value::Null, |sort| {",
    `let sign = if sort.descending { ${rustString(SORT_DESCENDING)} } else { "" };`,
    "",
    `Value::from(format!("{sign}{}", sort.by.name()))`,
    "})",
    "}",
    "",
    "/// A cursor for the place of a record in an order: the order, the record's key",
    "/// and what it holds in each field the order reads, as a JSON list in",
    "/// hexadecimal. Nothing a URL has to escape, and nothing whoever is handed it",
    "/// is meant to read: it is handed back as it came.",
    "///",
    "/// Written by `json_text`, and not as serde_json writes a list: a number held",
    "/// as a fraction would be `12.0` where JavaScript writes `12`, and a page's",
    "/// `next` is the same text whichever service answered it.",
    ...(byOffset.length === 0
      ? []
      : [
          "///",
          "/// Not asked for in an order `offset_only` names: what it would hold there",
          "/// has no length a URL is sure to take.",
        ]),
    `fn cursor_of(sort: Option<${names.sort}>, record: &${names.record}) -> Option<String> {`,
    "let Ok(Value::Object(held)) = serde_json::to_value(record) else {",
    "return None;",
    "};",
    "let value = |name: &str| held.get(name).cloned().unwrap_or(Value::Null);",
    `let listed: Vec<Value> = [order_of(sort), value(${key})]`,
    ".into_iter()",
    ".chain(held_under(sort).into_iter().map(value))",
    ".collect();",
    "",
    "Some(",
    "json_text(&Value::Array(listed))",
    ".bytes()",
    '.map(|byte| format!("{byte:02x}"))',
    ".collect(),",
    ")",
    "}",
    "",
    "/// The list a cursor spells, or `None` for text that is no cursor: anything but",
    "/// hexadecimal, bytes that are not UTF-8, text that is not JSON, and JSON that",
    "/// is not a list of plain values with an order in front.",
    "fn cursor_in(text: &str) -> Option<Vec<Value>> {",
    "let hexadecimal = !text.is_empty()",
    "&& text.len().is_multiple_of(2)",
    "&& text.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));",
    "",
    "if !hexadecimal {",
    "return None;",
    "}",
    "",
    "let bytes: Vec<u8> = text",
    ".as_bytes()",
    ".chunks(2)",
    ".filter_map(|pair| std::str::from_utf8(pair).ok())",
    ".filter_map(|pair| u8::from_str_radix(pair, 16).ok())",
    ".collect();",
    "",
    "match serde_json::from_slice::<Value>(&bytes) {",
    "Ok(Value::Array(listed))",
    "if listed.first().is_some_and(|order| order.is_null() || order.is_string())",
    "&& !listed.iter().any(|value| value.is_array() || value.is_object()) =>",
    "{",
    "Some(listed)",
    "}",
    "_ => None,",
    "}",
    "}",
    "",
    ...(held.length === 0
      ? []
      : [
          "/// What a cursor may hold for a field a place has, read as the record's own",
          "/// value, or `None` where it is nothing a record holds there. Held to that",
          "/// because a cursor is whatever a client sends: a database handed text with a",
          "/// character no column takes, or a date no calendar has, answers with an error",
          "/// where it should find a place with nothing after it.",
          "fn placed(name: &str, value: &Value) -> Option<Value> {",
          "match name {",
          ...held.map(({ name, kind }) => `${rustString(name)} => ${PLACED_READERS[kind]},`),
          "_ => None,",
          "}",
          "}",
          "",
        ]),
    "/// The place a cursor's list names in an order, or `None` where it is none: more",
    "/// or fewer values than the order reads, or one no record could hold. A null is",
    "/// a record that holds nothing in the field, which a place leaves out.",
    `fn place_in(sort: Option<${names.sort}>, read: &[Value]) -> Option<${names.place}> {`,
    "let names = held_under(sort);",
    "",
    "if read.len() != names.len() + 2 {",
    "return None;",
    "}",
    "",
    `let key = read.get(1).and_then(|value| ${PLACED_KEYS[resource.key.type]})?;`,
    ...(held.length === 0
      ? ["", `Some(${names.place} { key, held: serde_json::Map::new() })`]
      : [
          "let mut held = serde_json::Map::new();",
          "",
          "for (name, value) in names.into_iter().zip(read.iter().skip(2)) {",
          "if !value.is_null() {",
          "held.insert(name.to_string(), placed(name, value)?);",
          "}",
          "}",
          "",
          `Some(${names.place} { key, held })`,
        ]),
    "}",
    "",
    "/// Where a list's query asks to be read on from: nowhere, a place in the order",
    `/// asked for, or what is wrong with the asking. \`${AFTER_PARAMETER}\` is a cursor, which is what a`,
    "/// page answered as its `next`. One that cannot be read is refused and not passed",
    "/// over, and so is one made under another order than the one now asked for: a",
    "/// list from a place nobody named looks exactly like an answer.",
    "///",
    "/// A cursor is not signed, and that is deliberate. It names a place in a list",
    "/// and grants nothing: whoever writes one of their own has asked for the records",
    "/// after some place, which a filter could have asked for as well, and is",
    "/// answered with what this list would show them anyway. So it is read as",
    "/// anything else a client sends is, held to what a record could hold before a",
    "/// repository sees it, and nothing is trusted for having been in one.",
    "///",
    "/// What reading on promises is this much. A list read from `next` to `next`",
    "/// shows once every record that was there when the reading began and is still",
    "/// there. A record written meanwhile may be shown or not: under a `sort` by a",
    "/// field the write changes it takes its new place, and in the list's own order",
    ...NEW_RECORD_NOTES[newRecordPlace(resource)],
    ...(byOffset.length === 0
      ? []
      : [
          "///",
          "/// Under an order with no cursor (`offset_only`) any `after` is refused, and in",
          "/// words that say how such a list is read on: no page there gave one.",
        ]),
    `fn after_of(query: &[(String, String)], sort: Option<${names.sort}>) -> Result<Option<${names.place}>, ${names.issue}> {`,
    "let mut values = query",
    ".iter()",
    `.filter(|(name, _)| name == ${rustString(AFTER_PARAMETER)})`,
    ".map(|(_, value)| value.as_str());",
    "let Some(value) = values.next() else {",
    "return Ok(None);",
    "};",
    `let refused = |message: &str| ${names.issue} {`,
    `path: ${rustString(AFTER_PARAMETER)}.to_string(),`,
    "message: message.to_string(),",
    "};",
    "",
    "if values.next().is_some() {",
    refused(FILTER_MESSAGES.repeated),
    "}",
    "",
    "// Two ways to say where a page starts, and neither is taken over the other.",
    `if first(query, "offset").is_some() {`,
    refused(CURSOR_MESSAGES.offset),
    "}",
    "",
    ...(byOffset.length === 0
      ? []
      : ["if offset_only(sort) {", refused(CURSOR_MESSAGES.byOffset), "}", ""]),
    "let Some(read) = cursor_in(value) else {",
    refused(CURSOR_MESSAGES.unreadable),
    "};",
    "",
    "if read.first() != Some(&order_of(sort)) {",
    refused(CURSOR_MESSAGES.order),
    "}",
    "",
    "place_in(sort, &read)",
    ".map(Some)",
    `.ok_or_else(|| refused(${rustString(CURSOR_MESSAGES.unreadable)}))`,
    "}",
    "",
  ];
};

/**
 * What the list handler's own comment says of reading a list on: by a
 * cursor, by a cursor in some orders, or by `offset` alone.
 */
const readOnBy = (resource: Resource): readonly string[] => {
  const byCursor = [
    "/// A page says where the one after it starts, as `next`, where a record follows",
    "/// it: a cursor, which `after` takes back. The records after a cursor are the",
    "/// ones that follow its place in the order the list is in. Read from `next` to",
    "/// `next`, a list shows once every record that was there when the reading began",
    "/// and is still there, and one written meanwhile may be shown or not (`after_of`",
    "/// says why). An `offset` counts from the start again, and repeats a record or",
    "/// skips one when another is made or removed. `after` is a 422 with an",
    "/// `offset`, where it is no cursor, and where it was made under another order",
    "/// than the one asked for.",
  ];

  // No `default` arm: a new case of which orders have a cursor has to say
  // how such a list is read on.
  switch (cursorOrders(resource).kind) {
    case "every":
      return byCursor;
    case "some":
      return [
        ...byCursor,
        "///",
        "/// Not every order has a cursor. Sorted by a field of long text (`offset_only`)",
        "/// a page says no `next`, `after` is a 422, and the list is read on by",
        "/// `offset`, as far as `total`.",
      ];
    case "none":
      return [
        "/// A list is read on by `offset`, as far as `total`, and that only: it counts",
        "/// from the start again, and repeats a record or skips one when another is made",
        "/// or removed. This list has no cursor, since a cursor holds the key and the",
        "/// key is text of no length a cursor has room for (`after_of`). So a page says",
        "/// no `next`, and `after` is a 422 in every order.",
      ];
  }
};

/**
 * The end of the list handler, between the page a repository answered and
 * the answer: where the page after it starts, in an order that has a cursor
 * and where a record follows.
 */
const nextOf = (resource: Resource): readonly string[] => {
  const orders = cursorOrders(resource);

  // No `default` arm, for the same reason.
  switch (orders.kind) {
    case "none":
      return [];
    case "every":
    case "some":
      return [
        "// The last record the page shows, which is where the page after it starts.",
        ...(orders.kind === "every"
          ? ["let next = (page.items.len() > limit)"]
          : [
              "// And none in an order no cursor is made for: there a page says nothing of",
              "// what follows it, and `total` says how far the list goes.",
              "let next = (page.items.len() > limit && !offset_only(sort))",
            ]),
        ".then(|| page.items.get(limit - 1))",
        ".flatten()",
        ".and_then(|last| cursor_of(sort, last));",
        "",
        "page.items.truncate(limit);",
        "page.next = next;",
      ];
  }
};

/**
 * Reading a list's query: the same reading the TypeScript handlers give it,
 * parameter for parameter and word for word, which the golden project holds
 * the two outputs to. Every parameter is accounted for, the ones that page
 * apart: a filter that was misspelled and passed over would be answered with
 * every record, which looks exactly like an answer. `sort` is accounted for
 * too, by a reader of its own (`sorting`), and is passed over here so that it
 * is not also refused as a filter the list does not have.
 *
 * What narrows a list and what orders it are read apart, each saying what is
 * wrong with its own part of the query, and the handler puts the two together
 * in that order. Read as one, a list that nothing narrows and one that
 * something does would each need a reading of `sort` of their own.
 */
const querying = (resource: Resource, names: RustNames, plan: ModelPlan): readonly string[] => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource);
  const searched = containsFields(resource);
  const identOf = (name: string): string =>
    plan.input.find((field) => field.name === name)?.ident ?? name;
  // A range may be of a field the server owns, which the input does not have.
  const rangeIdentOf = (name: string): string =>
    plan.record.find((field) => field.name === name)?.ident ?? name;
  const parameters = [
    ...filters.map(({ name }) => name),
    ...ranges.flatMap(({ from, to }) => [from, to]),
    ...searched.map(({ parameter }) => parameter),
  ];
  // What a query is read into: the filter, the ranges, what is to be
  // contained, each where the list has any. Named in that order wherever they
  // are named together.
  const read = narrowedParts(resource, names);

  return [
    "/// A query parameter as text. Given more than once, the first is the one that counts.",
    "fn first<'a>(query: &'a [(String, String)], name: &str) -> Option<&'a str> {",
    "query",
    ".iter()",
    ".find(|(key, _)| key == name)",
    ".map(|(_, value)| value.as_str())",
    "}",
    "",
    `const UNKNOWN: &str = ${rustString(FILTER_MESSAGES.unknown)};`,
    "",
    ...sorting(names),
    ...(listReads(resource, "uuid") ? uuidReading : []),
    ...rangeReading(resource, ranges),
    ...cursoring(resource, names),
    ...(!narrowsList(resource)
      ? [
          "/// What is wrong with a list's query. Nothing narrows this list, so any",
          "/// parameter but the ones that page and sort it is a question it cannot answer,",
          "/// and one passed over would be answered with every record, as if it had been.",
          `fn unanswerable(query: &[(String, String)]) -> Vec<${names.issue}> {`,
          ...asked,
          "asked",
          ".into_iter()",
          `.map(|name| ${names.issue} {`,
          "path: name.to_string(),",
          "message: UNKNOWN.to_string(),",
          "})",
          ".collect()",
          "}",
          "",
        ]
      : [
          "/// The parameters this list is narrowed by.",
          ...(ranges.length === 0
            ? []
            : [
                "///",
                `/// One that ends \`${RANGE_FROM}\` or \`${RANGE_TO}\` is an end of a range: the least a record may`,
                "/// hold in the field named before it, or the most, that value included. A field",
                "/// that has no range has no such parameter here, and one sent is refused like",
                "/// any other name this list does not have.",
              ]),
          ...(searched.length === 0
            ? []
            : [
                "///",
                `/// One that ends \`${CONTAINS}\` is text the field named before it contains, A to`,
                `/// Z in either case and nothing else folded, up to ${CONTAINS_MAX} characters of it.`,
              ]),
          `const FILTERS: [&str; ${parameters.length}] = [${parameters.map((name) => rustString(name)).join(", ")}];`,
          "",
          ...(filters.some(({ kind }) => kind === "integer") ||
          ranges.some(({ kind }) => kind === "integer")
            ? [
                "/// A whole number as a query spells one: digits, with a minus sign or without,",
                "/// and no further from zero than a JSON number holds exactly (2^53 - 1).",
                "fn whole(raw: &str) -> Option<i64> {",
                "let digits = raw.strip_prefix('-').unwrap_or(raw);",
                "",
                "if digits.is_empty() || !digits.bytes().all(|digit| digit.is_ascii_digit()) {",
                "return None;",
                "}",
                "",
                "raw.parse::<i64>()",
                ".ok()",
                ".filter(|value| value.unsigned_abs() <= 9_007_199_254_740_991)",
                "}",
                "",
              ]
            : []),
          ...read.reads,
          `fn narrow(${read.parts.map(({ local, type }) => `${local}: &mut ${type}, `).join("")}name: &str, value: &str) -> Option<&'static str> {`,
          "match name {",
          ...filters.flatMap((filter) => narrowing(filter, identOf(filter.name))),
          ...ranges.flatMap((range) => bounding(range, rangeIdentOf(range.name))),
          ...searched.flatMap((search) => searching(search, identOf(search.name))),
          "_ => return Some(UNKNOWN),",
          "}",
          "",
          "None",
          "}",
          "",
          "/// What a list's query narrows it to, and what is wrong with the query: a",
          "/// parameter this list does not have, one given more than once, a value its",
          "/// field could not hold. Every parameter but the ones that page and sort is",
          "/// accounted for, because a filter that was misspelled and passed over is",
          "/// answered with every record, as if it had been asked for.",
          `fn narrowed(query: &[(String, String)]) -> (${read.parts.map(({ type }) => `${type}, `).join("")}Vec<${names.issue}>) {`,
          ...asked,
          ...read.parts.map(({ local, type }) => `let mut ${local} = ${type}::default();`),
          "let mut issues = Vec::new();",
          "",
          "for name in asked {",
          "let mut values = query",
          ".iter()",
          ".filter(|(other, _)| other == name)",
          ".map(|(_, value)| value.as_str());",
          "let value = values.next().unwrap_or_default();",
          "let refused = if !FILTERS.contains(&name) {",
          "Some(UNKNOWN)",
          "} else if values.next().is_some() {",
          `Some(${rustString(FILTER_MESSAGES.repeated)})`,
          "} else if value.contains('\\0') {",
          "// No column holds U+0000, so no record holds this value, and a database",
          "// asked for it answers with an error where it should find nothing.",
          `Some(${rustString(FILTER_MESSAGES.unstorable)})`,
          "} else {",
          `narrow(${read.parts.map(({ local }) => `&mut ${local}, `).join("")}name, value)`,
          "};",
          "",
          "if let Some(message) = refused {",
          `issues.push(${names.issue} {`,
          "path: name.to_string(),",
          "message: message.to_string(),",
          "});",
          "}",
          "}",
          "",
          // Both, and not one or the other: what is wrong with the order is added
          // to these, and a query is answered with everything wrong with it.
          `(${read.parts.map(({ local }) => `${local}, `).join("")}issues)`,
          "}",
          "",
        ]),
  ];
};

/**
 * What a list's query narrows it to, as the handlers hold it between reading
 * the query and asking the repository: the filter, the ranges, or both, each
 * where the list has any. A local for each, named as the member of the list
 * query it becomes, and what the two are called together in a sentence.
 */
const narrowedParts = (
  resource: Resource,
  names: RustNames,
): Readonly<{
  parts: readonly Readonly<{ local: string; type: string }>[];
  /** The comment above the function that reads one parameter into them. */
  reads: readonly string[];
}> => {
  const exact = filterFields(resource).length > 0;
  const ranged = rangeFields(resource).length > 0;
  const searched = containsFields(resource).length > 0;

  return {
    parts: [
      ...(exact ? [{ local: "filter", type: names.filter }] : []),
      ...(ranged ? [{ local: "ranges", type: names.ranges }] : []),
      ...(searched ? [{ local: "contains", type: names.contains }] : []),
    ],
    // Each written out whole, so that each is laid out as a comment is. A
    // list with a `.contains` always has a filter, which is of the same text.
    reads:
      exact && ranged && searched
        ? [
            "/// Reads one parameter into the filter, the ranges or `contains`, or says why",
            "/// its value is not one its field could hold.",
          ]
        : exact && searched
          ? [
              "/// Reads one parameter into the filter or `contains`, or says why its value is",
              "/// not one its field could hold.",
            ]
          : exact && ranged
            ? [
                "/// Reads one parameter into the filter or the ranges, or says why its value is",
                "/// not one its field could hold.",
              ]
            : exact
              ? [
                  "/// Reads one parameter into the filter, or says why its value is not one its",
                  "/// field could hold.",
                ]
              : [
                  "/// Reads one parameter into the ranges, or says why its value is not one its",
                  "/// field could hold.",
                ],
  };
};

// Exhaustive on purpose: a new kind of key has to say here how its text is
// read out of a URL, or fail to compile.
const keyOf = (resource: Resource, names: RustNames): readonly string[] => {
  switch (resource.key.type) {
    case "uuid":
      return [
        "/// A key as the text in a URL, or `None` for text that is no key at all.",
        "///",
        "/// Lower case, whatever case the URL spelled it in. A uuid is a number, and a",
        "/// database compares the number and returns it in lower case, so that is the",
        "/// one spelling every repository is asked by.",
        `fn key_of(raw: &str) -> Option<${names.key}> {`,
        // Where a list reads a uuid out of its query, what reads one is
        // declared already, and a key is read by it: one statement of what a
        // uuid is in a module.
        ...(listReads(resource, "uuid")
          ? ["uuid_of(raw)"]
          : [
              "let is_uuid = raw.len() == 36",
              "&& raw.bytes().enumerate().all(|(at, byte)| match at {",
              "8 | 13 | 18 | 23 => byte == b'-',",
              "_ => byte.is_ascii_hexdigit(),",
              "});",
              "",
              "is_uuid.then(|| raw.to_ascii_lowercase())",
            ]),
        "}",
        "",
      ];
    case "integer":
      return [
        "/// A key as the text in a URL, or `None` for text that is no key at all:",
        "/// anything but digits, and a number too large to be held exactly.",
        `fn key_of(raw: &str) -> Option<${names.key}> {`,
        "let digits = !raw.is_empty() && raw.bytes().all(|digit| digit.is_ascii_digit());",
        "",
        "digits",
        ".then_some(raw)",
        ".and_then(|raw| raw.parse::<f64>().ok())",
        ".filter(|parsed| *parsed <= 9_007_199_254_740_991.0)",
        ".map(|parsed| parsed as i64)",
        "}",
        "",
      ];
    case "string":
      return [
        "/// A key as the text in a URL, or `None` for text that is no key at all.",
        "///",
        "/// No text column holds U+0000, so no record has a key with one in it, and a",
        "/// database asked for such a key answers with an error where it should miss.",
        `fn key_of(raw: &str) -> Option<${names.key}> {`,
        "(!raw.contains('\\0')).then(|| raw.to_string())",
        "}",
        "",
      ];
  }
};

const encoded: readonly string[] = [
  "/// A key as the last segment of an address: every byte a URL does not take as",
  "/// it is, percent-encoded.",
  "fn encoded(key: &str) -> String {",
  "key.bytes()",
  ".map(|byte| match byte {",
  "b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\\'' | b'(' | b')' => char::from(byte).to_string(),",
  'byte => format!("%{byte:02X}"),',
  "})",
  ".collect()",
  "}",
  "",
];

const storable = (names: RustNames): readonly string[] => [
  "/// How deep a body may nest, the record itself being the first level. More than",
  "/// a real record needs and far less than what breaks things: a database reading",
  "/// a document recurses once per level.",
  `const MAX_DEPTH: usize = ${MAX_DEPTH};`,
  "",
  "fn under(path: &str, key: &str) -> String {",
  "if path.is_empty() {",
  "key.to_string()",
  "} else {",
  'format!("{path}.{key}")',
  "}",
  "}",
  "",
  "/// A property's name, or a value.",
  "enum Held<'a> {",
  "Name(&'a str),",
  "Value(&'a Value),",
  "}",
  "",
  "/// What a list or an object holds, each value at its dotted path. A property's",
  "/// name is held beside its value, at the same path: it is text a document",
  "/// stores too, and is checked the way a value's text is.",
  "fn contents<'a>(path: &str, value: &'a Value) -> Vec<(String, Held<'a>)> {",
  "match value {",
  "Value::Array(items) => items",
  ".iter()",
  ".enumerate()",
  ".map(|(index, item)| (under(path, &index.to_string()), Held::Value(item)))",
  ".collect(),",
  "Value::Object(fields) => fields",
  ".iter()",
  ".flat_map(|(key, item)| {",
  "[(under(path, key), Held::Name(key)), (under(path, key), Held::Value(item))]",
  "})",
  ".collect(),",
  "_ => Vec::new(),",
  "}",
  "}",
  "",
  "/// What is wrong with a body the validator accepted and no storage could hold:",
  "/// text with a character no column takes (U+0000), and a value nested deeper",
  "/// than anything downstream can read. Each is answered like any other invalid",
  "/// value, at its path, before a repository is asked to store it.",
  "///",
  "/// It goes down one level per turn, for a fixed number of turns, and never",
  "/// calls itself: a walk that recursed would run out of stack on the very input",
  "/// it is here to stop.",
  `fn unstorable(input: &Value) -> Vec<${names.issue}> {`,
  "let mut issues = Vec::new();",
  "let mut level = vec![(String::new(), input)];",
  "",
  "for _ in 0..MAX_DEPTH {",
  "let held: Vec<(String, Held)> = level",
  ".iter()",
  ".flat_map(|(path, value)| contents(path, value))",
  ".collect();",
  "",
  "issues.extend(held.iter().filter_map(|(path, held)| {",
  "let text = match held {",
  "Held::Name(name) => Some(*name),",
  "Held::Value(Value::String(text)) => Some(text.as_str()),",
  "Held::Value(_) => None,",
  "};",
  "",
  `text.filter(|text| text.contains('\\0')).map(|_| ${names.issue} {`,
  "path: path.clone(),",
  'message: "Holds a character that cannot be stored".to_string(),',
  "})",
  "}));",
  "level = held",
  ".into_iter()",
  ".filter_map(|(path, held)| match held {",
  "Held::Value(value) if value.is_array() || value.is_object() => Some((path, value)),",
  "_ => None,",
  "})",
  ".collect();",
  "}",
  "",
  "// Whatever is still a list or an object after the last turn is one level too deep.",
  `issues.extend(level.into_iter().map(|(path, _)| ${names.issue} {`,
  "path,",
  'message: format!("Nested more than {MAX_DEPTH} levels deep"),',
  "}));",
  "issues",
  "}",
  "",
];

const undatable = (resource: Resource, names: RustNames, plan: ModelPlan): readonly string[] => {
  const dates = storedDates(resource, plan);

  return dates.length === 0
    ? []
    : [
        "/// No calendar a database keeps has a year 0000, though ISO text can spell one",
        "/// and the validator lets it through. Nor is the last second of 9999 kept as",
        "/// written where its fraction is a whole second once it is kept to a",
        "/// millionth: stored, it is the year 10000, which the validator refuses on",
        "/// every revise of the record.",
        `fn undatable(input: &${names.input}) -> Vec<${names.issue}> {`,
        "[",
        ...dates.map(
          (field) =>
            `(${rustString(field.name)}, ${field.type.startsWith("Option<") ? `input.${field.ident}.as_deref()` : `Some(input.${field.ident}.as_str())`}),`,
        ),
        "]",
        ".into_iter()",
        ".filter_map(|(path, value)| {",
        "let value = value?;",
        'let message = if value.starts_with("0000-") {',
        '"Must not be in the year 0000"',
        // Asked as Postgres asks it: the fraction read as a number, and that
        // number kept to a millionth. Its digits cannot be asked instead:
        // `.99999949999999999` has a 4 where a rounding digit would be, and is
        // `.9999995` once it is read as a number.
        "} else if value",
        '.strip_prefix("9999-12-31T23:59:59.")',
        ".map(|rest| rest.chars().take_while(char::is_ascii_digit).collect::<String>())",
        '.and_then(|digits| format!("0.{digits}").parse::<f64>().ok())',
        ".is_some_and(|fraction| fraction * 1e6 >= 999_999.5)",
        "{",
        '"Must not round up into the year 10000"',
        "} else {",
        "return None;",
        "};",
        "",
        `Some(${names.issue} {`,
        "path: path.to_string(),",
        "message: message.to_string(),",
        "})",
        "})",
        ".collect()",
        "}",
        "",
      ];
};

const unaddressable = (resource: Resource, names: RustNames): readonly string[] => {
  if (!checksKey(resource)) return [];

  const path = rustString(resource.key.name);

  return resource.key.type === "string"
    ? [
        "/// A key the client mints is the last segment of its record's address, and",
        "/// these three cannot be one. The empty text is the collection's own address.",
        "/// `.` and `..` are resolved away by every URL parser, percent-encoded or not,",
        "/// so a request for them arrives somewhere else. A record stored under any of",
        "/// them could never be read, replaced or deleted.",
        `fn unaddressable(key: &str) -> Vec<${names.issue}> {`,
        'if matches!(key, "" | "." | "..") {',
        `vec![${names.issue} {`,
        `path: ${path}.to_string(),`,
        'message: "Cannot be the last part of a URL".to_string(),',
        "}]",
        "} else {",
        "Vec::new()",
        "}",
        "}",
        "",
      ]
    : [
        "/// A key the client mints is the last segment of its record's address, which",
        "/// is read as digits and nothing else (see `key_of`). A record stored under a",
        "/// negative number could never be read, replaced or deleted.",
        `fn unaddressable(key: i64) -> Vec<${names.issue}> {`,
        "if key < 0 {",
        `vec![${names.issue} {`,
        `path: ${path}.to_string(),`,
        'message: "Must not be negative".to_string(),',
        "}]",
        "} else {",
        "Vec::new()",
        "}",
        "}",
        "",
      ];
};

const accepted = (resource: Resource, names: RustNames, plan: ModelPlan): readonly string[] => {
  const keyed = checksKey(resource);
  const dated = storedDates(resource, plan).length > 0;
  const key =
    resource.key.type === "string" ? `&input.${plan.key.ident}` : `input.${plan.key.ident}`;

  return [
    "/// A body as an input every storage can hold, or what is wrong with it.",
    ...(keyed
      ? [
          "/// The key is looked at when a record is being created under it; on a",
          "/// replace the address has already named the record.",
        ]
      : []),
    `fn accepted(body: ${names.body}${keyed ? ", creating: bool" : ""}) -> Result<${names.input}, ${names.problem}> {`,
    "// What the request called its body is asked about first: one that did not",
    "// say it was JSON was not read at all. Then the time and the size: a binding",
    "// that stopped reading at the limit has no way to know whether the rest",
    "// would have been JSON.",
    "let body = match body {",
    `${names.body}::Unsupported => return Err(${names.problem}::UnsupportedMediaType { message: NOT_SAID_JSON }),`,
    `${names.body}::TimedOut => return Err(${names.problem}::TimedOut),`,
    `${names.body}::TooLarge => return Err(${names.problem}::TooLarge),`,
    `${names.body}::Malformed => return Err(${names.problem}::Malformed),`,
    `${names.body}::Json(body) => body,`,
    "};",
    "",
    `admitted(&body${keyed ? ", creating" : ""}).map_err(|issues| ${names.problem}::Invalid { issues })`,
    "}",
    "",
    "/// A body as an input every storage can hold, or the issues it has: what",
    "/// `accepted` holds a body to, and a row of a file of records too.",
    `fn admitted(body: &Value${keyed ? ", creating: bool" : ""}) -> Result<${names.input}, Vec<${names.issue}>> {`,
    `let input = ${names.parse}(body)?;`,
    "// The input as the JSON a record holds, which is what a column is handed.",
    "let held = serde_json::to_value(&input).unwrap_or(Value::Null);",
    ...(keyed || dated
      ? [
          `let refused: Vec<${names.issue}> = ${
            keyed
              ? `(if creating { unaddressable(${key}) } else { Vec::new() }).into_iter().chain(unstorable(&held))`
              : "unstorable(&held).into_iter()"
          }${dated ? ".chain(undatable(&input))" : ""}.collect();`,
        ]
      : ["let refused = unstorable(&held);"]),
    "",
    "if refused.is_empty() {",
    "Ok(input)",
    "} else {",
    "Err(refused)",
    "}",
    "}",
    "",
  ];
};

/**
 * What a revise validates: the same thing the TypeScript handlers put
 * together, by the same rule, which the golden project holds the two to. The
 * record's own fields as it holds them, with the fields the body names in
 * their place; a field sent as null blanked; only top-level fields put in
 * place. The whole is then read as any replace is.
 */
const revising = (resource: Resource, names: RustNames): readonly string[] => {
  const sent = inputFields(resource).map(fieldName);
  const owned = [
    ...(resource.key.origin === "added" ? [resource.key.name] : []),
    ...resource.managed.map((entry) => entry.name),
  ].filter((name) => !sent.includes(name));
  const keepsNull = inputFields(resource)
    .filter((field) => holdsNull(field) && requiredInRecord(field))
    .map(fieldName);
  const client = resource.key.mintedBy === "client";

  return [
    ...(owned.length === 0
      ? []
      : [
          "/// What a record holds that no body sets, and so no revise starts from.",
          `const OWNED: [&str; ${owned.length}] = [${owned.map((name) => rustString(name)).join(", ")}];`,
          "",
        ]),
    "/// What a revise validates: the record's own fields as it holds them, with the",
    "/// fields the body names put in their place. A field the body leaves out is",
    "/// kept. One it sends as null is blanked: left out where a record may leave it",
    keepsNull.length === 0
      ? "/// out, which is refused where every record has to have it."
      : "/// out, and null where every record has it and null is one of its values.",
    "///",
    "/// Only top-level fields are put in place: an object the body names replaces",
    "/// the one held, whole.",
    `fn revised_by(current: &${names.record}, body: &Value) -> Value {`,
    "// A body that is not an object is handed over as it is, and the reader says",
    "// what a replace would have been told.",
    "let (Value::Object(named), Ok(Value::Object(mut fields))) = (body, serde_json::to_value(current))",
    "else {",
    "return body.clone();",
    "};",
    ...(client
      ? [
          "// The address names the record: whatever key a body carries, the record's",
          "// own is the one that is validated and written.",
          `let key = fields.get(${rustString(resource.key.name)}).cloned();`,
        ]
      : []),
    "",
    ...(owned.length === 0 ? [] : ["for name in OWNED {", "fields.remove(name);", "}"]),
    "for (name, value) in named {",
    "fields.insert(name.clone(), value.clone());",
    "}",
    keepsNull.length === 0
      ? "fields.retain(|_, value| !value.is_null());"
      : `fields.retain(|name, value| !value.is_null() || matches!(name.as_str(), ${keepsNull.map((name) => rustString(name)).join(" | ")}));`,
    ...(client
      ? [
          "if let Some(key) = key {",
          `fields.insert(${rustString(resource.key.name)}.to_string(), key);`,
          "}",
        ]
      : []),
    "",
    "Value::Object(fields)",
    "}",
    "",
  ];
};

/**
 * What the handlers ask a caller by: who may do each thing, the two refusals,
 * and the one function that decides between them.
 *
 * Each grant is a constant read by name (`MAY_CREATE`), and not a condition
 * folded into its handler, for the reason the TypeScript output gives:
 * whoever reviews a generated service for who can reach what reads one table
 * per resource, and it is the table the config file holds.
 */
const guarding = (
  resource: Resource,
  names: RustNames,
  access: AccessSource,
): readonly string[] => {
  const grants = grantsOf(resource, access);
  // By its whole path, and not imported: see `ACCESS_NAMES`.
  const grant = `${access.from}::Grant`;

  return [
    `// Who may do each thing to ${article(names.noun)} ${names.noun}, as formation.config.json says: anyone,`,
    "// whoever the app could identify, or the roles any one of which is enough.",
    "// It is generated from that file, so a rule is changed there and not here.",
    ...resource.operations.map(
      (operation) =>
        `const ${mayName(operation)}: ${grant} = ${grantSource(grants[operation], grant)};`,
    ),
    "",
    "/// What a caller who could not be identified is told to come back with: it",
    "/// goes out as the `WWW-Authenticate` header of a 401.",
    `pub const CHALLENGE: &str = ${rustString(access.challenge)};`,
    "",
    `const UNAUTHENTICATED: ${names.answer} = ${names.answer}::Refused(${names.problem}::Unauthenticated);`,
    `const FORBIDDEN: ${names.answer} = ${names.answer}::Refused(${names.problem}::Forbidden);`,
    "",
    "/// What a caller is refused with, or `None` when they may go on. Someone the",
    "/// app could not identify is told to come back identified (401), whatever",
    "/// roles the operation asks for: which roles those are is not theirs to learn.",
    "/// Someone it could, who holds none of them, is told they may not (403).",
    `fn refusal(caller: &Caller, grant: ${grant}) -> Option<${names.answer}> {`,
    "match (grant, caller) {",
    `(${grant}::Anyone, _) => None,`,
    "(_, Caller::Anonymous) => Some(UNAUTHENTICATED),",
    `(${grant}::SignedIn, Caller::Identified { .. }) => None,`,
    `(${grant}::Roles(enough), Caller::Identified { roles, .. }) => {`,
    "if enough.iter().any(|role| roles.iter().any(|held| held == role)) {",
    "None",
    "} else {",
    "Some(FORBIDDEN)",
    "}",
    "}",
    "}",
    "}",
    "",
  ];
};

/**
 * A handler that asks whether the caller may, before anything else is looked
 * at: it takes the caller first, and its first lines are the question. A
 * caller who may not is told nothing else about the request or the record,
 * not even whether the record is there.
 */
const asking = (lines: readonly string[], operation: Operation): readonly string[] =>
  lines.flatMap((line) =>
    line.startsWith("pub async fn ")
      ? [
          line.replace("(repository: &R, ", "(caller: &Caller, repository: &R, "),
          `if let Some(denied) = refusal(caller, ${mayName(operation)}) {`,
          "return Ok(denied);",
          "}",
          "",
        ]
      : [line],
  );

const readKey: readonly string[] = [
  "let Some(key) = key_of(raw) else {",
  "return Ok(NOT_FOUND);",
  "};",
];

const operations = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
): Readonly<Record<Operation, readonly string[]>> => {
  const result = `Result<${names.answer}, ${names.storageError}>`;
  const generic = `<R: ${names.repository}>`;
  const keyed = checksKey(resource);
  const keyText =
    resource.key.type === "integer"
      ? `&record.${plan.key.ident}.to_string()`
      : `&record.${plan.key.ident}`;
  const keyValue = resource.key.type === "integer" ? "key" : "key.clone()";

  return {
    list: [
      "/// `query` is the request's query as it was sent: each parameter decoded, in",
      "/// order, a repeated one as often as it was given.",
      "///",
      ...narrowedBy(resource),
      `/// \`${SORT_PARAMETER}\` names one of the fields in \`${names.sortBy}::ALL\`, with a \`${SORT_DESCENDING}\` before it`,
      "/// for the largest first, and is a 422 where it names anything else.",
      "///",
      ...readOnBy(resource),
      "///",
      `/// \`accept\` is what the request's \`Accept\` header held: one that asks for \`${CSV_MEDIA_TYPE}\``,
      "/// (`asks_for_csv`) is answered with the same records as CSV, narrowed and",
      "/// sorted alike and refused alike, in JSON. Its `limit` is up to `CSV_LIMIT`,",
      "/// and that when none is given.",
      `pub async fn list${generic}(repository: &R, query: &[(String, String)], accept: Option<&str>) -> ${result} {`,
      ...(!narrowsList(resource)
        ? ["let mut issues = unanswerable(query);"]
        : [
            `let (${narrowedParts(resource, names)
              .parts.map(({ local }) => `${local}, `)
              .join("")}mut issues) = narrowed(query);`,
          ]),
      "// What is wrong with what narrows the list, then what is wrong with its order,",
      "// then with where it is read on from. A place is a place in an order, so where",
      "// the order asked for was refused there is none to read it in, and what is",
      "// wrong with the order is said alone.",
      ...(cursored(resource)
        ? [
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
          ]
        : [
            "let sort = match sort_of(query) {",
            "Ok(sort) => {",
            "if let Some(unplaced) = after_of(query) {",
            "issues.push(unplaced);",
            "}",
            "",
            "sort",
            "}",
            "Err(unsorted) => {",
            "issues.push(unsorted);",
            "None",
            "}",
            "};",
          ]),
      "",
      "if !issues.is_empty() {",
      `return Ok(${names.answer}::Refused(${names.problem}::Invalid { issues }));`,
      "}",
      "",
      "let csv = asks_for_csv(accept);",
      "// The same list either way, narrowed and sorted by the same lines. Only how",
      "// long it may be differs: see `CSV_LIMIT`.",
      "let (fallback, most) = if csv {",
      "(CSV_LIMIT, CSV_LIMIT)",
      "} else {",
      "(DEFAULT_LIMIT, MAX_LIMIT)",
      "};",
      `let limit = whole_number(first(query, "limit"), fallback).clamp(1, most);`,
      ...(cursored(resource)
        ? [
            "let mut page = repository",
            `.list(${names.listQuery} {`,
            ...limitAsked(resource),
            `offset: whole_number(first(query, "offset"), 0),`,
            "after,",
          ]
        : [
            "let page = repository",
            `.list(${names.listQuery} {`,
            // No record more than the page: a list with no cursor has no
            // `next` to find out about.
            "limit,",
            `offset: whole_number(first(query, "offset"), 0),`,
            "// Never from a place: this list has no cursor to have named one (`after_of`).",
            "after: None,",
          ]),
      ...narrowedParts(resource, names).parts.map(({ local }) => `${local},`),
      // `None` where no order was asked for: the list is then in the
      // repository's own.
      "sort,",
      "})",
      ".await?;",
      "",
      "if csv {",
      `return Ok(${names.answer}::Exported {`,
      "text: csv_of(&page.items),",
      `filename: ${rustString(csvFilename(resource))},`,
      "rows: page.items.len(),",
      "total: page.total,",
      "});",
      "}",
      "",
      ...nextOf(resource),
      `Ok(${names.answer}::Listed(page))`,
      "}",
      "",
    ],
    read: [
      `pub async fn read${generic}(repository: &R, raw: &str) -> ${result} {`,
      ...readKey,
      "",
      `Ok(repository.read(key).await?.map_or(NOT_FOUND, ${names.answer}::Found))`,
      "}",
      "",
    ],
    create: [
      `pub async fn create${generic}(repository: &R, body: impl Future<Output = ${names.body}>) -> ${result} {`,
      `let input = match accepted(body.await${keyed ? ", true" : ""}) {`,
      "Ok(input) => input,",
      `Err(problem) => return Ok(${names.answer}::Refused(problem)),`,
      "};",
      "",
      "Ok(match repository.create(input).await? {",
      ...(conflicts(resource)
        ? [`${names.created}::Conflict => ${names.answer}::Refused(${names.problem}::Conflict),`]
        : []),
      ...(dangles(resource) ? [`${names.created}::Dangling(field) => astray(field),`] : []),
      `${names.created}::Created(record) => ${names.answer}::Created {`,
      `location: encoded(${keyText}),`,
      "record,",
      "},",
      "})",
      "}",
      "",
      ...importing(resource, names, (body) => `admitted(${body}${keyed ? ", true" : ""})`),
    ],
    update: [
      `pub async fn update${generic}(repository: &R, raw: &str, body: impl Future<Output = ${names.body}>, if_match: Option<&str>) -> ${result} {`,
      ...readKey,
      ...(resource.key.mintedBy === "client"
        ? [
            "// The address names the record. The key is written into the body before it",
            "// is validated, so a body may leave it out and cannot contradict the URL.",
            "let body = match body.await {",
            `${names.body}::Json(Value::Object(mut fields)) => {`,
            `fields.insert(${rustString(resource.key.name)}.to_string(), Value::from(${keyValue}));`,
            `${names.body}::Json(Value::Object(fields))`,
            "}",
            "body => body,",
            "};",
          ]
        : []),
      // Where the key was written into it above, the body has been read
      // already and is a value. Anywhere else it is read here.
      `let input = match accepted(body${resource.key.mintedBy === "client" ? "" : ".await"}${keyed ? ", false" : ""}) {`,
      "Ok(input) => input,",
      `Err(problem) => return Ok(${names.answer}::Refused(problem)),`,
      "};",
      "",
      "// A replace that names no version writes over whatever is there.",
      ...(updateDangles(resource)
        ? [
            "let Some(if_match) = if_match else {",
            "return Ok(match repository.update(key, input).await? {",
            `${names.updated}::Updated(record) => ${names.answer}::Found(record),`,
            `${names.updated}::Missing => NOT_FOUND,`,
            `${names.updated}::Dangling(field) => astray(field),`,
            "});",
            "};",
          ]
        : [
            "let Some(if_match) = if_match else {",
            `return Ok(repository.update(key, input).await?.map_or(NOT_FOUND, ${names.answer}::Found));`,
            "};",
          ]),
      "// One that names a version is shown the record as it is held, and writes",
      "// over it only where it is that version.",
      "let revised = repository",
      ".revise(key, |current| {",
      "if matches(if_match, current) {",
      "Ok(input.clone())",
      "} else {",
      `Err(${names.problem}::Changed)`,
      "}",
      "})",
      ".await?;",
      "",
      "Ok(revised_as(revised))",
      "}",
      "",
      `pub async fn revise${generic}(repository: &R, raw: &str, body: impl Future<Output = ${names.body}>, if_match: Option<&str>) -> ${result} {`,
      ...readKey,
      "// What can be said of the request alone is said before the record is asked",
      "// for, as on a replace.",
      "let body = match body.await {",
      `${names.body}::Unsupported => return Ok(${names.answer}::Refused(${names.problem}::UnsupportedMediaType { message: NOT_SAID_JSON })),`,
      `${names.body}::TimedOut => return Ok(${names.answer}::Refused(${names.problem}::TimedOut)),`,
      `${names.body}::TooLarge => return Ok(${names.answer}::Refused(${names.problem}::TooLarge)),`,
      `${names.body}::Malformed => return Ok(${names.answer}::Refused(${names.problem}::Malformed)),`,
      `${names.body}::Json(body) => body,`,
      "};",
      "// The repository shows this the record as it is held, and writes what it",
      "// makes over that record and no other.",
      "let revised = repository",
      ".revise(key, |current| {",
      "// Which version it is comes first: what the body would make of a record",
      "// is not said of a record the caller has not seen.",
      "if if_match.is_some_and(|named| !matches(named, current)) {",
      `return Err(${names.problem}::Changed);`,
      "}",
      "",
      `accepted(${names.body}::Json(revised_by(current, &body))${keyed ? ", false" : ""})`,
      "})",
      ".await?;",
      "",
      "Ok(revised_as(revised))",
      "}",
      "",
    ],
    delete: [
      `pub async fn remove${generic}(repository: &R, raw: &str, if_match: Option<&str>) -> ${result} {`,
      ...readKey,
      "// A delete that names no version removes whatever is there.",
      ...(pinned(resource)
        ? [
            "// Unless something points at it: that is asked, whatever version is named.",
            "let Some(if_match) = if_match else {",
            "return Ok(removed_as(repository.remove(key).await?));",
            "};",
          ]
        : [
            "let Some(if_match) = if_match else {",
            "return Ok(if repository.remove(key).await? {",
            `${names.answer}::Removed`,
            "} else {",
            "NOT_FOUND",
            "});",
            "};",
          ]),
      "// One that names a version is shown the record as it is held, and removes",
      "// it only where it is that version.",
      "let removed = repository",
      ".remove_if(key, |current| {",
      "if matches(if_match, current) {",
      "Ok(())",
      "} else {",
      `Err(${names.problem}::Changed)`,
      "}",
      "})",
      ".await?;",
      "",
      ...(pinned(resource)
        ? ["Ok(removed_as(removed))"]
        : [
            "Ok(match removed {",
            `${names.removed}::Removed => ${names.answer}::Removed,`,
            `${names.removed}::Refused(problem) => ${names.answer}::Refused(problem),`,
            `${names.removed}::Missing => NOT_FOUND,`,
            "})",
          ]),
      "}",
      "",
    ],
  };
};

/**
 * What the list handler's own comment says a list is narrowed by: nothing, a
 * value a field holds, a range of one, or both. Said for what this list has,
 * so that the comment describes no parameter `FILTERS` lacks.
 */
const narrowedBy = (resource: Resource): readonly string[] => {
  const exact = filterFields(resource).length > 0;
  const ranged = rangeFields(resource).length > 0;
  const searched = containsFields(resource).length > 0;
  const ends = `\`${RANGE_FROM}\` or \`${RANGE_TO}\``;
  const contained = `\`${CONTAINS}\``;

  // Each written out whole: a sentence put together from halves reads like
  // one in none of them. A list with a `.contains` always has a filter, which
  // is of the same text.
  return exact && ranged && searched
    ? [
        "/// A parameter in `FILTERS` named for a field narrows the list to the records",
        `/// that hold exactly the value given. One that ends ${ends} narrows it to`,
        "/// the records that hold at least, or at most, the value given in the field",
        `/// named before it, and one that ends ${contained} to the records whose text`,
        "/// there contains the text given. Any other, `limit`, `offset`, `after` and",
        "/// `sort` apart, is a 422.",
      ]
    : exact && searched
      ? [
          "/// A parameter in `FILTERS` named for a field narrows the list to the records",
          `/// that hold exactly the value given. One that ends ${contained} narrows it to`,
          "/// the records whose text in the field named before it contains the text given.",
          "/// Any other, `limit`, `offset`, `after` and `sort` apart, is a 422.",
        ]
      : exact && ranged
        ? [
            "/// A parameter in `FILTERS` named for a field narrows the list to the records",
            `/// that hold exactly the value given. One that ends ${ends} narrows it to`,
            "/// the records that hold at least, or at most, the value given in the field",
            "/// named before it. Any other, `limit`, `offset`, `after` and `sort` apart,",
            "/// is a 422.",
          ]
        : exact
          ? [
              "/// Each parameter in `FILTERS` narrows the list to the records that hold exactly",
              "/// the value given. Any other, `limit`, `offset`, `after` and `sort` apart, is",
              "/// a 422.",
            ]
          : ranged
            ? [
                `/// Each parameter in \`FILTERS\` is an end of a range: one that ends ${ends}`,
                "/// narrows the list to the records that hold at least, or at most, the value",
                "/// given in the field named before it. Any other, `limit`, `offset`, `after`",
                "/// and `sort` apart, is a 422.",
              ]
            : [
                "/// The list is narrowed by nothing, so any parameter but `limit`, `offset`,",
                "/// `after` and `sort` is a 422.",
              ];
};

const summary = (resource: Resource): Readonly<Record<Operation, string>> => ({
  list: `list     200 with a page: limit (1 to ${MAX_LIMIT}, default ${DEFAULT_LIMIT}), from an offset${
    cursored(resource) ? " or after a cursor" : ""
  }${
    narrowsList(resource) ? ", narrowed by its filters" : ""
  }, in the order \`${SORT_PARAMETER}\` asks for, or as CSV where \`Accept\` asks (limit up to ${CSV_LIMIT}, the default); 422 for a parameter it does not have`,
  read: "read     200 with the record, or 404",
  // A 409 is said only where one can be answered: a key the server mints is
  // never found taken, and `Created` is then the only way a create ends.
  create: [
    conflicts(resource)
      ? "create   201 with the record and its location, 422 with issues, or 409"
      : "create   201 with the record and its location, or 422 with issues",
    "//   create_from_csv   every record of a file or none: 201 with how many, 400 with the row, or 422 with issues and their rows",
  ].join("\n"),
  update: [
    "update   replaces: 200 with the record, 422 with issues, 404, or 412",
    "//   revise   replaces the fields a body names: 200 with the record, 422 with issues, 404, or 412",
  ].join("\n"),
  delete: pinned(resource)
    ? "remove   204, 404, 409 with what points at it, or 412"
    : "remove   204, 404, or 412",
});

/**
 * What the comment over the operations says of a version: that a record is
 * answered with one, and what a write that names one is held to.
 */
const versionSummary = (resource: Resource): readonly string[] => [
  ...(answersRecord(resource)
    ? [
        "// A record is answered with its version (`version_of`), for a binding to send as its `ETag`.",
      ]
    : []),
  ...(conditional(resource)
    ? [
        "// A write over a record takes the `If-Match` it was sent with, or `None`. With",
        "// one, it writes only over a version the header names, and answers 412 where",
        "// the record is another. With none, it writes over whatever is there.",
      ]
    : []),
  ...(answersRecord(resource) || conditional(resource) ? ["//"] : []),
];

/**
 * What puts an attempt on record. It is handed the attempt already made, as
 * the answer it came to, and reads the entry off that: what is on record
 * cannot then say anything the answer did not.
 *
 * It is a function beside the operations and not a second set of them, as the
 * TypeScript output has. There the handlers are an object, and the recording
 * ones are that object with four of its functions wrapped. Here they are free
 * functions, and what calls one is three lines away from where it would call
 * the other.
 */
const recording = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
  // Whether an entry has a place for a caller, which one declared by a
  // project's app has, and whether this resource asks who is calling. Where
  // the first is so and the second is not, it has nobody to put there.
  identified: boolean,
  guarded: boolean,
  // What the project puts on record. It changes what is said of this function
  // and nothing of what it does: a read is put on record by the lines a write
  // is, which is what makes an entry for one the same shape as for the other.
  audited: Audited | undefined,
): readonly string[] => {
  const made =
    resource.key.type === "integer"
      ? `record.${plan.key.ident}.to_string()`
      : `record.${plan.key.ident}.clone()`;
  // Whether an entry can say how many records a list handed over: there is a
  // list, and the project keeps its reads. Nowhere else is a list put on
  // record at all.
  const counts = keepsReads(audited) && supports(resource, "list");

  return [
    ...(keepsReads(audited)
      ? [
          `/// Puts a request about ${article(names.noun)} ${names.noun} on record, one that only reads as much as`,
          "/// one that changes something, and then answers it as it was going to be",
          "/// answered. What is on record is read off the answer, so it cannot say",
          "/// anything the answer did not.",
          "///",
          ...(supports(resource, "create")
            ? [
                "/// `key` is the record as the address named it, and `None` for a list, which",
                "/// names none. A create is told its record's key by nobody: what goes on",
                "/// record is the one the record got.",
              ]
            : [
                "/// `key` is the record as the address named it, and `None` for a list, which",
                "/// names none.",
              ]),
          "///",
          "/// `arrived` is how the request arrived, as the routes found out: which",
          "/// request it was and where it came from. It goes on record as it is.",
          "///",
          "/// A request that failed here, and not for anything that was sent, is on",
          "/// record too, as the 500 it is answered with. Whether it changed anything",
          "/// before it failed is then somebody's to find out, and they know to look.",
          ...(guarded
            ? [
                "///",
                "/// A request that was refused for who made it is on record as much as any",
                "/// other, with who that was: nobody, for a caller the app could not identify.",
              ]
            : []),
        ]
      : [
          `/// Puts an attempt to change ${article(names.noun)} ${names.noun} on record, and then answers it as it`,
          "/// was going to be answered. What is on record is read off the answer, so it",
          "/// cannot say anything the answer did not.",
          "///",
          "/// `key` is the record as the address named it. A create is told its record's",
          "/// key by nobody: what goes on record is the one the record got.",
          "///",
          "/// `arrived` is how the request arrived, as the routes found out: which",
          "/// request it was and where it came from. It goes on record as it is.",
          "///",
          "/// An attempt that failed here, and not for anything that was sent, is on",
          "/// record too, as the 500 it is answered with. Whether it changed anything",
          "/// before it failed is then somebody's to find out, and they know to look.",
          ...(guarded
            ? [
                "///",
                "/// An attempt that was refused for who made it is on record as much as any",
                "/// other, with who that was: nobody, for a caller the app could not identify.",
              ]
            : []),
        ]),
    "pub async fn recorded<A: Audit>(",
    "audit: &A,",
    "operation: AuditOperation,",
    ...(guarded ? ["caller: &Caller,"] : []),
    "key: Option<&str>,",
    "arrived: &Arrived,",
    `attempt: Result<${names.answer}, ${names.storageError}>,`,
    `) -> Result<${names.answer}, ${names.storageError}> {`,
    ...(supports(resource, "create")
      ? [
          "let made = match &attempt {",
          `Ok(${names.answer}::Created { record, .. }) => Some(${made}),`,
          "_ => None,",
          "};",
        ]
      : []),
    ...(counts
      ? [
          "// How many records a list handed over. Which they were is not said, nor",
          "// what was asked of the list: an entry holds nothing of what the records",
          "// hold, and a filter's value is a record's value.",
          "let returned = match &attempt {",
          `Ok(${names.answer}::Listed(page)) => Some(page.items.len()),`,
          "// As CSV, the rows the file holds.",
          `Ok(${names.answer}::Exported { rows, .. }) => Some(*rows),`,
          "_ => None,",
          "};",
        ]
      : []),
    ...(supports(resource, "create") || counts ? [""] : []),
    "audit",
    ".record(AuditEntry {",
    `resource: ${rustString(resource.slug)},`,
    "operation,",
    supports(resource, "create")
      ? "key: made.or_else(|| key.map(str::to_string)),"
      : "key: key.map(str::to_string),",
    ...(identified ? [guarded ? "caller: Some(caller.clone())," : "caller: None,"] : []),
    `status: attempt.as_ref().map_or(500, ${names.answer}::status),`,
    counts ? "returned," : "returned: None,",
    ...(supports(resource, "create")
      ? [
          "// How many records a file of them stored. A file is one entry, of a create",
          "// that names no record, and says nothing of what they hold.",
          "created: match &attempt {",
          `Ok(${names.answer}::Imported { created }) => Some(*created),`,
          "_ => None,",
          "},",
        ]
      : ["created: None,"]),
    "arrived: arrived.clone(),",
    "})",
    ".await?;",
    "",
    "attempt",
    "}",
    "",
    // The entry of a request no operation above is asked: it has no caller
    // to hand one. Made here all the same, beside `recorded`, so that the
    // one place that knows what this resource's entry holds makes every one.
    ...(guarded
      ? [
          keepsReads(audited)
            ? "/// Puts on record a request whose sender could not be found out (`identify`"
            : "/// Puts on record an attempt whose sender could not be found out (`identify`",
          "/// failed): what was asked for, of which record, and the 500 it is answered",
          "/// with, by nobody named. Not by `Caller::Anonymous`, which is a caller with no",
          "/// proof of who they are, and is refused as one: this caller may have had",
          "/// every right, and nobody found out.",
          "///",
          "/// No operation above is asked such a request, there being no caller to hand",
          "/// it. So the routes call this themselves, before they answer.",
          "pub async fn unidentified<A: Audit>(",
          "audit: &A,",
          "operation: AuditOperation,",
          "key: Option<&str>,",
          "arrived: &Arrived,",
          `) -> Result<(), ${names.storageError}> {`,
          "audit",
          ".record(AuditEntry {",
          `resource: ${rustString(resource.slug)},`,
          "operation,",
          "key: key.map(str::to_string),",
          "caller: None,",
          "status: 500,",
          "returned: None,",
          "created: None,",
          "arrived: arrived.clone(),",
          "})",
          ".await?;",
          "",
          "Ok(())",
          "}",
          "",
        ]
      : []),
  ];
};

/**
 * Whether the handlers match text against a pattern: only an end of a range is
 * read by one, and a whole number's is read without.
 */
/**
 * A write that names a record there is not, as an answer: a 422 with the
 * field, in the words the TypeScript handlers use. What is wrong with the
 * request is the field, so it is answered as any other value that cannot be
 * held is: a form shows it where the value was typed.
 */
const astrayFunction = (resource: Resource, names: RustNames): readonly string[] => [
  "/// A write that names a record there is not, as an answer. What is wrong with",
  "/// the request is the field, so it is answered as any other value that cannot",
  "/// be held is: a form shows it where the value was typed.",
  `fn astray(field: ${names.reference}) -> ${names.answer} {`,
  "let (path, message) = match field {",
  ...referenceVariants(resource).map(
    ({ field, to, variant }) =>
      `${names.reference}::${variant} => (${rustString(field)}, ${rustString(`There is no ${nounOf(to)} with this key`)}),`,
  ),
  "};",
  "",
  `${names.answer}::Refused(${names.problem}::Invalid {`,
  `issues: vec![${names.issue} {`,
  "path: path.to_string(),",
  "message: message.to_string(),",
  "}],",
  "})",
  "}",
  "",
];

const matchesPatterns = (resource: Resource): boolean =>
  rangeFields(resource).some(({ kind }) => kind !== "integer") ||
  // A day or a point in time in a cursor is read by the pattern a range's is.
  listReads(resource, "date") ||
  listReads(resource, "instant");

/**
 * What the CSV writer is held to, beside the code: the cells the TypeScript
 * output writes for the same values, the numbers above all, which serde_json
 * writes otherwise (`12.0` where JavaScript writes `12`). Last in the module,
 * where clippy wants a test module.
 */
const csvTests: readonly string[] = String.raw`
#[cfg(test)]
mod csv_tests {
    use serde_json::{json, Value};

    use super::{asks_for_csv, cell, text_cell};

    /// Text is quoted where it holds what a reader would split it at, and
    /// guarded where a spreadsheet would run it.
    #[test]
    fn writes_text_as_the_typescript_output_does() {
        assert_eq!(text_cell("plain"), "plain");
        assert_eq!(text_cell("Café ☕ 😀"), "Café ☕ 😀");
        assert_eq!(text_cell("a,b"), "\"a,b\"");
        assert_eq!(text_cell("5\" bolt"), "\"5\"\" bolt\"");
        assert_eq!(text_cell("a\r\nb"), "\"a\r\nb\"");
        assert_eq!(text_cell(" a"), "\" a\"");
        assert_eq!(text_cell("a "), "\"a \"");
        assert_eq!(text_cell(""), "\"\"");
        assert_eq!(text_cell("=1+1"), "\"'=1+1\"");
        assert_eq!(text_cell("+1"), "\"'+1\"");
        assert_eq!(text_cell("-1"), "\"'-1\"");
        assert_eq!(text_cell("@x"), "\"'@x\"");
        assert_eq!(text_cell("\t=1"), "\"'\t=1\"");
        assert_eq!(text_cell("a=b"), "a=b");
        assert_eq!(text_cell("'=1"), "\"''=1\"");
        assert_eq!(text_cell("''-1"), "\"'''-1\"");
        assert_eq!(text_cell("'a"), "'a");
        assert_eq!(text_cell("'"), "'");
    }

    /// Numbers as JavaScript writes them, a negative one unguarded, and
    /// nothing apart from empty text.
    #[test]
    fn writes_values_as_the_typescript_output_does() {
        let written = |value: Value| cell(Some(&value));

        assert_eq!(written(json!(-5)), "-5");
        assert_eq!(written(json!(12.0)), "12");
        assert_eq!(written(json!(0.1)), "0.1");
        assert_eq!(written(json!(-0.0)), "0");
        assert_eq!(written(json!(1e21)), "1e+21");
        assert_eq!(written(json!(-1e21)), "-1e+21");
        assert_eq!(written(json!(1e20)), "100000000000000000000");
        assert_eq!(written(json!(1e-7)), "1e-7");
        assert_eq!(written(json!(1.5e-6)), "0.0000015");
        assert_eq!(written(json!(123_456_789_012.0)), "123456789012");
        assert_eq!(written(json!(4_503_599_627_370_496_i64)), "4503599627370496");
        assert_eq!(written(json!(false)), "false");
        assert_eq!(written(Value::Null), "");
        assert_eq!(cell(None), "");
        assert_eq!(written(json!("")), "\"\"");
        assert_eq!(written(json!([1.0, {"n": -1.5, "at": null}])), "\"[1,{\"\"n\"\":-1.5,\"\"at\"\":null}]\"");
    }

    /// CSV where Accept names it and does not weigh JSON more, and JSON for
    /// everything else.
    #[test]
    fn reads_accept_as_the_typescript_output_does() {
        for accept in ["text/csv", "TEXT/CSV", "text/csv; charset=utf-8", "application/json;q=0.9, text/csv", "text/csv;q=0.1", " \ttext/csv \t", "application/json, text/csv", "text/csv, */*", "text/csv, */*;q=0.8", "text/csv;q=0.5, application/json;q=0.5", "text/csv;q=0.5, application/*;q=0.1, */*", "text/csv;q=0.5, application/json;q=0.4, */*", "text/csv;q=1.000, application/json;q=1", "text/html, text/csv;q=0.1", "application/json;q=0.5, text/csv;q=2", "application/json, text/csv;q=0.1234", "text/csv;q=0, text/csv", "text/csv;q=0.2, application/json;q=0.5, text/csv;q=0.9", "text/csv, application/json;q=0.5, application/json", "text/csv;q=0.9;q=0.6, application/json;q=0.5", "text/csv, application/json;q=1;q=0", "text/csv; ext=\"q=0\"", "text/csv; ext=\"a,b\"", "text/csv; ext=\"a,b\", application/json;q=0.5", "text/csv, application/json", "text/csv; ext=\"a\\\"b;q=0\"", "text/csv;q=1.000;q=1", "text/csv;q=0.5000, application/json;q=0.9", "text/csv;", "text/csv;;q=0.5", "text/csv;q=0.5,;application/json", "text/csv;q=0.5, ;application/json"] {
            assert!(asks_for_csv(Some(accept)), "{accept}");
        }
        for accept in ["", "*/*", "text/*", "application/json", "text/csv;q=0", "text/csv; Q=0.000", "text/csvx", "application/json, text/csv;q=0.1", "text/csv;q=0.8, application/json;q=0.9", "text/csv;q=0.001, application/json;q=0.002", "text/csv;q=0.5, */*", "text/csv;q=0.5, application/*;q=0.6, */*;q=0.1", "text/csv;q=0.7, application/json;q=0.5, application/json", "text/csv;q=1;q=0", "text/csv;q=0;q=1", "text/csv;q=0.9;q=0.2, application/json;q=0.5", "text/csv; ext=\"a,b\"; q=0", "text/csv; ext=\"a;b\"; q=0", "text/csv; ext=\"a\\\",b\"; q=0", "application/json; ext=\", text/csv\"", "application/json; ext=\"; q=0\", text/csv;q=0.5", "text/csv; ext=\"a", "application/json; ext=\", text/csv", "text/csv;q=0.5, application/*;q=0.6", "text/csv;q=0.8, */*;q=0.1, application/json", "text/csv;q=0., text/csv;q=0.000", ";text/csv", " ;text/csv", ";;text/csv", "text/html,;text/csv", "text/html, ;text/csv"] {
            assert!(!asks_for_csv(Some(accept)), "{accept}");
        }
        assert!(!asks_for_csv(None));
    }
}`.split("\n");

/**
 * And one more, inside that module, where a column is read back as JSON: its
 * text is written as JSON, and everything else as it is anywhere.
 */
const jsonCellTest: readonly string[] = String.raw`
    /// Text as its JSON, in quotes, where a file taken in reads JSON: never
    /// guarded, since it starts with a quote. The rest as any cell is.
    #[test]
    fn writes_text_as_its_json_where_json_is_read() {
        let written = |value: Value| super::json_cell(Some(&value));

        assert_eq!(written(json!("open")), "\"\"\"open\"\"\"");
        assert_eq!(written(json!("=1")), "\"\"\"=1\"\"\"");
        assert_eq!(written(json!("5")), "\"\"\"5\"\"\"");
        assert_eq!(written(json!("")), "\"\"\"\"\"\"");
        assert_eq!(written(json!("a\"b")), "\"\"\"a\\\"\"b\"\"\"");
        assert_eq!(written(json!(-5)), "-5");
        assert_eq!(written(json!(true)), "true");
        assert_eq!(written(json!([1])), "[1]");
        assert_eq!(written(Value::Null), "");
        assert_eq!(super::json_cell(None), "");
    }`.split("\n");

export const emitHandlers = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
  audit?: AuditSource,
  access?: AccessSource,
  // What the project puts on record: see `@formationjs/resource`'s `audit.ts`.
  // Left out, its writes, and the module is the one written before there was
  // a choice, to the character.
  audited?: Audited,
): string => {
  const reads = readsBody(resource);
  const records = putsOnRecord(resource, audited);
  const guarded = guards(access);
  // Declared here, for a resource that has nothing over it to take them from.
  const declares = records && audit === undefined;
  const found = supports(resource, "read") || supports(resource, "update");
  const plain = operations(resource, names, plan);
  const emitted: Readonly<Record<Operation, readonly string[]>> = guarded
    ? {
        list: asking(plain.list, "list"),
        read: asking(plain.read, "read"),
        create: asking(plain.create, "create"),
        // A revise is asked by the grant a replace is: both are an update.
        update: asking(plain.update, "update"),
        delete: asking(plain.delete, "delete"),
      }
    : plain;
  const modelImports = [
    // A delete answers with no record, and is held to a version of one. A list
    // names one for the rows of its CSV.
    ...(found ||
    supports(resource, "create") ||
    supports(resource, "delete") ||
    supports(resource, "list")
      ? [names.record]
      : []),
    ...(reads ? [names.input] : []),
    ...(refusesRequests(resource) ? [names.issue] : []),
    ...(addressesOne(resource) ? [names.key] : []),
    ...(reads ? [names.parse] : []),
  ];
  const repositoryImports = [
    ...(supports(resource, "create") ? [names.created] : []),
    ...(refusesImport(resource) ? [names.importRefusal, names.imported] : []),
    ...(dangles(resource) ? [names.reference] : []),
    ...(pinned(resource) ? [names.referrer] : []),
    ...(updateDangles(resource) ? [names.updated] : []),
    ...(filterFields(resource).length > 0 ? [names.filter] : []),
    ...(followed(resource) ? [followNames(names).query] : []),
    ...(supports(resource, "list") ? [names.listQuery, names.page] : []),
    // A place is named only by what reads a cursor into one.
    ...(cursored(resource) ? [names.place] : []),
    ...(rangeFields(resource).length > 0 ? [names.ranges] : []),
    ...(containsFields(resource).length > 0 ? [names.contains] : []),
    ...(supports(resource, "delete") ? [names.removed] : []),
    names.repository,
    ...(supports(resource, "update") ? [names.revised] : []),
    ...(supports(resource, "list") ? [names.sort, names.sortBy] : []),
    names.storageError,
  ];

  /**
   * Whether a point in time is read here, an end of a range or what a cursor
   * holds of one: see the emitted `instant`.
   */
  const rounds =
    rangeFields(resource).some(({ kind }) => kind === "instant") || listReads(resource, "instant");

  return [
    // `Future` is named, as the repository names it: it is in the prelude
    // from the 2024 edition on, and a module is also built by older crates.
    // A handler that takes a body takes it as a future, too.
    ...(declares || reads ? ["use std::future::Future;"] : []),
    ...(declares ? ["use std::io::Write;"] : []),
    // What an end of a range is read by: a pattern, compiled once.
    ...(matchesPatterns(resource) ? ["use std::sync::LazyLock;"] : []),
    ...(declares || reads || matchesPatterns(resource) ? [""] : []),
    ...(matchesPatterns(resource) ? ["use regress::Regex;"] : []),
    ...(refuses(resource, guarded) ? ["use serde::Serialize;"] : []),
    // A list answered as CSV reads its records as JSON values too.
    ...(reads || supports(resource, "list") ? ["use serde_json::Value;"] : []),
    // A stamp in the audit log is spelled with the first and the last. An end
    // of a range of points in time is rounded with the first three: into the
    // next second is a question for a calendar.
    ...(rounds ? ["use time::Duration;"] : []),
    ...(declares || rounds ? ["use time::OffsetDateTime;"] : []),
    ...(rounds ? ["use time::format_description::well_known::Rfc3339;"] : []),
    ...(declares ? ["use time::macros::format_description;"] : []),
    "",
    // Not every name is used in here, and each is one a binding or an app asks
    // this module for: re-exported, so that they have one place to ask.
    ...(records && audit !== undefined
      ? [`pub use ${audit.from}::{${AUDIT_NAMES.join(", ")}};`]
      : []),
    ...(guarded ? [`pub use ${access.from}::{${ACCESS_NAMES.join(", ")}};`] : []),
    ...((records && audit !== undefined) || guarded ? [""] : []),
    ...(modelImports.length > 0 ? [`use super::model::{${modelImports.join(", ")}};`] : []),
    `use super::repository::{${repositoryImports.join(", ")}};`,
    "",
    ...(declares ? auditDeclarations(`${article(names.noun)} ${names.noun}`, false, audited) : []),
    ...problem(resource, names, guarded),
    ...answer(resource, names, guarded),
    ...(guarded ? guarding(resource, names, access) : []),
    ...(reads ? body(names, supports(resource, "create")) : []),
    ...(supports(resource, "create")
      ? [...fileTypes(names), ...rowIssueStruct(names), ...csvReading(resource, names)]
      : []),
    ...(supports(resource, "list")
      ? [...listing, ...csvListing(resource, names), ...querying(resource, names, plan)]
      : []),
    ...(addressesOne(resource)
      ? [
          ...keyOf(resource, names),
          `const NOT_FOUND: ${names.answer} = ${names.answer}::Refused(${names.problem}::NotFound);`,
          "",
        ]
      : []),
    ...versioning(resource, names),
    ...(supports(resource, "update")
      ? [
          "/// What a revise came to, as an answer. A replace that was held to a version",
          "/// is a revise to the repository, and is answered the same way.",
          `fn revised_as(revised: ${names.revised}<${names.problem}>) -> ${names.answer} {`,
          "match revised {",
          `${names.revised}::Revised(record) => ${names.answer}::Found(record),`,
          `${names.revised}::Refused(problem) => ${names.answer}::Refused(problem),`,
          `${names.revised}::Missing => NOT_FOUND,`,
          ...(dangles(resource) ? [`${names.revised}::Dangling(field) => astray(field),`] : []),
          "}",
          "}",
          "",
        ]
      : []),
    ...(pinned(resource)
      ? [
          "/// What a remove came to, as an answer: asked about first or not, it is",
          "/// refused alike for what points at the record.",
          `fn removed_as(removed: ${names.removed}<${names.problem}>) -> ${names.answer} {`,
          "match removed {",
          `${names.removed}::Removed => ${names.answer}::Removed,`,
          `${names.removed}::Refused(problem) => ${names.answer}::Refused(problem),`,
          `${names.removed}::Missing => NOT_FOUND,`,
          `${names.removed}::Referenced(by) => ${names.answer}::Refused(${names.problem}::Referenced { by }),`,
          "}",
          "}",
          "",
        ]
      : []),
    ...(dangles(resource) ? astrayFunction(resource, names) : []),
    ...(supports(resource, "create") ? encoded : []),
    ...(reads
      ? [
          ...storable(names),
          ...undatable(resource, names, plan),
          ...unaddressable(resource, names),
          ...accepted(resource, names, plan),
          ...(supports(resource, "update") ? revising(resource, names) : []),
        ]
      : []),
    `// What each operation on ${article(names.noun)} ${names.noun} answers, with no web framework in it:`,
    "//",
    ...resource.operations.map((operation) => `//   ${summary(resource)[operation]}`),
    "//",
    ...versionSummary(resource),
    ...(reads
      ? [
          "// Each takes a request's parts as plain values (a key as the text in the URL,",
          `// a body as a \`${names.body}\` still to be read) and resolves an answer. An \`Err\``,
          "// is storage failing, never something a client sent.",
          "//",
          "// A body is waited for last: after the key is known to be one, and before",
          "// anything is asked of the repository. What refuses a request without its",
          "// body does so without the body being read.",
        ]
      : [
          "// Each takes a request's parts as plain values and resolves an answer. An",
          "// `Err` is storage failing, never something a client sent.",
        ]),
    ...(guarded
      ? [
          "//",
          "// Each takes the caller first, and asks whether that caller may before it",
          "// looks at anything else. A caller who may not is told nothing else about",
          "// the request or the record.",
        ]
      : []),
    "",
    ...resource.operations.flatMap((operation) => emitted[operation]),
    ...(records ? recording(resource, names, plan, audit !== undefined, guarded, audited) : []),
    // After everything a list has, which it is written with: the header is read as
    // the CSV is asked for, a place is made as a cursor is, and whoever follows is
    // asked what whoever lists is.
    ...(followed(resource)
      ? followHandlers(resource, names, plan, {
          guarded,
          reads: records && keepsReads(audited),
          identified: audit !== undefined,
          ...(audit === undefined ? {} : { from: audit.from }),
        })
      : []),
    ...(supports(resource, "list")
      ? csvSpelled(resource).length === 0
        ? csvTests
        : [...csvTests.slice(0, -1), ...jsonCellTest, "}"]
      : []),
    ...(followed(resource) ? followHandlerTests : []),
  ].join("\n");
};
