// The database a service is run on, and the migrations that make its tables.
//
// A migration is a file in `migrations/` named like `0007_add_index.sql`.
// `formation sync` writes one whenever a schema change changes a table, and
// the rules for applying them are here, in one place, because they are the
// part of a deploy that cannot be taken back:
//
// - A migration is applied whole or not at all. It is sent to the database as
//   one statement list, with the line that records it, so a migration that
//   fails half way leaves the database as it found it and is still pending.
// - A database with nothing in it is set up by the server itself, when it
//   starts. That is a first run, and there is nothing in it to lose.
// - Any other database is only ever migrated by being told to (`migrate`).
//   The server refuses to start over one with migrations pending, because
//   what a pending migration does to data that is already there is for a
//   person to have read first.

use std::error::Error;
use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

use sqlx::postgres::{
    PgConnectOptions, PgDatabaseError, PgErrorPosition, PgPoolOptions, PgSeverity,
};
use sqlx::{AssertSqlSafe, ConnectOptions, Connection, PgConnection, PgPool, Row};

/// What can go wrong here is the file system's or the database's to explain.
pub type DatabaseError = Box<dyn Error + Send + Sync>;

/// The table that records which migrations a database has had.
const LEDGER: &str = "formation_migrations";

/// A pool of connections to the database a URL names.
///
/// What the URL says about encryption is read as Postgres's own client
/// library reads it. With no `sslmode`, or `sslmode=prefer`, the connection
/// is encrypted if the server offers TLS and plain if it does not, so nothing
/// has to be configured for traffic to a database that can encrypt it to be
/// encrypted. `require` is encrypted or no connection at all. `verify-ca` and
/// `verify-full` also check the server's certificate (`sslrootcert=<file>`
/// for an authority that is not compiled in), and are the only modes that say
/// who is answering. `disable` is never encrypted.
///
/// Which key exchange a TLS connection uses is settled with the server, and
/// the server has the last word. This build offers X25519MLKEM768 (see
/// `Cargo.toml`), a classical exchange and a post-quantum one together.
/// PostgreSQL does not accept it unless told to: `ssl_groups`, as
/// `compose.yaml` sets it.
///
/// `password_file` is where the password is read from when it is not in the
/// URL (`password_file_from`), and `told` is what is said of that file while
/// the server runs: see "The password, from a file", below. With no file the
/// URL is everything, as it was before there was one.
pub async fn connect(
    url: &str,
    password_file: Option<&Path>,
    told: ToldLater,
) -> Result<PgPool, DatabaseError> {
    connect_reading(url, password_file, PASSWORD_READ_EVERY, told).await
}

/// `connect`, with how often the file is read again as something a test can
/// say: nobody waits five seconds for a test.
async fn connect_reading(
    url: &str,
    password_file: Option<&Path>,
    every: Duration,
    told: ToldLater,
) -> Result<PgPool, DatabaseError> {
    let Some(path) = password_file else {
        return Ok(PgPoolOptions::new()
            .max_connections(10)
            .connect(url)
            .await?);
    };

    // Asked by `password_file_from` already, for whoever came that way. Here
    // as well so that nothing which calls this can sign in with one password
    // while a file holds another.
    if has_password(url) {
        return Err(PASSWORD_GIVEN_TWICE.into());
    }

    // The URL is read by sqlx, as it always was, and the password is handed
    // over beside what it read: a value of its own, and never written into
    // the URL. A password a service made up holds what ends a URL's password
    // early (`@`, `/`, `?`, `#`), and written in, it would be another
    // password, or another host.
    //
    // And the options are never printed (`{:?}`), here or below: once the
    // password is in them, that would print it.
    let options = PgConnectOptions::from_str(url)?;
    let first = password_in(path).await?;
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect_with(options.clone().password(&first))
        .await?;

    tokio::spawn(following(
        pool.clone(),
        options,
        path.to_path_buf(),
        first,
        every,
        told,
    ));

    Ok(pool)
}

// ---- The password, from a file ---------------------------------------------
//
// A password written in `DATABASE_URL` is the password for as long as the
// process lives, and is wherever the URL is: in the environment of every
// process started from this one, and in whatever made the environment.
// `DATABASE_PASSWORD_FILE` is the other way to give it: the name of a file
// that holds the password and nothing else. A password that is changed where
// it is kept (by a database that rotates its own, say, with whatever mounts
// the file keeping up) is then the one new connections sign in with, and
// nothing has to be restarted. Connections that are already open stay open:
// Postgres asks for a password once, when a session starts.
//
//   - What the file holds is the password, as it is. The line ending a text
//     editor or `echo` leaves after it is let go (`\n`, `\r\n`) and nothing
//     else is: no other space is taken off and nothing is parsed, because a
//     password may begin with a space or a brace.
//   - It is given one way. A password in the URL as well is refused when the
//     server starts, as is a file that cannot be read or holds nothing: each
//     is a deployment that is not what somebody believes it is.
//   - Nothing here writes the password anywhere: not in a log line, and not
//     in what a failure says.
//
// The TypeScript service reads the same setting and refuses the same things
// in the same words (`src/database.ts`). One thing is not the same, and it
// is sqlx's doing. node-postgres asks for the password at the moment it
// opens a connection, and sqlx has no such moment to offer: a pool is told
// how to connect, and can be told again (`set_connect_options`). So the file
// is read again every few seconds (`PASSWORD_READ_EVERY`) by a task that
// lives as long as the pool, and the pool is told when what the file holds
// has changed. What follows from that:
//
//   - A new password is used by connections opened up to that long after
//     the file changed, and not from the instant it did.
//   - Nothing reads the file because the database refused a password. sqlx
//     has no place to hear that a connection was refused that every
//     connection goes through (requests take theirs from the pool), and the
//     next reading is seconds away at most.
//   - A file that stops being readable while the server runs is said, once,
//     and the last password read goes on being used. Nothing falls back to
//     no password. (The TypeScript service fails the connection that needed
//     the file instead, which it can do because it reads the file then.) If
//     the password has also changed, the database refuses new connections,
//     and the line that was said is why.

/// How often the password's file is read again.
///
/// Short beside what it waits on: a file mounted from a secret store is
/// brought up to date by a poll that is minutes apart, and this is added to
/// that. Reading a small file this often costs nothing to speak of.
const PASSWORD_READ_EVERY: Duration = Duration::from_secs(5);

/// What is said, after the server has started, of the file the password is
/// read from. A plain function and not a borrowed one (`Told`): what calls
/// it outlives whatever started it.
pub type ToldLater = fn(&str);

/// What is said of a password given both ways. Its words are the TypeScript
/// service's too.
pub const PASSWORD_GIVEN_TWICE: &str = "DATABASE_PASSWORD_FILE is set, and DATABASE_URL has a password in it as well. The database's password is given one way, so that there is one place to change it. Take it out of DATABASE_URL (postgres://user@host/database), or unset DATABASE_PASSWORD_FILE.";

/// What is said of a password with no database to give it to. Its first
/// sentence is the TypeScript service's too.
pub const PASSWORD_FOR_NO_DATABASE: &str = "DATABASE_PASSWORD_FILE is set and DATABASE_URL is not. A password is for a database, and with no DATABASE_URL this server keeps what it is told in memory: most often the URL is a setting that did not arrive. Set DATABASE_URL, or unset DATABASE_PASSWORD_FILE.";

/// What the line a server prints when it starts ends with, where the
/// password is read from a file.
pub const PASSWORD_FROM_FILE: &str = ", password read from DATABASE_PASSWORD_FILE";

/// Whether a URL holds a password: after the user's name, or as `password=`
/// in its query, which sqlx reads as one too. A URL that cannot be read
/// holds none as far as this goes, and is refused by what connects with it.
fn has_password(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|read| {
        read.password().is_some() || read.query_pairs().any(|(name, _)| name == "password")
    })
}

/// The file the database's password is read from, if one was named.
///
/// `DATABASE_PASSWORD_FILE` set and empty is one nobody set, as for every
/// setting but `DATABASE_URL`. Named beside no database, or beside a URL
/// with a password of its own, it is refused: neither is settled by letting
/// one of them win, because whichever did, somebody would change the other
/// one day and wonder why nothing happened.
///
/// The file is not opened here. `connect` reads it, and refuses one that
/// cannot be read or holds nothing.
pub fn password_file_from(
    setting: &dyn Fn(&str) -> Option<String>,
    url: Option<&str>,
) -> Result<Option<PathBuf>, String> {
    let Some(path) = setting("DATABASE_PASSWORD_FILE")
        .map(|said| said.trim_matches([' ', '\t', '\r', '\n']).to_string())
        .filter(|said| !said.is_empty())
    else {
        return Ok(None);
    };

    match url {
        // A password for a server that keeps its records in memory: somebody
        // mounted a secret for a database this server was never told about.
        None => Err(PASSWORD_FOR_NO_DATABASE.to_string()),
        Some(url) if has_password(url) => Err(PASSWORD_GIVEN_TWICE.to_string()),
        Some(_) => Ok(Some(PathBuf::from(path))),
    }
}

/// The most of the file that is a password. The file is read again every few
/// seconds for as long as the service runs, and a setting that names the wrong
/// file (a log, a device that never ends) must not be read whole each time.
const LONGEST_PASSWORD: usize = 65_536;

/// How the file is named in what is said of it: by its path, where the setting
/// is a path from a root. Anything else is not repeated. A password has been
/// given for the name of its file before now, and what is said here is written
/// to a log.
fn named(path: &Path) -> String {
    if path.has_root() {
        path.display().to_string()
    } else {
        "a path that does not begin at a root, which is not repeated here".to_string()
    }
}

/// As much of a file as a password could be, and one byte more to tell a file
/// that is longer by.
fn some_of(path: &Path) -> std::io::Result<Vec<u8>> {
    use std::io::Read;

    let mut bytes = Vec::new();

    std::fs::File::open(path)?
        .take(LONGEST_PASSWORD as u64 + 1)
        .read_to_end(&mut bytes)?;

    Ok(bytes)
}

/// What was read from a file, as a password. Every way this can fail is said
/// with the file's name (`named`) and the reason, and none of them with a
/// byte of the file.
fn password_of(path: &Path, read: std::io::Result<Vec<u8>>) -> Result<String, String> {
    let named = named(path);
    let bytes = read.map_err(|cause| {
        format!(
            "The database's password could not be read from DATABASE_PASSWORD_FILE ({named}): {cause}"
        )
    })?;

    // One byte more than the most is asked for (`some_of`), so a file that is
    // longer shows here, and no more of it than that was read.
    if bytes.len() > LONGEST_PASSWORD {
        return Err(format!(
            "DATABASE_PASSWORD_FILE ({named}) holds more than {LONGEST_PASSWORD} bytes. It holds the database's password and nothing else, and no password is that long: most often the setting names another file."
        ));
    }

    // Bytes that are not text are a secret made from the wrong file. Read
    // loosely they would become some other password, and the database would
    // be the one to say so, as a sign-in that failed. What went wrong with
    // them is not kept: it holds the bytes.
    let text = String::from_utf8(bytes).map_err(|_| {
        format!(
            "DATABASE_PASSWORD_FILE ({named}) is not text: what it holds is not valid UTF-8. It holds the database's password and nothing else."
        )
    })?;
    // Only what ends a line, and only at the end. Not `trim`: a password may
    // begin or end with a space.
    let password = text.trim_end_matches(['\r', '\n']);

    if password.is_empty() {
        Err(format!(
            "DATABASE_PASSWORD_FILE ({named}) is empty. It holds the database's password and nothing else. Empty is most often a secret that has not arrived, and signing in with no password is not what anybody meant by it."
        ))
    } else {
        Ok(password.to_string())
    }
}

/// The password a file holds at this moment.
///
/// Read on a thread that may wait: a mounted secret is in memory and
/// answers at once, and a file on a disk that is slow should not hold up
/// the requests this thread would otherwise be answering.
async fn password_in(path: &Path) -> Result<String, String> {
    let from = path.to_path_buf();
    let read = tokio::task::spawn_blocking(move || some_of(&from))
        .await
        .unwrap_or_else(|gone| Err(std::io::Error::other(gone)));

    password_of(path, read)
}

/// Keeps a pool signing in with what the file holds, until the pool is
/// closed.
///
/// It holds the pool, which is what it has to tell, so a pool is closed
/// (`close`) and not only dropped: dropped, this would keep it open until
/// the process ends. The server closes its own when it stops, and `migrate`
/// ends the process.
///
/// The connections that are open are left as they are. The one a migration
/// opens for itself (`locked`) asks the pool how to connect, and so signs in
/// with whatever was read last.
async fn following(
    pool: PgPool,
    options: PgConnectOptions,
    path: PathBuf,
    first: String,
    every: Duration,
    told: ToldLater,
) {
    let closed = pool.close_event();
    let mut again = tokio::time::interval_at(tokio::time::Instant::now() + every, every);
    let mut password = first;
    let mut readable = true;

    tokio::pin!(closed);
    // A reading that was late is not made up for by two in a row.
    again.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

    loop {
        tokio::select! {
            _ = &mut closed => break,
            _ = again.tick() => {}
        }

        match password_in(&path).await {
            Ok(read) => {
                if !readable {
                    told(&format!(
                        "DATABASE_PASSWORD_FILE ({}) can be read again.",
                        named(&path)
                    ));
                }

                if read != password {
                    pool.set_connect_options(options.clone().password(&read));
                    // That it changed is said, and when: it is what somebody
                    // looking into a refused connection asks first.
                    told(&format!(
                        "The database's password in DATABASE_PASSWORD_FILE ({}) has changed. Connections opened from now on sign in with the new one, and the ones that are open stay as they are.",
                        named(&path)
                    ));
                    password = read;
                }

                readable = true;
            }
            // Said when it starts, and not every few seconds for as long as
            // it lasts.
            Err(problem) => {
                if readable {
                    told(&format!(
                        "{problem} The password that was read last is still the one new connections sign in with, and nothing signs in without one. If the database's password has changed as well, it will refuse them."
                    ));
                }

                readable = false;
            }
        }
    }
}

/// Closes the pool, and says whether that was done within `within`.
///
/// Closing waits for every connection to be given back. For a server that
/// is stopping, one that is still out is held by work that was waited for
/// and given up on (behind a lock, say, that somebody else holds), and may
/// never be given back. The process is about to end, and the database sees
/// its connections go when it does.
pub async fn close(pool: &PgPool, within: Duration) -> bool {
    tokio::time::timeout(within, pool.close()).await.is_ok()
}

/// How what is sent to the database is carried, as the server itself reports
/// it of this connection, for the line the server prints when it starts.
pub async fn transit(pool: &PgPool) -> Result<String, DatabaseError> {
    let seen: Option<(bool, Option<String>)> =
        sqlx::query_as("select ssl, version from pg_stat_ssl where pid = pg_backend_pid()")
            .fetch_optional(pool)
            .await?;

    Ok(match seen {
        Some((true, version)) => format!(
            "encrypted in transit ({})",
            version.unwrap_or_else(|| "TLS".to_string())
        ),
        Some((false, _)) => "NOT encrypted in transit".to_string(),
        // A server that keeps no such record is not asked twice.
        None => "in transit as the server did not say".to_string(),
    })
}

/// Whether a file name is a migration's: four digits, an underscore, then
/// lower-case letters, digits and underscores, and `.sql`.
fn is_migration(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".sql") else {
        return false;
    };
    // Taken by position and not split: a name may hold a letter that is more
    // than one byte, and a split inside one is a panic.
    let (Some(number), Some(rest)) = (stem.get(..4), stem.get(4..)) else {
        return false;
    };

    number.bytes().all(|byte| byte.is_ascii_digit())
        && rest.len() > 1
        && rest.starts_with('_')
        && rest
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

struct MigrationFiles {
    /// In the order they are applied in: by name, which is by number.
    migrations: Vec<String>,
    /// SQL files that are not named as a migration is, and so are never applied.
    misnamed: Vec<String>,
}

fn migrations_in(directory: &str) -> Result<MigrationFiles, DatabaseError> {
    let entries = std::fs::read_dir(directory).map_err(|cause| {
        format!(
            "Cannot read the migrations directory {} ({cause}). Run this from the project's root.",
            Path::new(directory).display()
        )
    })?;
    let mut names: Vec<String> = entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect();

    names.sort();

    let (migrations, others): (Vec<String>, Vec<String>) =
        names.into_iter().partition(|name| is_migration(name));

    Ok(MigrationFiles {
        migrations,
        misnamed: others
            .into_iter()
            .filter(|name| name.to_ascii_lowercase().ends_with(".sql"))
            .collect(),
    })
}

/// What to say about SQL files a migrations directory holds under names no
/// migration has. Nothing, where there are none.
pub fn misnamed_notice(misnamed: &[String]) -> Vec<String> {
    if misnamed.is_empty() {
        return Vec::new();
    }

    vec![
        format!(
            "Not applied, and never will be under {}: {}",
            if misnamed.len() == 1 {
                "this name"
            } else {
                "these names"
            },
            misnamed.join(", ")
        ),
        "A migration is named like 0007_add_index.sql: four digits, an underscore, then a to z, 0 to 9 and underscores. Rename it, or move it out of the migrations directory if it is not one.".to_string(),
    ]
}

/// What to say about migrations a database has had and the directory does
/// not hold. Nothing, where there are none.
///
/// It is said and not refused: this is what a version sees when it is
/// deployed again over a database a later version migrated, which is done
/// when the later one is wrong, and a server that would not start then would
/// turn a step back into an outage.
pub fn unknown_notice(unknown: &[String]) -> Vec<String> {
    if unknown.is_empty() {
        return Vec::new();
    }

    vec![
        format!(
            "This database has had {} that the migrations directory does not hold: {}",
            if unknown.len() == 1 {
                "a migration".to_string()
            } else {
                format!("{} migrations", unknown.len())
            },
            unknown.join(", ")
        ),
        "That is what a version older than the database sees, and what a deleted file leaves. Nothing is undone: this version runs on the tables as they are now.".to_string(),
    ]
}

struct Applied {
    /// Whether the database has the table that records migrations.
    ledger: bool,
    /// Whether it has any other table.
    occupied: bool,
    names: Vec<String>,
}

async fn applied_to(connection: &mut PgConnection) -> Result<Applied, DatabaseError> {
    let (ledger, occupied): (bool, bool) = sqlx::query_as(
        r#"select to_regclass($1::text) is not null,
       exists (
         select 1 from pg_catalog.pg_tables
         where schemaname = current_schema() and tablename <> $2::text
       )"#,
    )
    .bind(format!("\"{LEDGER}\""))
    .bind(LEDGER)
    .fetch_one(&mut *connection)
    .await?;
    let names: Vec<String> = if ledger {
        sqlx::query_scalar(r#"select "name" from "formation_migrations" order by "name""#)
            .fetch_all(&mut *connection)
            .await?
    } else {
        Vec::new()
    };

    Ok(Applied {
        ledger,
        occupied,
        names,
    })
}

/// Where a database stands against the migrations in a directory.
pub struct MigrationStatus {
    /// It has no tables at all: a first run, for the server to set up.
    pub fresh: bool,
    /// The migrations it has not had, in the order they would be applied.
    pub pending: Vec<String>,
    /// The migrations it has had that the directory does not hold: a later
    /// version of the project applied them, or their files are gone. They
    /// are not undone and stop nothing. See `unknown_notice`.
    pub unknown: Vec<String>,
    pub misnamed: Vec<String>,
}

pub async fn migration_status(
    pool: &PgPool,
    directory: &str,
) -> Result<MigrationStatus, DatabaseError> {
    let files = migrations_in(directory)?;
    let mut connection = pool.acquire().await?;
    let applied = applied_to(&mut connection).await?;

    Ok(MigrationStatus {
        fresh: !applied.ledger && !applied.occupied,
        unknown: applied
            .names
            .iter()
            .filter(|name| !files.migrations.contains(name))
            .cloned()
            .collect(),
        pending: files
            .migrations
            .into_iter()
            .filter(|name| !applied.names.contains(name))
            .collect(),
        misnamed: files.misnamed,
    })
}

// ---- One migrator at a time -------------------------------------------------
//
// Two migrators started together (two replicas coming up over a new database,
// a deploy step run twice) would each ask what the database has had, each
// hear "nothing", and each start on the first file. One of them then fails
// on whatever the other has just made: `duplicate key value violates unique
// constraint "pg_type_typname_nsp_index"`, for the ledger's own table.
//
// So a run takes a lock first, and asks only once it holds it. The second
// runner waits there, and when the first is done it asks, hears that
// everything has been applied, and says there is nothing to migrate.
//
// The lock is one of Postgres's advisory locks: a number that means what the
// programs taking it agree it means, and nothing to the database. It is held
// by the session and not by a transaction, because a run is not one
// transaction: each file is its own, so that the files before one that fails
// stay applied. A lock a transaction held would be let go after the first
// file. Held by the session, it is taken and let go on the same connection,
// which is why a run opens one for itself, and Postgres lets it go when that
// connection ends, however it ends. A migrator that is killed
// leaves nothing locked behind it once the statement it was in the middle of
// has ended: Postgres finishes that, or gives it up, before it looks for a
// client that is gone.
//
// Two things follow from that:
//
// - The lock is on the database, whichever schema the tables are in. Two
//   projects that share one database take turns migrating, and neither can
//   tell.
// - A pooler that gives each transaction a different connection (PgBouncer in
//   transaction mode) does not break the lock, it strands it. The lock is
//   taken on one of the pooler's connections to Postgres and stays there, and
//   the statement that lets it go is as likely sent down another, where
//   Postgres answers that there is nothing to let go. Every later migration
//   then waits, until the pooler closes that connection. A run reads the
//   answer, and fails when it is that one (`LOCK_NOT_LET_GO`): what it
//   applied stays applied, and whoever ran it is told while they are still
//   looking, and not by the next run waiting for good. Migrate through a
//   connection that goes to Postgres itself.
//
//   Not every such mistake can be seen this way. Two runs that a pooler
//   happens to put on one of its connections are one session to Postgres,
//   which lets a session take a lock it already holds: both are told they
//   hold it, both migrate at once, and both are answered that they let it
//   go.

/// Takes the lock if nobody holds it, and says whether it did. Asked first, so
/// that a run that has to wait can say that it is waiting.
///
/// The number means "a formation migration run": the first eight bytes of the
/// SHA-256 of `formation_migrations`, the ledger's name, read as a signed
/// whole number, most significant byte first. Worked out and not picked, so
/// that it is no number anybody else would pick: an advisory lock is shared
/// by everything that connects to the database.
///
/// It is written the same in the TypeScript service's `src/database.ts`. A
/// project of each kind pointed at one database must wait for each other, so
/// change neither without the other.
pub const TRY_LOCK_MIGRATIONS: &str =
    r#"select pg_try_advisory_lock(2930680223598019378) as "held""#;

/// Waits for whoever is migrating this database, then holds it against the
/// next.
pub const LOCK_MIGRATIONS: &str = "select pg_advisory_lock(2930680223598019378)";

/// Lets the next migrator in, and says whether this session held anything to
/// let go.
pub const UNLOCK_MIGRATIONS: &str = r#"select pg_advisory_unlock(2930680223598019378) as "let_go""#;

/// What a run says when it finds another migrating, and has to wait for it.
pub const WAITING_TO_MIGRATE: &str =
    "Another migration of this database is running. Waiting for it to finish.";

/// And again, every so often, for as long as it waits.
pub const STILL_WAITING_TO_MIGRATE: &str =
    "Still waiting for the other migration of this database to finish.";

/// What a run fails with when Postgres answers that this session never held
/// the lock it is letting go. Its words are the TypeScript service's too.
pub const LOCK_NOT_LET_GO: &str = "The lock on this database's migrations was not let go: Postgres says this connection never held it. What this run applied stays applied, and the run has failed all the same: the lock is still held, on another session, and the next migration of this database will wait for it. That is what a pooler does that gives each transaction a different connection (PgBouncer in transaction mode): the lock was taken on one of its connections and let go on another. Migrations need one session from start to finish: a connection that goes to Postgres itself, or a pooler in session mode. The lock goes when the pooler closes the connection it was taken on, or when the session that holds it is ended (pg_terminate_backend).";

/// How often a run that is waiting says that it still is.
const SAID_AGAIN_EVERY: Duration = Duration::from_secs(30);

/// Where a run says what it is waiting for, and what it did besides its
/// migrations (the extension that records statements, below): a line at a
/// time. The server hands in its log, and the `migrate` command standard
/// error.
pub type Told<'a> = &'a (dyn Fn(&str) + Send + Sync);

/// A connection of the run's own that holds the lock.
///
/// It is not one of the pool's: opened here, closed by `let_go` and never
/// handed to anything else, so that whatever a run left on it goes with it.
/// Dropped instead, by a run that is given up on half way, it is closed all
/// the same, and Postgres lets go of the lock with the session.
///
/// It is opened as the pool opens its own, to the same database in the same
/// way, with one thing changed: sqlx says nothing of the statements on it.
/// sqlx warns of any statement that takes over a second, and on this
/// connection that is no news. The wait for the lock takes as long as the
/// other run does, which is the design, and is said below in words of its
/// own; a migration takes as long as its tables are large. What a connection
/// says of its statements is settled when it is opened, and cannot be
/// changed for one that came out of the pool, which is why this one does
/// not. The pool's own go on warning.
///
/// How the pool opens its own is asked of the pool, now, and not kept from
/// when it was made: where the password is read from a file, that is the
/// password as it was last read.
///
/// Where another run holds the lock, this says so and waits, and says so
/// again every half minute. It waits for as long as that takes and no limit
/// is set here: a migration takes as long as its tables are large, and what
/// runs this has a limit of its own to give it (a Job's
/// `activeDeadlineSeconds`, a deploy step's timeout), which knows what is too
/// long for this database.
async fn locked(pool: &PgPool, told: Told<'_>) -> Result<PgConnection, DatabaseError> {
    let mut connection = pool
        .connect_options()
        .as_ref()
        .clone()
        .disable_statement_logging()
        .connect()
        .await?;
    // Sent as it is, with nothing prepared: a statement prepared on one
    // connection is one more thing a pooler in between would lose.
    let held: bool = sqlx::raw_sql(TRY_LOCK_MIGRATIONS)
        .fetch_one(&mut connection)
        .await?
        .try_get(0)?;

    if !held {
        told(WAITING_TO_MIGRATE);

        let mut again = tokio::time::interval_at(
            tokio::time::Instant::now() + SAID_AGAIN_EVERY,
            SAID_AGAIN_EVERY,
        );
        let waiting = sqlx::raw_sql(LOCK_MIGRATIONS).execute(&mut connection);

        tokio::pin!(waiting);

        loop {
            tokio::select! {
                taken = &mut waiting => {
                    taken?;
                    break;
                }
                _ = again.tick() => told(STILL_WAITING_TO_MIGRATE),
            }
        }
    }

    Ok(connection)
}

/// Lets go by name, and then by closing. Neither failing is worth hiding a
/// migration's own failure behind, and the second makes up for the first.
///
/// The answer to the first is read, and is what this returns. False is
/// Postgres saying that the lock was not this connection's to let go, which
/// happens one way: something between here and Postgres sent the two
/// statements down different connections. Nothing here can undo that. A
/// statement that could not be sent at all is not that: the connection it
/// could not be sent on is gone or about to be, and the lock with it.
async fn let_go(mut connection: PgConnection) -> bool {
    let answered = sqlx::raw_sql(UNLOCK_MIGRATIONS)
        .fetch_one(&mut connection)
        .await
        .and_then(|row| row.try_get::<bool, _>(0));
    let _ = connection.close().await;

    !matches!(answered, Ok(false))
}

/// How a run that held the lock ends: with what it did, unless the lock was
/// not let go, and then as a failure whatever it did.
///
/// A lock that is still held stops every migration after this one, and the
/// run that left it is the only one that can know. Ending well with a line
/// about it is a line nobody reads, in the output of a deploy that passed.
/// So the run fails, and says what it applied, which stays applied: `named`
/// picks those out of what the run did. A run that had already failed ends
/// with its own failure, and the lock is said beside it.
fn ended<T>(
    done: Result<T, DatabaseError>,
    let_go: bool,
    named: impl Fn(&T) -> &[String],
    told: Told<'_>,
) -> Result<T, DatabaseError> {
    if let_go {
        return done;
    }

    match done {
        Ok(done) => Err(match named(&done) {
            [] => LOCK_NOT_LET_GO.to_string(),
            applied => format!("Applied {}.\n{LOCK_NOT_LET_GO}", applied.join(", ")),
        }
        .into()),
        Err(failure) => {
            told(LOCK_NOT_LET_GO);

            Err(failure)
        }
    }
}

// ---- What the database records of what is done in it (pgAudit) -------------
//
// On AWS the database loads pgAudit, which writes down the statements that
// change its shape and its roles (deploy/terraform/aws/database.tf). The
// library is loaded by the server; the extension is made in the database,
// once, by somebody who may. pgAudit's own README says what it adds: "The
// extension installs event triggers which add additional auditing for DDL",
// and without it DDL statements are recorded but do "not have information
// about the object type and name". Every other statement is recorded by the
// library whether or not the extension is there.
//
// A migration run is what connects as the database's owner, so it makes the
// extension, before the migrations, on every run, and only where that can
// succeed: where the server has the extension's files and has loaded the
// library. Everywhere else (the Postgres in compose, in CI, on a laptop) it
// asks and does nothing.
//
// On every run, and not as a migration, for two reasons. A migration that did
// nothing once is recorded as done and never run again, so one run before the
// library was loaded would leave the database without the extension for good.
// And a database that was there before the library was added to it does not
// load it until it is rebooted (the README says how), which is a time nobody
// can choose for this project: whichever run comes first after it makes the
// extension. It is inside the lock, so two runs at once do not both try.
//
// The TypeScript service does the same, with the same statements and in the
// same words (`src/database.ts`).

/// What the database has of pgAudit, in one row: whether its files are there,
/// whether the library is loaded, and whether the extension has been made.
///
/// `shared_preload_libraries` is read through `pg_settings`, which leaves out
/// the row for a user who may not see the setting, and not with
/// `current_setting`, which fails for one: a user who cannot tell is answered
/// "not loaded", and nothing is tried. Its items may be quoted and spaced.
pub const AUDIT_ASKED: &str = r#"select
  exists (select 1 from pg_catalog.pg_available_extensions where name = 'pgaudit') as "available",
  coalesce((
    select 'pgaudit' = any (string_to_array(replace(replace(setting, ' ', ''), '"', ''), ','))
    from pg_catalog.pg_settings where name = 'shared_preload_libraries'
  ), false) as "loaded",
  exists (select 1 from pg_catalog.pg_extension where extname = 'pgaudit') as "made""#;

/// Makes it. `if not exists`, for a database somebody gave it by hand between
/// the asking and this.
pub const MAKE_AUDIT: &str = "create extension if not exists pgaudit";

/// What became of the extension, on one run.
#[derive(Debug, PartialEq, Eq)]
pub enum AuditExtension {
    /// Its files are not on this server: any Postgres but one that ships
    /// pgAudit.
    Absent,
    /// Its files are there and the library is not loaded: RDS before its
    /// reboot.
    NotLoaded,
    /// It had been made already: every run but the first.
    There,
    Made,
    /// It could be, and the database would not: with what it said.
    Refused(String),
}

/// Whether what a statement failed with is the database's answer to that
/// statement, with the session left as it was: an error Postgres sent, and
/// not the one it sends last on a session it is ending. A connection that
/// broke is no answer of the database's at all.
fn refused_there(failure: &sqlx::Error) -> Option<String> {
    failure
        .as_database_error()
        .filter(|refusal| {
            refusal
                .try_downcast_ref::<PgDatabaseError>()
                .is_some_and(|said| {
                    !matches!(said.severity(), PgSeverity::Fatal | PgSeverity::Panic)
                })
        })
        .map(|refusal| refusal.message().to_string())
}

/// Makes the extension where that can succeed, and says what became of it.
///
/// Whatever the database refuses it with is said, and the run goes on. What
/// pgAudit records of a session is recorded by the library, which is loaded
/// whether or not the extension is made, and what is lost without the
/// extension is the kind and name of what a change of the database's shape
/// changed. A run that stopped there would stop every migration of a
/// database for the sake of a record of them, and a deploy that cannot
/// migrate is the worse of the two.
///
/// Whatever, and not only the want of a right, which is the one refusal
/// AWS's page gives a reason to expect. pgAudit's own README says that the
/// extension "must be called before `pgaudit.log` is set", and that made
/// again after a drop with it set "an error will be raised", and it is set
/// here by the parameter group before any run. pgAudit 18's source has no
/// check that refuses the first making for it, and its own tests make the
/// extension with the setting at `all`. No RDS has been asked. So the answer
/// is not counted on: the statement is its own transaction, a refusal leaves
/// the session as it was, and a person reads what the database said in the
/// line.
///
/// Only a session that is gone is the run's failure, as it is of any
/// statement: the migrations after it have nothing to run on.
///
/// Both are sent as they are, with nothing prepared, as the lock's are.
pub async fn audit_extension(
    connection: &mut PgConnection,
) -> Result<AuditExtension, DatabaseError> {
    let found = sqlx::raw_sql(AUDIT_ASKED)
        .fetch_one(&mut *connection)
        .await?;
    let (available, loaded, made): (bool, bool, bool) =
        (found.try_get(0)?, found.try_get(1)?, found.try_get(2)?);

    if made {
        return Ok(AuditExtension::There);
    }
    if !available {
        return Ok(AuditExtension::Absent);
    }
    if !loaded {
        return Ok(AuditExtension::NotLoaded);
    }

    match sqlx::raw_sql(MAKE_AUDIT).execute(&mut *connection).await {
        Ok(_) => Ok(AuditExtension::Made),
        Err(failure) => match refused_there(&failure) {
            Some(why) => Ok(AuditExtension::Refused(why)),
            None => Err(failure.into()),
        },
    }
}

/// What a run says of it, one line per element: nothing where there is
/// nothing a person could do, which is everywhere but a server that has
/// pgAudit. Its words are the TypeScript service's too.
pub fn audit_notice(audit: &AuditExtension) -> Vec<String> {
    match audit {
        AuditExtension::Absent | AuditExtension::There => Vec::new(),
        AuditExtension::NotLoaded => vec![AUDIT_NOT_LOADED.to_string()],
        AuditExtension::Made => vec![AUDIT_MADE.to_string()],
        AuditExtension::Refused(why) => vec![format!("{AUDIT_REFUSED} ({why})")],
    }
}

pub const AUDIT_NOT_LOADED: &str = "pgAudit is on this server and not loaded, so no statement is recorded yet. The library is loaded when the database starts: on RDS, reboot it once its parameter group says so (the README has the line), and the next migration run makes the extension.";

pub const AUDIT_MADE: &str = "Made the pgaudit extension: changes to this database's shape are recorded from now on with the kind and name of what they changed.";

pub const AUDIT_REFUSED: &str = "The pgaudit extension could not be made: the database refused it. Statements are still recorded as pgaudit.log says, and changes to the database's shape without the kind and name of what they changed. The migrations go on. Make it by hand, as a user who may (on RDS, the database's owner): create extension pgaudit;";

/// Applies every pending migration, in order, and says which it applied.
///
/// One run at a time: see above. Where another is migrating, this says so
/// through `told`, waits for it, and then applies whatever that one left,
/// which is most often nothing. Before them it makes the extension that
/// records statements, where it can, and says so through `told` too.
///
/// Each is one round trip: the migration and the line that records it, sent
/// together, which a database runs as one transaction. The first of them also
/// makes the table the record is kept in.
pub async fn migrate(
    pool: &PgPool,
    directory: &str,
    told: Told<'_>,
) -> Result<Vec<String>, DatabaseError> {
    // The directory first, and before the lock: one that is not there is
    // found out with nothing asked of the database, and nobody kept waiting.
    let files = migrations_in(directory)?;
    let mut connection = locked(pool, told).await?;
    // The extension that records statements first, so that the migrations
    // after it are recorded with it ("What the database records", above).
    // Only here, and not in `set_up`: the server sets up a database it found
    // empty, and on AWS the migration Job is what runs, every deploy.
    let audited = audit_extension(&mut connection)
        .await
        .map(|audit| audit_notice(&audit).iter().for_each(|line| told(line)));
    // Asked inside the lock. Asked before it, the answer is what the database
    // had had before whoever held the lock was done.
    let applied = match audited {
        Ok(()) => match applied_to(&mut connection).await {
            Ok(applied) => apply(&mut connection, directory, files.migrations, &applied).await,
            Err(failure) => Err(failure),
        },
        Err(failure) => Err(failure),
    };

    ended(applied, let_go(connection).await, Vec::as_slice, told)
}

/// What came of setting a database up.
#[derive(Debug, PartialEq, Eq)]
pub enum SetUp {
    /// It had nothing in it, and has now had these.
    Applied(Vec<String>),
    /// It was not fresh after all, and was left as it was: these are what it
    /// has not had. Somebody else got to it between the asking and the lock.
    Left(Vec<String>),
}

/// Sets up a database with nothing in it, which is the one thing the server
/// does to a database without being told to, and only that.
///
/// Whether it has nothing in it is asked here, inside the lock, whatever was
/// found before. A server that asked first and then waited for the lock may
/// have been waiting for an older version's migrator, and what it holds once
/// that is done is a database with tables and with migrations of its own
/// still pending: one to be migrated by being told to, like any other. So it
/// is left, and what is pending is handed back for the server to refuse over.
pub async fn set_up(
    pool: &PgPool,
    directory: &str,
    told: Told<'_>,
) -> Result<SetUp, DatabaseError> {
    let files = migrations_in(directory)?;
    let mut connection = locked(pool, told).await?;
    let found = match applied_to(&mut connection).await {
        Ok(applied) if !applied.ledger && !applied.occupied => {
            apply(&mut connection, directory, files.migrations, &applied)
                .await
                .map(SetUp::Applied)
        }
        Ok(applied) => Ok(SetUp::Left(
            files
                .migrations
                .into_iter()
                .filter(|name| !applied.names.contains(name))
                .collect(),
        )),
        Err(failure) => Err(failure),
    };

    ended(
        found,
        let_go(connection).await,
        |found| match found {
            SetUp::Applied(applied) => applied,
            SetUp::Left(_) => &[],
        },
        told,
    )
}

/// What a run does while it holds the lock: applies what `applied` says the
/// database has not had.
async fn apply(
    connection: &mut PgConnection,
    directory: &str,
    migrations: Vec<String>,
    applied: &Applied,
) -> Result<Vec<String>, DatabaseError> {
    let pending: Vec<String> = migrations
        .into_iter()
        .filter(|name| !applied.names.contains(name))
        .collect();

    for (index, name) in pending.iter().enumerate() {
        let sql = std::fs::read_to_string(Path::new(directory).join(name))?;
        let ledger = if index == 0 && !applied.ledger {
            format!(
                "create table \"{LEDGER}\" (\"name\" text primary key, \"applied_at\" timestamptz not null default now());\n"
            )
        } else {
            String::new()
        };

        // The name is a migration's, checked above: digits, lower-case
        // letters and underscores, with nothing in it that ends a SQL string.
        sqlx::raw_sql(AssertSqlSafe(format!(
            "{ledger}{sql}\n;\ninsert into \"{LEDGER}\" (\"name\") values ('{name}');"
        )))
        .execute(&mut *connection)
        .await
        .map_err(
            |failure| match refused_in(&failure, ledger.chars().count()) {
                Some(refused) => {
                    DatabaseError::from(migration_failed(name, &sql, &refused, &pending[..index]))
                }
                None => failure.into(),
            },
        )?;
    }

    Ok(pending)
}

/// What the database said of a migration it refused.
struct Refused {
    message: String,
    /// What it had to add: its detail and its hint, where it gave them.
    further: Vec<String>,
    /// The character of the file it stopped at, counted from one, where it says.
    at: Option<usize>,
}

/// The two things that stop a statement and say nothing against it: a limit on
/// how long it waits for a lock, and one on how long it runs (or somebody who
/// cancelled it).
const STOPPED: [&str; 2] = ["55P03", "57014"];

/// What a migration was refused with, where it was the file that was refused.
/// A session that ended, a connection that went and a statement that was
/// stopped are not the file's doing, and are said as they are. `before` is how
/// much of the script was put in front of the file, which Postgres counts too.
fn refused_in(failure: &sqlx::Error, before: usize) -> Option<Refused> {
    let message = refused_there(failure)?;
    let said = failure
        .as_database_error()?
        .try_downcast_ref::<PgDatabaseError>()?;

    (!STOPPED.contains(&said.code())).then(|| Refused {
        message,
        further: [said.detail(), said.hint()]
            .into_iter()
            .flatten()
            .map(str::to_string)
            .collect(),
        at: match said.position() {
            Some(PgErrorPosition::Original(at)) => at.checked_sub(before).filter(|at| *at > 0),
            _ => None,
        },
    })
}

/// The failure of a migration, as whoever ran it needs it: which file and which
/// line of it, what Postgres said, and what the run had already done. Its words
/// are the TypeScript service's too.
fn migration_failed(name: &str, sql: &str, refused: &Refused, done: &[String]) -> String {
    let line = refused
        .at
        .filter(|at| *at <= sql.chars().count())
        .map(|at| {
            let above = sql
                .chars()
                .take(at - 1)
                .filter(|held| *held == '\n')
                .count();

            format!(", line {}", above + 1)
        })
        .unwrap_or_default();
    let applied = if done.is_empty() {
        String::new()
    } else {
        format!(" Applied before it: {}.", done.join(", "))
    };

    std::iter::once(format!("{name} failed{line}: {}", refused.message))
        .chain(refused.further.iter().cloned())
        .chain(std::iter::once(format!(
            "Nothing of that file was kept. Correct it, and it is run again from its first statement.{applied}"
        )))
        .collect::<Vec<String>>()
        .join("\n")
}

/// What is said of a `DATABASE_URL` that is there with nothing in it. Its
/// first sentence is the TypeScript service's too, which refuses the same.
pub const EMPTY_DATABASE_URL: &str = "DATABASE_URL is set and empty. Left unset, this server keeps what it is told in memory. Set and empty is most often a secret or a variable that did not arrive, and a server that started would keep nothing past its own end. Give it a postgres:// URL, or unset it.";

/// The database this process was told about, if it was told about one.
///
/// A `DATABASE_URL` that is there and empty is neither a database nor none,
/// and is refused. Every other setting that is empty is taken for one nobody
/// set; this one decides where the records go. Empty is what a secret that
/// was not found, or a `${DATABASE_URL}` in a compose file on a machine that
/// has none, hands a container, and taken for unset it would start a server
/// that answers every request and keeps its records in memory: gone when it
/// stops, and never in the database everybody believes they are in.
pub fn url_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Option<String>, String> {
    match setting("DATABASE_URL") {
        None => Ok(None),
        Some(url) if url.trim_matches([' ', '\t', '\r', '\n']).is_empty() => {
            Err(EMPTY_DATABASE_URL.to_string())
        }
        Some(url) => Ok(Some(url)),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        AUDIT_MADE, AUDIT_NOT_LOADED, AUDIT_REFUSED, AuditExtension, DatabaseError,
        EMPTY_DATABASE_URL, LOCK_MIGRATIONS, LOCK_NOT_LET_GO, LONGEST_PASSWORD,
        PASSWORD_FOR_NO_DATABASE, PASSWORD_GIVEN_TWICE, Refused, TRY_LOCK_MIGRATIONS,
        UNLOCK_MIGRATIONS, audit_notice, close, connect, connect_reading, ended, is_migration,
        let_go, migration_failed, misnamed_notice, named, password_file_from, password_of, some_of,
        unknown_notice, url_from,
    };
    use sqlx::{ConnectOptions, Connection, PgConnection};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};

    // ---- DATABASE_PASSWORD_FILE
    //
    // What a deployment leans on: that a password changed in the file is the
    // one new connections sign in with, that the file's bytes are the
    // password as they are, and that a deployment which is not what somebody
    // believes it is does not start.

    /// One message as Postgres frames it: its kind, its length, its body.
    fn message(kind: u8, body: &[u8]) -> Vec<u8> {
        let length = u32::try_from(body.len() + 4).expect("a short message");

        [&[kind][..], &length.to_be_bytes()[..], body].concat()
    }

    /// What a client has sent next, as (kind, body), or nothing once it has
    /// gone. The first thing a client says has no kind, and is asked for
    /// with `first`.
    async fn sent(socket: &mut TcpStream, first: bool) -> Option<(u8, Vec<u8>)> {
        let kind = if first {
            0
        } else {
            socket.read_u8().await.ok()?
        };
        let length = usize::try_from(socket.read_u32().await.ok()?).ok()?;
        let mut body = vec![0; length.checked_sub(4)?];

        socket.read_exact(&mut body).await.ok()?;
        Some((kind, body))
    }

    /// One connection to the stand-in: asked for its password in the clear,
    /// let in whatever that was, and told "ready" after anything it sends.
    async fn answered(mut socket: TcpStream, passwords: Arc<Mutex<Vec<String>>>) -> Option<()> {
        const READY: &[u8] = b"I";

        sent(&mut socket, true).await?;
        // "Send me your password, as it is": the one way of asking that shows
        // which password a client holds.
        socket
            .write_all(&message(b'R', &3_u32.to_be_bytes()))
            .await
            .ok()?;

        let (_, answer) = sent(&mut socket, false).await?;

        passwords
            .lock()
            .expect("the passwords")
            .push(String::from_utf8_lossy(answer.strip_suffix(&[0])?).into_owned());
        socket
            .write_all(&[message(b'R', &0_u32.to_be_bytes()), message(b'Z', READY)].concat())
            .await
            .ok()?;

        // Whatever comes next is answered "ready", which is all sqlx asks of
        // a connection it is about to hand out again, until the client says
        // it is leaving or leaves.
        while let Some((kind, _)) = sent(&mut socket, false).await {
            if kind == b'X' {
                break;
            }

            socket.write_all(&message(b'Z', READY)).await.ok()?;
        }

        Some(())
    }

    /// Something that speaks enough of Postgres's protocol to be signed in
    /// to, on this machine alone: where it is, without a password and with
    /// no TLS, and the password each connection signed in with, in order.
    async fn stand_in() -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .expect("a port on this machine");
        let port = listener.local_addr().expect("where it listens").port();
        let passwords = Arc::new(Mutex::new(Vec::new()));
        let kept = passwords.clone();

        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                tokio::spawn(answered(socket, kept.clone()));
            }
        });

        (
            format!("postgres://somebody@127.0.0.1:{port}/records?sslmode=disable"),
            passwords,
        )
    }

    /// A file of a test's own that holds `contents`, and is gone with what
    /// this returns.
    struct Held(PathBuf);

    impl Drop for Held {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    fn file_holding(contents: &[u8]) -> Held {
        static MADE: AtomicUsize = AtomicUsize::new(0);

        let path = std::env::temp_dir().join(format!(
            "database-password-{}-{}",
            std::process::id(),
            MADE.fetch_add(1, Ordering::Relaxed)
        ));

        std::fs::write(&path, contents).expect("a file in the temporary directory");
        Held(path)
    }

    fn unsaid(_: &str) {}

    /// What `password_file_from` makes of an environment that holds these.
    fn file_from(file: Option<&str>, url: Option<&str>) -> Result<Option<PathBuf>, String> {
        password_file_from(
            &|name| {
                (name == "DATABASE_PASSWORD_FILE")
                    .then(|| file.map(str::to_string))
                    .flatten()
            },
            url,
        )
    }

    // A password pasted where the file's name goes is a path too, as far as
    // anything can tell, and a file of that name is not there. What is said
    // of that goes to a log.
    #[test]
    fn what_was_given_for_the_files_name_is_repeated_only_where_it_is_a_path_from_a_root() {
        for given in [
            "s3cret-pasted-here",
            "secrets/s3cret",
            "./s3cret",
            "s3cret\\here",
        ] {
            let path = Path::new(given);

            for refused in [
                password_of(path, Err(std::io::ErrorKind::NotFound.into())),
                password_of(path, Ok(Vec::new())),
                password_of(path, Ok(vec![0xff])),
                password_of(path, Ok(vec![b'a'; LONGEST_PASSWORD + 1])),
            ] {
                let refused = refused.expect_err("refused");

                assert!(!refused.contains("s3cret"), "{refused}");
                assert!(refused.contains("DATABASE_PASSWORD_FILE ("), "{refused}");
            }
        }

        assert_eq!(
            named(Path::new("/run/secrets/password")),
            "/run/secrets/password"
        );
    }

    // A setting that names a log, or a device that never ends, is read every
    // few seconds for as long as the service runs.
    #[test]
    fn a_password_file_is_read_no_further_than_a_password_could_go() {
        let folder = std::env::temp_dir().join(format!("password-{}", uuid::Uuid::new_v4()));
        let path = folder.join("password");

        std::fs::create_dir_all(&folder).expect("a folder");
        std::fs::write(&path, vec![b'a'; LONGEST_PASSWORD * 4]).expect("a file");

        let read = some_of(&path).expect("read");

        assert_eq!(read.len(), LONGEST_PASSWORD + 1);

        let refused = password_of(&path, Ok(read)).expect_err("refused");

        assert!(
            refused.contains(") holds more than 65536 bytes. "),
            "{refused}"
        );
        assert!(!refused.contains("aaaa"), "{refused}");

        // The longest there may be is read whole.
        std::fs::write(&path, vec![b'a'; LONGEST_PASSWORD]).expect("a file");
        assert_eq!(
            password_of(&path, some_of(&path)).map(|password| password.len()),
            Ok(LONGEST_PASSWORD)
        );

        std::fs::remove_dir_all(&folder).expect("removed");
    }

    #[test]
    fn a_password_file_is_the_files_bytes_as_they_are() {
        let path = Path::new("/run/secrets/password");

        for (contents, password) in [
            ("s3cret\n", "s3cret"),
            ("s3cret\r\n", "s3cret"),
            ("s3cret", "s3cret"),
            // Spaces at both ends are the password's.
            ("  s3cret \n", "  s3cret "),
            // Nothing is parsed.
            ("{\"password\":\"s3cret\"}\n", "{\"password\":\"s3cret\"}"),
            // What a URL cannot hold as it is.
            ("p@ss/w:rd?#[%41]&=\n", "p@ss/w:rd?#[%41]&="),
            // A line ending in the middle is the password's.
            ("one\ntwo\n", "one\ntwo"),
        ] {
            assert_eq!(
                password_of(path, Ok(contents.as_bytes().to_vec())),
                Ok(password.to_string()),
                "{contents:?}"
            );
        }
    }

    // What a secret that has not arrived is: a file that is not there, or
    // one with nothing in it.
    #[test]
    fn a_password_file_that_holds_no_password_is_refused_without_a_byte_of_it() {
        let path = Path::new("/run/secrets/password");

        for empty in ["", "\n", "\r\n"] {
            let refused = password_of(path, Ok(empty.as_bytes().to_vec())).expect_err("refused");

            assert!(
                refused.starts_with("DATABASE_PASSWORD_FILE (/run/secrets/password) is empty. "),
                "{refused}"
            );
        }

        let not_text = password_of(path, Ok(vec![b's', b'3', 0xff, 0xfe])).expect_err("refused");

        assert!(
            not_text.starts_with("DATABASE_PASSWORD_FILE (/run/secrets/password) is not text: "),
            "{not_text}"
        );
        assert!(!not_text.contains("s3"), "{not_text}");

        let gone =
            password_of(path, Err(std::io::ErrorKind::NotFound.into())).expect_err("refused");

        assert!(
            gone.starts_with(
                "The database's password could not be read from DATABASE_PASSWORD_FILE (/run/secrets/password): "
            ),
            "{gone}"
        );
    }

    #[test]
    fn a_password_is_given_one_way() {
        assert_eq!(file_from(None, Some("postgres://u:p@db/app")), Ok(None));
        // Set and empty is nobody having set it.
        assert_eq!(
            file_from(Some(" \n"), Some("postgres://u:p@db/app")),
            Ok(None)
        );
        assert_eq!(
            file_from(Some("/run/secrets/password"), Some("postgres://u@db/app")),
            Ok(Some(PathBuf::from("/run/secrets/password")))
        );

        for url in [
            "postgres://u:s3cret@db/app",
            "postgres://u@db/app?password=s3cret",
        ] {
            assert_eq!(
                file_from(Some("/run/secrets/password"), Some(url)),
                Err(PASSWORD_GIVEN_TWICE.to_string()),
                "{url}"
            );
        }

        assert_eq!(
            file_from(Some("/run/secrets/password"), None),
            Err(PASSWORD_FOR_NO_DATABASE.to_string())
        );
        // Which to take out is said, and is the TypeScript service's
        // sentence too.
        assert!(
            PASSWORD_GIVEN_TWICE.starts_with("DATABASE_PASSWORD_FILE is set, and DATABASE_URL has")
        );
        assert!(PASSWORD_GIVEN_TWICE.contains("Take it out of DATABASE_URL"));
        assert!(
            PASSWORD_FOR_NO_DATABASE
                .starts_with("DATABASE_PASSWORD_FILE is set and DATABASE_URL is not. ")
        );
    }

    // The point of the file: whatever keeps it changes it under a server
    // that is running, and nothing restarts the server.
    #[tokio::test]
    async fn a_password_file_that_changes_is_what_new_connections_sign_in_with() {
        let (url, passwords) = stand_in().await;
        let file = file_holding(b"the first\n");
        let pool = connect_reading(&url, Some(&file.0), Duration::from_millis(20), unsaid)
            .await
            .expect("a pool at the stand-in");
        let seen = || passwords.lock().expect("the passwords").clone();

        assert_eq!(seen(), ["the first"]);

        std::fs::write(&file.0, "the second\r\n").expect("the file, written again");

        // A connection opened as a migration opens its own (`locked`), again
        // until the one that was read after the file changed.
        for _ in 0..500 {
            if seen().last().is_some_and(|last| last == "the second") {
                break;
            }

            tokio::time::sleep(Duration::from_millis(10)).await;
            pool.connect_options()
                .as_ref()
                .clone()
                .connect()
                .await
                .expect("a connection of its own")
                .close()
                .await
                .expect("closed");
        }

        // And one of the pool's own, which is what requests use: the first is
        // held, so the pool has to open another.
        let held = pool.acquire().await.expect("the first connection");
        let another = pool.acquire().await.expect("a second connection");
        let all = seen();
        let changed = all
            .iter()
            .position(|password| password == "the second")
            .expect("a connection that signed in with the new password");

        assert!(
            all[..changed]
                .iter()
                .all(|password| password == "the first"),
            "{all:?}"
        );
        assert!(
            all[changed..]
                .iter()
                .all(|password| password == "the second"),
            "{all:?}"
        );
        assert!(all[changed..].len() >= 2, "{all:?}");

        drop((held, another));
        assert!(close(&pool, Duration::from_secs(5)).await);
    }

    // A server that is running when the file goes: it is said, and the last
    // password read is still the one. Nothing signs in with no password.
    #[tokio::test]
    async fn a_password_file_that_goes_is_said_and_the_last_password_is_kept() {
        static SAID: Mutex<Vec<String>> = Mutex::new(Vec::new());

        fn said(line: &str) {
            SAID.lock().expect("what was said").push(line.to_string());
        }

        let (url, passwords) = stand_in().await;
        let file = file_holding(b"s3cret-and-long-enough-to-look-for\n");
        let pool = connect_reading(&url, Some(&file.0), Duration::from_millis(20), said)
            .await
            .expect("a pool at the stand-in");
        let held = pool.acquire().await.expect("the first connection");

        std::fs::remove_file(&file.0).expect("the file, removed");

        for _ in 0..500 {
            if !SAID.lock().expect("what was said").is_empty() {
                break;
            }

            tokio::time::sleep(Duration::from_millis(10)).await;
        }

        // Read several more times, and said once.
        tokio::time::sleep(Duration::from_millis(100)).await;

        let another = pool.acquire().await.expect("a second connection");
        let lines = SAID.lock().expect("what was said").clone();

        assert_eq!(lines.len(), 1, "{lines:?}");
        assert!(
            lines[0].starts_with(&format!(
                "The database's password could not be read from DATABASE_PASSWORD_FILE ({}): ",
                file.0.display()
            )),
            "{lines:?}"
        );
        assert!(
            lines[0].contains("nothing signs in without one"),
            "{lines:?}"
        );
        assert!(!lines[0].contains("s3cret"), "{lines:?}");
        assert_eq!(
            *passwords.lock().expect("the passwords"),
            ["s3cret-and-long-enough-to-look-for"; 2]
        );

        drop((held, another));
        assert!(close(&pool, Duration::from_secs(5)).await);
    }

    #[tokio::test]
    async fn a_password_file_that_cannot_be_used_stops_the_start() {
        let (url, passwords) = stand_in().await;
        let empty = file_holding(b"\n");
        let refused = connect(&url, Some(&empty.0), unsaid)
            .await
            .expect_err("refused");

        assert!(
            refused.to_string().starts_with("DATABASE_PASSWORD_FILE ("),
            "{refused}"
        );
        assert!(refused.to_string().contains(") is empty. "), "{refused}");

        let gone = std::env::temp_dir().join("database-password-that-is-not-there");
        let refused = connect(&url, Some(&gone), unsaid)
            .await
            .expect_err("refused");

        assert!(
            refused.to_string().starts_with(
                "The database's password could not be read from DATABASE_PASSWORD_FILE ("
            ),
            "{refused}"
        );

        // Asked here as well as of the environment, for whatever calls this.
        let file = file_holding(b"s3cret");
        let twice = url.replace("somebody@", "somebody:in-the-url@");
        let refused = connect(&twice, Some(&file.0), unsaid)
            .await
            .expect_err("refused");

        assert_eq!(refused.to_string(), PASSWORD_GIVEN_TWICE);
        // Nothing was signed in to on the way to any of the three.
        assert!(passwords.lock().expect("the passwords").is_empty());
    }

    // With no file the URL is everything, as it was before there was one.
    #[tokio::test]
    async fn a_password_in_the_url_is_used_where_no_file_is_named() {
        let (url, passwords) = stand_in().await;
        let pool = connect(
            &url.replace("somebody@", "somebody:in-the-url@"),
            None,
            unsaid,
        )
        .await
        .expect("a pool at the stand-in");

        assert_eq!(*passwords.lock().expect("the passwords"), ["in-the-url"]);
        assert!(close(&pool, Duration::from_secs(5)).await);
    }

    #[test]
    fn a_database_url_with_nothing_in_it_is_refused_and_not_taken_for_unset() {
        assert_eq!(url_from(&|_| None), Ok(None));
        assert_eq!(
            url_from(&|_| Some("postgres://db/app".to_string())),
            Ok(Some("postgres://db/app".to_string()))
        );

        // What a secret that was not found hands a container.
        for empty in ["", "  ", "\n"] {
            assert_eq!(
                url_from(&|_| Some(empty.to_string())),
                Err(EMPTY_DATABASE_URL.to_string()),
                "{empty:?}"
            );
        }

        assert!(EMPTY_DATABASE_URL.starts_with("DATABASE_URL is set and empty. "));
        assert!(EMPTY_DATABASE_URL.ends_with("Give it a postgres:// URL, or unset it."));
    }

    // The three ways one lock is asked for and let go, and the number the
    // TypeScript service writes: a project of each kind over one database
    // waits for the other only for as long as these are the same number.
    #[test]
    fn the_lock_a_run_takes_is_the_one_it_lets_go_of() {
        assert_eq!(
            TRY_LOCK_MIGRATIONS,
            r#"select pg_try_advisory_lock(2930680223598019378) as "held""#
        );
        assert_eq!(
            LOCK_MIGRATIONS,
            "select pg_advisory_lock(2930680223598019378)"
        );
        assert_eq!(
            UNLOCK_MIGRATIONS,
            r#"select pg_advisory_unlock(2930680223598019378) as "let_go""#
        );
        // What is said when the second of them answers false, which is the
        // TypeScript service's sentence too.
        assert!(LOCK_NOT_LET_GO.starts_with(
            "The lock on this database's migrations was not let go: Postgres says this connection never held it."
        ));
        assert!(LOCK_NOT_LET_GO.ends_with(
            "The lock goes when the pooler closes the connection it was taken on, or when the session that holds it is ended (pg_terminate_backend)."
        ));
    }

    // A lock that was not let go fails the run, whatever the run did: ended
    // well, it is a line in the output of a deploy that passed, and the next
    // run waits for good.
    #[test]
    fn a_run_whose_lock_was_not_let_go_has_failed_and_says_what_it_applied() {
        let said = Mutex::new(Vec::<String>::new());
        let told = |line: &str| said.lock().expect("lines").push(line.to_string());
        let applied = || Ok(vec!["0001_a.sql".to_string(), "0002_b.sql".to_string()]);
        let failed = || -> Result<Vec<String>, DatabaseError> { Err("no such table".into()) };
        let text = |ended: Result<Vec<String>, DatabaseError>| {
            ended.map_err(|failure| failure.to_string())
        };

        // Let go: the run ends as it ended.
        assert_eq!(
            text(ended(applied(), true, Vec::as_slice, &told)),
            applied().map_err(|failure: DatabaseError| failure.to_string())
        );
        assert_eq!(
            text(ended(failed(), true, Vec::as_slice, &told)),
            Err("no such table".to_string())
        );
        assert!(said.lock().expect("lines").is_empty());

        // Not let go: a failure, which says what stays applied.
        assert_eq!(
            text(ended(applied(), false, Vec::as_slice, &told)),
            Err(format!(
                "Applied 0001_a.sql, 0002_b.sql.\n{LOCK_NOT_LET_GO}"
            ))
        );
        assert_eq!(
            text(ended(Ok(Vec::new()), false, Vec::as_slice, &told)),
            Err(LOCK_NOT_LET_GO.to_string())
        );
        assert!(said.lock().expect("lines").is_empty());

        // A run that had failed already fails with what it failed with, and
        // the lock is said beside it.
        assert_eq!(
            text(ended(failed(), false, Vec::as_slice, &told)),
            Err("no such table".to_string())
        );
        assert_eq!(*said.lock().expect("lines"), [LOCK_NOT_LET_GO]);
    }

    // What Postgres answers to the statement that lets go is read: true from
    // the session that holds the lock, and false from one that does not, which
    // is what a run is on when a pooler has sent it down another connection.
    #[tokio::test]
    async fn letting_go_says_whether_there_was_anything_to_let_go() {
        let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
            eprintln!("TEST_DATABASE_URL is not set: what letting go answers was not tested");
            return;
        };
        let mut holding = PgConnection::connect(&url)
            .await
            .expect("a database at TEST_DATABASE_URL");
        let never_held = PgConnection::connect(&url)
            .await
            .expect("a database at TEST_DATABASE_URL");

        sqlx::raw_sql(LOCK_MIGRATIONS)
            .execute(&mut holding)
            .await
            .expect("the lock, once nobody else holds it");

        assert!(!let_go(never_held).await);
        assert!(let_go(holding).await);
    }

    #[test]
    fn a_migration_is_named_as_one() {
        assert!(is_migration("0001_create_tasks.sql"));
        assert!(is_migration("0042_add_index_2.sql"));
        assert!(!is_migration("1_create.sql"));
        assert!(!is_migration("0001-create.sql"));
        assert!(!is_migration("0001_.sql"));
        assert!(!is_migration("0001_Create.sql"));
        assert!(!is_migration("0001_create.SQL"));
        assert!(!is_migration("snapshot.json"));
        assert!(!is_migration(".sql"));
        // A letter of several bytes where the number should end.
        assert!(!is_migration("abc\u{1F600}_x.sql"));
        assert!(!is_migration("é001_x.sql"));
    }

    // Said where a person could do something about it, and only there: a
    // Postgres with no pgAudit, which is every one but RDS's, says nothing on
    // every run.
    #[test]
    fn what_became_of_the_extension_that_records_statements_is_said_where_it_matters() {
        assert!(audit_notice(&AuditExtension::Absent).is_empty());
        assert!(audit_notice(&AuditExtension::There).is_empty());
        assert_eq!(audit_notice(&AuditExtension::NotLoaded), [AUDIT_NOT_LOADED]);
        assert_eq!(audit_notice(&AuditExtension::Made), [AUDIT_MADE]);
        assert_eq!(
            audit_notice(&AuditExtension::Refused(
                "permission denied to create extension".to_string()
            )),
            [format!(
                "{AUDIT_REFUSED} (permission denied to create extension)"
            )]
        );
    }

    #[test]
    fn a_migration_that_failed_is_named_with_its_line_and_what_was_applied_before_it() {
        let refused = Refused {
            message: "relation \"task\" does not exist".to_string(),
            further: vec!["Perhaps you meant \"tasks\".".to_string()],
            at: Some(24),
        };

        assert_eq!(
            migration_failed(
                "0003_c.sql",
                "-- A note, with an é.\n\nalter table \"task\" add x text;\n",
                &refused,
                &["0002_b.sql".to_string()],
            ),
            "0003_c.sql failed, line 3: relation \"task\" does not exist\nPerhaps you meant \"tasks\".\nNothing of that file was kept. Correct it, and it is run again from its first statement. Applied before it: 0002_b.sql."
        );
        assert_eq!(
            migration_failed(
                "0001_a.sql",
                "select 1",
                &Refused {
                    message: "no".to_string(),
                    further: vec![],
                    at: None
                },
                &[],
            ),
            "0001_a.sql failed: no\nNothing of that file was kept. Correct it, and it is run again from its first statement."
        );
    }

    #[test]
    fn nothing_is_said_where_nothing_is_misnamed() {
        assert!(misnamed_notice(&[]).is_empty());
        assert_eq!(misnamed_notice(&["x.sql".to_string()]).len(), 2);
    }

    #[test]
    fn a_migration_the_directory_does_not_hold_is_named() {
        assert!(unknown_notice(&[]).is_empty());

        let said = unknown_notice(&["0002_add_note.sql".to_string()]);

        assert_eq!(said.len(), 2);
        assert!(said[0].contains("a migration") && said[0].contains("0002_add_note.sql"));
        assert!(
            unknown_notice(&["0002_a.sql".to_string(), "0003_b.sql".to_string()])[0]
                .contains("2 migrations")
        );
    }
}
