// The rule that refuses a write from another site (`src/cross_site.rs`),
// case by case, and then asked over a connection as a browser would ask.
// This file is yours.
//
// The cases are one list. The same rule is written in TypeScript
// (`src/cross-site.ts`: a project whose service is a TypeScript one, and
// what serves an app in front of this service), and its test holds this
// list too, line for line: formation's own tests refuse a change to one
// that is not made to the other. So a case added here is one to add there.
//
// A line is a request and what becomes of it:
//
//   its method | its Sec-Fetch-Site | its Origin | its Host | passes or refused
//
// `-` is a header that was not sent, `""` one sent with nothing in it, and
// ` & ` parts two lines of one header.

use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode};
use axum::routing::any;
use golden_app_axum_fullstack_client_certificate::timeout::Work;
use golden_app_axum_fullstack_client_certificate::{cross_site, listen};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tower::ServiceExt;

const CASES: &str = r##"
  GET     | cross-site               | https://elsewhere.example           | app.test            | passes
  HEAD    | cross-site               | https://elsewhere.example           | app.test            | passes
  OPTIONS | cross-site               | https://elsewhere.example           | app.test            | passes
  GET     | same-site                | -                                   | app.test            | passes
  POST    | same-origin              | -                                   | app.test            | passes
  POST    | none                     | -                                   | app.test            | passes
  POST    | same-origin              | https://app.test                    | app.test            | passes
  POST    | same-origin              | https://elsewhere.example           | app.test            | passes
  POST    | same-origin              | https://app.test                    | service:3000        | passes
  PUT     | same-origin              | -                                   | app.test            | passes
  PATCH   | same-origin              | -                                   | app.test            | passes
  DELETE  | same-origin              | -                                   | app.test            | passes
  POST    | cross-site               | -                                   | app.test            | refused
  POST    | cross-site               | https://elsewhere.example           | app.test            | refused
  POST    | cross-site               | https://app.test                    | app.test            | refused
  POST    | same-site                | -                                   | app.test            | refused
  POST    | same-site                | https://other.app.test              | app.test            | refused
  POST    | same-site                | https://app.test                    | app.test            | refused
  PUT     | cross-site               | -                                   | app.test            | refused
  PATCH   | cross-site               | -                                   | app.test            | refused
  DELETE  | cross-site               | -                                   | app.test            | refused
  DELETE  | same-site                | -                                   | app.test            | refused
  TRACE   | cross-site               | -                                   | app.test            | refused
  get     | cross-site               | -                                   | app.test            | refused
  POST    | Same-Origin              | -                                   | app.test            | refused
  POST    | same-origin, same-origin | -                                   | app.test            | refused
  POST    | sameorigin               | -                                   | app.test            | refused
  POST    | ""                       | -                                   | app.test            | refused
  POST    | ""                       | https://app.test                    | app.test            | refused
  POST    | same-origin & same-origin | -                                  | app.test            | refused
  POST    | same-origin & cross-site | -                                   | app.test            | refused
  POST    | cross-site & same-origin | -                                   | app.test            | refused
  POST    | none & cross-site        | https://app.test                    | app.test            | refused
  POST    | -                        | -                                   | app.test            | passes
  POST    | -                        | -                                   | -                   | passes
  PUT     | -                        | -                                   | app.test            | passes
  DELETE  | -                        | -                                   | app.test            | passes
  POST    | -                        | https://app.test                    | app.test            | passes
  POST    | -                        | http://app.test                     | app.test            | passes
  POST    | -                        | HTTPS://APP.TEST                    | app.test            | passes
  POST    | -                        | https://app.test                    | APP.Test            | passes
  POST    | -                        | https://äpp.test                    | äpp.test            | passes
  POST    | -                        | https://Äpp.test                    | äpp.test            | refused
  POST    | -                        | https://app.test:8443               | app.test:8443       | passes
  POST    | -                        | http://localhost:5173               | localhost:5173      | passes
  POST    | -                        | http://127.0.0.1:3000               | 127.0.0.1:3000      | passes
  POST    | -                        | http://[::1]:3000                   | [::1]:3000          | passes
  DELETE  | -                        | https://app.test                    | app.test            | passes
  POST    | -                        | https://elsewhere.example           | app.test            | refused
  PUT     | -                        | https://elsewhere.example           | app.test            | refused
  PATCH   | -                        | https://elsewhere.example           | app.test            | refused
  DELETE  | -                        | https://elsewhere.example           | app.test            | refused
  POST    | -                        | https://other.app.test              | app.test            | refused
  POST    | -                        | https://app.test.elsewhere.example  | app.test            | refused
  POST    | -                        | https://elsewhere.example/app.test  | app.test            | refused
  POST    | -                        | https://elsewhere.example#app.test  | app.test            | refused
  POST    | -                        | https://app.test@elsewhere.example  | app.test            | refused
  POST    | -                        | https://elsewhere.example@app.test  | app.test            | refused
  POST    | -                        | https://app.test/                   | app.test            | refused
  POST    | -                        | https://app.test:8443               | app.test            | refused
  POST    | -                        | https://app.test                    | app.test:8443       | refused
  POST    | -                        | https://app.test:443                | app.test            | refused
  POST    | -                        | https://app.test                    | service:3000        | refused
  POST    | -                        | app.test                            | app.test            | refused
  POST    | -                        | //app.test                          | app.test            | refused
  POST    | -                        | ftp://app.test                      | app.test            | refused
  POST    | -                        | null                                | app.test            | refused
  POST    | -                        | null                                | null                | refused
  POST    | -                        | ""                                  | app.test            | refused
  POST    | -                        | ""                                  | ""                  | refused
  POST    | -                        | https://                            | ""                  | refused
  POST    | -                        | https://app.test                    | -                   | refused
  POST    | -                        | https://app.test & https://app.test | app.test            | refused
  POST    | -                        | https://app.test & https://elsewhere.example | app.test   | refused
  POST    | -                        | https://elsewhere.example & https://app.test | app.test   | refused
  POST    | -                        | https://app.test                    | app.test & app.test | refused
  POST    | -                        | https://app.test                    | elsewhere.example & app.test | refused
"##;

/// One case: a request's method and what it sent under each of the three
/// names, and what becomes of it.
struct Case {
    line: &'static str,
    method: Method,
    headers: HeaderMap,
    refused: bool,
}

/// What a cell holds: no line for `-`, and otherwise one for each part,
/// `""` being a line of nothing.
fn lines_in(cell: &'static str) -> Vec<&'static str> {
    if cell == "-" {
        return Vec::new();
    }

    cell.split(" & ")
        .map(|value| if value == "\"\"" { "" } else { value })
        .collect()
}

fn cases() -> Vec<Case> {
    CASES
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| {
            let cells: Vec<&str> = line.split('|').map(str::trim).collect();
            let [method, site, origin, host, verdict] = cells[..] else {
                panic!("A case has five parts, and this one does not: {line}");
            };
            let mut headers = HeaderMap::new();

            for (name, cell) in [("host", host), ("origin", origin), ("sec-fetch-site", site)] {
                for value in lines_in(cell) {
                    headers.append(
                        HeaderName::from_static(name),
                        HeaderValue::from_bytes(value.as_bytes())
                            .expect("a value a header can hold"),
                    );
                }
            }

            Case {
                line,
                method: Method::from_bytes(method.as_bytes()).expect("a method"),
                headers,
                refused: match verdict {
                    "passes" => false,
                    "refused" => true,
                    _ => {
                        panic!("A case ends with passes or refused, and this one does not: {line}")
                    }
                },
            }
        })
        .collect()
}

#[test]
fn a_write_from_another_site_is_told_from_every_other_request_case_by_case() {
    // Each line with what the rule made of it, so that one that is wrong is
    // shown as the line it is.
    let made: Vec<(&str, bool)> = cases()
        .iter()
        .map(|case| (case.line, cross_site::refuses(&case.method, &case.headers)))
        .collect();
    let meant: Vec<(&str, bool)> = cases()
        .iter()
        .map(|case| (case.line, case.refused))
        .collect();

    assert_eq!(made, meant);
}

#[test]
fn the_rule_is_held_against_requests_of_both_kinds_by_every_way_one_can_be_refused() {
    let cases = cases();
    let refused: Vec<&Case> = cases.iter().filter(|case| case.refused).collect();
    let says_site = |case: &&&Case| case.headers.contains_key("sec-fetch-site");

    assert!(cases.len() - refused.len() > 20);
    // By what `Sec-Fetch-Site` says, and by what `Origin` says where there
    // is no such header.
    assert!(refused.iter().filter(says_site).count() > 15);
    assert!(refused.iter().filter(|case| !says_site(case)).count() > 20);
    // A sibling of this site among them, which the rule has to name to refuse.
    assert!(refused.iter().any(|case| {
        case.headers
            .get_all("sec-fetch-site")
            .iter()
            .collect::<Vec<_>>()
            == ["same-site"]
    }));
}

// ---- Asked of an app ---------------------------------------------------------
//
// The rule in front of something that answers: a request that is refused is
// answered by the rule, and what is behind never hears of it.

/// An app that says what it was asked, with nothing of its own to refuse.
fn answering() -> Router {
    Router::new().fallback(any(|body: String| async move { format!("took {body}") }))
}

/// What a write is answered when it is refused, read whole.
async fn said(
    response: axum::response::Response,
) -> (StatusCode, Option<String>, serde_json::Value) {
    let status = response.status();
    let kept = response
        .headers()
        .get("cache-control")
        .and_then(|value| value.to_str().ok())
        .map(str::to_string);
    let body = axum::body::to_bytes(response.into_body(), 64 * 1024)
        .await
        .expect("a body that can be read");

    (
        status,
        kept,
        serde_json::from_slice(&body).unwrap_or(serde_json::Value::Null),
    )
}

#[tokio::test]
async fn the_rule_as_a_layer_answers_a_write_from_another_site_itself() {
    let app = answering().layer(axum::middleware::from_fn(cross_site::from_here_only));
    let asked = |method: &str, lines: &[(&str, &str)]| {
        let request = lines
            .iter()
            .fold(
                Request::builder()
                    .method(method)
                    .uri("/anything")
                    .header("host", "app.test"),
                |request, (name, value)| request.header(*name, *value),
            )
            .body(Body::from("this"))
            .expect("a request that can be built");

        app.clone().oneshot(request)
    };
    let elsewhere = asked(
        "POST",
        &[
            ("origin", "https://elsewhere.example"),
            ("sec-fetch-site", "cross-site"),
        ],
    )
    .await
    .expect("an answer");

    assert_eq!(
        said(elsewhere).await,
        (
            StatusCode::FORBIDDEN,
            Some("no-store".to_string()),
            serde_json::json!({ "error": "cross_site", "message": cross_site::MESSAGE }),
        )
    );
    assert!(cross_site::MESSAGE.contains("another site"));

    for (method, lines) in [
        ("POST", vec![("sec-fetch-site", "same-site")]),
        ("DELETE", vec![("origin", "https://elsewhere.example")]),
        ("PUT", vec![("origin", "https://other.app.test")]),
    ] {
        let answer = asked(method, &lines).await.expect("an answer");

        assert_eq!(answer.status(), StatusCode::FORBIDDEN, "{method} {lines:?}");
    }

    for (method, lines) in [
        ("POST", vec![("sec-fetch-site", "same-origin")]),
        ("POST", vec![]),
        ("POST", vec![("origin", "http://app.test")]),
        ("GET", vec![("sec-fetch-site", "cross-site")]),
    ] {
        let answer = asked(method, &lines).await.expect("an answer");

        assert_eq!(answer.status(), StatusCode::OK, "{method} {lines:?}");
    }
}

/// One request over a connection of its own to what `listen::serve` has on
/// a port, and the answer as it was written, read until the server closed.
async fn over_a_connection(app: Router, request: &str) -> String {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a port to listen at");
    let at = listener.local_addr().expect("the port it got");
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let work = Work::default();
    let serving = tokio::spawn(async move {
        listen::serve(listener, app, Duration::from_secs(5), &work, async {
            let _ = stopped.await;
        })
        .await
    });
    let mut stream = TcpStream::connect(at)
        .await
        .expect("a server that takes connections");
    let mut answer = String::new();

    stream
        .write_all(request.as_bytes())
        .await
        .expect("a request that can be sent");
    tokio::time::timeout(Duration::from_secs(5), stream.read_to_string(&mut answer))
        .await
        .expect("an answer, and then the connection closed")
        .expect("an answer that can be read");

    let _ = stop.send(());
    let _ = serving.await;

    answer
}

#[tokio::test]
async fn what_the_service_listens_with_keeps_the_rule_for_every_connection() {
    // The app with nothing around it: the rule is the listener's.
    let refused = over_a_connection(
        answering(),
        "POST /anything HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\nOrigin: https://elsewhere.example\r\nSec-Fetch-Site: cross-site\r\nContent-Type: text/plain;charset=UTF-8\r\nContent-Length: 4\r\n\r\nthis",
    )
    .await;
    let taken = over_a_connection(
        answering(),
        "POST /anything HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 4\r\n\r\nthis",
    )
    .await;
    let read = over_a_connection(
        answering(),
        "GET /anything HTTP/1.1\r\nHost: app.test\r\nConnection: close\r\nSec-Fetch-Site: cross-site\r\n\r\n",
    )
    .await;

    assert!(refused.starts_with("HTTP/1.1 403 "), "{refused}");
    assert!(refused.contains("\"error\":\"cross_site\""), "{refused}");
    assert!(!refused.contains("took"), "{refused}");
    assert!(taken.starts_with("HTTP/1.1 200 "), "{taken}");
    assert!(taken.ends_with("took this"), "{taken}");
    assert!(read.starts_with("HTTP/1.1 200 "), "{read}");
}
