// How this project is run.
//
//     golden-app-axum-single-client-certificate            serve
//     golden-app-axum-single-client-certificate migrate    apply the migrations a database has not had
//     golden-app-axum-single-client-certificate health     ask a running server whether it is up
//
// The resources themselves are generated (`src/resources`, `src/app.rs`).
// This file is yours: it decides what they are stored in, where they are
// served and how callers are identified (`src/auth.rs`), from the
// environment.
//
//     DATABASE_URL    a Postgres database. Left unset, records are kept in
//                     memory and are gone when the process stops. Set and
//                     empty, the server does not start (`src/database.rs`)
//     DATABASE_PASSWORD_FILE
//                     a file that holds the database's password and nothing
//                     else, read again while the server runs, in place of a
//                     password written in the URL (`src/database.rs`)
//     PORT, HOST, REQUEST_TIMEOUT_SECONDS, DRAIN_SECONDS
//                     where it listens, how long a request is given, and
//                     how long it goes on answering after it is told to
//                     stop (see `asked_to_stop`): see `src/settings.rs`.
//                     How it stops, and how long that can take, is at the
//                     end of `serve`
//     LOG_FORMAT      how its warnings are written: see `src/logging.rs`
//     WEB_ROOT, WEB_CONNECT
//                     the built web app, where this program is to serve it
//                     too, and where else the app may send requests. Left
//                     unset, this is the API alone: see `src/web.rs`
//
// What a running server says about itself (a warning, a notice, why it would
// not start) is an event, written to standard error as `LOG_FORMAT` says.
// The line it prints when it starts is not one, and neither is anything
// `migrate` or `health` prints: those are read as they are, by people and
// by scripts, and are the same bytes whatever `LOG_FORMAT` says.

use std::error::Error;
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use axum::http::HeaderValue;
use axum::http::header::CONNECTION;
use axum::response::Response;
use golden_app_axum_single_client_certificate::web;
use golden_app_axum_single_client_certificate::{
    app, auth, database, listen, logging, settings, timeout,
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

/// Where the migrations are, from the directory the server is started in.
const MIGRATIONS: &str = "migrations";

/// How long a stopping server waits for the database's connections to be
/// given back and closed (`database::close`).
const CLOSES_WITHIN: Duration = Duration::from_secs(5);

type Failure = Box<dyn Error + Send + Sync>;

#[tokio::main]
async fn main() -> ExitCode {
    let command = std::env::args().nth(1);

    match command.as_deref() {
        None => match serve().await {
            Ok(()) => ExitCode::SUCCESS,
            Err(failure) => {
                // Why the server did not start, or why it stopped: an event,
                // as everything else a server says about itself is, and one
                // for each line of it so that each is a line of JSON where
                // that is the format.
                for line in failure.to_string().lines() {
                    tracing::error!("{line}");
                }

                ExitCode::FAILURE
            }
        },
        Some("migrate") => told(migrate().await),
        Some("health") => told(health().await),
        Some(other) => told(Err(format!(
            "Unknown command \"{other}\". Run with no argument to serve, or with one of: migrate, health."
        )
        .into())),
    }
}

/// How a command a person runs ends: what went wrong is printed as it is, on
/// standard error, with nothing put in front of it.
fn told(outcome: Result<(), Failure>) -> ExitCode {
    match outcome {
        Ok(()) => ExitCode::SUCCESS,
        Err(failure) => {
            eprintln!("{failure}");
            ExitCode::FAILURE
        }
    }
}

async fn serve() -> Result<(), Failure> {
    // Every setting is read through this, and it is asked after each
    // reading, before what was read is believed, whether all of it was text
    // (`settings::Environment` says why that cannot be left to the readers).
    let environment = settings::Environment::default();
    let setting = |name: &str| environment.setting(name);

    // How to say things, before there is anything to say. A LOG_FORMAT that
    // is neither format is said in plain text, there being no other way.
    let format = logging::format_from(&setting);

    logging::start(format.clone().unwrap_or(logging::Format::Text));

    // Three things can stop a start, and they are looked at in one order,
    // which is the TypeScript service's too: where to listen, who is
    // calling, which database.
    //
    // Where to listen, how long a request is given and how long the server
    // takes to leave (`src/settings.rs`), before anything is opened. A setting that cannot be what its name says
    // stops the server here, with a line for each: read loosely, a mistyped
    // one starts a server somewhere nobody is looking.
    let serving = settings::settings_from(&setting);

    environment.all_text()?;

    let serving = match (format, serving) {
        (Ok(_), Ok(serving)) => serving,
        (format, serving) => {
            return Err(format
                .err()
                .into_iter()
                .chain(serving.err().into_iter().flatten())
                .collect::<Vec<String>>()
                .join("\n")
                .into());
        }
    };

    // Who is calling, as `src/auth.rs` makes of the settings. The server does
    // not start half way: with `"auth"` set in formation.config.json and no way
    // of finding out who is calling, every guarded route would answer 401 to
    // everybody, and that reads as a service that is up.
    let identify = auth::identify_from(&setting);

    environment.all_text()?;

    let identify = identify?;

    if let (Some(way), None) = (app::AUTHENTICATION, &identify) {
        return Err(format!(
            "formation.config.json says this service identifies its callers (\"auth\": \"{way}\"), and src/auth.rs gives no way to: identify_from returned None. See src/auth.rs."
        )
        .into());
    }

    // The web app, where WEB_ROOT says this program serves it too
    // (`src/web.rs`). Read here, whole, and before the database is opened:
    // a folder with no built app in it stops the start as a setting that
    // could not be read does, with nothing yet to let go of, and what is
    // served afterwards is what was read now.
    let site = web::site_from(&setting);

    environment.all_text()?;

    let site = site?;

    let url = database::url_from(&setting);

    environment.all_text()?;

    let url = url?;
    // A password given two ways, or for no database, stops the start here,
    // before anything is opened. One in a file that cannot be read or holds
    // nothing stops it at `connect`, which is what reads the file.
    let password_file = database::password_file_from(&setting, url.as_deref());

    environment.all_text()?;

    let password_file = password_file?;
    let (app, pool, described) = match url {
        Some(url) => {
            // What is said of the file later, while the server runs, is an
            // event like its other warnings.
            let pool = database::connect(&url, password_file.as_deref(), |line| {
                tracing::warn!("{line}")
            })
            .await?;
            let status = database::migration_status(&pool, MIGRATIONS).await?;

            for line in database::misnamed_notice(&status.misnamed) {
                tracing::warn!("{line}");
            }
            // A database that has had migrations this build does not hold is
            // one a later version migrated, and this is that version's
            // predecessor, deployed again. It starts all the same, since
            // going back is what is done when the later version is wrong,
            // and says what it found: nothing a migration did is undone by
            // going back.
            for line in database::unknown_notice(&status.unknown) {
                tracing::warn!("{line}");
            }

            // Only a database with nothing in it is set up here. Any other is
            // migrated by being told to, after what is pending has been read.
            //
            // `set_up` asks once more whether there is nothing in it, when it
            // holds the lock a migration run holds. What was found above was
            // found before that, and a server that then waited for somebody
            // else's migrator has a different database in front of it when
            // the wait is over.
            let found = if status.fresh {
                database::set_up(&pool, MIGRATIONS, &|line| tracing::warn!("{line}")).await?
            } else {
                database::SetUp::Left(status.pending)
            };
            let applied = match found {
                database::SetUp::Applied(applied) => applied,
                database::SetUp::Left(pending) if pending.is_empty() => Vec::new(),
                database::SetUp::Left(pending) => {
                    pool.close().await;

                    return Err(format!(
                        "This database has not had {}: {}\nRead what is pending in migrations/, then run: golden-app-axum-single-client-certificate migrate\nA migration of this database may be running at this moment. If one is, start this again when it has finished.",
                        if pending.len() == 1 {
                            "a migration".to_string()
                        } else {
                            format!("{} migrations", pending.len())
                        },
                        pending.join(", ")
                    )
                    .into());
                }
            };

            // Printed, and not an event: it goes with the line below it,
            // on standard output, and is read as it is.
            if !applied.is_empty() {
                println!("Applied {}", applied.join(", "));
            }

            let carried = database::transit(&pool).await?;

            (
                app::postgres_app_with(pool.clone(), app::ToOutput, identify),
                Some(pool),
                // Where the password is from is said last, after what
                // programs that read this line look for at its start.
                format!(
                    "Postgres at DATABASE_URL, {carried}{}",
                    if password_file.is_some() {
                        database::PASSWORD_FROM_FILE
                    } else {
                        ""
                    }
                ),
            )
        }
        None => (
            app::memory_app_with(app::ToOutput, identify),
            None,
            "in memory: set DATABASE_URL to keep what it is told".to_string(),
        ),
    };
    // With no HOST, every address this machine has: a server in a container
    // that listens on localhost alone is one nobody outside the container can
    // reach. A port that is taken, or a HOST that is no address of this
    // machine, is said in a line, as a setting that could not be read is.
    let listener = match TcpListener::bind(serving.address()).await {
        Ok(listener) => listener,
        Err(cause) => {
            if let Some(pool) = pool {
                pool.close().await;
            }

            return Err(settings::unbound(&serving, &cause).into());
        }
    };

    // With the web app, the line below says so: what is at this address is
    // then the app, and the API is under /api.
    let described = match &site {
        Some(_) => format!("{described}; the web app from WEB_ROOT, with the API under /api"),
        None => described,
    };

    // The address is always written `localhost` here, whatever HOST says: the
    // line is read by programs for its port, and what follows says the rest.
    // With no HOST that is every address this machine has, and anybody who
    // can reach the machine can reach this server.
    println!(
        "Listening on http://localhost:{} ({}; {described})",
        listener.local_addr()?.port(),
        settings::listening_at(serving.host)
    );

    // How long a request is given: see `src/timeout.rs`, which also says
    // why there is no limit beside it on how many are in flight at once.
    // `work` is the count of them, for the end of this function.
    let (app, work) = timeout::within(app, serving.request_timeout);

    // The web app in front of the API, where there is one: the app at the
    // root, and the API, with its clock above around it, under /api. An
    // answer that is a file is outside that clock, since making one waits
    // for nothing, and inside the count: it is work until it has been sent,
    // which is why `work` is handed over (`Sent`, in `src/web.rs`).
    // Everything below this line is around both.
    let app = match site {
        Some(site) => web::in_front_of(app, site, &work),
        None => app,
    };

    // Set when the process is told to stop. Every answer after that asks its
    // client to close the connection it came on, so that a client which keeps
    // its connections open makes its next one, to a server that is staying.
    let leaving = Arc::new(AtomicBool::new(false));
    let app = app.layer(axum::middleware::map_response({
        let leaving = Arc::clone(&leaving);

        move |mut response: Response| {
            let closing = leaving.load(Ordering::Relaxed);

            async move {
                if closing {
                    response
                        .headers_mut()
                        .insert(CONNECTION, HeaderValue::from_static("close"));
                }

                response
            }
        }
    }));

    // How the server stops, from the moment it is told to. Every step has a
    // bound, and the bounds add up: a server that has not stopped by the time
    // whatever runs it loses patience is killed where it stands, with
    // nothing said (`terminationGracePeriodSeconds`, on Kubernetes).
    //
    //   DRAIN_SECONDS                 it goes on answering (`asked_to_stop`)
    //   REQUEST_TIMEOUT_SECONDS       it takes no more connections, and the
    //                                 requests in flight are answered
    //   a second (`listen::SETTLING`) the last answer is written, and the
    //                                 connections still open are closed
    //   REQUEST_TIMEOUT_SECONDS       work nobody is waiting for ends
    //   5 seconds (`CLOSES_WITHIN`)   the database's connections are closed
    //
    // With the web app, a file that is being sent is one of the requests in
    // flight of the second step: it is sent to its end, if whoever asked for
    // it takes it within that step's time.
    //
    // 66 seconds at the outside as the settings are left (0 and 30), and 71
    // with the 5 `deploy/kubernetes/base/api.yaml` drains for. Most stops
    // take no time at all: each step ends as soon as there is nothing left
    // for it to wait for. The steps between the first and the last are
    // `listen::serve`'s, which says more of each.
    let left = listen::serve(
        listener,
        app,
        serving.request_timeout,
        &work,
        asked_to_stop(leaving, serving.drain),
    )
    .await;

    // Work that outlasted the wait for it is left, and how much of it is
    // said. How long it was waited for is said as what is always so: the
    // wait after the last connection closed. From the moment no more
    // connections were taken it can be twice that and a second.
    if left > 0 {
        tracing::warn!(
            "Stopped with {left} request{} still at work, {} seconds after the last connection was closed and at most {} after no more were taken. What they were changing may not be on record.",
            if left == 1 { "" } else { "s" },
            serving.request_timeout.as_secs(),
            (serving.request_timeout * 2 + listen::SETTLING).as_secs()
        );
    }

    // Closing the pool waits for every connection to be given back, which
    // work that was left above has not done and may never do. So it is given
    // so long too, and what it left is said. Cut off is this side of it: a
    // statement Postgres already has is carried out there whether or not
    // anybody is left here to hear how it ended, or to put it on record.
    if let Some(pool) = pool
        && !database::close(&pool, CLOSES_WITHIN).await
    {
        tracing::warn!(
            "Stopped with connections to the database still in use after {} seconds of waiting for them. What was using them was cut off here. A statement Postgres had already been given is carried out all the same, and nothing puts that on record.",
            CLOSES_WITHIN.as_secs()
        );
    }

    Ok(())
}

/// Resolves when the server should stop taking requests. Requests in flight
/// are then answered before the server ends.
///
/// Ctrl-C at a terminal stops it at once. The signal a container is stopped
/// with does not, when `DRAIN_SECONDS` is set: whatever sends requests here
/// (a Service, a load balancer) is told that this server is leaving at the
/// moment the server itself is, and goes on sending for as long as that takes
/// to reach it. A server that stopped listening at once would refuse those.
/// So it answers for that long first, and marks itself as `leaving`.
async fn asked_to_stop(leaving: Arc<AtomicBool>, drain: Duration) {
    let interrupted = async {
        tokio::signal::ctrl_c().await.ok();
    };

    #[cfg(unix)]
    let terminated = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };

    #[cfg(not(unix))]
    let terminated = std::future::pending::<()>();

    tokio::select! {
        () = interrupted => {}
        () = terminated => {
            leaving.store(true, Ordering::Relaxed);
            tokio::time::sleep(drain).await;
        }
    }
}

async fn migrate() -> Result<(), Failure> {
    let environment = settings::Environment::default();
    let url = database::url_from(&|name| environment.setting(name));

    environment.all_text()?;

    let Some(url) = url? else {
        return Err("There is no database to migrate: DATABASE_URL is not set.".into());
    };
    let password_file = database::password_file_from(&|name| environment.setting(name), Some(&url));

    environment.all_text()?;

    // What is said of the file while this runs goes where everything else
    // this command says goes: standard error, as it is.
    let pool =
        database::connect(&url, password_file?.as_deref(), |line| eprintln!("{line}")).await?;
    let status = database::migration_status(&pool, MIGRATIONS).await?;
    // What it waits for is said where everything else this command says
    // goes: standard error, as it is.
    let applied = database::migrate(&pool, MIGRATIONS, &|line| eprintln!("{line}")).await;

    pool.close().await;

    let applied = applied?;

    if applied.is_empty() {
        println!("Nothing to migrate.");
    } else {
        println!("Applied {}.", applied.join(", "));
    }
    for line in database::misnamed_notice(&status.misnamed) {
        eprintln!("{line}");
    }
    // What the database has had that this build does not hold, which is how
    // an older version being deployed again finds out that it is one.
    for line in database::unknown_notice(&status.unknown) {
        eprintln!("{line}");
    }

    Ok(())
}

/// Asks the server on this machine's own port for `/health`, and fails when
/// it does not answer 200. This is what a container's health check runs: the
/// image holds this one program and nothing to ask it with.
async fn health() -> Result<(), Failure> {
    let environment = settings::Environment::default();
    let port = settings::port_from(&|name| environment.setting(name));

    environment.all_text()?;

    let mut stream = TcpStream::connect(("127.0.0.1", port?)).await?;

    stream
        .write_all(b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
        .await?;

    let mut answer = String::new();

    stream.read_to_string(&mut answer).await?;

    if answer.starts_with("HTTP/1.1 200") {
        Ok(())
    } else {
        Err(format!(
            "The server did not answer 200: {}",
            answer.lines().next().unwrap_or("nothing")
        )
        .into())
    }
}
