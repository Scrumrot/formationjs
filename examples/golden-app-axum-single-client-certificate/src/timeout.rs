// How long one request may take: `REQUEST_TIMEOUT_SECONDS`, 30 unless it is
// set (`src/settings.rs`). This file is yours.
//
// The time is counted from the moment a request's header lines have all
// arrived, which is when the app is handed it. Two things have until then:
//
// - Its answer, to begin. Reading the body is inside that, and so is
//   everything a handler waits for: a query, the identity provider's keys. A
//   request with no answer begun by then is answered 408, with no body and
//   `Connection: close`, and its connection is closed. That is what the
//   TypeScript service this project could have been created as answers,
//   under the same setting. (This one's answer carries a `Date` and a
//   `Content-Length: 0` besides, which its HTTP library writes on every
//   answer.)
// - Its body, to be read. Past that moment reading it fails (`ReadBy`), so
//   work that was still waiting for the rest of a body ends there, having
//   changed nothing, and the connection is closed: a caller answered 408
//   half way through sending cannot send the other half afterwards and have
//   it carried out. It fails at the moment and not after it, whether the
//   rest never comes, comes a byte at a time, or is already there: a
//   handler that only gets round to its body when the time is up (one that
//   waited that long to find out who was calling) reads none of it. The
//   generated routes answer such a read 408 and put 408 on record, which is
//   what whoever sent it was told. (A connection whose body was unfinished
//   is closed when the handler lets go of that body, which is at the moment
//   itself for one that was reading it. One still finding out who was
//   calling lets go when it has found out or given up, which the wait for
//   an identity provider's keys puts at 5 seconds later at the most.)
//
//   A route of your own that takes its body with one of axum's extractors
//   (`Json`, `Bytes`, `String`) is answered by the extractor when the read
//   fails, and that is 400. Its caller sees that 400 about one time in
//   four and the limit's 408 the rest, and nothing is made either way.
//
// What this does not do:
//
// - It does not stop work that has read its body. A request's work is run as
//   a task of its own (`to_its_end`), so that giving up on the answer is not
//   giving up half way through: a change that was being made is made, and
//   the record of who changed what says how it ended. Only its answer goes
//   nowhere. So a caller answered 408 does not know whether what they asked
//   for happened, and should ask before sending it again.
// - A client that hangs up stops nothing either, as in the TypeScript
//   service, and for the same reason. What bounds work nobody is waiting for
//   is what bounds any work: the moment above for reading its body, how long
//   the pool is waited on for a connection (30 seconds, sqlx's own), and how
//   long the database lets a statement run (`statement_timeout`, which is
//   the database's to set and is not set here).
// - It does not cut an answer short. One that has begun is left to finish.
// - It does not bound how long the header lines take to arrive, or how long
//   a connection may sit with nothing asked on it: nothing here has seen a
//   request until its lines have arrived. `src/listen.rs` bounds both, with
//   a clock it hands the HTTP library.
//
// And it is not a limit on how many requests are in flight at once. How much
// a server takes on is bounded where its memory and its processor are: the
// limits of the container it runs in (`deploy/kubernetes/base/api.yaml`), and
// the number of connections the database's pool will open (`src/database.rs`).
// A limit here would also be a second crate (`tower`, with its `limit`
// feature) for a number nobody has measured.
//
// What is in flight is counted, though (`Work`), for one reason: so that a
// server told to stop can wait for the work nobody is waiting for any more,
// which no connection keeps it up for.
//
// One other thing is counted with it, in a project whose program serves a
// web app too: an answer that is one of the app's files, for as long as it
// is being sent (`sending`, below, and `Sent` in `src/web.rs`). Nothing of
// the above is about such an answer. It has no clock, no body to read and no
// task of its own. It is counted so that a stop waits for it as it waits for
// work, inside the same limit.

use std::pin::Pin;
use std::task::{Context, Poll};
use std::time::Duration;

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::header::CONNECTION;
use axum::http::{HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use http_body::{Frame, SizeHint};
use tokio::sync::watch;
use tokio::time::{Instant, Sleep};

/// The app, giving each request so long, and the count of its work in
/// flight, for whoever stops the server to wait on.
pub fn within(app: Router, limit: Duration) -> (Router, Work) {
    let work = Work::default();
    let app = app.layer(middleware::from_fn_with_state(
        (limit, work.clone()),
        to_its_end,
    ));

    (app, work)
}

/// Runs the rest of a request as a task of its own, and waits for it until
/// the request's time is up.
///
/// What waits can be dropped: by a client that hangs up, and here, when the
/// time is up. Dropped, a handler stops at whatever it was waiting for, and
/// between a change and the line that puts it on record is one such place:
/// the statement has been sent and is carried out, and nothing says who sent
/// it. A task that was spawned is not stopped by nobody waiting for it.
async fn to_its_end(
    State((limit, work)): State<(Duration, Work)>,
    request: Request,
    next: Next,
) -> Response {
    let by = Instant::now() + limit;
    let request = request.map(|body| Body::new(ReadBy::new(body, by)));
    let running = work.begun();
    let task = tokio::spawn(async move {
        // Counted until the work ends, however it ends: let go when this
        // block is left, which a panic leaves too.
        let _running = running;

        next.run(request).await
    });

    match tokio::time::timeout_at(by, task).await {
        // An answer, and there when this looked: it is passed on as it is,
        // and the clock is not asked again. Work that ended in time is not
        // answered 408 because its answer was looked at late.
        //
        // At the limit itself either answer may be seen. Work makes its
        // change, puts that on record and only then hands over its answer,
        // and the time can run out in between: of 1,000 requests timed to
        // end at the limit, 7 were made, put on record as 201 and answered
        // 408, each within about 2 milliseconds of it. What is on record is
        // right. A caller answered 408 asks what happened before sending
        // again, as the top of this file says, and that is why.
        //
        // One answer is not passed on as it is: the 408 a handler gives when
        // its body was cut off by the time (`ReadBy`). The handler and this
        // wait are woken by the same moment, and which of the two is seen
        // first is the scheduler's choice. Either way the time was up, and
        // either way this is what goes out, to the byte.
        Ok(Ok(response)) if response.status() != StatusCode::REQUEST_TIMEOUT => response,
        Ok(Ok(_)) | Err(_) => timed_out(),
        Ok(Err(ended)) => match ended.try_into_panic() {
            // A handler that panicked did so in the task. It is passed on, so
            // that it ends this request the way it would have without one.
            Ok(panic) => std::panic::resume_unwind(panic),
            // Stopped from outside, which only the runtime ending does.
            Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        },
    }
}

/// What a request that ran out of time is answered: 408 and nothing else,
/// asking the client to close the connection, which has the server close it
/// too. Whatever of the request was still to come (the rest of a body) is
/// not something to read an answer to the next one after.
fn timed_out() -> Response {
    (
        StatusCode::REQUEST_TIMEOUT,
        [(CONNECTION, HeaderValue::from_static("close"))],
    )
        .into_response()
}

/// A request's body, which can be read until a moment and not after.
///
/// Every read asks the clock first, and the body second. Past the moment a
/// read answers an error, and the body under it is never asked for anything
/// again: not for bytes that came late, and not for bytes that were there
/// all along and that nobody had got round to. That order is the whole of
/// it. Asked the other way round, a body whose last bytes arrive a moment
/// late is read to its end, and the request it belongs to is carried out
/// after its caller was told that it timed out.
///
/// The clock is one sleep, set once, for the moment itself. It is not started
/// again by anything that arrives, so a body sent a byte at a time has no
/// longer than one sent all at once.
pub struct ReadBy {
    body: Body,
    until: Pin<Box<Sleep>>,
    /// Set by the first read past the moment, so that every read after it is
    /// refused without the clock being asked again.
    late: bool,
}

impl ReadBy {
    pub fn new(body: Body, by: Instant) -> Self {
        Self {
            body,
            until: Box::pin(tokio::time::sleep_until(by)),
            late: false,
        }
    }
}

impl http_body::Body for ReadBy {
    type Data = Bytes;
    type Error = axum::BoxError;

    fn poll_frame(
        self: Pin<&mut Self>,
        context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        // Nothing here is pinned in place: the body and the sleep are each
        // behind a pointer of their own.
        let read = self.get_mut();

        if read.late || read.until.as_mut().poll(context).is_ready() {
            read.late = true;

            return Poll::Ready(Some(Err(Box::new(out_of_time()))));
        }

        Pin::new(&mut read.body)
            .poll_frame(context)
            .map_err(Into::into)
    }

    // What the body under this says of itself is true of it whatever the
    // time is. A body that has ended has nothing left to refuse.
    fn is_end_stream(&self) -> bool {
        self.body.is_end_stream()
    }

    fn size_hint(&self) -> SizeHint {
        self.body.size_hint()
    }
}

/// What a read past the moment fails with: an I/O error of kind `TimedOut`.
/// The generated routes look for exactly that, through whatever has wrapped
/// it since, with the standard library alone (`out_of_time`, in a resource's
/// `routes.rs`), and answer 408 for it and for nothing else.
fn out_of_time() -> std::io::Error {
    std::io::Error::new(
        std::io::ErrorKind::TimedOut,
        "the time this request was given ran out before its body had been read",
    )
}

/// How much work is in flight: the requests whose handlers have begun and
/// have not ended, whether or not anybody still waits for their answer.
#[derive(Clone)]
pub struct Work(watch::Sender<usize>);

impl Default for Work {
    fn default() -> Self {
        Self(watch::channel(0).0)
    }
}

impl Work {
    /// One more, until what this returns is dropped.
    fn begun(&self) -> Running {
        self.0.send_modify(|running| *running += 1);

        Running(self.clone())
    }

    /// One more, until what this returns is dropped, for what is in flight
    /// and is not a handler's work: an answer still being sent
    /// (`src/web.rs`).
    pub fn sending(&self) -> Sending {
        Sending {
            _running: self.begun(),
        }
    }

    /// Waits until none is left, for `patience` at the longest, and says how
    /// many still were. For the end of the server: see `serve`, in
    /// `src/main.rs`.
    pub async fn ended(&self, patience: Duration) -> usize {
        let mut running = self.0.subscribe();
        // Whichever comes first. What is asked afterwards is the count as it
        // then stands, and not which of the two it was.
        let _ = tokio::time::timeout(patience, running.wait_for(|running| *running == 0)).await;

        *self.0.borrow()
    }
}

/// One piece of work, counted for as long as this is held.
struct Running(Work);

impl Drop for Running {
    fn drop(&mut self) {
        self.0.0.send_modify(|running| *running -= 1);
    }
}

/// An answer still being sent, counted for as long as this is held.
pub struct Sending {
    _running: Running,
}
