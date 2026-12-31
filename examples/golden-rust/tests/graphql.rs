// Not generated. What GraphQL on Rust promises that no answer over HTTP shows:
// how often a handler is asked, what is asked after one has failed, and what
// is said of a body that never arrived. What it answers is held to the
// TypeScript service by the spec (spec/graphql.test.ts).
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test.

use std::pin::Pin;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::task::{Context, Poll};

use axum::body::{Body, Bytes, to_bytes};
use axum::http::{Request, StatusCode, header};
use golden_rust::app::{MemoryRepositories, memory_repositories};
use golden_rust::graphql::graph::{Graph, GraphBody, Repositories, create_graph};
use golden_rust::graphql::routes::graph_routes;
use golden_rust::resources::members::model::MemberInput;
use golden_rust::resources::members::repository::{MemberCreated, MemberRepository};
use golden_rust::resources::teams::model::{Team, TeamInput, TeamKey};
use golden_rust::resources::teams::repository::{
    MemoryTeamRepository, TeamCreated, TeamListQuery, TeamPage, TeamRemoved, TeamRepository,
    TeamRevised, TeamStorageError,
};
use http_body::Frame;
use serde_json::{Value, json};
use tower::ServiceExt;

/// The teams, with each read of one counted, and each a failure where told.
struct Counted {
    held: MemoryTeamRepository,
    reads: Arc<AtomicUsize>,
    fails: bool,
}

impl TeamRepository for Counted {
    async fn list(&self, _: TeamListQuery) -> Result<TeamPage, TeamStorageError> {
        unimplemented!("nothing here lists")
    }

    async fn read(&self, key: TeamKey) -> Result<Option<Team>, TeamStorageError> {
        self.reads.fetch_add(1, Ordering::SeqCst);

        if self.fails {
            Err("connection refused for app_user".into())
        } else {
            self.held.read(key).await
        }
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

/// A graph over some records, and how often a team has been read for it.
fn counted(held: &MemoryRepositories, fails: bool) -> (Graph, Arc<AtomicUsize>) {
    let reads = Arc::new(AtomicUsize::new(0));
    let graph = create_graph(Repositories {
        teams: Counted {
            held: held.teams.clone(),
            reads: Arc::clone(&reads),
            fails,
        },
        badges: held.badges.clone(),
        desks: held.desks.clone(),
        members: held.members.clone(),
    });

    (graph, reads)
}

async fn member(held: &MemoryRepositories, name: &str, team: &str, mentor: Option<&str>) -> String {
    let input = MemberInput {
        name: name.to_string(),
        team_id: team.to_string(),
        mentor_id: mentor.map(str::to_string),
        badge_code: None,
        desk_number: None,
    };
    let MemberCreated::Created(record) = held.members.create(input).await.expect("storage") else {
        panic!("the member was not made");
    };

    record.id
}

fn query(text: &str) -> GraphBody {
    GraphBody::Json(json!({ "query": text }))
}

/// Fails with what has been read not kept between two passes of a query
/// (`read.insert`), and with a record that is wanted twice asked for twice
/// (`all.contains`).
#[tokio::test]
async fn a_record_is_read_once_however_many_fields_point_at_it() {
    let held = memory_repositories();
    let input = TeamInput {
        name: "Core".to_string(),
    };
    let TeamCreated::Created(team) = held.teams.create(input).await.expect("storage");
    let team = team.id;
    let ada = member(&held, "Ada", &team, None).await;
    let bob = member(&held, "Bob", &team, Some(&ada)).await;
    let (graph, reads) = counted(&held, false);
    let answer = graph
        .answer(query(&format!(
            r#"{{
                a: member(id: "{ada}") {{ team {{ name }} }}
                b: member(id: "{bob}") {{ team {{ name }} mentor {{ team {{ name }} }} }}
                c: team(id: "{team}") {{ name }}
                d: team(id: "{team}") {{ name }}
            }}"#
        )))
        .await
        .expect("an answer");
    let core = json!({ "name": "Core" });

    assert_eq!(
        answer.body,
        json!({ "data": {
            "a": { "team": core },
            "b": { "team": core, "mentor": { "team": core } },
            "c": core,
            "d": core,
        } })
    );
    assert_eq!(reads.load(Ordering::SeqCst), 1);
}

/// Fails with a failure of storage taken for a record there is not, and with
/// the records after it asked for all the same.
#[tokio::test]
async fn nothing_is_asked_after_a_failure() {
    let (graph, reads) = counted(&memory_repositories(), true);
    let failure = graph
        .answer(query(
            r#"{
                a: team(id: "00000000-0000-4000-8000-000000000001") { name }
                b: team(id: "00000000-0000-4000-8000-000000000002") { name }
            }"#,
        ))
        .await
        .expect_err("a failure");

    // For whoever runs the service, who is told it by the route.
    assert_eq!(failure.to_string(), "connection refused for app_user");
    assert_eq!(reads.load(Ordering::SeqCst), 1);
}

/// Fails with a handler asked while a query is still being read: before its
/// variables are, say.
#[tokio::test]
async fn nothing_is_asked_for_a_query_that_is_refused() {
    let (graph, reads) = counted(&memory_repositories(), true);
    let refused = [
        r#"{ team(id: "x") { nobody } }"#,
        r#"{ team(id: "00000000-0000-4000-8000-000000000001") { id } team }"#,
        r#"query ($i: ID!) { a: team(id: "00000000-0000-4000-8000-000000000001") { id } b: team(id: $i) { id } }"#,
        r#"query ($i: ID = "x", $n: Boolean = true) { team(id: "00000000-0000-4000-8000-000000000001") { id } b: team(id: $i) @skip(if: $n) { id } __schema { types { name } } }"#,
        r#"{ team(id: "00000000-0000-4000-8000-000000000001") { id } b: team(id) { id } }"#,
    ];

    for text in refused {
        let answer = graph.answer(query(text)).await.expect("an answer");

        assert!([400, 422].contains(&answer.status), "{text}");
    }
    assert_eq!(reads.load(Ordering::SeqCst), 0);
}

/// A body that has not arrived when the time a request is given is up.
struct Late;

impl http_body::Body for Late {
    type Data = Bytes;
    type Error = std::io::Error;

    fn poll_frame(
        self: Pin<&mut Self>,
        _: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, std::io::Error>>> {
        Poll::Ready(Some(Err(std::io::ErrorKind::TimedOut.into())))
    }
}

/// Fails with a body that ran out of time taken for one that is not JSON. The
/// words are the TypeScript service's (`typescript/graphql/linked/graph.ts`).
#[tokio::test]
async fn a_body_that_ran_out_of_time_is_told_so() {
    let (graph, _) = counted(&memory_repositories(), false);
    let request = Request::post("/")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::new(Late))
        .expect("a request");
    let answer = graph_routes(graph)
        .oneshot(request)
        .await
        .expect("an answer");
    let status = answer.status();
    let cache = answer.headers()[header::CACHE_CONTROL].clone();
    let body = to_bytes(answer.into_body(), 1_000).await.expect("a body");

    assert_eq!(status, StatusCode::REQUEST_TIMEOUT);
    assert_eq!(cache, "no-store");
    assert_eq!(
        serde_json::from_slice::<Value>(&body).expect("JSON"),
        json!({ "errors": [{
            "message": "The body had not arrived when the request ran out of time.",
            "extensions": { "error": "timed_out" },
        }] })
    );
}
