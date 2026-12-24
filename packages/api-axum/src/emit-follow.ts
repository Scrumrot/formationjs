import type { Resource } from "@formationjs/resource";
import {
  containsFields,
  filterFields,
  narrowsList,
  ownOrderFields,
  rangeFields,
} from "@formationjs/resource";
import {
  CSV_MEDIA_TYPE,
  EVENTS_MEDIA_TYPE,
  FOLLOW,
  NOT_FOLLOWED,
  UNFOLLOWED_PARAMETERS,
} from "@formationjs/server-kit";

import { mayName } from "./emit-access.js";
import type { ModelPlan } from "./emit-model.js";
import type { AxumLogs } from "./logs.js";
import { sayFailed } from "./logs.js";
import type { RustNames } from "./names.js";
import { rustString } from "./rust.js";

/**
 * Following a list, in Rust: what the modules of a resource whose list can be
 * followed (`Resource.followed`) have in them besides, and nothing of any
 * other's. A resource that is not followed is written as it was, to the byte.
 *
 * It is the followed list of the TypeScript output
 * (`@formationjs/server-kit`'s `emit-follow.ts`, which says why it is made of
 * statements and not of records pushed to a connection), with the same bytes
 * on the wire, the same limits and the same refusals. Every number and every
 * sentence a caller is sent is taken from there and none is typed again.
 * `examples/golden-rust/spec/following.test.ts` tells both the same stories
 * and holds what the two send to each other, chunk for chunk.
 *
 * It keeps to turns. A record is sent at the next turn of whoever follows,
 * which comes every two seconds, and a write in the same process makes nobody
 * look sooner: there is no wake here yet. So `"wake": "never"` is what every
 * followed list on this target is, and `"wake": "shows-writes"` is refused.
 *
 * What a follower is sent is what the same caller's list would give them. A
 * turn asks who is calling again, puts them to the question a list puts
 * (`refusal`, with the list's own grant), and asks the repository for the
 * list's own records in the list's own order (`follow`, which in memory is
 * `list` itself and in Postgres the list's statement). Nothing read in one
 * turn is sent in another, and nothing is remembered of who was calling: a
 * turn is handed an `Allowed`, which only the question makes, and uses it up.
 *
 * Three things differ from the TypeScript output, and each is Rust's way of
 * saying the same thing.
 *
 * - **A connection is a value.** There is no stream to enqueue into. The
 *   handlers answer with the first chunk and a value whose `next` waits for
 *   the turn and gives the chunk after it. The routes poll it as the body of
 *   the answer, so a turn begins only when the server asks for more.
 * - **A hang-up is a drop.** Nothing is aborted: the value is dropped, and its
 *   place among the connections is given up by what holds it (`Drop`),
 *   wherever that happens. A request dropped before it was answered holds no
 *   place either.
 * - **A statement outlives whoever asked.** A database goes on with a
 *   statement after the task that sent it is gone. So each statement is a
 *   task of its own that holds its place at the gate until it ends, and
 *   hanging up cannot put more than the gate's number in flight.
 */

/** Whether a resource's list can be followed. */
export const followed = (resource: Resource): boolean => resource.followed === true;

/** The types a followed resource declares, each its name with a word of the generator's. */
export type FollowNames = Readonly<{
  /** What one statement of a followed list asks: `OrderFollowQuery`. */
  query: string;
  /** The connections that follow the list in this process: `OrderFollowers`. */
  followers: string;
  /** What they are counted in: `OrderOpen`. */
  open: string;
  /** One connection's place among them, given up when it is dropped: `OrderFollowing`. */
  place: string;
  /** What a refusal to open one more says went wrong: `OrderFollowProblem`. */
  problem: string;
  /** What a request to follow is answered with: `OrderFollowed`. */
  answer: string;
  /** The events still to come: `OrderEvents`. */
  events: string;
  /** What a connection holds between two turns: `OrderTurns`. */
  turns: string;
  /** What waiting for the next chunk came to: `OrderNext`. */
  next: string;
}>;

export const followNames = (names: RustNames): FollowNames => ({
  query: `${names.record}FollowQuery`,
  followers: `${names.record}Followers`,
  open: `${names.record}Open`,
  place: `${names.record}Following`,
  problem: `${names.record}FollowProblem`,
  answer: `${names.record}Followed`,
  events: `${names.record}Events`,
  turns: `${names.record}Turns`,
  next: `${names.record}Next`,
});

/**
 * The names a followed resource's modules use besides `TAKEN_TYPE_NAMES`.
 *
 * Apart from that list, and refused only of a resource that is followed, for
 * the reason `FOLLOWED_NAMES` in `@formationjs/resource` is apart: a name
 * every Rust module uses has always been refused, and these are new. A
 * project with a resource called `Allowed` was generated yesterday and still
 * is, for as long as nobody asks to follow it.
 *
 * `Followed`, `FollowedTurn` and `Following` are used here too, and are
 * refused of every followed resource already, whatever language serves it.
 */
export const FOLLOWED_TYPE_NAMES: readonly string[] = ["Allowed", "Elapsed", "FollowClock"];

const FOLLOWED_TAKEN: ReadonlySet<string> = new Set(FOLLOWED_TYPE_NAMES);

export const isFollowedTypeName = (name: string): boolean => FOLLOWED_TAKEN.has(name);

/** How the handlers of a followed resource are written: what the project says of callers and of the record. */
export type Following = Readonly<{
  /** Whether the list asks who is calling. */
  guarded: boolean;
  /** Whether a list is put on record, and so each batch that is sent. */
  reads: boolean;
  /** Whether an entry has a place for a caller: one declared by a project's app has. */
  identified: boolean;
  /**
   * The module that declares `Following`, as a path from the crate
   * (`crate::app`), where something stands over the resource. Left out, the
   * resource's own handlers declare it.
   */
  from?: string;
}>;

/** A number as Rust writes one, with an underscore at each thousand: `30_000`. */
const grouped = (value: number): string => value.toLocaleString("en-US").replaceAll(",", "_");

/** The same as a float, which is what milliseconds are counted in here. */
const milliseconds = (value: number): string => `${grouped(value)}.0`;

/** The first moment of the year 1, and the last of the year 9999: what a stamp can be spelled between. */
const FIRST_MOMENT = -62_135_596_800_000;
const LAST_MOMENT = 253_402_300_799_999;

const BOXED_ERROR = "Box<dyn std::error::Error + Send + Sync>";
const WAITING = "std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>>";

/**
 * What following is given by whoever runs the service, and the clock it goes
 * by: declared once, by whoever stands over the resources, for the reason the
 * audit types are (`emit-audit.ts`). In a project that is its app module, and
 * a resource generated on its own declares them in its handlers.
 *
 * Everything that names tokio is here, by its whole path, so that no module
 * imports a name of it.
 */
export const followDeclarations: readonly string[] = [
  "/// The time a followed list goes by: a clock in milliseconds that never goes",
  "/// back, and a pause. The process's own is used where none is handed over",
  "/// (`Following::timed_by`). A test hands over its own, and then no test sleeps.",
  "pub trait FollowClock: Send + Sync + 'static {",
  "/// This moment, in milliseconds since the start of 1970.",
  "fn now(&self) -> f64;",
  "/// A pause of so many milliseconds, counted from when this is called.",
  `fn wait(&self, milliseconds: f64) -> ${WAITING};`,
  "}",
  "",
  "/// The process's own clock: when it started, and how long ago that was.",
  "struct Elapsed {",
  "origin: f64,",
  "since: std::time::Instant,",
  "}",
  "",
  "impl FollowClock for Elapsed {",
  "fn now(&self) -> f64 {",
  "self.origin + self.since.elapsed().as_secs_f64() * 1000.0",
  "}",
  "",
  `fn wait(&self, milliseconds: f64) -> ${WAITING} {`,
  "// A time that is no time at all is no wait, and never a panic.",
  "let pause = std::time::Duration::try_from_secs_f64(milliseconds / 1000.0).unwrap_or_default();",
  "",
  "Box::pin(tokio::time::sleep(pause))",
  "}",
  "}",
  "",
  "/// What following a list is given by whoever runs the service. `default()` is",
  "/// all of it left out, and each part is said by a method of its own.",
  "///",
  "/// `until` is handed what says the process is about to stop: every list being",
  "/// followed is then closed in order, and whoever followed it asks again and",
  "/// reaches a process that is staying. Without it a stop cuts them off.",
  "///",
  "/// `timed_by` is handed the time: see `FollowClock`.",
  "///",
  `/// It also holds the gate. At most ${FOLLOW.atOnce} statements of followed lists are in flight`,
  "/// at a time in a process, however many are following, so that followers cannot",
  "/// take every connection the database has. A copy is the same gate: an app",
  "/// hands one to every resource.",
  "///",
  "/// And it holds how many records the connections remember having sent, between",
  `/// all the lists followed in a process: at most ${grouped(FOLLOW.remembered).replaceAll("_", ",")} (\`remembering\`). One connection`,
  `/// remembers up to ${grouped(FOLLOW.sent).replaceAll("_", ",")} of the records it sent, and ${FOLLOW.open} may follow each list, so`,
  "/// without it many who follow and one large import could take more memory than",
  "/// the process is given. A connection that finds no room left rests, as one",
  "/// does that has sent all it will remember, and goes on when the records it",
  "/// holds have grown old. A copy is the same count.",
  "///",
  "/// It is two counts: what connections with a name remember, and what those",
  "/// with none do. Those with no name may hold half of the room between them and",
  "/// no more, so that followers of a list that asks for no sign-in cannot take",
  "/// what a signed-in follower is given. Those with a name share the rest first",
  "/// come, first served.",
  "#[derive(Clone)]",
  "pub struct Following {",
  "leaving: Option<tokio::sync::watch::Receiver<bool>>,",
  "clock: std::sync::Arc<dyn FollowClock>,",
  "gate: std::sync::Arc<tokio::sync::Semaphore>,",
  "most: usize,",
  "remembered: std::sync::Arc<std::sync::atomic::AtomicUsize>,",
  "nameless: std::sync::Arc<std::sync::atomic::AtomicUsize>,",
  "}",
  "",
  "impl std::default::Default for Following {",
  "fn default() -> Self {",
  "Self {",
  "leaving: None,",
  "clock: std::sync::Arc::new(Elapsed {",
  "origin: std::time::SystemTime::now()",
  ".duration_since(std::time::UNIX_EPOCH)",
  ".map_or(0.0, |since| since.as_secs_f64() * 1000.0),",
  "since: std::time::Instant::now(),",
  "}),",
  `gate: std::sync::Arc::new(tokio::sync::Semaphore::new(${FOLLOW.atOnce})),`,
  `most: ${grouped(FOLLOW.remembered)},`,
  "remembered: std::sync::Arc::default(),",
  "nameless: std::sync::Arc::default(),",
  "}",
  "}",
  "}",
  "",
  "impl Following {",
  "/// Closes every followed list in order once `leaving` holds `true`.",
  "pub fn until(mut self, leaving: tokio::sync::watch::Receiver<bool>) -> Self {",
  "self.leaving = Some(leaving);",
  "self",
  "}",
  "",
  "/// Goes by `clock` in place of the process's own.",
  "pub fn timed_by(mut self, clock: impl FollowClock) -> Self {",
  "self.clock = std::sync::Arc::new(clock);",
  "self",
  "}",
  "",
  "/// Remembers at most `most` sent records between all who follow, in place of",
  `/// ${grouped(FOLLOW.remembered).replaceAll("_", ",")}: for a process that is given more memory than a created project's`,
  "/// container is, or less. No connection has less room than one page, so with",
  "/// many connections more than this can be remembered.",
  "pub fn remembering(mut self, most: usize) -> Self {",
  "self.most = most;",
  "self",
  "}",
  "",
  "/// How many sent records a connection may remember that remembers `mine` by",
  "/// now: what the others leave of what the process has room for. `named` is",
  "/// whether it is somebody's.",
  "///",
  "/// One that is nobody's has what the others with no name leave of half the",
  "/// room, or of what those with a name have left free where that is less. One",
  "/// that is somebody's has what the others with a name leave of all the room",
  "/// less what those with none hold. That is counted up to the half and no",
  "/// further: a connection may go two pages past its room, and counted in full",
  "/// those pages would come out of the half that is kept from them.",
  "pub(crate) fn room(&self, named: bool, mine: usize) -> usize {",
  "let half = self.most / 2;",
  "let of_named = self.remembered.load(std::sync::atomic::Ordering::Relaxed);",
  "let of_nameless = self.nameless.load(std::sync::atomic::Ordering::Relaxed);",
  "",
  "if named {",
  "(self.most - of_nameless.min(half)).saturating_sub(of_named.saturating_sub(mine))",
  "} else {",
  "self.most",
  ".saturating_sub(of_named)",
  ".min(half)",
  ".saturating_sub(of_nameless.saturating_sub(mine))",
  "}",
  "}",
  "",
  "/// Says that a connection which remembered `was` records remembers `is` by now,",
  "/// and whether it is somebody's. Added before it is taken away, so that the",
  "/// count is never short of what it was for a moment.",
  "pub(crate) fn remembers(&self, named: bool, was: usize, is: usize) {",
  "let count = if named {",
  "&self.remembered",
  "} else {",
  "&self.nameless",
  "};",
  "",
  "count.fetch_add(is, std::sync::atomic::Ordering::Relaxed);",
  "count.fetch_sub(was, std::sync::atomic::Ordering::Relaxed);",
  "}",
  "",
  "/// Runs `end` once so many milliseconds are over, whether or not anybody is",
  "/// asking for anything by then: the wait is a task of its own. It stops",
  "/// waiting when what this answers is dropped, so that a connection that is",
  "/// gone leaves no task behind. Nothing is asked of what it answers: it is held",
  "/// to be dropped.",
  "pub(crate) fn after(&self, milliseconds: f64, end: impl FnOnce() + Send + 'static) -> Box<dyn Send> {",
  "let mut over = self.clock.wait(milliseconds);",
  "let (held, dropped) = tokio::sync::oneshot::channel::<()>();",
  "",
  "tokio::spawn(async move {",
  "let mut dropped = std::pin::pin!(dropped);",
  "// Whichever is first: nobody holds this any more, or the time is over.",
  "let ended = std::future::poll_fn(|context| {",
  "if std::future::Future::poll(dropped.as_mut(), context).is_ready() {",
  "return std::task::Poll::Ready(false);",
  "}",
  "",
  "std::future::Future::poll(over.as_mut(), context).map(|()| true)",
  "})",
  ".await;",
  "",
  "if ended {",
  "end();",
  "}",
  "});",
  "",
  "Box::new(held)",
  "}",
  "",
  "pub(crate) fn now(&self) -> f64 {",
  "self.clock.now()",
  "}",
  "",
  `pub(crate) fn wait(&self, milliseconds: f64) -> ${WAITING} {`,
  "self.clock.wait(milliseconds)",
  "}",
  "",
  "/// Ends when the process is about to stop, and never where nobody can say so:",
  "/// none was handed over, or what would have said it is gone.",
  "pub(crate) async fn left(&self) {",
  "if let Some(leaving) = &self.leaving {",
  "let mut leaving = leaving.clone();",
  "",
  "if leaving.wait_for(|gone| *gone).await.is_ok() {",
  "return;",
  "}",
  "}",
  "",
  "std::future::pending::<()>().await;",
  "}",
  "",
  "/// Lets a statement through when there is room for one, and the rest in the",
  "/// order they came.",
  "///",
  "/// The statement is a task of its own, which holds its place until it ends.",
  "/// Whoever asked may hang up meanwhile, and stops waiting. The database is",
  "/// still at work on the statement, so its place is still taken: given up at",
  "/// the hang-up, hanging up and asking again would put any number in flight.",
  "/// One that is still waiting for room when its caller hangs up is never asked.",
  "pub(crate) async fn through<T, F>(&self, statement: F) -> Result<T, " + BOXED_ERROR + ">",
  "where",
  "T: Send + 'static,",
  `F: std::future::Future<Output = Result<T, ${BOXED_ERROR}>> + Send + 'static,`,
  "{",
  "let place = self.gate.clone().acquire_owned().await?;",
  "",
  "tokio::spawn(async move {",
  "let answer = statement.await;",
  "",
  "drop(place);",
  "answer",
  "})",
  ".await?",
  "}",
  "}",
  "",
];

/** The parts a list is narrowed by, as the list query and the follow query both hold them. */
const narrowedBy = (
  resource: Resource,
  names: RustNames,
): readonly Readonly<{ local: string; type: string }>[] => [
  ...(filterFields(resource).length > 0 ? [{ local: "filter", type: names.filter }] : []),
  ...(rangeFields(resource).length > 0 ? [{ local: "ranges", type: names.ranges }] : []),
  ...(containsFields(resource).length > 0 ? [{ local: "contains", type: names.contains }] : []),
];

// ---- repository.rs -----------------------------------------------------------

/** What one statement of a followed list asks, declared beside the list's own query. */
export const followQueryType = (resource: Resource, names: RustNames): readonly string[] => [
  "/// What one statement of a followed list asks: up to `limit` of the records",
  "/// that follow a place in the list's own order, narrowed as the list is. No",
  "/// `offset` and no `sort`: a follower reads on from a place, in the one order",
  "/// a new record comes last in.",
  "#[derive(Debug, Clone, PartialEq)]",
  `pub struct ${followNames(names).query} {`,
  "pub limit: usize,",
  `pub after: Option<${names.place}>,`,
  ...narrowedBy(resource, names).map(({ local, type }) => `pub ${local}: ${type},`),
  "}",
  "",
];

/** `follow`, as the repository trait declares it. */
export const followTraitMember = (names: RustNames): readonly string[] => [
  "/// What a followed list asks, every turn: the records that follow a place in",
  "/// the list's own order, oldest first. They have to be the records `list`",
  "/// answers with no `sort`, narrowed as it narrows them and no others, since",
  "/// a follower is sent what a caller who lists is given. It answers no total:",
  "/// nothing is counted for a turn.",
  `fn follow(&self, query: ${followNames(names).query}) -> impl Future<Output = Result<Vec<${names.record}>, ${names.storageError}>> + Send;`,
];

/** `follow` in memory: the list itself, so that nothing can be followed that is not listed. */
export const followMemoryMethod = (resource: Resource, names: RustNames): readonly string[] => [
  `async fn follow(&self, query: ${followNames(names).query}) -> Result<Vec<${names.record}>, ${names.storageError}> {`,
  "// The list itself, in its own order and from the place asked: what it answers",
  "// is what is sent, so nothing is followed that is not listed.",
  "Ok(self",
  `.list(${names.listQuery} {`,
  "limit: query.limit,",
  "offset: 0,",
  "after: query.after,",
  ...narrowedBy(resource, names).map(({ local }) => `${local}: query.${local},`),
  "sort: None,",
  "})",
  ".await?",
  ".items)",
  "}",
  "",
];

/**
 * `follow` in Postgres: the list's own statement, bound as the list binds it,
 * from the place asked and with no count. `narrowing` is the list's own binds,
 * as `emit-postgres.ts` writes them, so the two cannot be narrowed differently.
 */
export const followPostgresMethod = (
  resource: Resource,
  names: RustNames,
  narrowing: readonly string[],
): readonly string[] => [
  `async fn follow(&self, query: ${followNames(names).query}) -> Result<Vec<${names.record}>, ${names.storageError}> {`,
  "// The list's own statement in the list's own order (`LIST`), bound as `list`",
  "// binds it, so a follower is sent the rows a caller who lists is given. From",
  "// the place asked, and with no count: nothing is counted for a turn.",
  "let from = query.after.map(|place| {",
  "let mut held = place.held;",
  "",
  `held.insert(${rustString(resource.key.name)}.to_string(), serde_json::Value::from(place.key));`,
  "Json(held)",
  "});",
  `let items: Vec<Json<${names.record}>> = sqlx::query_scalar(LIST)`,
  ...narrowing,
  ".bind(i64::try_from(query.limit).unwrap_or(i64::MAX))",
  ".bind(0_i64)",
  ".bind(from)",
  ".fetch_all(&self.pool)",
  ".await?;",
  "",
  "Ok(items.into_iter().map(|Json(record)| record).collect())",
  "}",
  "",
];

// ---- handlers.rs -------------------------------------------------------------

/** The stamp a followed list is in the order of, which it was refused without. */
const firstStamp = (resource: Resource): string => {
  const [first] = ownOrderFields(resource);

  if (first === undefined) {
    // `resourceFromForm` refuses to follow such a list, so none gets here.
    throw new Error(`"${resource.name}" is followed, and its list is in no order of time.`);
  }

  return first.name;
};

/** Whether a request asks for the list as events, beside `asks_for_csv` and read as it reads. */
const asksForEvents: readonly string[] = [
  "/// Whether a request's `Accept` header asks to follow the list: it names",
  `/// \`${EVENTS_MEDIA_TYPE}\` itself, with a weight above nothing, and weighs neither JSON`,
  "/// nor CSV more. A wildcard is never a request for it. A client that takes",
  "/// anything has always been answered a page, and would wait here for the end of",
  "/// an answer that has none. Asked before `asks_for_csv`, so of two weighed alike",
  "/// it is this one. The header is read as `asks_for_csv` reads it, to the letter.",
  "pub fn asks_for_events(accept: Option<&str>) -> bool {",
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
  `let events = most(${rustString(EVENTS_MEDIA_TYPE)}).unwrap_or(0);`,
  `let csv = most(${rustString(CSV_MEDIA_TYPE)}).unwrap_or(0);`,
  'let json = most("application/json")',
  '.or_else(|| most("application/*"))',
  '.or_else(|| most("*/*"))',
  ".unwrap_or(0);",
  "",
  "events > 0 && events >= csv && events >= json",
  "}",
  "",
];

/** The turn: the state a connection has, and the pure function that moves it on. */
const turning = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
  // How many records a turn found is what is put on record of it. Where a list
  // is not put on record nothing reads the count, and a field nothing reads is
  // one the compiler refuses under `-D warnings`.
  reads: boolean,
): readonly string[] => {
  const stamp = firstStamp(resource);
  const stampIdent = plan.record.find((field) => field.name === stamp)?.ident ?? stamp;
  const key = `record.${plan.key.ident}`;
  // A key as the text a connection remembers a record by, and as a place holds it.
  const keyText = resource.key.type === "integer" ? `${key}.to_string()` : `${key}.clone()`;
  const keyHeld = resource.key.type === "integer" ? key : `${key}.clone()`;

  return [
    "// How many records one statement asks for, how long after one the next is",
    "// asked, how long a write may take and still be sent, how many records made in",
    "// that time are remembered, and how long a connection is kept. The times are in",
    "// milliseconds, and the same numbers the TypeScript output goes by.",
    `const FOLLOW_PAGE: usize = ${FOLLOW.page};`,
    `const FOLLOW_TURN: f64 = ${milliseconds(FOLLOW.turn)};`,
    `const FOLLOW_LATE: f64 = ${milliseconds(FOLLOW.late)};`,
    `const FOLLOW_SENT: usize = ${grouped(FOLLOW.sent)};`,
    `const FOLLOW_LIFE: f64 = ${milliseconds(FOLLOW.life)};`,
    "",
    "// The first moment of the year 1 and the last of the year 9999: outside them",
    "// there is no stamp a database holds in the one spelling a record has.",
    `const FIRST_MOMENT: f64 = ${milliseconds(FIRST_MOMENT)};`,
    `const LAST_MOMENT: f64 = ${milliseconds(LAST_MOMENT)};`,
    "",
    "/// Where a connection has got to: what its next statement asks, and what has to be",
    "/// remembered so that nothing is missed and nothing is sent twice.",
    "///",
    "/// A pass is a run of statements, each read on from the last, that ends when one",
    "/// comes back short of a page. `began` is when the pass under way began, by this",
    "/// process's clock, and `start` the place it began after; `from` is the place the",
    "/// next statement reads after. Every record stamped before `done` was read by a pass",
    "/// that has ended. `lead` is how far the database's clock is ahead of this one's, at",
    "/// the least. `sent` is the records already sent that a pass will come to again,",
    "/// each with its stamp. `rest` is a moment before which nothing is asked.",
    "#[derive(Clone)]",
    "struct Followed {",
    `from: Option<${names.place}>,`,
    `start: Option<${names.place}>,`,
    "began: Option<f64>,",
    "rest: Option<f64>,",
    "done: f64,",
    "lead: f64,",
    "sent: std::collections::HashMap<String, f64>,",
    "current: bool,",
    "}",
    "",
    ...(reads
      ? [
          "/// What one statement came to: the text to send, how many records are in it, and",
          "/// where the connection is then.",
        ]
      : ["/// What one statement came to: the text to send, and where the connection is then."]),
    "struct FollowedTurn {",
    "state: Followed,",
    "text: String,",
    ...(reads ? ["fresh: usize,"] : []),
    "}",
    "",
    "/// A stamp as milliseconds since the start of 1970, as a record holds one.",
    "fn stamp_of(text: &str) -> f64 {",
    "time::OffsetDateTime::parse(text, &time::format_description::well_known::Rfc3339)",
    ".map_or(f64::NAN, |at| at.unix_timestamp_nanos().div_euclid(1_000_000) as f64)",
    "}",
    "",
    "/// A moment as the text a record holds one in. One before the year 1 is the",
    "/// first moment of it, and one after the year 9999 the last of that: a place",
    "/// is read back as a record's stamp is, and no record has a stamp outside them.",
    "/// The TypeScript output writes a year of more digits for the second, which is",
    "/// the one place the two differ, in a cursor nobody was ever sent.",
    "fn moment_at(milliseconds: f64) -> String {",
    "let within = milliseconds.clamp(FIRST_MOMENT, LAST_MOMENT);",
    "",
    "time::OffsetDateTime::from_unix_timestamp_nanos((within as i128) * 1_000_000)",
    ".ok()",
    ".and_then(|at| {",
    "at.format(time::macros::format_description!(",
    '"[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"',
    "))",
    ".ok()",
    "})",
    ".unwrap_or_default()",
    "}",
    "",
    "/// The same place in the order of the list, at another moment.",
    `fn moved_to(mut place: ${names.place}, milliseconds: f64) -> ${names.place} {`,
    "place",
    ".held",
    `.insert(${rustString(stamp)}.to_string(), Value::from(moment_at(milliseconds)));`,
    "place",
    "}",
    "",
    "/// The place of a record in the list's own order: its key, and when it was made.",
    `fn place_of(record: &${names.record}) -> ${names.place} {`,
    "let held = match serde_json::to_value(record) {",
    "Ok(Value::Object(held)) => held,",
    "_ => serde_json::Map::new(),",
    "};",
    "",
    `${names.place} {`,
    `key: ${keyHeld},`,
    "held: held_under(None)",
    ".into_iter()",
    ".filter_map(|name| {",
    "held.get(name)",
    ".filter(|value| !value.is_null())",
    ".map(|value| (name.to_string(), value.clone()))",
    "})",
    ".collect(),",
    "}",
    "}",
    "",
    "/// Where a connection begins: at the start of the list, or a little before the place",
    "/// it was asked to go on from. Before, because a record made just before that place",
    "/// may have become visible since. How much before is what a place sent with an event",
    "/// allows for (`turn_of`), so going on from one repeats only what this connection",
    "/// would have read again itself.",
    `fn followed_from(after: Option<${names.place}>) -> Followed {`,
    "let placed = after",
    ".as_ref()",
    `.and_then(|place| place.held.get(${rustString(stamp)}))`,
    ".and_then(Value::as_str)",
    ".map(stamp_of);",
    "let done = placed.map_or(f64::NEG_INFINITY, |stamp| stamp - FOLLOW_LATE);",
    "let from = match (after, placed) {",
    "(Some(place), Some(_)) => Some(moved_to(place, done)),",
    "(after, _) => after,",
    "};",
    "",
    "Followed {",
    "from: from.clone(),",
    "start: from,",
    "began: None,",
    "rest: None,",
    "done,",
    "lead: f64::NEG_INFINITY,",
    "sent: std::collections::HashMap::new(),",
    "current: false,",
    "}",
    "}",
    "",
    ...(reads
      ? [
          "/// What one statement's records come to: the text to send, how many records are in",
          "/// it, and where the connection has got to. `asked` is this process's clock before",
          "/// the statement was sent, and `answered` after its records had come.",
        ]
      : [
          "/// What one statement's records come to: the text to send, and where the",
          "/// connection has got to. `asked` is this process's clock before the statement",
          "/// was sent, and `answered` after its records had come.",
        ]),
    "///",
    "/// The hard part is a record that turns up behind one already sent. A database",
    "/// stamps a record when its transaction begins and shows it when that is done, so",
    "/// the order records are stamped in is not the order they are seen in. So every pass",
    "/// begins again a little before the end of the last, and reads what is there again.",
    "///",
    "/// How far before is worked out and not assumed, since the two clocks need not",
    "/// agree. A record is never stamped later than it is read, so the largest difference",
    "/// between a stamp and the moment it was read here (`lead`) is the least the",
    "/// database's clock can be ahead. From it follows a moment the database's clock had",
    "/// certainly passed when the pass began, and `floor` is that less the longest a",
    "/// write may take. Every record stamped before `floor` was there to be read by this",
    "/// pass, so the next has no need to go back past it. A write that takes longer than",
    "/// `FOLLOW_LATE` can be missed.",
    "///",
    "/// A stamp still to come by this process's clock says nothing of the database's: it",
    "/// may as well be a record that was dated next year. So it is left out of the lead",
    "/// until its time has come, which is a moment later where the clocks differ by one.",
    "///",
    "/// A record stamped before the floor is settled: it is sent once and forgotten, since",
    "/// no pass comes to it again. One after it is remembered in `sent`. Many records can",
    "/// carry one stamp, and then none of them is settled until the clock has moved on, so",
    "/// a connection that has sent `FOLLOW_SENT` of those rests until it has. Reading on",
    "/// would remember records without end, and closing would begin the same again.",
    "///",
    "/// `room` is how many this connection may remember by what the process has room",
    "/// for, between all who follow. Where that is fewer it rests sooner, in the same",
    "/// way, and misses nothing for it. Never fewer than a page, or a connection with",
    "/// no room would send nothing at all.",
    "///",
    "/// The place sent with a record is one `followed_from` can go on from: `FOLLOW_LATE`",
    "/// after the record's own where that is settled, and after the floor where it is not.",
    "///",
    "/// It is the `turnOf` of the TypeScript output, line for line, and is held to it:",
    "/// the two are told the same stories and send the same bytes.",
    `fn turn_of(state: &Followed, records: &[${names.record}], asked: f64, answered: f64, room: usize) -> FollowedTurn {`,
    "let full = records.len() >= FOLLOW_PAGE;",
    "let began = state.began.unwrap_or(asked);",
    `let read: Vec<(&${names.record}, String, f64)> = records`,
    ".iter()",
    `.map(|record| (record, ${keyText}, stamp_of(&record.${stampIdent})))`,
    ".collect();",
    "let lead = read",
    ".iter()",
    ".map(|(_, _, stamp)| stamp - answered)",
    ".filter(|ahead| *ahead <= 0.0)",
    ".fold(state.lead, f64::max);",
    "let floor = state.done.max((began + lead).floor() - FOLLOW_LATE);",
    `let fresh: Vec<&(&${names.record}, String, f64)> = read`,
    ".iter()",
    ".filter(|(_, key, stamp)| *stamp >= state.done && state.sent.get(key) != Some(stamp))",
    ".collect();",
    "let here: std::collections::HashSet<&str> = read.iter().map(|(_, key, _)| key.as_str()).collect();",
    "// One that is settled is still kept until the pass has come to it: it is ahead,",
    "// and would be sent again when it is reached.",
    "let mut sent: std::collections::HashMap<String, f64> = state",
    ".sent",
    ".iter()",
    ".filter(|(key, stamp)| **stamp >= floor || (full && !here.contains(key.as_str())))",
    ".map(|(key, stamp)| (key.clone(), *stamp))",
    ".collect();",
    "",
    "sent.extend(",
    "fresh",
    ".iter()",
    ".filter(|(_, _, stamp)| *stamp >= floor)",
    ".map(|(_, key, stamp)| (key.clone(), *stamp)),",
    ");",
    "",
    "let most = room.clamp(FOLLOW_PAGE, FOLLOW_SENT);",
    "let laden = sent.len()",
    "> if full {",
    "most.max(state.sent.len())",
    "} else {",
    "most",
    "};",
    "let reached = records.last().map(place_of).or_else(|| state.from.clone());",
    "// Where the next pass starts: just before the floor, or where this one did when the",
    "// floor has not moved. A record it finds before the floor is passed over.",
    "let start = match &reached {",
    "Some(reached) if floor > state.done => Some(moved_to(reached.clone(), floor - 1.0)),",
    "_ => state.start.clone(),",
    "};",
    "let current = state.current || !full;",
    "let text: String = fresh",
    ".iter()",
    ".map(|(record, _, stamp)| {",
    `let placed = ${names.record} {`,
    `${stampIdent}: moment_at((if *stamp < floor { *stamp } else { floor - 1.0 }) + FOLLOW_LATE),`,
    `..${names.record}::clone(record)`,
    "};",
    "",
    "format!(",
    '"id: {}\\ndata: {}\\n\\n",',
    "cursor_of(None, &placed).unwrap_or_default(),",
    "json_text(&serde_json::to_value(record).unwrap_or_default())",
    ")",
    "})",
    '.chain((current && !state.current).then(|| "event: current\\ndata: {}\\n\\n".to_string()))',
    ".collect();",
    ...(reads ? ["let fresh = fresh.len();"] : []),
    "",
    "FollowedTurn {",
    "state: if full && !laden {",
    "Followed {",
    "from: reached,",
    "start: state.start.clone(),",
    "began: Some(began),",
    "rest: None,",
    "done: state.done,",
    "lead,",
    "sent,",
    "current: state.current,",
    "}",
    "} else {",
    "Followed {",
    "from: start.clone(),",
    "start,",
    "began: None,",
    "rest: laden.then_some(answered + FOLLOW_LATE + FOLLOW_TURN),",
    "done: floor,",
    "lead,",
    "sent: sent.into_iter().filter(|(_, stamp)| *stamp >= floor).collect(),",
    "current,",
    "}",
    "},",
    "text,",
    ...(reads ? ["fresh,"] : []),
    "}",
    "}",
    "",
  ];
};

/** What a process does for its followers whatever they follow: the refusals, and the count of who is connected. */
const attending = (names: RustNames, following: Following): readonly string[] => {
  const follow = followNames(names);
  const { guarded } = following;
  const given = following.from === undefined ? "Following" : `${following.from}::Following`;
  // What is kept of a connection: when its life ends, and whose it is where callers are asked.
  const kept = guarded ? "(Option<String>, f64)" : "f64";
  // Whether a connection is somebody's, as its place says it to what counts the
  // room. A list that asks nobody who they are has no connection that is.
  const named = guarded ? "self.named" : "false";

  return [
    `// How many may follow this list in one process${guarded ? ", and how many of those one caller" : ""}. And`,
    "// how many seconds whoever is refused for it is told to wait before asking again.",
    `const FOLLOW_OPEN: usize = ${FOLLOW.open};`,
    ...(guarded ? [`const FOLLOW_EACH: usize = ${FOLLOW.each};`] : []),
    `const FOLLOW_RETRY_AFTER: u64 = ${FOLLOW.retryAfter};`,
    "",
    "/// What a query that follows a list is told of a parameter that puts a page in",
    "/// its place.",
    `const NOT_FOLLOWED: &str = ${rustString(NOT_FOLLOWED)};`,
    "",
    "/// What a refusal to open one more connection says went wrong.",
    "#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]",
    '#[serde(tag = "error", rename_all = "snake_case")]',
    `pub enum ${follow.problem} {`,
    ...(guarded
      ? [`/// 429: this caller follows the list ${FOLLOW.each} times already.`, "TooMany,"]
      : []),
    `/// 503: ${FOLLOW.open} connections follow the list in this process already.`,
    "Busy,",
    "}",
    "",
    `impl ${follow.problem} {`,
    "pub fn status(self) -> u16 {",
    "match self {",
    ...(guarded ? ["Self::TooMany => 429,"] : []),
    "Self::Busy => 503,",
    "}",
    "}",
    "}",
    "",
    "/// What a request to follow the list is answered with: what any request to list",
    "/// may be, or the events, or a refusal to open one more connection.",
    "#[allow(clippy::large_enum_variant)]",
    `pub enum ${follow.answer}<S> {`,
    "/// A refusal a list gives as well, in the list's own words.",
    `Answered(${names.answer}),`,
    "/// 200: the first of the events, to send at once, and what gives the rest. The",
    "/// answer goes on until that is over or whoever asked hangs up. With nothing",
    "/// to give the rest it is closed in order once the first is sent.",
    "Events(String, Option<S>),",
    "/// 429 or 503. `retry_after` is in seconds, and goes out as `Retry-After`.",
    "Refused {",
    `problem: ${follow.problem},`,
    "retry_after: u64,",
    "},",
    "}",
    "",
    `impl<S> ${follow.answer}<S> {`,
    "pub fn status(&self) -> u16 {",
    "match self {",
    "Self::Answered(answer) => answer.status(),",
    "Self::Events(..) => 200,",
    "Self::Refused { problem, .. } => problem.status(),",
    "}",
    "}",
    "}",
    "",
    "/// What waiting for the next of a followed list's events came to.",
    `pub enum ${follow.next}<S> {`,
    "/// A chunk to send, and what gives the one after it.",
    "Sent(S, String),",
    "/// Closed in order: its life is over, the process is about to stop, or whoever",
    "/// follows may no longer.",
    "Over,",
    "/// Cut: something failed here. Nothing more is sent, and the reason is the",
    "/// operator's to read.",
    `Failed(${names.storageError}),`,
    "}",
    "",
    "/// The connections open, each by a number of its own: when its life ends" +
      (guarded ? "," : "."),
    ...(guarded ? ["/// and whose it is."] : []),
    "#[derive(Default)]",
    `struct ${follow.open} {`,
    "last: u64,",
    `held: std::collections::HashMap<u64, ${kept}>,`,
    "}",
    "",
    "/// One connection's place among those that follow the list, and how many of",
    "/// the records it sent it remembers, which the process counts between all its",
    "/// connections (`Following::room`). Both are given up when this is dropped,",
    "/// wherever that is: when the connection is closed, when whoever asked hangs",
    "/// up, when its life is over, and when a request is dropped before it is",
    "/// answered.",
    ...(guarded
      ? [
          "///",
          "/// `named` is whether it is somebody's. Nobody in particular has less room to",
          "/// share: half of what the process has.",
        ]
      : [
          "///",
          "/// Nobody is asked who they are here, so it is counted with the connections",
          "/// that have no name, which share half the room the process has.",
        ]),
    `struct ${follow.place} {`,
    `open: std::sync::Arc<std::sync::Mutex<${follow.open}>>,`,
    "id: u64,",
    `following: ${given},`,
    "remembered: usize,",
    ...(guarded ? ["named: bool,"] : []),
    "}",
    "",
    `impl ${follow.place} {`,
    "/// How many sent records this connection may remember by now.",
    "fn room(&self) -> usize {",
    `self.following.room(${named}, self.remembered)`,
    "}",
    "",
    "/// Says how many it remembers by now.",
    "fn remembers(&mut self, count: usize) {",
    `self.following.remembers(${named}, self.remembered, count);`,
    "self.remembered = count;",
    "}",
    "}",
    "",
    // By its whole path, as everything new here is: a name written bare is one
    // more that no followed resource could be called.
    `impl std::ops::Drop for ${follow.place} {`,
    "fn drop(&mut self) {",
    "self.open",
    ".lock()",
    ".unwrap_or_else(std::sync::PoisonError::into_inner)",
    ".held",
    ".remove(&self.id);",
    `self.following.remembers(${named}, self.remembered, 0);`,
    "}",
    "}",
    "",
    "/// Who follows this list in this process, and what following is given by",
    "/// whoever runs the service. The routes make one and hand it to every request:",
    "/// a copy is the same count.",
    "#[derive(Clone)]",
    `pub struct ${follow.followers} {`,
    `following: ${given},`,
    `open: std::sync::Arc<std::sync::Mutex<${follow.open}>>,`,
    "}",
    "",
    `impl ${follow.followers} {`,
    `pub fn new(following: ${given}) -> Self {`,
    "Self {",
    "following,",
    "open: std::sync::Arc::default(),",
    "}",
    "}",
    "",
    "/// Takes a place for one more connection, or says why there is none. The count",
    "/// and the taking are under one lock, so that two requests at once cannot both",
    "/// have the last place.",
    `fn place(&self, ${guarded ? "whose: Option<&str>, " : ""}now: f64) -> Result<${follow.place}, ${follow.problem}> {`,
    "let mut open = self",
    ".open",
    ".lock()",
    ".unwrap_or_else(std::sync::PoisonError::into_inner);",
    "// A connection past its life is not counted. Its reader stopped reading, so",
    "// nothing came round to close it, and it keeps nobody else out for that.",
    "let live = |lapses: f64| lapses > now;",
    ...(guarded
      ? [
          "",
          "// Nobody in particular has no number of their own, and shares the process's.",
          "if whose.is_some()",
          "&& open",
          ".held",
          ".values()",
          ".filter(|(theirs, lapses)| live(*lapses) && theirs.as_deref() == whose)",
          ".count()",
          ">= FOLLOW_EACH",
          "{",
          `return Err(${follow.problem}::TooMany);`,
          "}",
        ]
      : []),
    "",
    guarded
      ? "if open.held.values().filter(|(_, lapses)| live(*lapses)).count() >= FOLLOW_OPEN {"
      : "if open.held.values().filter(|lapses| live(**lapses)).count() >= FOLLOW_OPEN {",
    `return Err(${follow.problem}::Busy);`,
    "}",
    "",
    "open.last += 1;",
    "",
    "let id = open.last;",
    "",
    guarded
      ? "open.held.insert(id, (whose.map(str::to_string), now + FOLLOW_LIFE));"
      : "open.held.insert(id, now + FOLLOW_LIFE);",
    "",
    `Ok(${follow.place} {`,
    "open: self.open.clone(),",
    "id,",
    "following: self.following.clone(),",
    "remembered: 0,",
    ...(guarded ? ["named: whose.is_some(),"] : []),
    "})",
    "}",
    "}",
    "",
  ];
};

/** What asks a caller, for a list that asks who is calling: whose a connection is, and who may list. */
const admitting = (names: RustNames): readonly string[] => [
  "/// Whose a connection is: the name and who vouched for it, or nobody's.",
  "fn whose_is(caller: &Caller) -> Option<String> {",
  "match caller {",
  "Caller::Anonymous => None,",
  "Caller::Identified {",
  "subject, issuer, ..",
  "} => Some(",
  "Value::from(vec![",
  "issuer.as_deref().map_or(Value::Null, Value::from),",
  "Value::from(subject.as_str()),",
  "])",
  ".to_string(),",
  "),",
  "}",
  "}",
  "",
  "/// Somebody who may list, by the answer a list itself gives: `may_follow` is the",
  "/// one thing that makes one, and it asks `refusal`, with the list's own grant.",
  "///",
  "/// It derives nothing, so it cannot be copied, and a look for records takes one",
  "/// and uses it up. So every look has to ask who is calling by then: one caller",
  "/// used for two looks does not compile.",
  "struct Allowed(Caller);",
  "",
  "/// Asks a caller what a list asks them. Refused, they are handed back with what",
  "/// the list would have answered them.",
  `fn may_follow(caller: Caller) -> Result<Allowed, Box<(Caller, ${names.answer})>> {`,
  `match refusal(&caller, ${mayName("list")}) {`,
  "None => Ok(Allowed(caller)),",
  "Some(denied) => Err(Box::new((caller, denied))),",
  "}",
  "}",
  "",
];

/** What puts a batch on record, where a list is put on record: made here, and not read off an answer. */
const recording = (
  resource: Resource,
  names: RustNames,
  following: Following,
): readonly string[] =>
  !following.reads
    ? []
    : [
        "/// Puts on record what a request to follow came to, and each batch it is sent:",
        "/// a list of so many records, under the one request. It makes its own entry",
        "/// and does not go through `recorded`, which reads one off an answer: here the",
        "/// answer goes on after it was given.",
        `async fn follow_recorded<A: Audit>(audit: &A, ${following.guarded ? "caller: &Caller, " : ""}arrived: &Arrived, status: u16, returned: Option<usize>) -> Result<(), ${names.storageError}> {`,
        "audit",
        ".record(AuditEntry {",
        `resource: ${rustString(resource.slug)},`,
        "operation: AuditOperation::List,",
        "key: None,",
        ...(following.identified
          ? [following.guarded ? "caller: Some(caller.clone())," : "caller: None,"]
          : []),
        "status,",
        "returned,",
        "created: None,",
        "arrived: arrived.clone(),",
        "})",
        ".await",
        "}",
        "",
      ];

/** The handler, and the value it answers with: a connection between two turns. */
const answering = (
  resource: Resource,
  names: RustNames,
  following: Following,
): readonly string[] => {
  const follow = followNames(names);
  const { guarded, reads } = following;
  const parts = narrowedBy(resource, names);
  const bounds = [
    `R: ${names.repository}`,
    ...(reads ? ["A: Audit"] : []),
    ...(guarded ? ["I: Identify", "H: Fn(&str) -> Option<String> + Send + Sync + 'static"] : []),
  ];
  const parameters = ["R", ...(reads ? ["A"] : []), ...(guarded ? ["I", "H"] : [])];
  const generic = `<${bounds.join(", ")}>`;
  const applied = `<${parameters.join(", ")}>`;
  const events = `${follow.events}${applied}`;
  // What an entry is made with, in the order `follow_recorded` takes it.
  const entry = (holder: string, caller: string): string =>
    [`&${holder}audit`, ...(guarded ? [caller] : []), `&${holder}arrived`].join(", ");
  const refused = (caller: string, answer: string): readonly string[] =>
    reads
      ? [
          `let answer = ${answer};`,
          "",
          `follow_recorded(${entry("", caller)}, answer.status(), None).await?;`,
          "",
          "return Ok(answer);",
        ]
      : [`return Ok(${answer});`];
  const invalid = `${follow.answer}::Answered(${names.answer}::Refused(${names.problem}::Invalid { issues }))`;
  const looked =
    guarded && reads
      ? `(Caller, Result<FollowedTurn, ${names.storageError}>)`
      : `Result<FollowedTurn, ${names.storageError}>`;
  const found = (value: string): string => (guarded && reads ? `(caller, ${value})` : value);

  return [
    "/// What a connection holds between two turns: where it has got to, what its",
    "/// statements are narrowed by, and what each turn asks again.",
    ...(guarded
      ? [
          "///",
          "/// It holds how to find out who is calling and not who is: `identify`, and",
          "/// the request's own headers to ask it by, which are kept for as long as the",
          "/// connection is. It derives nothing, so nothing prints them.",
        ]
      : []),
    `struct ${follow.turns}${applied} {`,
    `following: ${following.from === undefined ? "Following" : `${following.from}::Following`},`,
    "repository: std::sync::Arc<R>,",
    ...(reads ? ["audit: A,", "arrived: Arrived,"] : []),
    ...(guarded ? ["identify: I,", "named: H,", "whose: Option<String>,"] : []),
    ...parts.map(({ local, type }) => `${local}: ${type},`),
    "// Moved on by what is sent, and by nothing else.",
    "state: Followed,",
    "// Held for as long as this is, and given up with it, with what it remembers.",
    `place: ${follow.place},`,
    "}",
    "",
    `impl${generic} ${follow.turns}${applied} {`,
    ...(guarded
      ? [
          "/// Finds out who is calling by now, and whether they still may: `None` where",
          "/// they may no longer, or are somebody else than opened the connection.",
          `async fn admit(&self) -> Result<Option<Allowed>, ${names.storageError}> {`,
          "let caller = self.identify.identify(&self.named).await?;",
          "",
          "if whose_is(&caller) != self.whose {",
          "return Ok(None);",
          "}",
          "",
          "Ok(may_follow(caller).ok())",
          "}",
          "",
          "/// Looks once for what is new, for somebody who may list by now, and uses them",
          "/// up. It changes nothing: what it found is yet to be sent. This is the one",
          "/// place the repository is asked for a follower's records.",
          `async fn look(&self, by: Allowed) -> ${looked} {`,
          reads ? "let Allowed(caller) = by;" : "let Allowed(_) = by;",
        ]
      : [
          "/// Looks once for what is new. It changes nothing: what it found is yet to be",
          "/// sent. This is the one place the repository is asked for a follower's",
          "/// records.",
          `async fn look(&self) -> ${looked} {`,
        ]),
    "",
    "// Resting: nothing is asked until the clock has moved on.",
    "if self.state.rest.is_some_and(|rest| self.following.now() < rest) {",
    `return ${found(`Ok(FollowedTurn { state: self.state.clone(), text: String::new()${reads ? ", fresh: 0" : ""} })`)};`,
    "}",
    "",
    "let repository = self.repository.clone();",
    `let query = ${follow.query} {`,
    "limit: FOLLOW_PAGE,",
    "after: self.state.from.clone(),",
    ...parts.map(({ local }) => `${local}: self.${local}.clone(),`),
    "};",
    "// Read before the gate and not after it: whatever is there by now, a statement",
    "// that has yet to be sent will find.",
    "let asked = self.following.now();",
    "let records = self",
    ".following",
    ".through(async move { repository.follow(query).await })",
    ".await;",
    "",
    found(
      "records.map(|records| turn_of(&self.state, &records, asked, self.following.now(), self.place.room()))",
    ),
    "}",
    "",
    "/// One turn: the wait for it, the look, and what to send. `None` where the",
    "/// connection is to be closed in order.",
    ...(guarded
      ? [
          "///",
          "/// Who is calling is asked twice. Before the look, so that no statement is",
          "/// sent for somebody who may not list. And again once its records have come,",
          "/// before they are put on record or handed over: the look waits for room at",
          "/// the gate for as long as the process is busy, and then for the statement,",
          "/// and what the first answer said may be minutes old by then.",
        ]
      : []),
    ...(reads
      ? [
          "///",
          "/// A batch is put on record before it is handed over to be sent. If it cannot",
          "/// be, it is not sent, and the connection is cut.",
        ]
      : []),
    `async fn turn(&mut self) -> Result<Option<String>, ${names.storageError}> {`,
    "// Not in the middle of a pass: there is more to read already.",
    "if self.state.began.is_none() {",
    "self.following.wait(FOLLOW_TURN).await;",
    "}",
    "",
    ...(guarded
      ? [
          "// They may no longer, or are somebody else by now: closed without a word, and",
          "// told why when they ask again.",
          "let Some(by) = self.admit().await? else {",
          "return Ok(None);",
          "};",
          ...(reads
            ? [
                "let (caller, seen) = self.look(by).await;",
                "let seen = seen?;",
                "// Asked again, now that there is something to send. Nothing to send asks",
                "// nobody: a turn with nothing in it says nothing of any record.",
                "let caller = if seen.text.is_empty() {",
                "caller",
                "} else {",
                "let Some(Allowed(caller)) = self.admit().await? else {",
                "return Ok(None);",
                "};",
                "",
                "caller",
                "};",
              ]
            : [
                "let seen = self.look(by).await?;",
                "",
                "// Asked again, now that there is something to send. Nothing to send asks",
                "// nobody: a turn with nothing in it says nothing of any record.",
                "if !seen.text.is_empty() && self.admit().await?.is_none() {",
                "return Ok(None);",
                "}",
              ]),
        ]
      : ["let seen = self.look().await?;"]),
    ...(reads
      ? [
          "",
          "if seen.fresh > 0 {",
          `follow_recorded(${entry("self.", "&caller")}, 200, Some(seen.fresh)).await?;`,
          "}",
        ]
      : []),
    "",
    "self.state = seen.state;",
    "self.place.remembers(self.state.sent.len());",
    "",
    "// Something every turn, so that whatever is between the two can tell a list",
    "// with nothing new from a connection that is gone.",
    "Ok(Some(if seen.text.is_empty() {",
    '":\\n\\n".to_string()',
    "} else {",
    "seen.text",
    "}))",
    "}",
    "}",
    "",
    "/// The events of a followed list still to come, on one connection. `next` waits",
    "/// for the turn and gives the chunk after it, so nothing is asked of the",
    "/// repository until the chunk before was taken: a reader that stops reading is",
    "/// a database that is not asked. Dropped, it gives up its place.",
    `pub struct ${follow.events}${applied} {`,
    "// A time of its own, and not the turns'. It is looked at when the next chunk is",
    "// waited for, so it closes a connection that is read. One nobody reads is not",
    "// asked for a chunk, and this ends nothing for it: `outlived` does.",
    `life: ${WAITING},`,
    `turns: ${follow.turns}${applied},`,
    "}",
    "",
    `impl${generic} ${events} {`,
    "/// Runs `end` once the connection's life is over, whether or not anybody reads",
    "/// it by then. What is handed back is held for as long as the connection is,",
    "/// and stops the wait when it is dropped (`Following::after`).",
    "///",
    "/// It is for whoever sends the events, who is asked for a chunk only while",
    "/// somebody reads: a reader that stops reading would otherwise keep the",
    "/// connection's place, what it remembers and the request's own headers for as",
    "/// long as the socket stays open. A turn longer than the life, so that a",
    "/// connection that is read is closed by its own life first (`next`).",
    "pub fn outlived(&self, end: impl FnOnce() + Send + 'static) -> Box<dyn Send> {",
    "self.turns.following.after(FOLLOW_LIFE + FOLLOW_TURN, end)",
    "}",
    "",
    "/// The next chunk, and what gives the one after it, or how the connection",
    "/// ended. The turn is raced whole against the connection's life and against",
    "/// the process leaving: either ends the wait, and closes in order.",
    `pub async fn next(self) -> ${follow.next}<Self> {`,
    "let Self { mut life, mut turns } = self;",
    "let following = turns.following.clone();",
    "let sent = {",
    "let mut leaving = std::pin::pin!(following.left());",
    "let mut turn = std::pin::pin!(turns.turn());",
    "",
    "std::future::poll_fn(|context| {",
    "if std::future::Future::poll(life.as_mut(), context).is_ready()",
    "|| std::future::Future::poll(leaving.as_mut(), context).is_ready()",
    "{",
    "return std::task::Poll::Ready(None);",
    "}",
    "",
    "std::future::Future::poll(turn.as_mut(), context).map(Some)",
    "})",
    ".await",
    "};",
    "",
    "match sent {",
    `Some(Ok(Some(text))) => ${follow.next}::Sent(Self { life, turns }, text),`,
    `Some(Ok(None)) | None => ${follow.next}::Over,`,
    `Some(Err(error)) => ${follow.next}::Failed(error),`,
    "}",
    "}",
    "}",
    "",
    "/// Follows the list: the records it holds, and then each new one, until whoever",
    "/// asked hangs up or this closes it. Asked for a list whose `Accept` asks for",
    "/// events (`asks_for_events`).",
    "///",
    "/// The first statement is asked before this answers, so whatever is wrong is still",
    "/// an ordinary answer. After that each turn is asked for by whoever sends the",
    "/// events, one at a time (`next`).",
    ...(guarded
      ? [
          "///",
          "/// It takes how to find out who is calling and not who is (`identify`, and",
          "/// `named`, which reads one of the request's headers), because every turn asks",
          "/// again, and then asks what a list asks them, before it asks the repository",
          "/// for what is new, and once more when the records have come, before any is",
          "/// sent. A caller whose token has expired, or who has lost the role, is sent",
          "/// nothing more: closed on without a word, and told why when they ask again.",
          "/// That holds for the first statement too. Where they may no longer by the",
          "/// time its records have come, the answer says that the list is open and is",
          "/// closed at once.",
        ]
      : []),
    ...(reads
      ? [
          "///",
          "/// Each batch is put on record before it is sent, as a list of so many records",
          "/// under the one request. If it cannot be, it is not sent, and the connection is",
          "/// cut.",
        ]
      : []),
    `pub async fn follow${generic}(`,
    `followers: &${follow.followers},`,
    ...(guarded ? ["identify: I,", "named: H,"] : []),
    "repository: std::sync::Arc<R>,",
    ...(reads ? ["audit: A,"] : []),
    "query: &[(String, String)],",
    ...(reads ? ["arrived: Arrived,"] : []),
    `) -> Result<${follow.answer}<${events}>, ${names.storageError}> {`,
    ...(guarded
      ? [
          ...(reads
            ? [
                "let caller = match identify.identify(&named).await {",
                "Ok(caller) => caller,",
                "Err(error) => {",
                "unidentified(&audit, AuditOperation::List, None, &arrived).await?;",
                "",
                "return Err(error);",
                "}",
                "};",
              ]
            : ["let caller = identify.identify(&named).await?;"]),
          "let by = match may_follow(caller) {",
          "Ok(by) => by,",
          "Err(refused) => {",
          reads ? "let (caller, denied) = *refused;" : "let (_, denied) = *refused;",
          ...refused("&caller", `${follow.answer}::Answered(denied)`),
          "}",
          "};",
        ]
      : []),
    narrowsList(resource)
      ? `let (${parts.map(({ local }) => `${local}, `).join("")}mut issues) = narrowed(query);`
      : "let mut issues = unanswerable(query);",
    "",
    "// What says which page of a list, or in what order. This is no page of it.",
    "issues.extend(",
    `[${UNFOLLOWED_PARAMETERS.map((name) => rustString(name)).join(", ")}]`,
    ".into_iter()",
    ".filter(|name| query.iter().any(|(given, _)| given == name))",
    `.map(|name| ${names.issue} {`,
    "path: name.to_string(),",
    "message: NOT_FOLLOWED.to_string(),",
    "}),",
    ");",
    "",
    "let after = after_of(query, None).unwrap_or_else(|unplaced| {",
    "issues.push(unplaced);",
    "None",
    "});",
    "",
    "if !issues.is_empty() {",
    ...refused("&by.0", invalid),
    "}",
    "",
    "let following = followers.following.clone();",
    ...(guarded ? ["let whose = whose_is(&by.0);"] : []),
    "// Taken before anything is waited for, so that two requests at once cannot both",
    "// have the last place. Held by what is answered with: dropped before that, by a",
    "// failure or by a request that was given up on, it is given up.",
    `let place = match followers.place(${guarded ? "whose.as_deref(), " : ""}following.now()) {`,
    "Ok(place) => place,",
    "Err(problem) => {",
    ...refused("&by.0", `${follow.answer}::Refused { problem, retry_after: FOLLOW_RETRY_AFTER }`),
    "}",
    "};",
    `let mut turns = ${follow.turns} {`,
    "following,",
    "repository,",
    ...(reads ? ["audit,", "arrived,"] : []),
    ...(guarded ? ["identify,", "named,", "whose,"] : []),
    ...parts.map(({ local }) => `${local},`),
    "state: followed_from(after),",
    "place,",
    "};",
    ...(guarded
      ? reads
        ? ["let (caller, first) = turns.look(by).await;"]
        : ["let first = turns.look(by).await?;"]
      : reads
        ? ["let first = turns.look().await;"]
        : ["let first = turns.look().await?;"]),
    ...(reads
      ? [
          "let first = match first {",
          "Ok(first) => first,",
          "Err(error) => {",
          `follow_recorded(${entry("turns.", "&caller")}, 500, None).await?;`,
          "",
          "return Err(error);",
          "}",
          "};",
        ]
      : []),
    ...(guarded
      ? [
          "",
          "// Asked again, now that the records have come: the wait for room at the gate,",
          "// and the statement, may have outlasted what the first answer said. They may",
          "// no longer, or are somebody else by now: nothing of the list is sent. It is",
          "// closed as a turn would close it, and they are told why when they ask again.",
          ...(reads
            ? [
                "let still = match turns.admit().await {",
                "Ok(still) => still,",
                "Err(error) => {",
                "unidentified(&turns.audit, AuditOperation::List, None, &turns.arrived).await?;",
                "",
                "return Err(error);",
                "}",
                "};",
                "let Some(Allowed(caller)) = still else {",
                `follow_recorded(${entry("turns.", "&caller")}, 200, Some(0)).await?;`,
                "",
                `return Ok(${follow.answer}::Events(": open\\n\\n".to_string(), None));`,
                "};",
              ]
            : [
                "if turns.admit().await?.is_none() {",
                `return Ok(${follow.answer}::Events(": open\\n\\n".to_string(), None));`,
                "}",
              ]),
        ]
      : []),
    ...(reads
      ? ["", `follow_recorded(${entry("turns.", "&caller")}, 200, Some(first.fresh)).await?;`]
      : []),
    "",
    "turns.state = first.state;",
    "turns.place.remembers(turns.state.sent.len());",
    "",
    "// Less up to a minute, so that connections opened together do not all come back",
    "// together.",
    "let life = turns",
    ".following",
    ".wait(FOLLOW_LIFE - (uuid::Uuid::new_v4().as_u128() % 60_000) as f64);",
    "",
    `Ok(${follow.answer}::Events(`,
    'format!(": open\\n\\n{}", first.text),',
    `Some(${follow.events} { life, turns }),`,
    "))",
    "}",
    "",
  ];
};

/** What a followed resource's handlers test of themselves: the header, read as the TypeScript output reads it. */
const followTests: readonly string[] = [
  "#[cfg(test)]",
  "mod follow_tests {",
  "use super::asks_for_events;",
  "",
  "/// Events where Accept names them and weighs neither JSON nor CSV more, and",
  "/// a page for everything else, a wildcard among it.",
  "#[test]",
  "fn reads_accept_as_the_typescript_output_does() {",
  "for accept in [",
  `"${EVENTS_MEDIA_TYPE}",`,
  `"TEXT/EVENT-STREAM",`,
  `"${EVENTS_MEDIA_TYPE}, ${CSV_MEDIA_TYPE}",`,
  `"${CSV_MEDIA_TYPE}, ${EVENTS_MEDIA_TYPE}",`,
  `"${EVENTS_MEDIA_TYPE}, application/json",`,
  `"${EVENTS_MEDIA_TYPE};q=0.5, */*;q=0.5",`,
  `"${EVENTS_MEDIA_TYPE};q=0.9, application/json;q=0.8, */*",`,
  "] {",
  'assert!(asks_for_events(Some(accept)), "{accept}");',
  "}",
  "for accept in [",
  '"",',
  '"*/*",',
  '"text/*",',
  '"application/json",',
  `"${CSV_MEDIA_TYPE}",`,
  `"${EVENTS_MEDIA_TYPE};q=0",`,
  `"${EVENTS_MEDIA_TYPE};q=0.5, */*",`,
  `"${EVENTS_MEDIA_TYPE};q=0.5, ${CSV_MEDIA_TYPE}",`,
  `"${EVENTS_MEDIA_TYPE};q=0.5, application/json;q=0.6",`,
  `"${EVENTS_MEDIA_TYPE}; ext=\\"a",`,
  "] {",
  'assert!(!asks_for_events(Some(accept)), "{accept}");',
  "}",
  "assert!(!asks_for_events(None));",
  "}",
  "}",
];

/** Everything a followed resource's handlers module has besides, in the order it is declared. */
export const followHandlers = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
  following: Following,
): readonly string[] => [
  ...(following.from === undefined ? followDeclarations : []),
  ...asksForEvents,
  ...turning(resource, names, plan, following.reads),
  ...attending(names, following),
  ...(following.guarded ? admitting(names) : []),
  ...recording(resource, names, following),
  ...answering(resource, names, following),
];

/** The tests that go at the end of the module, after every other. */
export const followHandlerTests: readonly string[] = ["", ...followTests];

// ---- routes.rs ---------------------------------------------------------------

/** What the routes of a followed resource are written by. */
export type FollowedRoutes = Readonly<{
  guarded: boolean;
  /** Whether the list is put on record, and so whether its route knows how the request arrived. */
  reads: boolean;
  logs: AxumLogs;
  /** `Following`, by the path it is declared at. */
  given: string;
}>;

/**
 * The list's route, also asked to follow: it takes the method and who is
 * following, and asks first whether this is a request to follow. A GET alone.
 * axum runs a GET's handler for a HEAD and then empties the body, so without
 * the question a HEAD would open a connection, take a place and ask the
 * database for records nobody is sent.
 */
export const followedList = (
  lines: readonly string[],
  names: RustNames,
  routes: FollowedRoutes,
): readonly string[] => {
  const follow = followNames(names);
  const handed = [
    "repository",
    ...(routes.reads ? ["audit"] : []),
    ...(routes.guarded ? ["identify"] : []),
    "followers",
    ...(routes.guarded || routes.reads ? ["headers"] : []),
    ...(routes.reads ? ["peer"] : []),
    "query",
  ];

  return lines.flatMap((line) =>
    line.startsWith("State(")
      ? [line, `Extension(followers): Extension<${follow.followers}>,`, "method: Method,"]
      : line === ") -> Response {"
        ? [
            line,
            "// Or as events that go on, where `Accept` asks to follow it. A GET alone: a HEAD",
            "// has no body to wait for, and is answered as the page would be.",
            "if method == Method::GET && handlers::asks_for_events(accept_of(&headers).as_deref()) {",
            `return follow(${handed.join(", ")}).await;`,
            "}",
            "",
          ]
        : [line],
  );
};

/** What sends a followed list: the body that polls it, and the route that answers a request to follow. */
export const followRoutes = (
  resource: Resource,
  names: RustNames,
  routes: FollowedRoutes,
): readonly string[] => {
  const follow = followNames(names);
  const { guarded, reads, logs } = routes;
  const bounds = [
    `R: ${names.repository}`,
    ...(reads ? ["A: Audit"] : []),
    ...(guarded ? ["I: Identify"] : []),
  ];
  const turned = [
    `R: ${names.repository}`,
    ...(reads ? ["A: Audit"] : []),
    ...(guarded ? ["I: Identify", "H: Fn(&str) -> Option<String> + Send + Sync + 'static"] : []),
  ];
  const applied = ["R", ...(reads ? ["A"] : []), ...(guarded ? ["I", "H"] : [])];
  const answered = (response: string): string =>
    reads ? `varied(naming(&arrived, ${response}))` : `varied(${response})`;

  return [
    "/// One turn of a followed list still to come: the chunk it sends and the turn",
    "/// after it, or nothing when the list was closed in order. Nothing of it runs",
    "/// until it is polled, so a turn begins when the server asks for more.",
    `type Turned = Option<Result<(String, Turn), ${names.storageError}>>;`,
    "",
    "/// And the turn itself, which is that still to be waited for.",
    "struct Turn(std::pin::Pin<Box<dyn std::future::Future<Output = Turned> + Send>>);",
    "",
    "/// The turns of a connection, each made when the one before it has been sent.",
    ...(reads
      ? [
          "/// `request` is the id the request that opened it was answered under, which",
          "/// the line that says a turn failed is said by.",
        ]
      : []),
    `fn turning<${turned.join(", ")}>(${reads ? "request: String, " : ""}events: handlers::${follow.events}<${applied.join(", ")}>) -> Turn {`,
    "Turn(Box::pin(async move {",
    "match events.next().await {",
    `${follow.next}::Sent(events, text) => Some(Ok((text, turning(${reads ? "request, " : ""}events)))),`,
    `${follow.next}::Over => None,`,
    `${follow.next}::Failed(error) => {`,
    "// Said here because nothing else says it: the answer was given long ago.",
    ...(reads
      ? [
          "// By the id of the request, which its answer carried: a turn that fails puts",
          "// nothing on record, so this line is all that says whose stream was cut.",
          sayFailed(
            logs,
            `Request {request}: ${resource.slug}: a followed list was cut off: {error}`,
          ),
        ]
      : [
          "// Not by the request: this route is told nothing of how one arrived, since a",
          "// list is not put on record here, and so no answer of it carries an id.",
          sayFailed(logs, `${resource.slug}: a followed list was cut off: {error}`),
        ]),
    "Some(Err(error))",
    "}",
    "}",
    "}))",
    "}",
    "",
    "/// The turns of a connection still to come, kept apart from the body that polls",
    "/// them: the end of the connection's life has to reach them whether or not",
    "/// anybody polls (`Events::new`). `waker` is whoever waits for the next chunk,",
    "/// to be told when there will be none.",
    "struct Slot {",
    "turn: Option<Turn>,",
    "waker: Option<std::task::Waker>,",
    "}",
    "",
    "/// A followed list as the body of its answer: what is sent at once, and then",
    "/// each turn as the server asks for it. A reader that stops reading is not",
    "/// polled, and so asks the repository nothing. An error ends the body",
    "/// unfinished, which cuts the connection: a client is to tell that from a list",
    "/// that was closed in order.",
    "struct Events {",
    "first: Option<String>,",
    "slot: Arc<std::sync::Mutex<Slot>>,",
    "// Held to be dropped: that stops the wait for the end of the connection's life.",
    "_life: Box<dyn Send>,",
    "}",
    "",
    "impl Events {",
    "/// The body of a followed list: what is sent at once, and what gives the rest,",
    "/// or nothing where the list is closed once that is sent.",
    "///",
    "/// What a connection holds ends with its life, whether or not anybody reads it.",
    "/// A reader that has stopped reading is not polled, so nothing in the body would",
    "/// end it: its place among the followers, the records it remembers and the",
    "/// request's own headers, a bearer token among them, would be kept for as long",
    "/// as the socket stays open. So the turns are taken away from outside when the",
    "/// life is over (`outlived`). Whoever waits for a chunk just then is woken, and",
    "/// finds the list closed in order. The socket, and what the server had already",
    "/// taken to send, are the server's to end, as they are for any answer nobody",
    "/// reads.",
    `fn new<${turned.join(", ")}>(first: String, ${reads ? "request: String, " : ""}events: Option<handlers::${follow.events}<${applied.join(", ")}>>) -> Self {`,
    "let slot = Arc::new(std::sync::Mutex::new(Slot {",
    "turn: None,",
    "waker: None,",
    "}));",
    "let life: Box<dyn Send> = match events {",
    "None => Box::new(()),",
    "Some(events) => {",
    "let held = Arc::downgrade(&slot);",
    "let life = events.outlived(move || {",
    "let Some(slot) = held.upgrade() else {",
    "return;",
    "};",
    "let (turn, waker) = {",
    "let mut slot = slot.lock().unwrap_or_else(std::sync::PoisonError::into_inner);",
    "",
    "(slot.turn.take(), slot.waker.take())",
    "};",
    "",
    "// With the lock given up: dropping the turns gives up the connection's place.",
    "drop(turn);",
    "",
    "if let Some(waker) = waker {",
    "waker.wake();",
    "}",
    "});",
    "",
    "slot.lock()",
    ".unwrap_or_else(std::sync::PoisonError::into_inner)",
    `.turn = Some(turning(${reads ? "request, " : ""}events));`,
    "life",
    "}",
    "};",
    "",
    "Self {",
    "first: Some(first),",
    "slot,",
    "_life: life,",
    "}",
    "}",
    "}",
    "",
    "impl http_body::Body for Events {",
    "type Data = Bytes;",
    `type Error = ${names.storageError};`,
    "",
    "fn poll_frame(",
    "mut self: std::pin::Pin<&mut Self>,",
    "context: &mut std::task::Context<'_>,",
    ") -> std::task::Poll<Option<Result<http_body::Frame<Bytes>, Self::Error>>> {",
    "if let Some(first) = self.first.take() {",
    "return std::task::Poll::Ready(Some(Ok(http_body::Frame::data(Bytes::from(first)))));",
    "}",
    "",
    "let mut slot = self",
    ".slot",
    ".lock()",
    ".unwrap_or_else(std::sync::PoisonError::into_inner);",
    "let Some(turn) = slot.turn.as_mut() else {",
    "return std::task::Poll::Ready(None);",
    "};",
    "",
    "match std::future::Future::poll(turn.0.as_mut(), context) {",
    "std::task::Poll::Pending => {",
    "// Kept for the end of the connection's life, which has to say that no chunk",
    "// is to come: nothing else would ask again.",
    "slot.waker = Some(context.waker().clone());",
    "std::task::Poll::Pending",
    "}",
    "std::task::Poll::Ready(Some(Ok((text, next)))) => {",
    "slot.turn = Some(next);",
    "std::task::Poll::Ready(Some(Ok(http_body::Frame::data(Bytes::from(text)))))",
    "}",
    "std::task::Poll::Ready(Some(Err(error))) => {",
    "slot.turn = None;",
    "std::task::Poll::Ready(Some(Err(error)))",
    "}",
    "std::task::Poll::Ready(None) => {",
    "slot.turn = None;",
    "std::task::Poll::Ready(None)",
    "}",
    "}",
    "}",
    "}",
    "",
    "/// Answers a request to follow the list: with its events, on an answer that goes",
    "/// on, or with whatever refuses it. Everything it says was decided in `handlers`.",
    "/// The events are never stored, and never held back to be sent together.",
    `async fn follow<${bounds.join(", ")}>(`,
    "repository: Arc<R>,",
    ...(reads ? ["audit: A,"] : []),
    ...(guarded ? ["identify: I,"] : []),
    `followers: ${follow.followers},`,
    ...(guarded || reads ? ["headers: HeaderMap,"] : []),
    ...(reads ? ["peer: Option<Extension<ConnectInfo<SocketAddr>>>,"] : []),
    "query: Result<Query<Vec<(String, String)>>, QueryRejection>,",
    ") -> Response {",
    ...(reads ? ["let arrived = arrived_of(&headers, peer);"] : []),
    "let query = query.map(|Query(query)| query).unwrap_or_default();",
    ...(guarded
      ? [
          "// Kept for as long as the connection is: every turn asks who is calling again,",
          "// by the headers the request came with.",
          "let named = move |name: &str| sent_once(&headers, name);",
        ]
      : []),
    `let followed = handlers::follow(${[
      "&followers",
      ...(guarded ? ["identify", "named"] : []),
      "repository",
      ...(reads ? ["audit"] : []),
      "&query",
      ...(reads ? ["arrived.clone()"] : []),
    ].join(", ")}).await;`,
    "let response = match followed {",
    `Ok(${follow.answer}::Answered(answer)) => send(Ok(answer)),`,
    `Ok(${follow.answer}::Refused { problem, retry_after }) => (`,
    "StatusCode::from_u16(problem.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),",
    "[(header::RETRY_AFTER, retry_after.to_string())],",
    "Json(problem),",
    ")",
    ".into_response(),",
    `Ok(${follow.answer}::Events(first, events)) => (`,
    "[",
    `(header::CONTENT_TYPE, ${rustString(`${EVENTS_MEDIA_TYPE}; charset=utf-8`)}),`,
    '(header::CACHE_CONTROL, "no-store"),',
    '(HeaderName::from_static("x-accel-buffering"), "no"),',
    "],",
    `Body::new(Events::new(first, ${reads ? "arrived.request.clone(), " : ""}events)),`,
    ")",
    ".into_response(),",
    "Err(error) => send(Err(error)),",
    "};",
    "",
    answered("response"),
    "}",
    "",
  ];
};

/** What the comment over the routes says of `following`, and of the address having a third answer. */
export const followRouteNote: readonly string[] = [
  "///",
  `/// The list can be followed: a GET whose \`Accept\` asks for \`${EVENTS_MEDIA_TYPE}\` is`,
  "/// answered with its records and then each new one, on a connection that stays",
  "/// open. `following` is what that is given by whoever runs the service:",
  "/// `Following::default()`, or one told how the process says it is about to stop.",
];
