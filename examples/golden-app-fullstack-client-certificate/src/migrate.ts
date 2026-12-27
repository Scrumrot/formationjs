import {
  EMPTY_DATABASE_URL,
  databasePasswordFrom,
  databaseUrlIsEmpty,
  inALine,
  migrate,
  migrationStatus,
  misnamedNotice,
  openConfiguredDatabase,
  sayMigrated,
  unknownNotice,
} from "./database";

// `npm run migrate`: apply the migrations this database has not had. Run by a
// person or a deploy step, on purpose, after reading what is pending. The
// server itself only ever sets up a database with nothing in it, and under
// `npm run dev` keeps the embedded one up to date. This script does not ask, so
// it is also the way to bring in a database that has tables and no record of
// what was applied to them. The embedded database is one process's at a time:
// stop `npm run dev` before running this on it, unless it says that it is
// waiting for this. It has then let the database go, and starts by itself once
// this is done.
//
// It fails, with a non-zero exit, when a migration does and when there is no
// migrations directory where it was run: a deploy step that found nothing to
// do in the wrong folder must not look like one that had nothing to do. And
// when the lock it held was not let go, whatever it applied: the next run
// would wait for that lock for good (`LOCK_NOT_LET_GO`, in `./database`).

const MIGRATIONS = "migrations";

// A DATABASE_URL that is there and empty is what a secret that was not found
// hands a deploy step. Taken for unset, this would migrate a database
// embedded in the step itself and report success (`./database` says more).
if (databaseUrlIsEmpty()) {
  console.error(EMPTY_DATABASE_URL);
  process.exit(1);
}

// The same for a password given two ways, or in a file that cannot be read
// or holds nothing (DATABASE_PASSWORD_FILE): said in a line, before anything
// is opened.
const password = await databasePasswordFrom();

if (password.kind === "refused") {
  console.error(password.problem);
  process.exit(1);
}

const database = await openConfiguredDatabase();

try {
  const { misnamed, unknown } = await migrationStatus(database, MIGRATIONS);
  const applied = await migrate(database, MIGRATIONS);

  console.log(
    applied.length === 0
      ? `Nothing to migrate (${database.description}).`
      : `Applied ${applied.join(", ")} (${database.description}).`,
  );
  // Last, so it is what is left on the screen: files in the directory that
  // were not applied and never will be, because of how they are named.
  misnamedNotice(misnamed).forEach((line) => console.warn(line));
  // And what the database has had that this build does not hold, which is
  // how an older version being deployed again finds out that it is one.
  unknownNotice(unknown).forEach((line) => console.warn(line));
} catch (cause) {
  // A migration that fails is said by the name of its file, with what
  // Postgres said of it. So is a run that something else stopped (its session
  // ended under it, its connection went, a limit on waiting ran out, its lock
  // was not let go), in a line. Neither has a stack worth reading, and the
  // exit is not zero all the same.
  const line = inALine(cause);

  if (line === undefined) throw cause;

  console.error(line);
  process.exitCode = 1;
} finally {
  await database.close();
}

// Last, with the database let go: a server that waits for this opens it now.
// Zero counts as well as unset: closing the embedded Postgres sets it.
if (!process.exitCode) await sayMigrated(database);
