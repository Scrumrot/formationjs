import type { Resource } from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CHANGES_ALL,
  CHANGES_PARAMETER,
  FILTER_MESSAGES,
  changeField,
  containsFields,
  filterFields,
  narrowsList,
  ownOrderFields,
  rangeFields,
} from "@formationjs/resource";
import {
  CHANGES_PLACED,
  CHANGES_UNREADABLE,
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
import { sortVariants } from "./names.js";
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
 * Asked for changes too, where the records say when they were last changed
 * (`changeField`), a turn is two statements, and the second is told through the
 * same `turn_of`. `emit-follow.ts` of the server kit says what that takes, and
 * the stories with changes in them are told to both (`laws/changed-stories.ts`).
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
export const followTraitMember = (resource: Resource, names: RustNames): readonly string[] => [
  "/// What a followed list asks, every turn: the records that follow a place in",
  "/// the list's own order, oldest first. They have to be the records `list`",
  "/// answers with no `sort`, narrowed as it narrows them and no others, since",
  "/// a follower is sent what a caller who lists is given. It answers no total:",
  "/// nothing is counted for a turn.",
  `fn follow(&self, query: ${followNames(names).query}) -> impl Future<Output = Result<Vec<${names.record}>, ${names.storageError}>> + Send;`,
  ...(changeField(resource) === undefined
    ? []
    : [
        `/// The same records in the order they were last changed in, by \`${changeField(resource)?.name ?? ""}\`,`,
        "/// from a place in that order: what somebody who follows and asked to be told",
        "/// of changes is asked for as well. The records `list` answers with that",
        "/// `sort`, and no others.",
        `fn changed(&self, query: ${followNames(names).query}) -> impl Future<Output = Result<Vec<${names.record}>, ${names.storageError}>> + Send;`,
      ]),
];

/** The order a list is in when it is sorted by when its records were last changed, where it can be. */
const changeSort = (resource: Resource, names: RustNames): string | undefined => {
  const change = changeField(resource);
  const variant = sortVariants(resource).find(({ name }) => name === change?.name)?.variant;

  return variant === undefined
    ? undefined
    : `Some(${names.sort} { by: ${names.sortBy}::${variant}, descending: false })`;
};

/**
 * `follow` in memory: the list itself, so that nothing can be followed that is
 * not listed. And `changed`, where the list can tell of a change: the list again,
 * sorted by when each was last changed.
 */
export const followMemoryMethod = (resource: Resource, names: RustNames): readonly string[] => {
  const sort = changeSort(resource, names);

  return [
    ...listedAs(resource, names, "follow", "None", [
      "// The list itself, in its own order and from the place asked: what it answers",
      "// is what is sent, so nothing is followed that is not listed.",
    ]),
    ...(sort === undefined
      ? []
      : listedAs(resource, names, "changed", sort, [
          "// The list again, as it answers whoever sorts it by when each was last changed.",
        ])),
  ];
};

const listedAs = (
  resource: Resource,
  names: RustNames,
  method: "follow" | "changed",
  sort: string,
  note: readonly string[],
): readonly string[] => [
  `async fn ${method}(&self, query: ${followNames(names).query}) -> Result<Vec<${names.record}>, ${names.storageError}> {`,
  ...note,
  "Ok(self",
  `.list(${names.listQuery} {`,
  "limit: query.limit,",
  "offset: 0,",
  "after: query.after,",
  ...narrowedBy(resource, names).map(({ local }) => `${local}: query.${local},`),
  `sort: ${sort},`,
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
): readonly string[] => {
  const sort = changeSort(resource, names);

  return [
    ...askedOf(resource, names, narrowing, "follow", "LIST", [
      "// The list's own statement in the list's own order (`LIST`), bound as `list`",
      "// binds it, so a follower is sent the rows a caller who lists is given. From",
      "// the place asked, and with no count: nothing is counted for a turn.",
    ]),
    ...(sort === undefined
      ? []
      : askedOf(resource, names, narrowing, "changed", `listing(${sort})`, [
          "// And the one the list runs when it is sorted by when each was last changed.",
        ])),
  ];
};

const askedOf = (
  resource: Resource,
  names: RustNames,
  narrowing: readonly string[],
  method: "follow" | "changed",
  statement: string,
  note: readonly string[],
): readonly string[] => [
  `async fn ${method}(&self, query: ${followNames(names).query}) -> Result<Vec<${names.record}>, ${names.storageError}> {`,
  ...note,
  "let from = query.after.map(|place| {",
  "let mut held = place.held;",
  "",
  `held.insert(${rustString(resource.key.name)}.to_string(), serde_json::Value::from(place.key));`,
  "Json(held)",
  "});",
  `let items: Vec<Json<${names.record}>> = sqlx::query_scalar(${statement})`,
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
  const change = changeField(resource)?.name;
  const changeIdent = plan.record.find((field) => field.name === change)?.ident ?? change;
  const sort = changeSort(resource, names);
  // As in the TypeScript output: a line as a list has it that can tell of a change,
  // and as every other has it.
  const either = (changing: readonly string[], plain: readonly string[]): readonly string[] =>
    change === undefined ? plain : changing;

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
    ...either(
      [
        "///",
        "/// That is of the list in the order its records were made. `changed` is the same of",
        "/// the order they were last changed in, where the connection asked to be told of",
        "/// changes, and has no `changed` of its own. `owed` is whether that order is read",
        "/// before this one is again: either this one found something, which was sent before",
        "/// the other was read, or it stopped because the two remember all they may, and only",
        "/// a reading of the other lets go of what was noted for it.",
      ],
      [],
    ),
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
    ...either(["changed: Option<Box<Followed>>,", "owed: bool,"], []),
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
    ...either(
      [
        "/// The order a followed list is read in: its own, or by when each record was last",
        "/// changed.",
        `fn order_read(changed: bool) -> Option<${names.sort}> {`,
        `if changed { ${sort ?? "None"} } else { None }`,
        "}",
        "",
        "/// The same place in the order it is of, at another moment.",
        `fn moved_to(mut place: ${names.place}, changed: bool, milliseconds: f64) -> ${names.place} {`,
        `let stamp = if changed { ${rustString(change ?? "")} } else { ${rustString(stamp)} };`,
        "",
        "place",
        ".held",
        ".insert(stamp.to_string(), Value::from(moment_at(milliseconds)));",
        "place",
        "}",
        "",
        "/// The place of a record in one of the two orders: its key, and its stamp there.",
        `fn place_of(record: &${names.record}, changed: bool) -> ${names.place} {`,
      ],
      [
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
      ],
    ),
    "let held = match serde_json::to_value(record) {",
    "Ok(Value::Object(held)) => held,",
    "_ => serde_json::Map::new(),",
    "};",
    "",
    `${names.place} {`,
    `key: ${keyHeld},`,
    `held: held_under(${change === undefined ? "None" : "order_read(changed)"})`,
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
    `fn followed_from(after: Option<${names.place}>${change === undefined ? "" : ", changed: bool"}) -> Followed {`,
    ...either(
      [`let stamp = if changed { ${rustString(change ?? "")} } else { ${rustString(stamp)} };`],
      [],
    ),
    "let placed = after",
    ".as_ref()",
    `.and_then(|place| place.held.get(${change === undefined ? rustString(stamp) : "stamp"}))`,
    ".and_then(Value::as_str)",
    ".map(stamp_of);",
    "let done = placed.map_or(f64::NEG_INFINITY, |stamp| stamp - FOLLOW_LATE);",
    "let from = match (after, placed) {",
    `(Some(place), Some(_)) => Some(moved_to(place, ${change === undefined ? "" : "changed, "}done)),`,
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
    ...either(["changed: None,", "owed: false,"], []),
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
    ...either(
      [
        "///",
        "/// `changed` is which of the two orders this is a statement of. `tells` says which of",
        "/// the records are its to tell, and `said` how one is told, with the place that goes",
        "/// with it. `clock` is `asked` and `answered`. `room` is the room there is, and beside",
        "/// it how many records the connection remembers of the other order, before this",
        "/// statement and after it. They count in the same room. So this order can have to",
        "/// stop for what it noted of the other, before it has read as far as the floor, and",
        "/// then the next pass goes on from no further than it got.",
      ],
      [],
    ),
    "///",
    "/// It is the `turnOf` of the TypeScript output, line for line, and is held to it:",
    "/// the two are told the same stories and send the same bytes.",
    ...either(
      [
        "fn turn_of(",
        "state: &Followed,",
        `records: &[${names.record}],`,
        "clock: (f64, f64),",
        "room: (usize, usize, usize),",
        "changed: bool,",
        `tells: impl Fn(&${names.record}, &str) -> bool,`,
        `said: impl Fn(&${names.record}, f64) -> String,`,
        ") -> FollowedTurn {",
        "let (asked, answered) = clock;",
        "let (room, was, is) = room;",
      ],
      [
        `fn turn_of(state: &Followed, records: &[${names.record}], asked: f64, answered: f64, room: usize) -> FollowedTurn {`,
      ],
    ),
    "let full = records.len() >= FOLLOW_PAGE;",
    "let began = state.began.unwrap_or(asked);",
    `let read: Vec<(&${names.record}, String, f64)> = records`,
    ".iter()",
    ...either(
      [
        ".map(|record| {",
        "(",
        "record,",
        `${keyText},`,
        `stamp_of(if changed { &record.${changeIdent ?? ""} } else { &record.${stampIdent} }),`,
        ")",
        "})",
      ],
      [`.map(|record| (record, ${keyText}, stamp_of(&record.${stampIdent})))`],
    ),
    ".collect();",
    "let lead = read",
    ".iter()",
    ".map(|(_, _, stamp)| stamp - answered)",
    ".filter(|ahead| *ahead <= 0.0)",
    ".fold(state.lead, f64::max);",
    "let floor = state.done.max((began + lead).floor() - FOLLOW_LATE);",
    `let fresh: Vec<&(&${names.record}, String, f64)> = read`,
    ".iter()",
    ...either(
      [
        ".filter(|(record, key, stamp)| {",
        "*stamp >= state.done && state.sent.get(key) != Some(stamp) && tells(record, key)",
        "})",
      ],
      [".filter(|(_, key, stamp)| *stamp >= state.done && state.sent.get(key) != Some(stamp))"],
    ),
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
    ...either(
      [
        "let laden = sent.len() + is",
        "> if full {",
        "most.max(state.sent.len() + was)",
        "} else {",
        "most",
        "};",
        "let reached = records.last().map(|record| place_of(record, changed)).or_else(|| state.from.clone());",
        "// A pass can have to stop before it has come to the floor. All it read is settled",
        "// then, and the next goes on from the very record it stopped at: there can be more",
        "// of that moment than anybody could remember.",
        "let short = read.last().map(|(_, _, stamp)| *stamp).filter(|stamp| full && *stamp < floor);",
        "let done = short.map_or(floor, |stamp| state.done.max(stamp));",
        "// Where the next pass starts otherwise: just before the floor, or where this one did",
        "// when the floor has not moved. A record it finds before the floor is passed over.",
        "let start = match &reached {",
        "_ if short.is_some() => reached.clone(),",
        "Some(reached) if done > state.done => Some(moved_to(reached.clone(), changed, done - 1.0)),",
        "_ => state.start.clone(),",
        "};",
      ],
      [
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
      ],
    ),
    "let current = state.current || !full;",
    "let text: String = fresh",
    ".iter()",
    ...either(
      [
        ".map(|(record, _, stamp)| {",
        "said(record, (if *stamp < floor { *stamp } else { floor - 1.0 }) + FOLLOW_LATE)",
        "})",
        "// Said of the new ones alone, which are what the list had.",
        ".chain(",
        '(current && !state.current && !changed).then(|| "event: current\\ndata: {}\\n\\n".to_string()),',
        ")",
      ],
      [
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
      ],
    ),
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
    ...either(["changed: None,", "owed: false,"], []),
    "}",
    "} else {",
    "Followed {",
    "from: start.clone(),",
    "start,",
    "began: None,",
    "rest: laden.then_some(answered + FOLLOW_LATE + FOLLOW_TURN),",
    ...either(["done,"], ["done: floor,"]),
    "lead,",
    `sent: sent.into_iter().filter(|(_, stamp)| *stamp >= ${change === undefined ? "floor" : "done"}).collect(),`,
    "current,",
    ...either(["changed: None,", "owed: false,"], []),
    "}",
    "},",
    "text,",
    ...(reads ? ["fresh,"] : []),
    "}",
    "}",
    "",
    ...(change === undefined || changeIdent === undefined
      ? []
      : bothOrders(resource, names, {
          stamp,
          stampIdent,
          changeIdent,
          key: { held: key, text: keyText },
          reads,
        })),
  ];
};

/** The smallest key there is, as a place that is only a moment has one: every record of that moment comes after it. */
const LEAST_KEY: Readonly<Record<Resource["key"]["type"], string>> = {
  uuid: '"00000000-0000-0000-0000-000000000000".to_string()',
  integer: "-9_007_199_254_740_991",
  string: "String::new()",
};

/** Two keys in the order the list has them: a record's, and a place's as a request may have written it. */
const KEYS_COMPARED: Readonly<
  Record<Resource["key"]["type"], (record: string, place: string) => string>
> = {
  uuid: (record, place) => `${record}.cmp(&${place}.to_ascii_lowercase())`,
  integer: (record, place) => `${record}.cmp(&${place})`,
  string: (record, place) => `${record}.cmp(&${place})`,
};

/**
 * What a list that can tell of a change has besides `turn_of`: a statement of each
 * of its two orders, told through that one function, and where a request asks to
 * begin in both. The function of the same name in the server kit says why this is
 * right, and each of these is what the function of its name does there.
 */
const bothOrders = (
  resource: Resource,
  names: RustNames,
  {
    stamp,
    stampIdent,
    changeIdent,
    key,
    reads,
  }: Readonly<{
    stamp: string;
    stampIdent: string;
    changeIdent: string;
    key: Readonly<{ held: string; text: string }>;
    reads: boolean;
  }>,
): readonly string[] => [
  "/// The place to go on from after an event, for a connection that is told of",
  "/// changes: a place in each of the two orders, as two cursors with a dot between.",
  `fn going_on(record: &${names.record}, made: f64, changed: f64) -> String {`,
  `let placed = ${names.record} {`,
  `${stampIdent}: moment_at(made),`,
  `${changeIdent}: moment_at(changed),`,
  "..record.clone()",
  "};",
  "",
  "format!(",
  '"{}.{}",',
  "cursor_of(None, &placed).unwrap_or_default(),",
  "cursor_of(order_read(true), &placed).unwrap_or_default()",
  ")",
  "}",
  "",
  "/// What a statement in the order records were made leaves to tell in the order they",
  "/// were changed. Each record it tells is told as it is by now, so where that is a",
  "/// change it is noted here, and is not told a second time as one.",
  "///",
  "/// `opened` is when a connection that reads the whole list began to. Whatever was",
  "/// changed before then, less the longest a write may take, is told by that reading,",
  "/// so there is nothing before it left to tell. The database's clock is taken to be",
  "/// ahead by as much as the records read say it is, as in `turn_of`.",
  `fn noted_in(changed: &Followed, state: &Followed, records: &[${names.record}], answered: f64, opened: Option<f64>) -> Followed {`,
  `let read: Vec<(String, f64, f64)> = records`,
  ".iter()",
  `.map(|record| (${key.text}, stamp_of(&record.${stampIdent}), stamp_of(&record.${changeIdent})))`,
  ".collect();",
  "let lead = read",
  ".iter()",
  ".map(|(_, _, stamp)| stamp - answered)",
  ".filter(|ahead| *ahead <= 0.0)",
  ".fold(changed.lead, f64::max);",
  "let done = opened.map_or(changed.done, |opened| changed.done.max((opened + lead).floor() - FOLLOW_LATE));",
  "let start = match records.first() {",
  "Some(first) if done > changed.done => Some(moved_to(place_of(first, true), true, done - 1.0)),",
  "_ => changed.start.clone(),",
  "};",
  "let mut sent: std::collections::HashMap<String, f64> = changed",
  ".sent",
  ".iter()",
  ".filter(|(_, stamp)| **stamp >= done)",
  ".map(|(key, stamp)| (key.clone(), *stamp))",
  ".collect();",
  "",
  "sent.extend(",
  "read.into_iter()",
  ".filter(|(key, made, stamp)| {",
  "*made >= state.done && state.sent.get(key) != Some(made) && stamp != made && *stamp >= done",
  "})",
  ".map(|(key, _, stamp)| (key, stamp)),",
  ");",
  "",
  "Followed {",
  "from: start.clone(),",
  "start,",
  "done,",
  "lead,",
  "sent,",
  "..changed.clone()",
  "}",
  "}",
  "",
  "/// What a statement in the order records were made comes to: each new record, as a",
  "/// list that tells of no change sends it. Where this connection asked for changes",
  "/// the place that goes with it is one in both orders. `clock` is when it was asked",
  "/// and answered, and when the connection began to read the whole list, if it did.",
  `fn made_turn(state: &Followed, records: &[${names.record}], clock: (f64, f64, Option<f64>), room: usize) -> FollowedTurn {`,
  "let (asked, answered, opened) = clock;",
  "let changed = state",
  ".changed",
  ".as_ref()",
  ".map(|changed| noted_in(changed, state, records, answered, opened));",
  "let beside = |changed: Option<&Followed>| changed.map_or(0, |changed| changed.sent.len());",
  "let turn = turn_of(",
  "state,",
  "records,",
  "(asked, answered),",
  "(room, beside(state.changed.as_deref()), beside(changed.as_ref())),",
  "false,",
  "|_, _| true,",
  "|record, made| {",
  "let place = match &changed {",
  `None => cursor_of(None, &${names.record} { ${stampIdent}: moment_at(made), ..record.clone() }).unwrap_or_default(),`,
  "Some(changed) => going_on(record, made, changed.done - 1.0 + FOLLOW_LATE),",
  "};",
  "",
  'format!("id: {place}\\ndata: {}\\n\\n", json_text(&serde_json::to_value(record).unwrap_or_default()))',
  "},",
  ");",
  "",
  "FollowedTurn {",
  "state: Followed {",
  "owed: changed.is_some() && (!turn.text.is_empty() || turn.state.rest.is_some()),",
  "changed: changed.map(Box::new),",
  "..turn.state",
  "},",
  "..turn",
  "}",
  "}",
  "",
  "/// Whether what was changed is read next, and not what is new: its pass goes on, or",
  "/// it is owed one.",
  "fn is_changes_next(state: &Followed) -> bool {",
  "state.began.is_none()",
  "&& (state.owed || state.changed.as_ref().is_some_and(|changed| changed.began.is_some()))",
  "}",
  "",
  "/// How many records a connection remembers, of both orders.",
  "fn remembered_in(state: &Followed) -> usize {",
  "state.sent.len() + state.changed.as_ref().map_or(0, |changed| changed.sent.len())",
  "}",
  "",
  "/// Whether a record is at a place in the list's own order or before it, so that a",
  "/// statement that goes on from there does not find it. A stamp a record may lack",
  "/// comes last where it is not there, as in the list.",
  `fn is_reached(record: &${names.record}, place: &${names.place}) -> bool {`,
  "let held = place_of(record, false).held;",
  "// A stamp as text is in the order of time: every record spells one the same way.",
  "let stamps = held_under(None).into_iter().map(|name| {",
  "let (ours, theirs) = (held.get(name).and_then(Value::as_str), place.held.get(name).and_then(Value::as_str));",
  "",
  "(ours.is_none(), ours).cmp(&(theirs.is_none(), theirs))",
  "});",
  "",
  "stamps",
  `.chain([${KEYS_COMPARED[resource.key.type](key.held, "place.key")}])`,
  ".find(|order| order.is_ne())",
  ".is_none_or(std::cmp::Ordering::is_lt)",
  "}",
  "",
  "/// What a statement in the order records were last changed in comes to: each change",
  "/// this connection was not told of, as the record is by now.",
  "///",
  "/// Not a record that is as it was made: that is no change. And not one that is still",
  "/// to be told as new, which it will be, as it is by then: made since the last pass",
  "/// over the new ones, or by a write that has only just become visible. It was told as",
  "/// new where it is before all that is left to tell of those, or remembered as sent, or",
  "/// where the next pass over them begins after it.",
  `fn changed_turn(state: &Followed, changed: &Followed, records: &[${names.record}], clock: (f64, f64), room: usize) -> FollowedTurn {`,
  "let turn = turn_of(",
  "changed,",
  "records,",
  "clock,",
  "(room, state.sent.len(), state.sent.len()),",
  "true,",
  "|record, key| {",
  `let made = stamp_of(&record.${stampIdent});`,
  "",
  `stamp_of(&record.${changeIdent}) != made`,
  "&& (made < state.done",
  "|| state.sent.contains_key(key)",
  "|| state.start.as_ref().is_some_and(|start| is_reached(record, start)))",
  "},",
  "|record, stamp| {",
  "format!(",
  '"event: changed\\nid: {}\\ndata: {}\\n\\n",',
  "going_on(record, state.done - 1.0 + FOLLOW_LATE, stamp),",
  "json_text(&serde_json::to_value(record).unwrap_or_default())",
  ")",
  "},",
  ");",
  "",
  "FollowedTurn {",
  "state: Followed {",
  "owed: state.owed && turn.state.began.is_some(),",
  "changed: Some(Box::new(turn.state)),",
  "..state.clone()",
  "},",
  "text: turn.text,",
  ...(reads ? ["fresh: turn.fresh,"] : []),
  "}",
  "}",
  "",
  "/// Where a request to follow asks to begin, in each of the two orders, with what is",
  "/// wrong with the asking: the second only where it asked to be told of changes, by",
  `/// \`${CHANGES_PARAMETER}\`. That is \`${CHANGES_ALL}\`, or a moment to begin at in both, for somebody who has`,
  "/// the list already and wants what comes after it.",
  "///",
  "/// A place an event gave holds one in each, with a dot between. One that holds only",
  "/// the first (a page's `next`, or an event of a stream that told no changes) says",
  "/// when the record it was made of was made, and the changes since then are told.",
  "#[allow(clippy::type_complexity)]",
  `fn beginning_of(query: &[(String, String)]) -> (Option<${names.place}>, Option<Option<${names.place}>>, Vec<${names.issue}>) {`,
  "let given = |name: &str| -> Vec<&str> {",
  "query",
  ".iter()",
  ".filter(|(given, _)| given == name)",
  ".map(|(_, value)| value.as_str())",
  ".collect()",
  "};",
  `let (values, places) = (given(${rustString(CHANGES_PARAMETER)}), given(${rustString(AFTER_PARAMETER)}));`,
  "// The same query with one of the two places in it.",
  "let one = |text: &str| -> Vec<(String, String)> {",
  "query",
  ".iter()",
  `.filter(|(name, _)| name != ${rustString(AFTER_PARAMETER)})`,
  ".cloned()",
  `.chain([(${rustString(AFTER_PARAMETER)}.to_string(), text.to_string())])`,
  ".collect()",
  "};",
  "let (made, changed) = match places[..] {",
  "[place] => match place.split_once('.') {",
  "None => (after_of(query, None), Ok(None)),",
  "Some((made, changed)) => {",
  "let made = after_of(&one(made), None);",
  "let changed = if made.is_ok() { after_of(&one(changed), order_read(true)) } else { Ok(None) };",
  "",
  "(made, changed)",
  "}",
  "},",
  "_ => (after_of(query, None), Ok(None)),",
  "};",
  "let asked = values.first().copied();",
  `let since = asked.filter(|asked| *asked != ${rustString(CHANGES_ALL)});`,
  "let begins = since.and_then(instant);",
  "let wrong = if values.len() > 1 {",
  `Some(${rustString(FILTER_MESSAGES.repeated)})`,
  "} else if since.is_some() && begins.is_none() {",
  `Some(${rustString(CHANGES_UNREADABLE)})`,
  "} else if since.is_some() && !places.is_empty() {",
  `Some(${rustString(CHANGES_PLACED)})`,
  "} else {",
  "None",
  "};",
  `let mut issues: Vec<${names.issue}> = wrong`,
  ".into_iter()",
  `.map(|message| ${names.issue} { path: ${rustString(CHANGES_PARAMETER)}.to_string(), message: message.to_string() })`,
  ".collect();",
  `let mut place = |read: Result<Option<${names.place}>, ${names.issue}>| {`,
  "read.unwrap_or_else(|unplaced| {",
  "issues.push(unplaced);",
  "None",
  "})",
  "};",
  "let (made, changed) = (place(made), place(changed));",
  "// No key is smaller than the one this place has: every record of its moment comes",
  "// after it.",
  `let least = |changed: bool, milliseconds: f64| moved_to(${names.place} { key: ${LEAST_KEY[resource.key.type]}, held: serde_json::Map::new() }, changed, milliseconds);`,
  "// A moment as a place in both orders. `followed_from` begins as long before a place",
  "// as a write may take, so it is put that much after: from this moment, and no sooner.",
  "let placed = begins.map(|text| stamp_of(&text) + FOLLOW_LATE);",
  "let since_made = made",
  ".as_ref()",
  `.and_then(|place| place.held.get(${rustString(stamp)}))`,
  ".and_then(Value::as_str)",
  ".map(stamp_of);",
  "let second = asked.map(|_| match placed {",
  "Some(placed) => Some(least(true, placed)),",
  "None => changed.or_else(|| since_made.map(|made| least(true, made))),",
  "});",
  "let first = match placed {",
  "Some(placed) => Some(least(false, placed)),",
  "None => made,",
  "};",
  "",
  "(first, second, issues)",
  "}",
  "",
];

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

/**
 * What a look comes to on a list that can tell of a change: a statement in the order
 * the records were made, and then one in the order they were changed, as
 * `twoStatements` in the server kit has them.
 */
const twoStatements = (resource: Resource, names: RustNames, reads: boolean): readonly string[] => {
  const follow = followNames(names);
  const asking = (method: "follow" | "changed", from: string): readonly string[] => [
    "let repository = self.repository.clone();",
    `let query = ${follow.query} {`,
    "limit: FOLLOW_PAGE,",
    `after: ${from}.from.clone(),`,
    ...narrowedBy(resource, names).map(({ local }) => `${local}: self.${local}.clone(),`),
    "};",
    "// Read before the gate and not after it: whatever is there by now, a statement",
    "// that has yet to be sent will find.",
    "let asked = self.following.now();",
    "let records = self",
    ".following",
    `.through(async move { repository.${method}(query).await })`,
    ".await?;",
    "",
  ];

  return [
    "/// What a look finds. The new ones alone where nobody asked for changes, where there",
    "/// are any, and where a page of them came back full: then the pass goes on with the",
    "/// next statement, and what was changed waits until it is over. The changes alone",
    "/// while a pass of their own goes on, and where they are owed one. So the two are",
    "/// asked in one turn only where the first found nothing.",
    `async fn found(&self) -> Result<FollowedTurn, ${names.storageError}> {`,
    "let state = &self.state;",
    "let first = if is_changes_next(state) { None } else { Some(self.made().await?) };",
    "let reached = first.as_ref().map_or(state, |first| &first.state);",
    "let of = match &reached.changed {",
    "// What it found is sent before what was changed is asked for. That statement waits",
    "// at the gate for as long as the process is busy, and nobody who was taken off a",
    "// record in that time, or whose record was deleted in it, may still be sent it. So",
    "// nothing that holds a record waits here for a second place. What was changed is",
    "// owed, and read next. The same in the middle of a pass over what is new, and",
    "// having to rest after one.",
    "Some(of) if first.is_none() || (reached.began.is_none() && !reached.owed) => of,",
    `_ => return Ok(first.unwrap_or_else(|| FollowedTurn { state: state.clone(), text: String::new()${reads ? ", fresh: 0" : ""} })),`,
    "};",
    "",
    "self.changed(reached, of).await",
    "}",
    "",
    "/// Until when neither order is read, whichever of the two had to stop.",
    "fn resting(&self) -> f64 {",
    "[Some(&self.state), self.state.changed.as_deref()]",
    ".into_iter()",
    ".flatten()",
    ".filter_map(|state| state.rest)",
    ".fold(f64::NEG_INFINITY, f64::max)",
    "}",
    "",
    "/// One statement of what is new, with what it comes to.",
    `async fn made(&self) -> Result<FollowedTurn, ${names.storageError}> {`,
    ...asking("follow", "self.state"),
    "Ok(made_turn(&self.state, &records, (asked, self.following.now(), self.opened), self.place.room()))",
    "}",
    "",
    "/// And one of what was changed, asked in the same way.",
    `async fn changed(&self, state: &Followed, of: &Followed) -> Result<FollowedTurn, ${names.storageError}> {`,
    ...asking("changed", "of"),
    "Ok(changed_turn(state, of, &records, (asked, self.following.now()), self.place.room()))",
    "}",
    "",
  ];
};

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
  const changing = changeField(resource) !== undefined;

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
    ...(changing
      ? [
          "// When it began to read the whole list, where it did (`noted_in`).",
          "opened: Option<f64>,",
        ]
      : []),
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
    ...(changing
      ? [
          "// Resting: nothing is asked until the clock has moved on, whichever of the two",
          "// orders had to stop.",
          "if self.following.now() < self.resting() {",
        ]
      : [
          "// Resting: nothing is asked until the clock has moved on.",
          "if self.state.rest.is_some_and(|rest| self.following.now() < rest) {",
        ]),
    `return ${found(`Ok(FollowedTurn { state: self.state.clone(), text: String::new()${reads ? ", fresh: 0" : ""} })`)};`,
    "}",
    "",
    ...(changing
      ? [found("self.found().await"), "}", "", ...twoStatements(resource, names, reads)]
      : [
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
        ]),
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
    ...(changing
      ? [
          "// Nor where what was changed is still to be read, unless the connection has to rest.",
          "let between = self.following.now() < self.resting()",
          "|| (self.state.began.is_none() && !is_changes_next(&self.state));",
          "",
          "if between {",
        ]
      : ["if self.state.began.is_none() {"]),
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
    changing
      ? "self.place.remembers(remembered_in(&self.state));"
      : "self.place.remembers(self.state.sent.len());",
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
    ...(changing
      ? [
          "let (after, changes, unbegun) = beginning_of(query);",
          "// What is left narrows the list, or is nothing it knows.",
          "let narrowing: Vec<(String, String)> = query",
          ".iter()",
          `.filter(|(name, _)| name != ${rustString(CHANGES_PARAMETER)})`,
          ".cloned()",
          ".collect();",
        ]
      : []),
    narrowsList(resource)
      ? `let (${parts.map(({ local }) => `${local}, `).join("")}mut issues) = narrowed(${changing ? "&narrowing" : "query"});`
      : `let mut issues = unanswerable(${changing ? "&narrowing" : "query"});`,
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
    ...(changing
      ? ["issues.extend(unbegun);", ""]
      : [
          "let after = after_of(query, None).unwrap_or_else(|unplaced| {",
          "issues.push(unplaced);",
          "None",
          "});",
          "",
        ]),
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
    ...(changing
      ? [
          "// Every change there was by now is told by the reading of the whole list, where that",
          "// is what this begins with, and not after it.",
          "let opened = after.is_none().then(|| following.now());",
        ]
      : []),
    `let mut turns = ${follow.turns} {`,
    "following,",
    "repository,",
    ...(reads ? ["audit,", "arrived,"] : []),
    ...(guarded ? ["identify,", "named,", "whose,"] : []),
    ...parts.map(({ local }) => `${local},`),
    ...(changing
      ? [
          "opened,",
          "state: Followed {",
          "changed: changes.map(|after| Box::new(followed_from(after, true))),",
          "..followed_from(after, false)",
          "},",
        ]
      : ["state: followed_from(after),"]),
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
    changing
      ? "turns.place.remembers(remembered_in(&turns.state));"
      : "turns.place.remembers(turns.state.sent.len());",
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
