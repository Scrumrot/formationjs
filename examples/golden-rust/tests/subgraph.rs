// Not generated. What a federated subgraph in Rust promises that no answer over
// HTTP shows: how often storage is asked for a record a gateway names, how often it
// is asked who is calling, and when an entry is written. What it answers, and what
// each entry says, is held to the TypeScript service by spec/subgraph.test.ts.
//
// Each test is seen to fail with what it is there for taken out. Which fault that
// is, is said over the test.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::body::{Body, to_bytes};
use axum::http::{Request, StatusCode, header};
use golden_rust::joined::app::graphql::graph::{
    MAX_CALLS, MAX_COST, MAX_KEY, MAX_NAME, Repositories, create_graph,
};
use golden_rust::joined::app::graphql::routes::graph_routes;
use golden_rust::joined::app::{
    Audit, AuditEntry, AuditError, Caller, Identify, IdentifyError, memory_repositories,
};
use golden_rust::joined::resources::badges::model::BadgeInput;
use golden_rust::joined::resources::badges::repository::BadgeRepository;
use golden_rust::joined::resources::teams::model::{Team, TeamInput, TeamKey};
use golden_rust::joined::resources::teams::repository::{
    MemoryTeamRepository, TeamCreated, TeamListQuery, TeamPage, TeamRemoved, TeamRepository,
    TeamRevised, TeamStorageError,
};
use serde_json::{Value, json};
use tower::ServiceExt;

/// What happened, a line each, in the order it did: storage asked and answering,
/// somebody asked who is calling, an entry written.
type Seen = Arc<Mutex<Vec<String>>>;

fn saw(seen: &Seen, what: String) {
    seen.lock().expect("a lock").push(what);
}

/// The teams, with each read written down, and every read a failure where told.
#[derive(Clone)]
struct Watched {
    held: MemoryTeamRepository,
    seen: Seen,
    fails: bool,
}

impl TeamRepository for Watched {
    async fn list(&self, query: TeamListQuery) -> Result<TeamPage, TeamStorageError> {
        self.held.list(query).await
    }

    async fn read(&self, key: TeamKey) -> Result<Option<Team>, TeamStorageError> {
        saw(&self.seen, "read".to_string());
        // Gives way, so that anything asked for beside this would be begun before
        // this is done.
        tokio::task::yield_now().await;

        let answer = if self.fails {
            Err("connection refused for app_user".into())
        } else {
            self.held.read(key).await
        };

        saw(&self.seen, "read done".to_string());
        answer
    }

    async fn create(&self, input: TeamInput) -> Result<TeamCreated, TeamStorageError> {
        self.held.create(input).await
    }

    async fn create_all(&self, _: Vec<TeamInput>) -> Result<usize, TeamStorageError> {
        unimplemented!("nothing here takes a file")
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

/// Somewhere to put entries: kept, and refused from the one it is told on.
#[derive(Clone)]
struct Kept {
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    seen: Seen,
    full_after: usize,
}

impl Audit for Kept {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        tokio::task::yield_now().await;

        let mut entries = self.entries.lock().expect("a lock");

        if entries.len() >= self.full_after {
            return Err("no space left on audit-volume".into());
        }

        saw(
            &self.seen,
            format!("{} {:?} {}", entry.resource, entry.operation, entry.status),
        );
        entries.push(entry);
        Ok(())
    }
}

/// Everybody has these roles, and it is counted how often that was asked.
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

/// A subgraph over one team and one badge, and all there is to see of it.
struct Service {
    routes: axum::Router,
    team: String,
    asked: Arc<AtomicUsize>,
    entries: Arc<Mutex<Vec<AuditEntry>>>,
    seen: Seen,
}

const BOTH: &[&str] = &["auditor", "clerk"];
const ALL: usize = usize::MAX;

/// `fails` is whether the teams answer, and `full_after` how many entries there is
/// room for.
async fn service(roles: &'static [&'static str], fails: bool, full_after: usize) -> Service {
    let held = memory_repositories();
    let TeamCreated::Created(team) = held
        .teams
        .create(TeamInput {
            name: "Core".to_string(),
        })
        .await
        .expect("storage");

    held.badges
        .create(BadgeInput {
            code: "B-1".to_string(),
            colour: Some("red".to_string()),
        })
        .await
        .expect("storage");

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

/// What a router sends: the representations in one variable.
fn routed(selection: &str, representations: Value) -> Value {
    json!({
        "query": format!("query ($representations: [_Any!]!) {{ _entities(representations: $representations) {{ {selection} }} }}"),
        "variables": { "representations": representations },
    })
}

fn badge() -> Value {
    json!({ "__typename": "Badge", "code": "B-1" })
}

impl Service {
    fn core(&self) -> Value {
        json!({ "__typename": "Team", "id": self.team })
    }

    async fn sent(&self, body: Value) -> (StatusCode, Value) {
        let request = Request::post("/")
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .expect("a request");
        let answer = self
            .routes
            .clone()
            .oneshot(request)
            .await
            .expect("an answer");
        let status = answer.status();
        let bytes = to_bytes(answer.into_body(), 1_000_000)
            .await
            .expect("a body");

        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    fn asked(&self) -> usize {
        self.asked.load(Ordering::SeqCst)
    }

    fn seen(&self) -> Vec<String> {
        self.seen.lock().expect("a lock").clone()
    }
}

/// Fails with each representation read by itself and not by what it names, and
/// with the record's own field read apart from it.
#[tokio::test]
async fn a_record_is_read_once_however_often_it_is_asked_for() {
    let service = service(BOTH, false, ALL).await;
    let often: Vec<Value> = (0..200).map(|_| service.core()).collect();
    let (status, body) = service
        .sent(json!({
            "query": format!(
                "query ($r: [_Any!]!) {{ team(id: \"{}\") {{ name }} _entities(representations: $r) {{ ... on Team {{ name }} }} }}",
                service.team
            ),
            "variables": { "r": often },
        }))
        .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["data"]["_entities"].as_array().map(Vec::len),
        Some(200)
    );
    assert_eq!(service.seen(), ["read", "read done", "teams Read 200"]);
    assert_eq!(service.asked(), 1);
}

/// Fails with the entry of a record written before it is read, or after the next
/// one is begun, and with a record read for a caller its rule refuses.
#[tokio::test]
async fn each_record_is_on_record_before_the_next_is_read_and_none_is_read_for_one_who_may_not() {
    let none = json!({ "__typename": "Team", "id": "00000000-0000-4000-8000-000000000001" });
    let may = service(BOTH, false, ALL).await;
    let (status, _) = may
        .sent(routed(
            "... on Team { name }",
            json!([may.core(), badge(), none]),
        ))
        .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        may.seen(),
        [
            "read",
            "read done",
            "teams Read 200",
            "badges Read 200",
            "read",
            "read done",
            "teams Read 404",
        ]
    );

    let may_not = service(&[], false, ALL).await;
    let (status, body) = may_not
        .sent(routed(
            "... on Team { name } ... on Badge { code }",
            json!([may_not.core(), badge()]),
        ))
        .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body["data"],
        json!({ "_entities": [null, { "code": "B-1" }] })
    );
    assert_eq!(may_not.seen(), ["teams Read 403", "badges Read 200"]);
}

/// Fails with the representations counted as one read, or counted once they have
/// been looked for, or with what is asked of each not counted for each. Who is
/// calling is asked then for the record alone, and only where a type it names asks:
/// so never for badges, which are anybody's.
#[tokio::test]
async fn nothing_is_read_for_a_request_that_asks_too_much() {
    let service = service(BOTH, false, ALL).await;
    let wide = "name ".repeat(MAX_COST / MAX_CALLS + 1);
    let teams = |many: usize| Value::from((0..many).map(|_| service.core()).collect::<Vec<_>>());
    let refused = [
        routed("... on Team { name }", teams(MAX_CALLS + 1)),
        routed(&format!("... on Team {{ {wide} }}"), teams(MAX_CALLS)),
        routed("... on Team { etag }", teams(MAX_CALLS / 2 + 1)),
        routed("... on Team { a: name b: name }", teams(1)),
        routed("... on Team { name }", json!([service.core(), 5])),
    ];

    for body in refused {
        let (status, said) = service.sent(body).await;

        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{said}");
    }
    assert!(service.seen().iter().all(|what| what == "teams Read 422"));
    assert_eq!(service.seen().len(), 5);

    let before = service.asked();
    let badges = Value::from((0..=MAX_CALLS).map(|_| badge()).collect::<Vec<_>>());
    let (status, _) = service.sent(routed("... on Badge { code }", badges)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(service.asked(), before);
}

/// Fails with somebody asked who is calling for each record, or for a badge, which
/// is anybody's, or for the schema.
#[tokio::test]
async fn it_is_asked_who_is_calling_once_and_only_where_a_record_asks() {
    let service = service(BOTH, false, ALL).await;
    let other = json!({ "__typename": "Team", "id": "00000000-0000-4000-8000-000000000001" });
    let desk = json!({ "__typename": "Desk", "number": 7 });
    let expected = [
        (
            routed("__typename", json!([service.core(), other, desk, badge()])),
            1,
        ),
        (routed("__typename", json!([badge(), badge()])), 0),
        (routed("__typename", json!([])), 0),
        (json!({ "query": "{ _service { sdl } }" }), 0),
    ];

    for (body, times) in expected {
        service.asked.store(0, Ordering::SeqCst);

        assert_eq!(service.sent(body.clone()).await.0, StatusCode::OK, "{body}");
        assert_eq!(service.asked(), times, "{body}");
    }
    assert!(
        service
            .entries
            .lock()
            .expect("a lock")
            .iter()
            .all(|entry| (entry.resource == "badges") == entry.caller.is_none())
    );
}

/// Fails with an entry that could not be written passed over, and with a record
/// that could not be read answered as one that is not there.
#[tokio::test]
async fn a_record_that_cannot_be_read_or_put_on_record_is_not_answered() {
    let full = service(BOTH, false, 1).await;
    let (status, body) = full
        .sent(routed("__typename", json!([full.core(), badge()])))
        .await;

    assert_eq!(
        (status, body),
        (StatusCode::INTERNAL_SERVER_ERROR, Value::Null)
    );
    assert_eq!(full.seen(), ["read", "read done", "teams Read 200"]);

    let down = service(BOTH, true, ALL).await;
    let (status, body) = down
        .sent(routed(
            "__typename",
            json!([badge(), down.core(), down.core()]),
        ))
        .await;

    assert_eq!(
        (status, body),
        (StatusCode::INTERNAL_SERVER_ERROR, Value::Null)
    );
    assert_eq!(
        down.seen(),
        ["badges Read 200", "read", "read done", "teams Read 500"]
    );
}

/// Fails with a key or a name cut, or counted, in bytes: the first then ends inside
/// a letter, which ends the thread, and the second refuses a name of the length
/// there is room for. Lengths are in the units `MAX_DOCUMENT` is.
#[tokio::test]
async fn letters_of_many_bytes_are_counted_as_text_is_and_end_nothing() {
    let service = service(BOTH, false, ALL).await;

    for letter in ["\u{e9}", "\u{4e2d}", "\u{1f600}"] {
        let units = letter.encode_utf16().count();

        for many in [
            MAX_KEY / units - 1,
            MAX_KEY / units,
            MAX_KEY / units + 1,
            MAX_KEY / units + 40,
        ] {
            // One unit before them, so that half of the time a limit is inside one.
            for key in [letter.repeat(many), format!("n{}", letter.repeat(many))] {
                let (status, body) = service
                    .sent(routed(
                        "__typename",
                        json!([{ "__typename": "Badge", "code": key }]),
                    ))
                    .await;

                assert_eq!(status, StatusCode::OK);
                assert_eq!(body["data"], json!({ "_entities": [null] }));

                let entries = service.entries.lock().expect("a lock");
                let on_record = entries.last().and_then(|entry| entry.key.clone());
                let length = on_record.map_or(0, |key| key.encode_utf16().count());

                assert!(length <= MAX_KEY + 1, "{length}");
                assert!(
                    length >= key.encode_utf16().count().min(MAX_KEY - 1),
                    "{length}"
                );
            }
        }

        // No name is written in such letters, so the document is none.
        for name in [
            letter.repeat(MAX_NAME),
            format!("n{}", letter.repeat(MAX_NAME)),
        ] {
            let (status, _) = service
                .sent(json!({
                    "query": format!("{{ badge(id: \"B-1\") {{ {name}: code {name}: code }} }}")
                }))
                .await;

            assert_eq!(status, StatusCode::BAD_REQUEST, "{name}");
        }
    }

    let name = "n".repeat(MAX_NAME);
    let asked = |name: &str| json!({ "query": format!("{{ badge(id: \"B-1\") {{ {name}: code {name}: code }} }}") });
    let (status, body) = service.sent(asked(&name)).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["data"]["badge"][&name], "B-1");
    assert_eq!(
        service.sent(asked(&format!("{name}n"))).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}
