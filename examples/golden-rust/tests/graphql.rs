// Not generated. What GraphQL on Rust promises that no answer over HTTP shows:
// how often a handler is asked, what is asked after one has failed, and what
// is said of a body that never arrived. What it answers is held to the
// TypeScript service by the spec (spec/graphql.test.ts).
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test.

use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};

use axum::body::{Body, Bytes, to_bytes};
use axum::http::{Request, StatusCode, header};
use golden_rust::app::{Arrived, MemoryRepositories, Unrecorded, memory_repositories};
use golden_rust::graphql::graph::{Graph, GraphBody, MAX_DOCUMENT, Repositories, create_graph};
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

/// The teams, with each read of one counted and each list written down as it is
/// begun and as it is done, and each a failure where told.
struct Counted {
    held: MemoryTeamRepository,
    reads: Arc<AtomicUsize>,
    lists: Lists,
    fails: bool,
}

/// What has been written down of the lists of teams.
type Lists = Arc<Mutex<Vec<&'static str>>>;

impl TeamRepository for Counted {
    async fn list(&self, query: TeamListQuery) -> Result<TeamPage, TeamStorageError> {
        self.lists.lock().expect("a lock").push("begun");
        // Gives way, so that another list asked for beside this one would be
        // begun before this one is done.
        tokio::task::yield_now().await;

        let page = if self.fails {
            Err("connection refused for app_user".into())
        } else {
            self.held.list(query).await
        };

        self.lists.lock().expect("a lock").push("done");
        page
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
    let (graph, reads, _) = listed(held, fails);

    (graph, reads)
}

/// The same, and what was written down of its lists.
fn listed(held: &MemoryRepositories, fails: bool) -> (Graph, Arc<AtomicUsize>, Lists) {
    let reads = Arc::new(AtomicUsize::new(0));
    let lists = Lists::default();
    let graph = create_graph(
        Repositories {
            teams: Counted {
                held: held.teams.clone(),
                reads: Arc::clone(&reads),
                lists: Arc::clone(&lists),
                fails,
            },
            badges: held.badges.clone(),
            desks: held.desks.clone(),
            members: held.members.clone(),
        },
        Unrecorded,
    );

    (graph, reads, lists)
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

/// What a route knows of a request beside its body.
fn arrived() -> Arrived {
    Arrived {
        request: "one".to_string(),
        peer: None,
        claimed: None,
    }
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
        .answer(
            query(&format!(
                r#"{{
                a: member(id: "{ada}") {{ team {{ name }} }}
                b: member(id: "{bob}") {{ team {{ name }} mentor {{ team {{ name }} }} }}
                c: team(id: "{team}") {{ name }}
                d: team(id: "{team}") {{ name }}
            }}"#
            )),
            arrived(),
        )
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
        .answer(
            query(
                r#"{
                a: team(id: "00000000-0000-4000-8000-000000000001") { name }
                b: team(id: "00000000-0000-4000-8000-000000000002") { name }
            }"#,
            ),
            arrived(),
        )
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
        let answer = graph
            .answer(query(text), arrived())
            .await
            .expect("an answer");

        assert!([400, 422].contains(&answer.status), "{text}");
    }
    assert_eq!(reads.load(Ordering::SeqCst), 0);
}

/// Fails with only the operation that is run counted. The library holds every
/// operation of a document to the schema, whichever is run, and the second one
/// here unfolds to some thirty-five million fields as it does: about a gigabyte
/// and seconds of one processor, for one request of eight thousand characters
/// that asks for one badge. A security review of 2026-12-31 found it.
#[tokio::test]
async fn an_operation_that_is_not_run_is_counted_as_the_one_that_is() {
    let (graph, reads) = counted(&memory_repositories(), false);
    let letters: Vec<char> = ('a'..='z').collect();
    let named = |at: usize| format!("{}{}", letters[at / 26], letters[at % 26]);
    let members: String = (0..101)
        .map(|at| format!("{0}:member(id:1){{{0}:id...F}}", named(at)))
        .collect();
    let teams: String = (0..202)
        .map(|at| format!("{}:team{{...G}}", named(at + 110)))
        .collect();
    let unfolding = format!(
        "query z{{badge(id:1){{code}}}}query b{{{members}}}fragment F on Member{{{teams}}}fragment G on Team{{{}}}",
        "id ".repeat(874)
    );

    assert!(unfolding.len() <= MAX_DOCUMENT, "{}", unfolding.len());

    let refused = [
        unfolding.as_str(),
        // Each limit that bounds what the library does, in what is not run.
        r#"query z { __typename } query b { member(id: "x") { n: name } }"#,
        r#"query z { __typename } query b { member(id: "x") { mentor { mentor { mentor { mentor { mentor { mentor { mentor { mentor { mentor { mentor { mentor { mentor { id } } } } } } } } } } } } } }"#,
        r#"query z { __typename } query b { ...F } fragment F on Query { __schema { queryType { name } } }"#,
        // And the fields of all of them together.
        r#"query z { badges(limit: 100) { items { code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour } } } query b { badges(limit: 100) { items { code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour code colour } } }"#,
    ];

    for text in refused {
        let answer = graph
            .answer(
                GraphBody::Json(json!({ "query": text, "operationName": "z" })),
                arrived(),
            )
            .await
            .expect("an answer");

        assert_eq!(answer.status, 422, "{}", &text[..text.len().min(120)]);
    }
    assert_eq!(reads.load(Ordering::SeqCst), 0);

    // Operations that are within them are no reason to refuse the one that is run.
    let answer = graph
        .answer(GraphBody::Json(json!({
            "query": r#"query z { __typename } query b { badges(limit: 100) { items { code colour } } } query c { team(id: "x") { id name } }"#,
            "operationName": "z",
        })), arrived())
        .await
        .expect("an answer");

    assert_eq!(answer.status, 200, "{}", answer.body);
}

async fn team(held: &MemoryRepositories, name: &str) -> String {
    let input = TeamInput {
        name: name.to_string(),
    };
    let TeamCreated::Created(record) = held.teams.create(input).await.expect("storage");

    record.id
}

/// Fails with the lists of a query asked for together (each put in a task of its
/// own, say), and with one page read for two fields that ask for the same one:
/// the TypeScript service reads it for each, and where reads are kept both are on
/// record.
#[tokio::test]
async fn lists_are_read_one_after_another_and_once_for_each_field() {
    let held = memory_repositories();

    team(&held, "Core").await;

    let (graph, _, lists) = listed(&held, false);
    let answer = graph
        .answer(
            query(
                r#"{
                a: teams { total }
                b: teams(limit: 1) { total }
                c: teams { items { name } }
                d: teams(offset: 1) { items { name } }
            }"#,
            ),
            arrived(),
        )
        .await
        .expect("an answer");

    assert_eq!(
        answer.body,
        json!({ "data": {
            "a": { "total": 1 },
            "b": { "total": 1 },
            "c": { "items": [{ "name": "Core" }] },
            "d": { "items": [] },
        } })
    );
    // `a` and `c` ask for the same page.
    assert_eq!(
        *lists.lock().expect("a lock"),
        [
            "begun", "done", "begun", "done", "begun", "done", "begun", "done"
        ]
    );
}

/// Fails with a record asked for once for each record of a page that points at
/// it (`all.contains`).
#[tokio::test]
async fn a_record_the_whole_of_a_page_points_at_is_read_once() {
    let held = memory_repositories();
    let core = team(&held, "Core").await;

    for name in ["Ada", "Bob", "Cyd", "Dot"] {
        member(&held, name, &core, None).await;
    }

    let (graph, reads) = counted(&held, false);
    let answer = graph
        .answer(
            query("{ members(sort: { by: name }) { items { name team { name } } total } }"),
            arrived(),
        )
        .await
        .expect("an answer");
    let items = answer.body["data"]["members"]["items"]
        .as_array()
        .expect("a page");

    assert_eq!(items.len(), 4);
    assert_eq!(
        items[3],
        json!({ "name": "Dot", "team": { "name": "Core" } })
    );
    assert_eq!(reads.load(Ordering::SeqCst), 1);
}

/// Fails with no limit on lists, with a field of a page's records counted once
/// and not once a record, with a size counted as less than it is, and with a
/// filter that narrows by nothing handed on. A query that comes to too many
/// reads half way through a page has not had the page read.
#[tokio::test]
async fn nothing_is_listed_for_a_query_that_asks_too_much_or_narrows_by_nothing() {
    let held = memory_repositories();
    let core = team(&held, "Core").await;

    member(&held, "Ada", &core, None).await;

    let (graph, reads, lists) = listed(&held, false);
    let refused = [
        // One list more than there may be, one field and one read.
        format!(
            "{{ {} }}",
            (0..11)
                .map(|at| format!("l{at}: teams(offset: {at}) {{ total }}"))
                .collect::<Vec<_>>()
                .join(" ")
        ),
        format!(
            "{{ teams(limit: 200) {{ items {{ {} }} }} }}",
            "id ".repeat(50)
        ),
        "{ teams { total } members(limit: 200) { items { team { id } } } }".to_string(),
        // A page that is not refused, beside a value that does not fit.
        "query ($n: Int) { teams(limit: $n) { total } l: teams(sort: { by: $n }) { total } }"
            .to_string(),
    ];

    for text in refused {
        let answer = graph
            .answer(query(&text), arrived())
            .await
            .expect("an answer");

        assert_eq!(answer.status, 422, "{text}");
    }

    let answer = graph
        .answer(
            query("{ teams(filter: { name: {} }) { total } }"),
            arrived(),
        )
        .await
        .expect("an answer");

    assert_eq!(answer.status, 200);
    assert_eq!(
        answer.body["errors"][0]["extensions"]["issues"][0]["path"],
        "filter.name"
    );
    assert_eq!(reads.load(Ordering::SeqCst), 0);
    assert_eq!(*lists.lock().expect("a lock"), [""; 0]);
}

/// Fails with a failure of a list taken for a page with nothing on it, and with
/// what is after it asked for all the same.
#[tokio::test]
async fn nothing_is_asked_after_a_list_that_failed() {
    let (graph, reads, lists) = listed(&memory_repositories(), true);
    let failure = graph
        .answer(
            query(
                r#"{
                a: teams { total }
                b: teams(limit: 1) { total }
                c: team(id: "00000000-0000-4000-8000-000000000001") { name }
            }"#,
            ),
            arrived(),
        )
        .await
        .expect_err("a failure");

    assert_eq!(failure.to_string(), "connection refused for app_user");
    assert_eq!(*lists.lock().expect("a lock"), ["begun", "done"]);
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
