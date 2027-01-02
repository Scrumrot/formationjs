// Not generated. The smallest server that mounts the generated resources, so
// that the golden spec can put to them, over HTTP, the questions it puts to
// the TypeScript ones.
//
// It listens on a port the system picks and prints it on a line of its own:
// the spec starts one of these per case, with nothing stored, and reads where
// to ask.
//
// Told nothing, it keeps its records in memory. Told a database
// (`GOLDEN_DATABASE_URL`) and a schema of its own to work in
// (`GOLDEN_SCHEMA`), it makes that schema, creates in it the table each
// module's `table.sql` describes, and mounts the Postgres repositories on
// those. The routes are the same routes either way: they are written against
// the repository trait and are never told which they were given.
//
// Told `GOLDEN_APP=linked`, it serves the project in linked/ in their place:
// its app module as generated, with its repositories wired to each other in
// memory, or its migration applied in the schema it was given.
//
// Told `GOLDEN_APP=graphql`, it serves the linked project with `POST /graphql`
// beside its routes, over the same records. Told `GOLDEN_APP=graphql-own`, it
// does the same for eight of its own resources.
//
// Told `GOLDEN_APP=graphql-guarded`, it serves the project in guarded/, with
// `POST /graphql` beside its routes: the linked project's records, with a rule
// on each of them and what is read put on record, and three more to write.
//
// Told `GOLDEN_APP=joined`, it serves the project in joined/ as generated, which
// is the linked project's records under the guarded one's rules, as a federated
// subgraph.
//
// Told `GOLDEN_APP=followed`, it serves the project in followed/, whose lists
// can be followed. That one, the guarded one and the joined one ask who is
// calling, and here a caller is whoever two headers say: see `ByHeader`.

use std::net::SocketAddr;
use std::str::FromStr;

use axum::routing::get;
use axum::{Json, Router};
use golden_rust::app::{Unidentified, Unrecorded};
use golden_rust::followed::app as followed;
use golden_rust::graphql::graph::{Repositories, create_graph};
use golden_rust::graphql::routes::graph_routes;
use golden_rust::guarded::{
    app as guarded, graphql as guarded_graphql, resources as guarded_resources,
};
use golden_rust::joined::app as joined;
use golden_rust::resources::{badges, desks, members, teams};
use golden_rust::{
    app as linked, books, devices, oddities, orders, own_graphql, products, seats, tags, tokens,
    visits,
};
use serde_json::{Value, json};
use sqlx::PgPool;
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tokio::net::TcpListener;

/// Every module's table, as the generator wrote it.
const TABLES: [&str; 9] = [
    include_str!("books/table.sql"),
    include_str!("devices/table.sql"),
    include_str!("oddities/table.sql"),
    include_str!("orders/table.sql"),
    include_str!("products/table.sql"),
    include_str!("seats/table.sql"),
    include_str!("tags/table.sql"),
    include_str!("tokens/table.sql"),
    include_str!("visits/table.sql"),
];

/// The linked project's tables, as its one migration makes them: with the
/// foreign keys between them, which are what the spec asks about.
const LINKED: [&str; 1] = [include_str!("../linked/migrations/0001_create_tables.sql")];

/// A pool on a schema of this process's own, with every table made in it.
async fn database(
    url: &str,
    schema: &str,
    tables: &[&'static str],
) -> Result<PgPool, Box<dyn std::error::Error>> {
    // The schema is made on a connection that is not in it yet, and every
    // connection of the pool is then put in it and nowhere else.
    let outside = PgPoolOptions::new().max_connections(1).connect(url).await?;

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(r#"create schema "{schema}""#)))
        .execute(&outside)
        .await?;
    outside.close().await;

    let pool = PgPoolOptions::new()
        .max_connections(4)
        .connect_with(PgConnectOptions::from_str(url)?.options([("search_path", schema)]))
        .await?;

    for table in tables {
        sqlx::raw_sql(*table).execute(&pool).await?;
    }

    Ok(pool)
}

/// What each module says of its own routes, by the name it is mounted under:
/// its part of an OpenAPI document, which the spec holds to the part the
/// TypeScript module generated from the same schema gives.
fn described(products_at: &str) -> Value {
    json!({
        "books": books::openapi::book_open_api("/books"),
        "devices": devices::openapi::device_open_api("/devices"),
        "oddities": oddities::openapi::oddity_open_api("/oddities"),
        "orders": orders::openapi::order_open_api("/orders"),
        "products": products::openapi::product_open_api(products_at),
        "seats": seats::openapi::seat_open_api("/seats"),
        "tags": tags::openapi::tag_open_api("/tags"),
        "tokens": tokens::openapi::token_open_api("/tokens"),
        "visits": visits::openapi::visit_open_api("/visits"),
    })
}

/// The app the linked project generated, over the storage this process was
/// told of. It puts nothing on record and asks nobody who is calling, as the
/// TypeScript app the spec holds it to is made to.
async fn linked_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => linked::postgres_app_with(
                database(&url, &schema, &LINKED).await?,
                Unrecorded,
                Unidentified,
            ),
            _ => linked::memory_app_with(Unrecorded, Unidentified),
        },
    )
}

/// The linked project's GraphQL, with the routes its records are written by
/// beside it. The project's own app module does not mount it, since a project
/// cannot ask for it yet, and keeps its in-memory repositories to itself. So
/// the routes the spec writes with are nested here, over the same storage.
async fn graphql_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => {
                let pool = database(&url, &schema, &LINKED).await?;
                let graph = create_graph(
                    Repositories {
                        teams: teams::postgres::PostgresTeamRepository::new(pool.clone()),
                        badges: badges::postgres::PostgresBadgeRepository::new(pool.clone()),
                        desks: desks::postgres::PostgresDeskRepository::new(pool.clone()),
                        members: members::postgres::PostgresMemberRepository::new(pool.clone()),
                    },
                    Unrecorded,
                );

                linked::postgres_app_with(pool, Unrecorded, Unidentified)
                    .nest("/graphql", graph_routes(graph))
            }
            _ => {
                let held = linked::memory_repositories();
                let graph = create_graph(
                    Repositories {
                        teams: held.teams.clone(),
                        badges: held.badges.clone(),
                        desks: held.desks.clone(),
                        members: held.members.clone(),
                    },
                    Unrecorded,
                );

                Router::new()
                    .nest("/teams", teams::routes::team_routes(held.teams, Unrecorded))
                    .nest(
                        "/badges",
                        badges::routes::badge_routes(held.badges, Unrecorded),
                    )
                    .nest("/desks", desks::routes::desk_routes(held.desks, Unrecorded))
                    .nest(
                        "/members",
                        members::routes::member_routes(held.members, Unrecorded),
                    )
                    .nest("/graphql", graph_routes(graph))
            }
        },
    )
}

/// GraphQL over eight of this crate's own resources, with the routes their
/// records are written by beside it, over the storage this process was told of.
async fn own_graphql_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => {
                let pool = database(&url, &schema, &TABLES).await?;

                own_graphql_over(own_graphql::graph::Repositories {
                    orders: orders::postgres::PostgresOrderRepository::new(pool.clone()),
                    products: products::postgres::PostgresProductRepository::new(pool.clone()),
                    devices: devices::postgres::PostgresDeviceRepository::new(pool.clone()),
                    seats: seats::postgres::PostgresSeatRepository::new(pool.clone()),
                    tags: tags::postgres::PostgresTagRepository::new(pool.clone()),
                    oddities: oddities::postgres::PostgresOddityRepository::new(pool.clone()),
                    visits: visits::postgres::PostgresVisitRepository::new(pool.clone()),
                    tokens: tokens::postgres::PostgresTokenRepository::new(pool.clone()),
                })
            }
            _ => own_graphql_over(own_graphql::graph::Repositories {
                orders: orders::repository::MemoryOrderRepository::new(),
                products: products::repository::MemoryProductRepository::new(),
                devices: devices::repository::MemoryDeviceRepository::new(),
                seats: seats::repository::MemorySeatRepository::new(),
                tags: tags::repository::MemoryTagRepository::new(),
                oddities: oddities::repository::MemoryOddityRepository::new(),
                visits: visits::repository::MemoryVisitRepository::new(),
                tokens: tokens::repository::MemoryTokenRepository::new(),
            }),
        },
    )
}

/// The two over one storage: a copy of a repository is the same records,
/// whichever kind it is.
fn own_graphql_over<
    R1: orders::repository::OrderRepository + Clone,
    R2: products::repository::ProductRepository + Clone,
    R3: devices::repository::DeviceRepository + Clone,
    R4: seats::repository::SeatRepository + Clone,
    R5: tags::repository::TagRepository + Clone,
    R6: oddities::repository::OddityRepository + Clone,
    R7: visits::repository::VisitRepository + Clone,
    R8: tokens::repository::TokenRepository + Clone,
>(
    held: own_graphql::graph::Repositories<R1, R2, R3, R4, R5, R6, R7, R8>,
) -> Router {
    let graph = own_graphql::graph::create_graph(own_graphql::graph::Repositories {
        orders: held.orders.clone(),
        products: held.products.clone(),
        devices: held.devices.clone(),
        seats: held.seats.clone(),
        tags: held.tags.clone(),
        oddities: held.oddities.clone(),
        visits: held.visits.clone(),
        tokens: held.tokens.clone(),
    });

    Router::new()
        .nest(
            "/orders",
            orders::routes::order_routes(held.orders, orders::handlers::ToOutput),
        )
        .nest(
            "/products",
            products::routes::product_routes(held.products, products::handlers::ToOutput),
        )
        .nest(
            "/devices",
            devices::routes::device_routes(held.devices, devices::handlers::ToOutput),
        )
        .nest(
            "/seats",
            seats::routes::seat_routes(held.seats, seats::handlers::ToOutput),
        )
        .nest(
            "/tags",
            tags::routes::tag_routes(held.tags, tags::handlers::ToOutput),
        )
        .nest(
            "/oddities",
            oddities::routes::oddity_routes(held.oddities, oddities::handlers::ToOutput),
        )
        .nest(
            "/visits",
            visits::routes::visit_routes(held.visits, visits::handlers::ToOutput),
        )
        .nest(
            "/tokens",
            tokens::routes::token_routes(held.tokens, tokens::handlers::ToOutput),
        )
        .nest("/graphql", own_graphql::routes::graph_routes(graph))
}

/// The followed project's tables, as its one migration makes them.
const FOLLOWED: [&str; 1] = [include_str!(
    "../followed/migrations/0001_create_tables.sql"
)];

/// Who is calling a project that asks, for the spec: whoever `x-golden-caller`
/// names, holding the roles `x-golden-roles` lists between commas. Nobody, where
/// the first is not sent. It is no way to identify anybody, and is here because
/// the spec has to be several people and a generated app does not say how.
///
/// Each project has a `Caller` of its own, so it is said once for each. The
/// guarded one and the joined one cannot be told who `out-of-reach` is: what a
/// service answers when whatever knows its callers is down is asked about too.
#[derive(Debug, Clone, Copy)]
struct ByHeader;

impl followed::Identify for ByHeader {
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<followed::Caller, followed::IdentifyError> {
        Ok(match header("x-golden-caller") {
            None => followed::Caller::Anonymous,
            Some(subject) => followed::Caller::Identified {
                subject,
                roles: header("x-golden-roles")
                    .unwrap_or_default()
                    .split(',')
                    .filter(|role| !role.is_empty())
                    .map(str::to_string)
                    .collect(),
                issuer: None,
            },
        })
    }
}

impl guarded::Identify for ByHeader {
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<guarded::Caller, guarded::IdentifyError> {
        match header("x-golden-caller") {
            None => Ok(guarded::Caller::Anonymous),
            Some(subject) if subject == "out-of-reach" => Err("nobody could be asked".into()),
            Some(subject) => Ok(guarded::Caller::Identified {
                subject,
                roles: header("x-golden-roles")
                    .unwrap_or_default()
                    .split(',')
                    .filter(|role| !role.is_empty())
                    .map(str::to_string)
                    .collect(),
                issuer: None,
            }),
        }
    }
}

impl joined::Identify for ByHeader {
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<joined::Caller, joined::IdentifyError> {
        match header("x-golden-caller") {
            None => Ok(joined::Caller::Anonymous),
            Some(subject) if subject == "out-of-reach" => Err("nobody could be asked".into()),
            Some(subject) => Ok(joined::Caller::Identified {
                subject,
                roles: header("x-golden-roles")
                    .unwrap_or_default()
                    .split(',')
                    .filter(|role| !role.is_empty())
                    .map(str::to_string)
                    .collect(),
                issuer: None,
            }),
        }
    }
}

/// The joined project's tables, as its one migration makes them.
const JOINED: [&str; 1] = [include_str!("../joined/migrations/0001_create_tables.sql")];

/// The app the joined project generated, its GraphQL with it, over the storage
/// this process was told of.
async fn joined_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => joined::postgres_app_with(
                database(&url, &schema, &JOINED).await?,
                joined::ToOutput,
                ByHeader,
            ),
            _ => joined::memory_app_with(joined::ToOutput, ByHeader),
        },
    )
}

/// The guarded project's tables, as its one migration makes them.
const GUARDED: [&str; 1] = [include_str!("../guarded/migrations/0001_create_tables.sql")];

/// The guarded project's GraphQL with its routes beside it, over one storage,
/// both asking who is calling the same way and both putting what they are asked
/// on record in the same place. Mounted here for the reason `graphql_app` gives.
async fn guarded_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => {
                let pool = database(&url, &schema, &GUARDED).await?;

                guarded_over(guarded_graphql::graph::Repositories {
                    teams: guarded_resources::teams::postgres::PostgresTeamRepository::new(
                        pool.clone(),
                    ),
                    badges: guarded_resources::badges::postgres::PostgresBadgeRepository::new(
                        pool.clone(),
                    ),
                    desks: guarded_resources::desks::postgres::PostgresDeskRepository::new(
                        pool.clone(),
                    ),
                    members: guarded_resources::members::postgres::PostgresMemberRepository::new(
                        pool.clone(),
                    ),
                    orders: guarded_resources::orders::postgres::PostgresOrderRepository::new(
                        pool.clone(),
                    ),
                    products: guarded_resources::products::postgres::PostgresProductRepository::new(
                        pool.clone(),
                    ),
                    oddities: guarded_resources::oddities::postgres::PostgresOddityRepository::new(
                        pool,
                    ),
                })
            }
            _ => {
                let held = guarded::memory_repositories();

                guarded_over(guarded_graphql::graph::Repositories {
                    teams: held.teams,
                    badges: held.badges,
                    desks: held.desks,
                    members: held.members,
                    orders: held.orders,
                    products: held.products,
                    oddities: held.oddities,
                })
            }
        },
    )
}

fn guarded_over<
    R1: guarded_resources::teams::repository::TeamRepository + Clone,
    R2: guarded_resources::badges::repository::BadgeRepository + Clone,
    R3: guarded_resources::desks::repository::DeskRepository + Clone,
    R4: guarded_resources::members::repository::MemberRepository + Clone,
    R5: guarded_resources::orders::repository::OrderRepository + Clone,
    R6: guarded_resources::products::repository::ProductRepository + Clone,
    R7: guarded_resources::oddities::repository::OddityRepository + Clone,
>(
    held: guarded_graphql::graph::Repositories<R1, R2, R3, R4, R5, R6, R7>,
) -> Router {
    let graph = guarded_graphql::graph::create_graph(
        guarded_graphql::graph::Repositories {
            teams: held.teams.clone(),
            badges: held.badges.clone(),
            desks: held.desks.clone(),
            members: held.members.clone(),
            orders: held.orders.clone(),
            products: held.products.clone(),
            oddities: held.oddities.clone(),
        },
        guarded::ToOutput,
    );

    Router::new()
        .nest(
            "/teams",
            guarded_resources::teams::routes::team_routes(held.teams, guarded::ToOutput, ByHeader),
        )
        .nest(
            "/badges",
            guarded_resources::badges::routes::badge_routes(held.badges, guarded::ToOutput),
        )
        .nest(
            "/desks",
            guarded_resources::desks::routes::desk_routes(held.desks, guarded::ToOutput, ByHeader),
        )
        .nest(
            "/members",
            guarded_resources::members::routes::member_routes(
                held.members,
                guarded::ToOutput,
                ByHeader,
            ),
        )
        .nest(
            "/orders",
            guarded_resources::orders::routes::order_routes(
                held.orders,
                guarded::ToOutput,
                ByHeader,
            ),
        )
        .nest(
            "/products",
            guarded_resources::products::routes::product_routes(
                held.products,
                guarded::ToOutput,
                ByHeader,
            ),
        )
        .nest(
            "/oddities",
            guarded_resources::oddities::routes::oddity_routes(held.oddities, guarded::ToOutput),
        )
        .nest(
            "/graphql",
            guarded_graphql::routes::graph_routes(graph, ByHeader),
        )
}

/// The app the followed project generated, over the storage this process was
/// told of. What it puts on record goes to this process's output, a line each,
/// where the spec reads it.
async fn followed_app() -> Result<Router, Box<dyn std::error::Error>> {
    Ok(
        match (
            std::env::var("GOLDEN_DATABASE_URL"),
            std::env::var("GOLDEN_SCHEMA"),
        ) {
            (Ok(url), Ok(schema)) => followed::postgres_app_with(
                database(&url, &schema, &FOLLOWED).await?,
                followed::ToOutput,
                ByHeader,
            ),
            _ => followed::memory_app_with(followed::ToOutput, ByHeader),
        },
    )
}

/// Serves an app on a port the system picks, and prints the port.
async fn serve(app: Router) -> Result<(), Box<dyn std::error::Error>> {
    let listener = TcpListener::bind("127.0.0.1:0").await?;

    println!("{}", listener.local_addr()?.port());
    // With each connection's address handed to the routes: what puts an
    // attempt on record says where it came from, and reads that from here and
    // from no header. Served without it, an entry has no `peer` and is
    // otherwise the entry it was.
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;

    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    if std::env::var("GOLDEN_APP").as_deref() == Ok("linked") {
        return serve(linked_app().await?).await;
    }

    if std::env::var("GOLDEN_APP").as_deref() == Ok("graphql") {
        return serve(graphql_app().await?).await;
    }

    if std::env::var("GOLDEN_APP").as_deref() == Ok("graphql-own") {
        return serve(own_graphql_app().await?).await;
    }

    if std::env::var("GOLDEN_APP").as_deref() == Ok("graphql-guarded") {
        return serve(guarded_app().await?).await;
    }

    if std::env::var("GOLDEN_APP").as_deref() == Ok("joined") {
        return serve(joined_app().await?).await;
    }

    if std::env::var("GOLDEN_APP").as_deref() == Ok("followed") {
        return serve(followed_app().await?).await;
    }

    // Where the products are mounted, when the spec wants them somewhere other
    // than their own path: below a route with a parameter of its own.
    let products_at = std::env::var("PRODUCTS_AT").unwrap_or_else(|_| "/products".to_string());
    let app = match (
        std::env::var("GOLDEN_DATABASE_URL"),
        std::env::var("GOLDEN_SCHEMA"),
    ) {
        (Ok(url), Ok(schema)) => {
            let pool = database(&url, &schema, &TABLES).await?;

            Router::new()
                .nest(
                    "/orders",
                    orders::routes::order_routes(
                        orders::postgres::PostgresOrderRepository::new(pool.clone()),
                        orders::handlers::ToOutput,
                    ),
                )
                .nest(
                    &products_at,
                    products::routes::product_routes(
                        products::postgres::PostgresProductRepository::new(pool.clone()),
                        products::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/books",
                    books::routes::book_routes(
                        books::postgres::PostgresBookRepository::new(pool.clone()),
                        books::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/devices",
                    devices::routes::device_routes(
                        devices::postgres::PostgresDeviceRepository::new(pool.clone()),
                        devices::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/oddities",
                    oddities::routes::oddity_routes(
                        oddities::postgres::PostgresOddityRepository::new(pool.clone()),
                        oddities::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/seats",
                    seats::routes::seat_routes(
                        seats::postgres::PostgresSeatRepository::new(pool.clone()),
                        seats::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/tags",
                    tags::routes::tag_routes(
                        tags::postgres::PostgresTagRepository::new(pool.clone()),
                        tags::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/tokens",
                    tokens::routes::token_routes(
                        tokens::postgres::PostgresTokenRepository::new(pool.clone()),
                        tokens::handlers::ToOutput,
                    ),
                )
                .nest(
                    "/visits",
                    visits::routes::visit_routes(
                        visits::postgres::PostgresVisitRepository::new(pool),
                        visits::handlers::ToOutput,
                    ),
                )
        }
        _ => Router::new()
            .nest(
                "/orders",
                orders::routes::order_routes(
                    orders::repository::MemoryOrderRepository::new(),
                    orders::handlers::ToOutput,
                ),
            )
            .nest(
                &products_at,
                products::routes::product_routes(
                    products::repository::MemoryProductRepository::new(),
                    products::handlers::ToOutput,
                ),
            )
            .nest(
                "/books",
                books::routes::book_routes(
                    books::repository::MemoryBookRepository::new(),
                    books::handlers::ToOutput,
                ),
            )
            .nest(
                "/devices",
                devices::routes::device_routes(
                    devices::repository::MemoryDeviceRepository::new(),
                    devices::handlers::ToOutput,
                ),
            )
            .nest(
                "/oddities",
                oddities::routes::oddity_routes(
                    oddities::repository::MemoryOddityRepository::new(),
                    oddities::handlers::ToOutput,
                ),
            )
            .nest(
                "/seats",
                seats::routes::seat_routes(
                    seats::repository::MemorySeatRepository::new(),
                    seats::handlers::ToOutput,
                ),
            )
            .nest(
                "/tags",
                tags::routes::tag_routes(
                    tags::repository::MemoryTagRepository::new(),
                    tags::handlers::ToOutput,
                ),
            )
            .nest(
                "/tokens",
                tokens::routes::token_routes(
                    tokens::repository::MemoryTokenRepository::new(),
                    tokens::handlers::ToOutput,
                ),
            )
            .nest(
                "/visits",
                visits::routes::visit_routes(
                    visits::repository::MemoryVisitRepository::new(),
                    visits::handlers::ToOutput,
                ),
            ),
    };
    let parts = described(&products_at);
    let app = app.route("/described", get(move || async move { Json(parts) }));

    serve(app).await
}
