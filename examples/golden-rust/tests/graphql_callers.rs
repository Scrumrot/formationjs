// Not generated. What GraphQL on Rust promises of a caller and of the record
// that no answer over HTTP shows: how often it is asked who is calling, what is
// asked of storage for somebody who may not be answered, when an entry is
// written, and what comes of one that cannot be. What it answers each caller,
// and what each entry says, is held to the TypeScript service by the spec
// (spec/graphql-callers.test.ts).
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode, header};
use axum::response::Response;
use golden_rust::guarded::app::{
    Audit, AuditEntry, AuditError, Caller, Identify, IdentifyError, memory_repositories,
};
use golden_rust::guarded::graphql::graph::{Repositories, create_graph};
use golden_rust::guarded::graphql::routes::graph_routes;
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

/// The teams, with what is asked of them written down, and each a failure where told.
#[derive(Clone)]
struct Watched {
    held: MemoryTeamRepository,
    seen: Seen,
    fails: bool,
}

impl Watched {
    async fn asked<T>(
        &self,
        what: &str,
        answer: impl Future<Output = Result<T, TeamStorageError>>,
    ) -> Result<T, TeamStorageError> {
        self.seen.lock().expect("a lock").push(what.to_string());
        tokio::task::yield_now().await;

        let answer = if self.fails {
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

    async fn create(&self, _: TeamInput) -> Result<TeamCreated, TeamStorageError> {
        unimplemented!("nothing here writes")
    }

    async fn create_all(&self, _: Vec<TeamInput>) -> Result<usize, TeamStorageError> {
        unimplemented!("nothing here writes")
    }

    async fn update(&self, _: TeamKey, _: TeamInput) -> Result<Option<Team>, TeamStorageError> {
        unimplemented!("nothing here writes")
    }

    async fn revise<E: Send, F: Fn(&Team) -> Result<TeamInput, E> + Send>(
        &self,
        _: TeamKey,
        _: F,
    ) -> Result<TeamRevised<E>, TeamStorageError> {
        unimplemented!("nothing here writes")
    }

    async fn remove<E: Send>(&self, _: TeamKey) -> Result<TeamRemoved<E>, TeamStorageError> {
        unimplemented!("nothing here writes")
    }

    async fn remove_if<E: Send, F: Fn(&Team) -> Result<(), E> + Send>(
        &self,
        _: TeamKey,
        _: F,
    ) -> Result<TeamRemoved<E>, TeamStorageError> {
        unimplemented!("nothing here writes")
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
    team: String,
    asked: Arc<AtomicUsize>,
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    seen: Seen,
}

async fn service(roles: &'static [&'static str], fails: bool, full_after: usize) -> Service {
    let held = memory_repositories();
    let input = TeamInput {
        name: "Core".to_string(),
    };
    let TeamCreated::Created(team) = held.teams.create(input).await.expect("storage");
    let asked = Arc::new(AtomicUsize::new(0));
    let entries = Arc::new(Mutex::new(Vec::new()));
    let seen = Seen::default();
    let graph = create_graph(
        Repositories {
            teams: Watched {
                held: held.teams,
                seen: Arc::clone(&seen),
                fails,
            },
            badges: held.badges,
            desks: held.desks,
            members: held.members,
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
        team: team.id,
        asked,
        entries,
        seen,
    }
}

impl Service {
    async fn sent(&self, query: &str) -> Response {
        let request = Request::post("/")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "query": query.replace("<team>", &self.team) }).to_string(),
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
    let service = service(&["auditor", "clerk"], false, ALL).await;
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
    let signed_in = service(&[], false, ALL).await;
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

    let both = service(&["auditor", "clerk"], false, ALL).await;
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
    let service = service(&["auditor", "clerk"], false, ALL).await;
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
        let service = service(&["auditor", "clerk"], false, held).await;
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
    let service = service(&["auditor", "clerk"], true, ALL).await;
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
