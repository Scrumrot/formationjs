import { authentication, createApp, postgresRepositories } from "./app";
import { identifyFrom } from "./auth";
import type { Database, SetUp } from "./database";
import {
  EMPTY_DATABASE_URL,
  WAITING_FOR_MIGRATIONS,
  applyingNotice,
  closedWithin,
  databasePasswordFrom,
  databaseUrlIsEmpty,
  destroyingAmong,
  destroyingNotice,
  inALine,
  migrate,
  migratedByHand,
  migratesEmbedded,
  migrationStatus,
  misnamedNotice,
  openConfiguredDatabase,
  setUp,
  unknownNotice,
  waitsForMigrations,
} from "./database";
import { listen } from "./listen";
import { listeningAt, settingsFrom, unbound } from "./settings";

// The entry point: open the database, check its tables are up to date, listen.
// This file is the project's own. `./app` is generated from
// formation.config.json and mounts every resource; add middleware, auth or
// routes of your own here, around the app it returns.

const MIGRATIONS = "migrations";

// What the API calls itself in the description it serves: at /openapi.json,
// unless formation.config.json says elsewhere. With "openapi" taken out of the
// config the app serves none, and takes this without using it.
const INFO = {
  title: "@formationjs/example-golden-app-fullstack-client-certificate",
  version: "0.0.0",
};

// Three things can stop a start, and they are looked at in one order, which
// is the Rust service's too: where to listen, who is calling, which database.
//
// Where to listen, how long a request is given and how long the server takes
// to leave (`./settings`), before anything is opened. A PORT, a HOST, a
// REQUEST_TIMEOUT_SECONDS or a DRAIN_SECONDS that cannot be what its name
// says stops the server here, with a line for each: read loosely, a mistyped
// one starts a server somewhere nobody is looking.
const settings = settingsFrom(process.env);

if (settings.kind === "invalid") {
  settings.problems.forEach((problem) => console.error(problem));
  process.exit(1);
}

// Who is calling, also before anything is opened: a service that could not find
// out should fail here, with nothing to close behind it. Whether it asks at
// all is formation.config.json's to say (`authentication`), and how it finds
// out is `./auth`'s. When the config says callers are identified and `./auth`
// identifies nobody, the two have come apart, and the server does not start:
// started, every guarded route would answer 401 to everybody.
const identify = identifyFrom(process.env);

if (authentication !== undefined && identify === undefined) {
  console.error(
    `formation.config.json says callers are identified ("auth": "${authentication}"), and src/auth.ts identifies nobody.`,
  );
  console.error(
    "Make `identifyFrom` in src/auth.ts return how: the comment at its top says what goes there.",
  );
  process.exit(1);
}

// And a DATABASE_URL that is there and empty, which `./database` refuses and
// says why: a secret that did not arrive is not a wish for the embedded one.
if (databaseUrlIsEmpty()) {
  console.error(EMPTY_DATABASE_URL);
  process.exit(1);
}

// And a password that is given two ways, or in a file that cannot be read or
// holds nothing (DATABASE_PASSWORD_FILE, which `./database` says more of): a
// server that started would be refused by its database at the first request,
// or sign in with a password nobody meant.
const password = await databasePasswordFrom();

if (password.kind === "refused") {
  console.error(password.problem);
  process.exit(1);
}

const { serving } = settings;

/** What came of a start, and what there is to say of a database that was left, where it is not the usual. */
type Found = SetUp & Readonly<{ said?: readonly string[] }>;

// The start of `npm run dev`, on the embedded database. It names the files
// first: nobody typed a command to have them applied. Where one of them says
// that it deletes data none is applied, and it is left for somebody to read
// (`destroyingAmong`, in `./database`).
const migrateEmbedded = async (database: Database, pending: readonly string[]): Promise<Found> => {
  const destroying = await destroyingAmong(MIGRATIONS, pending);

  if (destroying.length > 0) {
    return { kind: "left", pending, said: destroyingNotice(destroying, pending) };
  }

  applyingNotice(pending).forEach((line) => console.log(line));

  return { kind: "set-up", applied: await migrate(database, MIGRATIONS) };
};

// A database nothing has been applied to is set up without being asked: there
// is nothing in it to lose, and a first `npm run dev` should just work. One
// that already holds data is never changed by starting the server. A migration
// may drop a column, and that should happen because someone ran it, not
// because a process restarted.
//
// There is one exception, and it is `npm run dev` with no DATABASE_URL. The
// embedded database of a project being worked on has its pending migrations
// applied, unless one says that it deletes data. `formation sync` writes one
// while the server runs, and a server that stopped over it would have to be
// brought back by hand after every change to a schema. `npm run dev` asks for
// that by name (`--migrate-embedded`, in package.json), `tsx` starts this
// again when a file arrives in migrations/ or changes, and a database that
// DATABASE_URL names is not touched by it (`migratesEmbedded`, in
// `./database`).
//
// `setUp` asks once more whether there is nothing in it, when it holds the
// lock a migration run holds. What was found before that was found before
// that, and a server that then waited for somebody else's migrator has a
// different database in front of it when the wait is over.
const upToDate = async (database: Database): Promise<Found> => {
  const status = await migrationStatus(database, MIGRATIONS);

  // A `.sql` file in migrations/ that is not named like a migration is never
  // applied. Said on every start, so that one written by hand under the wrong
  // name is not found out from a missing column.
  misnamedNotice(status.misnamed).forEach((line) => console.warn(line));

  // A database that has had migrations this build does not hold is one a later
  // version migrated, and this is that version's predecessor, deployed again.
  // It starts all the same, since going back is what is done when the later
  // version is wrong, and says what it found: nothing a migration did is undone
  // by going back, and this code runs on the tables as that migration left them.
  unknownNotice(status.unknown).forEach((line) => console.warn(line));

  return status.fresh
    ? setUp(database, MIGRATIONS)
    : migratesEmbedded(process.argv)
      ? migrateEmbedded(database, status.pending)
      : { kind: "left", pending: status.pending };
};

/** The database, opened and up to date, with what was applied to get it there. Or the end of this process, and why. */
const ready = async (): Promise<Readonly<{ database: Database; applied: readonly string[] }>> => {
  const database = await openConfiguredDatabase();
  const found = await upToDate(database).catch(async (cause: unknown) => {
    // A migration that failed, or something that stopped the run (its session
    // ended under it, its lock was not let go): said by name and in a line,
    // and the server does not go on. Anything else is thrown as it is.
    const line = inALine(cause);

    if (line === undefined) throw cause;

    console.error(line);
    await database.close();
    return process.exit(1);
  });

  if (found.kind === "set-up") return { database, applied: found.applied };
  if (found.pending.length === 0) return { database, applied: [] };

  (
    found.said ?? [
      `This database has not had ${found.pending.length === 1 ? "a migration" : `${found.pending.length} migrations`}: ${found.pending.join(", ")}`,
      "Read what is pending in migrations/, then run: npm run migrate",
    ]
  ).forEach((line) => console.error(line));

  // Under `npm run dev` it waits, and starts from the beginning once somebody
  // has run them. Nothing is listening until then.
  if (waitsForMigrations(process.argv)) {
    await migratedByHand(database, MIGRATIONS, () => console.error(WAITING_FOR_MIGRATIONS));
    return ready();
  }

  console.error(
    "A migration of this database may be running at this moment. If one is, start this again when it has finished.",
  );
  await database.close();
  return process.exit(1);
};

const { database, applied } = await ready();

// Every attempt to change a record is put on record: who tried what, on which
// record, what came of it, and how the request arrived (an id this service
// gives it, and the address it came from). Nothing is said here of where, so
// that is this process's own output, a line of JSON for each (`"log":
// "audit"`), which is where a container's logs are collected from. To keep
// them somewhere else as well, or instead, hand `createApp` its fourth
// argument, which is `undefined` below: an `Audit`, from `./app`. It is waited
// for before a request is answered.
//
// The last argument is for a list that is followed ("follow" in
// formation.config.json). Whoever follows one is on a request that does not end,
// and a stop would wait for it and then cut it off. `leaving` closes them in
// order. Where no list is followed nothing listens to it.
const leaving = new AbortController();
const listening = await listen(
  createApp(postgresRepositories(database.client), INFO, identify, undefined, {
    leaving: leaving.signal,
  }),
  serving,
).catch(async (cause: unknown) => {
  // A port that is taken, or a HOST that is no address of this machine: said
  // in a line, as a setting that could not be read is.
  console.error(unbound(serving, cause));
  await database.close();
  return process.exit(1);
});

// The address is always written `localhost` here, whatever HOST says: the
// line is read by programs for its port, and what follows says the rest. With
// no HOST that is every address this machine has, and anybody who can reach
// the machine can reach this server.
console.log(
  `Listening on http://localhost:${listening.port} (${listeningAt(serving.host)}; ${database.description})`,
);
if (applied.length > 0) console.log(`Applied ${applied.join(", ")}`);

// Stop taking requests, let the ones in flight be answered, and only then let
// go of the database: closing it first would fail whatever was still running.
//
// Each of those ends. A request is answered within the time it is given, a
// client that has not finished asking is not waited for, and whatever
// connection is left a tenth after that time is closed (`stoppedWithin`, in
// `src/timeout.ts`). Letting go of the database waits for work that is still
// using it, which is work nobody is waiting for any longer, and that is
// given as long again as a request is given. What outlasts that is cut off
// on this side only: a statement Postgres already has is carried out there
// whether or not anybody is left here to put it on record, which is what
// the warning below says.
//
// So from the signal to the end is DRAIN_SECONDS, then
// REQUEST_TIMEOUT_SECONDS and a tenth, then REQUEST_TIMEOUT_SECONDS again, at
// the outside: 63 seconds as the settings are left (0 and 30), and 68 with the
// 5 `deploy/kubernetes/base/api.yaml` drains for. That file gives the pod
// longer than that to stop (`terminationGracePeriodSeconds`), and has to go
// on doing so when either setting is raised.
const stop = (): void => {
  // First: what is followed is closed now, and is not one of those waited for.
  leaving.abort();
  void listening
    .close()
    .then(() => closedWithin(database, serving.requestTimeout))
    .then((closed) => {
      if (!closed) {
        console.warn(
          `Stopped with connections to the database still in use after ${serving.requestTimeout / 1000} seconds of waiting for them. What was using them was cut off here. A statement Postgres had already been given is carried out all the same, and nothing puts that on record.`,
        );
      }
      process.exit(0);
    });
};

// How long the server goes on answering after the signal a container is
// stopped with. Whatever sends requests here (a Service, a load balancer) is
// told that this server is leaving at the moment the server itself is, and
// goes on sending for as long as that takes to reach it. A server that
// stopped listening at once would refuse those. `DRAIN_SECONDS` is that long
// (`serving.drain`, read with the other settings in `./settings`): 0 unless it
// is set, and `deploy/kubernetes/base/api.yaml` sets it.

// Ctrl-C at a terminal stops it at once. So does being told a second time by
// a container's signal: that one is listened for once, and Node ends a
// process on a signal nothing is listening for.
process.on("SIGINT", stop);
process.once("SIGTERM", () => {
  listening.leave();
  setTimeout(stop, serving.drain);
});
