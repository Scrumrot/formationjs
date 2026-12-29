// The web app, served by this program. This file is yours.
//
//     WEB_ROOT       the folder the built app is in: what `npm run build`
//                    leaves in web/dist/web. The image sets it
//                    (`Dockerfile`). Left unset, or empty, this program is
//                    the API alone, at the root, and nothing below is used:
//                    that is what `cargo run` starts, with `npm run dev` in
//                    web/ beside it
//     WEB_CONNECT    origins beside this one that the app may send requests
//                    to, with spaces between. Left unset, its own alone
//
// Told where the built app is, this program is the whole site. The app is at
// the root and the API is under `/api`, with the prefix taken off before a
// route sees the request: the app has a page at `/tasks` and the API has a
// list at `/tasks`, and a browser asking for one must not be answered with
// the other. The app asks under `/api` already (`web/src/web/api.ts`), and
// while developing it is Vite that takes the prefix off
// (`web/vite.config.ts`). `/health` stays where it is, and is the API's own:
// whatever asks whether this program is up (the image's health check, a
// cluster's probes) asks the same question in either shape.
//
// So one container is the whole project, and no Node runs once it is
// deployed. The same project could have been created with a Node program in
// a second container doing this (`web/src/front.ts`, in a project of the
// `rust-fullstack` template), and what a browser meets here is what it meets
// there. Four things are decided, as they are there:
//
//   - Nothing a request names is ever looked up on the disk. The built app is
//     read once, when the process starts, and a request is answered from that
//     list or not at all. What happens to the folder afterwards changes
//     nothing that is served.
//   - A path that is no file is answered with the app's page, because the app
//     has pages of its own (`/tasks`) that only it knows. A file that is
//     missing is not: a script answered with a page fails in the browser as
//     nonsense, and as 404 it fails as what it is. Under the folder the build
//     keeps its files in, only a browser that says it is visiting a page is
//     given one (`answer_to`).
//   - The page is sent with a Content-Security-Policy that names no
//     `unsafe-inline`: scripts from this origin only, and styles from this
//     origin or carrying the number made for that one answer, which
//     `web/src/web/main.tsx` hands to what writes the app's styles.
//   - What the app has to be told where it runs (`src/told.rs`) is written
//     into the page as it is served, so that one built image can be deployed
//     in more than one place.
//
// A fifth thing is decided there and has no equal here: which of a request's
// header lines the service is sent, and how many a request may arrive with
// to be sent on at all. That is about a second connection, from what serves
// the app to the service, on which two header lines of one name must not
// turn into one. There is no second connection here. A request under `/api`
// is handed to the API's routes in this process as it arrived, every header
// line as it came, and whatever the API decides from them it decides from
// what was sent. For the same reason nothing here answers 502 or waits for
// a service: there is none to be away.
//
// What covers what:
//
//   - A request under `/api`, and `/health`, is the API's, with everything
//     `src/main.rs` puts around the API: the time a request is given
//     (`src/timeout.rs`), the count of work in flight a stop waits for, and
//     the record of who changed what, which the routes write.
//   - An answer that is a file, or the page, has no clock of its own: making
//     it waits for nothing, no disk, no database and no body. Sending it is
//     another matter, and takes as long as whoever asked takes to read it.
//     So it is counted as work, with the API's (`Work`, in
//     `src/timeout.rs`), from the moment it is made until the last of it has
//     been handed to the HTTP library or its connection has gone (`Sent`,
//     below). That count is what a stop waits for (`src/listen.rs`): a
//     browser half way through the app's script when this program is told
//     to stop is sent the rest, for as long as a request is given at the
//     most (`REQUEST_TIMEOUT_SECONDS`), where it would otherwise have had a
//     second.
//
//     No clock runs while an answer is being written. The one in
//     `src/listen.rs` is for a request's header lines and for a connection
//     with nothing asked on it, and has stopped by then. So a client that
//     asks for a file and never reads it holds its connection, and the
//     bytes waiting for it, for as long as it likes while this program
//     runs, and holds a stop up for as long as a request is given, which is
//     when every connection left is closed. The Node program is the same in
//     both. What bounds such a client is whatever is in front of this
//     program and closes a connection nothing has moved on: put nothing
//     there, and nothing does.
//   - Every answer this file or the API makes carries the headers in
//     `ALWAYS`, and is told to close its connection once the process has
//     been told to stop (`src/main.rs`). An answer the HTTP library writes
//     by itself carries neither, because nothing here ever sees it: 400 for
//     what is not HTTP, and 431 for a request with more header lines, or
//     longer ones, than the library takes.
//
// And one thing is decided before this file is asked anything. A write that
// a browser says a page of another site had it send is refused where the
// program takes its connections (`serve`, in `src/listen.rs`, by the rule in
// `src/cross_site.rs`): 403, and neither the app nor the API hears of it.
// That is where it is kept so that nothing put around the site, here or in
// `src/main.rs`, can be reached by such a request, and so that the program
// refuses the same with no built app to serve. It has a cost, which is the
// one above: that answer is made outside this file, so it carries none of
// `ALWAYS`. It is a sentence as JSON that says it is never to be kept, and
// it says nothing of what is at the address. The Node program that does this
// file's work in the other shape answers it with its own fixed headers
// (`web/src/front.ts`, there).
//
// Files are sent compressed where the build left a compressed copy beside
// one (`web/scripts/zip.mjs` writes `app.js.gz` beside `app.js`) and the
// request says it reads gzip. Nothing is compressed here: that would be
// another crate, for work a build does once.

use std::collections::HashMap;
use std::convert::Infallible;
use std::io;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::{OriginalUri, Request, State};
use axum::http::header::{
    ACCEPT, ACCEPT_ENCODING, ALLOW, CACHE_CONTROL, CONTENT_ENCODING, CONTENT_SECURITY_POLICY,
    CONTENT_TYPE, REFERRER_POLICY, STRICT_TRANSPORT_SECURITY, VARY, X_CONTENT_TYPE_OPTIONS,
    X_FRAME_OPTIONS,
};
use axum::http::{HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use http_body::{Frame, SizeHint};
use serde_json::json;
use url::Url;
use uuid::Uuid;

use crate::timeout::{Sending, Work};
use crate::told;

/// Under this, a request is for the API. Also in `web/src/web/api.ts` and
/// `web/vite.config.ts`.
pub const API: &str = "/api";

/// Where the API says whether it is up, in either shape of this program.
pub const HEALTH: &str = "/health";

/// The page's own name among the built files, and what it is asked for as.
const PAGE: &str = "/index.html";

/// What the page's settings are written in front of.
const HEAD_ENDS: &str = "</head>";

/// Where the build puts what it names after its contents (Vite's
/// `assetsDir`).
const LASTING: &str = "/assets/";

/// What a compressed copy of a file is called: the file's name, and this.
const ZIPPED: &str = ".gz";

/// What the top of a package holds and the top of a built app does not: a
/// folder with either is the app's source, and is not served.
const SOURCE: [&str; 2] = ["package.json", "node_modules"];

/// How much of a file the HTTP library is handed at a time: see `Sent`.
const PIECE: usize = 8 * 1024;

/// What a kind of file is sent as, by how its name ends. A kind that is not
/// here is sent as bytes to be saved, which is the safe thing to say of a
/// file nobody described.
fn type_of(path: &str) -> &'static str {
    match extension_of(path).to_ascii_lowercase().as_str() {
        ".html" => HTML,
        ".js" | ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" | ".map" => JSON,
        ".txt" => "text/plain; charset=utf-8",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".jpg" | ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".avif" => "image/avif",
        ".ico" => "image/x-icon",
        ".woff" => "font/woff",
        ".woff2" => "font/woff2",
        ".webmanifest" => "application/manifest+json",
        _ => "application/octet-stream",
    }
}

const HTML: &str = "text/html; charset=utf-8";
const JSON: &str = "application/json; charset=utf-8";

/// How a path's last name ends, from its last dot: `.js` of `/assets/app.js`.
/// Nothing for a name with no dot, and for one whose only dot is its first
/// letter (`/.well-known`), which is a name and not a kind of file.
///
/// It is the rule Node's `path.extname` goes by, a slash at the end let go
/// first, because that is the rule the Node program this stands in for goes
/// by: a path is a page or a missing file to both, or to neither.
fn extension_of(path: &str) -> &str {
    let name = path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default();

    match name.rfind('.') {
        Some(dot) if dot > 0 && name != ".." => &name[dot..],
        _ => "",
    }
}

/// One file of the built app, as it will be sent.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BuiltFile {
    pub content_type: &'static str,
    pub body: Bytes,
    /// The same, compressed, where the build left that beside it.
    pub zipped: Option<Bytes>,
    /// Named after its own contents by the build, and so never different
    /// under the same name.
    pub lasting: bool,
}

/// The built app: its page, and every other file by the path a browser asks
/// for it at.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct BuiltApp {
    pub page: String,
    pub files: HashMap<String, BuiltFile>,
}

/// Everything under a folder that is a file, by the path a browser would ask
/// for it at, with where it is.
///
/// A link is neither a file nor a folder here and is passed over: followed,
/// it would serve whatever it leads to, from anywhere on the machine. So is
/// a name that is not text, which no address could ask for.
fn files_under(folder: &Path, prefix: &str) -> io::Result<Vec<(String, PathBuf)>> {
    std::fs::read_dir(folder)?.try_fold(Vec::new(), |mut found, entry| {
        let entry = entry?;
        let kind = entry.file_type()?;

        if let Some(name) = entry.file_name().to_str() {
            let path = format!("{prefix}/{name}");

            if kind.is_dir() {
                found.extend(files_under(&entry.path(), &path)?);
            } else if kind.is_file() {
                found.push((path, entry.path()));
            }
        }

        Ok(found)
    })
}

/// The built app, read from where the build left it. Once: what is served
/// afterwards is what was read, whatever happens to the folder. An `Err` is
/// why there is nothing to serve, in words for whoever starts the server.
pub fn read_built_app(root: &Path) -> Result<BuiltApp, String> {
    let named = shown(&root.display().to_string());

    // The app's own folder, one short of where its build is, has a page too:
    // the one Vite builds from. Served from there, this program would read
    // everything beside that page into memory and hand it to whoever asked:
    // the app's source, what is installed for it, and any file of settings
    // kept there. A built app has neither of these at its top.
    if let Some(source) = SOURCE.iter().find(|name| root.join(name).exists()) {
        return Err(format!(
            "WEB_ROOT is {named}, and that folder holds a {source}: it is a package, and not an app that has been built. The built app is what npm run build leaves, in web/, in web/dist/web: WEB_ROOT is that folder. Leave WEB_ROOT unset to serve the API alone."
        ));
    }

    let at = root.join(&PAGE[1..]);
    let unbuilt = |why: &str| {
        format!(
            "WEB_ROOT is {named}, and {} {why}. It is the folder the built app is in: build the app first (npm run build, in web/, which leaves it in web/dist/web). Leave WEB_ROOT unset to serve the API alone.",
            at.display()
        )
    };

    // Asked of the name itself, and not of what it leads to: a page that is
    // a link is refused as every other link in the folder is passed over
    // (`files_under`), and for the same reason.
    match std::fs::symlink_metadata(&at) {
        Ok(found) if found.file_type().is_symlink() => {
            return Err(unbuilt(
                "is a link, which is not followed: the page has to be a file in that folder",
            ));
        }
        _ => {}
    }

    let page = std::fs::read_to_string(&at)
        .map_err(|cause| unbuilt(&format!("could not be read ({cause})")))?;

    // Where `page_for` writes what the app is told. A page without one would
    // be served with nothing said, and the app's styles refused for it.
    if !page.contains(HEAD_ENDS) {
        return Err(format!(
            "{} has no {HEAD_ENDS} for the app's settings to go before. WEB_ROOT is the folder the built app is in.",
            at.display()
        ));
    }

    let read = files_under(root, "")
        .map_err(|cause| {
            format!("The built app in WEB_ROOT ({named}) could not be listed ({cause}).")
        })?
        .into_iter()
        .map(|(path, file)| match std::fs::read(&file) {
            Ok(body) => Ok((path, Bytes::from(body))),
            Err(cause) => Err(format!(
                "WEB_ROOT is {named}, and {} could not be read ({cause}).",
                file.display()
            )),
        })
        .collect::<Result<HashMap<String, Bytes>, String>>()?;
    let files = read
        .iter()
        // The page is never sent as a file: it is sent as `page_for` makes
        // it. And a compressed copy is not a file of its own: it is how the
        // file beside it is sent to whoever reads gzip.
        .filter(|(path, _)| {
            path.as_str() != PAGE
                && path
                    .strip_suffix(ZIPPED)
                    .is_none_or(|whole| !read.contains_key(whole))
        })
        .map(|(path, body)| {
            (
                path.clone(),
                BuiltFile {
                    content_type: type_of(path),
                    body: body.clone(),
                    zipped: read.get(&format!("{path}{ZIPPED}")).cloned(),
                    lasting: path.starts_with(LASTING),
                },
            )
        })
        .collect();

    Ok(BuiltApp { page, files })
}

/// What a request for the app is answered with, before anything is sent.
#[derive(Debug, PartialEq, Eq)]
pub enum Answer<'app> {
    File(&'app BuiltFile),
    /// The app's page: the app decides what is at this path.
    Page,
    Missing,
    /// Something other than reading was asked of what can only be read.
    ReadOnly,
}

/// The path a request asks for, read as a browser reads an address: `..` and
/// `.` taken out (written as they are or as `%2e`), and nothing else decoded.
/// It is what the URL standard makes of the request's own text, which is what
/// the Node program this stands in for goes by, so that the two find the
/// same file or find none.
///
/// It only ever names an entry of a list. Nothing is opened by it.
fn path_of(target: &str) -> Option<String> {
    Url::parse("http://app")
        .ok()?
        .join(target)
        .ok()
        .map(|address| address.path().to_string())
}

/// Which answer a request gets. `target` is what the request asked for, as
/// it was written. `accept` is what it said it wants back, which is how a
/// visit to a page is told from a request for a file with a dot in its name.
///
/// Not asked of a request under `/api`, which is the API's and never
/// reaches this.
pub fn answer_to<'app>(
    app: &'app BuiltApp,
    method: &Method,
    target: &str,
    accept: &str,
) -> Answer<'app> {
    if method != Method::GET && method != Method::HEAD {
        return Answer::ReadOnly;
    }

    let Some(path) = path_of(target) else {
        return Answer::Missing;
    };

    match app.files.get(&path) {
        Some(file) => Answer::File(file),
        // A visit to a page is the app's to answer wherever it is, the
        // build's own folder included: a resource called Asset has its list
        // at `/assets` and each record at `/assets/<key>`, and under that
        // folder nothing used to be a page, so a record's address was a 404
        // on a reload, in a new tab and from a link. Only in the built app:
        // Vite answers it while developing.
        //
        // A visit is what says it wants HTML, which a browser says of an
        // address it goes to and of nothing a page loads. So a script, a
        // stylesheet or a picture that is not there is still missing, under
        // that folder whatever its name ends in. Elsewhere a name with no
        // ending is a page to whoever asks, as it was.
        None if accept.contains("text/html")
            || (!path.starts_with(LASTING) && extension_of(&path).is_empty()) =>
        {
            Answer::Page
        }
        None => Answer::Missing,
    }
}

/// Text, safe between the quotes of an attribute.
fn quoted(text: &str) -> String {
    text.chars()
        .map(|character| match character {
            '&' | '<' | '>' | '"' | '\'' => format!("&#{};", u32::from(character)),
            other => other.to_string(),
        })
        .collect()
}

/// The app's page for one answer: the number its styles must carry, and what
/// the app is told, each as a `<meta>` that `web/src/web/served.ts` reads.
pub fn page_for(page: &str, nonce: &str, told: &[(String, String)]) -> String {
    let said = std::iter::once(("csp-nonce", nonce))
        .chain(
            told.iter()
                .map(|(name, content)| (name.as_str(), content.as_str())),
        )
        .map(|(name, content)| {
            format!(
                "<meta name=\"{}\" content=\"{}\" />",
                quoted(name),
                quoted(content)
            )
        })
        .collect::<Vec<String>>()
        .join("\n    ");

    page.replacen(HEAD_ENDS, &format!("  {said}\n  {HEAD_ENDS}"), 1)
}

/// What the page may load and speak to. Everything is refused that is not
/// named: scripts and pictures from here, styles from here or carrying this
/// answer's number, requests to here and to the origins the settings name.
pub fn policy_for(nonce: &str, speaks_to: &[String]) -> String {
    [
        "default-src 'none'".to_string(),
        "script-src 'self'".to_string(),
        format!("style-src 'self' 'nonce-{nonce}'"),
        "img-src 'self' data:".to_string(),
        "font-src 'self'".to_string(),
        std::iter::once("connect-src 'self'")
            .chain(speaks_to.iter().map(String::as_str))
            .collect::<Vec<&str>>()
            .join(" "),
        "manifest-src 'self'".to_string(),
        "base-uri 'none'".to_string(),
        "form-action 'self'".to_string(),
        "frame-ancestors 'none'".to_string(),
    ]
    .join("; ")
}

/// For everything that is not the page: nothing in it is to load anything.
const NOTHING: &str = "default-src 'none'; frame-ancestors 'none'";

/// Sent with every answer, whatever it is, where the answer does not say the
/// same header itself: the page says a policy of its own over the first, and
/// the API's answers say whatever the API says over any.
///
/// Each is a name and a value made when this is compiled: nothing is read
/// from text again for an answer.
pub const ALWAYS: [(HeaderName, HeaderValue); 7] = [
    (CONTENT_SECURITY_POLICY, HeaderValue::from_static(NOTHING)),
    // A file is what it is sent as, and never what a browser guesses it to be.
    (X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff")),
    // Said twice, for a browser too old for `frame-ancestors`.
    (X_FRAME_OPTIONS, HeaderValue::from_static("DENY")),
    // An address of this app can hold a sign-in's code for a moment. It is
    // not told to wherever the browser goes next.
    (REFERRER_POLICY, HeaderValue::from_static("no-referrer")),
    (
        HeaderName::from_static("cross-origin-opener-policy"),
        HeaderValue::from_static("same-origin"),
    ),
    (
        HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    ),
    // Kept by a browser that reached this over HTTPS, and ignored by one
    // that did not, so it is safe to say on a developer's machine too.
    (
        STRICT_TRANSPORT_SECURITY,
        HeaderValue::from_static("max-age=31536000; includeSubDomains"),
    ),
];

/// Puts `ALWAYS` on an answer. Around the whole site (`in_front_of`), so
/// that no answer made here or by the API leaves without them.
async fn always(mut response: Response) -> Response {
    for (name, value) in ALWAYS {
        response.headers_mut().entry(name).or_insert(value);
    }

    response
}

/// An answer in words, as JSON: what the app's client reads as "not the
/// answer", and never kept.
fn said(status: StatusCode, message: &str) -> Response {
    (
        status,
        [
            (CONTENT_TYPE, HeaderValue::from_static(JSON)),
            (CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        json!({ "message": message }).to_string(),
    )
        .into_response()
}

/// Whether a request said it reads gzip: it names `gzip`, in any case, and
/// does not give it a weight of nothing (`gzip;q=0`), which is how a request
/// says that it does not. Read as the TypeScript server reads it, to the
/// letter: a line that is not text says nothing, and the blanks about a part
/// are spaces and tabs alone.
///
/// Every naming of gzip is asked, and one refusal among them is a refusal:
/// `gzip, gzip;q=0` does not say which of the two was meant, and the file as
/// it is can be read by a caller that meant either.
fn reads_gzip(headers: &HeaderMap) -> bool {
    // One entry for each time gzip is named: whether that naming refuses it.
    let refusals: Vec<bool> = headers
        .get_all(ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .filter_map(|coding| {
            let mut parts = coding.split(';').map(|part| part.trim_matches([' ', '\t']));

            parts
                .next()
                .filter(|name| name.eq_ignore_ascii_case("gzip"))
                .map(|_| parts.any(weighs_nothing))
        })
        .collect();

    !refusals.is_empty() && !refusals.contains(&true)
}

/// Whether a coding's parameter is a weight of nothing as HTTP writes one: `q=`
/// (or `Q=`) and `0`, with a point and up to three zeros after it. Anything
/// else is no refusal, a weight HTTP does not write among it (`q= 0`,
/// `q=0.0000`, `q=NaN`): parsed as a number, those three were refusals here
/// and not in the TypeScript server.
fn weighs_nothing(parameter: &str) -> bool {
    parameter
        .strip_prefix("q=")
        .or_else(|| parameter.strip_prefix("Q="))
        .and_then(|weight| weight.strip_prefix('0'))
        .is_some_and(|rest| {
            rest.is_empty()
                || rest
                    .strip_prefix('.')
                    .is_some_and(|zeros| zeros.len() <= 3 && zeros.bytes().all(|byte| byte == b'0'))
        })
}

/// A file's bytes on their way out: handed to the HTTP library a piece at a
/// time, and counted as work for as long as any of them is still to be
/// handed over.
///
/// The count is what a stop waits for (`src/listen.rs`), so a file that is
/// being read when this program is told to stop is sent whole, if its reader
/// takes it within the time a request is given. This is dropped, and the
/// count let go, by whichever comes first: the last piece handed over, or
/// the connection gone, which drops the answer with it.
///
/// In pieces, because that is what makes the count mean something. The
/// library asks for the next piece only when it has room for one, and it has
/// room for a few (sixteen, as this is written) that the connection has not
/// taken yet. Handed a file whole, it would hold all of it at once, this
/// would be dropped before a byte had left, and a stop would wait for
/// nothing. As it is, the count ends with sixteen pieces at the most still to
/// be written, and those have the second `listen::SETTLING` gives every last
/// answer.
///
/// A piece is a view of the bytes that were read when the program started.
/// Nothing is copied to make one.
struct Sent {
    rest: Bytes,
    _counted: Sending,
}

impl http_body::Body for Sent {
    type Data = Bytes;
    type Error = Infallible;

    fn poll_frame(
        self: Pin<&mut Self>,
        _context: &mut Context<'_>,
    ) -> Poll<Option<Result<Frame<Bytes>, Self::Error>>> {
        let sent = self.get_mut();

        if sent.rest.is_empty() {
            return Poll::Ready(None);
        }

        let piece = sent.rest.split_to(sent.rest.len().min(PIECE));

        Poll::Ready(Some(Ok(Frame::data(piece))))
    }

    fn is_end_stream(&self) -> bool {
        self.rest.is_empty()
    }

    // To the byte, so that the answer says how long it is before any of it
    // is sent, and a `HEAD` is told the same.
    fn size_hint(&self) -> SizeHint {
        SizeHint::with_exact(self.rest.len() as u64)
    }
}

/// The body of an answer that is a file or the page: see `Sent`.
fn sent(bytes: Bytes, work: &Work) -> Body {
    Body::new(Sent {
        rest: bytes,
        _counted: work.sending(),
    })
}

fn file_answer(file: &BuiltFile, gzip: bool, work: &Work) -> Response {
    let zipped = file.zipped.as_ref().filter(|_| gzip);
    let headers: HeaderMap = [
        Some((CONTENT_TYPE, HeaderValue::from_static(file.content_type))),
        // A file named after its contents is the same for ever, and a
        // browser need never ask again. Any other may be different after a
        // deploy.
        Some((
            CACHE_CONTROL,
            HeaderValue::from_static(if file.lasting {
                "public, max-age=31536000, immutable"
            } else {
                "no-cache"
            }),
        )),
        // Said of a file that has a compressed copy whichever was sent:
        // something that keeps answers must not hand one caller's to another
        // who cannot read it.
        file.zipped
            .as_ref()
            .map(|_| (VARY, HeaderValue::from_static("accept-encoding"))),
        zipped.map(|_| (CONTENT_ENCODING, HeaderValue::from_static("gzip"))),
    ]
    .into_iter()
    .flatten()
    .collect();

    (
        StatusCode::OK,
        headers,
        sent(zipped.unwrap_or(&file.body).clone(), work),
    )
        .into_response()
}

fn page_answer(site: &Site, work: &Work) -> Response {
    // A number for this answer and no other, written in letters and digits a
    // policy takes as they are. Two version 4 UUIDs, because one is 122 bits
    // from the system's own source of them and a policy's number is asked to
    // be 128 at the least: two are 244.
    let nonce = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    // The origins were held to what a header can carry when they were read
    // (`speaks_to_from`, and `also_speaks_to` in `src/told.rs`). Should one
    // not be, the page goes out under the policy that lets it load nothing,
    // and not under none.
    let policy = HeaderValue::from_str(&policy_for(&nonce, &site.speaks_to))
        .unwrap_or(HeaderValue::from_static(NOTHING));

    (
        StatusCode::OK,
        [
            (CONTENT_SECURITY_POLICY, policy),
            (CONTENT_TYPE, HeaderValue::from_static(HTML)),
            // The number is for this answer and no other, so the page is
            // asked for again each time. It is small: the app is in the
            // files it names, which are kept.
            (CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        sent(
            Bytes::from(page_for(&site.app.page, &nonce, &site.told)),
            work,
        ),
    )
        .into_response()
}

/// What `serve` answers from: the site, and the count its answers are added
/// to while they are being sent.
struct Served {
    site: Site,
    work: Work,
}

/// Every request that is not the API's, to its answer. A `HEAD` is answered
/// as a `GET` is: what is under this (axum) says how long the body would
/// have been and sends none.
async fn serve(State(served): State<Arc<Served>>, request: Request) -> Response {
    let Served { site, work } = served.as_ref();
    let headers = request.headers();
    let accept = headers
        .get_all(ACCEPT)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .collect::<Vec<&str>>()
        .join(", ");

    match answer_to(
        &site.app,
        request.method(),
        &request.uri().to_string(),
        &accept,
    ) {
        Answer::File(file) => file_answer(file, reads_gzip(headers), work),
        Answer::Page => page_answer(site, work),
        Answer::Missing => said(StatusCode::NOT_FOUND, "There is nothing at this address."),
        Answer::ReadOnly => (
            [(ALLOW, HeaderValue::from_static("GET, HEAD"))],
            said(
                StatusCode::METHOD_NOT_ALLOWED,
                "The app can only be read. Requests to the service go under /api.",
            ),
        )
            .into_response(),
    }
}

/// What this program serves beside its API: the built app, and what the app
/// is told and allowed where it runs.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Site {
    pub app: BuiltApp,
    /// What the app is told in its page: a `<meta>` each, by name.
    pub told: Vec<(String, String)>,
    /// Origins beside this one that the app may speak to.
    pub speaks_to: Vec<String>,
}

/// Has the API take the address it is asked at, with the prefix already off,
/// for the address the request was sent to.
///
/// A route can ask for the address a request arrived with, from before
/// anything in front took a prefix off it, and the generated routes do: it
/// is what they write a new record's `Location` from. Left alone, that is
/// `/api/tasks/<key>` here and `/tasks/<key>` from the same API everywhere
/// else: with no app, and behind the Node program that could have been
/// serving the app, which takes the prefix off before the service sees
/// anything. So the API is told what it would have been told there, and its
/// answers are the same wherever it is asked.
///
/// The other answer has something for it: `/api/tasks/<key>` is where a
/// browser finds the record on this origin, and `/tasks/<key>` is the app's
/// page for it. Take this function's layer off in `in_front_of` to have
/// that, and say so to whoever reads `Location` from both kinds of project.
async fn at_its_own_root(mut request: Request) -> Request {
    let asked_at = OriginalUri(request.uri().clone());

    request.extensions_mut().insert(asked_at);

    request
}

/// The whole site: the app at the root, and `api` under `/api` with the
/// prefix taken off, and at `/health` as it is.
///
/// Everything under `/api` is the API's, whatever it is: a path the API has
/// nothing at is the API's to refuse, and is not answered with the app's
/// page. `api` is handed over with whatever is already around it (its
/// clock, in `src/main.rs`), and keeps that.
///
/// `work` is the count of the API's work in flight, as `timeout::within`
/// handed it back: the app's own answers are added to it while they are
/// being sent (`Sent`), so that whatever waits for the one waits for both.
///
/// And what the API answers under the prefix is what it answers with no app
/// in front, body for body: see `at_its_own_root`. Its headers are its own
/// with the ones in `ALWAYS` beside them.
pub fn in_front_of(api: Router, site: Site, work: &Work) -> Router {
    let api = api.layer(axum::middleware::map_request(at_its_own_root));

    Router::new()
        .fallback(serve)
        .with_state(Arc::new(Served {
            site,
            work: work.clone(),
        }))
        // The API whole, asked at this one path as it arrived. As a service
        // and not as a router, which is how axum takes a router at a path
        // without taking the path off.
        .route_service(HEALTH, api.clone().into_service::<Body>())
        .nest_service(API, api)
        .layer(axum::middleware::map_response(always))
}

/// A setting with what a file leaves around one let go, or `None` when
/// nobody set it: there and empty is unset, as in `src/settings.rs`.
pub fn set(setting: &dyn Fn(&str) -> Option<String>, name: &str) -> Option<String> {
    setting(name)
        .map(|value| value.trim_matches([' ', '\t', '\r', '\n']).to_string())
        .filter(|value| !value.is_empty())
}

/// A value as it is shown in a refusal: in quotes, with whatever would not
/// show written out, as `src/settings.rs` shows one.
pub fn shown(value: &str) -> String {
    serde_json::Value::from(value).to_string()
}

/// The origins beside its own that the app may send requests to, as
/// `WEB_CONNECT` lists them, with spaces between. Everything else is refused
/// by the browser, on the page's own instruction (`connect-src`, in
/// `policy_for`).
///
/// Each is written into a header, between other rules of the policy, and is
/// held to being an origin and nothing else when the server starts
/// (`is_origin`). So nothing listed can end a rule or begin another, and
/// nothing can be one of the policy's own words: `*`, which is everywhere,
/// or `'unsafe-inline'`, which is no place at all. What is left can only
/// ever be one more place the page may speak to.
pub fn speaks_to_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Vec<String>, String> {
    let listed: Vec<String> = set(setting, "WEB_CONNECT")
        .unwrap_or_default()
        .split_whitespace()
        .map(str::to_string)
        .collect();

    match listed.iter().find(|origin| !is_origin(origin)) {
        Some(origin) => Err(format!(
            "WEB_CONNECT lists {}. It is the origins beside its own that the app may send requests to, with spaces between. Each is https, http, wss or ws, then ://, a host and, where it has one, a port, with nothing after it: https://sso.example.com, or https://*.example.com for every host under one. Leave it unset for none.",
            shown(origin)
        )),
        None => Ok(listed),
    }
}

/// The schemes an origin the app speaks to may have: a page's requests, and
/// a socket's.
const SPOKEN: [&str; 4] = ["https", "http", "wss", "ws"];

/// Whether text is an origin as a policy writes one: a scheme, `://`, a host
/// and, where there is one, a port, with nothing after. The host is names of
/// letters, digits and `-` with dots between, and may begin `*.`, which is
/// the policy's own way of saying every host under one.
///
/// By its letters, and not by asking the `url` crate: that reads `https://a/`
/// and `https://A` as the same place, and what is written into the policy is
/// what was listed, as it was listed.
pub fn is_origin(text: &str) -> bool {
    let Some((scheme, rest)) = text.split_once("://") else {
        return false;
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((host, port)) => (host, Some(port)),
        None => (rest, None),
    };
    let named = |name: &str| {
        !name.is_empty()
            && name
                .chars()
                .all(|letter| letter.is_ascii_alphanumeric() || letter == '-')
    };

    SPOKEN.contains(&scheme)
        && host
            .strip_prefix("*.")
            .unwrap_or(host)
            .split('.')
            .all(named)
        && port.is_none_or(|port| {
            port.chars().all(|digit| digit.is_ascii_digit()) && port.parse::<u16>().is_ok()
        })
}

/// What this program serves beside its API, as the settings say, or `None`
/// when `WEB_ROOT` names no folder and it is the API alone. An `Err` is a
/// folder that holds no built app, or a setting that cannot be what its name
/// says, in words for whoever starts the server: a line for each.
///
/// What the app is told, and where it has to be able to reach because of
/// that, is `src/told.rs`'s to say. Those places come first in the list and
/// the ones `WEB_CONNECT` adds after them. A setting the app will want and
/// was not given is warned of here, where the server's other warnings go
/// (`src/logging.rs`), and the site is served: only when there is a site,
/// since the API alone tells no app anything.
pub fn site_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Option<Site>, String> {
    let Some(root) = set(setting, "WEB_ROOT") else {
        return Ok(None);
    };

    match (
        read_built_app(Path::new(&root)),
        told::also_speaks_to(setting),
        speaks_to_from(setting),
    ) {
        (Ok(app), Ok(also), Ok(listed)) => {
            for line in told::unsaid(setting) {
                tracing::warn!("{line}");
            }

            Ok(Some(Site {
                app,
                told: told::told_from(setting),
                speaks_to: [also, listed].concat(),
            }))
        }
        (app, also, listed) => Err([app.err(), also.err(), listed.err()]
            .into_iter()
            .flatten()
            .collect::<Vec<String>>()
            .join("\n")),
    }
}

#[cfg(test)]
mod tests {
    use axum::http::header::ACCEPT_ENCODING;
    use axum::http::{HeaderMap, HeaderValue, Method};

    use super::{
        Answer, BuiltApp, BuiltFile, answer_to, extension_of, page_for, path_of, policy_for,
        quoted, reads_gzip, speaks_to_from, type_of,
    };

    /// An environment that holds exactly what is given.
    fn holding(settings: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            settings
                .iter()
                .find(|(named, _)| *named == name)
                .map(|(_, value)| value.to_string())
        }
    }

    fn file(path: &str) -> (String, BuiltFile) {
        (
            path.to_string(),
            BuiltFile {
                content_type: type_of(path),
                body: path.as_bytes().to_vec().into(),
                zipped: None,
                lasting: path.starts_with("/assets/"),
            },
        )
    }

    /// A built app of a page, a script named after its contents, and a
    /// picture at the root.
    fn built() -> BuiltApp {
        BuiltApp {
            page: "<html><head></head><body></body></html>".to_string(),
            files: [file("/assets/app-1a2b.js"), file("/favicon.svg")]
                .into_iter()
                .collect(),
        }
    }

    // What Node's `path.extname` answers for each, which is the rule: asked
    // of Node 22 and 26 (`require("node:path").posix.extname`).
    #[test]
    fn how_a_name_ends_is_what_node_says_of_it() {
        for (path, ends) in [
            ("/", ""),
            ("/tasks", ""),
            ("/tasks/", ""),
            ("/tasks/1.5", ".5"),
            ("/assets/app.js", ".js"),
            ("/assets/app.min.js", ".js"),
            ("/a.b/c", ""),
            ("/a.b/", ".b"),
            ("/.well-known", ""),
            ("/.well-known/x.txt", ".txt"),
            ("/.", ""),
            ("/..", ""),
            ("/...", "."),
            ("/..a", ".a"),
            ("/a.", "."),
            ("/.a.", "."),
            ("", ""),
            ("//", ""),
        ] {
            assert_eq!(extension_of(path), ends, "{path}");
        }
    }

    #[test]
    fn a_kind_of_file_nobody_described_is_bytes_to_be_saved() {
        assert_eq!(type_of("/assets/app.JS"), "text/javascript; charset=utf-8");
        assert_eq!(type_of("/assets/app.css"), "text/css; charset=utf-8");
        assert_eq!(type_of("/favicon.svg"), "image/svg+xml");
        assert_eq!(type_of("/download.exe"), "application/octet-stream");
        assert_eq!(type_of("/LICENSE"), "application/octet-stream");
    }

    // The request's own text, read as a browser reads an address. What comes
    // out is only ever looked up in the list of what was read.
    #[test]
    fn a_path_is_read_as_the_url_standard_reads_it() {
        for (target, path) in [
            ("/", "/"),
            ("/tasks?page=2", "/tasks"),
            ("/assets/app.js", "/assets/app.js"),
            ("/assets/../favicon.svg", "/favicon.svg"),
            ("/assets/%2e%2e/favicon.svg", "/favicon.svg"),
            ("/assets/%2E%2E/%2e%2e/%2e%2e/etc/passwd", "/etc/passwd"),
            ("/../../etc/passwd", "/etc/passwd"),
            ("/./tasks", "/tasks"),
            // A slash that is written as `%2f` is not a slash, and stays as
            // it was written: nothing is decoded.
            ("/..%2f..%2fetc%2fpasswd", "/..%2f..%2fetc%2fpasswd"),
            ("/assets/a%20b.js", "/assets/a%20b.js"),
            // Somewhere else, named in the request, is still a path here.
            ("//elsewhere/favicon.svg", "/favicon.svg"),
            ("http://elsewhere/favicon.svg", "/favicon.svg"),
            ("*", "/*"),
        ] {
            assert_eq!(path_of(target).as_deref(), Some(path), "{target}");
        }
    }

    #[test]
    fn a_file_that_was_read_is_answered_with_itself() {
        let app = built();

        for target in [
            "/assets/app-1a2b.js",
            "/assets/app-1a2b.js?v=2",
            "/assets/../assets/app-1a2b.js",
            "/assets/%2e/app-1a2b.js",
        ] {
            assert_eq!(
                answer_to(&app, &Method::GET, target, ""),
                Answer::File(&app.files["/assets/app-1a2b.js"]),
                "{target}"
            );
        }
        assert_eq!(
            answer_to(&app, &Method::HEAD, "/favicon.svg", ""),
            Answer::File(&app.files["/favicon.svg"])
        );
    }

    // The app has pages only it knows, so a path that is no file is the
    // app's to answer. That takes in every path that climbs: `..` is taken
    // out before anything is looked up, and what is left names an entry of
    // the list or names nothing.
    #[test]
    fn a_path_that_is_no_file_is_answered_with_the_page() {
        let app = built();

        for target in [
            "/",
            "/tasks",
            "/tasks/3f0c/edit?from=list",
            "/index.html",
            "/../../etc/passwd",
            "/%2e%2e/%2e%2e/etc/passwd",
            "/assets/../../etc/passwd",
            "/..%2f..%2fetc%2fpasswd",
            "/.env",
        ] {
            assert_eq!(
                answer_to(&app, &Method::GET, target, "text/html,*/*;q=0.8"),
                Answer::Page,
                "{target}"
            );
        }
        // And without saying it wants a page, where the name has no ending.
        assert_eq!(answer_to(&app, &Method::GET, "/tasks", ""), Answer::Page);
        assert_eq!(
            answer_to(&app, &Method::GET, "/../../etc/passwd", "*/*"),
            Answer::Page
        );
    }

    // The build's folder is `/assets/`, and so is where a resource called
    // Asset has its pages. A browser visiting one says it wants HTML, and
    // is given the app, as the Node program gives it
    // (`test/front.test.ts` in the `rust-fullstack` template).
    #[test]
    fn a_visit_under_the_builds_own_folder_is_answered_with_the_page() {
        let app = built();
        let visiting = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

        for target in [
            "/assets",
            "/assets/3f0c9a52-6d1e-4c57-9b1a-0d2f6a1c7e55",
            "/assets/41?tab=notes",
            "/assets/new",
            "/assets/srv-01.example.com",
            "/assets/report.final",
        ] {
            assert_eq!(
                answer_to(&app, &Method::GET, target, visiting),
                Answer::Page,
                "{target}"
            );
        }
        assert_eq!(
            answer_to(&app, &Method::HEAD, "/assets/41", visiting),
            Answer::Page
        );
    }

    // A script answered with a page fails in the browser as nonsense. As 404
    // it fails as what it is.
    #[test]
    fn a_file_that_is_missing_is_missing_and_not_the_page() {
        let app = built();

        for (target, accept) in [
            ("/assets/app-0000.js", ""),
            // Under the build's own folder nothing is a page to whatever
            // loads a file, which says no HTML is wanted: whatever the name
            // ends in, and with no ending at all.
            ("/assets/app-0000.js", "*/*"),
            ("/assets/app-0000.css", "text/css,*/*;q=0.1"),
            ("/assets/no-such-page", ""),
            ("/assets/no-such-page", "image/avif,image/webp,*/*;q=0.8"),
            ("/assets/", "*/*"),
            ("/logo.png", "image/*"),
            ("/index.html", "*/*"),
            ("/tasks/../assets/gone.css", ""),
            ("/%2e%2e/assets/gone.css", "text/css,*/*;q=0.1"),
            // The compressed copy of a file is not a file of its own.
            ("/assets/app-1a2b.js.gz", ""),
        ] {
            assert_eq!(
                answer_to(&app, &Method::GET, target, accept),
                Answer::Missing,
                "{target}"
            );
        }
    }

    #[test]
    fn anything_but_reading_is_refused() {
        let app = built();

        for method in [
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ] {
            for target in ["/", "/tasks", "/assets/app-1a2b.js", "/assets/gone.js"] {
                assert_eq!(
                    answer_to(&app, &method, target, "text/html"),
                    Answer::ReadOnly,
                    "{method} {target}"
                );
            }
        }
    }

    #[test]
    fn the_policy_names_the_number_and_no_inline_anything() {
        let policy = policy_for("abc123", &[]);

        assert_eq!(
            policy,
            "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-abc123'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
        );
        assert!(!policy.contains("unsafe-inline"));
        assert!(!policy.contains("unsafe-eval"));
        assert!(
            policy_for("n", &["https://sso.example.com".to_string()])
                .contains("; connect-src 'self' https://sso.example.com; ")
        );
    }

    #[test]
    fn the_page_is_told_its_number_and_its_settings_before_its_head_ends() {
        let page = "<html>\n  <head>\n    <title>The app</title>\n  </head>\n  <body></head></body>\n</html>\n";

        assert_eq!(
            page_for(page, "abc123", &[]),
            "<html>\n  <head>\n    <title>The app</title>\n    <meta name=\"csp-nonce\" content=\"abc123\" />\n  </head>\n  <body></head></body>\n</html>\n"
        );
        // Each thing told, in the order given, after the number. And only
        // where the head first ends: the second `</head>` is the page's own.
        assert_eq!(
            page_for(
                page,
                "n",
                &[
                    (
                        "oidc-issuer".to_string(),
                        "https://sso.example.com".to_string()
                    ),
                    (
                        "greeting".to_string(),
                        "\"><script>alert('&')</script>".to_string()
                    ),
                ]
            ),
            "<html>\n  <head>\n    <title>The app</title>\n    <meta name=\"csp-nonce\" content=\"n\" />\n    <meta name=\"oidc-issuer\" content=\"https://sso.example.com\" />\n    <meta name=\"greeting\" content=\"&#34;&#62;&#60;script&#62;alert(&#39;&#38;&#39;)&#60;/script&#62;\" />\n  </head>\n  <body></head></body>\n</html>\n"
        );
        assert_eq!(quoted("plain text"), "plain text");
    }

    // What is listed is written into the policy as it is, so each has to be
    // an origin and nothing a policy reads as anything else.
    #[test]
    fn what_the_app_may_speak_to_is_origins_and_nothing_else() {
        assert_eq!(speaks_to_from(&holding(&[])), Ok(Vec::new()));
        assert_eq!(
            speaks_to_from(&holding(&[("WEB_CONNECT", " \t")])),
            Ok(Vec::new())
        );
        assert_eq!(
            speaks_to_from(&holding(&[(
                "WEB_CONNECT",
                " https://sso.example.com\thttps://*.example.org wss://live.example.com:8443 http://localhost:8080 ws://10.0.0.7 "
            )])),
            Ok(vec![
                "https://sso.example.com".to_string(),
                "https://*.example.org".to_string(),
                "wss://live.example.com:8443".to_string(),
                "http://localhost:8080".to_string(),
                "ws://10.0.0.7".to_string(),
            ])
        );

        for (listed, refused) in [
            // What could end a rule of the policy, or begin another.
            ("https://a.example; script-src *", "https://a.example;"),
            (
                "https://a.example,https://b.example",
                "https://a.example,https://b.example",
            ),
            (
                "https://a.example https://b\u{e9}.example",
                "https://b\u{e9}.example",
            ),
            // The policy's own words, which are not places: everywhere, and
            // what lets a page run whatever is written into it.
            ("*", "*"),
            ("https://sso.example.com 'unsafe-inline'", "'unsafe-inline'"),
            ("'self'", "'self'"),
            ("https:", "https:"),
            ("data:", "data:"),
            ("https://*", "https://*"),
            ("https://*.", "https://*."),
            ("https://sso.*.example.com", "https://sso.*.example.com"),
            // An origin written wrongly, which a browser would ignore without
            // a word and leave the app unable to sign anybody in.
            ("https//sso.example.com", "https//sso.example.com"),
            ("sso.example.com", "sso.example.com"),
            ("https://", "https://"),
            ("https://sso..example.com", "https://sso..example.com"),
            ("ftp://files.example.com", "ftp://files.example.com"),
            ("HTTPS://sso.example.com", "HTTPS://sso.example.com"),
            // And more than an origin: a path, a query, a name to sign in
            // as, a port that is no port.
            ("https://sso.example.com/", "https://sso.example.com/"),
            (
                "https://sso.example.com/realms/app",
                "https://sso.example.com/realms/app",
            ),
            ("https://sso.example.com?x=1", "https://sso.example.com?x=1"),
            ("https://sso.example.com#top", "https://sso.example.com#top"),
            ("https://me@sso.example.com", "https://me@sso.example.com"),
            ("https://sso.example.com:", "https://sso.example.com:"),
            (
                "https://sso.example.com:https",
                "https://sso.example.com:https",
            ),
            (
                "https://sso.example.com:99999",
                "https://sso.example.com:99999",
            ),
            (
                "https://sso.example.com:+443",
                "https://sso.example.com:+443",
            ),
            ("https://sso.example.com:*", "https://sso.example.com:*"),
        ] {
            assert_eq!(
                speaks_to_from(&holding(&[("WEB_CONNECT", listed)])),
                Err(format!(
                    "WEB_CONNECT lists {}. It is the origins beside its own that the app may send requests to, with spaces between. Each is https, http, wss or ws, then ://, a host and, where it has one, a port, with nothing after it: https://sso.example.com, or https://*.example.com for every host under one. Leave it unset for none.",
                    serde_json::Value::from(refused)
                )),
                "{listed}"
            );
        }
    }

    #[test]
    fn a_request_reads_gzip_when_it_names_it_and_does_not_weigh_it_at_nothing() {
        let asking = |said: &[&str]| {
            said.iter()
                .map(|value| {
                    (
                        ACCEPT_ENCODING,
                        // From bytes: `from_str` refuses a byte past ASCII,
                        // which a request may hold all the same.
                        HeaderValue::from_bytes(value.as_bytes()).expect("a header's value"),
                    )
                })
                .collect::<HeaderMap>()
        };

        for reads in [
            &["gzip"][..],
            &["br, gzip;q=0.8, deflate"],
            &["deflate,gzip"],
            &["gzip; q=0.001"],
            &["gzip;q=1"],
            &["br", "gzip"],
            // A weight that is no number is not a refusal, nor one HTTP does
            // not write: the TypeScript server reads all of these alike.
            &["gzip;q=high"],
            &["gzip;q=0.0000"],
            &["gzip;q= 0"],
            &["gzip;q=NaN"],
            // In any case, as HTTP names a coding.
            &["GZIP"],
            &["Gzip;q=1"],
        ] {
            assert!(reads_gzip(&asking(reads)), "{reads:?}");
        }

        for reads in [
            &[][..],
            &[""],
            &["br, zstd"],
            &["identity"],
            // Named, to say that it is not read.
            &["gzip;q=0"],
            &["gzip; q=0"],
            &["gzip;q=0.0"],
            &["gzip;q=0.000"],
            &["gzip ; Q=0"],
            &["br;q=1, gzip;q=0, deflate"],
            // Something else that only begins or ends as it does.
            &["x-gzip"],
            &["gzipped"],
            // A line that is not ASCII is no text, and says nothing.
            &["\u{a0}gzip"],
            &["gzip, caf\u{e9}"],
        ] {
            assert!(!reads_gzip(&asking(reads)), "{reads:?}");
        }
    }
}
