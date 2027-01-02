// The project's own tests: every resource, written to and read back.
//
// Nothing here knows what a task is. Each resource is taken through every
// operation it has with the example generated for it (`app::examples`), so a
// resource added with `formation add` is tested the day it is added, with no
// line written here.
//
// The app is asked in process, with no port. It keeps its records in memory,
// and when `TEST_DATABASE_URL` names a Postgres database it is asked again
// over that, in a schema of its own that the project's migrations set up:
//
//     TEST_DATABASE_URL=postgres://... cargo test
//
// The tests that do open a port (what the app does with a request that is
// still arriving, and how the server takes connections and stops) open it on
// this machine alone.
//
// Who may do what is tested the same way. `app::GRANTS` is what
// formation.config.json says of every operation, so a rule changed there is
// held to on the next run with no line changed here. In a project whose routes
// are open it is empty, and those tests find nothing to ask.

use std::future::Future;
use std::net::SocketAddr;
use std::pin::Pin;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{Body, Bytes};
use axum::extract::ConnectInfo;
use axum::http::{HeaderMap, HeaderValue, Request, StatusCode, header};
use axum::routing::{get, post};
use axum::{Extension, Router};
use golden_app_axum_fullstack_client_certificate::app::{
    self, Arrived, Audit, AuditEntry, AuditError, AuditOperation, Caller, Claimed, Grant, Identify,
    IdentifyError, LinkedExample, ResourceExample, Unrecorded,
};
use golden_app_axum_fullstack_client_certificate::{database, listen, timeout};
use serde_json::{Value, json};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tower::ServiceExt;

/// What the app said: the status, where it said a record now lives, and the body.
struct Answer {
    status: StatusCode,
    location: Option<String>,
    headers: HeaderMap,
    body: Value,
}

/// A caller the tests make up, in place of whatever the server asks: the app
/// is handed who is calling, and what it does about that is what is tested.
#[derive(Clone)]
struct As(Caller);

impl Identify for As {
    async fn identify(
        &self,
        _header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        Ok(self.0.clone())
    }
}

/// Someone who holds every role the project's rules name, and so is let
/// through everywhere: who the tests that are not about being refused call as.
/// In a project whose routes are open nobody is asked who they are.
fn every_role() -> As {
    As(Caller::Identified {
        subject: "a test".to_string(),
        roles: app::ROLES.iter().map(|role| role.to_string()).collect(),
        issuer: None,
    })
}

/// The same someone, let in under an authority that vouched for them: what a
/// way of identifying callers that is told whose word to take says of one.
fn vouched_for() -> As {
    As(Caller::Identified {
        subject: "a test".to_string(),
        roles: app::ROLES.iter().map(|role| role.to_string()).collect(),
        issuer: Some("an authority".to_string()),
    })
}

/// Someone the app could identify, who holds no role at all.
fn no_roles() -> As {
    As(Caller::Identified {
        subject: "a test".to_string(),
        roles: Vec::new(),
        issuer: None,
    })
}

/// A caller taken for whoever one header names, with every role, and for
/// nobody when it reads none. What it reads with is the app's own, which is
/// what the tests of a header sent twice are about.
#[derive(Clone)]
struct NamedBy(&'static str);

impl Identify for NamedBy {
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        Ok(match header(self.0) {
            Some(subject) => Caller::Identified {
                subject,
                roles: app::ROLES.iter().map(|role| role.to_string()).collect(),
                issuer: None,
            },
            None => Caller::Anonymous,
        })
    }
}

/// Whoever is calling cannot be found out: what a way of identifying callers
/// answers when it could not do its work (the keys a token is checked against
/// could not be fetched, say). The service's own failure, and no refusal.
#[derive(Clone)]
struct Unknown;

impl Identify for Unknown {
    async fn identify(
        &self,
        _header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        Err("The provider's keys could not be had.".into())
    }
}

/// A caller the app could not identify: a request that says nothing of who sent it.
fn nobody() -> As {
    As(Caller::Anonymous)
}

/// The app over memory, called by someone who may do everything, keeping no
/// record of what they changed.
fn served() -> Router {
    app::memory_app_with(Unrecorded, every_role())
}

/// Whether anything a resource does asks who is calling.
fn asks(resource: &str) -> bool {
    app::GRANTS
        .iter()
        .filter(|(named, _)| *named == resource)
        .any(|(_, grants)| grants.iter().any(|(_, grant)| *grant != Grant::Anyone))
}

/// One operation tried on a resource, with nothing a record would need: who
/// may is settled before anything else about a request is looked at, so a
/// caller who may not is refused whatever they sent, and one who may is told
/// something else (a 404, a 422).
async fn attempt(app: &Router, resource: &str, operation: &str) -> Answer {
    let collection = format!("/{resource}");
    let one = format!("/{resource}/nothing");

    match operation {
        "list" => send(app, "GET", &collection, None).await,
        "read" => send(app, "GET", &one, None).await,
        "create" => send(app, "POST", &collection, Some(&json!({}))).await,
        "update" => send(app, "PUT", &one, Some(&json!({}))).await,
        "delete" => send(app, "DELETE", &one, None).await,
        other => panic!("{resource} has a rule for \"{other}\", which is no operation"),
    }
}

/// Every operation the project's rules say something of, with what they say.
fn ruled() -> Vec<(&'static str, &'static str, Grant)> {
    app::GRANTS
        .iter()
        .flat_map(|(resource, grants)| {
            grants
                .iter()
                .map(move |(operation, grant)| (*resource, *operation, *grant))
        })
        .collect()
}

async fn send(app: &Router, method: &str, path: &str, body: Option<&Value>) -> Answer {
    let request = Request::builder().method(method).uri(path);
    let request = match body {
        Some(body) => request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())),
        None => request.body(Body::empty()),
    }
    .expect("a request that can be built");

    answer_to(app, request).await
}

/// A write that names the version of the record it means to go over, as
/// `If-Match`.
async fn held(
    app: &Router,
    method: &str,
    path: &str,
    version: &str,
    body: Option<&Value>,
) -> Answer {
    let request = Request::builder()
        .method(method)
        .uri(path)
        .header(header::IF_MATCH, version);
    let request = match body {
        Some(body) => request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())),
        None => request.body(Body::empty()),
    }
    .expect("a request that can be built");

    answer_to(app, request).await
}

/// An `If-Match` that is the version of no record: a service makes its own,
/// and not this one.
const NO_VERSION: &str = "\"the-version-of-no-record\"";

/// A GET with header lines exactly as given: a name and its value, in the
/// order given, and a name as often as it is given.
///
/// A value is handed over as bytes. From a `&str`, `http` takes only visible
/// ASCII and refuses to build the request, and what some of these tests ask
/// is what the service makes of a value that is not: the bytes are what a
/// client would have put on the wire.
async fn sent_with(app: &Router, path: &str, lines: &[(&str, &str)]) -> Answer {
    let request = lines
        .iter()
        .fold(
            Request::builder().method("GET").uri(path),
            |request, (name, value)| {
                request.header(
                    *name,
                    HeaderValue::from_bytes(value.as_bytes())
                        .expect("bytes a header's value can hold"),
                )
            },
        )
        .body(Body::empty())
        .expect("a request that can be built");

    answer_to(app, request).await
}

/// What the app makes of a request.
async fn answer_to(app: &Router, request: Request<Body>) -> Answer {
    let response = app
        .clone()
        .oneshot(request)
        .await
        .expect("an app that answers");
    let status = response.status();
    let headers = response.headers().clone();
    let location = headers
        .get(header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body that can be read");

    Answer {
        status,
        location,
        headers,
        // A body that is not JSON (a 204 has none) is shown as the text it is.
        body: serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned())),
    }
}

/// Whether a record holds everything a body sent, as it was sent. A record
/// may hold more: a key the server minted, a stamp, a default.
fn holds(record: &Value, sent: &Value) -> bool {
    match (record, sent) {
        (Value::Object(record), Value::Object(sent)) => sent
            .iter()
            .all(|(name, value)| record.get(name).is_some_and(|held| holds(held, value))),
        (Value::Array(record), Value::Array(sent)) => {
            record.len() == sent.len()
                && record
                    .iter()
                    .zip(sent)
                    .all(|(held, value)| holds(held, value))
        }
        (Value::Number(record), Value::Number(sent)) => record.as_f64() == sent.as_f64(),
        (record, sent) => record == sent,
    }
}

/// Text as a URL carries it, in a path or in a query.
fn encoded(text: &str) -> String {
    text.bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                char::from(byte).to_string()
            }
            byte => format!("%{byte:02X}"),
        })
        .collect()
}

/// A record's key, as text.
fn key_of(example: &ResourceExample, record: &Value) -> String {
    match &record[example.key] {
        Value::String(key) => key.clone(),
        other => other.to_string(),
    }
}

/// A key as the last part of an address.
fn address(example: &ResourceExample, record: &Value) -> String {
    format!(
        "/{}/{}",
        example.resource,
        encoded(&key_of(example, record))
    )
}

/// What a list says of a query parameter that is not one of its filters.
const NOT_A_FILTER: &str = "Not something this list can be narrowed by";

/// Whether text is a uuid, in either case: what a list narrowed by one takes,
/// and nothing else.
fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(at, byte)| match at {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

/// A list narrowed to each plain value a record holds, which still has the
/// record, and to another, which is empty. Which fields narrow a list is the
/// generator's to say, so every one is tried: each either finds the record or
/// is refused by name.
async fn narrowed_by_what_it_holds(app: &Router, collection: &str, record: &Value) {
    let Value::Object(fields) = record else {
        return;
    };

    for (name, value) in fields {
        // The value as a query spells it, and one of the same kind that this
        // record does not hold. Of a uuid that is another uuid, with its last
        // digit changed: a list narrowed by a uuid refuses text that is not
        // one, and this asks for a record the list does not have.
        let (text, another) = match value {
            Value::String(text) if is_uuid(text) => (
                text.clone(),
                format!(
                    "{}{}",
                    &text[..35],
                    if text.ends_with('0') { '1' } else { '0' }
                ),
            ),
            Value::String(text) => (text.clone(), format!("{text}x")),
            Value::Bool(held) => (held.to_string(), (!held).to_string()),
            Value::Number(number) if number.is_i64() => (
                number.to_string(),
                String::from(if number.as_i64() == Some(0) { "1" } else { "0" }),
            ),
            _ => continue,
        };

        // A list reads these four for itself. A field called one of them is
        // not a filter, whatever kind of value it holds.
        if matches!(name.as_str(), "limit" | "offset" | "after" | "sort") {
            continue;
        }

        let asked = format!("{collection}?{}={}", encoded(name), encoded(&text));
        let narrowed = send(app, "GET", &asked, None).await;

        if narrowed.status == StatusCode::UNPROCESSABLE_ENTITY {
            assert_eq!(
                narrowed.body,
                json!({ "error": "invalid", "issues": [{ "path": name, "message": NOT_A_FILTER }] }),
                "{asked}"
            );
        } else {
            assert_eq!(
                narrowed.status,
                StatusCode::OK,
                "{asked}: {}",
                narrowed.body
            );
            assert_eq!(narrowed.body["total"], json!(1), "{asked}");
            assert_eq!(&narrowed.body["items"][0], record, "{asked}");

            let asked = format!("{collection}?{}={}", encoded(name), encoded(&another));
            let emptied = send(app, "GET", &asked, None).await;

            assert_eq!(emptied.status, StatusCode::OK, "{asked}: {}", emptied.body);
            assert_eq!(emptied.body, json!({ "items": [], "total": 0 }), "{asked}");
        }
    }
}

/// A list narrowed to a range that starts and ends at a value a record holds,
/// which still has the record: both ends are in the range. Which fields have a
/// range is the generator's to say, so every number and every text is tried:
/// each either finds the record or is refused by name, at both ends.
///
/// One record tells little of where a range ends, so this does not ask whether
/// each comparison is right. The generator's own tests ask that. This asks
/// that the two parameters are read, here, in this service: that an end is
/// held to and a wrong name is not passed over.
async fn ranged_by_what_it_holds(app: &Router, collection: &str, record: &Value) {
    let Value::Object(fields) = record else {
        return;
    };

    for (name, value) in fields {
        // The value as a query spells it.
        let text = match value {
            Value::String(text) => text.clone(),
            Value::Number(number) => number.to_string(),
            _ => continue,
        };
        let (from, to) = (format!("{name}.from"), format!("{name}.to"));
        let between = |least: &str, most: &str| {
            format!(
                "{collection}?{}={}&{}={}",
                encoded(&from),
                encoded(least),
                encoded(&to),
                encoded(most)
            )
        };
        let asked = between(&text, &text);
        let ranged = send(app, "GET", &asked, None).await;

        if ranged.status == StatusCode::UNPROCESSABLE_ENTITY {
            assert_eq!(
                ranged.body,
                json!({ "error": "invalid", "issues": [{ "path": from, "message": NOT_A_FILTER }, { "path": to, "message": NOT_A_FILTER }] }),
                "{asked}"
            );
            continue;
        }

        assert_eq!(ranged.status, StatusCode::OK, "{asked}: {}", ranged.body);
        assert_eq!(ranged.body["total"], json!(1), "{asked}");
        assert_eq!(&ranged.body["items"][0], record, "{asked}");

        // A whole number has a next one, and from there on the list is empty:
        // an end that was read and then passed over would still find the
        // record. Only a number of ordinary size, whose next is one a query
        // can spell.
        let next = value
            .as_i64()
            .filter(|held| (-1_000_000..1_000_000).contains(held))
            .map(|held| (held + 1).to_string());

        if let Some(next) = next {
            let asked = between(&next, &next);
            let emptied = send(app, "GET", &asked, None).await;

            assert_eq!(emptied.status, StatusCode::OK, "{asked}: {}", emptied.body);
            assert_eq!(emptied.body, json!({ "items": [], "total": 0 }), "{asked}");
        }
    }

    // An end of a range of nothing the list has is refused, as a filter by
    // nothing it has is.
    let asked = format!("{collection}?no-such-field.from=1");
    let unknown = send(app, "GET", &asked, None).await;

    assert_eq!(unknown.status, StatusCode::UNPROCESSABLE_ENTITY, "{asked}");
    assert_eq!(
        unknown.body,
        json!({ "error": "invalid", "issues": [{ "path": "no-such-field.from", "message": NOT_A_FILTER }] }),
        "{asked}"
    );
}

/// A list narrowed to the records whose text contains what a record holds,
/// with A to Z the other way round, which still has the record: the letters A
/// to Z match in either case. With one more letter after it, it is empty.
/// Which fields can be asked is the generator's to say, so every text is
/// tried: each either finds the record or is refused by name.
async fn contained_by_what_it_holds(app: &Router, collection: &str, record: &Value) {
    let Value::Object(fields) = record else {
        return;
    };

    for (name, value) in fields {
        let Value::String(text) = value else {
            continue;
        };

        // Past this, the text is refused for its length, which says nothing
        // of whether it was looked for.
        if text.chars().count() >= 200 {
            continue;
        }

        let parameter = format!("{name}.contains");
        let swapped: String = text
            .chars()
            .map(|letter| {
                if letter.is_ascii_uppercase() {
                    letter.to_ascii_lowercase()
                } else {
                    letter.to_ascii_uppercase()
                }
            })
            .collect();
        let asked = format!("{collection}?{}={}", encoded(&parameter), encoded(&swapped));
        let contained = send(app, "GET", &asked, None).await;

        if contained.status == StatusCode::UNPROCESSABLE_ENTITY {
            assert_eq!(
                contained.body,
                json!({ "error": "invalid", "issues": [{ "path": parameter, "message": NOT_A_FILTER }] }),
                "{asked}"
            );
            continue;
        }

        assert_eq!(
            contained.status,
            StatusCode::OK,
            "{asked}: {}",
            contained.body
        );
        assert_eq!(contained.body["total"], json!(1), "{asked}");
        assert_eq!(&contained.body["items"][0], record, "{asked}");

        let asked = format!(
            "{collection}?{}={}",
            encoded(&parameter),
            encoded(&format!("{text}x"))
        );
        let emptied = send(app, "GET", &asked, None).await;

        assert_eq!(emptied.status, StatusCode::OK, "{asked}: {}", emptied.body);
        assert_eq!(emptied.body, json!({ "items": [], "total": 0 }), "{asked}");
    }
}

/// What a list says of a `sort` that names nothing it can be put in order of.
const NOT_A_SORT: &str = "Not something this list can be sorted by";

/// A list put in order of each field a record holds, smallest first and then
/// largest first, which still has the record. Which fields a list can be put
/// in order of is the generator's to say, so every one is tried: each either
/// lists the record or is refused at `sort`.
///
/// One record is in no order, so this does not ask whether the order is right.
/// The generator's own tests ask that. This asks that `sort` is read, here, in
/// this service: that a name is answered and a wrong one is not passed over.
async fn sorted_by_what_it_holds(app: &Router, collection: &str, record: &Value) {
    let Value::Object(fields) = record else {
        return;
    };

    let mut answered = 0;

    for name in fields.keys() {
        for by in [name.clone(), format!("-{name}")] {
            let asked = format!("{collection}?sort={}", encoded(&by));
            let sorted = send(app, "GET", &asked, None).await;

            if sorted.status == StatusCode::UNPROCESSABLE_ENTITY {
                assert_eq!(
                    sorted.body,
                    json!({ "error": "invalid", "issues": [{ "path": "sort", "message": NOT_A_SORT }] }),
                    "{asked}"
                );
            } else {
                assert_eq!(sorted.status, StatusCode::OK, "{asked}: {}", sorted.body);
                assert_eq!(sorted.body["total"], json!(1), "{asked}");
                assert_eq!(&sorted.body["items"][0], record, "{asked}");
                answered += 1;
            }
        }
    }

    // Every list has something to be sorted by, so those were not all refusals.
    assert!(answered > 0, "{collection}: nothing it can be sorted by");

    // A name the list does not have is refused. Passed over, it would be
    // answered with a list in an order nobody asked for, which looks exactly
    // like an answer.
    let asked = format!("{collection}?sort=no-such-field");
    let unknown = send(app, "GET", &asked, None).await;

    assert_eq!(unknown.status, StatusCode::UNPROCESSABLE_ENTITY, "{asked}");
    assert_eq!(
        unknown.body,
        json!({ "error": "invalid", "issues": [{ "path": "sort", "message": NOT_A_SORT }] }),
        "{asked}"
    );
}

/// One resource through every operation it has, with nothing but its example.
async fn life_of(app: &Router, example: &ResourceExample) {
    let has = |operation: &str| example.operations.contains(&operation);
    let collection = format!("/{}", example.resource);

    if !has("create") {
        // Nothing can be written, so what there is to ask is that it lists.
        if has("list") {
            let listed = send(app, "GET", &collection, None).await;

            assert_eq!(listed.status, StatusCode::OK, "{collection}: list");
        }
        return;
    }

    let created = send(app, "POST", &collection, Some(&example.create)).await;

    assert_eq!(
        created.status,
        StatusCode::CREATED,
        "{collection}: create answered {}",
        created.body
    );
    assert!(
        holds(&created.body, &example.create),
        "{collection}: the created record {} does not hold what was sent {}",
        created.body,
        example.create
    );

    let one = address(example, &created.body);

    assert_eq!(
        created.location.as_deref(),
        Some(one.as_str()),
        "{collection}: location"
    );

    if has("read") {
        let read = send(app, "GET", &one, None).await;

        assert_eq!(read.status, StatusCode::OK, "{one}: read");
        assert_eq!(read.body, created.body, "{one}: read");
    }

    if has("list") {
        let listed = send(app, "GET", &collection, None).await;

        assert_eq!(listed.status, StatusCode::OK, "{collection}: list");
        assert_eq!(listed.body["total"], json!(1), "{collection}: list");
        assert_eq!(listed.body["items"][0], created.body, "{collection}: list");

        // A parameter the list does not have is refused. Passed over, a filter
        // that was misspelled would be answered with every record.
        let unknown = send(app, "GET", &format!("{collection}?no-such-field=1"), None).await;

        assert_eq!(
            unknown.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{collection}: a parameter it does not have"
        );
        assert_eq!(
            unknown.body,
            json!({ "error": "invalid", "issues": [{ "path": "no-such-field", "message": NOT_A_FILTER }] }),
            "{collection}: a parameter it does not have"
        );
        narrowed_by_what_it_holds(app, &collection, &created.body).await;
        ranged_by_what_it_holds(app, &collection, &created.body).await;
        contained_by_what_it_holds(app, &collection, &created.body).await;
        sorted_by_what_it_holds(app, &collection, &created.body).await;
    }

    if has("update") {
        let replaced = send(app, "PUT", &one, Some(&example.replace)).await;

        assert_eq!(
            replaced.status,
            StatusCode::OK,
            "{one}: replace answered {}",
            replaced.body
        );
        assert!(
            holds(&replaced.body, &example.replace),
            "{one}: the replaced record {} does not hold what was sent {}",
            replaced.body,
            example.replace
        );
        assert_eq!(
            replaced.body[example.key], created.body[example.key],
            "{one}: a replace keeps the key"
        );

        // Revised with nothing named, it still holds what the replace wrote.
        // Revised with every field of the first body, it holds that again: a
        // revise puts in place what it is sent and keeps the rest.
        let untouched = send(app, "PATCH", &one, Some(&json!({}))).await;

        assert_eq!(
            untouched.status,
            StatusCode::OK,
            "{one}: a revise with nothing answered {}",
            untouched.body
        );
        assert!(
            holds(&untouched.body, &example.replace),
            "{one}: revised with nothing, the record {} no longer holds {}",
            untouched.body,
            example.replace
        );

        let revised = send(app, "PATCH", &one, Some(&example.create)).await;

        assert_eq!(
            revised.status,
            StatusCode::OK,
            "{one}: revise answered {}",
            revised.body
        );
        assert!(
            holds(&revised.body, &example.create),
            "{one}: the revised record {} does not hold what was sent {}",
            revised.body,
            example.create
        );
        assert_eq!(
            revised.body[example.key], created.body[example.key],
            "{one}: a revise keeps the key"
        );

        if has("read") {
            let read = send(app, "GET", &one, None).await;

            assert_eq!(read.body, revised.body, "{one}: read once revised");
        }

        // And what is no object names no fields: it is refused, as on a replace.
        assert_eq!(
            send(app, "PATCH", &one, Some(&json!([]))).await.status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{one}: a revise with what is not an object"
        );
    }

    // A write may name the version of the record it means to go over: the
    // `ETag` an answer carried, sent back as `If-Match`. One that names a
    // version the record is not is refused and writes nothing, which is what
    // keeps a form that was opened an hour ago from undoing what somebody
    // saved since. And one that names the version the record is goes through.
    if has("update") {
        assert_eq!(
            held(app, "PUT", &one, NO_VERSION, Some(&example.replace))
                .await
                .status,
            StatusCode::PRECONDITION_FAILED,
            "{one}: a replace held to a version the record is not"
        );
        assert_eq!(
            held(app, "PATCH", &one, NO_VERSION, Some(&json!({})))
                .await
                .status,
            StatusCode::PRECONDITION_FAILED,
            "{one}: a revise held to a version the record is not"
        );
    }

    if has("delete") {
        assert_eq!(
            held(app, "DELETE", &one, NO_VERSION, None).await.status,
            StatusCode::PRECONDITION_FAILED,
            "{one}: a delete held to a version the record is not"
        );

        // Still there, and deleted by a request that names no version.
        assert_eq!(
            send(app, "DELETE", &one, None).await.status,
            StatusCode::NO_CONTENT,
            "{one}: delete"
        );
        assert_eq!(
            send(app, "DELETE", &one, None).await.status,
            StatusCode::NOT_FOUND,
            "{one}: delete again"
        );

        if has("read") {
            assert_eq!(
                send(app, "GET", &one, None).await.status,
                StatusCode::NOT_FOUND,
                "{one}: read once deleted"
            );
        }

        // And created again, to be deleted by a request that names the
        // version it is: the one its create was answered with. The two
        // deletes are two statements in a database, and each is run here.
        let again = send(app, "POST", &collection, Some(&example.create)).await;

        assert_eq!(
            again.status,
            StatusCode::CREATED,
            "{collection}: created again, answered {}",
            again.body
        );

        let second = address(example, &again.body);
        let version = again
            .headers
            .get(header::ETAG)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_else(|| panic!("{collection}: a create answered with no ETag"))
            .to_string();

        assert_eq!(
            held(app, "DELETE", &second, &version, None).await.status,
            StatusCode::NO_CONTENT,
            "{second}: a delete held to the version the record is"
        );

        if has("read") {
            assert_eq!(
                send(app, "GET", &second, None).await.status,
                StatusCode::NOT_FOUND,
                "{second}: read once deleted"
            );
        }
    }
}

/// A record of a resource for another's to point at, made from that
/// resource's own example, and its key.
///
/// `making` is what it is made for, outermost first. Two resources that each
/// need the other first have no first record, and a test that went round
/// after one would not end: that is said, with the way round. Boxed, because
/// a record that needs another is made by `standing`, which makes these.
fn made<'a>(
    app: &'a Router,
    resource: &'a str,
    making: Vec<&'a str>,
) -> Pin<Box<dyn Future<Output = Value> + 'a>> {
    Box::pin(async move {
        assert!(
            !making.contains(&resource),
            "{} needs {resource}: no record of any of them can be the first. Let one of the fields that point be null or left out, in its schema.",
            making.join(" needs ")
        );

        let example = match app::linked()
            .into_iter()
            .find(|one| one.example.resource == resource)
        {
            Some(needing) => standing(app, &needing, making.clone()).await,
            None => app::examples()
                .into_iter()
                .find(|one| one.resource == resource)
                .unwrap_or_else(|| {
                    panic!(
                        "{} needs a record of {resource}, and src/app.rs publishes no example of one: it cannot be created through the API, or the run that generated it said what its schema left out.",
                        making.join(" needs ")
                    )
                }),
        };
        let created = send(app, "POST", &format!("/{resource}"), Some(&example.create)).await;

        assert_eq!(
            created.status,
            StatusCode::CREATED,
            "a record of {resource}, for another to point at: {}",
            created.body
        );

        created.body[example.key].clone()
    })
}

/// An example that needs other records first, made ready to send: a record
/// of each resource it needs is created, and its key is put in the field of
/// both bodies that points at it. What comes back is an example like any
/// other.
async fn standing<'a>(
    app: &'a Router,
    linked: &LinkedExample,
    making: Vec<&'a str>,
) -> ResourceExample {
    let mut keys = Vec::new();

    for need in linked.needs {
        let within = making
            .iter()
            .copied()
            .chain([linked.example.resource])
            .collect();

        keys.push((need.field, made(app, need.of, within).await));
    }

    let pointed = |body: &Value| {
        let mut body = body.clone();

        if let Some(fields) = body.as_object_mut() {
            for (field, key) in &keys {
                fields.insert((*field).to_owned(), key.clone());
            }
        }
        body
    };

    ResourceExample {
        resource: linked.example.resource,
        key: linked.example.key,
        operations: linked.example.operations,
        create: pointed(&linked.example.create),
        replace: pointed(&linked.example.replace),
        refused: linked.example.refused.clone(),
    }
}

/// What holds one record to another, asked of a resource whose records
/// point: a record that names one there is not is refused, with the field,
/// and a record that is pointed at is not deleted, and the answer says what
/// points.
///
/// In Postgres a foreign key keeps both. In memory nothing would, so each
/// repository asks the next (`memory_repositories`, in src/app.rs), and this
/// is asked of both: a test that passes in memory on a write the database
/// refuses is worse than no test.
async fn held_to(app: &Router, linked: &LinkedExample) {
    let collection = format!("/{}", linked.example.resource);
    let first = linked.needs.first().map(|need| need.field);

    // As published, every field that points holds a key of the right kind
    // and of no record. The first of them, in the schema's order, is what is
    // said.
    let astray = send(app, "POST", &collection, Some(&linked.example.create)).await;

    assert_eq!(
        astray.status,
        StatusCode::UNPROCESSABLE_ENTITY,
        "{collection}: a create that points at nothing answered {}",
        astray.body
    );
    assert_eq!(astray.body["error"], json!("invalid"), "{collection}");
    assert_eq!(
        astray.body["issues"][0]["path"].as_str(),
        first,
        "{collection}: {}",
        astray.body
    );

    let ready = standing(app, linked, Vec::new()).await;
    let created = send(app, "POST", &collection, Some(&ready.create)).await;

    assert_eq!(
        created.status,
        StatusCode::CREATED,
        "{collection}: create answered {}",
        created.body
    );

    for need in linked.needs {
        let deletes = app::examples()
            .into_iter()
            .chain(app::linked().into_iter().map(|one| one.example))
            .find(|one| one.resource == need.of)
            .is_some_and(|other| other.operations.contains(&"delete"));

        // Only where the other can be deleted at all: one that cannot is not
        // deleted from under anything.
        if !deletes {
            continue;
        }

        let key = match &ready.create[need.field] {
            Value::String(key) => key.clone(),
            other => other.to_string(),
        };
        let pointed_at = format!("/{}/{}", need.of, encoded(&key));
        let refused = send(app, "DELETE", &pointed_at, None).await;

        assert_eq!(
            refused.status,
            StatusCode::CONFLICT,
            "DELETE {pointed_at}, which a record of {collection} points at, answered {}",
            refused.body
        );
        assert_eq!(refused.body["error"], json!("referenced"), "{pointed_at}");
        assert_eq!(
            refused.body["by"]["field"],
            json!(need.field),
            "{pointed_at}"
        );
    }

    // Still there, and still what it was made as.
    if linked.example.operations.contains(&"read") {
        let one = address(&linked.example, &created.body);
        let read = send(app, "GET", &one, None).await;

        assert_eq!(read.status, StatusCode::OK, "{one}: read");
        assert_eq!(read.body, created.body, "{one}: read");
    }
}

/// A number as JavaScript writes it, which is how a list's CSV writes one: the
/// TypeScript and the Rust output write the same file. A whole number held as
/// a fraction has no `.0`; from 10^21 up and under 10^-6 the power of ten is
/// written, with a sign before a positive one; nought is `0`.
fn javascript_number(number: &serde_json::Number) -> String {
    match number.as_f64() {
        Some(value) if number.is_f64() => {
            if value == 0.0 {
                return String::from("0");
            }
            if (1e-6..1e21).contains(&value.abs()) {
                return value.to_string();
            }

            let written = format!("{value:e}");

            match written.split_once('e') {
                Some((digits, power)) if !power.starts_with('-') => format!("{digits}e+{power}"),
                _ => written,
            }
        }
        _ => number.to_string(),
    }
}

/// A value's JSON, with its numbers as JavaScript writes them.
fn javascript_json(value: &Value) -> String {
    match value {
        Value::Number(number) => javascript_number(number),
        Value::Array(items) => format!(
            "[{}]",
            items
                .iter()
                .map(javascript_json)
                .collect::<Vec<_>>()
                .join(",")
        ),
        Value::Object(fields) => format!(
            "{{{}}}",
            fields
                .iter()
                .map(|(name, value)| format!(
                    "{}:{}",
                    Value::from(name.as_str()),
                    javascript_json(value)
                ))
                .collect::<Vec<_>>()
                .join(",")
        ),
        value => value.to_string(),
    }
}

/// A value as a cell of the CSV a list is answered with, written here from the
/// rules and not taken from the app, which is what is held to them. Nothing is
/// an empty cell and empty text is `""`; a number and a true or false are
/// written bare; a list or an object is its JSON. Text a spreadsheet would run
/// as a formula (it starts with `=`, `+`, `-`, `@`, a tab or a carriage
/// return, with or without quotes of its own before that) has a `'` put
/// before it, and text is quoted where it holds a quote, a comma or a line
/// break, starts or ends with a space, or is empty.
///
/// `as_json` is whether the column is one whose text is its JSON, quotes and
/// all, because it may hold something that is not text. The app says which those
/// are (`TEXT_AS_JSON`): a record does not, and either cell would be right in
/// the other's column.
fn csv_cell(value: &Value, as_json: bool) -> String {
    let text = match value {
        Value::Null => return String::new(),
        Value::Bool(held) => return held.to_string(),
        Value::Number(number) => return javascript_number(number),
        Value::String(text) if !as_json => text.clone(),
        value => javascript_json(value),
    };
    let guarded = text
        .trim_start_matches('\'')
        .starts_with(['=', '+', '-', '@', '\t', '\r']);
    let text = if guarded { format!("'{text}") } else { text };

    if guarded
        || text.is_empty()
        || text.contains(['"', ',', '\r', '\n'])
        || text.starts_with(' ')
        || text.ends_with(' ')
    {
        format!("\"{}\"", text.replace('"', "\"\""))
    } else {
        text
    }
}

/// Whether a column of a resource's CSV is one whose text is its JSON.
fn is_text_as_json(resource: &str, column: &str) -> bool {
    app::TEXT_AS_JSON
        .iter()
        .any(|(of, columns)| *of == resource && columns.contains(&column))
}

/// The cells of a CSV, a row at a time, each as the text it was written as,
/// quotes and all. Every row ends with CR LF, the last one too.
fn csv_rows(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut characters = text.chars().peekable();

    while let Some(character) = characters.next() {
        if quoted {
            cell.push(character);
            if character == '"' {
                match characters.next_if_eq(&'"') {
                    Some(doubled) => cell.push(doubled),
                    None => quoted = false,
                }
            }
            continue;
        }
        match character {
            '"' => {
                quoted = true;
                cell.push(character);
            }
            ',' => row.push(std::mem::take(&mut cell)),
            '\r' if characters.next_if_eq(&'\n').is_some() => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            character => cell.push(character),
        }
    }
    assert!(
        cell.is_empty() && row.is_empty() && !quoted,
        "a CSV whose last row does not end in CR LF: {text:?}"
    );

    rows
}

/// What a request for a list as CSV is answered with: the status, the headers
/// and the file.
async fn exported(app: &Router, path: &str) -> (StatusCode, HeaderMap, String) {
    let request = Request::builder()
        .method("GET")
        .uri(path)
        .header(header::ACCEPT, "text/csv")
        .body(Body::empty())
        .expect("a request that can be built");
    let response = app
        .clone()
        .oneshot(request)
        .await
        .expect("an app that answers");
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body that can be read");

    (
        status,
        headers,
        String::from_utf8(bytes.to_vec()).expect("a CSV that is UTF-8"),
    )
}

/// A header's value as text, or nothing.
fn said<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers
        .get(name)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
}

/// A resource's list asked for as CSV, beside the same list as JSON: the
/// example's record, and as many again as its text fields have, each with one
/// of them holding what a spreadsheet would run. The file has to be the JSON
/// list written as CSV, row for row and cell for cell, for the whole list,
/// for the list narrowed by each field that narrows it and put in order by
/// each that orders it, and for a page of it.
async fn export_of(app: &Router, example: &ResourceExample) {
    let collection = format!("/{}", example.resource);
    let created = send(app, "POST", &collection, Some(&example.create)).await;

    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);

    // A field of the example's that is text, holding a formula. One that is
    // the record's key, or that the schema holds to a pattern or a list of
    // values, may refuse it: such a body lists nothing, and is passed over.
    let mut guarded = 0;
    // Of those, the ones whose column has its text written bare.
    let mut guarded_bare = 0;

    if let Value::Object(fields) = &example.create {
        for (name, value) in fields {
            if !value.is_string() {
                continue;
            }

            let mut body = fields.clone();

            body.insert(name.clone(), json!("=SUM(1,2)"));
            if send(app, "POST", &collection, Some(&Value::Object(body)))
                .await
                .status
                == StatusCode::CREATED
            {
                guarded += 1;
                if !is_text_as_json(example.resource, name) {
                    guarded_bare += 1;
                }
            }
        }
    }

    let Value::Object(record) = &created.body else {
        panic!("a record: {}", created.body);
    };
    let mut queries = vec![String::new(), String::from("limit=1")];

    for (name, value) in record {
        queries.push(format!("sort=-{}", encoded(name)));

        // Narrowed to the example's own value of each plain field, which
        // leaves out a record whose text was changed for a formula. Refused by
        // name where the field does not narrow the list, as JSON and as CSV.
        let text = match value {
            Value::String(text) => text.clone(),
            Value::Bool(held) => held.to_string(),
            Value::Number(number) if number.is_i64() => number.to_string(),
            _ => continue,
        };

        if !matches!(name.as_str(), "limit" | "offset" | "after" | "sort") {
            queries.push(format!("{}={}", encoded(name), encoded(&text)));
        }
    }

    for query in &queries {
        let path = if query.is_empty() {
            collection.clone()
        } else {
            format!("{collection}?{query}")
        };
        let listed = send(app, "GET", &path, None).await;
        let (status, headers, text) = exported(app, &path).await;

        assert_eq!(status, listed.status, "{path} as CSV: {text}");
        if listed.status != StatusCode::OK {
            // Refused as CSV in the words it is refused in as JSON.
            assert_eq!(
                serde_json::from_str::<Value>(&text).ok(),
                Some(listed.body.clone()),
                "{path} as CSV"
            );
            continue;
        }

        assert_eq!(
            said(&headers, header::CONTENT_TYPE.as_str()),
            "text/csv; charset=utf-8",
            "{path}"
        );
        assert_eq!(
            said(&headers, header::CONTENT_DISPOSITION.as_str()),
            format!("attachment; filename=\"{}.csv\"", example.resource),
            "{path}"
        );
        assert_eq!(
            said(&headers, "x-total-count"),
            listed.body["total"].to_string(),
            "{path}"
        );
        assert!(
            said(&headers, header::VARY.as_str()).eq_ignore_ascii_case("accept"),
            "{path}"
        );

        let file = text
            .strip_prefix('\u{FEFF}')
            .unwrap_or_else(|| panic!("{path} as CSV, after a BOM: {text:?}"));
        let rows = csv_rows(file);
        let (columns, cells) = rows.split_first().expect("a header row");
        let items = listed.body["items"].as_array().cloned().unwrap_or_default();

        // A column for every field a record shows, and the rows those records.
        for item in &items {
            if let Value::Object(fields) = item {
                for name in fields.keys() {
                    assert!(columns.contains(name), "{path}: no column for {name}");
                }
            }
        }

        let expected: Vec<Vec<String>> = items
            .iter()
            .map(|item| {
                columns
                    .iter()
                    .map(|column| {
                        csv_cell(
                            item.get(column).unwrap_or(&Value::Null),
                            is_text_as_json(example.resource, column),
                        )
                    })
                    .collect()
            })
            .collect();

        assert_eq!(cells, expected.as_slice(), "{path} as CSV");
    }

    // The whole list holds every record that was made, the guarded ones too.
    let (_, headers, text) = exported(app, &collection).await;

    assert_eq!(said(&headers, "x-total-count"), (1 + guarded).to_string());
    // Guarded where it is written bare. As JSON it starts with a quote, which no
    // spreadsheet runs, and is held to its cell above.
    if guarded_bare > 0 {
        assert!(text.contains("\"'=SUM(1,2)\""), "{text}");
    }
}

/// Text a file has to carry back as it was: what a spreadsheet would run, with
/// and without the `'` the way out guards it with, a number written as text,
/// the characters CSV itself is made of, a space a reader might trim, and
/// empty text, which is not the same as nothing.
const AWKWARD: [&str; 9] = [
    "=1+1", "'=1", "''-1", "-5", "a,b", "a\"b", "a\r\nb", " leading", "",
];

/// A file of records sent to a create, and the whole answer.
async fn send_file(app: &Router, path: &str, csv: &str) -> Answer {
    let request = Request::builder()
        .method("POST")
        .uri(path)
        .header(header::CONTENT_TYPE, "text/csv; charset=utf-8")
        .body(Body::from(csv.to_owned()))
        .expect("a request that can be built");
    let response = app
        .clone()
        .oneshot(request)
        .await
        .expect("an app that answers");
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body that can be read");

    Answer {
        status,
        location: headers
            .get(header::LOCATION)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned),
        headers,
        body: serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    }
}

/// A record as it is compared once it has been through a file: the fields
/// the file did not carry (a key the server mints, the moments it stamps) are
/// not, and nothing is the same as null. A cell that is empty is a field left
/// out where the field may be, and so a null comes back as nothing there.
fn comparable(record: &Value, carried: &[String]) -> String {
    let kept: serde_json::Map<String, Value> = record
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(name, value)| carried.contains(name) && !value.is_null())
        .map(|(name, value)| (name.clone(), value.clone()))
        .collect();

    // A map's keys are in order: the same record is the same text.
    Value::Object(kept).to_string()
}

/// The records of a list, each as `comparable` has it, in order.
async fn compared(app: &Router, collection: &str, carried: &[String]) -> Vec<String> {
    // The longest page there is: more records than that are not made here.
    let listed = send(app, "GET", &format!("{collection}?limit=200"), None).await;
    let mut records: Vec<String> = listed.body["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|item| comparable(item, carried))
        .collect();

    records.sort();
    records
}

/// The way out, then the way back in: the example's record, and one for each
/// text field of it holding each of the awkward texts above, or null, are
/// listed as a file; the file is taken in by `into`, which holds nothing, and
/// its list is then the first one's, record for record. A body a field
/// refuses (a key, a pattern, a list of values) lists nothing, and is passed
/// over.
async fn round_trip_of(app: &Router, into: &Router, example: &ResourceExample) {
    let collection = format!("/{}", example.resource);
    let created = send(app, "POST", &collection, Some(&example.create)).await;

    assert_eq!(created.status, StatusCode::CREATED, "{}", created.body);

    let mut sent = 1;

    if let Value::Object(fields) = &example.create {
        for (name, value) in fields {
            if !value.is_string() {
                continue;
            }
            for held in AWKWARD.iter().map(|text| json!(text)).chain([Value::Null]) {
                let mut body = fields.clone();

                body.insert(name.clone(), held);
                if send(app, "POST", &collection, Some(&Value::Object(body)))
                    .await
                    .status
                    == StatusCode::CREATED
                {
                    sent += 1;
                }
            }
        }
    }

    let (_, _, file) = exported(app, &collection).await;
    let file = file.trim_start_matches('\u{feff}');
    let rows = csv_rows(file);
    let header = rows.first().cloned().unwrap_or_default();
    // The first row alone, which stores nothing: a file of no records, or the
    // columns a record is shown with and not created with, named at row 1.
    let probe = send_file(into, &collection, &format!("{}\r\n", header.join(","))).await;
    let shown_only: Vec<String> = if probe.status == StatusCode::UNPROCESSABLE_ENTITY {
        probe.body["issues"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|issue| issue["row"] == json!(1))
            .filter_map(|issue| issue["path"].as_str().map(str::to_owned))
            .collect()
    } else {
        assert_eq!(
            (probe.status, &probe.body),
            (StatusCode::CREATED, &json!({ "created": 0 }))
        );
        Vec::new()
    };
    let kept: Vec<usize> = (0..header.len())
        .filter(|index| !shown_only.contains(&header[*index]))
        .collect();
    let line = |row: &Vec<String>| -> String {
        let cells: Vec<&str> = kept
            .iter()
            .map(|index| row.get(*index).map_or("", String::as_str))
            .collect();

        cells.join(",")
    };
    let sending: String = rows
        .iter()
        .map(|row| format!("{}\r\n", line(row)))
        .collect();

    // The same file with one row too many cells long after the rest: refused,
    // at that row, and none of the good rows before it stored. A row is a
    // record and not a line, though a cell may hold a line break.
    assert_eq!(rows.len(), sent + 1);

    let spoiled = send_file(
        into,
        &collection,
        &format!("{sending}{},x\r\n", line(&rows[1])),
    )
    .await;

    assert_eq!(
        (spoiled.status, &spoiled.body),
        (
            StatusCode::UNPROCESSABLE_ENTITY,
            &json!({
                "error": "invalid",
                "issues": [{
                    "row": sent + 2,
                    "path": "",
                    "message": "Has more cells than the first row has columns",
                }],
                "total": 1,
            })
        ),
        "{} with a row too long",
        example.resource
    );
    assert_eq!(
        send(into, "GET", &collection, None).await.body["total"],
        json!(0),
        "{} stored part of a file it refused",
        example.resource
    );

    let taken = send_file(into, &collection, &sending).await;

    assert_eq!(
        (taken.status, &taken.body),
        (StatusCode::CREATED, &json!({ "created": sent })),
        "{} taken back in",
        example.resource
    );

    let carried: Vec<String> = header
        .into_iter()
        .filter(|name| !shown_only.contains(name))
        .collect();

    assert_eq!(
        compared(into, &collection, &carried).await,
        compared(app, &collection, &carried).await,
        "{} taken back in",
        example.resource
    );
}

/// A pool on a schema of its own in the database `TEST_DATABASE_URL` names,
/// set up by the project's migrations, with the pool it was made from, to drop
/// it with: `None` where no database is named. One for each test that asks,
/// so that what one makes is nothing another finds in a list.
async fn migrated(label: &str) -> Option<(sqlx::PgPool, sqlx::PgPool, String)> {
    let url = std::env::var("TEST_DATABASE_URL").ok()?;
    let schema = format!("test_{}_{label}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema to test in");

    let pool = PgPoolOptions::new()
        .max_connections(4)
        .connect_with(
            PgConnectOptions::from_str(&url)
                .expect("a database URL")
                .options([("search_path", schema.as_str())]),
        )
        .await
        .expect("a pool on the schema");

    database::migrate(&pool, "migrations", &|_| {})
        .await
        .expect("migrations that apply");

    Some((outside, pool, schema))
}

/// The schema `migrated` made, dropped, and its pools closed.
async fn dropped(outside: sqlx::PgPool, pool: sqlx::PgPool, schema: &str) {
    pool.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;
}

#[tokio::test]
async fn it_says_it_is_up() {
    let answer = send(&app::memory_app(), "GET", "/health", None).await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(answer.body, json!({ "ok": true }));
}

#[tokio::test]
async fn it_describes_itself_and_every_resource_it_serves_is_in_the_description() {
    // Nothing to ask, and not a failure, where the app serves no description:
    // taking "openapi" out of formation.config.json is a supported way to run
    // this project.
    let Some(path) = app::OPENAPI_PATH else {
        return;
    };
    let answer = send(&app::memory_app(), "GET", path, None).await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(answer.body["openapi"], json!("3.1.0"));
    assert_eq!(answer.body["info"]["title"], json!(env!("CARGO_PKG_NAME")));

    let described: Vec<&String> = answer.body["paths"]
        .as_object()
        .map(|paths| paths.keys().collect())
        .unwrap_or_default();

    // A resource is described at its own path (list, create), at paths beneath
    // it (`/tasks/{taskKey}`), or both, depending on its operations.
    for resource in app::RESOURCES {
        let own = format!("/{resource}");
        let beneath = format!("/{resource}/");

        assert!(
            described
                .iter()
                .any(|path| **path == own || path.starts_with(&beneath)),
            "{resource} is served and not described"
        );
    }

    // And what it says of a path is something: a part that could not be read
    // would be null there.
    assert!(
        answer.body["paths"]
            .as_object()
            .is_some_and(|paths| paths.values().all(Value::is_object))
    );
}

#[tokio::test]
async fn every_resource_has_an_example_to_be_tested_with() {
    // A resource with no example is one nothing here writes to. That is right
    // for one that takes no writes, and worth knowing about for any other. One
    // whose example needs another record first is in `linked`.
    let exampled: Vec<&str> = app::examples()
        .iter()
        .map(|example| example.resource)
        .chain(app::linked().iter().map(|linked| linked.example.resource))
        .collect();

    for resource in app::RESOURCES {
        assert!(
            exampled.contains(&resource),
            "{resource} has no generated example: state `examples` in its schema"
        );
    }
}

#[tokio::test]
async fn every_resource_lives_a_whole_life_in_memory() {
    for example in app::examples() {
        life_of(&served(), &example).await;
    }
}

/// The resources that can be listed and written to, whose list is asked for
/// as a file.
fn exporting() -> Vec<ResourceExample> {
    app::examples()
        .into_iter()
        .filter(|example| {
            example.operations.contains(&"list") && example.operations.contains(&"create")
        })
        .collect()
}

#[tokio::test]
async fn every_list_is_answered_as_csv_in_memory() {
    for example in exporting() {
        export_of(&served(), &example).await;
    }
}

#[tokio::test]
async fn every_list_is_answered_as_csv_in_postgres() {
    for (index, example) in exporting().iter().enumerate() {
        let Some((outside, pool, schema)) = migrated(&format!("csv_{index}")).await else {
            eprintln!("TEST_DATABASE_URL is not set: a list as CSV was not tested in Postgres");
            return;
        };

        export_of(
            &app::postgres_app_with(pool.clone(), Unrecorded, every_role()),
            example,
        )
        .await;
        dropped(outside, pool, &schema).await;
    }
}

#[tokio::test]
async fn every_list_is_taken_back_in_as_it_was_in_memory() {
    for example in exporting() {
        round_trip_of(&served(), &served(), &example).await;
    }
}

#[tokio::test]
async fn every_list_is_taken_back_in_as_it_was_in_postgres() {
    for (index, example) in exporting().iter().enumerate() {
        // Two schemas: the one listed from, and an empty one taken into.
        let Some((outside, pool, schema)) = migrated(&format!("out_{index}")).await else {
            eprintln!("TEST_DATABASE_URL is not set: a file taken in was not tested in Postgres");
            return;
        };
        let Some((other, into, empty)) = migrated(&format!("in_{index}")).await else {
            return;
        };

        round_trip_of(
            &app::postgres_app_with(pool.clone(), Unrecorded, every_role()),
            &app::postgres_app_with(into.clone(), Unrecorded, every_role()),
            example,
        )
        .await;
        dropped(outside, pool, &schema).await;
        dropped(other, into, &empty).await;
    }
}

// The other half of what a schema says: what is kept out. Each case is the
// example with one thing wrong with it, and the answer has to name the field it
// is wrong with, which is what puts a message beside the right control. Every
// case is asked before any is judged, so that a failure lists each rule that is
// not held to and not only the first.
#[tokio::test]
async fn a_body_that_breaks_any_one_rule_is_refused_and_told_where() {
    let app = served();

    for example in app::examples() {
        if !example.operations.contains(&"create") {
            continue;
        }

        let mut let_in = Vec::new();

        for case in example.refused.as_array().into_iter().flatten() {
            let field = case["field"].as_str().unwrap_or_default();
            let mut body = example.create.clone();

            if let Some(fields) = body.as_object_mut() {
                fields.remove(field);
                if let Some(value) = case.get("value") {
                    fields.insert(field.to_owned(), value.clone());
                }
            }

            let collection = format!("/{}", example.resource);
            let answer = send(&app, "POST", &collection, Some(&body)).await;
            let inside = format!("{field}.");
            let named = answer.body["issues"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|issue| issue["path"].as_str())
                .any(|path| path == field || path.starts_with(&inside));

            if answer.status != StatusCode::UNPROCESSABLE_ENTITY || !named {
                let_in.push(format!("{case}: {} {}", answer.status, answer.body));
            }
        }

        assert!(
            let_in.is_empty(),
            "{}: not refused, or not by name:\n{}",
            example.resource,
            let_in.join("\n")
        );
    }
}

#[tokio::test]
async fn a_key_that_cannot_be_decoded_names_no_record() {
    let app = served();

    for example in app::examples() {
        if !example.operations.contains(&"read") {
            continue;
        }

        let answer = send(&app, "GET", &format!("/{}/%zz", example.resource), None).await;

        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{}", example.resource);
        assert_eq!(answer.body, json!({ "error": "not_found" }));
    }
}

#[tokio::test]
async fn a_body_that_is_not_json_is_told_so() {
    let app = served();

    for example in app::examples() {
        if !example.operations.contains(&"create") {
            continue;
        }

        let request = Request::builder()
            .method("POST")
            .uri(format!("/{}", example.resource))
            // Called JSON, which is what has it read at all: one that is
            // called anything else is refused for that, unread (415).
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from("{ not json"))
            .expect("a request that can be built");
        let response = app
            .clone()
            .oneshot(request)
            .await
            .expect("an app that answers");

        assert_eq!(
            response.status(),
            StatusCode::BAD_REQUEST,
            "{}",
            example.resource
        );
    }
}

/// Where a test keeps what the app puts on record, to read it back.
#[derive(Clone, Default)]
struct Kept(Arc<Mutex<Vec<AuditEntry>>>);

impl Audit for Kept {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        self.0
            .lock()
            .expect("entries nobody panicked holding")
            .push(entry);

        Ok(())
    }
}

/// Whether this project puts every read on record beside every change: what
/// `"audit"` under `"server"` in formation.config.json says. Read from the
/// config, and not asked of the app: the app is what is being held to it, and
/// one generated without regard to the setting would be asked what it does
/// and agreed with.
///
/// Without the mark some editors begin a file with (U+FEFF), here and where
/// the rules are read below: formation takes it off the same file, and
/// `serde_json` refuses it.
fn keeps_reads() -> bool {
    let config: Value = serde_json::from_str(
        include_str!("../formation.config.json").trim_start_matches('\u{feff}'),
    )
    .expect("a formation.config.json that is JSON");

    config["server"]["audit"] == "reads-and-writes"
}

/// What an entry calls an operation, where the project puts it on record at
/// all. A delete is `remove`. The two that read are there only in a project
/// that keeps reads.
fn recorded_as(operation: &str) -> Option<&'static str> {
    match operation {
        "create" => Some("create"),
        "update" => Some("update"),
        "delete" => Some("remove"),
        "list" if keeps_reads() => Some("list"),
        "read" if keeps_reads() => Some("read"),
        _ => None,
    }
}

/// An entry as it is written out, with what was tried put in by its name.
///
/// By name, because the two operations that read are ones the app has only
/// where the project keeps reads, and this file is compiled against either
/// app: it cannot say `AuditOperation::Read` and still compile against an app
/// that has no such thing. What is compared is what whoever reads the record
/// is given.
fn written(operation: &str, entry: &AuditEntry) -> Value {
    let mut written = serde_json::to_value(entry).expect("an entry that can be written out");

    written["operation"] = json!(operation);

    written
}

/// How a request arrived, in an entry a test builds to compare with: nothing
/// said. An entry also says which request it was and where it came from, and
/// the first of those is different for every request there has ever been. So
/// the tests of what was asked and what it was answered leave that out of both
/// sides (`entries`), and it has tests of its own, below.
fn unsaid() -> Arrived {
    Arrived {
        request: String::new(),
        peer: None,
        claimed: None,
    }
}

/// Everything a test's app put on record, in order, as it was put there.
fn whole(kept: &Kept) -> Vec<AuditEntry> {
    kept.0
        .lock()
        .expect("entries nobody panicked holding")
        .clone()
}

/// The same, with how each request arrived left out, and how many records a
/// list handed over: what was asked for, of which record, by whom, and what
/// it was answered with. See `unsaid`.
fn entries(kept: &Kept) -> Vec<AuditEntry> {
    whole(kept)
        .into_iter()
        .map(|entry| AuditEntry {
            returned: None,
            created: None,
            arrived: unsaid(),
            ..entry
        })
        .collect()
}

/// The same again, as it is written out.
fn on_record(kept: &Kept) -> Vec<Value> {
    entries(kept)
        .iter()
        .map(|entry| serde_json::to_value(entry).expect("an entry that can be written out"))
        .collect()
}

/// Somewhere that keeps nothing and says so.
#[derive(Clone)]
struct Lost;

impl Audit for Lost {
    async fn record(&self, _entry: AuditEntry) -> Result<(), AuditError> {
        Err("there is nowhere to keep it".into())
    }
}

/// Somewhere that keeps nothing of what was only read, and says so: every
/// other entry it takes. Told apart by what an entry is written out as,
/// because this file is compiled against an app with no operation that reads
/// to name as well (see `written`).
#[derive(Clone)]
struct LostReads;

impl Audit for LostReads {
    async fn record(&self, entry: AuditEntry) -> Result<(), AuditError> {
        let written = serde_json::to_value(&entry).expect("an entry that can be written out");

        match written["operation"].as_str() {
            Some("list" | "read") => Err("there is nowhere to keep it".into()),
            _ => Ok(()),
        }
    }
}

/// Every operation formation.config.json itself states a rule for, with the
/// rule as it is written there. It is `ruled` counted a second way: the tests
/// of who may are made of what the app publishes (`app::GRANTS`), and a loop
/// over nothing passes. An app that published no rule where the config has
/// one would be held to nothing and found to be fine. So the two are
/// compared, and what is asserted is then counted against this.
fn stated() -> Vec<(&'static str, Value)> {
    // Which rule of a resource's "access" says who an operation is open to,
    // nearest first.
    const COVERED_BY: [(&str, &[&str]); 5] = [
        ("list", &["list", "read"]),
        ("read", &["read"]),
        ("create", &["create", "write"]),
        ("update", &["update", "write"]),
        ("delete", &["delete", "write"]),
    ];

    let config: Value = serde_json::from_str(
        include_str!("../formation.config.json").trim_start_matches('\u{feff}'),
    )
    .expect("a formation.config.json that is JSON");

    config["resources"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|resource| {
            // No operations named is every operation.
            let named = resource["operations"]
                .as_array()
                .filter(|named| !named.is_empty());

            COVERED_BY
                .iter()
                .filter(move |(operation, _)| {
                    named.is_none_or(|named| named.iter().any(|name| name == operation))
                })
                .filter_map(move |(operation, rules)| {
                    rules
                        .iter()
                        .map(|rule| &resource["access"][*rule])
                        .find(|grant| !grant.is_null())
                        .map(|grant| (*operation, grant.clone()))
                })
        })
        .collect()
}

/// Whether an operation is one of the two that read.
fn reads(operation: &str) -> bool {
    matches!(operation, "list" | "read")
}

#[tokio::test]
async fn every_attempt_to_change_a_record_is_put_on_record() {
    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);

        if !has("create") {
            continue;
        }

        let kept = Kept::default();
        let app = app::memory_app_with(kept.clone(), every_role());
        let collection = format!("/{}", example.resource);
        // By whom, for a resource that asks who is calling. One whose every
        // operation is open to anyone asks nobody, and has nobody to name.
        let caller = asks(example.resource).then(|| every_role().0);
        let entry = |operation: &str, key: Option<&str>, status| {
            written(
                operation,
                &AuditEntry {
                    resource: example.resource,
                    // Named above, as it is written out.
                    operation: AuditOperation::Create,
                    key: key.map(str::to_string),
                    caller: caller.clone(),
                    status,
                    returned: None,
                    created: None,
                    arrived: unsaid(),
                },
            )
        };
        let created = send(&app, "POST", &collection, Some(&example.create)).await;
        let key = key_of(&example, &created.body);
        let one = address(&example, &created.body);
        // A create is told its record's key by nobody: the one on record is
        // the one the record got.
        let mut expected = vec![entry("create", Some(&key), 201)];

        // What is refused was tried, and who tried what they may not is half
        // of what such a record is read for. It made no record, so it names none.
        send(&app, "POST", &collection, Some(&json!([]))).await;
        expected.push(entry("create", None, 422));

        // And so is one refused for what it called its body, which was not
        // read: on record as the 415 it was answered with. (One refused for
        // the site its page is of reaches no route, and is on no record:
        // that is `listen::serve`'s, and this app is asked without it.)
        answer_to(
            &app,
            Request::builder()
                .method("POST")
                .uri(&collection)
                .header(header::CONTENT_TYPE, "text/plain;charset=UTF-8")
                .body(Body::from(example.create.to_string()))
                .expect("a request that can be built"),
        )
        .await;
        expected.push(entry("create", None, 415));

        if has("read") {
            // Reading changes nothing. It leaves nothing either, unless the
            // project says reads are kept, and then it is on record among
            // the changes, where it happened.
            send(&app, "GET", &one, None).await;

            if keeps_reads() {
                expected.push(entry("read", Some(&key), 200));
            }
        }

        if has("update") {
            send(&app, "PUT", &one, Some(&example.replace)).await;
            expected.push(entry("update", Some(&key), 200));
            send(&app, "PATCH", &one, Some(&json!({}))).await;
            expected.push(entry("revise", Some(&key), 200));
        }

        if has("delete") {
            send(&app, "DELETE", &one, None).await;
            expected.push(entry("remove", Some(&key), 204));
            // The record an address names is on record as the address named
            // it, whether or not there was one.
            send(&app, "DELETE", &one, None).await;
            expected.push(entry("remove", Some(&key), 404));
        }

        assert_eq!(
            on_record(&kept),
            expected,
            "{collection}: what was put on record"
        );
    }
}

// Reading is on record where the project says so
// (`"audit": "reads-and-writes"` under `"server"` in formation.config.json),
// and nowhere else: an entry for each read is most of what is then kept. Where
// it is, a list and a record read are on record as a change is: who asked, for
// what, and what they were answered. The record that was not there is in it
// as much as one that was, and so is a list that was asked for wrongly. Which
// records a list handed over is not, and neither is anything asked of the
// service itself.
#[tokio::test]
async fn what_is_only_read_is_on_record_exactly_where_the_project_says_so() {
    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);
        let kept = Kept::default();
        let app = app::memory_app_with(kept.clone(), every_role());
        let collection = format!("/{}", example.resource);
        let caller = asks(example.resource).then(|| every_role().0);
        let entry = |operation: &str, key: Option<&str>, status| {
            written(
                operation,
                &AuditEntry {
                    resource: example.resource,
                    // Named above, as it is written out.
                    operation: AuditOperation::Create,
                    key: key.map(str::to_string),
                    caller: caller.clone(),
                    status,
                    returned: None,
                    created: None,
                    arrived: unsaid(),
                },
            )
        };
        let mut expected = Vec::new();

        // Nobody's record: an entry for each health check would be a line
        // every few seconds for as long as the service runs.
        send(&app, "GET", "/health", None).await;

        for path in [app::OPENAPI_PATH, app::CALLER_PATH].into_iter().flatten() {
            send(&app, "GET", path, None).await;
        }

        if has("list") {
            send(&app, "GET", &collection, None).await;
            expected.push(entry("list", None, 200));
            send(&app, "GET", &format!("{collection}?no-such-field=1"), None).await;
            expected.push(entry("list", None, 422));
        }

        if has("read") {
            send(&app, "GET", &format!("{collection}/nothing"), None).await;
            expected.push(entry("read", Some("nothing"), 404));
        }

        assert_eq!(
            on_record(&kept),
            if keeps_reads() { expected } else { Vec::new() },
            "{collection}: what was put on record of what was only read"
        );
    }
}

#[tokio::test]
async fn an_attempt_that_cannot_be_put_on_record_is_answered_as_failed() {
    let app = app::memory_app_with(Lost, every_role());

    for example in app::examples() {
        if !example.operations.contains(&"create") {
            continue;
        }

        let collection = format!("/{}", example.resource);
        let answer = send(&app, "POST", &collection, Some(&example.create)).await;

        // Nobody is told a change went through that nothing has on record.
        assert_eq!(
            answer.status,
            StatusCode::INTERNAL_SERVER_ERROR,
            "{collection}: create with nowhere to put it on record"
        );
    }
}

// And a read, where reads are kept. One that could not be put on record is
// not answered with what it asked for: a record handed over with no entry
// that says to whom is the one thing keeping reads is there to prevent. So
// the answer is a failure, and nothing a record holds is in it. Where reads
// are not kept nothing is asked of the record for them, and the same two
// requests show that what is looked for here is there to be found: each is
// answered with all of it.
#[tokio::test]
async fn a_read_that_cannot_be_put_on_record_is_answered_as_failed_with_nothing_of_a_record() {
    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);

        if !has("create") {
            continue;
        }

        let app = app::memory_app_with(LostReads, every_role());
        let collection = format!("/{}", example.resource);
        let created = send(&app, "POST", &collection, Some(&example.create)).await;

        assert_eq!(created.status, StatusCode::CREATED, "{collection}");

        // Each thing the record holds, as it is written in an answer.
        let held: Vec<String> = created
            .body
            .as_object()
            .expect("a record that is an object")
            .iter()
            .map(|(name, value)| format!("{}:{value}", Value::String(name.clone())))
            .collect();
        let one = address(&example, &created.body);
        let asked = [("list", &collection), ("read", &one)];

        for (operation, path) in asked.into_iter().filter(|(operation, _)| has(operation)) {
            let answer = send(&app, "GET", path, None).await;
            // As it was sent: text that is not JSON as that text, and not
            // as JSON would quote it.
            let said = match &answer.body {
                Value::String(text) => text.clone(),
                body => body.to_string(),
            };
            let there: Vec<&String> = held.iter().filter(|part| said.contains(*part)).collect();

            if keeps_reads() {
                assert_eq!(
                    answer.status,
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "{operation} {path}: with nowhere to put it on record"
                );
                assert!(
                    there.is_empty(),
                    "{operation} {path}: answered as failed, and with {there:?}"
                );
            } else {
                assert_eq!(answer.status, StatusCode::OK, "{operation} {path}");
                assert_eq!(
                    there.len(),
                    held.len(),
                    "{operation} {path}: what a record holds, in {said}"
                );
            }
        }
    }
}

// A key is on record as the address named it, however long it is. Nothing
// between a request and its handler may give up on a key for its length: no
// handler would then say the record is not there, and nothing would be kept
// of the attempt to change it.
#[tokio::test]
async fn what_is_tried_by_a_key_300_characters_long_is_on_record_as_the_404_it_was() {
    let long = "k".repeat(300);

    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);
        let kept = Kept::default();
        let app = app::memory_app_with(kept.clone(), every_role());
        let one = format!("/{}/{long}", example.resource);
        let caller = asks(example.resource).then(|| every_role().0);
        let entry = |operation: &str| {
            written(
                operation,
                &AuditEntry {
                    resource: example.resource,
                    // Named above, as it is written out.
                    operation: AuditOperation::Create,
                    key: Some(long.clone()),
                    caller: caller.clone(),
                    status: 404,
                    returned: None,
                    created: None,
                    arrived: unsaid(),
                },
            )
        };
        let mut answered = Vec::new();
        let mut expected = Vec::new();

        if has("read") {
            answered.push(send(&app, "GET", &one, None).await.status);

            if keeps_reads() {
                expected.push(entry("read"));
            }
        }

        if has("update") {
            answered.push(send(&app, "PUT", &one, Some(&example.replace)).await.status);
            expected.push(entry("update"));
            answered.push(send(&app, "PATCH", &one, Some(&json!({}))).await.status);
            expected.push(entry("revise"));
        }

        if has("delete") {
            answered.push(send(&app, "DELETE", &one, None).await.status);
            expected.push(entry("remove"));
        }

        assert!(
            answered
                .iter()
                .all(|status| *status == StatusCode::NOT_FOUND),
            "{}: a key of {} characters was answered {answered:?}",
            example.resource,
            long.len()
        );
        assert_eq!(
            on_record(&kept),
            expected,
            "{}: what was put on record of a long key",
            example.resource
        );
    }
}

#[tokio::test]
async fn it_has_rules_for_every_resource_where_callers_are_identified_and_for_none_where_they_are_not()
 {
    for resource in app::RESOURCES {
        assert_eq!(
            app::GRANTS.iter().any(|(named, _)| *named == resource),
            app::AUTHENTICATION.is_some(),
            "{resource}: whether it has rules"
        );
    }
}

// Every test of who may walks the rules the app publishes, and passes when
// it is given none. So a rule the config states and the app left out would
// be a route nobody is refused at, with every test here passing.
#[tokio::test]
async fn it_is_asked_about_every_rule_the_config_states_and_about_no_other() {
    let mut published: Vec<String> = ruled()
        .into_iter()
        .map(|(_, operation, grant)| {
            let grant = match grant {
                Grant::Anyone => json!("anyone"),
                Grant::SignedIn => json!("signed-in"),
                Grant::Roles(roles) => json!(roles),
            };

            json!([operation, grant]).to_string()
        })
        .collect();
    let mut stated: Vec<String> = stated()
        .into_iter()
        .map(|(operation, grant)| json!([operation, grant]).to_string())
        .collect();

    // Whichever resource each is of, and in whatever order they are listed.
    published.sort();
    stated.sort();

    assert_eq!(published, stated);
}

#[tokio::test]
async fn a_caller_it_cannot_identify_is_told_what_to_come_back_with() {
    let app = app::memory_app_with(Unrecorded, nobody());

    for (resource, operation, grant) in ruled() {
        let answer = attempt(&app, resource, operation).await;

        if grant == Grant::Anyone {
            // Open to anyone is open to somebody who is nobody.
            assert!(
                ![StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN].contains(&answer.status),
                "{operation} {resource}: {}",
                answer.status
            );
        } else {
            assert_eq!(
                answer.status,
                StatusCode::UNAUTHORIZED,
                "{operation} {resource}"
            );
            assert_eq!(answer.body, json!({ "error": "unauthenticated" }));
            // A 401 has to say what would have been accepted (RFC 9110, 15.5.2).
            assert!(
                answer.headers.contains_key(header::WWW_AUTHENTICATE),
                "{operation} {resource}: a 401 that names no scheme"
            );
        }
    }
}

#[tokio::test]
async fn a_caller_who_holds_none_of_its_roles_is_told_they_may_not() {
    let app = app::memory_app_with(Unrecorded, no_roles());

    for (resource, operation, grant) in ruled() {
        let answer = attempt(&app, resource, operation).await;

        if matches!(grant, Grant::Roles(_)) {
            assert_eq!(
                answer.status,
                StatusCode::FORBIDDEN,
                "{operation} {resource}"
            );
            assert_eq!(answer.body, json!({ "error": "forbidden" }));
        } else {
            // Signed in is enough, whatever roles they hold.
            assert!(
                ![StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN].contains(&answer.status),
                "{operation} {resource}: {}",
                answer.status
            );
        }
    }
}

// The app is handed how to find out who is calling. An entry point that
// forgot to has an app that knows nobody, and that has to mean every guarded
// route is closed, not open.
#[tokio::test]
async fn it_takes_every_caller_for_nobody_when_it_is_not_handed_a_way_to_find_out() {
    let app = app::memory_app();

    for (resource, operation, grant) in ruled() {
        if grant != Grant::Anyone {
            assert_eq!(
                attempt(&app, resource, operation).await.status,
                StatusCode::UNAUTHORIZED,
                "{operation} {resource}"
            );
        }
    }
}

#[tokio::test]
async fn it_answers_who_is_calling_exactly_where_callers_are_identified() {
    assert_eq!(app::CALLER_PATH.is_some(), app::AUTHENTICATION.is_some());

    let Some(path) = app::CALLER_PATH else {
        return;
    };
    // Whoever asks is told what the routes go by, and nobody is an answer
    // like any other: a page learns from it that it has to send someone to
    // sign in.
    let known = send(
        &app::memory_app_with(Unrecorded, no_roles()),
        "GET",
        path,
        None,
    )
    .await;
    let unknown = send(
        &app::memory_app_with(Unrecorded, nobody()),
        "GET",
        path,
        None,
    )
    .await;

    assert_eq!(known.status, StatusCode::OK);
    assert_eq!(
        known.body,
        json!({ "kind": "identified", "subject": "a test", "roles": [] })
    );
    assert_eq!(unknown.status, StatusCode::OK);
    assert_eq!(unknown.body, json!({ "kind": "anonymous" }));
    // The next request may come from somebody else.
    assert_eq!(
        known
            .headers
            .get(header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("no-store")
    );
}

// Who vouched for a caller is part of who they are: told where it is known,
// and left out, not written as nothing, where it is not (the case above).
#[tokio::test]
async fn it_answers_with_who_vouched_for_a_caller_where_that_is_known() {
    let Some(path) = app::CALLER_PATH else {
        return;
    };
    let known = send(
        &app::memory_app_with(Unrecorded, vouched_for()),
        "GET",
        path,
        None,
    )
    .await;

    assert_eq!(
        known.body["issuer"],
        json!("an authority"),
        "{}",
        known.body
    );
    assert_eq!(known.body["subject"], json!("a test"));
}

// And it is on record with what they tried to change: the same name under
// another authority is not the same proof of who somebody is.
#[tokio::test]
async fn who_vouched_for_a_caller_is_on_record_with_what_they_tried_to_change() {
    for (resource, operation, grant) in ruled() {
        if operation != "delete" || grant == Grant::Anyone {
            continue;
        }

        let kept = Kept::default();

        attempt(
            &app::memory_app_with(kept.clone(), vouched_for()),
            resource,
            operation,
        )
        .await;

        assert_eq!(
            entries(&kept),
            [AuditEntry {
                resource,
                operation: AuditOperation::Remove,
                key: Some("nothing".to_string()),
                caller: Some(vouched_for().0),
                // Let through, to find no record by that name.
                status: 404,
                returned: None,
                created: None,
                arrived: unsaid(),
            }],
            "{operation} {resource}: what was put on record"
        );
    }
}

// ---- How a request arrived ---------------------------------------------------
//
// Every entry also says which request it was and where it came from
// (`Arrived`, in src/app.rs). Two kinds of thing are in that, and they are
// kept apart: what this service knows for itself (an id it made, and the
// address its own connection came from), and what the request's headers said,
// which is the word of whoever wrote them. The tests above leave all of it
// out of what they compare (`entries`), so these are what holds it.

/// An attempt to change a record that comes to nothing, which every project
/// puts on record whatever else it keeps: a record that is not there,
/// deleted, or failing that a body no resource takes. `None` in a project
/// with nothing to change, which has nothing to put on record either.
fn an_attempt() -> Option<(&'static str, String, Option<Value>)> {
    app::examples().into_iter().find_map(|example| {
        let has = |operation: &str| example.operations.contains(&operation);

        if has("delete") {
            Some(("DELETE", format!("/{}/nothing", example.resource), None))
        } else if has("create") {
            Some(("POST", format!("/{}", example.resource), Some(json!([]))))
        } else {
            None
        }
    })
}

/// How one such attempt arrived, as the app put it on record, with what it
/// was answered. The request carries the header lines given, a name as often
/// as it is given, and is put to the app in process once `served` has had
/// its say about the app: that is where a test stands in for a server, which
/// is what tells a request where its connection came from.
async fn arrival_of(
    caller: As,
    served: impl FnOnce(Router) -> Router,
    lines: &[(&str, &str)],
) -> Option<(Answer, Arrived)> {
    let (method, path, body) = an_attempt()?;
    let kept = Kept::default();
    let app = served(app::memory_app_with(kept.clone(), caller));
    let request = lines.iter().fold(
        Request::builder().method(method).uri(&path),
        |request, (name, value)| {
            request.header(
                *name,
                HeaderValue::from_bytes(value.as_bytes()).expect("bytes a header's value can hold"),
            )
        },
    );
    let request = match &body {
        Some(body) => request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string())),
        None => request.body(Body::empty()),
    }
    .expect("a request that can be built");
    let answer = answer_to(&app, request).await;
    let mut whole = whole(&kept);

    assert_eq!(whole.len(), 1, "{method} {path}: one entry for one request");

    whole.pop().map(|entry| (answer, entry.arrived))
}

/// The id an answer names its request by, where it names one.
fn named_in(answer: &Answer) -> Option<&str> {
    answer
        .headers
        .get("x-request-id")
        .and_then(|value| value.to_str().ok())
}

/// Whether text is an id as this service makes one: a random UUID (version
/// 4), in lower case.
fn made_here(id: &str) -> bool {
    id.len() == 36
        && id.char_indices().all(|(at, character)| match at {
            8 | 13 | 18 | 23 => character == '-',
            14 => character == '4',
            _ => character.is_ascii_digit() || ('a'..='f').contains(&character),
        })
}

/// What a request's headers said, when all they said that is kept is where
/// it was forwarded for.
fn forwarded_for(addresses: &str) -> Option<Claimed> {
    Some(Claimed {
        forwarded_for: Some(addresses.to_string()),
        request_id: None,
        trace_id: None,
    })
}

#[tokio::test]
async fn every_entry_names_its_request_by_an_id_made_here_and_so_does_the_answer() {
    // Somebody who may, and somebody the app could not identify: a request
    // that was refused is the one whose id somebody is most likely to quote.
    for caller in [every_role(), nobody()] {
        let Some((answer, arrived)) = arrival_of(caller.clone(), |app| app, &[]).await else {
            return;
        };

        assert!(
            made_here(&arrived.request),
            "{}: a random UUID",
            arrived.request
        );
        assert_eq!(
            named_in(&answer),
            Some(arrived.request.as_str()),
            "the answer ({}) names the request its entry does",
            answer.status
        );
        // Asked in process: there was no connection, so there is no address,
        // and none is made up. Nothing was said by a header either.
        assert_eq!(arrived.peer, None);
        assert_eq!(arrived.claimed, None);

        // And a second request is a second id.
        let Some((_, again)) = arrival_of(caller, |app| app, &[]).await else {
            return;
        };

        assert_ne!(arrived.request, again.request);
    }
}

#[tokio::test]
async fn where_a_request_came_from_is_what_the_server_says_and_never_what_a_header_says() {
    // What a server says of a connection, and how it is written: an address
    // without its port, and an IPv4 address that came in over IPv6 as the IPv4
    // address it is.
    for (connection, peer) in [
        ("192.0.2.7:50123", "192.0.2.7"),
        ("[2001:db8::7]:50123", "2001:db8::7"),
        ("[::ffff:192.0.2.7]:50123", "192.0.2.7"),
    ] {
        let from: SocketAddr = connection.parse().expect("an address and a port");
        let Some((_, arrived)) = arrival_of(
            every_role(),
            move |app| app.layer(Extension(ConnectInfo(from))),
            // A header that names somewhere else is on record as what a
            // header said, and changes nothing of what the server knows.
            &[("x-forwarded-for", "203.0.113.9")],
        )
        .await
        else {
            return;
        };

        assert_eq!(arrived.peer.as_deref(), Some(peer), "{connection}");
        assert_eq!(
            arrived.claimed,
            forwarded_for("203.0.113.9"),
            "{connection}"
        );
    }
}

// Over a port, as the server serves it (`listen::serve`, in src/listen.rs):
// that file is what tells a request where its connection came from, and a
// project whose own copy of it does not would pass every test above and keep
// a record with no address in it.
#[tokio::test]
async fn a_request_over_a_connection_is_on_record_with_the_address_it_came_from() {
    let Some((method, path, body)) = an_attempt() else {
        return;
    };
    let kept = Kept::default();
    let server = listening(app::memory_app_with(kept.clone(), every_role())).await;
    let body = body.map(|body| body.to_string()).unwrap_or_default();
    let mut stream = TcpStream::connect(server)
        .await
        .expect("a server that takes connections");

    // What is said of where it came from has one byte ahead of the address
    // that is not ASCII, and is not text of any kind by itself: what a caller
    // might send first, for a proxy to add an address after. It is sent as
    // that byte, which a test that builds a request in process cannot do, and
    // the server takes it. The address after it is still on record.
    let request = [
        format!(
            "{method} {path} HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\nX-Forwarded-For: caf"
        )
        .as_bytes(),
        b"\xe9, 203.0.113.9\r\n",
        format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .as_bytes(),
    ]
    .concat();

    stream
        .write_all(&request)
        .await
        .expect("a request that can be sent");

    let (answer, _) = until_closed(&mut stream, Duration::from_secs(5))
        .await
        .expect("an answer, and then the connection closed");
    let whole = whole(&kept);
    let [entry] = whole.as_slice() else {
        panic!("{method} {path}: one entry for one request, and not {whole:?}");
    };

    // This machine, which is where the test connected from, and not the
    // address the request's own header named.
    assert_eq!(entry.arrived.peer.as_deref(), Some("127.0.0.1"));
    assert_eq!(entry.arrived.claimed, forwarded_for("203.0.113.9"));
    assert!(
        answer
            .to_ascii_lowercase()
            .contains(&format!("\r\nx-request-id: {}\r\n", entry.arrived.request)),
        "{answer}"
    );
}

#[tokio::test]
async fn what_a_header_says_of_where_a_request_came_from_is_kept_from_its_end() {
    // An `X-Forwarded-For` is read from its end, which is where a proxy
    // writes: each one a request passes adds the address it was reached from
    // after whatever arrived. So the right-most part is what the proxy nearest
    // this service saw, anything to its left is only as good as the proxy that
    // passed it on, and with no proxy in front all of it is the caller's own
    // word. What is kept is the addresses it ends with, five at most.
    let long_junk = format!("{}, 10.0.3.17", "x".repeat(5 * 1024));

    let Some((unsaid, _)) = arrival_of(every_role(), |app| app, &[]).await else {
        return;
    };

    for (said, kept) in [
        ("203.0.113.9", Some("203.0.113.9")),
        (
            "203.0.113.9, 198.51.100.7",
            Some("203.0.113.9, 198.51.100.7"),
        ),
        // Written one way, however it was spaced.
        (
            "2001:db8::1,::ffff:192.0.2.7 , 10.0.0.1",
            Some("2001:db8::1, ::ffff:192.0.2.7, 10.0.0.1"),
        ),
        // What a caller sent ahead of what a proxy added changes nothing of
        // that: something that is no address, a great deal of it, the rest of
        // a line.
        (
            "junk, 203.0.113.9, 10.0.3.17",
            Some("203.0.113.9, 10.0.3.17"),
        ),
        (long_junk.as_str(), Some("10.0.3.17")),
        (
            "203.0.113.9\",\"status\":200,\"x\":\", 10.0.3.17",
            Some("10.0.3.17"),
        ),
        ("(2001:db8::1):443, 10.0.3.17", Some("10.0.3.17")),
        // A byte that is not plain text is in a part that is no address, and
        // costs the record nothing of what a proxy added after it. Every
        // other header here is read as plain text or not at all. This one is
        // a list that proxies add to, where the caller's part and a proxy's
        // share a line.
        ("caf\u{e9}, 203.0.113.9", Some("203.0.113.9")),
        (
            "caf\u{e9} \u{a0}\u{ff}, 203.0.113.9, 10.0.3.17",
            Some("203.0.113.9, 10.0.3.17"),
        ),
        // An address with the caller's port, as a proxy told to keep it
        // writes one, kept as it was written.
        ("203.0.113.9:54321", Some("203.0.113.9:54321")),
        ("[2001:db8::1]:54321", Some("[2001:db8::1]:54321")),
        (
            "junk, [2001:db8::1]:54321 ,203.0.113.9:443",
            Some("[2001:db8::1]:54321, 203.0.113.9:443"),
        ),
        // An address to the left of something that is none is not reached.
        ("192.0.2.1, junk, 203.0.113.9", Some("203.0.113.9")),
        // Six addresses: the five nearest the service.
        (
            "192.0.2.1, 192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6",
            Some("192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6"),
        ),
        // What does not end with an address: nothing of it is kept. A proxy
        // that added one did not leave a comma, or a word, after it.
        ("", None),
        ("unknown", None),
        ("unknown, nowhere", None),
        ("203.0.113.9,", None),
        ("203.0.113.9, 10.0.3.17, unknown", None),
        ("203.0.113.9; rm", None),
        ("\"203.0.113.9\"", None),
        ("203.0.113.9\t198.51.100.7", None),
        ("(2001:db8::1):443", None),
        // A byte that is not plain text in the part nearest the service: that
        // part is no address, so the header does not end with one.
        ("203.0.113.9, caf\u{e9}", None),
        ("203.0.113.9\u{e9}", None),
    ] {
        let Some((answer, arrived)) =
            arrival_of(every_role(), |app| app, &[("x-forwarded-for", said)]).await
        else {
            return;
        };

        assert_eq!(arrived.claimed, kept.and_then(forwarded_for), "{said:?}");
        // Kept or not, it is never a reason to answer a request otherwise.
        assert_eq!(answer.status, unsaid.status, "{said:?}");
    }

    // A proxy may add its address as a line of its own after whatever
    // arrived, rather than at the end of the line that did. Every line is
    // read, in the order the lines arrived, as one list, so a line the caller
    // sent is to the left of the proxy's, as anything the caller sends on one
    // line is.
    for (lines, kept) in [
        (
            &["203.0.113.9", "198.51.100.7"][..],
            Some("203.0.113.9, 198.51.100.7"),
        ),
        (&["junk", "10.0.3.17"][..], Some("10.0.3.17")),
        (
            &["caf\u{e9} \u{a0}\u{ff}", "203.0.113.9, 10.0.3.17"][..],
            Some("203.0.113.9, 10.0.3.17"),
        ),
        (&["", "10.0.3.17"][..], Some("10.0.3.17")),
        (
            &[
                "192.0.2.1, 192.0.2.2",
                "192.0.2.3",
                "192.0.2.4, 192.0.2.5",
                "192.0.2.6",
            ][..],
            Some("192.0.2.2, 192.0.2.3, 192.0.2.4, 192.0.2.5, 192.0.2.6"),
        ),
        // The last line is the one nearest the service, and it holds no
        // address.
        (&["203.0.113.9", "unknown"][..], None),
    ] {
        let lines: Vec<(&str, &str)> = lines
            .iter()
            .map(|line| ("x-forwarded-for", *line))
            .collect();
        let Some((answer, arrived)) = arrival_of(every_role(), |app| app, &lines).await else {
            return;
        };

        assert_eq!(arrived.claimed, kept.and_then(forwarded_for), "{lines:?}");
        assert_eq!(answer.status, unsaid.status, "{lines:?}");
    }
}

#[tokio::test]
async fn an_id_a_request_was_given_is_on_record_as_given_and_is_never_the_services_own() {
    let given = "0b9d6c1e-7a52-4f0e-9d3b-5c1f2a8e4d77";
    let traced = "Root=1-67891233-abcdef012345678912345678;Parent=53995c3f42cd8ad8;Sampled=1";
    let Some((answer, arrived)) = arrival_of(
        every_role(),
        |app| app,
        &[("x-request-id", given), ("x-amzn-trace-id", traced)],
    )
    .await
    else {
        return;
    };

    assert_eq!(
        arrived.claimed,
        Some(Claimed {
            forwarded_for: None,
            request_id: Some(given.to_string()),
            trace_id: Some(traced.to_string()),
        })
    );
    // The id on record as this service's, and the one the answer carries, is
    // still one made here.
    assert!(made_here(&arrived.request));
    assert_ne!(arrived.request, given);
    assert_eq!(named_in(&answer), Some(arrived.request.as_str()));

    // The longest that is kept, and one character more.
    let longest = "a".repeat(128);
    let too_long = "a".repeat(129);

    for (said, kept) in [
        ("req-1", true),
        ("A.b_c-d:e/f+g=h;i@j", true),
        (longest.as_str(), true),
        (too_long.as_str(), false),
        ("", false),
        ("an id", false),
        ("\"quoted\"", false),
        ("back\\slash", false),
        ("a,b", false),
        ("{\"log\":\"audit\"}", false),
        ("caf\u{e9}", false),
    ] {
        for name in ["x-request-id", "x-amzn-trace-id"] {
            let Some((answer, arrived)) =
                arrival_of(every_role(), |app| app, &[(name, said)]).await
            else {
                return;
            };
            let expected = kept.then(|| Claimed {
                forwarded_for: None,
                request_id: (name == "x-request-id").then(|| said.to_string()),
                trace_id: (name == "x-amzn-trace-id").then(|| said.to_string()),
            });

            assert_eq!(arrived.claimed, expected, "{name}: {said:?}");
            assert_eq!(
                named_in(&answer),
                Some(arrived.request.as_str()),
                "{name}: {said:?}"
            );
        }
    }

    // Sent twice, neither is kept.
    for lines in [
        [("x-request-id", "one"), ("x-request-id", "two")],
        [
            (
                "x-amzn-trace-id",
                "Root=1-67891233-abcdef012345678912345678",
            ),
            (
                "x-amzn-trace-id",
                "Root=1-67891233-abcdef012345678912345679",
            ),
        ],
    ] {
        let Some((_, arrived)) = arrival_of(every_role(), |app| app, &lines).await else {
            return;
        };

        assert_eq!(arrived.claimed, None, "{lines:?}");
    }
}

/// What a request's headers said, when all they said that is kept is a
/// trace id.
fn traced(fields: &str) -> Option<Claimed> {
    Some(Claimed {
        forwarded_for: None,
        request_id: None,
        trace_id: Some(fields.to_string()),
    })
}

#[tokio::test]
async fn a_trace_id_is_kept_from_its_start_as_far_as_it_fits() {
    // An AWS load balancer puts its own field first in an X-Amzn-Trace-Id,
    // and keeps whatever fields the request arrived with after it. So the
    // fields it begins with are kept, as many as fit in 128 characters, and a
    // long or odd field a caller added costs the record nothing of the
    // balancer's.
    let own = "Self=1-67891233-12456789abcdef012345678;Root=1-67891233-abcdef012345678912345678";
    let root = "Root=1-67891233-abcdef012345678912345678";
    let called = format!("{own};CalledFrom=app");
    let long = format!("{own};CalledFrom={}", "x".repeat(200));
    let spaced = format!("{own};Called From=app;Fine=1");
    let odd = format!("{own};caf\u{e9}");
    let empty = format!("Self=1;;{root}");
    let fits = format!("{};{}", "a".repeat(64), "b".repeat(63));
    let over = format!("{};{}", "a".repeat(64), "b".repeat(64));
    let a64 = "a".repeat(64);
    let first_odd = format!("caf\u{e9};{root}");
    let first_empty = format!(";{root}");

    let Some((unsaid, _)) = arrival_of(every_role(), |app| app, &[]).await else {
        return;
    };

    for (said, kept) in [
        (called.as_str(), Some(called.as_str())),
        (long.as_str(), Some(own)),
        (spaced.as_str(), Some(own)),
        (odd.as_str(), Some(own)),
        (empty.as_str(), Some("Self=1")),
        (fits.as_str(), Some(fits.as_str())),
        (over.as_str(), Some(a64.as_str())),
        (first_odd.as_str(), None),
        (first_empty.as_str(), None),
    ] {
        let Some((answer, arrived)) =
            arrival_of(every_role(), |app| app, &[("x-amzn-trace-id", said)]).await
        else {
            return;
        };

        assert_eq!(arrived.claimed, kept.and_then(traced), "{said:?}");
        assert_eq!(answer.status, unsaid.status, "{said:?}");
    }

    // The id a request was given is one value, and whole or not at all.
    let Some((_, arrived)) = arrival_of(
        every_role(),
        |app| app,
        &[
            ("x-request-id", long.as_str()),
            ("x-amzn-trace-id", long.as_str()),
        ],
    )
    .await
    else {
        return;
    };

    assert_eq!(arrived.claimed, traced(own));
}

// How many records a list handed over is on record where lists are, and that
// is all of what it handed over that is: which records, what they hold and
// what the list was narrowed by are not.
#[tokio::test]
async fn a_list_is_on_record_with_how_many_records_it_handed_over_and_a_refused_one_with_none() {
    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);

        if !has("list") {
            continue;
        }

        let kept = Kept::default();
        let app = app::memory_app_with(kept.clone(), every_role());
        let collection = format!("/{}", example.resource);

        if has("create") {
            send(&app, "POST", &collection, Some(&example.create)).await;
            send(&app, "POST", &collection, Some(&example.create)).await;
        }

        let all = send(&app, "GET", &collection, None).await;
        let one = send(&app, "GET", &format!("{collection}?limit=1"), None).await;

        send(&app, "GET", &format!("{collection}?no-such-field=1"), None).await;

        let handed_over =
            |answer: &Answer| json!(answer.body["items"].as_array().map_or(0, Vec::len));
        // Read as each entry is written out: an app that keeps no reads has
        // no operation called a list to name here.
        let returned: Vec<Value> = whole(&kept)
            .iter()
            .map(|entry| serde_json::to_value(entry).expect("an entry that can be written out"))
            .filter(|written| written["operation"] == "list")
            .map(|written| written["returned"].clone())
            .collect();

        assert_eq!(
            returned,
            if keeps_reads() {
                // Nothing for the one that was refused: it handed over no page.
                vec![handed_over(&all), handed_over(&one), Value::Null]
            } else {
                Vec::new()
            },
            "{collection}: how many records each list is on record as handing over"
        );
        // And nothing that is not a list says how many.
        assert!(
            whole(&kept)
                .iter()
                .map(|entry| serde_json::to_value(entry).expect("an entry that can be written out"))
                .all(|written| written["operation"] == "list" || written["returned"].is_null()),
            "{collection}: only a list says how many"
        );
    }
}

// ---- A header that says who is calling, sent twice ---------------------------
//
// Whatever finds out who is calling (`src/auth.rs`) is handed a way to read a
// request's headers, and that way is the app's own: each resource's routes
// and the app's own route make it. What it has to get right is a header that
// arrives twice. Behind a proxy that adds its header where it should have
// written over the caller's, one of the two is the caller's own, and the
// first of them is what a header map answers with when asked for one. So a
// header sent twice is read as one that was not sent.

/// The headers a way of finding out who is calling reads: a certificate's
/// subject, the proxy's verdict on it and its issuer, and a token. The first
/// three are made up, since which headers those are is a setting. The reading
/// is the same for any name.
const SAYING_WHO: [&str; 4] = [
    "x-test-client-subject",
    "x-test-client-verified",
    "x-test-client-issuer",
    "authorization",
];

/// One value, with commas in it as a certificate's subject has: not two values.
const ONE_VALUE: &str = "CN=TEST.A.0000000001,OU=One, OU=Two,C=US";

#[tokio::test]
async fn a_header_that_says_who_is_calling_is_read_whole_when_it_is_sent_once() {
    let Some(path) = app::CALLER_PATH else {
        return;
    };

    for name in SAYING_WHO {
        let app = app::memory_app_with(Unrecorded, NamedBy(name));
        let answer = sent_with(&app, path, &[(name, ONE_VALUE)]).await;

        assert_eq!(answer.status, StatusCode::OK, "{name}");
        assert_eq!(answer.body["kind"], json!("identified"), "{name}");
        assert_eq!(answer.body["subject"], json!(ONE_VALUE), "{name}");
    }
}

#[tokio::test]
async fn a_header_that_says_who_is_calling_names_nobody_when_it_is_sent_twice() {
    let Some(path) = app::CALLER_PATH else {
        return;
    };

    for name in SAYING_WHO {
        let app = app::memory_app_with(Unrecorded, NamedBy(name));
        let twice = [
            // The caller's own first, and what a proxy added after it.
            [(name, "somebody else"), (name, ONE_VALUE)],
            // The same thing twice is still two: nothing is believed for
            // being said again.
            [(name, ONE_VALUE), (name, ONE_VALUE)],
        ];

        for lines in twice {
            let answer = sent_with(&app, path, &lines).await;

            assert_eq!(answer.status, StatusCode::OK, "{lines:?}");
            assert_eq!(answer.body, json!({ "kind": "anonymous" }), "{lines:?}");
        }
    }
}

// Two lines whose names differ only in case are not a case to try here. A
// header's name is put in lower case when a request is made, by this file's
// way of making one as by the server, so the two are one name before the
// app sees either, and a test that sent them could not fail. What can go
// wrong with case is on the other side: the name that is asked for. A
// setting spells a header as its documentation does
// (`X-Amzn-Mtls-Clientcert-Subject`), and that has to find the header that
// arrived, once, and both of them when it arrived twice.
#[tokio::test]
async fn a_header_asked_for_in_another_case_is_the_same_header_sent_once_or_twice() {
    let Some(path) = app::CALLER_PATH else {
        return;
    };

    for asked in ["X-Test-Client-Subject", "X-TEST-CLIENT-SUBJECT"] {
        let app = app::memory_app_with(Unrecorded, NamedBy(asked));
        let once = sent_with(&app, path, &[("x-test-client-subject", ONE_VALUE)]).await;
        let twice = sent_with(
            &app,
            path,
            &[
                ("x-test-client-subject", "somebody else"),
                ("x-test-client-subject", ONE_VALUE),
            ],
        )
        .await;

        assert_eq!(once.body["kind"], json!("identified"), "{asked}");
        assert_eq!(once.body["subject"], json!(ONE_VALUE), "{asked}");
        assert_eq!(twice.body, json!({ "kind": "anonymous" }), "{asked}");
    }
}

// A value is read only when it is plain text: printable ASCII, spaces and
// tabs (`to_str`, in `sent_once`). A byte above that is not guessed at, and
// it is not let go at a value's end either: a no-break space after a subject
// is trimmed off by one language and kept by another, and the same request
// would be two people. The TypeScript output is held to the same answer.
#[tokio::test]
async fn a_header_whose_value_is_not_plain_text_names_nobody() {
    let Some(path) = app::CALLER_PATH else {
        return;
    };
    let spaced_after = format!("{ONE_VALUE}\u{a0}");
    let spaced_before = format!("\u{a0}{ONE_VALUE}");
    let next_line = format!("{ONE_VALUE}\u{85}");

    for name in SAYING_WHO {
        let app = app::memory_app_with(Unrecorded, NamedBy(name));

        for value in [
            spaced_after.as_str(),
            spaced_before.as_str(),
            "CN=JOS\u{c9}",
            next_line.as_str(),
        ] {
            let answer = sent_with(&app, path, &[(name, value)]).await;

            assert_eq!(answer.status, StatusCode::OK, "{name}: {value:?}");
            assert_eq!(
                answer.body,
                json!({ "kind": "anonymous" }),
                "{name}: {value:?}"
            );
        }

        // A tab and a space are plain text, wherever in a value they are.
        let plain = sent_with(&app, path, &[(name, "CN=A\tB C")]).await;

        assert_eq!(plain.body["subject"], json!("CN=A\tB C"), "{name}");
    }
}

// The routes of a resource make their own way of reading a header, apart
// from the app's: each is held to the same answer.
#[tokio::test]
async fn a_resources_own_routes_refuse_a_caller_whose_header_is_sent_twice() {
    for name in SAYING_WHO {
        let app = app::memory_app_with(Unrecorded, NamedBy(name));

        for (resource, operation, grant) in ruled() {
            // The two that are asked without a body.
            let path = match operation {
                "list" => format!("/{resource}"),
                "read" => format!("/{resource}/nothing"),
                _ => continue,
            };

            if grant == Grant::Anyone {
                continue;
            }

            let once = sent_with(&app, &path, &[(name, ONE_VALUE)]).await;
            let twice = sent_with(&app, &path, &[(name, "somebody else"), (name, ONE_VALUE)]).await;

            assert!(
                ![StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN].contains(&once.status),
                "{name}: {operation} {resource}: {}",
                once.status
            );
            assert_eq!(
                twice.status,
                StatusCode::UNAUTHORIZED,
                "{name}: {operation} {resource}"
            );
            assert_eq!(twice.body, json!({ "error": "unauthenticated" }));
        }
    }
}

/// What is on record of one attempt at each operation the project keeps a
/// record of, by a caller it should refuse: the attempt, who made it, and
/// that it was refused. Asked of every rule that `refuses` says the caller
/// falls short of. Answers with the operations it held to an entry, one for
/// each rule: whoever asks can then tell a rule held from a rule passed over.
async fn refused_on_record(
    caller: As,
    status: u16,
    refuses: fn(Grant) -> bool,
) -> Vec<&'static str> {
    let mut held = Vec::new();

    for (resource, operation, grant) in ruled() {
        let Some(tried) = recorded_as(operation) else {
            continue;
        };

        if !refuses(grant) {
            continue;
        }

        let kept = Kept::default();

        attempt(
            &app::memory_app_with(kept.clone(), caller.clone()),
            resource,
            operation,
        )
        .await;

        assert_eq!(
            on_record(&kept),
            [written(
                tried,
                &AuditEntry {
                    resource,
                    // Named above, as it is written out.
                    operation: AuditOperation::Create,
                    // A create and a list name no record, and the others
                    // name the one the address did.
                    key: (operation != "create" && operation != "list")
                        .then(|| "nothing".to_string()),
                    caller: Some(caller.0.clone()),
                    status,
                    returned: None,
                    created: None,
                    arrived: unsaid(),
                }
            )],
            "{operation} {resource}: what was put on record"
        );
        held.push(operation);
    }

    held
}

// Every attempt the project keeps a record of: the changes, and the reads
// too where it keeps those.
#[tokio::test]
async fn what_a_caller_it_could_not_identify_tried_is_on_record_as_refused() {
    refused_on_record(nobody(), 401, |grant| grant != Grant::Anyone).await;
}

// The other refusal: somebody the service knows, who holds none of the roles
// asked for. On record as who they are, and as refused.
//
// And counted against the config, because a walk over no rules asserts
// nothing and passes: as many refusals were held to their entry as the config
// has operations it asks a role for, and as many of them were of a read,
// which is none where reads are not kept and every one the config states
// where they are.
#[tokio::test]
async fn what_a_caller_with_none_of_the_roles_asked_for_tried_is_on_record_as_refused() {
    let held = refused_on_record(no_roles(), 403, |grant| matches!(grant, Grant::Roles(_))).await;
    // Counted from the file, and by nothing the walk above was made with.
    let asked: Vec<&'static str> = stated()
        .into_iter()
        .filter(|(_, grant)| grant.is_array())
        .map(|(operation, _)| operation)
        .collect();
    let of_a_read = asked.iter().filter(|operation| reads(operation)).count();

    assert_eq!(
        held.iter().filter(|operation| reads(operation)).count(),
        if keeps_reads() { of_a_read } else { 0 },
        "refused reads held to their entry, of {asked:?}"
    );
    assert_eq!(
        held.len(),
        asked.len() - if keeps_reads() { 0 } else { of_a_read },
        "refusals held to their entry, of {asked:?}"
    );
}

// The service's own failure, and no refusal: it could not find out who was
// calling. No operation is asked such a request, there being no caller to
// hand it, and it used to go by unrecorded, answered 500 with nothing that
// named it: with a provider out of reach, every attempt to change a record
// left no trace. It is on record as the 500 it is answered with, by nobody
// named, and not by `Caller::Anonymous`, who is refused and not failed.
#[tokio::test]
async fn what_was_tried_when_the_caller_could_not_be_found_out_is_on_record_and_named() {
    for (resource, operation, _) in ruled() {
        let Some(tried) = recorded_as(operation) else {
            continue;
        };

        if !asks(resource) {
            continue;
        }

        let kept = Kept::default();
        let answer = attempt(
            &app::memory_app_with(kept.clone(), Unknown),
            resource,
            operation,
        )
        .await;

        assert_eq!(
            answer.status,
            StatusCode::INTERNAL_SERVER_ERROR,
            "{operation} {resource}"
        );
        assert_eq!(
            on_record(&kept),
            [written(
                tried,
                &AuditEntry {
                    resource,
                    // Named above, as it is written out.
                    operation: AuditOperation::Create,
                    key: (operation != "create" && operation != "list")
                        .then(|| "nothing".to_string()),
                    caller: None,
                    status: 500,
                    returned: None,
                    created: None,
                    arrived: unsaid(),
                }
            )],
            "{operation} {resource}: what was put on record"
        );
        // Which request failed is on record like any other's, and the answer
        // names it: a 500 is the answer somebody is likeliest to report.
        assert_eq!(
            answer
                .headers
                .get("x-request-id")
                .and_then(|id| id.to_str().ok()),
            whole(&kept)
                .first()
                .map(|entry| entry.arrived.request.as_str()),
            "{operation} {resource}: the request the answer names"
        );
    }
}

#[tokio::test]
async fn every_resource_lives_a_whole_life_in_postgres() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        // No database was named. The same life is lived in memory above; this
        // one is for the statements and the migrations, and needs a server.
        eprintln!("TEST_DATABASE_URL is not set: the Postgres repositories were not tested");
        return;
    };
    let schema = format!("test_{}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema to test in");

    let pool = PgPoolOptions::new()
        .max_connections(4)
        .connect_with(
            PgConnectOptions::from_str(&url)
                .expect("a database URL")
                .options([("search_path", schema.as_str())]),
        )
        .await
        .expect("a pool on the schema");

    // The tables are made the way a deploy makes them: by the migrations.
    database::migrate(&pool, "migrations", &|_| {})
        .await
        .expect("migrations that apply");

    assert!(
        database::migration_status(&pool, "migrations")
            .await
            .expect("a status")
            .pending
            .is_empty(),
        "nothing is pending once they are applied"
    );

    // Going back a version: the database has had a migration the directory
    // does not hold. It is named, nothing is pending, and nothing is applied.
    sqlx::raw_sql(
        r#"insert into "formation_migrations" ("name") values ('9999_from_a_later_version.sql')"#,
    )
    .execute(&pool)
    .await
    .expect("a line in the ledger");

    let behind = database::migration_status(&pool, "migrations")
        .await
        .expect("a status");

    assert_eq!(behind.unknown, ["9999_from_a_later_version.sql"]);
    assert!(!behind.fresh && behind.pending.is_empty());
    assert!(
        database::migrate(&pool, "migrations", &|_| {})
            .await
            .expect("a migrate with nothing to do")
            .is_empty()
    );

    let app = app::postgres_app_with(pool.clone(), Unrecorded, every_role());

    for example in app::examples() {
        life_of(&app, &example).await;
    }

    pool.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;
}

// And one case for each resource whose example needs another record first: a
// field of it holds the key of another resource's record. That record is
// made, and then everything above is asked of this one. Each in an app, or a
// schema, of its own: a record made for another to point at is still there
// when the case is over, and would be one more in a list another case reads.
#[tokio::test]
async fn every_resource_that_points_at_others_lives_a_whole_life_in_memory() {
    for linked in app::linked() {
        let app = served();
        let ready = standing(&app, &linked, Vec::new()).await;

        life_of(&app, &ready).await;
    }
}

#[tokio::test]
async fn every_record_that_points_at_others_is_held_to_them_in_memory() {
    for linked in app::linked() {
        held_to(&served(), &linked).await;
    }
}

#[tokio::test]
async fn every_resource_that_points_at_others_lives_a_whole_life_in_postgres() {
    for (index, linked) in app::linked().into_iter().enumerate() {
        let Some((outside, pool, schema)) = migrated(&format!("lives_{index}")).await else {
            eprintln!(
                "TEST_DATABASE_URL is not set: records that point were not tested in Postgres"
            );
            return;
        };
        let app = app::postgres_app_with(pool.clone(), Unrecorded, every_role());
        let ready = standing(&app, &linked, Vec::new()).await;

        life_of(&app, &ready).await;
        dropped(outside, pool, &schema).await;
    }
}

#[tokio::test]
async fn every_record_that_points_at_others_is_held_to_them_in_postgres() {
    for (index, linked) in app::linked().into_iter().enumerate() {
        let Some((outside, pool, schema)) = migrated(&format!("held_{index}")).await else {
            eprintln!("TEST_DATABASE_URL is not set: what a foreign key keeps was not tested");
            return;
        };

        held_to(
            &app::postgres_app_with(pool.clone(), Unrecorded, every_role()),
            &linked,
        )
        .await;
        dropped(outside, pool, &schema).await;
    }
}

// Two migrators started together: two replicas coming up over a new
// database, or a deploy step run twice. Left to themselves each asks what
// the database has had, hears "nothing", and starts on the first file, and
// one of them then fails on what the other has just made. So one waits for
// the other (`LOCK_MIGRATIONS`, in src/database.rs) and finds nothing left
// to do.
#[tokio::test]
async fn two_migrators_started_together_both_succeed_and_each_migration_is_applied_once() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        // Two sessions are what this is about, and they need a server.
        eprintln!("TEST_DATABASE_URL is not set: two migrators at once were not tested");
        return;
    };
    let schema = format!("test_migrators_{}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema to test in");

    // A pool each, as two processes have.
    let pool = || async {
        PgPoolOptions::new()
            .max_connections(2)
            .connect_with(
                PgConnectOptions::from_str(&url)
                    .expect("a database URL")
                    .options([("search_path", schema.as_str())]),
            )
            .await
            .expect("a pool on the schema")
    };
    let (one, other) = (pool().await, pool().await);
    let every = database::migration_status(&one, "migrations")
        .await
        .expect("a status")
        .pending;

    assert!(!every.is_empty(), "a project with a migration to apply");

    let (first, second) = tokio::join!(
        database::migrate(&one, "migrations", &|_| {}),
        database::migrate(&other, "migrations", &|_| {})
    );
    let first = first.expect("the first migrator to succeed");
    let second = second.expect("the second migrator to succeed");

    // One of them applied everything, and the other waited and then found
    // nothing to do. Which is which is theirs to settle.
    assert!(
        (first == every && second.is_empty()) || (first.is_empty() && second == every),
        "{first:?} and {second:?}"
    );

    let recorded: Vec<String> =
        sqlx::query_scalar(r#"select "name" from "formation_migrations" order by "name""#)
            .fetch_all(&one)
            .await
            .expect("the ledger");

    assert_eq!(recorded, every, "each migration is on record once");

    // And the lock is nobody's once they are done: a third is not kept waiting.
    assert!(
        tokio::time::timeout(
            Duration::from_secs(10),
            database::migrate(&one, "migrations", &|_| {})
        )
        .await
        .expect("a migrator that is not kept waiting")
        .expect("a migrate with nothing to do")
        .is_empty()
    );

    one.close().await;
    other.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;
}

// Whoever wrote the migration is who reads this, and what they need is the
// file and the line. The driver's own error names neither.
#[tokio::test]
async fn a_migration_the_database_refuses_is_named_with_its_line_and_what_went_before_it() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        // The sentence is asked for without one, in src/database.rs. What needs
        // a server is that its answer is what is read.
        eprintln!("TEST_DATABASE_URL is not set: a migration that fails was not tested");
        return;
    };
    let schema = format!("test_refused_{}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema of its own");

    let options = PgConnectOptions::from_str(&url)
        .expect("a URL")
        .options([("search_path", schema.as_str())]);
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("a pool in that schema");
    let directory = std::env::temp_dir().join(&schema);

    std::fs::create_dir_all(&directory).expect("a folder of migrations");
    // The first of a new database has the ledger made in front of it, in the
    // same statement list, and Postgres counts that. The line is the file's.
    std::fs::write(
        directory.join("0001_notes.sql"),
        "-- A word misspelt.\ncreat table notes (id text);\n",
    )
    .expect("one that cannot be read");

    let unread = database::migrate(&pool, directory.to_str().expect("a path"), &|_| {})
        .await
        .expect_err("a migration that is not SQL")
        .to_string();

    std::fs::write(
        directory.join("0001_notes.sql"),
        "create table notes (id text);\n",
    )
    .expect("a sound migration");
    std::fs::write(
        directory.join("0002_note.sql"),
        "-- One table too few letters.\n\nalter table note add said text;\n",
    )
    .expect("one that is not");

    let failed = database::migrate(&pool, directory.to_str().expect("a path"), &|_| {})
        .await
        .expect_err("a migration of a table that is not there")
        .to_string();

    std::fs::remove_dir_all(&directory).expect("the folder to go");
    pool.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;

    assert_eq!(
        unread,
        "0001_notes.sql failed, line 2: syntax error at or near \"creat\"\nNothing of that file was kept. Correct it, and it is run again from its first statement."
    );
    assert_eq!(
        failed,
        "0002_note.sql failed: relation \"note\" does not exist\nNothing of that file was kept. Correct it, and it is run again from its first statement. Applied before it: 0001_notes.sql."
    );
}

// The extension that records statements (`audit_extension`, in
// src/database.rs), which a migration run makes before its migrations where
// the server has pgAudit loaded. The Postgres a test is pointed at is one
// with no pgAudit, as every one but RDS's is: it is asked, nothing is made,
// nothing is said, and the migrations apply as they did.
#[tokio::test]
async fn a_database_with_no_pgaudit_is_left_alone_and_still_migrated() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        eprintln!(
            "TEST_DATABASE_URL is not set: a run over a database with no pgAudit was not tested"
        );
        return;
    };
    let schema = format!("test_audit_{}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(1)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema to test in");

    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect_with(
            PgConnectOptions::from_str(&url)
                .expect("a database URL")
                .options([("search_path", schema.as_str())]),
        )
        .await
        .expect("a pool on the schema");
    let has: bool = sqlx::query_scalar(
        "select exists (select 1 from pg_available_extensions where name = 'pgaudit')",
    )
    .fetch_one(&pool)
    .await
    .expect("an answer");

    // A server somebody gave pgAudit is not what this is about.
    if has {
        eprintln!(
            "The database at TEST_DATABASE_URL has pgAudit: a run over one without was not tested"
        );
    } else {
        let pending = database::migration_status(&pool, "migrations")
            .await
            .expect("a status")
            .pending;
        let said = Arc::new(Mutex::new(Vec::<String>::new()));
        let told = {
            let said = Arc::clone(&said);

            move |line: &str| said.lock().expect("what was said").push(line.to_string())
        };
        let mut connection = pool.acquire().await.expect("a connection");

        assert_eq!(
            database::audit_extension(&mut connection)
                .await
                .expect("an answer"),
            database::AuditExtension::Absent
        );
        drop(connection);
        assert_eq!(
            database::migrate(&pool, "migrations", &told)
                .await
                .expect("migrations that apply"),
            pending
        );
        // But for the wait: the lock a run takes is the database's, whatever
        // schema it is for, and another test's run may hold it just now.
        assert!(
            said.lock()
                .expect("what was said")
                .iter()
                .all(|line| line == database::WAITING_TO_MIGRATE
                    || line == database::STILL_WAITING_TO_MIGRATE)
        );

        let made: bool = sqlx::query_scalar(
            "select exists (select 1 from pg_extension where extname = 'pgaudit')",
        )
        .fetch_one(&pool)
        .await
        .expect("an answer");

        assert!(!made, "pgaudit was made on a server that has none");
    }

    pool.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;
}

// A server that found a database with nothing in it, and then had to wait
// for somebody else's migrator, does not go by what it found. Here the
// somebody else is this test, holding the lock a migration run holds, and
// what it leaves behind is a table and no ledger: a database that is not
// fresh any more, and has had none of this project's migrations. It is left
// as it is, which is what the server refuses to start over.
#[tokio::test]
async fn a_database_that_stopped_being_fresh_while_the_lock_was_waited_for_is_left_alone() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        // A lock held by another session is what this is about.
        eprintln!("TEST_DATABASE_URL is not set: waiting for a migrator was not tested");
        return;
    };
    let schema = format!("test_waiting_{}", std::process::id());
    let outside = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");

    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema if exists \"{schema}\" cascade; create schema \"{schema}\""
    )))
    .execute(&outside)
    .await
    .expect("a schema to test in");

    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect_with(
            PgConnectOptions::from_str(&url)
                .expect("a database URL")
                .options([("search_path", schema.as_str())]),
        )
        .await
        .expect("a pool on the schema");
    let status = database::migration_status(&pool, "migrations")
        .await
        .expect("a status");

    assert!(status.fresh, "a schema with nothing in it");
    assert!(!status.pending.is_empty(), "a project with a migration");

    // The other migrator: one session, which takes the lock and keeps it.
    let mut other = outside.acquire().await.expect("a session of its own");

    sqlx::raw_sql(database::LOCK_MIGRATIONS)
        .execute(&mut *other)
        .await
        .expect("the lock");

    let said = Arc::new(Mutex::new(Vec::<String>::new()));
    let told = {
        let said = Arc::clone(&said);

        move |line: &str| said.lock().expect("what was said").push(line.to_string())
    };
    let heard = || said.lock().expect("what was said").clone();
    let (found, ()) = tokio::join!(database::set_up(&pool, "migrations", &told), async {
        // Until it has said that it is waiting, which it says once it is.
        for _ in 0..100 {
            if !heard().is_empty() {
                break;
            }

            tokio::time::sleep(Duration::from_millis(50)).await;
        }

        sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
            "create table \"{schema}\".\"left_by_another\" (\"id\" text)"
        )))
        .execute(&mut *other)
        .await
        .expect("a table made by the other migrator");
        sqlx::raw_sql(database::UNLOCK_MIGRATIONS)
            .execute(&mut *other)
            .await
            .expect("the lock let go");
    });

    assert_eq!(heard(), [database::WAITING_TO_MIGRATE]);
    assert_eq!(
        found.expect("a database that could be asked"),
        database::SetUp::Left(status.pending.clone()),
        "nothing is applied to a database that is no longer fresh"
    );

    let after = database::migration_status(&pool, "migrations")
        .await
        .expect("a status");

    assert!(!after.fresh);
    assert_eq!(after.pending, status.pending);

    // Told to, it is migrated like any other. (Whether that had to wait is
    // not asked: the lock is the whole database's, and the tests beside this
    // one migrate schemas of their own in it.)
    assert_eq!(
        database::migrate(&pool, "migrations", &|_| {})
            .await
            .expect("migrations that apply"),
        status.pending
    );

    drop(other);
    pool.close().await;
    sqlx::raw_sql(sqlx::AssertSqlSafe(format!(
        "drop schema \"{schema}\" cascade"
    )))
    .execute(&outside)
    .await
    .expect("the schema to be dropped");
    outside.close().await;
}

// How long a request is given (`src/timeout.rs`), asked of an app that is one
// slow route: what is tested is the limit, which is the same around any app.
#[tokio::test]
async fn a_request_that_takes_too_long_is_answered_408_and_its_work_runs_to_its_end() {
    let finished = Arc::new(AtomicBool::new(false));
    let (app, _work) = timeout::within(
        Router::new()
            .route(
                "/slow",
                get({
                    let finished = Arc::clone(&finished);

                    move || async move {
                        tokio::time::sleep(Duration::from_millis(300)).await;
                        finished.store(true, Ordering::Relaxed);

                        "late"
                    }
                }),
            )
            .route("/quick", get(|| async { "in time" })),
        Duration::from_millis(50),
    );
    let asked = |path: &'static str| {
        Request::builder()
            .uri(path)
            .body(Body::empty())
            .expect("a request that can be built")
    };

    let slow = answer_to(&app, asked("/slow")).await;

    // What the TypeScript service answers: 408, nothing after it, and the
    // connection asked to close.
    assert_eq!(slow.status, StatusCode::REQUEST_TIMEOUT);
    assert_eq!(slow.body, json!(""));
    assert_eq!(
        slow.headers.get(header::CONNECTION),
        Some(&HeaderValue::from_static("close"))
    );
    // Given up on, and not stopped: what a handler was half way through (a
    // change, then the line that puts it on record) is finished.
    assert!(!finished.load(Ordering::Relaxed));
    tokio::time::sleep(Duration::from_millis(600)).await;
    assert!(
        finished.load(Ordering::Relaxed),
        "the work went on after its answer was given up on"
    );

    let quick = answer_to(&app, asked("/quick")).await;

    assert_eq!(quick.status, StatusCode::OK);
    assert_eq!(quick.body, json!("in time"));
    assert!(!quick.headers.contains_key(header::CONNECTION));
}

/// The app on a port of its own, on this machine alone, for as long as the
/// test runs: for the tests that are about a request as it arrives, which a
/// request put to the app in process has already done. Served as the server
/// serves it (`listen::serve`, in src/listen.rs).
async fn listening(app: Router) -> SocketAddr {
    listening_until(
        app,
        Duration::from_secs(30),
        timeout::Work::default(),
        std::future::pending(),
    )
    .await
    .0
}

/// The same, for the tests that are about the serving itself: with how long
/// a request is given, the count of the work in flight, and what stops it.
/// Handed back with the address is the serving, which ends when the server
/// has stopped, with what `listen::serve` says was left.
async fn listening_until(
    app: Router,
    limit: Duration,
    work: timeout::Work,
    stop: impl Future<Output = ()> + Send + 'static,
) -> (SocketAddr, tokio::task::JoinHandle<usize>) {
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("a free port on this machine");
    let address = listener.local_addr().expect("the port it was given");
    let serving =
        tokio::spawn(async move { listen::serve(listener, app, limit, &work, stop).await });

    (address, serving)
}

/// Sends a request's head and whatever of its body is given, never ends it,
/// and says the status it is answered with. A server that waits for the rest
/// of the body before it answers never answers this, so it is given five
/// seconds to.
async fn status_of(address: SocketAddr, bytes: String) -> u16 {
    let answered = async {
        let mut stream = TcpStream::connect(address)
            .await
            .expect("a server that takes connections");
        let mut heard = Vec::new();
        let mut chunk = [0_u8; 1024];

        stream
            .write_all(bytes.as_bytes())
            .await
            .expect("a request that can be sent");

        // Until the answer's head is whole, or there is no more to read.
        while !heard.windows(4).any(|window| window == b"\r\n\r\n") {
            match stream.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(read) => heard.extend_from_slice(&chunk[..read]),
            }
        }

        String::from_utf8_lossy(&heard)
            .split(' ')
            .nth(1)
            .and_then(|status| status.parse().ok())
            .unwrap_or(0)
    };

    tokio::time::timeout(Duration::from_secs(5), answered)
        .await
        .expect("an answer before the body has arrived")
}

// Who is asking is settled before a byte of what they sent is read. Read
// first, a body is taken in whole (up to the limit, for every caller there
// is) on behalf of somebody the next line turns away, and a caller who may
// not write learns from a 413 or a 400 what a caller who may would have.
// Nothing to try in a project whose routes are open: nobody is refused there.
#[tokio::test]
async fn a_caller_who_may_not_write_is_refused_before_their_body_is_read() {
    let anonymous = listening(app::memory_app_with(Unrecorded, nobody())).await;
    let roleless = listening(app::memory_app_with(Unrecorded, no_roles())).await;

    for (resource, operation, grant) in ruled() {
        let line = match operation {
            "create" => format!("POST /{resource}"),
            "update" => format!("PUT /{resource}/nothing"),
            // The others are asked without a body.
            _ => continue,
        };

        if grant == Grant::Anyone {
            continue;
        }

        // A hundred bytes promised and two sent, and then far more promised
        // than any body may be: answered as a caller who may not either way,
        // and not as one whose body never came or is too large.
        for length in ["100", "1000000000"] {
            let request = format!(
                "{line} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: {length}\r\n\r\n{{\""
            );

            assert_eq!(
                status_of(anonymous, request.clone()).await,
                401,
                "{operation} {resource}, {length} bytes promised"
            );

            if matches!(grant, Grant::Roles(_)) {
                assert_eq!(
                    status_of(roleless, request).await,
                    403,
                    "{operation} {resource}, {length} bytes promised"
                );
            }
        }
    }
}

/// Everything a server sends on a connection until it closes it, and how
/// long that took. `None` when it had not closed it after `patience`.
async fn until_closed(stream: &mut TcpStream, patience: Duration) -> Option<(String, Duration)> {
    let started = std::time::Instant::now();
    let mut heard = Vec::new();
    let mut chunk = [0_u8; 1024];
    let closed = async {
        loop {
            match stream.read(&mut chunk).await {
                // Closed, or cut off, which is closed with less ceremony.
                Ok(0) | Err(_) => break,
                Ok(read) => heard.extend_from_slice(&chunk[..read]),
            }
        }
    };

    tokio::time::timeout(patience, closed).await.ok()?;

    Some((
        String::from_utf8_lossy(&heard).into_owned(),
        started.elapsed(),
    ))
}

// The limit is on a request's body too (`ReadBy`, in src/timeout.rs). A
// client that sends part of a body and stops is answered 408 when the time is
// up, as any request is. What is tested here is what happens to the work:
// reading the rest fails, so the handler ends having changed nothing, and
// the connection is closed, so the rest cannot arrive later and be carried
// out for a caller who was told it was not.
#[tokio::test]
async fn a_body_still_arriving_when_the_time_is_up_is_never_carried_out() {
    const LIMIT: Duration = Duration::from_millis(400);

    let carried_out = Arc::new(AtomicBool::new(false));
    let (app, work) = timeout::within(
        Router::new().route(
            "/things",
            post({
                let carried_out = Arc::clone(&carried_out);

                // The body is asked for whole before anything is done, as
                // the generated routes ask for theirs.
                move |_body: Bytes| async move {
                    carried_out.store(true, Ordering::Relaxed);

                    StatusCode::CREATED
                }
            }),
        ),
        LIMIT,
    );
    let address = listening(app).await;
    let head = "POST /things HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: 12\r\n\r\n";

    // Half of it, and then nothing.
    let mut quiet = TcpStream::connect(address).await.expect("a connection");

    quiet
        .write_all(format!("{head}{{\"a\":").as_bytes())
        .await
        .expect("a request that can be sent");

    let (answer, took) = until_closed(&mut quiet, LIMIT + Duration::from_secs(1))
        .await
        .expect("the connection closed within a second of the limit");

    assert!(answer.starts_with("HTTP/1.1 408 "), "{answer}");
    assert!(answer.contains("connection: close\r\n"), "{answer}");
    // Not before its time, give or take what the two clocks differ by.
    assert!(took + Duration::from_millis(50) >= LIMIT, "{took:?}");

    // The rest, late. There is nobody to take it.
    let _ = quiet.write_all(b"\"late\"}").await;

    // And a byte at a time, which never goes quiet: it is the moment that
    // ends this one too.
    let mut dripping = TcpStream::connect(address).await.expect("a connection");

    dripping
        .write_all(head.as_bytes())
        .await
        .expect("a request that can be sent");

    let (mut reading, mut writing) = dripping.into_split();
    let drip = tokio::spawn(async move {
        for byte in b"{\"a\":\"late\"" {
            if writing.write_all(&[*byte]).await.is_err() {
                break;
            }

            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    });
    let started = std::time::Instant::now();
    let mut heard = Vec::new();
    let closed = tokio::time::timeout(
        LIMIT + Duration::from_secs(1),
        reading.read_to_end(&mut heard),
    )
    .await;

    assert!(
        closed.is_ok(),
        "the connection closed within a second of the limit"
    );
    assert!(started.elapsed() + Duration::from_millis(50) >= LIMIT);
    assert!(
        String::from_utf8_lossy(&heard).starts_with("HTTP/1.1 408 "),
        "{}",
        String::from_utf8_lossy(&heard)
    );

    drip.await.expect("a client that sent what it could");

    // Both handlers have ended, and neither did what it was asked.
    assert_eq!(work.ended(Duration::from_secs(2)).await, 0);
    assert!(!carried_out.load(Ordering::Relaxed));
}

// What a server that is stopping waits for (`Work`, in src/timeout.rs): the
// work nobody is waiting for any more. No connection keeps a server up for
// it, so without the wait it is cut off wherever it had got to.
#[tokio::test]
async fn work_given_up_on_is_counted_until_it_ends() {
    let finished = Arc::new(AtomicBool::new(false));
    let (app, work) = timeout::within(
        Router::new().route(
            "/slow",
            post({
                let finished = Arc::clone(&finished);

                move |_body: Bytes| async move {
                    tokio::time::sleep(Duration::from_millis(400)).await;
                    finished.store(true, Ordering::Relaxed);

                    "late"
                }
            }),
        ),
        Duration::from_millis(50),
    );

    assert_eq!(work.ended(Duration::from_millis(1)).await, 0);

    // A request that arrived whole, and takes longer than it is given.
    let slow = answer_to(
        &app,
        Request::builder()
            .method("POST")
            .uri("/slow")
            .body(Body::from("{}"))
            .expect("a request that can be built"),
    )
    .await;

    assert_eq!(slow.status, StatusCode::REQUEST_TIMEOUT);
    // Still at work, and said to be by a wait that is shorter than it.
    assert_eq!(work.ended(Duration::from_millis(1)).await, 1);
    assert!(!finished.load(Ordering::Relaxed));
    // Waited for, it ends: its body had arrived, so the limit took nothing
    // from it but its answer.
    assert_eq!(work.ended(Duration::from_secs(5)).await, 0);
    assert!(finished.load(Ordering::Relaxed));
}

/// How a body is put on the wire: counted before it is sent, or in chunks.
#[derive(Clone, Copy, Debug)]
enum Framed {
    Counted,
    Chunked,
}

impl Framed {
    /// The header line that says which, for a body of `length` bytes.
    fn line(self, length: usize) -> String {
        match self {
            Framed::Counted => format!("Content-Length: {length}"),
            Framed::Chunked => "Transfer-Encoding: chunked".to_string(),
        }
    }

    /// Some of a body, as it is sent.
    fn piece(self, bytes: &[u8]) -> Vec<u8> {
        match self {
            Framed::Counted => bytes.to_vec(),
            Framed::Chunked => [
                format!("{:x}\r\n", bytes.len()).as_bytes(),
                bytes,
                b"\r\n".as_slice(),
            ]
            .concat(),
        }
    }

    /// What says a body has ended, where its length did not.
    fn end(self) -> &'static [u8] {
        match self {
            Framed::Counted => b"",
            Framed::Chunked => b"0\r\n\r\n",
        }
    }
}

/// An answer's head, read from a connection that is left open, or whatever
/// had been said when `patience` ran out.
async fn head_heard(stream: &mut TcpStream, patience: Duration) -> String {
    let mut heard = Vec::new();
    let mut chunk = [0_u8; 1024];
    let whole = async {
        while !heard.windows(4).any(|window| window == b"\r\n\r\n") {
            match stream.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(read) => heard.extend_from_slice(&chunk[..read]),
            }
        }
    };
    let _ = tokio::time::timeout(patience, whole).await;

    String::from_utf8_lossy(&heard).into_owned()
}

// The moment is exact (`ReadBy`, in src/timeout.rs). A client is answered 408
// part way through its body, and sends the rest at once, on the connection
// the answer came on: every byte of the request has now arrived, a moment
// late. None of it is carried out, and what is on record is the 408 the
// client was told. Asked of every resource that can be written to, with a
// body that is counted and one in chunks, and with only the end of a chunked
// body late: that one had arrived whole, but for the line that says so.
#[tokio::test]
async fn the_rest_of_a_body_sent_once_the_time_is_up_is_not_carried_out() {
    const LIMIT: Duration = Duration::from_millis(400);

    for example in app::examples() {
        let has = |operation: &str| example.operations.contains(&operation);

        if !has("create") {
            continue;
        }

        let kept = Kept::default();
        let (app, work) = timeout::within(app::memory_app_with(kept.clone(), every_role()), LIMIT);
        let server = listening(app.clone()).await;
        let collection = format!("/{}", example.resource);
        let caller = asks(example.resource).then(|| every_role().0);
        let entry = |operation, key: Option<&str>, status| AuditEntry {
            resource: example.resource,
            operation,
            key: key.map(str::to_string),
            caller: caller.clone(),
            status,
            returned: None,
            created: None,
            arrived: unsaid(),
        };
        // A record to replace, made in time.
        let created = send(&app, "POST", &collection, Some(&example.create)).await;

        assert_eq!(created.status, StatusCode::CREATED, "{collection}: create");

        let key = key_of(&example, &created.body);
        let one = address(&example, &created.body);
        let mut expected = vec![entry(AuditOperation::Create, Some(&key), 201)];
        let attempts = [
            Some((
                format!("POST {collection}"),
                example.create.to_string(),
                AuditOperation::Create,
                None,
            )),
            has("update").then(|| {
                (
                    format!("PUT {one}"),
                    example.replace.to_string(),
                    AuditOperation::Update,
                    Some(key.as_str()),
                )
            }),
        ];

        for (line, body, operation, named) in attempts.into_iter().flatten() {
            let body = body.as_bytes();
            // The first byte, one more half way to the moment, and the rest
            // after it. A body of two bytes has no byte to send half way.
            let (first, others) = body.split_at(1);
            let (second, rest) = others.split_at(usize::from(others.len() > 1));

            for (framed, half_way, late) in [
                (Framed::Counted, second, Framed::Counted.piece(rest)),
                (
                    Framed::Chunked,
                    second,
                    [
                        Framed::Chunked.piece(rest).as_slice(),
                        Framed::Chunked.end(),
                    ]
                    .concat(),
                ),
                // Every byte of it in time, and only its end late.
                (Framed::Chunked, others, Framed::Chunked.end().to_vec()),
            ] {
                let said = format!("{line}, {framed:?}, {} late", late.len());
                let mut stream = TcpStream::connect(server).await.expect("a connection");
                let head = format!(
                    "{line} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\n{}\r\n\r\n",
                    framed.line(body.len())
                );

                stream
                    .write_all(&[head.as_bytes(), framed.piece(first).as_slice()].concat())
                    .await
                    .expect("a request that can be sent");
                tokio::time::sleep(LIMIT / 2).await;

                if !half_way.is_empty() {
                    stream
                        .write_all(&framed.piece(half_way))
                        .await
                        .expect("more of it that can be sent");
                }

                let answer = head_heard(&mut stream, LIMIT + Duration::from_secs(1)).await;

                assert!(answer.starts_with("HTTP/1.1 408 "), "{said}: {answer}");
                assert!(answer.contains("connection: close\r\n"), "{said}: {answer}");

                // The rest, at once. Whether it can still be sent is the
                // server's to say: it is closing the connection, or has.
                let _ = stream.write_all(&late).await;

                let (more, _) = until_closed(&mut stream, Duration::from_secs(1))
                    .await
                    .unwrap_or_else(|| {
                        panic!("{said}: the connection was still open a second after its answer")
                    });

                assert_eq!(more, "", "{said}: something was said after the 408");
                // The work has ended, and what it put on record is what the
                // client was told.
                assert_eq!(work.ended(Duration::from_secs(2)).await, 0, "{said}");
                expected.push(entry(operation, named, 408));
                assert_eq!(entries(&kept), expected, "{said}: what was put on record");
            }
        }

        if has("read") {
            let read = send(&app, "GET", &one, None).await;

            assert_eq!(read.body, created.body, "{one}: left as it was");
        }

        if has("list") {
            let listed = send(&app, "GET", &collection, None).await;

            assert_eq!(
                listed.body["total"],
                json!(1),
                "{collection}: nothing was added"
            );
        }
    }
}

// The same moment, for a body that arrived whole and in time and was not
// read until the time was up: a handler gets round to its body only once it
// knows who is calling, and that can take as long as an identity provider
// takes to answer. The bytes are there, and they are not read. Asked of a
// handler that does nothing else, in process and over a connection.
#[tokio::test]
async fn a_body_nobody_had_read_when_the_time_was_up_is_not_read_afterwards() {
    const LIMIT: Duration = Duration::from_millis(200);

    let read = Arc::new(Mutex::new(Vec::<Result<usize, String>>::new()));
    let (app, work) = timeout::within(
        Router::new().route(
            "/late",
            post({
                let read = Arc::clone(&read);

                move |body: Body| async move {
                    tokio::time::sleep(LIMIT + Duration::from_millis(150)).await;

                    let bytes = axum::body::to_bytes(body, usize::MAX).await;

                    read.lock()
                        .expect("what was read, which nobody panicked holding")
                        .push(
                            bytes
                                .map(|bytes| bytes.len())
                                .map_err(|failure| format!("{failure:?}")),
                        );

                    StatusCode::CREATED
                }
            }),
        ),
        LIMIT,
    );

    let in_process = answer_to(
        &app,
        Request::builder()
            .method("POST")
            .uri("/late")
            .body(Body::from("{\"a\":1}"))
            .expect("a request that can be built"),
    )
    .await;

    assert_eq!(in_process.status, StatusCode::REQUEST_TIMEOUT);

    let mut stream = TcpStream::connect(listening(app).await)
        .await
        .expect("a connection");

    stream
        .write_all(b"POST /late HTTP/1.1\r\nHost: app.test\r\nContent-Length: 7\r\n\r\n{\"a\":1}")
        .await
        .expect("a request that can be sent");

    let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
        .await
        .expect("the connection closed within a second of the limit");

    assert!(answer.starts_with("HTTP/1.1 408 "), "{answer}");
    assert_eq!(work.ended(Duration::from_secs(2)).await, 0);

    let read = read
        .lock()
        .expect("what was read, which nobody panicked holding");

    // Both handlers asked for their body, and neither was handed it: each
    // was told that the time was up, which is what the generated routes
    // look for (`out_of_time`, in a resource's routes.rs).
    assert_eq!(read.len(), 2, "{read:?}");
    assert!(
        read.iter()
            .all(|read| matches!(read, Err(failure) if failure.contains("TimedOut"))),
        "{read:?}"
    );
}

/// A way of finding out who is calling that takes its time for as long as
/// `slow` is set, as one that has to ask somebody does (an identity
/// provider, for its keys). Everybody is the caller who may do everything.
#[derive(Clone)]
struct InItsOwnTime {
    slow: Arc<AtomicBool>,
    takes: Duration,
}

impl Identify for InItsOwnTime {
    async fn identify(
        &self,
        _header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        if self.slow.load(Ordering::Relaxed) {
            tokio::time::sleep(self.takes).await;
        }

        Ok(every_role().0)
    }
}

// And asked of the generated routes themselves, over a connection: a caller
// who is let in, whose body arrived whole with the request, and who took
// until after the time was up to identify. They were answered 408. Nothing
// is created, and what is on record is the 408. Nothing to try in a project
// whose routes are open: nobody is waited for there before a body is read.
#[tokio::test]
async fn a_caller_identified_only_once_the_time_was_up_changes_nothing() {
    const LIMIT: Duration = Duration::from_millis(200);

    for example in app::examples() {
        let asked_who = ruled().into_iter().any(|(resource, operation, grant)| {
            resource == example.resource && operation == "create" && grant != Grant::Anyone
        });

        if !asked_who || !example.operations.contains(&"create") {
            continue;
        }

        let kept = Kept::default();
        let slow = Arc::new(AtomicBool::new(true));
        let (app, work) = timeout::within(
            app::memory_app_with(
                kept.clone(),
                InItsOwnTime {
                    slow: Arc::clone(&slow),
                    takes: LIMIT + Duration::from_millis(150),
                },
            ),
            LIMIT,
        );
        let collection = format!("/{}", example.resource);
        let body = example.create.to_string();
        let mut stream = TcpStream::connect(listening(app.clone()).await)
            .await
            .expect("a connection");

        stream
            .write_all(
                format!(
                    "POST {collection} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .expect("a request that can be sent");

        let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
            .await
            .expect("the connection closed within a second of the limit");

        assert!(
            answer.starts_with("HTTP/1.1 408 "),
            "{collection}: {answer}"
        );
        assert_eq!(work.ended(Duration::from_secs(2)).await, 0, "{collection}");
        assert_eq!(
            entries(&kept),
            [AuditEntry {
                resource: example.resource,
                operation: AuditOperation::Create,
                key: None,
                caller: Some(every_role().0),
                status: 408,
                returned: None,
                created: None,
                arrived: unsaid(),
            }],
            "{collection}: what was put on record"
        );

        slow.store(false, Ordering::Relaxed);

        if example.operations.contains(&"list") {
            let listed = send(&app, "GET", &collection, None).await;

            assert_eq!(
                listed.body["total"],
                json!(0),
                "{collection}: nothing was added"
            );
        }
    }
}

// An answer that is there when it is looked for is passed on, however late
// the looking is (`to_its_end`, in src/timeout.rs): work that ended in time
// is not answered 408 for that. Asked on one thread, which the handler keeps
// busy across the moment once its work is done, as a loaded machine keeps
// it: the answer is ready, and is looked at only when the time is up. (Work
// that ends at the limit itself may be answered either way: that file says
// how often.)
#[tokio::test]
async fn work_that_ended_is_answered_as_it_ended_however_late_that_is_seen() {
    const LIMIT: Duration = Duration::from_millis(300);

    let done = Arc::new(AtomicBool::new(false));
    let (app, _work) = timeout::within(
        Router::new().route(
            "/close",
            post({
                let done = Arc::clone(&done);

                move |_body: Bytes| async move {
                    tokio::time::sleep(LIMIT - Duration::from_millis(150)).await;
                    done.store(true, Ordering::Relaxed);
                    // Not waited through: nothing else runs until it is over.
                    std::thread::sleep(Duration::from_millis(300));

                    StatusCode::CREATED
                }
            }),
        ),
        LIMIT,
    );
    let answer = answer_to(
        &app,
        Request::builder()
            .method("POST")
            .uri("/close")
            .body(Body::from("{}"))
            .expect("a request that can be built"),
    )
    .await;

    assert!(done.load(Ordering::Relaxed));
    assert_eq!(answer.status, StatusCode::CREATED);
}

// The one answer of a handler's that is not passed on as it is (`to_its_end`,
// in src/timeout.rs): its 408. A generated route gives that when its body
// was cut off by the time, which is the very moment the limit's own 408 is
// due, and which of the two is seen first is the scheduler's choice. Whoever
// sent the request hears one thing either way, to the byte: no body, and
// `Connection: close`. Asked here of a handler that answers 408 at once, so
// that there is no choice to be made and the answer seen is the handler's.
#[tokio::test]
async fn a_handlers_own_408_goes_out_as_the_limits_does() {
    let (app, _work) = timeout::within(
        Router::new().route(
            "/late",
            post(|| async {
                (
                    StatusCode::REQUEST_TIMEOUT,
                    axum::Json(json!({ "error": "timed_out" })),
                )
            }),
        ),
        Duration::from_secs(30),
    );
    let answer = answer_to(
        &app,
        Request::builder()
            .method("POST")
            .uri("/late")
            .body(Body::empty())
            .expect("a request that can be built"),
    )
    .await;

    assert_eq!(answer.status, StatusCode::REQUEST_TIMEOUT);
    assert_eq!(answer.body, Value::String(String::new()));
    assert_eq!(
        answer.headers.get(header::CONNECTION),
        Some(&HeaderValue::from_static("close"))
    );
    assert_eq!(answer.headers.get(header::CONTENT_TYPE), None);
}

// What `src/listen.rs` hands the HTTP library a clock for: a request whose
// header lines do not all arrive, and a connection nothing is asked on. Each
// is closed once the header lines have had their time, which is the request's
// own where that is under a minute.
#[tokio::test]
async fn a_connection_whose_header_lines_do_not_arrive_is_closed() {
    const LIMIT: Duration = Duration::from_millis(400);

    assert_eq!(listen::headers_within(LIMIT), LIMIT);
    assert_eq!(
        listen::headers_within(Duration::from_secs(300)),
        listen::HEADERS_AT_MOST
    );
    assert_eq!(listen::HEADERS_AT_MOST, Duration::from_secs(60));

    let (server, _serving) = listening_until(
        Router::new().route("/health", get(|| async { "ok" })),
        LIMIT,
        timeout::Work::default(),
        std::future::pending(),
    )
    .await;
    let closed_in_time = |took: Duration, what: &str| {
        // Not before its time, give or take what the two clocks differ by.
        assert!(
            took + Duration::from_millis(50) >= LIMIT,
            "{what}: {took:?}"
        );
    };

    // Half of a request's header lines, and then nothing.
    let mut unfinished = TcpStream::connect(server).await.expect("a connection");

    unfinished
        .write_all(b"GET /health HTTP/1.1\r\nHost: app.te")
        .await
        .expect("header lines that can be sent");

    let (said, took) = until_closed(&mut unfinished, LIMIT + Duration::from_secs(1))
        .await
        .expect(
            "header lines that did not arrive closed the connection within a second of the limit",
        );

    // Closed, and nothing said: there is no request yet to answer.
    assert_eq!(said, "");
    closed_in_time(took, "half a request's header lines");

    // Nothing at all.
    let mut silent = TcpStream::connect(server).await.expect("a connection");
    let (said, took) = until_closed(&mut silent, LIMIT + Duration::from_secs(1))
        .await
        .expect("a connection nothing was asked on was closed within a second of the limit");

    assert_eq!(said, "");
    closed_in_time(took, "a connection nothing was asked on");

    // And one that was answered, and asks nothing more.
    let mut kept_open = TcpStream::connect(server).await.expect("a connection");

    kept_open
        .write_all(b"GET /health HTTP/1.1\r\nHost: app.test\r\n\r\n")
        .await
        .expect("a request that can be sent");

    let (said, took) = until_closed(&mut kept_open, LIMIT + Duration::from_secs(1))
        .await
        .expect("a connection kept open after an answer was closed within a second of the limit");

    assert!(said.starts_with("HTTP/1.1 200 "), "{said}");
    closed_in_time(took, "a connection kept open after an answer");
}

// A connection whose first bytes could be the start of HTTP/2, which opens
// with `PRI * HTTP/2.0`. The HTTP library, asked to find out which HTTP a
// connection speaks, reads those bytes with no clock running for as long as
// they match: one `P` and nothing more was a connection held open for good.
// `src/listen.rs` serves HTTP/1 and nothing else, and keeps a clock of its
// own on the first request besides. So such a connection is one like any
// other, and so is a request that happens to begin with that letter.
#[tokio::test]
async fn a_connection_that_begins_as_http2_would_is_closed_in_time_like_any_other() {
    const LIMIT: Duration = Duration::from_millis(400);

    let (server, _serving) = listening_until(
        Router::new().route(
            "/made",
            post(|body: String| async move { (StatusCode::CREATED, body) }),
        ),
        LIMIT,
        timeout::Work::default(),
        std::future::pending(),
    )
    .await;

    for first in ["P", "PR", "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"] {
        let mut stream = TcpStream::connect(server).await.expect("a connection");

        stream
            .write_all(first.as_bytes())
            .await
            .expect("bytes that can be sent");

        let (said, took) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
            .await
            .unwrap_or_else(|| panic!("{first:?} was closed within a second of the limit"));

        // The whole opening is not HTTP/1 and is turned away as soon as that
        // is seen. Less than a line of it is a request still arriving, and
        // has the time one is given: closed then, with nothing said.
        if first.len() < 3 {
            assert_eq!(said, "", "{first:?}");
            assert!(
                took + Duration::from_millis(50) >= LIMIT,
                "{first:?}: {took:?}"
            );
        }
    }

    // A request that begins with the letter and arrives in time is answered.
    let mut stream = TcpStream::connect(server).await.expect("a connection");

    stream
        .write_all(b"P")
        .await
        .expect("a letter that can be sent");
    tokio::time::sleep(LIMIT / 2).await;
    stream
        .write_all(
            b"OST /made HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\nContent-Length: 2\r\n\r\nhi",
        )
        .await
        .expect("the rest of a request that can be sent");

    let (said, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
        .await
        .expect("a request that arrived in time was answered and its connection closed");

    assert!(said.starts_with("HTTP/1.1 201 "), "{said}");
    assert!(said.ends_with("hi"), "{said}");
}

// That clock is for a connection's first request and stops there (`unasked`,
// in src/listen.rs). A connection that has asked once is the HTTP library's
// to time from then on, and a later request on it that is still being
// answered when the first clock would have run out is answered.
#[tokio::test]
async fn a_connection_that_has_asked_once_is_not_closed_by_the_wait_for_its_first_request() {
    const LIMIT: Duration = Duration::from_millis(600);

    let (server, _serving) = listening_until(
        Router::new().route("/quick", get(|| async { "ok" })).route(
            "/slow",
            get(|| async {
                tokio::time::sleep(LIMIT / 2).await;

                "done"
            }),
        ),
        LIMIT,
        timeout::Work::default(),
        std::future::pending(),
    )
    .await;
    let mut stream = TcpStream::connect(server).await.expect("a connection");

    stream
        .write_all(b"GET /quick HTTP/1.1\r\nHost: app.test\r\n\r\n")
        .await
        .expect("a request that can be sent");

    let first = head_heard(&mut stream, Duration::from_secs(2)).await;

    assert!(first.starts_with("HTTP/1.1 200 "), "{first}");

    // Asked again two thirds of the way to where the first clock would have
    // run out, for work that ends after it.
    tokio::time::sleep(LIMIT * 2 / 3).await;
    stream
        .write_all(b"GET /slow HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\n\r\n")
        .await
        .expect("a second request that can be sent");

    let (said, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
        .await
        .expect("the second request was answered and its connection closed");

    assert!(said.contains("HTTP/1.1 200 "), "{said}");
    assert!(said.ends_with("done"), "{said}");
}

// How a server stops (`listen::serve`): what it was asked is answered, a
// connection with nothing asked on it is closed, and a client half way
// through its header lines is not waited for. Waited for, that client keeps
// a stopping server up for as long as header lines are given, and nothing
// after the wait (the work nobody is waiting for, the database) is reached
// until then.
#[tokio::test]
async fn a_server_told_to_stop_answers_what_it_was_asked_and_waits_for_no_other_client() {
    // Long, so that a server which waited for the header lines is told from
    // one that did not.
    const LIMIT: Duration = Duration::from_secs(8);

    let (app, work) = timeout::within(
        Router::new()
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_millis(400)).await;

                    "done"
                }),
            )
            .route("/quick", get(|| async { "ok" })),
        LIMIT,
    );
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let (server, serving) = listening_until(app, LIMIT, work, async move {
        let _ = stopped.await;
    })
    .await;

    let mut unfinished = TcpStream::connect(server).await.expect("a connection");
    let mut kept_open = TcpStream::connect(server).await.expect("a connection");
    let mut silent = TcpStream::connect(server).await.expect("a connection");
    let mut at_work = TcpStream::connect(server).await.expect("a connection");

    unfinished
        .write_all(b"GET /quick HTTP/1.1\r\nHost: app.te")
        .await
        .expect("header lines that can be sent");
    kept_open
        .write_all(b"GET /quick HTTP/1.1\r\nHost: app.test\r\n\r\n")
        .await
        .expect("a request that can be sent");

    let answered = head_heard(&mut kept_open, Duration::from_secs(2)).await;

    assert!(answered.starts_with("HTTP/1.1 200 "), "{answered}");
    at_work
        .write_all(b"GET /slow HTTP/1.1\r\nHost: app.test\r\n\r\n")
        .await
        .expect("a request that can be sent");
    // Long enough for it to have arrived, and not for it to be answered.
    tokio::time::sleep(Duration::from_millis(100)).await;

    let told = std::time::Instant::now();

    stop.send(()).expect("a server that is still serving");

    // The connection nothing is being asked on is told to finish, and has
    // nothing to: closed at once, while the request in flight is still 300
    // milliseconds from its answer.
    let (nothing, _) = until_closed(&mut kept_open, Duration::from_millis(200))
        .await
        .expect("the connection nothing was asked on was closed at once");

    assert_eq!(nothing, "");

    // And so is one that nothing was ever asked on.
    let (nothing, _) = until_closed(&mut silent, Duration::from_millis(200))
        .await
        .expect("the connection nothing had been sent on was closed at once");

    assert_eq!(nothing, "");

    // No new connection is taken from then on, and not only once the server
    // has gone: the port is closed. (Where the machine takes its time over
    // refusing, not being let in for this long is the same answer.)
    let taken = tokio::time::timeout(Duration::from_millis(100), TcpStream::connect(server)).await;

    assert!(
        !matches!(taken, Ok(Ok(_))),
        "it takes no more connections once it is told to stop"
    );

    // The request in flight is answered, on a connection it is told is
    // closing and that then closes: when it was answered, and not a second
    // later with everything else that is still open.
    let (slow, _) = until_closed(&mut at_work, Duration::from_secs(2))
        .await
        .expect("the request in flight was answered and its connection closed");

    assert!(slow.starts_with("HTTP/1.1 200 "), "{slow}");
    assert!(slow.ends_with("done"), "{slow}");
    assert!(slow.contains("\r\nconnection: close\r\n"), "{slow}");
    assert!(
        told.elapsed() < Duration::from_millis(900),
        "closed with its answer: {:?}",
        told.elapsed()
    );

    let left = tokio::time::timeout(Duration::from_secs(4), serving)
        .await
        .expect("the server stopped without waiting for the header lines")
        .expect("a server that did not panic");

    assert_eq!(left, 0);
    assert!(
        told.elapsed() >= Duration::from_millis(250),
        "it did not stop before what it was asked was answered"
    );
    assert!(
        TcpStream::connect(server).await.is_err(),
        "it takes no more connections"
    );

    let (said, _) = until_closed(&mut unfinished, Duration::from_secs(1))
        .await
        .expect("the client half way through its header lines was cut off");

    assert_eq!(said, "");
}

// And the work nobody is waiting for (`Work`): a request answered 408 goes on
// changing what it was changing, and a server that stopped without waiting
// for it would cut it off between a change and the line that puts it on
// record. It is waited for, for as long again as a request is given, and
// work that outlasts that is counted and said.
#[tokio::test]
async fn a_server_told_to_stop_waits_for_work_nobody_is_waiting_for() {
    const LIMIT: Duration = Duration::from_millis(300);

    for (takes, left_at_work) in [
        // Over the limit, and done within as long again.
        (LIMIT + Duration::from_millis(200), 0),
        // Not done by then either.
        (LIMIT * 10, 1),
    ] {
        let finished = Arc::new(AtomicBool::new(false));
        let (app, work) = timeout::within(
            Router::new().route(
                "/slow",
                post({
                    let finished = Arc::clone(&finished);

                    move |_body: Bytes| async move {
                        tokio::time::sleep(takes).await;
                        finished.store(true, Ordering::Relaxed);

                        "late"
                    }
                }),
            ),
            LIMIT,
        );
        let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
        let (server, serving) = listening_until(app, LIMIT, work, async move {
            let _ = stopped.await;
        })
        .await;
        let mut stream = TcpStream::connect(server).await.expect("a connection");

        stream
            .write_all(b"POST /slow HTTP/1.1\r\nHost: app.test\r\nContent-Length: 2\r\n\r\n{}")
            .await
            .expect("a request that can be sent");

        let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
            .await
            .expect("the connection closed within a second of the limit");

        assert!(answer.starts_with("HTTP/1.1 408 "), "{answer}");
        // Answered, and still at work.
        assert!(!finished.load(Ordering::Relaxed));
        stop.send(()).expect("a server that is still serving");

        // Twice the limit and a second is the longest a stop takes.
        let left = tokio::time::timeout(LIMIT * 2 + Duration::from_secs(2), serving)
            .await
            .expect("the server stopped within its bound")
            .expect("a server that did not panic");

        assert_eq!(left, left_at_work, "work that takes {takes:?}");
        assert_eq!(
            finished.load(Ordering::Relaxed),
            left_at_work == 0,
            "work that takes {takes:?}"
        );
    }
}

// How long a stopping server waits for the database's connections
// (`database::close`): closing a pool waits for every connection to be given
// back, and one held by work that was given up on may never be.
#[tokio::test]
async fn a_pool_with_a_connection_still_out_is_given_up_on_in_time() {
    let Ok(url) = std::env::var("TEST_DATABASE_URL") else {
        eprintln!("TEST_DATABASE_URL is not set: how long a pool is waited for was not tested");
        return;
    };
    let pool = PgPoolOptions::new()
        .max_connections(2)
        .connect(&url)
        .await
        .expect("a database at TEST_DATABASE_URL");
    let out = pool.acquire().await.expect("a connection");
    // With a bound of this test's own: a close that waits for the connection
    // would otherwise wait for as long as the test is let run.
    let closed = tokio::time::timeout(
        Duration::from_secs(5),
        database::close(&pool, Duration::from_millis(300)),
    )
    .await
    .expect("a close that gave up when it was told to");

    assert!(!closed);

    // Given back, there is nothing left to wait for.
    drop(out);
    assert!(database::close(&pool, Duration::from_secs(5)).await);
}

// ---- A write from another site ---------------------------------------------
//
// A page on any site can have a browser send a write to an address it knows:
// a form, or a request that reads no answer (`fetch` with `mode: "no-cors"`).
// The browser sends it with whatever it holds for the address, a certificate
// first of all: with `"auth": "client-certificate"` who is calling is nothing
// the page has to know or send. Such a request carries a body of the page's
// choosing under one of three types, none of them JSON, and the browser says
// on it where it comes from (`Sec-Fetch-Site`, and `Origin`).
//
// Two things refuse it, each by itself, and these hold both, asked of this
// service directly, where a browser can be pointed as at any address:
//
// - what the service listens with (`listen::serve`) takes no write that a
//   browser says comes from another site (`src/cross_site.rs`, which
//   `tests/cross_site.rs` holds case by case);
// - the generated routes read a body as JSON only where it says it is JSON,
//   and answer any other 415 with nothing read.

/// What a browser writes on a request that a page of another site had it send.
const FROM_ELSEWHERE: [(&str, &str); 2] = [
    ("Origin", "https://elsewhere.example"),
    ("Sec-Fetch-Site", "cross-site"),
];

/// What `fetch` calls a body of text it is given, with no type said.
const AS_TEXT: &str = "text/plain;charset=UTF-8";

/// One request over a connection of its own, with these header lines beside
/// the ones a request cannot do without, and what it was answered: the
/// status, and the body as JSON.
async fn sent_over(
    server: SocketAddr,
    method: &str,
    path: &str,
    lines: &[(&str, &str)],
    body: &str,
) -> (u16, Value) {
    let mut stream = TcpStream::connect(server)
        .await
        .expect("a server that takes connections");
    let said: String = lines
        .iter()
        .map(|(name, value)| format!("{name}: {value}\r\n"))
        .collect();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\n{said}Content-Length: {}\r\n\r\n{body}",
        body.len()
    );

    stream
        .write_all(request.as_bytes())
        .await
        .expect("a request that can be sent");

    let (answer, _) = until_closed(&mut stream, Duration::from_secs(5))
        .await
        .expect("an answer, and then the connection closed");
    let (head, said) = answer.split_once("\r\n\r\n").unwrap_or((&answer, ""));

    (
        head.split(' ')
            .nth(1)
            .and_then(|status| status.parse().ok())
            .unwrap_or(0),
        serde_json::from_str(said).unwrap_or(Value::Null),
    )
}

/// Every example that can be created, and listed to see whether it was.
fn made_and_listed() -> Vec<ResourceExample> {
    app::examples()
        .into_iter()
        .filter(|example| {
            example.operations.contains(&"create") && example.operations.contains(&"list")
        })
        .collect()
}

#[tokio::test]
async fn a_write_that_a_page_of_another_site_had_a_browser_send_is_refused_and_stores_nothing() {
    for example in made_and_listed() {
        let server = listening(served()).await;
        let path = format!("/{}", example.resource);
        let body = example.create.to_string();
        // The write, with these lines, and how many records there are after.
        let written = async |lines: &[(&str, &str)]| {
            let (status, said) = sent_over(server, "POST", &path, lines, &body).await;
            let (_, listed) = sent_over(server, "GET", &path, &[], "").await;

            (status, said["error"].clone(), listed["total"].clone())
        };
        let own = [
            ("Sec-Fetch-Site", "same-origin"),
            ("Content-Type", "application/json"),
        ];

        // From a page of this origin, and from what is no browser at all,
        // which says neither header.
        assert_eq!(written(&own).await, (201, Value::Null, json!(1)), "{path}");
        assert_eq!(
            written(&[("Content-Type", "application/json")]).await,
            (201, Value::Null, json!(2)),
            "{path}"
        );
        // As `fetch(url, { method: "POST", mode: "no-cors", credentials:
        // "include", body })` sends it: a body that reads as JSON, called
        // text.
        assert_eq!(
            written(&[
                FROM_ELSEWHERE[0],
                FROM_ELSEWHERE[1],
                ("Content-Type", AS_TEXT)
            ])
            .await,
            (403, json!("cross_site"), json!(2)),
            "{path}"
        );
        // Whatever it calls its body: the listener does not ask.
        assert_eq!(
            written(&[
                FROM_ELSEWHERE[0],
                FROM_ELSEWHERE[1],
                ("Content-Type", "application/json")
            ])
            .await,
            (403, json!("cross_site"), json!(2)),
            "{path}"
        );
        // From a sibling of this site too, which is somebody else.
        assert_eq!(
            written(&[
                ("Sec-Fetch-Site", "same-site"),
                ("Content-Type", "application/json")
            ])
            .await,
            (403, json!("cross_site"), json!(2)),
            "{path}"
        );
        // And where a browser says only where the page is, and that is not
        // here: one too old for `Sec-Fetch-Site` still says `Origin` on a
        // write.
        assert_eq!(
            written(&[FROM_ELSEWHERE[0], ("Content-Type", "application/json")]).await,
            (403, json!("cross_site"), json!(2)),
            "{path}"
        );
        // What gets past the listener, with neither header on it, is refused
        // by the routes for what it calls its body, with nothing read.
        assert_eq!(
            written(&[("Content-Type", AS_TEXT)]).await,
            (415, json!("unsupported_media_type"), json!(2)),
            "{path}"
        );
    }
}

#[tokio::test]
async fn a_body_that_does_not_say_it_is_json_is_not_read_as_json() {
    for example in made_and_listed() {
        let app = served();
        let path = format!("/{}", example.resource);
        // A write of this body under this type, or under none, in process.
        let sent = async |method: &str, at: &str, kind: Option<&str>, body: &Value| {
            let request = Request::builder().method(method).uri(at);
            let request = match kind {
                Some(kind) => request.header(header::CONTENT_TYPE, kind),
                None => request,
            }
            .body(Body::from(body.to_string()))
            .expect("a request that can be built");

            answer_to(&app, request).await
        };

        // A form's three types, no type at all, and JSON under another name.
        for kind in [
            Some(AS_TEXT),
            Some("application/x-www-form-urlencoded"),
            Some("multipart/form-data"),
            Some("application/merge-patch+json"),
            Some("application/jsonx"),
            None,
        ] {
            let answer = sent("POST", &path, kind, &example.create).await;

            assert_eq!(
                answer.status,
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "{path}, sent as {kind:?}"
            );
            assert_eq!(
                answer.body["error"],
                json!("unsupported_media_type"),
                "{path}, sent as {kind:?}"
            );
        }

        assert_eq!(
            send(&app, "GET", &path, None).await.body["total"],
            json!(0),
            "{path}"
        );

        // JSON said with a character set, in any case of letters, is JSON.
        let created = sent(
            "POST",
            &path,
            Some("Application/JSON; charset=utf-8"),
            &example.create,
        )
        .await;

        assert_eq!(created.status, StatusCode::CREATED, "{path}");

        if !example.operations.contains(&"update") {
            continue;
        }

        // And the same for a body that replaces a record, or changes one.
        let one = address(&example, &created.body);

        for method in ["PUT", "PATCH"] {
            assert_eq!(
                sent(method, &one, Some(AS_TEXT), &example.replace)
                    .await
                    .status,
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "{method} {one}"
            );
        }

        if example.operations.contains(&"read") {
            assert_eq!(
                send(&app, "GET", &one, None).await.body,
                created.body,
                "{one}"
            );
        }

        assert_eq!(
            sent("PUT", &one, Some("application/json"), &example.replace)
                .await
                .status,
            StatusCode::OK,
            "{one}"
        );
    }
}

// The routes' rule rests on one thing a browser does: a page of another site
// that would send `application/json` has to ask first (`OPTIONS`, a
// preflight), and goes on only where the answer names its origin. Nothing in
// this project answers that way. Were something added that does (a CORS layer
// with every origin let in), JSON would stop being a type that only this
// app's own pages can send, and what the service listens with would be the
// one refusal left. So this fails on the day that is added.
#[tokio::test]
async fn a_page_of_another_site_that_asks_first_is_given_no_leave_to_send_json() {
    for example in made_and_listed() {
        let app = served();
        let path = format!("/{}", example.resource);
        let lets = |answer: &Answer| -> Vec<String> {
            answer
                .headers
                .keys()
                .map(|name| name.as_str().to_string())
                .filter(|name| name.starts_with("access-control-"))
                .collect()
        };
        let asked = answer_to(
            &app,
            Request::builder()
                .method("OPTIONS")
                .uri(&path)
                .header("origin", "https://elsewhere.example")
                .header("sec-fetch-site", "cross-site")
                .header("access-control-request-method", "POST")
                .header("access-control-request-headers", "content-type")
                .body(Body::empty())
                .expect("a request that can be built"),
        )
        .await;
        // Nor is an answer to a read one that a page elsewhere is let look at.
        let listed = answer_to(
            &app,
            Request::builder()
                .method("GET")
                .uri(&path)
                .header("origin", "https://elsewhere.example")
                .body(Body::empty())
                .expect("a request that can be built"),
        )
        .await;

        assert_eq!(lets(&asked), Vec::<String>::new(), "{path}");
        assert_eq!(lets(&listed), Vec::<String>::new(), "{path}");
    }
}

// ---- GraphQL ------------------------------------------------------------------
//
// A project that asks for GraphQL (`"graphql": "graph"` or `"subgraph"` under `"server"` in
// formation.config.json) answers queries and mutations at one more path, over
// the handlers its routes ask. What these hold is the mounting: that the path
// is behind what the routes are behind (who is calling, the record of what was
// tried, a request's time, the refusal of a write from another site) and over
// the same records. Each is asked through the listener the service has, since
// a mutation is a POST like any other, and a path beside the app and not
// inside it would answer one from anywhere.
//
// In a project that asks for none they find nothing to ask, except the first,
// which holds that there is none.

/// Every resource that can be made and counted over GraphQL, with its example.
fn over_graphql() -> Vec<(&'static app::GraphqlExample, ResourceExample)> {
    app::GRAPHQL_EXAMPLES
        .iter()
        .flat_map(|asked| {
            app::examples()
                .into_iter()
                .filter(|example| example.resource == asked.resource)
                .map(move |example| (asked, example))
        })
        .collect()
}

/// A document and its variables, as the body of a request.
fn document(query: &str, variables: Value) -> String {
    json!({ "query": query, "variables": variables }).to_string()
}

/// The body that makes a resource's example record.
fn making(asked: &app::GraphqlExample, example: &ResourceExample) -> String {
    document(asked.create, json!({ "input": example.create }))
}

/// One GraphQL request put to the app in process, with these header lines.
async fn asked_of(app: &Router, body: &str, lines: &[(&str, &str)]) -> Answer {
    let request = lines
        .iter()
        .fold(
            Request::builder()
                .method("POST")
                .uri(app::GRAPHQL_PATH.unwrap_or_default())
                .header(header::CONTENT_TYPE, "application/json"),
            |request, (name, value)| request.header(*name, *value),
        )
        .body(Body::from(body.to_string()))
        .expect("a request that can be built");

    answer_to(app, request).await
}

/// A way of identifying callers that counts how often it is asked, and lets
/// everybody through.
#[derive(Clone, Default)]
struct Counted(Arc<Mutex<usize>>);

impl Counted {
    fn times(&self) -> usize {
        *self.0.lock().expect("a count nobody panicked holding")
    }
}

impl Identify for Counted {
    async fn identify(
        &self,
        _header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        *self.0.lock().expect("a count nobody panicked holding") += 1;

        Ok(every_role().0)
    }
}

// What the config says, and what the app does, in every project.
#[tokio::test]
async fn it_answers_graphql_exactly_where_the_project_asks_for_it() {
    let config: Value = serde_json::from_str(
        include_str!("../formation.config.json").trim_start_matches('\u{feff}'),
    )
    .expect("a formation.config.json that is JSON");
    let asked = config["server"]["graphql"].as_str();
    let wanted = matches!(asked, Some("graph" | "subgraph"));
    let answer = send(
        &served(),
        "POST",
        "/graphql",
        Some(&json!({ "query": "{ __typename }" })),
    )
    .await;

    assert_eq!(app::GRAPHQL_PATH.is_some(), wanted);

    if wanted {
        assert_eq!(answer.status, StatusCode::OK);
        assert_eq!(answer.body, json!({ "data": { "__typename": "Query" } }));

        // What a gateway asks a subgraph, and a graph that is none has no field for.
        let schema = send(
            &served(),
            "POST",
            "/graphql",
            Some(&json!({ "query": "{ _service { sdl } }" })),
        )
        .await;

        assert_eq!(
            schema.status,
            if asked == Some("subgraph") {
                StatusCode::OK
            } else {
                StatusCode::UNPROCESSABLE_ENTITY
            }
        );
    } else {
        assert_eq!(answer.status, StatusCode::NOT_FOUND);
        assert!(app::GRAPHQL_EXAMPLES.is_empty());
    }
}

/// A record made over GraphQL and one made over the routes, by one app: each
/// way finds both, and both are on record alike, down to where they came from.
async fn one_service_two_ways(
    app: Router,
    kept: &Kept,
    asked: &app::GraphqlExample,
    example: &ResourceExample,
) {
    let path = app::GRAPHQL_PATH.expect("an app that answers GraphQL");
    let collection = format!("/{}", example.resource);
    let server = listening(app).await;
    let json_body = [("Content-Type", "application/json")];
    let counted = async || {
        let (_, by_graph) = sent_over(
            server,
            "POST",
            path,
            &json_body,
            &document(asked.list, json!({})),
        )
        .await;
        let (_, by_route) = sent_over(server, "GET", &collection, &[], "").await;

        (
            by_graph["data"]["found"]["total"].clone(),
            by_route["total"].clone(),
        )
    };

    let (status, made) = sent_over(server, "POST", path, &json_body, &making(asked, example)).await;
    let key = key_of(example, &made["data"]["made"]);

    assert_eq!(status, 200, "{collection}: {made}");
    assert_eq!(made.get("errors"), None, "{collection}");
    // The record the route has under that key is the one that was sent.
    let (_, listed) = sent_over(server, "GET", &collection, &[], "").await;

    assert!(
        listed["items"].as_array().is_some_and(|items| items
            .iter()
            .any(|one| key_of(example, one) == key && holds(one, &example.create))),
        "{collection}: {listed}"
    );
    assert_eq!(counted().await, (json!(1), json!(1)), "{collection}");

    let (status, _) = sent_over(
        server,
        "POST",
        &collection,
        &json_body,
        &example.create.to_string(),
    )
    .await;

    // A key the caller chooses is taken by now. The attempt is on record all
    // the same, and what there is to count is what there was.
    let second = status == 201;

    assert!(second || status == 409, "{collection}: {status}");

    let there = json!(if second { 2 } else { 1 });

    assert_eq!(counted().await, (there.clone(), there), "{collection}");

    let creates: Vec<AuditEntry> = whole(kept)
        .into_iter()
        .filter(|entry| entry.operation == AuditOperation::Create)
        .collect();
    let [by_graph, by_route] = creates.as_slice() else {
        panic!("{collection}: two creates on record, and not {creates:?}");
    };

    assert_eq!(by_graph.key.as_deref(), Some(key.as_str()), "{collection}");
    assert_eq!((by_graph.status, by_route.status), (201, status));
    assert_eq!(by_graph.caller, by_route.caller, "{collection}");
    assert_eq!(
        by_graph.caller,
        asks(example.resource).then(|| every_role().0),
        "{collection}"
    );
    assert_eq!(by_graph.arrived.peer.as_deref(), Some("127.0.0.1"));
    assert_eq!(by_route.arrived.peer.as_deref(), Some("127.0.0.1"));
    // And a read is there exactly where the project keeps them, whichever way
    // it was asked: the two counts of each way, and the one above them.
    assert_eq!(
        on_record(kept)
            .iter()
            .filter(|entry| entry["operation"] == "list")
            .count(),
        if keeps_reads() { 5 } else { 0 },
        "{collection}"
    );
}

#[tokio::test]
async fn what_graphql_makes_the_routes_read_and_both_are_on_record_alike_in_memory() {
    for (asked, example) in over_graphql() {
        let kept = Kept::default();
        let app = app::memory_app_with(kept.clone(), every_role());

        one_service_two_ways(app, &kept, asked, &example).await;
    }
}

#[tokio::test]
async fn what_graphql_makes_the_routes_read_and_both_are_on_record_alike_in_postgres() {
    for (asked, example) in over_graphql() {
        let Some((outside, pool, schema)) =
            migrated(&format!("graphql_{}", asked.resource.replace('-', "_"))).await
        else {
            return;
        };
        let kept = Kept::default();
        let app = app::postgres_app_with(pool.clone(), kept.clone(), every_role());

        one_service_two_ways(app, &kept, asked, &example).await;
        dropped(outside, pool, &schema).await;
    }
}

// A browser sends a mutation for a page of another site as it sends any other
// POST, with the caller's certificate where there is one. The listener refuses
// it before the app has it: nobody is asked who is calling, nothing is stored
// and nothing is written of it.
#[tokio::test]
async fn a_mutation_that_a_page_of_another_site_had_a_browser_send_is_refused_and_changes_nothing()
{
    for (asked, example) in over_graphql() {
        let path = app::GRAPHQL_PATH.expect("an app that answers GraphQL");
        let kept = Kept::default();
        let counted = Counted::default();
        let server = listening(app::memory_app_with(kept.clone(), counted.clone())).await;
        let body = making(asked, &example);
        let refused: [&[(&str, &str)]; 4] = [
            &[("Sec-Fetch-Site", "cross-site")],
            &[("Sec-Fetch-Site", "same-site")],
            // A browser too old for `Sec-Fetch-Site` still says where its page is.
            &[("Origin", "https://elsewhere.example")],
            &FROM_ELSEWHERE,
        ];

        for said in refused {
            let lines: Vec<(&str, &str)> = said
                .iter()
                .copied()
                .chain([("Content-Type", "application/json")])
                .collect();
            let (status, answer) = sent_over(server, "POST", path, &lines, &body).await;

            assert_eq!(
                (status, &answer["error"]),
                (403, &json!("cross_site")),
                "{said:?}"
            );
        }

        assert_eq!(counted.times(), 0, "nobody was asked who is calling");
        assert_eq!(whole(&kept), Vec::new(), "nothing was put on record");

        // The same mutation from a page of this origin, which is the first
        // there is a record of.
        let own = [
            ("Sec-Fetch-Site", "same-origin"),
            ("Origin", "http://app.test"),
            ("Content-Type", "application/json"),
        ];
        let (status, made) = sent_over(server, "POST", path, &own, &body).await;
        let (_, listed) =
            sent_over(server, "GET", &format!("/{}", example.resource), &[], "").await;

        assert_eq!(status, 200);
        assert_eq!(made.get("errors"), None, "{made}");
        assert_eq!(listed["total"], json!(1));
        assert_eq!(
            whole(&kept)
                .iter()
                .filter(|entry| entry.operation == AuditOperation::Create)
                .count(),
            1
        );
    }
}

// The listener lets a read through from anywhere, and a GET is one. So nothing
// may be asked of the graph by GET, whatever page it comes from: an address is
// what a link and an image can send, and is what gets written down.
#[tokio::test]
async fn a_query_in_an_address_is_not_answered_whatever_page_it_comes_from() {
    for (asked, example) in over_graphql() {
        let path = app::GRAPHQL_PATH.expect("an app that answers GraphQL");
        let kept = Kept::default();
        let counted = Counted::default();
        let server = listening(app::memory_app_with(kept.clone(), counted.clone())).await;
        let pages: [&[(&str, &str)]; 3] =
            [&[], &[("Sec-Fetch-Site", "same-origin")], &FROM_ELSEWHERE];

        for said in pages {
            for address in [
                format!("{path}?query={}", encoded(asked.list)),
                format!(
                    "{path}?query={}&variables={}",
                    encoded(asked.create),
                    encoded(&json!({ "input": example.create }).to_string())
                ),
            ] {
                let (status, _) = sent_over(server, "GET", &address, said, "").await;

                assert_eq!(status, 404, "{said:?}: {address}");
            }
        }

        assert_eq!(counted.times(), 0);
        assert_eq!(whole(&kept), Vec::new());
    }
}

// Who may do what is the routes' to say, and the graph says the same: in their
// words, with what to come back with, and on record as they put it there.
#[tokio::test]
async fn a_caller_it_cannot_identify_is_refused_over_graphql_as_the_routes_refuse_them() {
    for (asked, example) in over_graphql() {
        let guarded = |operation: &str| {
            ruled().into_iter().any(|(resource, named, grant)| {
                resource == example.resource && named == operation && grant != Grant::Anyone
            })
        };
        let collection = format!("/{}", example.resource);
        let kept = Kept::default();
        // Named by this header, and nobody without it.
        let app = app::memory_app_with(kept.clone(), NamedBy("x-named"));

        if guarded("create") {
            let route = send(&app, "POST", &collection, Some(&example.create)).await;
            let graph = asked_of(&app, &making(asked, &example), &[]).await;

            assert_eq!(route.status, StatusCode::UNAUTHORIZED);
            assert_eq!(graph.status, StatusCode::OK);
            assert_eq!(graph.body["data"]["made"], Value::Null);
            assert_eq!(graph.body["errors"][0]["extensions"], route.body);
            assert!(graph.headers.contains_key(header::WWW_AUTHENTICATE));
            assert_eq!(
                graph.headers.get(header::WWW_AUTHENTICATE),
                route.headers.get(header::WWW_AUTHENTICATE)
            );

            let tried = on_record(&kept);

            assert_eq!(tried.len(), 2, "{tried:?}");
            assert_eq!(tried[0], tried[1]);
            assert_eq!(tried[0]["status"], json!(401));
        }

        if guarded("list") {
            let graph = asked_of(&app, &document(asked.list, json!({})), &[]).await;

            assert_eq!(graph.body["data"]["found"], Value::Null);
            assert_eq!(
                graph.body["errors"][0]["extensions"],
                json!({ "error": "unauthenticated" })
            );
        }

        // Nothing came of what was refused, and the same mutation from
        // somebody is carried out.
        let named = [("x-named", "somebody")];
        let before = sent_with(&app, &collection, &named).await;
        let made = asked_of(&app, &making(asked, &example), &named).await;
        let after = sent_with(&app, &collection, &named).await;

        assert_eq!(before.body["total"], json!(0));
        assert_eq!(made.body.get("errors"), None, "{}", made.body);
        assert_eq!(after.body["total"], json!(1));
    }
}

// A request's time is on a mutation as on any write (`src/timeout.rs`): one
// whose body has not arrived when it is up is answered 408, and never done.
#[tokio::test]
async fn a_mutation_still_arriving_when_the_time_is_up_is_never_carried_out() {
    const LIMIT: Duration = Duration::from_millis(400);

    for (asked, example) in over_graphql() {
        let path = app::GRAPHQL_PATH.expect("an app that answers GraphQL");
        let kept = Kept::default();
        let (app, work) = timeout::within(app::memory_app_with(kept.clone(), every_role()), LIMIT);
        let server = listening(app).await;
        let body = making(asked, &example);
        // All but its closing brace, and then that, late.
        let (most, last) = body.split_at(body.len() - 1);
        let mut stream = TcpStream::connect(server).await.expect("a connection");

        stream
            .write_all(
                format!(
                    "POST {path} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{most}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .expect("a request that can be sent");

        let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
            .await
            .expect("the connection closed within a second of the limit");

        assert!(answer.starts_with("HTTP/1.1 408 "), "{answer}");

        let _ = stream.write_all(last.as_bytes()).await;

        assert_eq!(work.ended(Duration::from_secs(2)).await, 0);

        let (_, listed) =
            sent_over(server, "GET", &format!("/{}", example.resource), &[], "").await;

        assert_eq!(listed["total"], json!(0));
        assert!(
            !whole(&kept)
                .iter()
                .any(|entry| entry.operation == AuditOperation::Create)
        );
    }
}

// A route asks who is calling and then reads its body, so a caller who took
// until after the time was up to identify has nothing made
// (`a_caller_identified_only_once_the_time_was_up_changes_nothing`). The graph
// reads the body first, whole and in time, so it has to ask whether the time
// is up once it knows the caller. They were answered 408, nothing is made,
// and what is on record is the 408, as theirs. Nothing to try where the
// mutation is open to anyone: nobody is waited for there.
#[tokio::test]
async fn a_caller_identified_only_once_the_time_was_up_changes_nothing_over_graphql() {
    const LIMIT: Duration = Duration::from_millis(200);

    for (asked, example) in over_graphql() {
        let asked_who = ruled().into_iter().any(|(resource, operation, grant)| {
            resource == example.resource && operation == "create" && grant != Grant::Anyone
        });

        if !asked_who {
            continue;
        }

        let path = app::GRAPHQL_PATH.expect("an app that answers GraphQL");
        let kept = Kept::default();
        let slow = Arc::new(AtomicBool::new(true));
        let (app, work) = timeout::within(
            app::memory_app_with(
                kept.clone(),
                InItsOwnTime {
                    slow: Arc::clone(&slow),
                    takes: LIMIT + Duration::from_millis(150),
                },
            ),
            LIMIT,
        );
        let collection = format!("/{}", example.resource);
        let body = making(asked, &example);
        let mut stream = TcpStream::connect(listening(app.clone()).await)
            .await
            .expect("a connection");

        stream
            .write_all(
                format!(
                    "POST {path} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            )
            .await
            .expect("a request that can be sent");

        let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
            .await
            .expect("the connection closed within a second of the limit");

        assert!(answer.starts_with("HTTP/1.1 408 "), "{path}: {answer}");
        assert_eq!(work.ended(Duration::from_secs(2)).await, 0, "{path}");

        let tried: Vec<(u16, Option<Caller>)> = whole(&kept)
            .into_iter()
            .filter(|entry| entry.operation == AuditOperation::Create)
            .map(|entry| (entry.status, entry.caller))
            .collect();

        assert_eq!(
            tried,
            [(408, Some(every_role().0))],
            "{path}: what was put on record"
        );

        slow.store(false, Ordering::Relaxed);

        let listed = send(&app, "GET", &collection, None).await;

        assert_eq!(
            listed.body["total"],
            json!(0),
            "{collection}: nothing was added"
        );
    }
}

// Two of the above again, with a query that needs no record and no example:
// a project where no resource can be made and counted over GraphQL has
// nothing to try those with, and its path is as open to the internet as any.
#[tokio::test]
async fn graphql_is_behind_the_listener_and_the_time_limit_whatever_the_project_serves() {
    const LIMIT: Duration = Duration::from_millis(400);
    const ASKED: &str = r#"{"query":"{ __typename }"}"#;

    let Some(path) = app::GRAPHQL_PATH else {
        return;
    };
    let counted = Counted::default();
    let server = listening(app::memory_app_with(Kept::default(), counted.clone())).await;
    let from = |lines: &[(&'static str, &'static str)]| -> Vec<(&'static str, &'static str)> {
        lines
            .iter()
            .copied()
            .chain([("Content-Type", "application/json")])
            .collect()
    };
    let (refused, answer) = sent_over(server, "POST", path, &from(&FROM_ELSEWHERE), ASKED).await;
    let own = [("Sec-Fetch-Site", "same-origin")];
    let (answered, said) = sent_over(server, "POST", path, &from(&own), ASKED).await;

    assert_eq!((refused, &answer["error"]), (403, &json!("cross_site")));
    // The same from a page of this origin is answered, so it was the page that
    // was refused and not the path that answers nothing.
    assert_eq!(
        (answered, &said),
        (200, &json!({ "data": { "__typename": "Query" } }))
    );
    assert_eq!(counted.times(), 0, "nothing in it asks who is calling");

    // And a body that has not all arrived when the time is up.
    let (app, work) = timeout::within(app::memory_app_with(Kept::default(), every_role()), LIMIT);
    let (most, _) = ASKED.split_at(ASKED.len() - 1);
    let mut stream = TcpStream::connect(listening(app).await)
        .await
        .expect("a connection");

    stream
        .write_all(
            format!(
                "POST {path} HTTP/1.1\r\nHost: app.test\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{most}",
                ASKED.len()
            )
            .as_bytes(),
        )
        .await
        .expect("a request that can be sent");

    let (answer, _) = until_closed(&mut stream, LIMIT + Duration::from_secs(1))
        .await
        .expect("the connection closed within a second of the limit");

    assert!(answer.starts_with("HTTP/1.1 408 "), "{answer}");
    assert_eq!(work.ended(Duration::from_secs(2)).await, 0);
}
