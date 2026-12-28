import { tsString } from "@formationjs/core";
import type { Audited, Resource, SortField } from "@formationjs/resource";
import {
  AFTER_PARAMETER,
  CHANGES_ALL,
  CHANGES_PARAMETER,
  FILTER_MESSAGES,
  changeField,
  narrowsList,
  ownOrderFields,
  supports,
} from "@formationjs/resource";

import type { Guard } from "./adapters.js";
import type { ServerNames } from "./names.js";
import {
  ARRIVED_TYPE,
  AUDIT_TYPE,
  CALLER_TYPE,
  FOLLOWING_TYPE,
  access,
  keyText,
  nounOf,
} from "./names.js";
import { asksWho, namesCaller } from "./records.js";
import type { Kept } from "./records.js";

/**
 * Following a list: what the handlers module of a resource that can be
 * followed (`Resource.followed`) has in it besides, and nothing of any other's.
 *
 * A follower is sent the list's records and then each new one, as server-sent
 * events on one connection. No record is ever handed to a connection: the
 * server asks the repository again, every two seconds, for what follows a
 * place in the list's own order. Three things decided that.
 *
 * - **A statement is the only source of records.** Which records a caller is
 *   given is a clause of every statement that reads them, so a stream made of
 *   statements keeps the rules a list keeps, with nothing to keep them a second
 *   time. A record pushed to a connection would need the rules worked out
 *   again in another language, for a caller who may have changed since.
 * - **It works over every repository there is**, one in memory and one written
 *   by hand among them, and with any number of processes, since none of them
 *   has to hear of a record another one made.
 * - **Nothing is held between two turns but places and keys.** What a caller
 *   may see is asked afresh each turn, of who they are then.
 *
 * Two seconds is long to wait for an answer in a conversation, so a create
 * can tell the connections of this process that there was one (`tells`), and
 * each then looks before its turn: the wake. What it is told is that and
 * nothing else: not which record, nor whose. A look that finds nothing for its
 * caller sends nothing and changes nothing, and the wait for the turn goes on
 * under it, so the records a caller is sent are the same ones whatever was
 * written that is kept from them. *When* they are sent is not. A look is made
 * for a write its caller may not know of, and somebody who watches the time
 * closely can tell that there was one, though never what it was or whose:
 *
 * - A look already on its way to the database finds a record of the caller's own
 *   that was stored meanwhile, and sends it a moment before its own look would.
 * - A connection looks once at a time. Where a statement takes a tenth of a
 *   second or more, one under way puts off the look for the caller's own record,
 *   and that record comes later. Both together are held to a bound by the law: a
 *   tenth of a second (`wake`) and what two looks take. A look is finding out who
 *   is calling, the wait for one of the four places, the statement, and finding
 *   out who is calling once more where the statement found something to send.
 * - Where records are also made by another process, or become visible late, a
 *   look can bring one of those to its caller before its turn.
 *
 * Nothing done to a look closes that: whatever moment one is made at, it can
 * find the caller's own record. Only a list that never looks early would. So
 * that is what a list is that keeps records from some of its callers
 * (`hides`): it has no wake, a write makes nobody look, and none of the above
 * is about it. Its config can ask for the wake by a word that says what is
 * traded (`"wake": "shows-writes"`), and every run then says what shows. A
 * list that hides nothing has the wake without asking, since a write there is
 * nothing to hide: every follower is sent the record. `"wake": "never"` is the
 * other way about.
 *
 * What is left where nobody looks early is load, and it is not closed. One
 * write or a few move nothing. Where a page of records (200) or more come
 * within about half a minute, whoever is given them reads a page after
 * another, and reads them again each turn until they have grown old (`late`),
 * through the same four places. The turns of the other followers, of this
 * list and of any other, can come later by the time that takes. Measured with
 * a file of 1,000 records and statements of 40 milliseconds: nothing where 6
 * others are given it, 40 milliseconds, once, where 12 are, up to half a second
 * a turn where 60 are, and with 198 a turn every three and a half to four
 * seconds where it was two.
 * So a large import can show to somebody who is not given it: that a lot was
 * written, and about when. Never what, by whom or for whom. That is what any
 * heavy load on a shared service does. The law holds both halves: nothing
 * moves short of a page, and it does for 1,000 with 60 others at 40
 * milliseconds. Putting later pages behind the turns at the gate was measured
 * and not taken: it removes nearly all of it, and a later page is then never
 * let in while turns keep waiting, so with 198 at 60 milliseconds the longest
 * silence of somebody who is given the records went from 5 seconds to over 9,
 * towards the 20 at which a client gives up.
 *
 * Dropping a look when the four places are taken was tried and is worse: the turns
 * still move, and an ordinary record waits for its turn as soon as more than four
 * connections look at the same moment. What is done at the gate is an order: a
 * turn that waits goes before a look that waits (`gateFunction`), so that a
 * write to a list that is woken does not move the turn of one that is not. And
 * a look that nobody needs any more is let go before either, since it asks
 * nothing.
 *
 * Several processes change none of this. A wake is within one process, and a
 * follower connected to another waits for its turn. Nothing passes between them.
 *
 * The one hard part is which records are new. A database stamps a record when
 * its transaction begins and shows it when that commits, so a record can turn
 * up *behind* one already sent. `turnOf`, below, is the whole of the answer: a
 * pure function, held to its promise by `laws/following.test.ts` over clocks
 * that disagree and writes that finish late.
 *
 * A follower can ask to be told of changes as well, where the records say when
 * they were last changed (`changeField`). A change is then found as a new record
 * is, by the same function over a second statement: the same list, for the same
 * caller, in the order its records were last changed in. Two things follow from
 * its being a second order and not a second kind of news.
 *
 * - **It is asked for.** A turn that is asked for both is two statements where it
 *   was one, and the events have a name that a client written before there were
 *   any passes over. So a request that does not say the word is answered to the
 *   byte as it was.
 * - **Each order knows of the other.** A record that is new is not also changed,
 *   and one that was changed before it was told as new is told once. So the turn
 *   in one order notes what it told of the other (`notedIn`), and a record that
 *   the first has yet to tell is left to it. What the two remember is counted
 *   together, in the room one had.
 *
 * What is not told is a record that is gone from the list the caller is given: no
 * statement finds one that is not there, whether it was deleted, stopped being
 * theirs, or no longer answers the filter. A tombstone kept for followers would
 * say to somebody that a record they were never given had been there.
 *
 * Everything a framework sends is made here, headers and bytes alike, so the
 * three TypeScript bindings cannot differ in it.
 */

/** The media type a list is asked for as events by, and answered in. */
export const EVENTS_MEDIA_TYPE = "text/event-stream";

/** Whether a resource's list can be followed. */
export const follows = (resource: Resource): boolean => resource.followed === true;

/** Whether a followed list can tell of a change, to whoever asks for it. */
export const tellsChanges = (resource: Resource): boolean => changeField(resource) !== undefined;

/** What a request is told of `changes` where it is neither of the two things that may be said. */
export const CHANGES_UNREADABLE = `Must be "${CHANGES_ALL}", or a date and time in UTC to begin at, as 2030-01-21T09:30:00Z`;

/** And where it is a moment to begin at, beside a place to go on from. */
export const CHANGES_PLACED = `Cannot be a time to begin at beside "${AFTER_PARAMETER}", which says where to go on from: send "${CHANGES_ALL}" with it`;

/**
 * Whether a list keeps a record from somebody who may list it: the rule for
 * reading one, as resolved (`RecordScopes.read`), is anything but every record.
 * That is a field the server fills with who made the record (`caller-field`),
 * a list of callers' names (`list-field`), and a rule that goes through the
 * record pointed at (`through`). Asked as "not all", so that a kind of rule
 * added later hides until somebody says here that it does not.
 *
 * Nothing else hides. Who may list at all is `access`, and whoever it turns
 * away follows nothing. A filter is the caller's own choice among records they
 * are given. And a repository of a list with no such rule is handed no caller
 * (`asksWho`), so no statement of it can answer two callers differently.
 */
export const hides = (kept: Kept | undefined): boolean => kept?.read !== undefined;

/**
 * Whether a write in this process ends the wait of whoever follows the list
 * (the wake): whether its handlers hold any of that at all.
 *
 * Its own routes have to make records, or nothing here could say there is a
 * new one. A resource that is only read is filled by somebody else, and its
 * followers wait out their turns. A create and a file of them. An update where
 * the list can tell of one, and then only the connections that asked to be told
 * look for it (`tellsOf`). Never a delete: nothing is sent of one, so there would
 * be nothing to look for.
 *
 * And the list has to hide nothing, or to have asked by name
 * (`"wake": "shows-writes"`). A look made for a write is made for every
 * follower, also for one who is not given the record, and it can find that
 * follower's own next record or stand in the way of the look that would have.
 * So when their record comes shows that something was written, and nothing
 * done to a look closes that (see the top of this file). A list that hides
 * records therefore has no wake unless its config says the words. Not a wake
 * that is switched off: the text is not written, so that what is not there is
 * the proof. `"wake": "never"` leaves it unwritten whatever the list hides.
 */
export const tells = (resource: Resource, kept: Kept | undefined): boolean =>
  follows(resource) &&
  (supports(resource, "create") || (tellsChanges(resource) && supports(resource, "update"))) &&
  resource.wake !== "never" &&
  (resource.wake === "shows-writes" || !hides(kept));

/** Which writes of a list that has a wake end a wait: each is what its handlers call when one was made. */
export const tellsOf = (
  resource: Resource,
  kept: Kept | undefined,
): Readonly<{ made: boolean; changed: boolean }> => ({
  made: tells(resource, kept) && supports(resource, "create"),
  changed: tells(resource, kept) && tellsChanges(resource) && supports(resource, "update"),
});

/**
 * Whether a list was given a wake that it would not have had: it hides
 * records, and its config asked. What a run says of it each time
 * (`resource/follow-shows-writes`).
 */
export const wakeShowsWrites = (resource: Resource, kept: Kept | undefined): boolean =>
  tells(resource, kept) && hides(kept);

/**
 * What a follower is held to, and what a process is. Exported for the API's
 * description and the README of a project, which say the same numbers.
 *
 * - `turn`: how long after one statement the next is asked. Two seconds is
 *   soon enough for a person and seldom enough for a database: a statement a
 *   connection every two seconds, over an index the list already has or not.
 * - `wake`: how far apart the moments are at which a connection that was told
 *   of a write may look before its turn, in a list that has a wake (`tells`).
 *   A tenth of a second is as soon as a
 *   person can tell, and is many times what the statement usually takes, so one
 *   look is over before the next. Where it is not, the next waits for it, and the
 *   record it would have found comes later. However many writes there are, a
 *   connection asks ten times a second and no more. The moments are counted from
 *   the last turn and not from the last look: counted from a look, every write a
 *   caller may not know of would put off the next record that is theirs, however
 *   quick the statements.
 * - `late`: how long a write may take to become visible and still be sent.
 * - `sent`: how many records made in that time a connection remembers having
 *   sent before it stops to let some of them grow old.
 * - `remembered`: how many of those all the connections of a process remember
 *   between them, whatever lists they follow. `sent` is a bound on one
 *   connection, and `open` on one list, so without this the most a process
 *   could be made to remember is their product for every list it has: two
 *   million keys a list, by followers who may need no sign-in and one file of
 *   ten thousand records. Measured, one such list takes a Rust service past the
 *   memory a created project's container is given and two take a TypeScript one
 *   past the heap Node has there (`docs/product.md` has the figures). A
 *   connection that finds no room left rests as one past `sent` does, and has
 *   never less room than one page, so that each of them still moves on: so up
 *   to two pages a connection are remembered past this number, and up to four
 *   where it asked for changes, which are a second reading. Connections
 *   with no name, which a list open to anybody has, may hold half of it
 *   between them and no more. A review filled all of it from an open list
 *   with some thirty connections that read a little and stopped, and each
 *   follower of a guarded list was then sent a page or two each half minute.
 *   Whoever has a name still shares the other half with everybody who has one:
 *   a share for each caller is not built.
 * - `life`: how long a connection is kept. One that outlived every token and
 *   every deployment would be asked who it is by nothing but itself, and a
 *   caller identified by a certificate has no token to expire.
 * - `silence`: how long the generated client reads nothing before it takes the
 *   connection for dead. Something is written every turn, also by a connection
 *   that rests, so this is ten of them, and still soon enough for whoever is
 *   looking at a page that has stopped. It is room for a process whose statements
 *   wait for each other, up to a bound: connections, of every followed list in
 *   the process, times what a statement takes, over the four in flight, is how
 *   long all of them take to have a turn, and has to stay well under this. 200
 *   connections at 40 milliseconds are 2 seconds, and at 400 are all 20. So
 *   something is written every two seconds only while the process keeps up.
 *   A look adds nothing to it but a statement that was already under way: a turn
 *   that waits goes before a look that waits, and a look whose turn has come is
 *   not asked (`over`). Records do add to it where a page of them or more come
 *   within half a minute: whoever is given them has a statement for each page,
 *   every turn until they have grown old, and each of those is one more to wait
 *   for.
 */
export const FOLLOW = {
  page: 200,
  turn: 2_000,
  wake: 100,
  late: 30_000,
  sent: 10_000,
  remembered: 200_000,
  life: 900_000,
  silence: 20_000,
  open: 200,
  each: 6,
  atOnce: 4,
  retryAfter: 5,
} as const;

/** The first moment of the year 1, the first a database's calendar and ISO text both have. */
const FIRST_MOMENT = -62_135_596_800_000;

/** What a query that follows a list is told of a parameter that puts a page in its place. */
export const NOT_FOLLOWED =
  "Cannot be given for a list that is followed, which is in the list's own order";

/** The parameters that say which page of a list, or in what order: none is a follower's to give. */
export const UNFOLLOWED_PARAMETERS = ["sort", "offset", "limit"] as const;

/** What a refusal to open one more connection says went wrong, by its status. */
export const followProblems: readonly string[] = [
  `Readonly<{ error: "too_many" }>`,
  `Readonly<{ error: "busy" }>`,
];

/**
 * What following is given by whoever runs the service. One text for each
 * resource's handlers and for the app that hands one to all of them.
 *
 * `woken` is whether a list is in it that looks before its turn: the handlers'
 * own (`tells`), or any of an app's. Only then does a gate know of looks. A
 * gate that knows of them is given to one that does not, and the other way
 * about, since the second thing it takes may be left out.
 */
export const followingType = (woken: boolean): readonly string[] => [
  "/**",
  " * What following a list is given by whoever runs the service. All of it may be",
  " * left out.",
  " *",
  " * `leaving` is aborted when this process is about to stop: every list being",
  " * followed is then closed in order, and whoever followed it asks again and",
  " * reaches a process that is staying. Without it a stop waits for them, and cuts",
  " * them off when it has waited long enough.",
  " *",
  " * `wait` and `now` are the time: a pause that ends early when its signal is",
  " * aborted, and a clock in milliseconds that never goes back. A test passes its",
  " * own, and then no test sleeps.",
  " *",
  ` * \`gate\` lets a statement through when there is room for one. At most ${FOLLOW.atOnce} are in`,
  " * flight at a time in a process, however many are following, so that followers",
  " * cannot take every connection the database has. The app makes one and hands it",
  " * to every resource; a resource handed none makes its own.",
  " *",
  " * `room` says how many of the records it sent a connection may remember. It is",
  " * told how many the connection remembered and how many it does now, and answers",
  ` * how many it may: what the others leave of the ${FOLLOW.remembered.toLocaleString("en-US")} a process remembers`,
  " * between all who follow. A connection with no room left rests until what it",
  " * holds has grown old, so that many followers and one large import cannot take",
  " * the memory the process has. `named` is whether the connection is somebody's:",
  " * a list that asks who is calling says so of a caller it knows, and nothing is",
  " * said for anybody else. The one made here keeps half of the room from those",
  " * with no name, so that followers who need no sign-in cannot take what a",
  " * signed-in follower is given. One of a deployment's own may leave `named`",
  " * unread, and then shares its room first come, first served. The app makes one",
  " * and hands it to every resource; a resource handed none makes its own.",
  ...(woken
    ? [
        " *",
        " * `over` is given with a look made before a turn, for a write this process",
        " * answered, and says whether nobody needs the look any more. One that waits goes",
        " * after every turn that waits, so that what is written to one list does not put",
        " * off the turn of another. One that is over is let go without being asked.",
      ]
    : []),
  " */",
  `export type ${FOLLOWING_TYPE} = Readonly<{`,
  "leaving?: AbortSignal;",
  "wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;",
  "now?: () => number;",
  woken
    ? "gate?: <T>(ask: () => Promise<T>, over?: () => boolean) => Promise<T>;"
    : "gate?: <T>(ask: () => Promise<T>) => Promise<T>;",
  "room?: (was: number, is: number, named?: boolean) => number;",
  "}>;",
  "",
];

/**
 * The same name in an app no list of which can be followed: the one part of it an entry
 * point passes. The rest is for lists, and there are none to hand it to.
 */
export const unfollowedType: readonly string[] = [
  "/**",
  " * What following a list is given by whoever runs the service. No list here can be",
  ' * followed, so nothing reads it. Once one is (`"follow": true` in',
  " * formation.config.json), `leaving` is what closes its streams when this process",
  " * is about to stop.",
  " */",
  `export type ${FOLLOWING_TYPE} = Readonly<{ leaving?: AbortSignal }>;`,
  "",
];

/**
 * What shares out the records a process remembers having sent: in each
 * resource's handlers, and in the app, which makes one for all of them.
 *
 * One connection remembers up to `FOLLOW.sent` of the records it sent, and
 * `FOLLOW.open` may follow each list. Without a number for the process the
 * most it can be made to hold is their product for every followed list, by
 * followers who may need no sign-in and one file of records. It is a count and
 * nothing else: which records they are stays with each connection.
 *
 * Two counts, since a review: what connections with a name remember, and what
 * those with none do. With one count the room went to whoever came first, and
 * a connection nobody reads keeps what it holds until its life ends. So
 * anybody could fill it from a list that asks for no sign-in, and slow the
 * followers of one that does. Those with no name now have half between them at
 * the most. What they hold is counted against the others only up to that half:
 * each may go two pages past its room, and counted in full those pages would
 * come out of the half that is kept from them.
 */
export const roomFunction: readonly string[] = [
  "/**",
  " * Shares out the `most` sent records a process remembers among its connections. A",
  " * connection says how many it remembered and how many it does now, and is told",
  " * how many it may: what the others leave. How many are remembered changes as",
  " * connections come, read and go: the one thing here that does.",
  " *",
  " * Connections with no name hold half of it between them at the most, whatever",
  " * is free, so that a list anybody may follow cannot take the room of a",
  " * signed-in follower. And what they hold counts against the others only up to",
  " * that half: a connection may go two pages past its room, and counted in full",
  " * those pages would come out of the half that is kept from them. Those with a",
  " * name share the rest first come, first served.",
  " */",
  `const roomFor = (most: number): NonNullable<${FOLLOWING_TYPE}["room"]> => {`,
  "const remembered = { named: 0, nameless: 0 };",
  "const half = Math.floor(most / 2);",
  "",
  "return (was, is, named = false) => {",
  'remembered[named ? "named" : "nameless"] += is - was;',
  "",
  "return Math.max(",
  "named",
  "? most - Math.min(remembered.nameless, half) - (remembered.named - is)",
  ": Math.min(most - remembered.named, half) - (remembered.nameless - is),",
  "0,",
  ");",
  "};",
  "};",
  "",
];

/**
 * What lets a number of statements through at a time: in each resource's
 * handlers, and in the app.
 *
 * Where a list looks before its turn (`woken`), a turn that waits goes before a
 * look that waits. All the followed lists of an app wait for the same places,
 * so in the order they came a look for a write to one list stood ahead of
 * another list's turn, and writes to a list that is woken moved the turns of a
 * list that keeps to them, where a write is to make nobody look. A look is
 * never dropped for it. That was tried at a full gate and broke ordinary
 * delivery: more than four connections looking at one moment is what every
 * write to a list with a few followers is.
 *
 * A look that waits until its own turn has come is then not asked (`over`). It
 * also has to leave. While a process has more turns than it can keep up with, a
 * turn always waits, so a look is never let through, and each connection would
 * leave one behind every turn for as long as the list goes on being written to:
 * 3,992 of them after a minute with 198 connections, statements of 60
 * milliseconds and a write every half second, each holding what its connection
 * had sent. So a look that waits carries its own `over`, and whenever a place is
 * handed on, one that is over is let go before anything else. It asks nothing,
 * so it costs a turn nothing, and hands the place on at once to the next that
 * is over, and then to a turn. What can wait is then about one look a
 * connection, which the law counts.
 *
 * What is left: a turn still waits for the statements already let through, a
 * look among them, for as long as one of those takes. That is what any load on
 * the database does to it. And it waits behind the pages of whoever is given a
 * page of new records or more, of this list or of another, which are turns like
 * its own (see the top of this file).
 */
export const gateFunction = (woken: boolean): readonly string[] =>
  woken
    ? [
        "/**",
        " * Lets `most` through at a time. Of the rest, a turn goes before a look made",
        " * before one, which is what is given with an `over`, and each of the two in the",
        " * order they came. A look that is over goes before both: it asks nothing, and",
        " * left to wait it would stay for as long as turns keep coming. Who is waiting,",
        " * and how many are through, change as they come and go: the things here that do.",
        " */",
        `const atMost = (most: number): NonNullable<${FOLLOWING_TYPE}["gate"]> => {`,
        "const turns = new Set<() => void>();",
        "// Each look that waits, with what says whether anybody still needs it.",
        "const looks = new Map<() => void, () => boolean>();",
        "const through = { count: 0 };",
        "",
        "return async (ask, over) => {",
        "if (through.count >= most) await new Promise<void>((go) => void (over === undefined ? turns.add(go) : looks.set(go, over)));",
        "else through.count += 1;",
        "",
        "try {",
        "return await ask();",
        "} finally {",
        "// A look nobody needs first, so that none is left behind. Then a look only where",
        "// no turn waits: what is written to one list must not put off the turn of",
        "// another.",
        "const gone = [...looks].find(([, past]) => past())?.[0];",
        "const [turn] = turns;",
        "const [look] = looks.keys();",
        "const next = gone ?? turn ?? look;",
        "",
        "// The place is handed on to whoever is next, and only given up where nobody",
        "// is: given up first, somebody who has just come would take it before them.",
        "if (next === undefined) through.count -= 1;",
        "else {",
        "turns.delete(next);",
        "looks.delete(next);",
        "next();",
        "}",
        "}",
        "};",
        "};",
        "",
      ]
    : [
        "/**",
        " * Lets `most` through at a time, and the rest in the order they came. Who is",
        " * waiting, and how many are through, change as they come and go: the two things",
        " * here that do.",
        " */",
        `const atMost = (most: number): NonNullable<${FOLLOWING_TYPE}["gate"]> => {`,
        "const waiting = new Set<() => void>();",
        "const through = { count: 0 };",
        "",
        "return async (ask) => {",
        "if (through.count >= most) await new Promise<void>((go) => waiting.add(go));",
        "else through.count += 1;",
        "",
        "try {",
        "return await ask();",
        "} finally {",
        "const [next] = waiting;",
        "",
        "// The place is handed on to whoever is next, and only given up where nobody",
        "// is: given up first, somebody who has just come would take it before them.",
        "if (next === undefined) through.count -= 1;",
        "else {",
        "waiting.delete(next);",
        "next();",
        "}",
        "}",
        "};",
        "};",
        "",
      ];

/** The stamp a followed list is in the order of, which it was refused without. */
const firstStamp = (resource: Resource): SortField => {
  const [first] = ownOrderFields(resource);

  if (first === undefined) {
    // `resourceFromForm` refuses to follow such a list, so none gets here.
    throw new Error(`"${resource.name}" is followed, and its list is in no order of time.`);
  }

  return first;
};

/** Whether a record holds that stamp as a `Date`, and not as text. */
const heldAsDate = (resource: Resource, name: string): boolean =>
  resource.fields.some(
    (field) =>
      field.path[field.path.length - 1] === name &&
      field.shape.kind === "date" &&
      field.shape.encoding === "date-object",
  );

/** The answer a request to follow comes to: any other answer, or one of three of its own. */
export const followAnswerType = (names: ServerNames): readonly string[] => [
  "/**",
  " * What a request to follow the list is answered with: what any request may be, or",
  " * the events, or a refusal to open one more connection. `events` is the body of a",
  " * 200 that goes on until it is closed, sent with `EVENT_HEADERS`. `retryAfter` is",
  " * in seconds, and goes out as the `Retry-After` header.",
  " */",
  `export type ${names.followAnswerType} =`,
  `  | ${names.answerType}`,
  "  | Readonly<{ status: 200; events: ReadableStream<Uint8Array> }>",
  `  | Readonly<{ status: 429 | 503; body: ${names.problemType}; retryAfter: number }>;`,
  "",
];

/** `follow`, as the handlers' type declares it. */
export const followSignature = (names: ServerNames, guarded: boolean): string =>
  `follow: (${[...(guarded ? [`who: () => Promise<${CALLER_TYPE}>`] : []), "url: string", `arrived: ${ARRIVED_TYPE}`].join(", ")}) => Promise<${names.followAnswerType}>;`;

/** `following`, as a binding's routes and factory pass it on after everything else, with its comma. */
export const followArgument = (resource: Resource): string =>
  follows(resource) ? ", following" : "";

/** What the comment over a binding's routes says of `following`, and of the address having a third answer. */
export const followNote: readonly string[] = [
  " *",
  ` * The list can be followed: a GET whose \`Accept\` asks for \`${EVENTS_MEDIA_TYPE}\` is`,
  " * answered with its records and then each new one, on a connection that stays",
  " * open. `following` is what that is given by whoever runs the service, all of it",
  " * optional: a signal that the process is about to stop, for one.",
];

/** What the comment over the handlers' type says of `follow`. */
export const followHandlerNote = (guarded: boolean): readonly string[] => [
  " *",
  " * `follow` answers a list whose `Accept` asks for events (`asksForEvents`): the",
  " * records it holds and then each new one, on one connection. It takes",
  ...(guarded
    ? [
        " * how to find out who is calling and not who is, because it asks again before",
        " * every statement: a caller whose token has expired, or who has lost the role,",
        " * is sent nothing more. ",
      ].map((line) => line.trimEnd())
    : [" * how the request arrived, which names it in the log should it fail later."]),
];

/**
 * Whether a request asks for the list as events, beside `asksForCsv`: both
 * read the header through `weighing`, which is in a followed resource's
 * module alone.
 */
export const asksForEvents = (csvMediaType: string): readonly string[] => [
  "/**",
  ` * Whether a request's \`Accept\` header asks to follow the list: it names`,
  ` * \`${EVENTS_MEDIA_TYPE}\` itself, with a weight above nothing, and weighs neither JSON`,
  " * nor CSV more. A wildcard is never a request for it. A client that takes",
  " * anything has always been answered a page, and would wait here for the end of",
  " * an answer that has none. Asked before `asksForCsv`, so of two weighed alike it",
  " * is this one.",
  " */",
  "export const asksForEvents = (accept: string | undefined): boolean => {",
  "const weightOf = weighing(accept);",
  "",
  "if (weightOf === undefined) return false;",
  "",
  `const events = weightOf(${tsString(EVENTS_MEDIA_TYPE)}) ?? 0;`,
  "",
  "return (",
  "events > 0 &&",
  `events >= (weightOf(${tsString(csvMediaType)}) ?? 0) &&`,
  "events >= jsonWeight(weightOf)",
  ");",
  "};",
  "",
];

/** Declared in the module, so no resource that is followed may have the name (`FOLLOWED_NAMES`). */
const FOLLOWED_TURN = "FollowedTurn";

/** A field of something that may not be there: `after?.createdAt`. */
const optional = (object: string, name: string): string =>
  name === access("x", name).slice(2) ? `${object}?.${name}` : `${object}?.[${tsString(name)}]`;

/** The smallest key there is, as a place that is only a moment has one: every record of that moment comes after it. */
const LEAST_KEY: Readonly<Record<Resource["key"]["type"], string>> = {
  uuid: tsString("00000000-0000-0000-0000-000000000000"),
  integer: "Number.MIN_SAFE_INTEGER",
  string: tsString(""),
};

/** Two keys in the order the list has them, by the kind of key. A uuid is text in lower case here. */
const KEYS_COMPARED: Readonly<
  Record<Resource["key"]["type"], (left: string, right: string) => string>
> = {
  uuid: (left, right) =>
    `(${left} < ${right}.toLowerCase() ? -1 : ${left} > ${right}.toLowerCase() ? 1 : 0)`,
  integer: (left, right) => `(${left} - ${right})`,
  string: (left, right) => `byCodePoint(${left}, ${right})`,
};

/**
 * What a list that can tell of a change has besides `turnOf`: a statement of
 * each of its two orders, told through that one function, and where a request
 * asks to begin in both.
 *
 * What makes this right is said where it is done, in the text. In short: `done`
 * of an order is the moment before which nothing is left to tell in it. A record
 * read in the order they were made is told as it is by then, so the change that
 * made it so is not left to tell, and is noted. While the whole list is read for
 * the first time that is so of every change there was when the reading began, so
 * the other order need not start before then, less what a write may take. And a
 * record the first order has yet to tell will be told by it as it is by then, so
 * the other passes it over.
 */
const bothOrders = (resource: Resource, names: ServerNames, change: string): readonly string[] => {
  const stamp = firstStamp(resource).name;
  const key = resource.key.name;
  const stamps = [
    stamp,
    ...ownOrderFields(resource)
      .slice(1)
      .map(({ name }) => name),
  ];

  return [
    "/**",
    " * The place to go on from after an event, for a connection that is told of",
    " * changes: a place in each of the two orders, as two cursors with a dot between.",
    " */",
    `const goingOn = (record: ${names.recordType}, made: number, changed: number): string =>`,
    `  \`\${cursorOf(undefined, movedTo(record, made))}.\${cursorOf({ by: ${tsString(change)} }, changedTo(record, changed))}\`;`,
    "",
    "/**",
    " * What a statement in the order records were made leaves to tell in the order they",
    " * were changed. Each record it tells is told as it is by now, so where that is a",
    " * change it is noted here, and is not told a second time as one.",
    " *",
    " * `opened` is when a connection that reads the whole list began to. Whatever was",
    " * changed before then, less the longest a write may take, is told by that reading,",
    " * so there is nothing before it left to tell. The database's clock is taken to be",
    " * ahead by as much as the records read say it is, as in `turnOf`.",
    " */",
    "const notedIn = (",
    "changed: Followed,",
    "state: Followed,",
    `records: readonly ${names.recordType}[],`,
    "clock: Readonly<{ answered: number; opened: number | undefined }>,",
    "): Followed => {",
    `const read = records.map((record) => ({ key: String(${access("record", key)}), made: stampOf(record), stamp: changeOf(record) }));`,
    "const lead = read",
    ".map(({ stamp }) => stamp - clock.answered)",
    ".filter((ahead) => ahead <= 0)",
    ".reduce((most, ahead) => Math.max(most, ahead), changed.lead);",
    "const done = clock.opened === undefined ? changed.done : Math.max(changed.done, Math.floor(clock.opened + lead) - FOLLOW_LATE);",
    "const [first] = records;",
    "const start = done > changed.done && first !== undefined ? changedTo(changePlaceOf(first), done - 1) : changed.start;",
    "",
    "return {",
    "...changed,",
    "from: start,",
    "start,",
    "done,",
    "lead,",
    "sent: new Map([",
    "...[...changed.sent].filter(([, stamp]) => stamp >= done),",
    "...read",
    ".filter(({ key, made, stamp }) => made >= state.done && state.sent.get(key) !== made && stamp !== made && stamp >= done)",
    ".map(({ key, stamp }) => [key, stamp] as const),",
    "]),",
    "};",
    "};",
    "",
    "/**",
    " * What a statement in the order records were made comes to: each new record, as a",
    " * list that tells of no change sends it. Where this connection asked for changes",
    " * the place that goes with it is one in both orders.",
    " */",
    "const madeTurn = (",
    "state: Followed,",
    `records: readonly ${names.recordType}[],`,
    "clock: Readonly<{ asked: number; answered: number; opened: number | undefined }>,",
    "room: number,",
    `): ${FOLLOWED_TURN} => {`,
    "const changed = state.changed === undefined ? undefined : notedIn(state.changed, state, records, clock);",
    "const turn = turnOf(state, records, clock, room, {",
    "stampOf,",
    "placeOf,",
    "movedTo,",
    "tells: () => true,",
    "said: (record, made) =>",
    "`id: ${changed === undefined ? cursorOf(undefined, movedTo(record, made)) : goingOn(record, made, changed.done - 1 + FOLLOW_LATE)}\\ndata: ${JSON.stringify(record)}\\n\\n`,",
    "current: `event: current\\ndata: {}\\n\\n`,",
    "beside: { was: state.changed?.sent.size ?? 0, is: changed?.sent.size ?? 0 },",
    "});",
    "",
    'return { ...turn, state: { ...turn.state, changed, owed: changed !== undefined && (turn.text !== "" || turn.state.rest !== undefined) } };',
    "};",
    "",
    "/** Whether what was changed is read next, and not what is new: its pass goes on, or it is owed one. */",
    "const isChangesNext = (state: Followed): boolean =>",
    "state.began === undefined && (state.changed?.began !== undefined || state.owed === true);",
    "",
    ...(resource.key.type === "string"
      ? [
          "/** Text in the order of its code points, which is the order the list has its keys in. */",
          "const byCodePoint = (left: string, right: string): number => {",
          "const [a, b] = [[...left], [...right]];",
          "const at = a.findIndex((character, index) => character !== b[index]);",
          "",
          "return at === -1 ? a.length - b.length : (a[at]?.codePointAt(0) ?? 0) - (b[at]?.codePointAt(0) ?? -1);",
          "};",
          "",
        ]
      : []),
    "/**",
    " * Whether a record is at a place in the list's own order or before it, so that a",
    " * statement that goes on from there does not find it. A stamp a record may lack",
    " * comes last where it is not there, as in the list.",
    " */",
    `const isReached = (record: ${names.recordType}, place: ${names.placeType}): boolean => {`,
    `const moment = (value: ${names.recordType}[${stamps.map((name) => tsString(name)).join(" | ")}] | null | undefined): number => (value === null || value === undefined ? Number.MAX_VALUE : new Date(value).getTime());`,
    "",
    "return (",
    [
      ...stamps.map(
        (name) => `moment(${access("record", name)}) - moment(${access("place", name)})`,
      ),
      KEYS_COMPARED[resource.key.type](access("record", key), access("place", key)),
    ].join(" || "),
    ") <= 0;",
    "};",
    "",
    "/** The place of a record in the order the list was last changed in. */",
    `const changePlaceOf = (record: ${names.recordType}): ${names.placeType} => ({`,
    `${keyText(key)}: ${access("record", key)},`,
    `${keyText(change)}: ${access("record", change)},`,
    "});",
    "",
    "/**",
    " * What a statement in the order records were last changed in comes to: each change",
    " * this connection was not told of, as the record is by now.",
    " *",
    " * Not a record that is as it was made: that is no change. And not one that is still",
    " * to be told as new, which it will be, as it is by then: made since the last pass",
    " * over the new ones, or by a write that has only just become visible. It was told as",
    " * new where it is before all that is left to tell of those, or remembered as sent, or",
    " * where the next pass over them begins after it.",
    " */",
    "const changedTurn = (",
    "state: Followed,",
    "changed: Followed,",
    `records: readonly ${names.recordType}[],`,
    "clock: Readonly<{ asked: number; answered: number }>,",
    "room: number,",
    `): ${FOLLOWED_TURN} => {`,
    "const turn = turnOf(changed, records, clock, room, {",
    "stampOf: changeOf,",
    "placeOf: changePlaceOf,",
    "movedTo: changedTo,",
    "tells: (record, key) => changeOf(record) !== stampOf(record) && (stampOf(record) < state.done || state.sent.has(key) || (state.start !== undefined && isReached(record, state.start))),",
    "said: (record, stamp) => `event: changed\\nid: ${goingOn(record, state.done - 1 + FOLLOW_LATE, stamp)}\\ndata: ${JSON.stringify(record)}\\n\\n`,",
    'current: "",',
    "beside: { was: state.sent.size, is: state.sent.size },",
    "});",
    "",
    "return { ...turn, state: { ...state, changed: turn.state, owed: state.owed === true && turn.state.began !== undefined } };",
    "};",
    "",
    "/**",
    " * Where a request to follow asks to begin, in each of the two orders: `changed` only",
    ` * where it asked to be told of changes, by \`${CHANGES_PARAMETER}\`. That is \`${CHANGES_ALL}\`, or a moment to begin`,
    " * at in both, for somebody who has the list already and wants what comes after it.",
    " *",
    " * A place an event gave holds one in each, with a dot between. One that holds only",
    " * the first (a page's `next`, or an event of a stream that told no changes) says",
    " * when the record it was made of was made, and the changes since then are told.",
    " */",
    "const beginningOf = (",
    "query: URLSearchParams,",
    `): Readonly<{ after?: ${names.placeType} | undefined; changed?: Readonly<{ after?: ${names.placeType} | undefined }>; issues: readonly ${names.issueType}[] }> => {`,
    `const values = query.getAll(${tsString(CHANGES_PARAMETER)});`,
    `const places = query.getAll(${tsString(AFTER_PARAMETER)});`,
    'const [given = ""] = places;',
    'const dot = places.length === 1 ? given.indexOf(".") : -1;',
    "const one = (text: string): URLSearchParams => {",
    "const alone = new URLSearchParams(query);",
    "",
    `alone.set(${tsString(AFTER_PARAMETER)}, text);`,
    "",
    "return alone;",
    "};",
    "const made = afterOf(dot === -1 ? query : one(given.slice(0, dot)), undefined);",
    `const changed = dot === -1 || made.issues.length > 0 ? undefined : afterOf(one(given.slice(dot + 1)), { by: ${tsString(change)} });`,
    `const [asked] = values;`,
    `const since = asked === undefined || asked === ${tsString(CHANGES_ALL)} ? undefined : ${access("PLACED", change)}(asked);`,
    `const wrong = values.length > 1 ? ${tsString(FILTER_MESSAGES.repeated)} : asked === undefined || asked === ${tsString(CHANGES_ALL)} ? undefined : since === undefined ? ${tsString(CHANGES_UNREADABLE)} : places.length > 0 ? ${tsString(CHANGES_PLACED)} : undefined;`,
    `const issues = [...(wrong === undefined ? [] : [{ path: ${tsString(CHANGES_PARAMETER)}, message: wrong }]), ...made.issues, ...(changed?.issues ?? [])];`,
    "// A moment as a place in both orders. `followedFrom` begins as long before a place",
    "// as a write may take, so it is put that much after: from this moment, and no",
    "// sooner. No key is smaller than the one it has.",
    "const placed = since === undefined ? undefined : new Date(since as string | Date).getTime() + FOLLOW_LATE;",
    `const least = { ${keyText(key)}: ${LEAST_KEY[resource.key.type]} };`,
    `const madeAt = ${optional("made.after", stamp)};`,
    "",
    "return {",
    "after: placed === undefined ? made.after : movedTo(least, placed),",
    "...(asked === undefined",
    "? {}",
    ": {",
    "changed: {",
    "after:",
    "placed !== undefined",
    "? changedTo(least, placed)",
    ": (changed?.after ?? (madeAt === undefined || madeAt === null ? undefined : changedTo(least, new Date(madeAt).getTime()))),",
    "},",
    "}),",
    "issues,",
    "};",
    "};",
    "",
  ];
};

/** The turn: the state a connection has, and the pure function that moves it on. */
const turning = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const stamp = firstStamp(resource).name;
  const key = resource.key.name;
  const others = ownOrderFields(resource).slice(1);
  const change = changeField(resource)?.name;
  // A line of the function that moves a connection on, as a list has it that can
  // tell of a change, and as every other has it.
  const either = (changing: readonly string[], plain: readonly string[]): readonly string[] =>
    change === undefined ? plain : changing;
  const at = (milliseconds: string, name: string = stamp): string => {
    const moment = `new Date(Math.max(${milliseconds}, FIRST_MOMENT))`;

    return heldAsDate(resource, name) ? moment : `${moment}.toISOString()`;
  };

  return [
    "// How many records one statement asks for, how long after one the next is",
    "// asked, how long a write may take and still be sent, how many records made in",
    "// that time are remembered, and how long a connection is kept. In milliseconds.",
    `const FOLLOW_PAGE = ${FOLLOW.page};`,
    `const FOLLOW_TURN = ${FOLLOW.turn.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_LATE = ${FOLLOW.late.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_SENT = ${FOLLOW.sent.toLocaleString("en-US").replaceAll(",", "_")};`,
    `const FOLLOW_LIFE = ${FOLLOW.life.toLocaleString("en-US").replaceAll(",", "_")};`,
    "",
    ...(tells(resource, kept)
      ? [
          "// How far apart the moments are at which a connection may look before its turn,",
          "// having been told that something was written.",
          `const FOLLOW_WAKE = ${FOLLOW.wake};`,
          "",
        ]
      : []),
    "// The first moment of the year 1: before it there is no stamp a database holds.",
    `const FIRST_MOMENT = ${FIRST_MOMENT.toLocaleString("en-US").replaceAll(",", "_")};`,
    "",
    "/**",
    " * Where a connection has got to: what its next statement asks, and what has to be",
    " * remembered so that nothing is missed and nothing is sent twice.",
    " *",
    " * A pass is a run of statements, each read on from the last, that ends when one",
    " * comes back short of a page. `began` is when the pass under way began, by this",
    " * process's clock, and `start` the place it began after; `from` is the place the",
    " * next statement reads after. Every record stamped before `done` was read by a pass",
    " * that has ended. `lead` is how far the database's clock is ahead of this one's, at",
    " * the least. `sent` is the records already sent that a pass will come to again,",
    " * each with its stamp. `rest` is a moment before which nothing is asked.",
    ...either(
      [
        " *",
        " * That is of the list in the order its records were made. `changed` is the same of",
        " * the order they were last changed in, where the connection asked to be told of",
        " * changes, and has no `changed` of its own. `owed` is whether that order is read",
        " * before this one is again: either this one found something, which was sent before",
        " * the other was read, or it stopped because the two remember all they may, and only",
        " * a reading of the other lets go of what was noted for it.",
      ],
      [],
    ),
    " */",
    "type Followed = Readonly<{",
    `from: ${names.placeType} | undefined;`,
    `start: ${names.placeType} | undefined;`,
    "began: number | undefined;",
    "rest: number | undefined;",
    "done: number;",
    "lead: number;",
    "sent: ReadonlyMap<string, number>;",
    "current: boolean;",
    ...either(["changed?: Followed | undefined;", "owed?: boolean;"], []),
    "}>;",
    "",
    "/** What one statement came to: the text to send, how many records are in it, and where the connection is then. */",
    `type ${FOLLOWED_TURN} = Readonly<{ state: Followed; text: string; fresh: number }>;`,
    "",
    `const stampOf = (record: Pick<${names.recordType}, ${tsString(stamp)}>): number => new Date(${access("record", stamp)}).getTime();`,
    "",
    "/** The same place in the order of the list, at another moment. */",
    `const movedTo = <T extends ${names.placeType}>(place: T, milliseconds: number): T & Pick<${names.recordType}, ${tsString(stamp)}> => ({`,
    "...place,",
    `${keyText(stamp)}: ${at("milliseconds")},`,
    "});",
    "",
    ...(change === undefined
      ? []
      : [
          "/** When a record was last changed, as `stampOf` says when it was made. */",
          `const changeOf = (record: Pick<${names.recordType}, ${tsString(change)}>): number => new Date(${access("record", change)}).getTime();`,
          "",
          "/** The same place in the order the list was last changed in, at another moment. */",
          `const changedTo = <T extends ${names.placeType}>(place: T, milliseconds: number): T & Pick<${names.recordType}, ${tsString(change)}> => ({`,
          "...place,",
          `${keyText(change)}: ${at("milliseconds", change)},`,
          "});",
          "",
        ]),
    "/** The place of a record in the list's own order: its key, and when it was made. */",
    `const placeOf = (record: ${names.recordType}): ${names.placeType} => ({`,
    `${keyText(key)}: ${access("record", key)},`,
    `${keyText(stamp)}: ${access("record", stamp)},`,
    ...others.map(({ name, blank }) =>
      blank
        ? `...(${access("record", name)} === undefined || ${access("record", name)} === null ? {} : { ${keyText(name)}: ${access("record", name)} }),`
        : `${keyText(name)}: ${access("record", name)},`,
    ),
    "});",
    "",
    "/**",
    " * Where a connection begins: at the start of the list, or a little before the place",
    " * it was asked to go on from. Before, because a record made just before that place",
    " * may have become visible since. How much before is what a place sent with an event",
    " * allows for (`turnOf`), so going on from one repeats only what this connection",
    " * would have read again itself.",
    " */",
    ...either(
      [
        `const followedFrom = (after: ${names.placeType} | undefined, order: "made" | "changed" = "made"): Followed => {`,
        `const placed = order === "made" ? ${optional("after", stamp)} : ${optional("after", change ?? "")};`,
        "const done = placed === undefined || placed === null ? Number.NEGATIVE_INFINITY : new Date(placed).getTime() - FOLLOW_LATE;",
        `const from = after === undefined || placed === undefined || placed === null ? after : order === "made" ? movedTo(after, done) : changedTo(after, done);`,
      ],
      [
        `const followedFrom = (after: ${names.placeType} | undefined): Followed => {`,
        `const placed = ${optional("after", stamp)};`,
        `const done = placed === undefined || placed === null ? Number.NEGATIVE_INFINITY : stampOf({ ${keyText(stamp)}: placed }) - FOLLOW_LATE;`,
        `const from = after === undefined || placed === undefined || placed === null ? after : movedTo(after, done);`,
      ],
    ),
    "",
    "return {",
    "from,",
    "start: from,",
    "began: undefined,",
    "rest: undefined,",
    "done,",
    "lead: Number.NEGATIVE_INFINITY,",
    "sent: new Map(),",
    "current: false,",
    "};",
    "};",
    "",
    "/**",
    " * What one statement's records come to: the text to send, how many records are in",
    " * it, and where the connection has got to. `asked` is this process's clock before",
    " * the statement was sent, and `answered` after its records had come.",
    " *",
    " * The hard part is a record that turns up behind one already sent. A database",
    " * stamps a record when its transaction begins and shows it when that is done, so",
    " * the order records are stamped in is not the order they are seen in. So every pass",
    " * begins again a little before the end of the last, and reads what is there again.",
    " *",
    " * How far before is worked out and not assumed, since the two clocks need not",
    " * agree. A record is never stamped later than it is read, so the largest difference",
    " * between a stamp and the moment it was read here (`lead`) is the least the",
    " * database's clock can be ahead. From it follows a moment the database's clock had",
    " * certainly passed when the pass began, and `floor` is that less the longest a",
    " * write may take. Every record stamped before `floor` was there to be read by this",
    " * pass, so the next has no need to go back past it. A write that takes longer than",
    " * `FOLLOW_LATE` can be missed.",
    " *",
    " * A stamp still to come by this process's clock says nothing of the database's: it",
    " * may as well be a record that was dated next year. So it is left out of the lead",
    " * until its time has come, which is a moment later where the clocks differ by one.",
    " *",
    " * A record stamped before the floor is settled: it is sent once and forgotten, since",
    " * no pass comes to it again. One after it is remembered in `sent`. Many records can",
    " * carry one stamp, and then none of them is settled until the clock has moved on, so",
    " * a connection that has sent `FOLLOW_SENT` of those rests until it has. Reading on",
    " * would remember records without end, and closing would begin the same again.",
    " *",
    " * `room` is how many this connection may remember by what the process has room",
    " * for, between all who follow. Where that is fewer it rests sooner, in the same",
    " * way, and misses nothing for it. Never fewer than a page, or a connection with",
    " * no room would send nothing at all.",
    " *",
    " * The place sent with a record is one `followedFrom` can go on from: `FOLLOW_LATE`",
    " * after the record's own where that is settled, and after the floor where it is not.",
    ...either(
      [
        " *",
        " * `order` is which of the two orders this is a statement of: when a record is",
        " * stamped in it, which of the records are its to tell, how one is told with the",
        " * place that goes with it, and what is said once it has caught up. `beside` is how",
        " * many records the connection remembers of the other order, before this statement",
        " * and after it. They count in the same room. So this order can have to stop for",
        " * what it noted of the other, before it has read as far as the floor, and then",
        " * the next pass goes on from no further than it got.",
      ],
      [],
    ),
    " */",
    "const turnOf = (",
    "state: Followed,",
    `records: readonly ${names.recordType}[],`,
    "clock: Readonly<{ asked: number; answered: number }>,",
    "room: number,",
    ...either(
      [
        "order: Readonly<{",
        `stampOf: (record: ${names.recordType}) => number;`,
        `placeOf: (record: ${names.recordType}) => ${names.placeType};`,
        `movedTo: (place: ${names.placeType}, milliseconds: number) => ${names.placeType};`,
        `tells: (record: ${names.recordType}, key: string) => boolean;`,
        `said: (record: ${names.recordType}, milliseconds: number) => string;`,
        "current: string;",
        "beside: Readonly<{ was: number; is: number }>;",
        "}>,",
      ],
      [],
    ),
    `): ${FOLLOWED_TURN} => {`,
    "const full = records.length >= FOLLOW_PAGE;",
    "const began = state.began ?? clock.asked;",
    `const read = records.map((record) => ({ record, key: String(${access("record", key)}), stamp: ${change === undefined ? "" : "order."}stampOf(record) }));`,
    "const lead = read",
    ".map(({ stamp }) => stamp - clock.answered)",
    ".filter((ahead) => ahead <= 0)",
    ".reduce((most, ahead) => Math.max(most, ahead), state.lead);",
    "const floor = Math.max(state.done, Math.floor(began + lead) - FOLLOW_LATE);",
    ...either(
      [
        "const fresh = read.filter(({ record, key, stamp }) => stamp >= state.done && state.sent.get(key) !== stamp && order.tells(record, key));",
      ],
      [
        "const fresh = read.filter(({ key, stamp }) => stamp >= state.done && state.sent.get(key) !== stamp);",
      ],
    ),
    "const here = new Set(read.map(({ key }) => key));",
    "const sent = new Map([",
    "// One that is settled is still kept until the pass has come to it: it is ahead,",
    "// and would be sent again when it is reached.",
    "...[...state.sent].filter(([key, stamp]) => stamp >= floor || (full && !here.has(key))),",
    "...fresh.filter(({ stamp }) => stamp >= floor).map(({ key, stamp }) => [key, stamp] as const),",
    "]);",
    "const most = Math.min(Math.max(room, FOLLOW_PAGE), FOLLOW_SENT);",
    ...either(
      [
        "const laden = sent.size + order.beside.is > (full ? Math.max(most, state.sent.size + order.beside.was) : most);",
        "const last = read[read.length - 1];",
        "const reached = last === undefined ? state.from : order.placeOf(last.record);",
        "// A pass can have to stop before it has come to the floor. All it read is settled",
        "// then, and the next goes on from the very record it stopped at: there can be more",
        "// of that moment than anybody could remember.",
        "const short = full && last !== undefined && last.stamp < floor;",
        "const done = short ? Math.max(state.done, last.stamp) : floor;",
        "// Where the next pass starts otherwise: just before the floor, or where this one did",
        "// when the floor has not moved. A record it finds before the floor is passed over.",
        "const start = short ? reached : done > state.done && reached !== undefined ? order.movedTo(reached, done - 1) : state.start;",
      ],
      [
        "const laden = sent.size > (full ? Math.max(most, state.sent.size) : most);",
        "const last = records[records.length - 1];",
        "const reached = last === undefined ? state.from : placeOf(last);",
        "// Where the next pass starts: just before the floor, or where this one did when the",
        "// floor has not moved. A record it finds before the floor is passed over.",
        `const start = floor > state.done && reached !== undefined ? movedTo(reached, floor - 1) : state.start;`,
      ],
    ),
    "const current = state.current || !full;",
    "",
    "return {",
    "state:",
    "full && !laden",
    "? { ...state, from: reached, began, rest: undefined, lead, sent }",
    ": {",
    "from: start,",
    "start,",
    "began: undefined,",
    "rest: laden ? clock.answered + FOLLOW_LATE + FOLLOW_TURN : undefined,",
    ...either(["done,"], ["done: floor,"]),
    "lead,",
    `sent: new Map([...sent].filter(([, stamp]) => stamp >= ${change === undefined ? "floor" : "done"})),`,
    "current,",
    "},",
    "text: [",
    ...either(
      [
        "...fresh.map(({ record, stamp }) => order.said(record, (stamp < floor ? stamp : floor - 1) + FOLLOW_LATE)),",
        "...(current && !state.current ? [order.current] : []),",
      ],
      [
        "...fresh.map(({ record, stamp }) => {",
        "const place = cursorOf(undefined, movedTo(record, (stamp < floor ? stamp : floor - 1) + FOLLOW_LATE));",
        "",
        "return `id: ${place}\\ndata: ${JSON.stringify(record)}\\n\\n`;",
        "}),",
        "...(current && !state.current ? [`event: current\\ndata: {}\\n\\n`] : []),",
      ],
    ),
    '].join(""),',
    "fresh: fresh.length,",
    "};",
    "};",
    "",
    ...(change === undefined ? [] : bothOrders(resource, names, change)),
  ];
};

/** What a process does for its followers whatever they follow: the time, the gate, the refusals. */
const attending = (names: ServerNames, guarded: boolean, woken: boolean): readonly string[] => [
  "/** What the events are sent with: never stored, and never held back to be sent together. */",
  "export const EVENT_HEADERS = {",
  `"Content-Type": "${EVENTS_MEDIA_TYPE}; charset=utf-8",`,
  `"Cache-Control": "no-store",`,
  `"X-Accel-Buffering": "no",`,
  "} as const;",
  "",
  `// How many may follow this list in one process${guarded ? ", and how many of those one caller" : ""}.`,
  `const FOLLOW_OPEN = ${FOLLOW.open};`,
  ...(guarded ? [`const FOLLOW_EACH = ${FOLLOW.each};`] : []),
  "// How many sent records the connections of a process remember between them, where",
  "// these handlers are handed nothing that shares them out (`roomFor`).",
  `const FOLLOW_REMEMBERED = ${FOLLOW.remembered.toLocaleString("en-US").replaceAll(",", "_")};`,
  "",
  ...(guarded
    ? [
        `const TOO_MANY: ${names.followAnswerType} = { status: 429, body: { error: "too_many" }, retryAfter: ${FOLLOW.retryAfter} };`,
      ]
    : []),
  `const BUSY: ${names.followAnswerType} = { status: 503, body: { error: "busy" }, retryAfter: ${FOLLOW.retryAfter} };`,
  "",
  "/** A pause that ends when its time is up or its signal is aborted, and leaves nothing behind. */",
  "const pause = (milliseconds: number, signal: AbortSignal): Promise<void> =>",
  "new Promise((resolve) => {",
  "const done = (): void => {",
  "clearTimeout(timer);",
  `signal.removeEventListener("abort", done);`,
  "resolve();",
  "};",
  "const timer = setTimeout(done, signal.aborted ? 0 : milliseconds);",
  "",
  `signal.addEventListener("abort", done);`,
  "});",
  "",
  "/** This process's clock: when it started, and how long ago that was. It never goes back. */",
  "const elapsed = (): number => performance.timeOrigin + performance.now();",
  "",
  ...gateFunction(woken),
  ...roomFunction,
  ...(guarded
    ? [
        "/** Whose a connection is: the name and who vouched for it, or nobody's. */",
        `const whoseIs = (caller: ${CALLER_TYPE}): string | undefined =>`,
        `caller.kind === "identified" ? JSON.stringify([caller.issuer ?? null, caller.subject]) : undefined;`,
        "",
      ]
    : []),
];

/**
 * The wait for a turn, of a connection that hears of what this process stores.
 *
 * Whatever goes wrong with a look of its own is left for the turn to meet: a
 * caller who may no longer is closed on when they would have been, and a
 * repository that fails is said to have failed once. A look still under way when
 * the turn comes is left behind, and the turn asks for itself. If the look has
 * yet to be let through the gate it is then not asked at all: with many
 * connections and slow statements there would be one ahead of every turn, and
 * the turns would come half as often for answers nobody waits for.
 */
const early = (looked: string, guarded: boolean): readonly string[] => [
  "/**",
  " * Waits for the next turn. Told meanwhile that something was written, it looks",
  " * for it, and ends early with what it found. Where that is nothing for this",
  " * caller it goes on waiting, for the turn it was waiting for, and nothing is sent.",
  " *",
  " * What a caller is sent is the same whatever was written that is not theirs. When",
  " * it comes can differ: a look on its way for such a write finds their own next",
  " * record a little sooner, and one that is slow puts off the look for it. The",
  " * moments to look at are counted from the turn and not from the last look, which",
  ` * keeps that to ${FOLLOW.wake} milliseconds and what two looks take: ${guarded ? "finding out who is" : "the wait for a"}`,
  ...(guarded
    ? [
        " * calling, the wait for a place, the statement, and finding out who is calling",
        " * once more where the statement found something to send.",
      ]
    : [" * place, and the statement."]),
  " */",
  `const untilTurn = async (): Promise<${looked.endsWith("undefined") ? looked : `${looked} | undefined`}> => {`,
  "const beat = (held.beat ??= { since: now(), over: wait(FOLLOW_TURN, stop.signal) });",
  "const over = beat.over.then(() => undefined);",
  `const looking = async (): Promise<${looked.endsWith("undefined") ? looked : `${looked} | undefined`}> => {`,
  "if (!hint.told) await new Promise<void>((go) => (hint.hear = go));",
  "",
  "const gone = now() - beat.since;",
  "const next = (Math.floor(gone / FOLLOW_WAKE) + 1) * FOLLOW_WAKE;",
  "",
  "// So near the turn that the turn will find it.",
  "if (next >= FOLLOW_TURN) return over;",
  "",
  "await wait(next - gone, stop.signal);",
  "",
  "if (stop.signal.aborted || held.beat !== beat) return undefined;",
  "",
  "const seen = await look(() => held.beat !== beat).catch(() => undefined);",
  "",
  "// Its turn came while it was asked, and has gone on from there. What it found is",
  "// for that one to find. Waiting on, it would take the hearing of the next one.",
  "if (stop.signal.aborted || held.beat !== beat) return undefined;",
  "",
  "return seen === undefined || seen.fresh === 0 ? looking() : seen;",
  "};",
  "const seen = await Promise.race([over, looking()]);",
  "",
  "if (seen === undefined) held.beat = undefined;",
  "",
  "return seen;",
  "};",
];

/**
 * One turn of a connection that may have asked to be told of changes: a
 * statement in the order the records were made, and then one in the order they
 * were changed.
 *
 * The first alone where nobody asked, where it found something to send, and where
 * it came back full: then the pass goes on with the next statement, and what was
 * changed waits until it is over. The second alone while a pass of its own goes on,
 * and where it is owed one. So the two are asked in one turn only where the first
 * found nothing: nothing that was read ever waits for a second statement.
 */
const twoStatements = (
  resource: Resource,
  { asked, told, filtered }: Readonly<{ asked: boolean; told: boolean; filtered: boolean }>,
): readonly string[] => {
  const parameters = [
    ...(asked ? ["subject: string"] : []),
    ...(told ? ["over?: () => boolean"] : []),
  ];
  const statement = (method: string): string =>
    `stop.signal.aborted${told ? " || over?.() === true" : ""} ? [] : repository.${method}(${asked ? "subject, " : ""}{ limit: FOLLOW_PAGE, ...(from === undefined ? {} : { after: from })${filtered ? ", filter" : ""} }),`;
  // Read before the gate and not after it, in both.
  const asking = (method: string): readonly string[] => [
    "const asked = now();",
    "const records = await gate(async () =>",
    statement(method),
    ...(told ? ["over && (() => stop.signal.aborted || over()),"] : []),
    ");",
    "",
  ];

  return [
    "// Until when neither order is read, whichever of the two had to stop.",
    "const resting = (): number => Math.max(held.state.rest ?? Number.NEGATIVE_INFINITY, held.state.changed?.rest ?? Number.NEGATIVE_INFINITY);",
    "// When a connection that reads the whole list began to. Every change there was by",
    "// then is told by that reading, and not after it (`notedIn`).",
    "const opened = begin.after === undefined ? now() : undefined;",
    "// One statement of what is new, for whoever is calling, with what it comes to. The",
    "// clock is read before the gate and not after it: whatever is there by now, a",
    "// statement that has yet to be sent will find.",
    "//",
    ...(told
      ? [
          "// Not asked where nobody needs the answer by the time there is room: whoever it",
          "// was for has hung up, or it was a look and its turn has come (`over`). A look",
          "// waits behind every turn that waits, of this list and of any other, and is let",
          "// go by the gate once it is over.",
        ]
      : ["// Not asked where whoever it was for has hung up by the time there is room."]),
    `const made = async (${["state: Followed", ...parameters].join(", ")}): Promise<${FOLLOWED_TURN}> => {`,
    "const { from } = state;",
    ...asking("follow"),
    "return madeTurn(state, records, { asked, answered: now(), opened }, remembers(mine.count));",
    "};",
    "// And one of what was changed, asked in the same way.",
    `const changed = async (${["state: Followed", "of: Followed", ...parameters].join(", ")}): Promise<${FOLLOWED_TURN}> => {`,
    "const { from } = of;",
    ...asking("changed"),
    "return changedTurn(state, of, records, { asked, answered: now() }, remembers(mine.count));",
    "};",
    `const turn = async (${parameters.join(", ")}): Promise<${FOLLOWED_TURN}> => {`,
    "const { state } = held;",
    `const first = isChangesNext(state) ? undefined : await made(${["state", ...(asked ? ["subject"] : []), ...(told ? ["over"] : [])].join(", ")});`,
    "const reached = first?.state ?? state;",
    "",
    "// What it found is sent before what was changed is asked for. That statement waits",
    "// at the gate for as long as the process is busy, and nobody who was taken off a",
    "// record in that time may still be sent it: whoever is calling is asked again before",
    "// a batch is sent, and whose each record is by then is not. So nothing that holds a",
    "// record waits here for a second place. What was changed is owed, and read next.",
    "// The same in the middle of a pass over what is new, and having to rest after one.",
    "if (first !== undefined && (reached.changed === undefined || reached.began !== undefined || reached.owed === true)) return first;",
    "",
    "const { changed: of } = reached;",
    "",
    `return of === undefined ? { state: reached, text: "", fresh: 0 } : changed(${["reached", "of", ...(asked ? ["subject"] : []), ...(told ? ["over"] : [])].join(", ")});`,
    "};",
  ];
};

/**
 * The handler. `reads` is whether a list is put on record (`onRecord` of
 * `list`): each batch then is, before it is sent. It makes its own entries and
 * does not go through `recorded`, which reads one off an answer: here the
 * answer goes on after it was given.
 */
const following = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
  reads: boolean,
): readonly string[] => {
  const guarded = guard !== undefined;
  const named = guarded && namesCaller(kept).list;
  const asked = asksWho(kept).list;
  const filtered = narrowsList(resource);
  const told = tells(resource, kept);
  const changing = tellsChanges(resource);
  const wakes = tellsOf(resource, kept);
  // The sets a connection may be in that is told of a write, with whether it is in it.
  const hearing = [
    ...(wakes.made ? [{ hearers: "hearers", asked: "" }] : []),
    ...(wakes.changed
      ? [{ hearers: "changeHearers", asked: "if (begin.changed !== undefined) " }]
      : []),
  ];
  const caller = guarded ? "caller, " : "";
  // What a look comes to. Who it was for goes with it where the entry says so.
  const seen = `${FOLLOWED_TURN}${guarded && reads ? ` & Readonly<{ caller: ${CALLER_TYPE} }>` : ""}`;
  const looked = guarded ? `(${seen}) | undefined` : seen;
  const refused = (answer: string): string =>
    reads ? `return refused(${caller}${answer});` : `return ${answer};`;
  // Where a connection begins, how much it remembers, and whether it is in the middle
  // of no pass: of one order, or of two where it can be told of changes.
  const began = changing
    ? `{ ...followedFrom(begin.after), changed: begin.changed === undefined ? undefined : followedFrom(begin.changed.after, "changed") }`
    : "followedFrom(after)";
  const remembered = changing
    ? "held.state.sent.size + (held.state.changed?.sent.size ?? 0)"
    : "held.state.sent.size";
  const between = changing
    ? "now() < resting() || (held.state.began === undefined && !isChangesNext(held.state))"
    : "held.state.began === undefined";

  return [
    "/**",
    " * Follows the list: the records it holds, and then each new one, until whoever",
    " * asked hangs up or this closes it.",
    " *",
    " * The first statement is asked before this answers, so whatever is wrong is still",
    " * an ordinary answer. After that each turn is asked for by the reader, one at a",
    " * time: a reader that stops reading is a database that is not asked.",
    ...(guarded
      ? [
          " *",
          " * Every turn finds out again who is calling and whether they may, before it asks",
          ` * the repository${asked ? ", as them," : ""} for what is new. Nothing read in one turn is sent in another.`,
          " * And it finds out once more when the records have come, before any is put on",
          " * record or sent (`still`): the statement waits for room for as long as the",
          " * process is busy, and what was asked before it may be old by then. A caller",
          " * who may no longer is closed on without a word, and told why when they ask",
          " * again. That holds for the first statement too: where they may no longer by",
          " * the time its records have come, the answer says that the list is open and is",
          " * closed at once.",
        ]
      : []),
    ...(told
      ? [
          " *",
          " * `hearers` is how a connection hears that this process stored a record, and all",
          " * it hears: what is called is given nothing. It then looks before its turn, in",
          " * the way every turn does. Where that finds nothing for its caller it sends",
          " * nothing, so that nobody is told of a record that is not theirs. That something",
          " * was written can still show in the time their own next record takes (`untilTurn`).",
          ...(wakes.changed
            ? [
                " * `changeHearers` is the same for a record that was changed, of the connections",
                " * that asked to be told of one: nobody else looks for it.",
              ]
            : []),
        ]
      : []),
    ...(changing
      ? [
          " *",
          ` * Asked for changes (\`${CHANGES_PARAMETER}\`), a turn is two statements: what is new, and then what`,
          " * was changed, each let through the gate for itself. Where the first finds something",
          " * it is sent alone, and the second follows at once as a batch of its own, with its",
          " * own asking who is calling: no record that was read waits for another statement.",
        ]
      : []),
    ...(reads
      ? [
          " *",
          " * Each batch is put on record before it is sent, as a list of so many records",
          " * under the one request. If it cannot be, it is not sent, and the connection is",
          " * cut.",
        ]
      : []),
    " */",
    `const followed = (repository: ${names.repositoryType}, ${reads ? `audit: ${AUDIT_TYPE} | undefined, ` : ""}given: ${FOLLOWING_TYPE}${hearing.map(({ hearers }) => `, ${hearers}: Set<() => void>`).join("")}): ${names.handlersType}["follow"] => {`,
    "const { leaving, wait = pause, now = elapsed } = given;",
    `const gate = given.gate ?? atMost(${FOLLOW.atOnce});`,
    "const room = given.room ?? roomFor(FOLLOW_REMEMBERED);",
    `// The connections open, ${guarded ? "each with whose it is" : "each by what closes it"}. They come and go, so this changes.`,
    guarded
      ? "const open = new Map<AbortController, string | undefined>();"
      : "const open = new Set<AbortController>();",
    "",
    `return async (${[...(guarded ? ["who"] : []), "url", "arrived"].join(", ")}) => {`,
    ...(reads
      ? [
          `const recorded = async (${guarded ? `caller: ${CALLER_TYPE}, ` : ""}status: number, returned?: number): Promise<void> => {`,
          "await audit?.({",
          `resource: ${tsString(resource.slug)},`,
          `operation: "list",`,
          ...(guarded ? ["caller,"] : []),
          "status,",
          "...(returned === undefined ? {} : { returned }),",
          "...arrived,",
          "});",
          "};",
          `const refused = async (${guarded ? `caller: ${CALLER_TYPE}, ` : ""}answer: ${names.followAnswerType}): Promise<${names.followAnswerType}> => {`,
          `await recorded(${caller}answer.status);`,
          "",
          "return answer;",
          "};",
        ]
      : []),
    ...(guarded
      ? [
          ...(reads
            ? [
                "const caller = await who().catch(async (failure: unknown) => {",
                `await audit?.(unidentified("list", undefined, arrived));`,
                "",
                "throw failure;",
                "});",
              ]
            : ["const caller = await who();"]),
          "const denied = refusal(caller, MAY.list);",
          "",
          `if (denied !== undefined) ${refused("denied")}`,
          ...(named
            ? [
                "",
                "const subject = subjectOf(caller);",
                "",
                `if (subject === undefined) ${refused("FORBIDDEN")}`,
              ]
            : []),
          "",
        ]
      : []),
    "const query = new URLSearchParams(`&${queryOf(url)}`);",
    ...(changing
      ? [
          "const begin = beginningOf(query);",
          "// What is left narrows the list, or is nothing it knows.",
          "const narrowing = new URLSearchParams(query);",
          "",
          `narrowing.delete(${tsString(CHANGES_PARAMETER)});`,
          "",
        ]
      : []),
    filtered
      ? `const { filter, issues: unread } = narrowed(${changing ? "narrowing" : "query"});`
      : `const unread = unanswerable(${changing ? "narrowing" : "query"});`,
    ...(changing ? [] : ["const { after, issues: unplaced } = afterOf(query, undefined);"]),
    "const issues = [",
    "...unread,",
    "// What says which page of a list, or in what order. This is no page of it.",
    `...[${UNFOLLOWED_PARAMETERS.map((name) => tsString(name)).join(", ")}]`,
    ".filter((name) => query.has(name))",
    `.map((path) => ({ path, message: ${tsString(NOT_FOLLOWED)} })),`,
    changing ? "...begin.issues," : "...unplaced,",
    "];",
    "",
    `if (issues.length > 0) ${refused("rejected(issues)")}`,
    "",
    ...(guarded
      ? [
          "const whose = whoseIs(caller);",
          "",
          "// Nobody in particular has no number of their own, and shares the process's.",
          `if (whose !== undefined && [...open.values()].filter((other) => other === whose).length >= FOLLOW_EACH) ${refused("TOO_MANY")}`,
        ]
      : []),
    `if (open.size >= FOLLOW_OPEN) ${refused("BUSY")}`,
    "",
    "// What ends this connection, however it ends: its place is given up, and its",
    "// waiting is over. Taken before anything is waited for, so that two requests at",
    "// once cannot both have the last place.",
    "const stop = new AbortController();",
    "",
    guarded ? "open.set(stop, whose);" : "open.add(stop);",
    `stop.signal.addEventListener("abort", () => open.delete(stop));`,
    "",
    "// How many of the records it sent this connection remembers, which the process",
    "// counts between all its connections. Said whenever it changes, and answered with",
    "// how many it may remember. All of them are given back when the connection ends.",
    ...(guarded
      ? ["// And whether it is somebody's: nobody in particular has less room to share."]
      : []),
    "const mine = { count: 0 };",
    "const remembers = (count: number): number => {",
    guarded
      ? "const most = room(mine.count, count, whose !== undefined);"
      : "const most = room(mine.count, count);",
    "",
    "mine.count = count;",
    "",
    "return most;",
    "};",
    "",
    `stop.signal.addEventListener("abort", () => void remembers(0));`,
    "",
    ...(told
      ? [
          "// Where this connection has got to, moved on by what is sent and by nothing else;",
          "// and the wait for its next turn, which goes on whatever is sent before it.",
          `const held: { state: Followed; beat?: Readonly<{ since: number; over: Promise<void> }> | undefined } = { state: ${began} };`,
          "// Whether something was written since this connection last looked, and what to do",
          "// on hearing of it. From before the first statement, so that nothing falls between.",
          "const hint = { told: false, hear: (): void => undefined };",
          "const heard = (): void => {",
          "hint.told = true;",
          "hint.hear();",
          "};",
          "",
          ...hearing.map(({ hearers, asked: whether }) => `${whether}${hearers}.add(heard);`),
          ...hearing.map(
            ({ hearers }) =>
              `stop.signal.addEventListener("abort", () => ${hearers}.delete(heard));`,
          ),
          "",
        ]
      : [
          "// Where this connection has got to. Moved on by what is sent, and by nothing else.",
          `const held${changing ? ": { state: Followed }" : ""} = { state: ${began} };`,
          "",
        ]),
    // Only a look can be over before it is asked, so only a list that has them is asked.
    // `over` is given by a look and by nothing else, which is how the gate knows one.
    ...(changing
      ? twoStatements(resource, { asked, told, filtered })
      : [
          `const turn = async (${[...(asked ? ["subject: string"] : []), ...(told ? ["over?: () => boolean"] : [])].join(", ")}): Promise<${FOLLOWED_TURN}> => {`,
          "const { state } = held;",
          "const { from } = state;",
          "// Read before the gate and not after it: whatever is there by now, a statement",
          "// that has yet to be sent will find.",
          "const asked = now();",
          "",
          ...(told
            ? [
                "// Not asked where nobody needs the answer by the time there is room: whoever it",
                "// was for has hung up, or it was a look and its turn has come (`over`). A look",
                "// waits behind every turn that waits, of this list and of any other, and is let",
                "// go by the gate once it is over.",
              ]
            : ["// Not asked where whoever it was for has hung up by the time there is room."]),
          "const records = await gate(async () =>",
          `stop.signal.aborted${told ? " || over?.() === true" : ""} ? [] : repository.follow(${asked ? "subject, " : ""}{ limit: FOLLOW_PAGE, ...(from === undefined ? {} : { after: from })${filtered ? ", filter" : ""} }),`,
          // What the gate asks while the look waits: a look is over when its turn has come,
          // and when whoever it was for has hung up.
          ...(told ? ["over && (() => stop.signal.aborted || over()),"] : []),
          ");",
          "",
          "return turnOf(state, records, { asked, answered: now() }, remembers(mine.count));",
          "};",
        ]),
    "const letGo = (failure: unknown): never => {",
    "stop.abort();",
    "",
    "throw failure;",
    "};",
    ...(guarded
      ? [
          "/**",
          " * Asks again who is calling, once the records a statement found have come and",
          " * before any of them is put on record or sent. The statement waited for room at",
          " * the gate for as long as the process was busy, and then for the database, so",
          " * what was asked before it may be minutes old by then. Answers who is calling by",
          ` * now, or nothing where they have hung up, may no longer, ${named ? "are nobody, " : ""}or are somebody`,
          " * else than opened this.",
          " */",
          `const still = async (): Promise<${CALLER_TYPE} | undefined> => {`,
          "const caller = await who();",
          "",
          `return stop.signal.aborted || refusal(caller, MAY.list) !== undefined || ${named ? "subjectOf(caller) === undefined || " : ""}whoseIs(caller) !== whose ? undefined : caller;`,
          "};",
        ]
      : []),
    ...(reads
      ? [
          `const first = await turn(${asked ? "subject" : ""})`,
          ".catch(async (failure: unknown) => {",
          `await recorded(${caller}500);`,
          "",
          "throw failure;",
          "})",
          ".catch(letGo);",
        ]
      : [`const first = await turn(${asked ? "subject" : ""}).catch(letGo);`]),
    ...(guarded
      ? [
          "// They may no longer by now, or are somebody else: nothing of the list is sent.",
          "// It is said to be open and closed at once, as a turn would close it, and they",
          "// are told why when they ask again.",
          ...(reads
            ? [
                "const sure = await still()",
                ".catch(async (failure: unknown) => {",
                `await audit?.(unidentified("list", undefined, arrived));`,
                "",
                "throw failure;",
                "})",
                ".catch(letGo);",
                "",
                "await recorded(sure ?? caller, 200, sure === undefined ? 0 : first.fresh).catch(letGo);",
              ]
            : ["const sure = await still().catch(letGo);"]),
          "",
          "if (sure !== undefined) {",
          "held.state = first.state;",
          `remembers(${remembered});`,
          "}",
        ]
      : [
          ...(reads ? ["", "await recorded(200, first.fresh).catch(letGo);"] : []),
          "",
          "held.state = first.state;",
          `remembers(${remembered});`,
        ]),
    "",
    ...(guarded
      ? [
          "/**",
          " * Looks once for what is new, for whoever is calling by now, or answers nothing",
          " * where they may no longer. It changes nothing: what it found is yet to be sent.",
          ...(told
            ? [" * `over` says whether it is still wanted, and is asked when there is room for it."]
            : []),
          " */",
        ]
      : [
          "/**",
          " * Looks once for what is new. It changes nothing: what it found is yet to be sent.",
          ...(told
            ? [" * `over` says whether it is still wanted, and is asked when there is room for it."]
            : []),
          " */",
        ]),
    `const look = async (${told ? "over?: () => boolean" : ""}): Promise<${looked}> => {`,
    ...(told
      ? changing
        ? [
            "// Not by a look that reads only what was changed: a record made since the last one",
            "// is not looked for by it, and the hearing of that would be lost until the turn.",
            "if (!isChangesNext(held.state)) hint.told = false;",
            "",
          ]
        : ["hint.told = false;", ""]
      : []),
    ...(guarded
      ? [
          "const caller = await who();",
          ...(named ? ["const subject = subjectOf(caller);"] : []),
          "",
          "// They have hung up, or may no longer, or are somebody else by now.",
          `if (stop.signal.aborted || refusal(caller, MAY.list) !== undefined || ${named ? "subject === undefined || " : ""}whoseIs(caller) !== whose) return undefined;`,
          "",
        ]
      : []),
    ...(changing ? [] : ["const { rest } = held.state;"]),
    `const found = ${changing ? "now() < resting()" : "rest !== undefined && now() < rest"} ? { state: held.state, text: "", fresh: 0 } : await turn(${[...(asked ? ["subject"] : []), ...(told ? ["over"] : [])].join(", ")});`,
    "",
    ...(guarded
      ? [
          "// Asked again where there is something to send (`still`). Nothing to send asks",
          "// nobody: a turn with nothing in it says nothing of any record.",
          ...(reads
            ? [
                `const sure = found.text === "" ? caller : await still();`,
                "",
                "return sure === undefined ? undefined : { caller: sure, ...found };",
              ]
            : [`return found.text !== "" && (await still()) === undefined ? undefined : found;`]),
        ]
      : ["return found;"]),
    "};",
    ...(told ? early(looked, guarded) : []),
    "",
    "const encoder = new TextEncoder();",
    "const close = (controller: ReadableStreamDefaultController<Uint8Array>): void => {",
    "if (stop.signal.aborted) return;",
    "",
    "stop.abort();",
    "controller.close();",
    "};",
    "",
    "return {",
    "status: 200,",
    "events: new ReadableStream<Uint8Array>(",
    "{",
    "start: (controller) => {",
    guarded
      ? 'controller.enqueue(encoder.encode(`: open\\n\\n${sure === undefined ? "" : first.text}`));'
      : "controller.enqueue(encoder.encode(`: open\\n\\n${first.text}`));",
    "// A time of its own, and not the turns': a reader that has stopped reading",
    "// asks for none. Less up to a minute, so that connections opened together",
    "// do not all come back together.",
    "void wait(FOLLOW_LIFE - Math.floor(Math.random() * 60_000), stop.signal).then(() => close(controller));",
    `leaving?.addEventListener("abort", () => close(controller), { signal: stop.signal });`,
    "",
    guarded
      ? "if (sure === undefined || leaving?.aborted === true) close(controller);"
      : "if (leaving?.aborted === true) close(controller);",
    "},",
    "pull: async (controller) => {",
    "try {",
    "// Not in the middle of a pass: there is more to read already.",
    ...(changing
      ? ["// Nor where what was changed is still to be read, unless the connection has to rest."]
      : []),
    ...(told
      ? [`const early = ${between} ? await untilTurn() : undefined;`]
      : [`if (${between}) await wait(FOLLOW_TURN, stop.signal);`]),
    "",
    "if (stop.signal.aborted) return;",
    "",
    `const seen = ${told ? "early ?? (await look())" : "await look()"};`,
    "",
    "if (stop.signal.aborted) return;",
    ...(guarded ? ["if (seen === undefined) return close(controller);"] : []),
    ...(reads
      ? [
          `if (seen.fresh > 0) await recorded(${guarded ? "seen.caller, " : ""}200, seen.fresh);`,
          "if (stop.signal.aborted) return;",
        ]
      : []),
    "",
    "held.state = seen.state;",
    `remembers(${remembered});`,
    "",
    "// Something every turn, so that whatever is between the two can tell a list",
    "// with nothing new from a connection that is gone.",
    'controller.enqueue(encoder.encode(seen.text === "" ? ":\\n\\n" : seen.text));',
    "} catch (failure) {",
    "if (stop.signal.aborted) return;",
    "",
    "stop.abort();",
    "// Said here because no framework says it: the answer was given long ago.",
    `console.error(\`Request \${arrived.request}: a followed list of ${nounOf({ name: resource.plural })} was cut off.\`, failure);`,
    "controller.error(failure);",
    "}",
    "},",
    "cancel: () => stop.abort(),",
    "},",
    "// Nothing is read before it is asked for.",
    "{ highWaterMark: 0 },",
    "),",
    "};",
    "};",
    "};",
    "",
  ];
};

/** Everything a followed resource's handlers module has besides, in the order it is declared. */
export const followHelpers = (
  resource: Resource,
  names: ServerNames,
  guard: Guard | undefined,
  kept: Kept | undefined,
  audited: Audited | undefined,
): readonly string[] => [
  ...turning(resource, names, kept),
  ...attending(names, guard !== undefined, tells(resource, kept)),
  ...following(resource, names, guard, kept, audited === "reads-and-writes"),
];
