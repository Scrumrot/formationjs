// Not generated. What the Postgres repository answers to two writes made at the
// same moment, each holding a record the other's foreign key asks about. The
// spec asks one request after another, so nothing there is ever held. And that a
// mutation is answered the same: it writes by the same handlers, and so by the
// same locks.
//
// Over the linked project's own tables (linked/migrations), in a schema of its
// own for each test, on the server `GOLDEN_DATABASE_URL` names. Without one
// the tests say that they were skipped, and on CI that is a failure.
//
// Each test is seen to fail with what it is there for taken out. Which fault
// that is, is said over the test.

use std::str::FromStr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Barrier};
use std::time::Duration;

use golden_rust::app::{Arrived, Unrecorded};
use golden_rust::graphql::graph::{Graph, GraphBody, Repositories, create_graph};
use golden_rust::resources::badges::model::BadgeInput;
use golden_rust::resources::badges::postgres::PostgresBadgeRepository;
use golden_rust::resources::badges::repository::{
    BadgeImportRefusal, BadgeImported, BadgeRepository,
};
use golden_rust::resources::desks::postgres::PostgresDeskRepository;
use golden_rust::resources::members::model::{Member, MemberInput};
use golden_rust::resources::members::postgres::PostgresMemberRepository;
use golden_rust::resources::members::repository::{
    MemberCreated, MemberReferrer, MemberRemoved, MemberRepository, MemberRevised,
};
use golden_rust::resources::teams::model::TeamInput;
use golden_rust::resources::teams::postgres::PostgresTeamRepository;
use golden_rust::resources::teams::repository::{TeamCreated, TeamRepository};
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{AssertSqlSafe, PgPool};

/// What points at a member that is a mentor.
const MENTOR: MemberReferrer = MemberReferrer {
    resource: "Member",
    field: "mentorId",
};

/// A schema with the linked project's tables in it, and a pool that works there.
struct Tables {
    schema: String,
    pool: PgPool,
}

impl Tables {
    /// `None` where no server is named, which on CI is a fault.
    async fn made(name: &str) -> Option<Self> {
        let Ok(url) = std::env::var("GOLDEN_DATABASE_URL") else {
            assert!(
                std::env::var("CI").is_err(),
                "GOLDEN_DATABASE_URL is not set on CI"
            );
            eprintln!("SKIPPED: {name}. Set GOLDEN_DATABASE_URL to run it.");
            return None;
        };
        let schema = format!("golden_rust_held_{}_{name}", std::process::id());
        let options = PgConnectOptions::from_str(&url)
            .expect("a database URL")
            .options([("search_path", schema.as_str())]);
        let pool = PgPoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await
            .expect("the server");

        sqlx::raw_sql(AssertSqlSafe(format!("create schema \"{schema}\"")))
            .execute(&pool)
            .await
            .expect("a schema");
        sqlx::raw_sql(include_str!("../linked/migrations/0001_create_tables.sql"))
            .execute(&pool)
            .await
            .expect("the tables");

        Some(Self { schema, pool })
    }

    async fn dropped(self) {
        sqlx::raw_sql(AssertSqlSafe(format!(
            "drop schema \"{}\" cascade",
            self.schema
        )))
        .execute(&self.pool)
        .await
        .expect("the schema dropped");
    }

    fn members(&self) -> PostgresMemberRepository {
        PostgresMemberRepository::new(self.pool.clone())
    }

    /// Two members of one team, neither with a mentor.
    async fn pair(&self) -> (Member, Member) {
        let teams = PostgresTeamRepository::new(self.pool.clone());
        let TeamCreated::Created(team) = teams
            .create(TeamInput {
                name: "Core".to_string(),
            })
            .await
            .expect("storage");

        (
            self.member("Ada", &team.id).await,
            self.member("Bob", &team.id).await,
        )
    }

    async fn member(&self, name: &str, team: &str) -> Member {
        let input = MemberInput {
            name: name.to_string(),
            team_id: team.to_string(),
            mentor_id: None,
            badge_code: None,
            desk_number: None,
        };
        let MemberCreated::Created(member) = self.members().create(input).await.expect("storage")
        else {
            panic!("the member was not made");
        };

        member
    }

    async fn mentor_of(&self, member: &Member) -> Option<String> {
        self.members()
            .read(member.id.clone())
            .await
            .expect("storage")
            .expect("the member")
            .mentor_id
    }

    /// Waits until a statement waits for what a connection holds.
    async fn waits_for(&self, holder: i32) {
        tokio::time::timeout(Duration::from_secs(20), async {
            while !sqlx::query_scalar::<_, bool>(
                "select exists (select from pg_stat_activity where $1 = any(pg_blocking_pids(pid)))",
            )
            .bind(holder)
            .fetch_one(&self.pool)
            .await
            .expect("who waits")
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("a statement that waits, and not a wait without end");
    }
}

/// A member as a write sends it, with a mentor.
fn under(member: &Member, mentor: &Member) -> MemberInput {
    MemberInput {
        name: member.name.clone(),
        team_id: member.team_id.clone(),
        mentor_id: Some(mentor.id.clone()),
        badge_code: None,
        desk_number: None,
    }
}

/// Waits for the other write to be here too. `change` and `parting` cannot
/// await, so a thread is stopped, and the runtime is told: a task it had put
/// aside for this thread, the other write among them, is then run by another.
fn met(both_held: &Barrier) {
    tokio::task::block_in_place(|| both_held.wait());
}

/// Points a member at another as soon as both are held, and says how often it
/// was asked what to write.
async fn pointed(
    members: PostgresMemberRepository,
    member: Member,
    mentor: Member,
    both_held: Arc<Barrier>,
) -> (MemberRevised<()>, usize) {
    let asked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&asked);
    let revised = members
        .revise(member.id.clone(), move |current| {
            // Once: a second time there is nobody to wait for.
            if counted.fetch_add(1, Ordering::SeqCst) == 0 {
                met(&both_held);
            }

            Ok(under(current, &mentor))
        })
        .await
        .expect("an answer, and not a write the database ended");

    (revised, asked.load(Ordering::SeqCst))
}

/// Fails with a revise that locks the whole row (`for update`): each then waits
/// for the row the other holds, and the database ends one of the two. That
/// one is asked again, so what says so is how often each was asked.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_members_can_be_made_each_others_mentor_at_once() {
    let Some(tables) = Tables::made("revises").await else {
        return;
    };
    let (ada, bob) = tables.pair().await;
    let both_held = Arc::new(Barrier::new(2));
    let (first, second) = tokio::join!(
        tokio::spawn(pointed(
            tables.members(),
            ada.clone(),
            bob.clone(),
            Arc::clone(&both_held)
        )),
        tokio::spawn(pointed(
            tables.members(),
            bob.clone(),
            ada.clone(),
            both_held
        )),
    );

    for (revised, asked) in [first.expect("Ada's"), second.expect("Bob's")] {
        assert!(matches!(revised, MemberRevised::Revised(_)), "{revised:?}");
        assert_eq!(asked, 1);
    }
    assert_eq!(tables.mentor_of(&ada).await, Some(bob.id.clone()));
    assert_eq!(tables.mentor_of(&bob).await, Some(ada.id.clone()));
    tables.dropped().await;
}

/// Removes a member as soon as both are held.
async fn parted(
    members: PostgresMemberRepository,
    member: Member,
    both_held: Arc<Barrier>,
) -> MemberRemoved<()> {
    let asked = AtomicUsize::new(0);

    members
        .remove_if(member.id, move |_| {
            if asked.fetch_add(1, Ordering::SeqCst) == 0 {
                met(&both_held);
            }

            Ok(())
        })
        .await
        .expect("an answer, and not a write the database ended")
}

/// Fails with a write the database ended passed on as the error it is. Each
/// remove holds its own record as it asks what points at it, and what does is
/// the record the other holds. One of the two is ended, whatever they lock.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_removes_of_each_others_mentor_are_both_told_so() {
    let Some(tables) = Tables::made("removes").await else {
        return;
    };
    let (ada, bob) = tables.pair().await;
    let alone = || Arc::new(Barrier::new(1));

    pointed(tables.members(), ada.clone(), bob.clone(), alone()).await;
    pointed(tables.members(), bob.clone(), ada.clone(), alone()).await;

    let both_held = Arc::new(Barrier::new(2));
    let (first, second) = tokio::join!(
        tokio::spawn(parted(
            tables.members(),
            ada.clone(),
            Arc::clone(&both_held)
        )),
        tokio::spawn(parted(tables.members(), bob.clone(), both_held)),
    );

    assert_eq!(first.expect("Ada's"), MemberRemoved::Referenced(MENTOR));
    assert_eq!(second.expect("Bob's"), MemberRemoved::Referenced(MENTOR));
    assert_eq!(tables.mentor_of(&ada).await, Some(bob.id.clone()));
    assert_eq!(tables.mentor_of(&bob).await, Some(ada.id.clone()));
    tables.dropped().await;
}

/// Fails with the same of a remove that is asked about nothing first: it is one
/// statement, and holds the record it removes while it asks what points at it.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_remove_that_is_ended_is_made_again() {
    let Some(tables) = Tables::made("one_remove").await else {
        return;
    };
    let (ada, bob) = tables.pair().await;
    let members = tables.members();
    let key = bob.id.clone();
    let removed = ended_once(&tables, &ada, &bob, async move {
        members.remove::<()>(key).await
    })
    .await;

    assert_eq!(
        removed.expect("an answer, and not a write the database ended"),
        MemberRemoved::Referenced(MENTOR)
    );
    assert_eq!(tables.mentor_of(&ada).await, Some(bob.id.clone()));
    tables.dropped().await;
}

/// Has a write that removes Bob ended by the database once, and says what it came
/// to. Ada points at Bob, so to remove Bob is to ask for Ada, who is held.
///
/// The other write is this test's own, on a connection that waits longer than
/// the repository's before it looks for who waits for whom. So it is always
/// the repository's write that the database ends.
async fn ended_once<T: Send + 'static>(
    tables: &Tables,
    ada: &Member,
    bob: &Member,
    removing: impl Future<Output = T> + Send + 'static,
) -> T {
    pointed(
        tables.members(),
        ada.clone(),
        bob.clone(),
        Arc::new(Barrier::new(1)),
    )
    .await;

    let mut beside = tables.pool.begin().await.expect("a transaction");
    let holder: i32 = sqlx::query_scalar("select pg_backend_pid()")
        .fetch_one(&mut *beside)
        .await
        .expect("its number");

    sqlx::raw_sql("set local deadlock_timeout = '60s'")
        .execute(&mut *beside)
        .await
        .expect("a longer wait");
    let holds = "select 1 from members where id = $1::uuid for update";

    sqlx::query(holds)
        .bind(&ada.id)
        .execute(&mut *beside)
        .await
        .expect("Ada held");

    let removing = tokio::spawn(removing);

    tables.waits_for(holder).await;
    // Over once the database has ended the remove.
    sqlx::query(holds)
        .bind(&bob.id)
        .execute(&mut *beside)
        .await
        .expect("Bob held");
    beside.rollback().await.expect("both let go");

    removing.await.expect("the remove")
}

/// The linked project's graph over the same tables.
fn graph(tables: &Tables) -> Arc<Graph> {
    Arc::new(create_graph(
        Repositories {
            teams: PostgresTeamRepository::new(tables.pool.clone()),
            badges: PostgresBadgeRepository::new(tables.pool.clone()),
            desks: PostgresDeskRepository::new(tables.pool.clone()),
            members: tables.members(),
        },
        Unrecorded,
    ))
}

/// What a request that is run is answered.
async fn answered(graph: Arc<Graph>, query: String) -> Value {
    let answer = graph
        .answer(
            GraphBody::Json(json!({ "query": query })),
            Arrived {
                request: "one".to_string(),
                peer: None,
                claimed: None,
            },
        )
        .await
        .expect("an answer, and not a write the database ended");

    assert_eq!(answer.status, 200, "{}", answer.body);
    answer.body
}

/// Fails with a mutation that writes to storage by a way of its own, which nothing
/// makes again: it is then a failure, for a write that could have been made.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_mutation_that_is_ended_is_made_again() {
    let Some(tables) = Tables::made("mutation").await else {
        return;
    };
    let (ada, bob) = tables.pair().await;
    let body = ended_once(
        &tables,
        &ada,
        &bob,
        answered(
            graph(&tables),
            format!(r#"mutation {{ deleteMember(id: "{}") }}"#, bob.id),
        ),
    )
    .await;

    assert_eq!(body["data"], json!({ "deleteMember": null }));
    assert_eq!(body["errors"][0]["extensions"]["error"], "referenced");
    assert_eq!(tables.mentor_of(&ada).await, Some(bob.id.clone()));
    tables.dropped().await;
}

/// Fails with the version a mutation names not handed on, and with one that is
/// looked at before the record is held: more than one is then written.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn of_mutations_held_to_one_version_one_is_written() {
    let Some(tables) = Tables::made("one_version").await else {
        return;
    };
    let (ada, _) = tables.pair().await;
    let read = answered(
        graph(&tables),
        format!(r#"{{ member(id: "{}") {{ etag }} }}"#, ada.id),
    )
    .await;
    let version = read["data"]["member"]["etag"].to_string();
    let writing: Vec<_> = (0..8)
        .map(|at| {
            tokio::spawn(answered(
                graph(&tables),
                format!(
                    r#"mutation {{ reviseMember(id: "{}", input: {{ name: "Ada {at}" }}, ifMatch: {version}) {{ name }} }}"#,
                    ada.id
                ),
            ))
        })
        .collect();
    let mut made = Vec::new();

    for one in writing {
        let body = one.await.expect("a mutation");

        match body["data"]["reviseMember"]["name"].as_str() {
            Some(name) => made.push(name.to_string()),
            None => assert_eq!(
                body["errors"][0]["extensions"]["error"], "changed",
                "{body}"
            ),
        }
    }

    let stored = tables
        .members()
        .read(ada.id.clone())
        .await
        .expect("storage")
        .expect("the member");

    assert_eq!(made, [stored.name]);
    tables.dropped().await;
}

/// Fails with a file that is made again only for a key that was taken or a
/// record that went (`23505`, `23503`). Two files with the same keys, one the
/// other way round, each wait for the key the other has written.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_that_is_ended_is_stored_again() {
    let Some(tables) = Tables::made("files").await else {
        return;
    };
    let mut beside = tables.pool.begin().await.expect("a transaction");
    let holder: i32 = sqlx::query_scalar("select pg_backend_pid()")
        .fetch_one(&mut *beside)
        .await
        .expect("its number");

    sqlx::raw_sql(
        "set local deadlock_timeout = '60s'; insert into badges (code) values ('second')",
    )
    .execute(&mut *beside)
    .await
    .expect("the second key written");

    let badges = PostgresBadgeRepository::new(tables.pool.clone());
    let storing = tokio::spawn(async move {
        badges
            .create_all(
                ["first", "second"]
                    .map(|code| BadgeInput {
                        code: code.to_string(),
                        colour: None,
                    })
                    .to_vec(),
            )
            .await
    });

    tables.waits_for(holder).await;
    // Over once the database has ended the file.
    sqlx::raw_sql("insert into badges (code) values ('first')")
        .execute(&mut *beside)
        .await
        .expect("the first key written");
    beside.commit().await.expect("both stored");

    assert_eq!(
        storing
            .await
            .expect("the file")
            .expect("an answer, and not a write the database ended"),
        BadgeImported::Refused(vec![
            BadgeImportRefusal::Taken(0),
            BadgeImportRefusal::Taken(1)
        ])
    );
    tables.dropped().await;
}
