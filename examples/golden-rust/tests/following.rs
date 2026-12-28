// Not generated. What a followed list promises besides the order of its
// records, asked of the project in followed/ as `formation sync` wrote it:
// who is sent anything, what is put on record first, how many may follow, and
// what is given up when somebody hangs up.
//
// The order of the records, and the bytes they are sent in, are held to the
// TypeScript output by the spec (spec/following.test.ts), which tells both
// the same stories. These are the promises a story does not reach.
//
// Nothing here sleeps. The app is handed a clock of this file's (`Told`): a
// wait for the next turn is over at once and moves the clock, so a turn is
// taken each time a chunk is asked for. The life of a connection ends when a
// test says so, for one that is read and for one that nobody reads apart. A
// request is put to the router in process, with no port.
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test, and the spec plants each of them in a copy
// of this crate and runs these again.

use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{Request, Response, StatusCode};
use golden_rust::followed::app::{
    Audit, AuditEntry, AuditError, AuditOperation, Caller, FollowClock, Following, Identify,
    IdentifyError, memory_app_following,
};
use golden_rust::followed::resources::drafts::model::{Draft, DraftInput, DraftKey};
use golden_rust::followed::resources::drafts::repository::{
    DraftCreated, DraftFollowQuery, DraftListQuery, DraftPage, DraftRepository, DraftRevised,
    DraftStorageError, MemoryDraftRepository,
};
use golden_rust::followed::resources::drafts::routes::draft_routes;
use golden_rust::followed::resources::notes::model::{Note, NoteInput};
use golden_rust::followed::resources::notes::repository::{
    MemoryNoteRepository, NoteCreated, NoteFollowQuery, NoteListQuery, NotePage, NoteRepository,
    NoteStorageError,
};
use golden_rust::followed::resources::notes::routes::note_routes;
use golden_rust::followed::resources::readings::model::Reading;
use golden_rust::followed::resources::readings::repository::{
    ReadingFollowQuery, ReadingListQuery, ReadingPage, ReadingRepository, ReadingStorageError,
};
use golden_rust::followed::resources::readings::routes::reading_routes;
use http_body::Body as _;
use serde_json::{Value, json};
use tokio::sync::watch;
use tower::ServiceExt;

/// How long a connection is kept, which the generated handlers go by.
const LIFE: f64 = 900_000.0;

/// How many records a statement of a followed list asks for.
const PAGE: usize = 200;

/// The clock the app is handed. A wait for a turn is over at once, and moves
/// the clock by as long as was waited. Two waits are long. The life of a
/// connection that is read is over when `end_lives` says. What ends one that
/// nobody reads waits a turn longer than that, and is over when `outlive` says.
#[derive(Clone)]
struct Told {
    at: Arc<Mutex<f64>>,
    over: watch::Sender<bool>,
    outlived: watch::Sender<bool>,
}

impl Told {
    /// Beginning now: the records are stamped by the system's clock.
    fn new() -> Self {
        Self::at(
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0.0, |since| since.as_secs_f64() * 1000.0),
        )
    }

    /// Beginning at a moment of the test's, for records it stamps itself.
    fn at(milliseconds: f64) -> Self {
        Self {
            at: Arc::new(Mutex::new(milliseconds)),
            over: watch::channel(false).0,
            outlived: watch::channel(false).0,
        }
    }

    fn skip(&self, milliseconds: f64) {
        *self.at.lock().unwrap() += milliseconds;
    }

    fn end_lives(&self) {
        self.over.send_replace(true);
    }

    fn outlive(&self) {
        self.outlived.send_replace(true);
    }
}

impl FollowClock for Told {
    fn now(&self) -> f64 {
        *self.at.lock().unwrap()
    }

    fn wait(&self, milliseconds: f64) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        if milliseconds > LIFE / 2.0 {
            let mut over = if milliseconds > LIFE {
                self.outlived.subscribe()
            } else {
                self.over.subscribe()
            };

            return Box::pin(async move {
                if over.wait_for(|over| *over).await.is_err() {
                    std::future::pending::<()>().await;
                }
            });
        }

        self.skip(milliseconds);
        Box::pin(std::future::ready(()))
    }
}

/// Who is calling: whoever `x-caller` names, with the roles `x-roles` lists.
/// Unless a test has said who that name is by now, which is how a token
/// expires, a role is lost, and a credential turns out to be somebody else's
/// while a connection is open.
#[derive(Clone, Default)]
struct Callers {
    by_now: Arc<Mutex<HashMap<String, Caller>>>,
    /// How often somebody was asked who they are.
    asked: Arc<AtomicUsize>,
}

impl Callers {
    fn becomes(&self, name: &str, caller: Caller) {
        self.by_now.lock().unwrap().insert(name.to_string(), caller);
    }

    /// Lets everything else run until somebody has been asked who they are
    /// once more, and then until whoever asked has got as far as they can. A
    /// question that never comes fails the test.
    async fn asked_again(&self) {
        let before = self.asked.load(Ordering::SeqCst);

        settled(|| self.asked.load(Ordering::SeqCst) > before).await;

        for _ in 0..200 {
            tokio::task::yield_now().await;
        }
    }
}

/// Lets everything else run until something is so. If it never is, the test
/// fails, and does not hang.
async fn settled(so: impl Fn() -> bool) {
    tokio::time::timeout(Duration::from_secs(20), async {
        while !so() {
            tokio::task::yield_now().await;
        }
    })
    .await
    .expect("what was waited for, and not a wait without end");
}

impl Identify for Callers {
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        self.asked.fetch_add(1, Ordering::SeqCst);

        let Some(subject) = header("x-caller") else {
            return Ok(Caller::Anonymous);
        };

        if let Some(by_now) = self.by_now.lock().unwrap().get(&subject) {
            return Ok(by_now.clone());
        }

        Ok(known(&subject, &header("x-roles").unwrap_or_default()))
    }
}

fn known(subject: &str, roles: &str) -> Caller {
    Caller::Identified {
        subject: subject.to_string(),
        roles: roles
            .split(',')
            .filter(|role| !role.is_empty())
            .map(str::to_string)
            .collect(),
        issuer: None,
    }
}

/// Where entries are kept, and whether there is room for one more.
#[derive(Clone, Default)]
struct Kept {
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    full: Arc<AtomicBool>,
}

impl Kept {
    /// What is on record, as the operation, the status and how many records.
    fn said(&self) -> Vec<(AuditOperation, u16, Option<usize>)> {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .map(|entry| (entry.operation, entry.status, entry.returned))
            .collect()
    }
}

impl Audit for Kept {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        if self.full.load(Ordering::SeqCst) {
            return Err("no room for an entry".into());
        }

        self.entries.lock().unwrap().push(entry);
        Ok(())
    }
}

/// The app, and what a test moves: the clock, who is who, and the record.
struct Served {
    app: Router,
    clock: Told,
    callers: Callers,
    kept: Kept,
    leave: watch::Sender<bool>,
}

fn served() -> Served {
    let clock = Told::new();
    let callers = Callers::default();
    let kept = Kept::default();
    let (leave, leaving) = watch::channel(false);

    Served {
        app: memory_app_following(
            kept.clone(),
            callers.clone(),
            Following::default().until(leaving).timed_by(clock.clone()),
        ),
        clock,
        callers,
        kept,
        leave,
    }
}

/// A request to follow a list, by somebody: their name and their roles.
fn following(path: &str, caller: Option<(&str, &str)>) -> Request<Body> {
    asking("GET", path, "text/event-stream", caller)
}

fn asking(method: &str, path: &str, accept: &str, caller: Option<(&str, &str)>) -> Request<Body> {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header("accept", accept);

    match caller {
        None => request,
        Some((name, roles)) => request.header("x-caller", name).header("x-roles", roles),
    }
    .body(Body::empty())
    .unwrap()
}

async fn answer(app: &Router, request: Request<Body>) -> Response<Body> {
    app.clone().oneshot(request).await.unwrap()
}

/// Writes a note, as somebody who may.
async fn note(app: &Router, text: &str) {
    note_at(app, "/notes", text).await;
}

/// The same, where the notes are mounted somewhere else.
async fn note_at(app: &Router, path: &str, text: &str) {
    let written = answer(
        app,
        Request::post(path)
            .header("content-type", "application/json")
            .header("x-caller", "wren")
            .body(Body::from(json!({ "text": text }).to_string()))
            .unwrap(),
    )
    .await;

    assert_eq!(written.status(), StatusCode::CREATED);
}

/// The next chunk of an answer that goes on: its text, or the error that cut
/// it, or nothing where it was closed in order. A turn that never comes fails
/// the test, and does not hang it.
async fn chunk(body: &mut Body) -> Option<Result<String, String>> {
    let frame = tokio::time::timeout(
        Duration::from_secs(20),
        std::future::poll_fn(|context| Pin::new(&mut *body).poll_frame(context)),
    )
    .await
    .expect("a chunk, or the end, and not a wait without one")?;

    Some(
        frame
            .map(|frame| String::from_utf8(frame.into_data().unwrap().to_vec()).unwrap())
            .map_err(|error| error.to_string()),
    )
}

async fn json_of(response: Response<Body>) -> Value {
    let mut body = response.into_body();
    let mut text = String::new();

    while let Some(part) = chunk(&mut body).await {
        text.push_str(&part.unwrap());
    }

    serde_json::from_str(&text).unwrap()
}

fn header_of(response: &Response<Body>, name: &str) -> String {
    response
        .headers()
        .get(name)
        .map(|value| value.to_str().unwrap().to_string())
        .unwrap_or_default()
}

const READER: Option<(&str, &str)> = Some(("ann", "reader"));
const OPEN: &str = ": open\n\nevent: current\ndata: {}\n\n";

#[tokio::test]
async fn sends_what_is_there_and_then_each_record_that_is_made() {
    let Served { app, kept, .. } = served();

    note(&app, "before").await;

    let response = answer(&app, following("/notes", READER)).await;

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        header_of(&response, "content-type"),
        "text/event-stream; charset=utf-8"
    );
    assert_eq!(header_of(&response, "cache-control"), "no-store");
    assert_eq!(header_of(&response, "x-accel-buffering"), "no");
    assert_eq!(header_of(&response, "vary"), "Accept");
    assert!(!header_of(&response, "x-request-id").is_empty());

    let mut body = response.into_body();
    let first = chunk(&mut body).await.unwrap().unwrap();

    assert!(first.starts_with(": open\n\nid: "), "{first}");
    assert!(first.contains("\"text\":\"before\""), "{first}");
    assert!(
        first.ends_with("\n\nevent: current\ndata: {}\n\n"),
        "{first}"
    );

    // Nothing new: a comment, so that the connection is seen to be there.
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    note(&app, "after").await;

    let next = chunk(&mut body).await.unwrap().unwrap();

    assert!(next.starts_with("id: "), "{next}");
    assert!(next.contains("\"text\":\"after\""), "{next}");
    assert!(!next.contains("before"), "{next}");
    assert_eq!(next.matches("\n\n").count(), 1, "{next}");
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    // The request, and each batch that was sent. A turn with nothing in it is
    // not a list anybody was given.
    assert_eq!(
        kept.said(),
        vec![
            (AuditOperation::Create, 201, None),
            (AuditOperation::List, 200, Some(1)),
            (AuditOperation::Create, 201, None),
            (AuditOperation::List, 200, Some(1)),
        ]
    );
}

/// A connection that is open, has been told it is current, and has a note
/// waiting that its next turn would send.
async fn waiting(served: &Served) -> Body {
    let mut body = answer(&served.app, following("/notes", READER))
        .await
        .into_body();

    assert_eq!(chunk(&mut body).await, Some(Ok(OPEN.to_string())));
    note(&served.app, "not for everybody").await;

    body
}

/// Fault: the access question is not asked again at a turn (`admit` answers
/// `Some(Allowed(caller))` whatever `refusal` says).
#[tokio::test]
async fn sends_nothing_more_to_whoever_has_lost_the_role() {
    let served = served();
    let mut body = waiting(&served).await;

    served.callers.becomes("ann", known("ann", "writer"));

    // Closed in order and without a word: the note is not sent, and is not put
    // on record as sent.
    assert_eq!(chunk(&mut body).await, None);
    assert!(
        !served
            .kept
            .said()
            .contains(&(AuditOperation::List, 200, Some(1)))
    );

    // Told why when they ask again.
    assert_eq!(
        answer(&served.app, following("/notes", READER))
            .await
            .status(),
        StatusCode::FORBIDDEN
    );
}

/// Fault: a turn does not ask who is calling again (`admit` skips the
/// comparison of whose the connection is).
#[tokio::test]
async fn sends_nothing_more_when_the_credential_is_somebody_elses_by_now() {
    let served = served();
    let mut body = waiting(&served).await;

    served.callers.becomes("ann", known("bob", "reader"));

    assert_eq!(chunk(&mut body).await, None);
    assert!(
        !served
            .kept
            .said()
            .contains(&(AuditOperation::List, 200, Some(1)))
    );
}

/// The same fault, and the one before it: either leaves this one sent to.
#[tokio::test]
async fn sends_nothing_more_once_the_token_has_expired() {
    let served = served();
    let mut body = waiting(&served).await;

    served.callers.becomes("ann", Caller::Anonymous);

    assert_eq!(chunk(&mut body).await, None);
    assert!(
        !served
            .kept
            .said()
            .contains(&(AuditOperation::List, 200, Some(1)))
    );
    assert_eq!(
        answer(&served.app, following("/notes", READER))
            .await
            .status(),
        StatusCode::UNAUTHORIZED
    );
}

/// Fault: a batch is sent whether or not its entry was kept (the result of
/// `follow_recorded` in `turn` is dropped).
#[tokio::test]
async fn cuts_the_connection_where_a_batch_cannot_be_put_on_record() {
    let served = served();
    let mut body = waiting(&served).await;

    served.kept.full.store(true, Ordering::SeqCst);

    // Cut, which a client can tell from closed: the body ends in an error, and
    // the note was not in it.
    assert!(matches!(chunk(&mut body).await, Some(Err(_))));
    assert_eq!(chunk(&mut body).await, None);

    // And a request that cannot be put on record is not answered with events.
    let refused = answer(&served.app, following("/notes", READER)).await;

    assert_eq!(refused.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_ne!(
        header_of(&refused, "content-type"),
        "text/event-stream; charset=utf-8"
    );
}

/// Opens as many connections as asked, and keeps them.
async fn opened(app: &Router, path: &str, caller: Option<(&str, &str)>, count: usize) -> Vec<Body> {
    let mut held = Vec::new();

    for _ in 0..count {
        let response = answer(app, following(path, caller)).await;

        assert_eq!(response.status(), StatusCode::OK);
        held.push(response.into_body());
    }

    held
}

#[tokio::test]
async fn refuses_the_seventh_of_a_caller_and_the_201st_of_a_list() {
    let Served { app, kept, .. } = served();
    let _ann = opened(&app, "/notes", READER, 6).await;
    let seventh = answer(&app, following("/notes", READER)).await;

    assert_eq!(seventh.status(), StatusCode::TOO_MANY_REQUESTS);
    assert_eq!(header_of(&seventh, "retry-after"), "5");
    assert_eq!(json_of(seventh).await, json!({ "error": "too_many" }));
    // On record as refused, by the status it was refused with.
    assert_eq!(kept.said().last(), Some(&(AuditOperation::List, 429, None)));

    // Somebody else is not kept out by them.
    let _bob = opened(&app, "/notes", Some(("bob", "reader")), 1).await;

    // A list anybody may follow has the one number, the process's.
    let _all = opened(&app, "/readings", None, 200).await;
    let last = answer(&app, following("/readings", None)).await;

    assert_eq!(last.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(header_of(&last, "retry-after"), "5");
    assert_eq!(json_of(last).await, json!({ "error": "busy" }));
    assert_eq!(kept.said().last(), Some(&(AuditOperation::List, 503, None)));
}

/// Fault: a hang-up keeps its place (the `Drop` of a place removes nothing).
#[tokio::test]
async fn gives_up_a_place_when_whoever_held_it_hangs_up() {
    let Served { app, .. } = served();
    let mut held = opened(&app, "/notes", READER, 6).await;

    // A hang-up is the body dropped: nothing is aborted, and nothing told.
    drop(held.pop());

    let _again = opened(&app, "/notes", READER, 1).await;

    assert_eq!(
        answer(&app, following("/notes", READER)).await.status(),
        StatusCode::TOO_MANY_REQUESTS
    );
}

/// Fault: a place is counted past its life (every place in the table counts,
/// whenever it lapses).
#[tokio::test]
async fn does_not_count_a_connection_past_its_life() {
    let Served { app, clock, .. } = served();
    // Never read from, so nothing comes round to close them.
    let _stalled = opened(&app, "/notes", READER, 6).await;

    clock.skip(LIFE - 1.0);
    assert_eq!(
        answer(&app, following("/notes", READER)).await.status(),
        StatusCode::TOO_MANY_REQUESTS
    );

    clock.skip(1.0);

    let _again = opened(&app, "/notes", READER, 6).await;
}

/// Fault: a HEAD opens a stream (the route follows whatever the method is).
#[tokio::test]
async fn opens_nothing_for_a_head_or_for_a_client_that_takes_anything() {
    let Served { app, .. } = served();

    // More often than one caller may follow: none of them took a place.
    for _ in 0..8 {
        let head = answer(&app, asking("HEAD", "/notes", "text/event-stream", READER)).await;

        assert_eq!(head.status(), StatusCode::OK);
        assert_eq!(header_of(&head, "content-type"), "application/json");
    }

    for accept in [
        "*/*",
        "text/*",
        "application/json",
        "text/event-stream;q=0.5, */*",
        "text/event-stream;q=0",
    ] {
        let page = answer(&app, asking("GET", "/notes", accept, READER)).await;

        assert_eq!(page.status(), StatusCode::OK, "{accept}");
        assert_eq!(
            header_of(&page, "content-type"),
            "application/json",
            "{accept}"
        );
    }

    let _all = opened(&app, "/notes", READER, 6).await;
}

#[tokio::test]
async fn refuses_what_a_list_refuses_in_the_lists_own_words() {
    let Served { app, kept, .. } = served();

    // Nobody, and somebody without the role: the answer a page would be.
    for (caller, status) in [
        (None, StatusCode::UNAUTHORIZED),
        (Some(("ann", "writer")), StatusCode::FORBIDDEN),
    ] {
        let followed = answer(&app, following("/notes", caller)).await;
        let listed = answer(&app, asking("GET", "/notes", "application/json", caller)).await;

        assert_eq!(followed.status(), status);
        assert_eq!(
            header_of(&followed, "www-authenticate"),
            header_of(&listed, "www-authenticate")
        );
        assert_eq!(header_of(&followed, "content-type"), "application/json");
        assert_eq!(json_of(followed).await, json_of(listed).await);
        assert_eq!(
            kept.said().last(),
            Some(&(AuditOperation::List, status.as_u16(), None))
        );
    }

    // What says which page of a list, or in what order: this is no page of it.
    for name in ["sort", "offset", "limit"] {
        let refused = answer(&app, following(&format!("/notes?{name}=1"), READER)).await;

        assert_eq!(refused.status(), StatusCode::UNPROCESSABLE_ENTITY, "{name}");

        let body = json_of(refused).await;
        let issues = body["issues"].as_array().unwrap();

        assert!(
            issues.iter().any(|issue| issue["path"] == name
                && issue["message"]
                    == "Cannot be given for a list that is followed, which is in the list's own order"),
            "{body}"
        );
    }

    // A parameter the list does not have, a value it cannot read and a place
    // that is none: refused as the page refuses them, issue for issue.
    for query in ["nonsense=1", "createdAt.from=yesterday", "after=zz"] {
        let path = format!("/notes?{query}");
        let followed = answer(&app, following(&path, READER)).await;
        let listed = answer(&app, asking("GET", &path, "application/json", READER)).await;

        assert_eq!(
            followed.status(),
            StatusCode::UNPROCESSABLE_ENTITY,
            "{query}"
        );
        assert_eq!(json_of(followed).await, json_of(listed).await, "{query}");
    }

    // None of them took a place.
    let _all = opened(&app, "/notes", READER, 6).await;
}

#[tokio::test]
async fn follows_only_what_the_list_is_narrowed_to() {
    let Served { app, .. } = served();
    let mut body = answer(&app, following("/notes?text.contains=hall", READER))
        .await
        .into_body();

    assert_eq!(chunk(&mut body).await, Some(Ok(OPEN.to_string())));

    note(&app, "in the yard").await;
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    note(&app, "in the hall").await;

    let next = chunk(&mut body).await.unwrap().unwrap();

    assert!(next.contains("in the hall"), "{next}");
    assert!(!next.contains("in the yard"), "{next}");
}

#[tokio::test]
async fn closes_in_order_when_the_process_is_about_to_stop() {
    let served = served();
    let mut body = waiting(&served).await;

    served.leave.send_replace(true);

    // In order: the body ends, with no error. And a connection opened after
    // that is told it is open and then closed the same way.
    assert_eq!(chunk(&mut body).await, None);

    let mut late = answer(&served.app, following("/notes", READER))
        .await
        .into_body();

    assert!(
        chunk(&mut late)
            .await
            .unwrap()
            .unwrap()
            .starts_with(": open\n\n")
    );
    assert_eq!(chunk(&mut late).await, None);
}

/// Fault: the life of a connection never ends (nothing is raced against the
/// turn but the process leaving).
#[tokio::test]
async fn closes_in_order_when_the_life_of_a_connection_is_over() {
    let served = served();
    let mut body = waiting(&served).await;

    assert!(chunk(&mut body).await.unwrap().unwrap().starts_with("id: "));
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    served.clock.end_lives();

    assert_eq!(chunk(&mut body).await, None);

    // Its place went with it.
    let _all = opened(&served.app, "/notes", READER, 6).await;
}

/// A database: at work on a statement from when it is sent until it is let
/// finish, whether or not whoever sent it still waits for the answer.
#[derive(Clone)]
struct AtWork {
    now: Arc<AtomicUsize>,
    most: Arc<AtomicUsize>,
    finish: watch::Sender<bool>,
}

impl AtWork {
    fn new() -> Self {
        Self {
            now: Arc::default(),
            most: Arc::default(),
            finish: watch::channel(false).0,
        }
    }

    /// Lets everything else run until `settled` holds. A count that never comes
    /// fails the test.
    async fn until(&self, settled: impl Fn(usize) -> bool) {
        tokio::time::timeout(Duration::from_secs(20), async {
            while !settled(self.now.load(Ordering::SeqCst)) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the statements at work, and not a wait for them");
    }
}

impl ReadingRepository for AtWork {
    async fn list(&self, _query: ReadingListQuery) -> Result<ReadingPage, ReadingStorageError> {
        Ok(ReadingPage {
            items: Vec::new(),
            total: 0,
            next: None,
        })
    }

    async fn follow(
        &self,
        _query: ReadingFollowQuery,
    ) -> Result<Vec<Reading>, ReadingStorageError> {
        let (now, most) = (self.now.clone(), self.most.clone());
        let mut finish = self.finish.subscribe();

        // A task of its own, as the work of a database is not this future's: it
        // goes on when the future is dropped.
        tokio::spawn(async move {
            most.fetch_max(now.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);

            let _ = finish.wait_for(|finish| *finish).await;

            now.fetch_sub(1, Ordering::SeqCst);
        })
        .await?;

        Ok(Vec::new())
    }
}

/// Requests to follow, each a task of its own that has yet to be answered.
fn asked(app: &Router, count: usize) -> Vec<tokio::task::JoinHandle<Response<Body>>> {
    (0..count)
        .map(|_| {
            let app = app.clone();

            tokio::spawn(async move { answer(&app, following("/", None)).await })
        })
        .collect()
}

/// Hangs up on requests that have not been answered.
async fn hung_up(requests: Vec<tokio::task::JoinHandle<Response<Body>>>) {
    for request in requests {
        request.abort();
        assert!(request.await.unwrap_err().is_cancelled());
    }
}

/// Fault: the gate's place is given up at a hang-up (the statement is not a
/// task of its own, and is dropped with whoever asked).
#[tokio::test]
async fn keeps_four_statements_in_flight_whoever_hangs_up() {
    let database = AtWork::new();
    let app = reading_routes(database.clone(), Kept::default(), Following::default());
    let first = asked(&app, 9);

    database.until(|now| now == 4).await;
    hung_up(first).await;

    // The four are still at work, and nobody waits for them. Nine more ask.
    let second = asked(&app, 9);

    for _ in 0..200 {
        tokio::task::yield_now().await;
    }

    assert_eq!(database.most.load(Ordering::SeqCst), 4);

    database.finish.send_replace(true);

    for request in second {
        assert_eq!(request.await.unwrap().status(), StatusCode::OK);
    }

    database.until(|now| now == 0).await;
    assert_eq!(database.most.load(Ordering::SeqCst), 4);
}

/// Fault: the one of `gives_up_a_place_when_whoever_held_it_hangs_up`.
#[tokio::test]
async fn holds_no_place_for_a_request_that_was_dropped_before_it_was_answered() {
    let database = AtWork::new();
    let app = reading_routes(database.clone(), Kept::default(), Following::default());
    // As many as may follow, none of them answered: four at work, and the rest
    // waiting for room.
    let unanswered = asked(&app, 200);

    database.until(|now| now == 4).await;
    assert_eq!(
        answer(&app, following("/", None)).await.status(),
        StatusCode::SERVICE_UNAVAILABLE
    );

    hung_up(unanswered).await;
    database.finish.send_replace(true);

    let _all = opened(&app, "/", None, 200).await;

    assert_eq!(
        answer(&app, following("/", None)).await.status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
}

/// The notes and the readings as two sets of routes over one `Following`, as an
/// app mounts them: one gate for both. The notes are in memory. The readings
/// are a database that stays at work on a statement until it is let finish, so
/// four who ask for them hold every place at the gate.
struct Shared {
    notes: Router,
    readings: Router,
    database: AtWork,
    clock: Told,
    callers: Callers,
    kept: Kept,
}

fn shared() -> Shared {
    let clock = Told::new();
    let callers = Callers::default();
    let kept = Kept::default();
    let database = AtWork::new();
    let following = Following::default().timed_by(clock.clone());

    Shared {
        notes: note_routes(
            MemoryNoteRepository::new(),
            kept.clone(),
            callers.clone(),
            following.clone(),
        ),
        readings: reading_routes(database.clone(), Kept::default(), following),
        database,
        clock,
        callers,
        kept,
    }
}

/// Fault: a turn does not ask again once its records have come (what the look
/// was made on is taken to hold still).
///
/// A turn asks who is calling, and then waits for room at the gate for as long
/// as the process is busy. What its statement then finds was once sent on the
/// word of that first answer, however old.
#[tokio::test]
async fn sends_nothing_to_whoever_may_no_longer_by_the_time_the_records_have_come() {
    let shared = shared();
    let mut body = answer(&shared.notes, following("/", READER))
        .await
        .into_body();

    assert_eq!(chunk(&mut body).await, Some(Ok(OPEN.to_string())));

    // Every place at the gate is taken, by statements of another list.
    let others = asked(&shared.readings, 4);

    shared.database.until(|now| now == 4).await;

    // Her turn comes: she is asked who she is, may list, and waits for room.
    let reader = tokio::spawn(async move { chunk(&mut body).await });

    shared.callers.asked_again().await;

    // While she waits her token expires, and after that a note is written.
    shared.callers.becomes("ann", Caller::Anonymous);
    note_at(&shared.notes, "/", "written after her token expired").await;

    // Room at last. Her statement is asked, and finds the note.
    shared.database.finish.send_replace(true);

    // Closed in order and without a word: the note is not sent, and is not put
    // on record as sent.
    assert_eq!(reader.await.unwrap(), None);
    assert!(
        !shared
            .kept
            .said()
            .contains(&(AuditOperation::List, 200, Some(1)))
    );

    for other in others {
        assert_eq!(other.await.unwrap().status(), StatusCode::OK);
    }
}

/// Fault: the first statement's records are sent on the word of who was
/// calling before it was asked (`follow` does not ask again).
#[tokio::test]
async fn says_only_that_the_list_is_open_to_whoever_may_no_longer_by_the_time_its_first_records_have_come()
 {
    let shared = shared();

    note_at(&shared.notes, "/", "there from the start").await;

    let others = asked(&shared.readings, 4);

    shared.database.until(|now| now == 4).await;

    // She asks to follow: she is asked who she is, may list, takes a place, and
    // her first statement waits for room.
    let notes = shared.notes.clone();
    let request = tokio::spawn(async move { answer(&notes, following("/", READER)).await });

    shared.callers.asked_again().await;

    // While it waits she loses the role.
    shared.callers.becomes("ann", known("ann", "writer"));
    shared.database.finish.send_replace(true);

    // Told that the list is open and nothing of it, and closed in order.
    let response = request.await.unwrap();

    assert_eq!(response.status(), StatusCode::OK);

    let mut body = response.into_body();

    assert_eq!(chunk(&mut body).await, Some(Ok(": open\n\n".to_string())));
    assert_eq!(chunk(&mut body).await, None);
    // On record as a list of no records, and not as the one that was there.
    assert_eq!(
        shared.kept.said().last(),
        Some(&(AuditOperation::List, 200, Some(0)))
    );
    // Told why when she asks again, and her place went with the connection.
    assert_eq!(
        answer(&shared.notes, following("/", READER)).await.status(),
        StatusCode::FORBIDDEN
    );
    shared.callers.becomes("ann", known("ann", "reader"));

    let _all = opened(&shared.notes, "/", READER, 6).await;

    for other in others {
        assert_eq!(other.await.unwrap().status(), StatusCode::OK);
    }
}

/// Fault: nothing ends what a connection holds but being read (the turns are
/// not taken away when its life is over).
///
/// A reader that stops reading is not asked for a chunk, so the life that
/// closes a connection that is read never comes round. The connection held its
/// place, what it remembered and the request's headers for as long as the
/// socket stayed open.
#[tokio::test]
async fn gives_up_what_a_connection_holds_at_the_end_of_its_life_though_nobody_reads_it() {
    let served = served();
    // Each connection holds how to find out who is calling, and so a handle on
    // who is who: how many there are says how many connections hold anything.
    let holding = || Arc::strong_count(&served.callers.by_now);
    let before = holding();
    // Never read from.
    let mut stalled = opened(&served.app, "/notes", READER, 6).await;

    assert_eq!(holding(), before + 6);
    assert_eq!(
        answer(&served.app, following("/notes", READER))
            .await
            .status(),
        StatusCode::TOO_MANY_REQUESTS
    );

    // Their lives are over. The clock has not moved, so no place is free for
    // having lapsed: what held each is gone.
    served.clock.outlive();
    settled(|| holding() == before).await;

    let _again = opened(&served.app, "/notes", READER, 6).await;

    // What had been taken to send is still there for a reader who comes back,
    // and after it the list is closed in order.
    let mut late = stalled.pop().unwrap();

    assert_eq!(chunk(&mut late).await, Some(Ok(OPEN.to_string())));
    assert_eq!(chunk(&mut late).await, None);
}

/// Fault: whoever waits for a chunk is not told that the life is over (the
/// turns are taken away and nobody is woken).
#[tokio::test]
async fn closes_a_connection_that_waits_for_its_turn_at_the_end_of_its_life() {
    let shared = shared();
    let mut body = answer(&shared.notes, following("/", READER))
        .await
        .into_body();

    assert_eq!(chunk(&mut body).await, Some(Ok(OPEN.to_string())));

    // Her turn waits for room at the gate, which there is none of.
    let others = asked(&shared.readings, 4);

    shared.database.until(|now| now == 4).await;

    let reader = tokio::spawn(async move { chunk(&mut body).await });

    shared.callers.asked_again().await;
    shared.clock.outlive();

    // Told, and not left to wait for a chunk that nothing is there to make.
    let closed = tokio::time::timeout(Duration::from_secs(10), reader)
        .await
        .expect("whoever waits for a chunk to be told that there will be none");

    assert_eq!(closed.unwrap(), None);

    hung_up(others).await;
    shared.database.finish.send_replace(true);
}

/// A moment for records a test stamps itself, and the clock to begin a second
/// after it.
const MADE: &str = "2026-01-05T12:00:00.000Z";
const AFTER_MADE: f64 = 1_767_614_401_000.0;

/// A database that holds so many readings, all made at one moment, as a file
/// of them is. None is settled until the clock has moved on, so whoever
/// follows remembers each one it was sent.
#[derive(Clone)]
struct Burst {
    count: i64,
}

impl ReadingRepository for Burst {
    async fn list(&self, _query: ReadingListQuery) -> Result<ReadingPage, ReadingStorageError> {
        Ok(ReadingPage {
            items: Vec::new(),
            total: 0,
            next: None,
        })
    }

    async fn follow(&self, query: ReadingFollowQuery) -> Result<Vec<Reading>, ReadingStorageError> {
        // In the list's own order: by the moment, which they share, and then by
        // the number. A place before that moment is before them all.
        let from = match &query.after {
            Some(place) if place.held["createdAt"].as_str().unwrap() >= MADE => place.key,
            _ => 0,
        };

        Ok((from + 1..=self.count)
            .take(query.limit)
            .map(|number| Reading {
                number,
                created_at: MADE.to_string(),
                celsius: None,
            })
            .collect())
    }
}

/// The numbers of the readings in a chunk, in the order they were sent.
fn numbers_in(text: &str) -> Vec<i64> {
    text.lines()
        .filter_map(|line| line.strip_prefix("data: {\"number\""))
        .map(|rest| {
            serde_json::from_str::<Value>(&format!("{{\"number\"{rest}")).unwrap()["number"]
                .as_i64()
                .unwrap()
        })
        .collect()
}

/// Reads on until a turn has nothing in it, which is a connection that rests,
/// and says how many readings came before that.
async fn read_to_a_rest(body: &mut Body) -> usize {
    let mut sent = 0;

    loop {
        let numbers = numbers_in(&chunk(body).await.unwrap().unwrap());

        if numbers.is_empty() {
            return sent;
        }

        sent += numbers.len();
    }
}

/// Fault: a connection remembers as many as it would with the process to
/// itself (how much room there is, is not looked at). And: what a connection
/// remembers is counted when it opens and never again.
///
/// One connection remembers up to 10,000 of the records it sent, and 200 may
/// follow each list. With no number for the process, followers who need no
/// sign-in and one file of records held more than its container is given.
///
/// The readings ask nobody who they are, so these four have no name, and half
/// of the room is all they have between them.
#[tokio::test]
async fn remembers_no_more_between_all_who_follow_than_the_process_has_room_for() {
    const ROOM: usize = 2_000;
    const MANY: usize = 3_000;
    const FOLLOWERS: usize = 4;

    let app = reading_routes(
        Burst { count: MANY as i64 },
        Kept::default(),
        Following::default()
            .remembering(ROOM)
            .timed_by(Told::at(AFTER_MADE)),
    );
    let mut bodies = opened(&app, "/", None, FOLLOWERS).await;
    let mut heard = vec![Vec::new(); FOLLOWERS];
    // How many each had been sent when a turn first had nothing in it. They are
    // of one moment and none has grown old, so that is how many it remembers.
    let mut before_resting = vec![None; FOLLOWERS];
    let mut current = [0; FOLLOWERS];

    // A chunk each, round after round, as followers of one list read.
    for _ in 0..200 {
        for (at, body) in bodies.iter_mut().enumerate() {
            let text = chunk(body).await.unwrap().unwrap();
            let numbers = numbers_in(&text);

            if numbers.is_empty() && before_resting[at].is_none() {
                before_resting[at] = Some(heard[at].len());
            }

            heard[at].extend(numbers);
            current[at] += text.matches("event: current").count();
        }

        if current.iter().all(|times| *times == 1) {
            break;
        }
    }

    let remembered: Vec<usize> = before_resting.into_iter().flatten().collect();

    // Each of them rested with the burst unfinished, and each had room for a
    // page at the least.
    assert_eq!(remembered.len(), FOLLOWERS);
    assert!(
        remembered.iter().all(|count| (PAGE..MANY).contains(count)),
        "{remembered:?}"
    );
    // Between them, the half of the room that followers with no name have, and
    // no more than two pages each past it: the one that found the room gone, and
    // the one before it.
    assert!(
        remembered.iter().sum::<usize>() <= ROOM / 2 + 2 * PAGE * FOLLOWERS,
        "{remembered:?}"
    );
    // And nothing was missed for it, or sent twice.
    for one in heard {
        assert_eq!(one, (1..=MANY as i64).collect::<Vec<_>>());
    }
}

/// Fault: what a connection remembered is not given back when it is dropped
/// (its `Drop` gives up its place and nothing else).
#[tokio::test]
async fn has_room_again_for_what_a_connection_remembered_once_it_has_hung_up() {
    // What followers with no name have between them, which these are: half of
    // what the process is given.
    const ROOM: usize = 1_000;

    let app = reading_routes(
        Burst { count: 3_000 },
        Kept::default(),
        Following::default()
            .remembering(2 * ROOM)
            .timed_by(Told::at(AFTER_MADE)),
    );
    // Four read until each rests: between them they remember all there is room
    // for.
    let mut bodies = opened(&app, "/", None, 4).await;

    for body in &mut bodies {
        read_to_a_rest(body).await;
    }

    // So a fifth has room for its page and no more, and rests at once.
    let mut late = opened(&app, "/", None, 1).await;

    assert!(read_to_a_rest(&mut late[0]).await <= 2 * PAGE);

    // All of them hang up, and the room is there again.
    drop(bodies);
    drop(late);

    let mut alone = opened(&app, "/", None, 1).await;

    assert!(read_to_a_rest(&mut alone[0]).await >= ROOM);
}

/// The same burst as notes, which a caller has to be a reader to follow. Their
/// keys are text, written so that they sort as they are numbered.
impl NoteRepository for Burst {
    async fn list(&self, _query: NoteListQuery) -> Result<NotePage, NoteStorageError> {
        Ok(NotePage {
            items: Vec::new(),
            total: 0,
            next: None,
        })
    }

    async fn follow(&self, query: NoteFollowQuery) -> Result<Vec<Note>, NoteStorageError> {
        let from = match &query.after {
            Some(place) if place.held["createdAt"].as_str().unwrap() >= MADE => {
                place.key.parse::<i64>().unwrap()
            }
            _ => 0,
        };

        Ok((from + 1..=self.count)
            .take(query.limit)
            .map(|number| Note {
                id: format!("{number:08}"),
                text: "One of many".to_string(),
                room: None,
                created_at: MADE.to_string(),
            })
            .collect())
    }

    async fn create(&self, _input: NoteInput) -> Result<NoteCreated, NoteStorageError> {
        Err("nothing is made here".into())
    }

    async fn create_all(&self, _inputs: Vec<NoteInput>) -> Result<usize, NoteStorageError> {
        Err("nothing is made here".into())
    }
}

/// Fault: a connection of somebody's is counted with those that are nobody's
/// (the place of a list that asks who is calling says `named: false`). And:
/// followers with no name may hold all the room that is free, not half of it.
/// And: what they hold is counted against the others in full, so that the two
/// pages each of them may go past its room come out of the other half.
///
/// A review filled the room from a list anybody may follow, with connections
/// that read a little and stopped. Nothing ends such a connection before its
/// life does, so each kept what it held, and whoever followed a list that asks
/// for a sign-in was sent a page or two each half minute. The numbers each is
/// sent before it rests are the ones the TypeScript handlers give
/// (laws/following.test.ts), which holds the two to one arithmetic.
#[tokio::test]
async fn keeps_room_for_whoever_has_a_name_from_followers_who_have_none() {
    const ROOM: usize = 4_000;
    const NAMELESS: usize = 20;
    const HERS: usize = 1_500;

    // One room for both lists, as an app hands every resource the same one.
    let following = Following::default()
        .remembering(ROOM)
        .timed_by(Told::at(AFTER_MADE));
    let open = reading_routes(Burst { count: 9_000 }, Kept::default(), following.clone());
    let guarded = note_routes(
        Burst { count: HERS as i64 },
        Kept::default(),
        Callers::default(),
        following,
    );
    // Twenty with no name follow the open list, one after another, and each
    // stops reading where it first rests. Nobody reads them again, so they keep
    // what they hold.
    let mut bodies = Vec::new();
    let mut rested = Vec::new();

    for _ in 0..NAMELESS {
        let mut body = opened(&open, "/", None, 1).await.remove(0);

        rested.push(read_to_a_rest(&mut body).await);
        bodies.push(body);
    }

    // The first had half the room and the page that took it past that. Each of
    // the others had a page, and the one that found the room gone: 9,800 between
    // them, which is more than twice what the process has room for in all.
    assert_eq!(rested[0], ROOM / 2 + PAGE);
    assert_eq!(rested[1..], [2 * PAGE; NAMELESS - 1]);

    // A reader follows the notes. The half that is hers to share with others who
    // have a name is all there, whatever those twenty went past theirs by: she
    // is sent every note before a turn of hers comes with nothing in it.
    let mut ann = opened(&guarded, "/", READER, 1).await;
    let mut sent = 0;

    loop {
        let text = chunk(&mut ann[0]).await.unwrap().unwrap();
        let notes = text.matches("data: {\"id\"").count();

        sent += notes;

        if notes == 0 || text.contains("event: current") {
            break;
        }
    }

    assert_eq!(sent, HERS);
}

// ---- What was changed ---------------------------------------------------------
//
// The drafts say when they were last changed, so whoever follows them can ask to
// be told of that too (`changes=true`). A change is found by a second statement,
// so each question asked of a new record has to be asked of it as well. The bytes
// and their order are held by the stories, as above.

/// Lets the system's clock move on, which stamps the records: one that is
/// changed in the millisecond it was made in says it was not changed.
async fn a_moment_later() {
    let read = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |since| since.as_millis())
    };
    let before = read();

    settled(|| read() > before).await;
}

/// Writes a draft, and says which it is.
async fn draft(app: &Router, method: &str, path: &str, body: Value) -> String {
    let written = answer(
        app,
        Request::builder()
            .method(method)
            .uri(path)
            .header("content-type", "application/json")
            .header("x-caller", "wren")
            .body(Body::from(body.to_string()))
            .unwrap(),
    )
    .await;

    assert!(written.status().is_success(), "{}", written.status());

    json_of(written).await["id"].as_str().unwrap().to_string()
}

/// A connection that asked for changes and is current, with a draft that was
/// changed since: its next turn would say so.
async fn changed(app: &Router, at: &str) -> Body {
    let id = draft(app, "POST", at, json!({ "text": "at first" })).await;
    let mut body = answer(app, following(&format!("{at}?changes=true"), READER))
        .await
        .into_body();
    let first = chunk(&mut body).await.unwrap().unwrap();

    assert!(first.contains("\"text\":\"at first\""), "{first}");
    assert!(first.ends_with("event: current\ndata: {}\n\n"), "{first}");
    a_moment_later().await;
    draft(
        app,
        "PATCH",
        &format!("{}/{id}", at.trim_end_matches('/')),
        json!({ "text": "by now" }),
    )
    .await;

    body
}

/// Faults: a change is never told, a creation is told a second time as one, and
/// what was changed is not counted among what is put on record.
#[tokio::test]
async fn tells_what_was_changed_once_and_puts_it_on_record() {
    let Served { app, kept, .. } = served();
    let mut body = changed(&app, "/drafts").await;
    let told = chunk(&mut body).await.unwrap().unwrap();

    assert!(told.starts_with("event: changed\nid: "), "{told}");
    assert!(told.contains("\"text\":\"by now\""), "{told}");
    assert_eq!(told.matches("\n\n").count(), 1, "{told}");
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    // Made while the list is followed: new, and not changed as well.
    draft(&app, "POST", "/drafts", json!({ "text": "another" })).await;

    let new = chunk(&mut body).await.unwrap().unwrap();

    assert!(new.starts_with("id: "), "{new}");
    assert_eq!(new.matches("\n\n").count(), 1, "{new}");
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));

    let lists: Vec<_> = kept
        .said()
        .into_iter()
        .filter(|(operation, _, _)| *operation == AuditOperation::List)
        .collect();

    assert_eq!(lists, vec![(AuditOperation::List, 200, Some(1)); 3]);
}

/// Fault: whoever follows is told of changes whether or not they asked, which a
/// client of 0.7.0 did not.
#[tokio::test]
async fn tells_no_change_to_whoever_did_not_ask() {
    let Served { app, .. } = served();
    let id = draft(&app, "POST", "/drafts", json!({ "text": "at first" })).await;
    let mut body = answer(&app, following("/drafts", READER)).await.into_body();
    let first = chunk(&mut body).await.unwrap().unwrap();

    // Nor is a place of theirs one in two orders: a page would not know it.
    assert!(
        !first
            .lines()
            .any(|line| line.starts_with("id: ") && line.contains('.')),
        "{first}"
    );
    a_moment_later().await;
    draft(
        &app,
        "PATCH",
        &format!("/drafts/{id}"),
        json!({ "text": "by now" }),
    )
    .await;
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
}

/// Faults: a turn does not ask again whether the caller may list, nor who the
/// caller is. Either tells of a change to somebody who may no longer be told.
#[tokio::test]
async fn tells_no_change_to_whoever_may_no_longer_be_told() {
    for by_now in [
        known("ann", "writer"),
        known("bob", "reader"),
        Caller::Anonymous,
    ] {
        let served = served();
        let mut body = changed(&served.app, "/drafts").await;

        served.callers.becomes("ann", by_now);
        assert_eq!(chunk(&mut body).await, None);
        assert_eq!(
            served
                .kept
                .said()
                .iter()
                .filter(|(operation, _, _)| *operation == AuditOperation::List)
                .count(),
            1
        );
    }
}

/// Fault: a turn tells what it found on the word of who was calling before it
/// looked.
#[tokio::test]
async fn tells_no_change_to_whoever_may_no_longer_by_the_time_it_has_come() {
    let clock = Told::new();
    let callers = Callers::default();
    let kept = Kept::default();
    let database = AtWork::new();
    let gate = Following::default().timed_by(clock.clone());
    let drafts = draft_routes(
        MemoryDraftRepository::new(),
        kept.clone(),
        callers.clone(),
        gate.clone(),
    );
    let readings = reading_routes(database.clone(), Kept::default(), gate);
    let mut body = changed(&drafts, "/").await;

    // Every place at the gate is taken when her turn comes.
    let others = asked(&readings, 4);

    database.until(|now| now == 4).await;

    let reader = tokio::spawn(async move { chunk(&mut body).await });

    callers.asked_again().await;
    callers.becomes("ann", Caller::Anonymous);
    database.finish.send_replace(true);
    assert_eq!(reader.await.unwrap(), None);
    assert_eq!(
        kept.said()
            .iter()
            .filter(|(operation, _, _)| *operation == AuditOperation::List)
            .count(),
        1
    );

    for other in others {
        assert_eq!(other.await.unwrap().status(), StatusCode::OK);
    }
}

/// Fault: what is asked of the changes leaves out what the list is narrowed to.
///
/// Begun at a moment after the one in the yard was made. A draft that is newer than
/// where a connection begins is left to the statement of what is new to tell of, so its
/// change would not be told whatever the other statement asked.
#[tokio::test]
async fn tells_only_the_changes_of_what_the_list_is_narrowed_to() {
    let Served { app, .. } = served();
    let yard = draft(
        &app,
        "POST",
        "/drafts",
        json!({ "text": "a", "room": "yard" }),
    )
    .await;

    a_moment_later().await;

    let hall = draft(
        &app,
        "POST",
        "/drafts",
        json!({ "text": "b", "room": "hall" }),
    )
    .await;
    let page = json_of(
        answer(
            &app,
            asking("GET", "/drafts?room=hall", "application/json", READER),
        )
        .await,
    )
    .await;
    let since = page["items"][0]["createdAt"].as_str().unwrap();
    let mut body = answer(
        &app,
        following(&format!("/drafts?room=hall&changes={since}"), READER),
    )
    .await
    .into_body();

    assert!(chunk(&mut body).await.unwrap().unwrap().contains(&hall));
    a_moment_later().await;
    draft(
        &app,
        "PATCH",
        &format!("/drafts/{yard}"),
        json!({ "text": "c" }),
    )
    .await;
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
    draft(
        &app,
        "PATCH",
        &format!("/drafts/{hall}"),
        json!({ "text": "d" }),
    )
    .await;

    let told = chunk(&mut body).await.unwrap().unwrap();

    assert!(told.contains(&hall) && !told.contains(&yard), "{told}");
}

/// The drafts, with every one of them deleted at the worst moment: once a
/// statement has found one as new, and just before what was changed is asked
/// for. It writes down each as it comes, and is the record as well, so that the
/// entries stand among them.
#[derive(Clone, Default)]
struct Deleted {
    drafts: Arc<MemoryDraftRepository>,
    gone: Arc<AtomicBool>,
    log: Arc<Mutex<Vec<String>>>,
}

impl Deleted {
    fn says(&self, what: &str) {
        self.log.lock().unwrap().push(what.to_string());
    }

    fn said(&self) -> Vec<String> {
        self.log.lock().unwrap().clone()
    }
}

impl DraftRepository for Deleted {
    async fn list(&self, query: DraftListQuery) -> Result<DraftPage, DraftStorageError> {
        self.drafts.list(query).await
    }

    async fn follow(&self, query: DraftFollowQuery) -> Result<Vec<Draft>, DraftStorageError> {
        if self.gone.load(Ordering::SeqCst) {
            return Ok(Vec::new());
        }

        let found = self.drafts.follow(query).await?;

        if !found.is_empty() {
            self.says("found a new record");
        }

        Ok(found)
    }

    async fn changed(&self, query: DraftFollowQuery) -> Result<Vec<Draft>, DraftStorageError> {
        if self.said().is_empty() {
            return self.drafts.changed(query).await;
        }

        if !self.gone.swap(true, Ordering::SeqCst) {
            self.says("asked for changes");
        }

        Ok(Vec::new())
    }

    async fn create(&self, input: DraftInput) -> Result<DraftCreated, DraftStorageError> {
        self.drafts.create(input).await
    }

    async fn create_all(&self, inputs: Vec<DraftInput>) -> Result<usize, DraftStorageError> {
        self.drafts.create_all(inputs).await
    }

    async fn update(
        &self,
        key: DraftKey,
        input: DraftInput,
    ) -> Result<Option<Draft>, DraftStorageError> {
        self.drafts.update(key, input).await
    }

    async fn revise<E: Send, F: Fn(&Draft) -> Result<DraftInput, E> + Send>(
        &self,
        key: DraftKey,
        change: F,
    ) -> Result<DraftRevised<E>, DraftStorageError> {
        self.drafts.revise(key, change).await
    }
}

impl Audit for Deleted {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        if let (AuditOperation::List, Some(1..)) = (entry.operation, entry.returned) {
            self.says("kept");
        }

        Ok(())
    }
}

/// Fault: a turn that found something new asks for what was changed before it
/// sends it. That second statement waits at the gate for as long as the process
/// is busy, and what the first one found would be sent after it, though it was
/// deleted by then.
#[tokio::test]
async fn has_sent_a_new_record_before_it_asks_for_what_was_changed() {
    let deleted = Deleted::default();
    let app = draft_routes(
        deleted.clone(),
        deleted.clone(),
        Callers::default(),
        Following::default().timed_by(Told::new()),
    );
    let mut body = answer(&app, following("/?changes=true", READER))
        .await
        .into_body();
    let first = chunk(&mut body).await.unwrap().unwrap();

    assert!(first.ends_with("event: current\ndata: {}\n\n"), "{first}");
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
    draft(&app, "POST", "/", json!({ "text": "another" })).await;

    let new = chunk(&mut body).await.unwrap().unwrap();

    assert!(new.contains("\"text\":\"another\""), "{new}");
    assert_eq!(deleted.said(), ["found a new record", "kept"]);

    // The reading of what was changed is next, and neither has it any more.
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
    assert_eq!(
        deleted.said(),
        ["found a new record", "kept", "asked for changes"]
    );
}

/// Fault: what is new and what was changed are put on record as one entry, or
/// both before either is sent.
#[tokio::test]
async fn puts_what_is_new_and_what_was_changed_on_record_each_before_its_own_is_sent() {
    let Served { app, kept, .. } = served();
    let one = draft(&app, "POST", "/drafts", json!({ "text": "one" })).await;
    let two = draft(&app, "POST", "/drafts", json!({ "text": "two" })).await;
    let mut body = answer(&app, following("/drafts?changes=true", READER))
        .await
        .into_body();
    let lists = || -> Vec<_> {
        kept.said()
            .into_iter()
            .filter(|(operation, _, _)| *operation == AuditOperation::List)
            .map(|(_, _, returned)| returned)
            .collect()
    };

    chunk(&mut body).await.unwrap().unwrap();
    assert_eq!(chunk(&mut body).await, Some(Ok(":\n\n".to_string())));
    a_moment_later().await;
    for id in [&one, &two] {
        draft(
            &app,
            "PATCH",
            &format!("/drafts/{id}"),
            json!({ "text": "by now" }),
        )
        .await;
    }
    draft(&app, "POST", "/drafts", json!({ "text": "three" })).await;

    let new = chunk(&mut body).await.unwrap().unwrap();

    assert!(
        new.contains("\"text\":\"three\"") && !new.contains("event: changed"),
        "{new}"
    );
    assert_eq!(lists(), [Some(2), Some(1)]);

    let told = chunk(&mut body).await.unwrap().unwrap();

    assert_eq!(told.matches("event: changed").count(), 2, "{told}");
    assert_eq!(lists(), [Some(2), Some(1), Some(2)]);
}
