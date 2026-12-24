// How this project's app is put on a port, and how it comes off it again.
// This file is yours.
//
// Each connection is served by the HTTP library under axum (hyper), which is
// handed a clock, which `axum::serve` does not hand it, and is told to stop
// by this file, which can then also stop waiting for it.
//
// The clock bounds what `src/timeout.rs` cannot, because nothing there has
// seen a request until its header lines have all arrived:
//
// - A request's header lines have `REQUEST_TIMEOUT_SECONDS` to arrive, and a
//   minute at most (`HEADERS_AT_MOST`), which is what the TypeScript service
//   this project could have been created as gives them. A connection whose
//   lines have not arrived by then is closed, with nothing said on it. (The
//   TypeScript service says 408 first, where some of a request had arrived.)
// - The same clock is running whenever a connection is waited on for its
//   next request, so one kept open after an answer, with nothing more asked
//   on it, is closed after that long too. (The TypeScript service closes it
//   after five seconds, which is Node's own number.)
// - A connection that was opened and never used is closed after that long
//   as well.
//
// The first of those is also kept here, by a clock of this file's own
// (`unasked`): a connection that has not handed the app one whole request
// by then is closed, whatever the HTTP library is doing with it. The
// library's clock runs only once it is reading header lines, and what it
// does before that is its own business and changes between versions. Asked
// to find out which HTTP a connection speaks, it reads the first bytes with
// no clock at all for as long as they could be the start of HTTP/2, which
// begins with a `P`: a client that sent that one letter was waited on for
// ever. So it is not asked. Connections are served as HTTP/1, which is all
// anything in front of this service speaks to it, and this file's clock
// would bound that wait if it ever came back.
//
// Each request is also told where its connection came from: the address the
// listener was handed as it took the connection, put among the request's
// extensions as axum's `ConnectInfo<SocketAddr>`. `axum::serve` does that
// when it is asked (`into_make_service_with_connect_info`), and this file
// stands where it would. It is what the generated routes put on record as a
// request's `peer` (`Arrived`, in src/app.rs). It is this server's own
// knowledge of the connection and is read from no header. Without it a
// request is answered just the same, and its entry in the record says nothing
// of where it came from.
//
// And each request is held to one rule before the app is handed it: a write
// that a browser says a page of another site had it send is answered here,
// 403, and the app never hears of it. The rule, and why it is kept where
// connections are taken, is `src/cross_site.rs`.
//
// Stopping is in `serve`, step by step, each step with a bound.

use std::io;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::extract::{ConnectInfo, Request};
use axum::middleware::{self, Next};
use hyper_util::rt::{TokioExecutor, TokioIo, TokioTimer};
use hyper_util::server::conn::auto::Builder;
use hyper_util::service::TowerToHyperService;
use tokio::net::TcpListener;
use tokio::sync::{Notify, watch};

use crate::cross_site;
use crate::timeout::Work;

/// The longest a request's header lines are waited for, whatever a request is
/// given: a minute, which is the TypeScript service's number (Node's own).
/// Header lines are a few hundred bytes. A limit of five minutes on a request
/// is for the work it asks for, and not for those.
pub const HEADERS_AT_MOST: Duration = Duration::from_secs(60);

/// How long an answer that has been handed to the HTTP library is given to
/// reach its connection, once nothing is being answered any more and the
/// connections still open are about to be closed.
pub const SETTLING: Duration = Duration::from_secs(1);

/// How long the header lines of a request are waited for, where a request is
/// given `limit`.
pub fn headers_within(limit: Duration) -> Duration {
    limit.min(HEADERS_AT_MOST)
}

/// Serves `app` on `listener` until `stop` resolves, then stops, and says how
/// many requests were still being worked on when it gave up waiting for them.
///
/// `limit` is how long a request is given and `work` the count of requests
/// being worked on, both as `timeout::within` was handed and handed back.
///
/// When `stop` resolves:
///
/// 1. No more connections are taken. The listener is closed, so whatever
///    still sends here is refused by the machine and not kept waiting.
/// 2. Every connection is told to finish what it is doing and close. One
///    with nothing asked on it closes at once. One in the middle of a request
///    answers it and closes.
/// 3. The requests being worked on are waited for, which is `limit` at the
///    longest: every one of them has been answered by then, the late ones
///    408 (`src/timeout.rs`). Then `SETTLING`, for the last answer to be
///    written.
/// 4. Whatever connection is still open is closed, as it is. By then that is
///    a client that has sent part of a request's header lines and no more,
///    or one that is not reading the answer it was sent. Neither is waited
///    for: the first could take a minute to give up on, and the second has
///    no end. (A request whose last header line arrives during `SETTLING` is
///    cut off here with no answer. Its work is not: that is the next step.)
/// 5. Work whose answer nobody is waiting for is waited for, for as long
///    again as one request is given: a request answered 408, or one whose
///    client hung up, may still be changing a record and putting that on
///    record, and no connection keeps a server up for it. It is waited for
///    on purpose, so that what it began is finished and said before the
///    database is let go of. Work that outlasts that is left, and how much
///    of it is what this returns.
///
/// So a stop takes twice `limit` and `SETTLING` at the outside, and no time
/// at all when there is nothing to wait for: each step ends as soon as that
/// is so.
pub async fn serve(
    listener: TcpListener,
    app: Router,
    limit: Duration,
    work: &Work,
    stop: impl Future<Output = ()>,
) -> usize {
    // HTTP/1 and nothing else: see the top of this file.
    let mut connections = Builder::new(TokioExecutor::new()).http1_only();

    connections
        .http1()
        .timer(TokioTimer::new())
        .header_read_timeout(headers_within(limit));

    // What every connection is told, at steps 2 and 4. Each connection's task
    // holds a receiver for as long as it runs, so the connections are all
    // closed when there is no receiver left (`told.closed()`).
    let (told, _) = watch::channel(Told::Serve);

    tokio::pin!(stop);

    loop {
        let (stream, peer) = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok(accepted) => accepted,
                // A client that was gone again before it was taken: the next.
                Err(error) if gone(&error) => continue,
                // Anything else is this machine's (most often: no file
                // descriptor left). Taking the next at once would fail the
                // same way and spin, so it is waited a second for, as
                // `axum::serve` does.
                Err(error) => {
                    tracing::warn!(
                        "A connection could not be taken ({error}). Trying again in a second."
                    );
                    // A stop is heard during that second too.
                    tokio::select! {
                        () = tokio::time::sleep(Duration::from_secs(1)) => continue,
                        () = &mut stop => break,
                    }
                }
            },
            () = &mut stop => break,
        };
        let connections = connections.clone();
        let app = app.clone();
        let mut told = told.subscribe();

        tokio::spawn(async move {
            // A note made each time the app is handed a request on this
            // connection, for the clock that waits for the first (`unasked`).
            let asked = Arc::new(Notify::new());
            let noted = Arc::clone(&asked);
            let app = app.layer(middleware::from_fn(
                move |mut request: Request, next: Next| {
                    noted.notify_one();
                    // Where this connection came from, for whatever puts the
                    // request on record: see the top of this file. Written over
                    // anything already there under that name, and nothing on the
                    // way in could have put one: a request's extensions are
                    // made here, and not sent.
                    request.extensions_mut().insert(ConnectInfo(peer));

                    // A write from another site goes no further. Asked here, of
                    // every request on every connection, so that nothing put
                    // around the app (its clock, an app in front of it) and no
                    // route can be reached by one. See `src/cross_site.rs`.
                    let elsewhere = cross_site::refuses(request.method(), request.headers());

                    async move {
                        if elsewhere {
                            cross_site::refused()
                        } else {
                            next.run(request).await
                        }
                    }
                },
            ));
            // Without upgrades: a route that turns a connection into
            // something else (a WebSocket) is not handed it, and this
            // project has none. One that adds such a route serves its
            // connections with `serve_connection_with_upgrades`, and has to
            // take `http1_only` off above to do it: that call finds out
            // which HTTP is spoken whatever it is told.
            let connection =
                connections.serve_connection(TokioIo::new(stream), TowerToHyperService::new(app));
            let never_asked = unasked(&asked, headers_within(limit));

            tokio::pin!(connection, never_asked);
            // How a connection ended is not said. A client that hung up, one
            // that sent what is not HTTP and one whose header lines took too
            // long all end here, and none is this server's news.
            //
            // In the order written, so that a request whose last line came
            // at the very end of its time is handed over and not cut off.
            tokio::select! {
                biased;
                _ = connection.as_mut() => return,
                () = never_asked.as_mut() => return,
                () = heard(&mut told, Told::Finish) => {}
            }

            connection.as_mut().graceful_shutdown();

            tokio::select! {
                biased;
                _ = connection.as_mut() => {}
                () = never_asked.as_mut() => {}
                () = heard(&mut told, Told::Close) => {}
            }
        });
    }

    drop(listener);
    told.send_replace(Told::Finish);

    tokio::select! {
        () = told.closed() => {}
        () = async {
            work.ended(limit).await;
            tokio::time::sleep(SETTLING).await;
        } => {}
    }

    told.send_replace(Told::Close);
    told.closed().await;

    work.ended(limit).await
}

/// Resolves when `bound` has passed and the app has not been handed a
/// request (`asked` has not been notified), and never once it has been.
///
/// Whatever a connection is doing when this resolves, it has not asked for
/// anything in the time a request's header lines are given, and is closed:
/// a client that connected and sent nothing, one whose header lines are
/// still arriving, and anything the HTTP library waits on with no clock of
/// its own. After the first request the library's clock is the only one. It
/// is running whenever a connection is waited on for its next.
async fn unasked(asked: &Notify, bound: Duration) {
    if tokio::time::timeout(bound, asked.notified()).await.is_ok() {
        std::future::pending::<()>().await;
    }
}

/// What the connections have been told, each including the ones before it.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
enum Told {
    /// Nothing: answer what is asked, and wait for more.
    Serve,
    /// Answer what is being asked, ask for no more, and close.
    Finish,
    /// Close, whatever is half done.
    Close,
}

/// Resolves once the connections have been told `what`, or more than it.
async fn heard(told: &mut watch::Receiver<Told>, what: Told) {
    // An error is the sender gone, which is `serve` gone: there is nobody
    // left to be told anything by, and that is as good as being told.
    let _ = told.wait_for(|told| *told >= what).await;
}

/// Whether a failure to take a connection is that connection's own, and not
/// a reason to wait before taking the next.
fn gone(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::ConnectionRefused
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::ConnectionReset
    )
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use tokio::sync::Notify;

    use super::{headers_within, unasked};

    // The clock on a connection's first request. It runs out on a connection
    // nothing has been asked on, and is stopped for good by the first thing
    // that is: a request that takes longer to answer than its header lines
    // were given to arrive is not cut off by it.
    #[tokio::test]
    async fn the_clock_on_a_first_request_runs_out_unless_one_is_handed_over() {
        const BOUND: Duration = Duration::from_millis(50);

        let asked = Notify::new();

        tokio::time::timeout(Duration::from_secs(2), unasked(&asked, BOUND))
            .await
            .expect("it ran out with nothing asked");

        // Asked before the clock is so much as looked at, which is what a
        // note left for it comes to.
        asked.notify_one();
        assert!(
            tokio::time::timeout(BOUND * 6, unasked(&asked, BOUND))
                .await
                .is_err()
        );

        // And asked while it is running.
        let waited = tokio::time::timeout(BOUND * 6, unasked(&asked, BOUND));

        tokio::pin!(waited);
        assert!(
            tokio::time::timeout(BOUND / 2, waited.as_mut())
                .await
                .is_err()
        );
        asked.notify_one();
        assert!(waited.await.is_err());
    }

    // A request given five minutes is given them for its work. Its header
    // lines have a minute, and those of a request given less have what it
    // has: never longer than the request, and never no limit at all.
    #[test]
    fn header_lines_have_the_requests_time_and_a_minute_at_most() {
        assert_eq!(
            headers_within(Duration::from_secs(2)),
            Duration::from_secs(2)
        );
        assert_eq!(
            headers_within(Duration::from_secs(60)),
            Duration::from_secs(60)
        );
        assert_eq!(
            headers_within(Duration::from_secs(300)),
            Duration::from_secs(60)
        );
    }
}
