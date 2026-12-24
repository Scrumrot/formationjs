// A write from another site is refused. This file is yours. It is the rule,
// and what this service listens with keeps it (`serve`, in `src/listen.rs`).
//
// A page on any site can have a browser send a request to an address it
// knows: a form, or a request whose answer it does not read (`fetch` with
// `mode: "no-cors"`). The browser sends it with whatever it holds for that
// address. A certificate, where a proxy in front asks for one, and it is
// shown for a request whichever page had the request sent. A cookie, in a
// project that comes to keep a session in one. So what arrives says it is
// from somebody the service knows, and that person never asked for it.
//
// A browser also says, on every such request, where it comes from, in
// headers no page can write or take off:
//
//   Sec-Fetch-Site   how the page that sent the request stands to the
//                    address it was sent to: `same-origin`, `same-site`,
//                    `cross-site`, or `none` for a request no page sent
//                    (an address typed, a bookmark). Every browser current
//                    since 2023 sends it to an address it reached over
//                    HTTPS, and to this machine by name or by number
//   Origin           the sending page's origin, on every request that is
//                    not a GET or a HEAD. Older than the first, and sent
//                    over plain HTTP too
//
// So the rule, for a request by a method that changes something (every
// method but GET, HEAD and OPTIONS):
//
//   1. It says `Sec-Fetch-Site`: it goes on where that is `same-origin` or
//      `none`, and is refused for anything else.
//   2. It does not, and says `Origin`: it goes on where that origin's host
//      is the host the request is addressed to (`Host`), and is refused
//      where it is not.
//   3. It says neither: it was not sent by a browser, and goes on. A program
//      is not what this is about: nothing has a program send a request for
//      a page, with somebody else's certificate.
//
// It is the rule Go's standard library settled on (`CrossOriginProtection`,
// in net/http), and the reasons are the ones written up for that.
//
// What is refused is answered 403, with a sentence, and nothing behind this
// is asked: no route, no reading of who is calling, no body.
//
// Four things that might be asked of it:
//
// - `same-site` is refused. A page on a sibling of this site's name
//   (`other.example.gov` to `app.example.gov`) is somebody else's page, and
//   whoever holds one such name does not thereby write here.
// - A header that arrived twice is not one answer. Two `Sec-Fetch-Site`
//   lines, or two `Origin` or two `Host` where those are what is gone by,
//   and the request is refused: a browser writes each once.
// - The second step goes by the host and not by the whole origin, because
//   what listens here does not know how a browser reached it: behind a load
//   balancer that speaks HTTPS, this is asked over plain HTTP, and the only
//   word of that is a header (`X-Forwarded-Proto`) that is as good as
//   whoever wrote it. So `http://` and `https://` of the same host are both
//   this host. What that lets through is a page served over plain HTTP from
//   this very name writing to it over HTTPS, in a browser too old for the
//   first step, which a site that is only ever reached over HTTPS and says
//   so (`Strict-Transport-Security`) does not have. It also means that what
//   stands in front has to hand on `Host` as the browser wrote it, which a
//   load balancer and an ingress do unless told otherwise: one that writes
//   its own has every write of such a browser refused here.
// - No setting turns this off, and there is no list of other origins that
//   may write. The app this project could have been created with asks under
//   its own origin (`/api`), so that there is none to list. A project that
//   comes to need one adds it here, by name: an `Origin` that is on the
//   list goes on, at both steps.
//
// This is one of two things that each refuse such a write. The other is the
// generated routes', which read a body as JSON only where its `Content-Type`
// says it is JSON: a type no page can have a browser send across sites
// without the browser asking first.
//
// The same rule is written once more, in TypeScript (`src/cross-site.ts`, in
// a project whose service is a TypeScript one, and in what serves an app in
// front of this one), and the two are held to one list of cases:
// `tests/cross_site.rs` here, `test/cross-site.test.ts` there.

use axum::Json;
use axum::extract::Request;
use axum::http::header::{CACHE_CONTROL, HOST, ORIGIN};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::json;

/// Where a browser says how the page that sent a request stands to the
/// address it was sent to.
const SEC_FETCH_SITE: HeaderName = HeaderName::from_static("sec-fetch-site");

/// The methods that ask and change nothing (RFC 9110, 9.2.1). A request by
/// any other is one that may change something, whatever its route does.
const ONLY_ASKS: [Method; 3] = [Method::GET, Method::HEAD, Method::OPTIONS];

/// What a browser says of a request it sends for a page of the very origin
/// the request goes to, and of one that no page had it send.
const FROM_HERE: [&[u8]; 2] = [b"same-origin", b"none"];

/// How an origin begins, where it is one a browser reaches a server at.
const SCHEMES: [&[u8]; 2] = [b"http://", b"https://"];

/// What such a write is answered with: 403, and these two as JSON. `ERROR`
/// is for a program, and is the same word wherever this rule is kept.
/// `MESSAGE` is for whoever reads the answer.
pub const ERROR: &str = "cross_site";
pub const MESSAGE: &str = "A browser sent this request for a page of another site, and it would change something here. A write is taken from this app's own pages, and from a program that is no browser.";

/// Whether an origin is the one a request is addressed to: `http://` or
/// `https://` and then the host, letter for letter but for the case of the
/// letters A to Z. An origin is written by a browser with no path and with a
/// port only where the address has one, and so is `Host`, so the two are
/// compared as they were sent. `null`, which a browser writes for a page it
/// will not name, is no host.
fn is_here(origin: &[u8], host: &[u8]) -> bool {
    !host.is_empty()
        && SCHEMES.iter().any(|scheme| {
            origin.len() == scheme.len() + host.len()
                && origin[..scheme.len()].eq_ignore_ascii_case(scheme)
                && origin[scheme.len()..].eq_ignore_ascii_case(host)
        })
}

/// Whether a request is a write that a browser says a page of another site
/// had it send: the rule at the top of this file. `method` is the request's
/// own, as it was sent, and `headers` its header lines as they arrived.
pub fn refuses(method: &Method, headers: &HeaderMap) -> bool {
    if ONLY_ASKS.contains(method) {
        return false;
    }

    let said: Vec<&HeaderValue> = headers.get_all(SEC_FETCH_SITE).iter().collect();
    let origins: Vec<&HeaderValue> = headers.get_all(ORIGIN).iter().collect();
    let hosts: Vec<&HeaderValue> = headers.get_all(HOST).iter().collect();

    match (said.as_slice(), origins.as_slice(), hosts.as_slice()) {
        // What the browser says of the request, said once.
        ([site], _, _) => !FROM_HERE.contains(&site.as_bytes()),
        // Neither header: no browser sent it.
        ([], [], _) => false,
        // Where the page is, said once, of a request addressed to one host.
        ([], [origin], [host]) => !is_here(origin.as_bytes(), host.as_bytes()),
        // Any of them more than once, or an origin and no host to hold it to.
        _ => true,
    }
}

/// What such a write is answered: 403 and a sentence, never kept.
pub fn refused() -> Response {
    (
        StatusCode::FORBIDDEN,
        // Never kept: it is an answer to one request, about that request.
        [(CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(json!({ "error": ERROR, "message": MESSAGE })),
    )
        .into_response()
}

/// The rule, as a layer: a write from another site is answered here, and
/// what is behind never hears of it. Every other request is handed on as it
/// came.
///
/// `listen::serve` keeps the rule for every connection it takes, and has no
/// use for this. It is for an app that is put on a port some other way
/// (`axum::serve`, a test that asks the router with no listener):
/// `app.layer(axum::middleware::from_fn(cross_site::from_here_only))`.
pub async fn from_here_only(request: Request, next: Next) -> Response {
    if refuses(request.method(), request.headers()) {
        return refused();
    }

    next.run(request).await
}
