// Not generated. What GraphQL on Rust promises of a caller and of the record
// that no answer over HTTP shows: how often it is asked who is calling, what is
// asked of storage for somebody who may not be answered, when an entry is
// written, and what comes of one that cannot be. And what it promises of a
// mutation: what is made before what, and what is not made after a failure. What
// it answers each caller, what it stores, and what each entry says, is held to
// the TypeScript service by the specs (spec/graphql-callers.test.ts,
// spec/graphql-writes.test.ts).
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test.

use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

use axum::body::{Body, Bytes, to_bytes};
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use golden_rust::guarded::app::{
    Audit, AuditEntry, AuditError, Caller, Identify, IdentifyError, memory_repositories,
};
use golden_rust::guarded::graphql::graph::{MAX_DOCUMENT, MAX_GIVEN, Repositories, create_graph};
use golden_rust::guarded::graphql::routes::graph_routes;
use golden_rust::guarded::resources::badges::repository::{BadgeRepository, MemoryBadgeRepository};
use golden_rust::guarded::resources::teams::model::{Team, TeamInput, TeamKey};
use golden_rust::guarded::resources::teams::repository::{
    MemoryTeamRepository, TeamCreated, TeamListQuery, TeamPage, TeamRemoved, TeamRepository,
    TeamRevised, TeamStorageError,
};
use serde_json::{Value, json};
use tower::ServiceExt;

/// What happened, a word each, in the order it did: storage asked, storage
/// answering, an entry written.
type Seen = Arc<Mutex<Vec<String>>>;

fn seen(all: &Seen) -> Vec<String> {
    all.lock().expect("a lock").clone()
}

/// The teams, with what is asked of them written down, and each a failure once
/// they have answered as often as told.
#[derive(Clone)]
struct Watched {
    held: MemoryTeamRepository,
    seen: Seen,
    answers: usize,
}

impl Watched {
    async fn asked<T>(
        &self,
        what: &str,
        answer: impl Future<Output = Result<T, TeamStorageError>>,
    ) -> Result<T, TeamStorageError> {
        let before = {
            let mut seen = self.seen.lock().expect("a lock");
            let before = seen.iter().filter(|one| one.ends_with("done")).count();

            seen.push(what.to_string());
            before
        };
        // Gives way, so that anything asked for beside this would be begun
        // before this is done.
        tokio::task::yield_now().await;

        let answer = if before >= self.answers {
            Err("connection refused for app_user".into())
        } else {
            answer.await
        };

        self.seen
            .lock()
            .expect("a lock")
            .push(format!("{what} done"));
        answer
    }
}

impl TeamRepository for Watched {
    async fn list(&self, query: TeamListQuery) -> Result<TeamPage, TeamStorageError> {
        self.asked("list", self.held.list(query)).await
    }

    async fn read(&self, key: TeamKey) -> Result<Option<Team>, TeamStorageError> {
        self.asked("read", self.held.read(key)).await
    }

    async fn create(&self, input: TeamInput) -> Result<TeamCreated, TeamStorageError> {
        self.asked("create", self.held.create(input)).await
    }

    async fn create_all(&self, _: Vec<TeamInput>) -> Result<usize, TeamStorageError> {
        unimplemented!("nothing here takes a file")
    }

    async fn update(
        &self,
        key: TeamKey,
        input: TeamInput,
    ) -> Result<Option<Team>, TeamStorageError> {
        self.asked("update", self.held.update(key, input)).await
    }

    async fn revise<E: Send, F: Fn(&Team) -> Result<TeamInput, E> + Send>(
        &self,
        key: TeamKey,
        change: F,
    ) -> Result<TeamRevised<E>, TeamStorageError> {
        self.asked("revise", self.held.revise(key, change)).await
    }

    async fn remove<E: Send>(&self, key: TeamKey) -> Result<TeamRemoved<E>, TeamStorageError> {
        self.asked("remove", self.held.remove(key)).await
    }

    async fn remove_if<E: Send, F: Fn(&Team) -> Result<(), E> + Send>(
        &self,
        key: TeamKey,
        parting: F,
    ) -> Result<TeamRemoved<E>, TeamStorageError> {
        self.asked("remove", self.held.remove_if(key, parting))
            .await
    }
}

/// Somewhere to put entries: kept, written down as they come, and refused from
/// the one it is told on.
#[derive(Clone)]
struct Kept {
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    seen: Seen,
    full_after: usize,
}

impl Audit for Kept {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        // Gives way, so that an answer that did not wait for this would be out.
        tokio::task::yield_now().await;

        let mut entries = self.entries.lock().expect("a lock");

        if entries.len() >= self.full_after {
            return Err("no space left on audit-volume".into());
        }

        self.seen
            .lock()
            .expect("a lock")
            .push(format!("{:?} {}", entry.operation, entry.status));
        entries.push(entry);
        Ok(())
    }
}

/// Everybody is an auditor, or as many roles as told, and it is counted how
/// often that was asked.
#[derive(Clone)]
struct Always {
    roles: &'static [&'static str],
    asked: Arc<AtomicUsize>,
}

impl Identify for Always {
    async fn identify(
        &self,
        _: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        self.asked.fetch_add(1, Ordering::SeqCst);

        Ok(Caller::Identified {
            subject: "ada".to_string(),
            roles: self.roles.iter().map(|role| role.to_string()).collect(),
            issuer: None,
        })
    }
}

/// A service over one team, and all there is to see of it.
struct Service {
    routes: axum::Router,
    teams: MemoryTeamRepository,
    badges: MemoryBadgeRepository,
    team: String,
    asked: Arc<AtomicUsize>,
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    seen: Seen,
}

/// `answers` is how often the teams answer before they fail, and `full_after` how
/// many entries there is room for.
async fn service(roles: &'static [&'static str], answers: usize, full_after: usize) -> Service {
    let held = memory_repositories();
    let input = TeamInput {
        name: "Core".to_string(),
    };
    let TeamCreated::Created(team) = held.teams.create(input).await.expect("storage");
    let teams = held.teams.clone();
    let badges = held.badges.clone();
    let asked = Arc::new(AtomicUsize::new(0));
    let entries = Arc::new(Mutex::new(Vec::new()));
    let seen = Seen::default();
    let graph = create_graph(
        Repositories {
            teams: Watched {
                held: held.teams,
                seen: Arc::clone(&seen),
                answers,
            },
            badges: held.badges,
            desks: held.desks,
            members: held.members,
            orders: held.orders,
            products: held.products,
            oddities: held.oddities,
        },
        Kept {
            entries: Arc::clone(&entries),
            seen: Arc::clone(&seen),
            full_after,
        },
    );

    Service {
        routes: graph_routes(
            graph,
            Always {
                roles,
                asked: Arc::clone(&asked),
            },
        ),
        teams,
        badges,
        team: team.id,
        asked,
        entries,
        seen,
    }
}

impl Service {
    /// The names of the teams there are, asked of storage itself.
    async fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = self
            .teams
            .list(TeamListQuery {
                limit: 200,
                offset: 0,
                after: None,
                filter: Default::default(),
                contains: Default::default(),
                sort: None,
            })
            .await
            .expect("storage")
            .items
            .into_iter()
            .map(|team| team.name)
            .collect();

        names.sort();
        names
    }

    async fn badge(&self, code: &str) -> bool {
        self.badges
            .read(code.to_string())
            .await
            .expect("storage")
            .is_some()
    }

    async fn sent(&self, query: &str) -> Response {
        self.sent_with(query, json!({})).await
    }

    async fn sent_with(&self, query: &str, variables: Value) -> Response {
        self.sent_as(query, variables, Body::from).await
    }

    /// `body` makes the request's body of its text.
    async fn sent_as(
        &self,
        query: &str,
        variables: Value,
        body: impl FnOnce(String) -> Body,
    ) -> Response {
        let request = Request::post("/")
            .header(header::CONTENT_TYPE, "application/json")
            .body(body(
                json!({ "query": query.replace("<team>", &self.team), "variables": variables })
                    .to_string(),
            ))
            .expect("a request");

        self.routes
            .clone()
            .oneshot(request)
            .await
            .expect("an answer")
    }

    /// Each entry, as which resource, operation, key and status it says.
    fn recorded(&self) -> Vec<(String, u16)> {
        self.entries
            .lock()
            .expect("a lock")
            .iter()
            .map(|entry| {
                (
                    format!(
                        "{} {:?} {}",
                        entry.resource,
                        entry.operation,
                        entry.key.as_deref().unwrap_or("-")
                    ),
                    entry.status,
                )
            })
            .collect()
    }
}

/// Fails with the values inside a field's arguments left out of what a document is
/// counted as. The library holds an argument to its type once for every operation
/// that reaches it, and says one thing for each field an object in it lacks. A
/// fragment with two thousand empty objects in one argument, spread by three
/// hundred operations, is a million of those from a document of eight thousand
/// characters, for a caller nobody has asked the name of.
#[tokio::test]
async fn the_values_in_an_argument_are_counted_for_every_operation_that_reaches_them() {
    let letters: Vec<char> = ('a'..='z').collect();
    let named = |at: usize| format!("{}{}", letters[at / 26], letters[at % 26]);
    let operations: String = (0..280)
        .map(|at| format!("query {}{{...F}}", named(at)))
        .collect();
    let floods = [
        format!(
            "fragment F on Mutation{{createOrder(input:{{lines:[$x{}]}}){{id}}}}{operations}",
            "{}".repeat(1_950)
        ),
        // The same of directives there are none of, after a field and after a fragment.
        format!(
            "fragment F on Query{{__typename{}}}{operations}",
            "@a".repeat(1_950)
        ),
        format!(
            "fragment F on Query{{...G{}}}fragment G on Query{{__typename}}{operations}",
            "@a".repeat(1_900)
        ),
    ];
    let service = service(&["auditor", "clerk"], ALL, ALL).await;

    for text in floods {
        assert!(text.len() <= MAX_DOCUMENT, "{}", text.len());

        let request = Request::post("/")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "query": text, "operationName": "aa" }).to_string(),
            ))
            .expect("a request");
        let begun = std::time::Instant::now();
        let response = service
            .routes
            .clone()
            .oneshot(request)
            .await
            .expect("an answer");

        println!("answered after {:?}", begun.elapsed());
        assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);

        // Refused by the count, and so before the library was asked anything: a
        // document like this one is refused by the library too, after the work.
        let body = body_of(response).await;
        let said = body["errors"][0]["message"].as_str().unwrap_or_default();

        assert_eq!(
            said,
            format!(
                "query: Hands its fields and fragments more than {MAX_GIVEN} values and directives in all, counting each wherever a fragment is spread, counting the operations of the document that are not the one to run"
            ),
            "{body}"
        );
    }
    assert_eq!(seen(&service.seen), [""; 0]);
    assert_eq!(service.names().await, ["Core"]);

    // One write with as much in it as a document holds is still made: the count
    // is of what the document says, once, and not of what is stored.
    let lines = r#"{ sku: "ABC-1", quantity: 2 } "#.repeat(200);
    let answer = service
        .sent(&format!(
            r#"mutation {{ createTeam(input: {{ name: "Counted" }}) {{ id }} createOrder(input: {{ customer: {{ name: "Ada", email: "ada@example.com" }}, currency: EUR, placedAt: "2026-12-24T10:00:00Z", express: true, lines: [{lines}] }}) {{ lines {{ sku }} }} }}"#
        ))
        .await;

    assert_eq!(answer.status(), StatusCode::OK);

    let body = body_of(answer).await;

    assert_eq!(body["errors"], Value::Null, "{body}");
    assert_eq!(
        body["data"]["createOrder"]["lines"]
            .as_array()
            .map(Vec::len),
        Some(200),
        "{body}"
    );
    assert_eq!(service.names().await, ["Core", "Counted"]);
}

/// Fails with each write of a request handed a body's worth of its own: one
/// variable named by ten writes was ten bodies, each checked and answered for.
#[tokio::test]
async fn the_writes_of_a_request_are_handed_no_more_between_them_than_one_body_may_be() {
    let service = service(&["auditor", "clerk"], ALL, ALL).await;
    let writes: String = (0..10)
        .map(|at| format!("a{at}: createTeam(input: {{ name: $n }}) {{ id }} "))
        .collect();
    let answer = service
        .sent_with(
            &format!("mutation ($n: String!) {{ {writes} }}"),
            json!({ "n": "n".repeat(15_000) }),
        )
        .await;

    assert_eq!(answer.status(), StatusCode::OK);

    let statuses: Vec<u16> = service
        .recorded()
        .into_iter()
        .map(|(_, status)| status)
        .collect();

    // Six of them are ninety thousand characters, and a seventh is past a hundred.
    assert_eq!(statuses.len(), 10, "{statuses:?}");
    assert_eq!(
        statuses.iter().filter(|status| **status == 413).count(),
        4,
        "{statuses:?}"
    );
    assert_eq!(statuses[6..], [413; 4], "{statuses:?}");
}

/// Fails with a whole number past the ones a number holds exactly taken for a
/// key: it is read as the nearest there is, which is another record's.
#[tokio::test]
async fn a_number_too_long_to_be_read_as_itself_names_no_record() {
    let service = service(&["auditor", "clerk"], ALL, ALL).await;

    for code in ["9007199254740992", "9007199254740991"] {
        let made = service
            .sent(&format!(
                r#"mutation {{ createBadge(input: {{ code: "{code}" }}) {{ code }} }}"#
            ))
            .await;

        assert_eq!(made.status(), StatusCode::OK);
        assert!(service.badge(code).await, "{code}");
    }

    let remove = "mutation ($i: ID!) { deleteBadge(id: $i) }";
    let refused = service
        .sent_with(remove, json!({ "i": 9_007_199_254_740_993_u64 }))
        .await;

    assert_eq!(refused.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert!(service.badge("9007199254740992").await);

    // One that is read as itself is its digits, as it was before.
    let removed = service
        .sent_with(remove, json!({ "i": 9_007_199_254_740_991_u64 }))
        .await;

    assert_eq!(removed.status(), StatusCode::OK);
    assert!(!service.badge("9007199254740991").await);
    assert!(service.badge("9007199254740992").await);
}

async fn body_of(response: Response) -> Value {
    let bytes = to_bytes(response.into_body(), 100_000)
        .await
        .expect("a body");

    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

const ALL: usize = usize::MAX;

/// Fails with the caller asked for by each field that needs one, with nobody
/// asked for a request that is refused, and with the caller asked for by a
/// request that reaches nothing that asks.
#[tokio::test]
async fn it_is_asked_who_is_calling_once_for_a_request_and_only_where_something_asks() {
    let service = service(&["auditor", "clerk"], ALL, ALL).await;
    let expected = [
        (
            r#"{ a: team(id: "<team>") { name } b: teams { total } desk(id: 7) { floor } members { items { team { name } mentor { name } } } }"#,
            StatusCode::OK,
            1,
        ),
        // A list that is open to anyone, of a resource that asks who they are: its
        // route asks too, and says on record who listed.
        ("{ members { total } }", StatusCode::OK, 1),
        ("{ members { items { team { name } } } }", StatusCode::OK, 1),
        ("{ teams { nobody } }", StatusCode::UNPROCESSABLE_ENTITY, 1),
        // Only past where the count of what it comes to stops: at 10,000 fields,
        // which fifty of two hundred records are.
        (
            &format!(
                "{{ badges(limit: 200) {{ items {{ {} }} }} teams {{ total }} }}",
                "code ".repeat(50)
            ),
            StatusCode::UNPROCESSABLE_ENTITY,
            1,
        ),
        (
            r#"{ badge(id: "B-1") { code } badges { total } }"#,
            StatusCode::OK,
            0,
        ),
        ("{ badges { nobody } }", StatusCode::UNPROCESSABLE_ENTITY, 0),
        ("{ __typename }", StatusCode::OK, 0),
        ("{ teams { total }", StatusCode::BAD_REQUEST, 0),
    ];

    for (query, status, times) in expected {
        service.asked.store(0, Ordering::SeqCst);

        assert_eq!(service.sent(query).await.status(), status, "{query}");
        assert_eq!(service.asked.load(Ordering::SeqCst), times, "{query}");
    }
}

/// Fails with a rule asked after the record is read, or not asked: storage is
/// then asked for somebody who is not to know what it says. And with a request
/// that is refused whole put to a handler to have it on record.
#[tokio::test]
async fn storage_is_asked_nothing_for_a_caller_who_is_refused_nor_for_a_query_that_is() {
    let signed_in = service(&[], ALL, ALL).await;
    let answer = signed_in
        .sent(
            r#"{ team(id: "<team>") { name } teams { total } l: teams(filter: { name: {} }) { total } }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::OK);
    assert_eq!(
        body_of(answer).await["data"],
        json!({ "team": null, "teams": null, "l": null })
    );
    // Each refused by its rule, the filter that narrows by nothing too.
    assert_eq!(seen(&signed_in.seen), ["Read 403", "List 403", "List 403"]);

    let both = service(&["auditor", "clerk"], ALL, ALL).await;
    let answer = both
        .sent(r#"{ team(id: "<team>") { nobody } teams { total } }"#)
        .await;

    assert_eq!(answer.status(), StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(seen(&both.seen), ["Read 422", "List 422"]);

    let answer = both.sent("{ teams(filter: { name: {} }) { total } }").await;

    assert_eq!(answer.status(), StatusCode::OK);
    assert_eq!(seen(&both.seen), ["Read 422", "List 422", "List 422"]);
}

/// Fails with an entry written before the answer is known, which can only say
/// what was hoped for, and with one written after the next thing is asked.
#[tokio::test]
async fn an_entry_is_written_once_what_it_says_is_known_and_before_anything_else_is_asked() {
    let service = service(&["auditor", "clerk"], ALL, ALL).await;
    let answer = service
        .sent(
            r#"{ team(id: "<team>") { name } gone: team(id: "00000000-0000-4000-8000-000000000001") { name } teams { total } }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::OK);
    assert_eq!(
        seen(&service.seen),
        [
            "read",
            "read done",
            "Read 200",
            "read",
            "read done",
            "Read 404",
            "list",
            "list done",
            "List 200"
        ]
    );
}

/// Fails with an entry that could not be written passed over: the request is
/// then answered with what is on record nowhere. Of what was read, and of what
/// was refused.
#[tokio::test]
async fn a_request_that_cannot_be_put_on_record_is_not_answered() {
    for (query, held) in [
        (r#"{ team(id: "<team>") { name } }"#, 0),
        (r#"{ team(id: "<team>") { name } teams { total } }"#, 1),
        ("{ teams { nobody } }", 0),
        ("{ teams { nobody } badges { total } }", 1),
    ] {
        let service = service(&["auditor", "clerk"], ALL, held).await;
        let answer = service.sent(query).await;

        assert_eq!(
            answer.status(),
            StatusCode::INTERNAL_SERVER_ERROR,
            "{query}"
        );
        assert!(answer.headers().contains_key("x-request-id"));
        assert_eq!(body_of(answer).await, Value::Null, "{query}");
        assert_eq!(service.recorded().len(), held, "{query}");
    }
}

/// Fails with a failure that is on record as nothing, and with what the request
/// wanted beside it left out: it asked for that too. Storage is asked once, since
/// one that does not answer is not asked again for each field, one by one.
#[tokio::test]
async fn a_failure_is_on_record_with_all_the_request_was_waiting_for_and_nothing_more_is_asked() {
    let service = service(&["auditor", "clerk"], 0, ALL).await;
    let answer = service
        .sent(
            r#"{ badge(id: "B-1") { code } teams { total } team(id: "nothing") { name } desk(id: 7) { floor } }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        service.recorded(),
        [
            ("badges Read B-1".to_string(), 404),
            ("teams List -".to_string(), 500),
            ("teams Read nothing".to_string(), 500),
            ("desks Read 7".to_string(), 500),
        ]
    );
    assert_eq!(
        seen(&service.seen)
            .iter()
            .filter(|what| what.ends_with("done"))
            .count(),
        1
    );

    let entries = service.entries.lock().expect("a lock");

    // All of one request, by whoever sent it, where the resource asks.
    assert!(
        entries
            .iter()
            .all(|entry| entry.arrived.request == entries[0].arrived.request)
    );
    assert_eq!(
        entries
            .iter()
            .map(|entry| entry.caller.is_some())
            .collect::<Vec<_>>(),
        [false, true, true, true]
    );
}

// ---- What a mutation promises ----------------------------------------------------

/// A body that arrives whole, with the time its request was given up just after:
/// it is read to its end, and any read after that fails as one past that time
/// does where a clock is put on a body (an `std::io::Error` of kind `TimedOut`).
struct UpOnceRead {
    text: Option<String>,
    ended: bool,
}

impl http_body::Body for UpOnceRead {
    type Data = Bytes;
    type Error = std::io::Error;

    fn poll_frame(
        mut self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<http_body::Frame<Bytes>, Self::Error>>> {
        Poll::Ready(match (self.text.take(), self.ended) {
            (Some(text), _) => Some(Ok(http_body::Frame::data(Bytes::from(text)))),
            (None, false) => {
                self.ended = true;
                None
            }
            (None, true) => Some(Err(std::io::Error::new(
                std::io::ErrorKind::TimedOut,
                "the time this request was given is up",
            ))),
        })
    }
}

fn up_once_read(text: String) -> Body {
    Body::new(UpOnceRead {
        text: Some(text),
        ended: false,
    })
}

/// Fails with a caller who was found out after their request's time was up written
/// for all the same: the body was read in time, so nothing else stops it, and they
/// were told that it timed out. A route reads its body after it asks, and makes
/// nothing then. And fails with such a request on record as a failure of this
/// service, or as nobody's.
#[tokio::test]
async fn a_caller_found_out_after_the_time_was_up_has_nothing_made_and_is_answered_that() {
    let service = service(&["auditor", "clerk"], ALL, ALL).await;
    let answer = service
        .sent_as(
            r#"mutation { createTeam(input: { name: "Late" }) { id } b: createBadge(input: { code: "L-0" }) { code } }"#,
            json!({}),
            up_once_read,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::REQUEST_TIMEOUT);
    assert_eq!(
        body_of(answer).await["errors"][0]["extensions"],
        json!({ "error": "timed_out" })
    );
    assert_eq!(service.asked.load(Ordering::SeqCst), 1);
    assert_eq!(seen(&service.seen), ["Create 408", "Create 408"]);
    assert_eq!(service.names().await, ["Core"]);
    assert!(!service.badge("L-0").await);
    assert_eq!(
        service.recorded(),
        [
            ("teams Create -".to_string(), 408),
            ("badges Create -".to_string(), 408),
        ]
    );
    // As the caller's, who was found out, where the resource asks who is calling:
    // a badge's entries name nobody, whoever it was.
    let named: Vec<Option<String>> = service
        .entries
        .lock()
        .expect("a lock")
        .iter()
        .map(|entry| match &entry.caller {
            Some(Caller::Identified { subject, .. }) => Some(subject.clone()),
            _ => None,
        })
        .collect();

    assert_eq!(named, [Some("ada".to_string()), None]);

    // Nobody is waited for where nothing asks who is calling, so the time has
    // nothing to be up after: a body read in time is carried out, as a route's is.
    let open = service
        .sent_as(
            r#"mutation { createBadge(input: { code: "L-1" }) { code } }"#,
            json!({}),
            up_once_read,
        )
        .await;

    assert_eq!(open.status(), StatusCode::OK);
    assert_eq!(service.asked.load(Ordering::SeqCst), 1);
    assert!(service.badge("L-1").await);
}

/// Fails with nobody asked who is calling for a mutation, and with the caller
/// asked for by each of its fields.
#[tokio::test]
async fn it_is_asked_who_is_calling_once_for_a_mutation_and_only_where_something_asks() {
    let service = service(&[], ALL, ALL).await;

    for (query, status, times) in [
        (
            r#"mutation { a: createTeam(input: { name: "A" }) { id } b: deleteTeam(id: "none") }"#,
            StatusCode::OK,
            1,
        ),
        (
            r#"mutation { createTeam(input: { name: "A" }) { nobody } }"#,
            StatusCode::UNPROCESSABLE_ENTITY,
            1,
        ),
        (
            r#"mutation { createBadge(input: { code: "N-1" }) { code } }"#,
            StatusCode::OK,
            0,
        ),
        ("mutation { __typename }", StatusCode::OK, 0),
    ] {
        service.asked.store(0, Ordering::SeqCst);

        assert_eq!(service.sent(query).await.status(), status, "{query}");
        assert_eq!(service.asked.load(Ordering::SeqCst), times, "{query}");
    }
}

/// Fails with two writes made at once, with a write put on record before it is
/// made or after the next is begun, with what is asked of a write read before it
/// is made, and with a record read before a write handed out after it.
#[tokio::test]
async fn each_write_is_made_recorded_and_read_after_before_the_next_is_begun() {
    let service = service(&["auditor"], ALL, ALL).await;
    let answer = service
        .sent(
            r#"mutation {
                m: createMember(input: { name: "Ada", teamId: "<team>", mentorId: null }) { team { name } }
                a: reviseTeam(id: "<team>", input: { name: "First" }) { name }
                n: createMember(input: { name: "Bob", teamId: "<team>", mentorId: null }) { team { name } }
                b: replaceTeam(id: "<team>", input: { name: "Second" }) { name }
                o: createMember(input: { name: "Cyd", teamId: "<team>", mentorId: null }) { team { name } }
                c: deleteTeam(id: "none")
            }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::OK);
    assert_eq!(
        body_of(answer).await,
        json!({ "data": {
            "m": { "team": { "name": "Core" } },
            "a": { "name": "First" },
            "n": { "team": { "name": "First" } },
            "b": { "name": "Second" },
            "o": { "team": { "name": "Second" } },
            "c": null,
        } })
    );

    let read = ["read", "read done", "Read 200"];
    let expected = [
        &["Create 201"][..],
        &read,
        &["revise", "revise done", "Revise 200", "Create 201"],
        &read,
        &["update", "update done", "Update 200", "Create 201"],
        &read,
        &["Remove 404"],
    ]
    .concat();

    assert_eq!(seen(&service.seen), expected);
}

/// Fails with a write made after one that failed, with a failure that undoes or
/// hides the writes before it, and with what was not made left off the record.
#[tokio::test]
async fn nothing_is_written_after_a_failure_and_all_that_was_asked_is_on_record() {
    let service = service(&[], 1, ALL).await;
    let answer = service
        .sent(
            r#"mutation {
                a: createTeam(input: { name: "Kept" }) { id }
                b: createTeam(input: { name: "Fails" }) { id }
                c: createBadge(input: { code: "N-1" }) { code }
                d: deleteTeam(id: "<team>")
                e: reviseBadge(id: "N-2", input: {}) { code }
                __typename
            }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body_of(answer).await, Value::Null);
    assert_eq!(service.names().await, ["Core", "Kept"]);
    assert!(!service.badge("N-1").await);

    let recorded = service.recorded();

    assert_eq!(recorded.len(), 5);
    assert_eq!(recorded[0].1, 201);
    assert_eq!(
        recorded[1..],
        [
            ("teams Create -".to_string(), 500),
            ("badges Create -".to_string(), 500),
            (format!("teams Remove {}", service.team), 500),
            ("badges Revise N-2".to_string(), 500),
        ]
    );
}

/// Fails with what follows a write that failed to be read left on record as made:
/// the write was, and is on record as that, and the writes after it were not.
#[tokio::test]
async fn a_failure_under_a_write_leaves_it_made_and_stops_those_after_it() {
    let service = service(&["auditor"], 0, ALL).await;
    let answer = service
        .sent(
            r#"mutation {
                a: createBadge(input: { code: "N-1" }) { code }
                b: createMember(input: { name: "Ada", teamId: "<team>", mentorId: null }) { team { name } }
                c: createBadge(input: { code: "N-2" }) { code }
            }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert!(service.badge("N-1").await);
    assert!(!service.badge("N-2").await);

    let recorded: Vec<u16> = service
        .recorded()
        .iter()
        .map(|(_, status)| *status)
        .collect();

    assert_eq!(recorded, [201, 201, 500, 500]);
}

/// Fails with an entry that could not be written passed over: a write is then on
/// record nowhere, and the ones after it are made too.
#[tokio::test]
async fn a_write_that_cannot_be_put_on_record_is_the_last() {
    let service = service(&[], ALL, 1).await;
    let answer = service
        .sent(
            r#"mutation {
                a: createTeam(input: { name: "On record" }) { id }
                b: createTeam(input: { name: "Not" }) { id }
                c: createTeam(input: { name: "Never made" }) { id }
            }"#,
        )
        .await;

    assert_eq!(answer.status(), StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body_of(answer).await, Value::Null);
    // Made, and not undone, as the route leaves it: a 500 says it may have been.
    assert_eq!(service.names().await, ["Core", "Not", "On record"]);
    assert_eq!(service.recorded().len(), 1);
}

/// Fails with a write made before all that a request asks is counted, in the
/// operation that is run and in each beside it, with a write made before the
/// document and the variables are held to the schema, and with a caller who may
/// not write taken for one who may.
#[tokio::test]
async fn storage_is_asked_nothing_for_a_mutation_that_is_refused() {
    let first = r#"createTeam(input: { name: "Never" }) { id }"#;
    let eleven: String = (0..11).map(|at| format!("a{at}: {first} ")).collect();
    let service = service(&["auditor", "clerk"], ALL, ALL).await;
    let refused = [
        format!("mutation {{ {eleven} }}"),
        format!("mutation {{ {first} badge(id: 1) {{ code }} }}"),
        format!("mutation {{ a: {first} b: createTeam(input: {{ name: 5 }}) {{ id }} }}"),
        format!("mutation ($i: ID!) {{ a: {first} deleteTeam(id: $i) }}"),
        format!("mutation {{ a: {first} b: createTeam(input: {{ name: \"B\" }}) {{ n: name }} }}"),
        format!("mutation {{ a: {first} __schema {{ queryType {{ name }} }} }}"),
        format!("query {{ __typename }} mutation {{ {first} }}"),
        format!("subscription {{ {first} }}"),
        // Reads, one past as many as there may be, after the write.
        format!(
            "mutation {{ a: {first} {} }}",
            (0..9)
                .map(|at| format!(
                    r#"b{at}: reviseTeam(id: "<team>", input: {{ name: "Never" }}) {{ {} }} "#,
                    "etag ".repeat(24)
                ))
                .collect::<String>()
        ),
    ];

    for text in &refused {
        assert_eq!(
            service.sent(text).await.status(),
            StatusCode::UNPROCESSABLE_ENTITY,
            "{text}"
        );
    }

    let asked: Vec<String> = seen(&service.seen)
        .into_iter()
        .filter(|one| !one.ends_with(" 422"))
        .collect();

    assert_eq!(asked, [""; 0]);
    // All but the two that never came to ask for anything are on record.
    assert!(service.recorded().len() >= refused.len() - 2);
    assert_eq!(service.names().await, ["Core"]);
    // And it was one that writes.
    assert_eq!(
        service
            .sent(&format!("mutation {{ {first} }}"))
            .await
            .status(),
        StatusCode::OK
    );
    assert_eq!(service.names().await, ["Core", "Never"]);
}
