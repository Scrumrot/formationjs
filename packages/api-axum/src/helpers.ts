import { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/core";

import type { RustNames } from "./names.js";

/**
 * The small functions a model module's readers are written in.
 *
 * They are emitted into each resource's own module, and only the ones that
 * module uses: generated Rust is the project's own code with nothing of
 * formation's to depend on, and Rust reports a function nobody calls. So each
 * helper names what it calls in turn, and a module gets what its fields reach.
 *
 * What each one accepts is not a matter of taste. A service generated from
 * the same schema in TypeScript checks it with Zod, and a client must not be
 * able to tell which of the two it is talking to. The patterns below are
 * Zod's own, and the order in which checks run, which of them stop the rest
 * and what each says are Zod's too. `examples/golden-api` holds the two
 * services to one answer, body by body.
 */

export type HelperId =
  | "refuse"
  | "kindOf"
  | "mistyped"
  | "under"
  | "optional"
  | "blank"
  | "nullable"
  | "defaulted"
  | "object"
  | "anything"
  | "something"
  | "boolean"
  | "found"
  | "text"
  | "email"
  | "uuid"
  | "url"
  | "date"
  | "dateTime"
  | "number"
  | "whole"
  | "named"
  | "numbered"
  | "listed"
  | "list"
  // Not functions: the rules of text and of a list with none stated, which a
  // reader that states only some takes the rest from (`Text::ANY`).
  | "anyText"
  | "anyList";

/**
 * All a helper is written with of a resource's names: the type an issue is.
 * Nothing a helper *declares* is named for the resource, which is what lets
 * the names they declare be read off their source once, below, for every
 * resource there will ever be.
 */
type HelperNames = Pick<RustNames, "issue">;

type Helper = Readonly<{
  id: HelperId;
  /** The helpers this one calls. */
  needs: readonly HelperId[];
  /** Its lines, given every helper the module uses: some declare a part only another asks for. */
  source: (names: HelperNames, wanted: ReadonlySet<HelperId>) => readonly string[];
}>;

// Zod's own patterns, which core keeps (`formats.ts`) because the Resource
// IR asks them too: the text a Rust service matches against is the text the
// TypeScript one does, and the test that compares it with the installed Zod
// is in `@formationjs/schema-zod`. They are passed on from here because this
// package's callers have always found them here.
export { ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID };

/**
 * The expression a pattern's static is made by: the pattern compiled as
 * JavaScript compiles it, flags and all, beside whether one of them is `u`,
 * which says how text is read against it (`found`). Written out at each
 * static and not as a function of the module's, which a module with text and
 * no pattern would declare and never call.
 */
export const compiledAs = (source: string, flags: string): string =>
  `${flags === "" ? `Regex::new(${source})` : `Regex::with_flags(${source}, "${flags}")`}.ok().map(|regex| (regex, ${String(flags.includes("u"))}))`;

/** A pattern as a Rust raw string. None of Zod's holds `"#`, which is what would end one early. */
const raw = (pattern: string): string => `r#"${pattern}"#`;

const pattern = (name: string, source: string): readonly string[] => [
  `static ${name}: Pattern = LazyLock::new(|| ${compiledAs(raw(source), "")});`,
  "",
];

const HELPERS: readonly Helper[] = [
  {
    id: "refuse",
    needs: [],
    source: (names) => [
      `fn refuse(issues: &mut Vec<${names.issue}>, path: &str, message: impl Into<String>) {`,
      `issues.push(${names.issue} {`,
      "path: path.to_string(),",
      "message: message.into(),",
      "});",
      "}",
      "",
    ],
  },
  {
    id: "kindOf",
    needs: [],
    source: () => [
      "/// What a value is, in the word a message names it by. A property that is not",
      '/// there is "undefined", which is what it is to the client that left it out.',
      "fn kind_of(value: Option<&Value>) -> &'static str {",
      "match value {",
      'None => "undefined",',
      'Some(Value::Null) => "null",',
      'Some(Value::Bool(_)) => "boolean",',
      'Some(Value::Number(_)) => "number",',
      'Some(Value::String(_)) => "string",',
      'Some(Value::Array(_)) => "array",',
      'Some(Value::Object(_)) => "object",',
      "}",
      "}",
      "",
    ],
  },
  {
    id: "mistyped",
    needs: ["refuse", "kindOf"],
    source: (names) => [
      `fn mistyped(issues: &mut Vec<${names.issue}>, path: &str, expected: &str, value: Option<&Value>) {`,
      "refuse(",
      "issues,",
      "path,",
      'format!("Invalid input: expected {expected}, received {}", kind_of(value)),',
      ");",
      "}",
      "",
    ],
  },
  {
    id: "under",
    needs: [],
    source: () => [
      "fn under(path: &str, key: &str) -> String {",
      "if path.is_empty() {",
      "key.to_string()",
      "} else {",
      'format!("{path}.{key}")',
      "}",
      "}",
      "",
    ],
  },
  {
    id: "optional",
    needs: [],
    source: () => [
      "/// A property that may be left out: `Some(None)` when it was.",
      "fn optional<T>(",
      "value: Option<&Value>,",
      "read: impl FnOnce(Option<&Value>) -> Option<T>,",
      ") -> Option<Option<T>> {",
      "match value {",
      "None => Some(None),",
      "value => read(value).map(Some),",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "blank",
    needs: [],
    source: () => [
      "/// A property that may be left out or sent as null. Storage has one blank, so",
      "/// both are read as the same thing: nothing.",
      "fn blank<T>(",
      "value: Option<&Value>,",
      "read: impl FnOnce(Option<&Value>) -> Option<T>,",
      ") -> Option<Option<T>> {",
      "match value {",
      "None | Some(Value::Null) => Some(None),",
      "value => read(value).map(Some),",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "nullable",
    needs: [],
    source: () => [
      "/// A value that may be null: `Some(None)` when it is.",
      "fn nullable<T>(",
      "value: Option<&Value>,",
      "read: impl FnOnce(Option<&Value>) -> Option<T>,",
      ") -> Option<Option<T>> {",
      "match value {",
      "Some(Value::Null) => Some(None),",
      "value => read(value).map(Some),",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "defaulted",
    needs: [],
    source: () => [
      "/// A property that may be left out, and is then what the schema says it is by",
      "/// default.",
      "fn defaulted<T>(",
      "value: Option<&Value>,",
      "default: T,",
      "read: impl FnOnce(Option<&Value>) -> Option<Option<T>>,",
      ") -> Option<Option<T>> {",
      "match value {",
      "None => Some(Some(default)),",
      "value => read(value),",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "object",
    needs: ["mistyped"],
    source: (names) => [
      "fn object<'a>(",
      "value: Option<&'a Value>,",
      "path: &str,",
      `issues: &mut Vec<${names.issue}>,`,
      ") -> Option<&'a Map<String, Value>> {",
      "match value {",
      "Some(Value::Object(fields)) => Some(fields),",
      "value => {",
      'mistyped(issues, path, "object", value);',
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "anything",
    needs: [],
    source: () => [
      "/// A value the schema gives no type, kept as the JSON it is. It may be left",
      "/// out, and storage has one blank: sent as null, it is left out too.",
      "fn anything(value: Option<&Value>) -> Option<Value> {",
      "value.filter(|value| !value.is_null()).cloned()",
      "}",
      "",
    ],
  },
  {
    id: "something",
    needs: ["refuse"],
    source: (names) => [
      "/// A value the schema gives no type, kept as the JSON it is, null included.",
      "/// All it has to do is be there.",
      `fn something(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>) -> Option<Value> {`,
      "if value.is_none() {",
      'refuse(issues, path, "Invalid input: expected nonoptional, received undefined");',
      "}",
      "",
      "value.cloned()",
      "}",
      "",
    ],
  },
  {
    id: "boolean",
    needs: ["mistyped"],
    source: (names) => [
      `fn boolean(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>) -> Option<bool> {`,
      "match value {",
      "Some(Value::Bool(value)) => Some(*value),",
      "value => {",
      'mistyped(issues, path, "boolean", value);',
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "found",
    needs: [],
    source: () => [
      "/// A pattern, compiled the first time it is asked about, beside whether that",
      "/// was with its `u` flag. One that does not compile is held as nothing, and",
      "/// is found in nothing: a schema's pattern is somebody's text, and a server",
      "/// does not stop for it.",
      "type Pattern = LazyLock<Option<(Regex, bool)>>;",
      "",
      "/// Whether a pattern is found in text, read the way the schema's own validator",
      "/// reads it. Without the `u` flag that is one UTF-16 code unit at a time, so",
      "/// that `.` is half of an emoji and `\\d` is an ASCII digit. With it, a",
      "/// character is read whole, both its halves together: read by halves, a",
      "/// pattern that names a letter outside the first sixty-five thousand found it",
      "/// in no text, and one that counts characters counted such a letter twice.",
      "fn found(pattern: &Option<(Regex, bool)>, text: &str) -> bool {",
      "let units: Vec<u16> = text.encode_utf16().collect();",
      "",
      "pattern.as_ref().is_some_and(|(pattern, whole)| {",
      "if *whole {",
      "pattern.find_from_utf16(&units, 0).next().is_some()",
      "} else {",
      "pattern.find_from_ucs2(&units, 0).next().is_some()",
      "}",
      "})",
      "}",
      "",
    ],
  },
  {
    id: "text",
    needs: ["refuse", "mistyped", "found"],
    source: (names, wanted) => [
      "/// What a format reads text as, or `None` for text that is not of the format.",
      "/// A URL is read without the whitespace around it; the others as they are.",
      "type Format = fn(&str) -> Option<String>;",
      "",
      "/// The rules text is held to, each with what it says when it is broken.",
      "struct Text {",
      "format: Option<(Format, &'static str)>,",
      "min: Option<(usize, &'static str)>,",
      "max: Option<(usize, &'static str)>,",
      "pattern: Option<(&'static Pattern, &'static str)>,",
      "}",
      "",
      // Only where a reader takes a rule from it: one that states every rule
      // takes none, and a constant nothing reads is one the compiler reports.
      ...(wanted.has("anyText")
        ? [
            "impl Text {",
            "const ANY: Text = Text {",
            "format: None,",
            "min: None,",
            "max: None,",
            "pattern: None,",
            "};",
            "}",
            "",
          ]
        : []),
      "/// Text, checked against every rule it has: a value that breaks two is told",
      "/// both. Its length is counted in characters (code points), so an emoji is one.",
      `fn text(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, rules: &Text) -> Option<String> {`,
      "let Some(Value::String(sent)) = value else {",
      "match rules.format {",
      "Some((_, message)) => refuse(issues, path, message),",
      'None => mistyped(issues, path, "string", value),',
      "}",
      "return None;",
      "};",
      "let before = issues.len();",
      "let read = match rules.format {",
      "None => sent.clone(),",
      "Some((format, message)) => format(sent).unwrap_or_else(|| {",
      "refuse(issues, path, message);",
      "sent.clone()",
      "}),",
      "};",
      "let length = read.chars().count();",
      "",
      "if let Some((_, message)) = rules.min.filter(|(min, _)| length < *min) {",
      "refuse(issues, path, message);",
      "}",
      "if let Some((_, message)) = rules.max.filter(|(max, _)| length > *max) {",
      "refuse(issues, path, message);",
      "}",
      "if let Some((_, message)) = rules.pattern.filter(|(pattern, _)| !found(pattern, &read)) {",
      "refuse(issues, path, message);",
      "}",
      "",
      "(issues.len() == before).then_some(read)",
      "}",
      "",
    ],
  },
  {
    id: "email",
    needs: ["found"],
    source: () => [
      ...pattern("EMAIL", ZOD_EMAIL),
      "fn email(text: &str) -> Option<String> {",
      "found(&EMAIL, text).then(|| text.to_string())",
      "}",
      "",
    ],
  },
  {
    id: "uuid",
    needs: ["found"],
    source: () => [
      ...pattern("UUID", ZOD_UUID),
      "/// A uuid of any version the standard defines, in either case.",
      "fn uuid(text: &str) -> Option<String> {",
      "found(&UUID, text).then(|| text.to_string())",
      "}",
      "",
    ],
  },
  {
    id: "url",
    needs: [],
    source: () => [
      "/// The whitespace a URL may have around it, which is what JavaScript's",
      "/// `trim` takes off: the schema's own validator is written in it.",
      "fn is_space(character: char) -> bool {",
      "matches!(",
      "character,",
      "'\\u{0009}'..='\\u{000D}'",
      "| '\\u{0020}'",
      "| '\\u{00A0}'",
      "| '\\u{1680}'",
      "| '\\u{2000}'..='\\u{200A}'",
      "| '\\u{2028}'",
      "| '\\u{2029}'",
      "| '\\u{202F}'",
      "| '\\u{205F}'",
      "| '\\u{3000}'",
      "| '\\u{FEFF}'",
      ")",
      "}",
      "",
      "/// A URL, as the URL standard reads one. It is kept without the whitespace",
      "/// around it and without the tabs and line breaks the standard ignores.",
      "fn url(text: &str) -> Option<String> {",
      "let trimmed = text.trim_matches(is_space);",
      "",
      "url::Url::parse(trimmed).ok().map(|_| {",
      "trimmed",
      ".chars()",
      ".filter(|character| !matches!(character, '\\t' | '\\n' | '\\r'))",
      ".collect()",
      "})",
      "}",
      "",
    ],
  },
  {
    id: "date",
    needs: ["refuse", "found"],
    source: (names) => [
      ...pattern("DATE", ZOD_DATE),
      "/// A calendar day as ISO text: `2030-01-21`. A day no calendar has (the 30th",
      "/// of February) is refused.",
      `fn date(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, message: &str) -> Option<String> {`,
      "match value {",
      "Some(Value::String(text)) if found(&DATE, text) => Some(text.clone()),",
      "_ => {",
      "refuse(issues, path, message);",
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "dateTime",
    needs: ["refuse", "found"],
    source: (names) => [
      ...pattern("DATE_TIME", ZOD_DATE_TIME),
      "/// An instant as ISO text in UTC: `2030-01-21T09:30:00Z`, with any number of",
      "/// digits after the seconds.",
      `fn date_time(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, message: &str) -> Option<String> {`,
      "match value {",
      "Some(Value::String(text)) if found(&DATE_TIME, text) => Some(text.clone()),",
      "_ => {",
      "refuse(issues, path, message);",
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "number",
    needs: ["refuse"],
    source: (names) => [
      "/// The rules a number is held to. `message` is what anything that is not a",
      "/// number at all is answered with. `min` and `max` are themselves allowed;",
      "/// `above` and `below` are not.",
      "struct Number {",
      "message: &'static str,",
      "whole: Option<&'static str>,",
      "min: Option<(f64, &'static str)>,",
      "above: Option<(f64, &'static str)>,",
      "max: Option<(f64, &'static str)>,",
      "below: Option<(f64, &'static str)>,",
      "step: Option<(f64, &'static str)>,",
      "}",
      "",
      "impl Number {",
      "const fn of(message: &'static str) -> Number {",
      "Number {",
      "message,",
      "whole: None,",
      "min: None,",
      "above: None,",
      "max: None,",
      "below: None,",
      "step: None,",
      "}",
      "}",
      "}",
      "",
      "/// The largest whole number a JSON number carries exactly: 2^53 - 1.",
      "const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;",
      "",
      `fn number(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, rules: &Number) -> Option<f64> {`,
      "let Some(sent) = value.and_then(Value::as_f64) else {",
      "refuse(issues, path, rules.message);",
      "return None;",
      "};",
      "let before = issues.len();",
      "",
      "if let Some(message) = rules.whole {",
      "if sent.fract() != 0.0 {",
      "// Nothing else is asked of a number that is not whole.",
      "refuse(issues, path, message);",
      "return None;",
      "}",
      "if sent.abs() > MAX_SAFE_INTEGER {",
      "refuse(issues, path, message);",
      "}",
      "}",
      "if let Some((_, message)) = rules.min.filter(|(min, _)| sent < *min) {",
      "refuse(issues, path, message);",
      "}",
      "if let Some((_, message)) = rules.above.filter(|(above, _)| sent <= *above) {",
      "refuse(issues, path, message);",
      "}",
      "if let Some((_, message)) = rules.max.filter(|(max, _)| sent > *max) {",
      "refuse(issues, path, message);",
      "}",
      "if let Some((_, message)) = rules.below.filter(|(below, _)| sent >= *below) {",
      "refuse(issues, path, message);",
      "}",
      "// A decimal step is not exact in binary (0.3 is not three times 0.1), so",
      "// the quotient may miss a whole number by a few rounding errors of its",
      "// own size.",
      "let uneven = |step: f64| {",
      "let ratio = sent / step;",
      "",
      "(ratio - ratio.round()).abs() >= 4.0 * f64::EPSILON * ratio.abs().max(1.0)",
      "};",
      "",
      "if let Some((_, message)) = rules.step.filter(|(step, _)| uneven(*step)) {",
      "refuse(issues, path, message);",
      "}",
      "",
      "(issues.len() == before).then_some(sent)",
      "}",
      "",
    ],
  },
  {
    id: "whole",
    needs: ["number"],
    source: (names) => [
      `fn whole(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, rules: &Number) -> Option<i64> {`,
      "// Checked to be whole and within 2^53, so the conversion loses nothing.",
      "number(value, path, issues, rules).map(|value| value as i64)",
      "}",
      "",
    ],
  },
  {
    id: "named",
    needs: ["refuse"],
    source: (names) => [
      "/// The option a value names, out of the text the schema lists.",
      `fn named<T: Clone>(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, options: &[(&str, T)], message: &str) -> Option<T> {`,
      "let chosen = value",
      ".and_then(Value::as_str)",
      ".and_then(|sent| options.iter().find(|(option, _)| *option == sent));",
      "",
      "match chosen {",
      "Some((_, chosen)) => Some(chosen.clone()),",
      "None => {",
      "refuse(issues, path, message);",
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "numbered",
    needs: ["refuse"],
    source: (names) => [
      "/// The option a value is, out of the numbers the schema lists.",
      `fn numbered<T: Clone>(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, options: &[(f64, T)], message: &str) -> Option<T> {`,
      "let chosen = value",
      ".and_then(Value::as_f64)",
      ".and_then(|sent| options.iter().find(|(option, _)| *option == sent));",
      "",
      "match chosen {",
      "Some((_, chosen)) => Some(chosen.clone()),",
      "None => {",
      "refuse(issues, path, message);",
      "None",
      "}",
      "}",
      "}",
      "",
    ],
  },
  {
    id: "listed",
    needs: ["refuse"],
    source: (names) => [
      "/// A value that is one of those the schema lists, text and numbers among them.",
      `fn listed(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, options: &[Value], message: &str) -> Option<Value> {`,
      "let chosen = value.filter(|sent| {",
      "options.iter().any(|option| match (option, sent) {",
      "(Value::Number(option), Value::Number(sent)) => option.as_f64() == sent.as_f64(),",
      "(option, sent) => option == *sent,",
      "})",
      "});",
      "",
      "if chosen.is_none() {",
      "refuse(issues, path, message);",
      "}",
      "",
      "chosen.cloned()",
      "}",
      "",
    ],
  },
  {
    id: "list",
    needs: ["refuse", "mistyped", "under"],
    source: (names, wanted) => [
      "/// The rules a list is held to.",
      "struct List {",
      "min: Option<(usize, &'static str)>,",
      "max: Option<(usize, &'static str)>,",
      "}",
      "",
      // Only where a reader takes a rule from it: one that states every rule
      // takes none, and a constant nothing reads is one the compiler reports.
      ...(wanted.has("anyList")
        ? ["impl List {", "const ANY: List = List {", "min: None,", "max: None,", "};", "}", ""]
        : []),
      `fn list<T>(value: Option<&Value>, path: &str, issues: &mut Vec<${names.issue}>, rules: &List, read: impl Fn(Option<&Value>, &str, &mut Vec<${names.issue}>) -> Option<T>) -> Option<Vec<T>> {`,
      "let Some(Value::Array(sent)) = value else {",
      'mistyped(issues, path, "array", value);',
      "return None;",
      "};",
      "",
      "// A list that is too long is refused for that and not read: what is wrong",
      "// with each of ten thousand items is not worth saying.",
      "if let Some((_, message)) = rules.max.filter(|(max, _)| sent.len() > *max) {",
      "refuse(issues, path, message);",
      "return None;",
      "}",
      "",
      "let before = issues.len();",
      "let items: Vec<Option<T>> = sent",
      ".iter()",
      ".enumerate()",
      ".map(|(index, item)| read(Some(item), &under(path, &index.to_string()), issues))",
      ".collect();",
      "",
      "if let Some((_, message)) = rules.min.filter(|(min, _)| sent.len() < *min) {",
      "refuse(issues, path, message);",
      "}",
      "",
      "if issues.len() == before {",
      "items.into_iter().collect()",
      "} else {",
      "None",
      "}",
      "}",
      "",
    ],
  },
  // The two that are no function. Each is declared by the helper whose rules
  // it is, in that helper's place, so it has no lines of its own here: asking
  // for one is what makes that helper write it.
  { id: "anyText", needs: ["text"], source: () => [] },
  { id: "anyList", needs: ["list"], source: () => [] },
];

// ---- What the helpers declare -------------------------------------------------
//
// A model module declares its own names beside the helpers': a reader per
// struct, a static per pattern, a type per object, and a local per field in
// every reader. Each of those is named after somebody's schema, and each has
// to be a name no helper has. `title` read by `text(...)` after a field
// called `text` was read into a local of that name calls a `String`.
//
// So the names are read off the source above, and not kept in a list beside
// it: a list is right until the day a helper is added, and what it then gets
// wrong is somebody's service not compiling. Every helper's lines are read,
// whichever of them a module would be given, because what a field is called
// in Rust should not change when another field is added to its schema.

/** Every line the helpers are written in. The issue type's name is the only one of a resource's they hold, and they declare nothing by it. */
const HELPER_LINES: readonly string[] = HELPERS.flatMap((helper) =>
  // With every helper wanted, so that every part of each is among the lines.
  helper.source({ issue: "Issue" }, new Set(HELPERS.map((each) => each.id))),
);

/** The names declared by the lines that begin a declaration of some kind, each once. */
const declaredBy = (declaration: RegExp): readonly string[] => [
  ...new Set(HELPER_LINES.flatMap((line) => declaration.exec(line)?.[1] ?? [])),
];

/**
 * The functions the helpers declare. No reader is given one of these names,
 * and no local in a reader either.
 *
 * One declared inside an `impl` is among them (`Number::of`), though nothing
 * calls it by its bare name. The lines here are not indented, so the two
 * cannot be told apart, and they do not need to be: a name too many costs a
 * local an underscore, and a name too few costs a compile.
 */
export const HELPER_FUNCTIONS: readonly string[] = declaredBy(
  /^(?:pub )?(?:const )?(?:async )?fn ([A-Za-z_][A-Za-z0-9_]*)/,
);

/**
 * The statics and constants the helpers declare (`EMAIL`, `MAX_SAFE_INTEGER`),
 * which a field's own pattern is therefore not named. One declared inside an
 * `impl` is among them (`Text::ANY`), for the reason a function is.
 */
export const HELPER_STATICS: readonly string[] = declaredBy(
  /^(?:pub )?(?:static|const) ([A-Za-z_][A-Za-z0-9_]*):/,
);

/** The types the helpers declare (`Pattern`, `Text`), which nothing a schema names is called. */
export const HELPER_TYPES: readonly string[] = declaredBy(
  /^(?:pub )?(?:type|struct|enum|trait) ([A-Za-z_][A-Za-z0-9_]*)/,
);

/**
 * How many fields a struct of rules the helpers declare has (`Text`, `List`),
 * counted off the declaration: the lines between the one that opens it and
 * the one that closes it. A reader that states every one of them has nothing
 * left to take from the struct's `ANY`, and must not say it does (see `rules`
 * in `emit-model.ts`). Counted and not written down, so that a rule added to
 * a struct here is a rule the emitter already knows of.
 */
export const helperFieldCount = (struct: string): number => {
  const opens = HELPER_LINES.indexOf(`struct ${struct} {`);

  return opens === -1 ? 0 : HELPER_LINES.indexOf("}", opens) - opens - 1;
};

const byId = new Map(HELPERS.map((helper) => [helper.id, helper]));

const reach = (
  wanted: readonly HelperId[],
  reached: ReadonlySet<HelperId>,
): ReadonlySet<HelperId> =>
  wanted.reduce<ReadonlySet<HelperId>>(
    (seen, id) => (seen.has(id) ? seen : reach(byId.get(id)?.needs ?? [], new Set([...seen, id]))),
    reached,
  );

/** Whether any of the helpers a module uses compiles a pattern. */
export const usesPatterns = (used: readonly HelperId[]): boolean =>
  reach(used, new Set()).has("found");

/** The source of every helper a module uses, and of what those call, in one fixed order. */
export const helperSource = (used: readonly HelperId[], names: HelperNames): readonly string[] => {
  const wanted = reach(used, new Set());

  return HELPERS.filter((helper) => wanted.has(helper.id)).flatMap((helper) =>
    helper.source(names, wanted),
  );
};
