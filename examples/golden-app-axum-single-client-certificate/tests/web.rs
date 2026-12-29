// The web app as this program serves it (`src/web.rs`): the whole site, asked
// in process, with no port. (But for the two tests at the end, which are
// about a stop: they open one, on this machine alone, and read from it as a
// browser on a slow line would.)
//
// What is served is a built app this file writes for itself, into a folder
// of its own that is gone when the test is: a page, a script and a
// stylesheet named as a build names them, a compressed copy beside the
// script, and a picture at the root. The app in `web/` is not built for
// these, and what serves it does not look inside a file.
//
// Nothing here knows what a task is. Where a test needs something of the
// API's it asks for `/health`, or for each resource there is
// (`app::RESOURCES`), so these hold in a project with other resources, and
// in one with none.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::{Body, Bytes};
use axum::extract::OriginalUri;
use axum::http::{HeaderMap, Method, Request, StatusCode, header};
use axum::routing::get;
use golden_app_axum_single_client_certificate::app::{
    self, Caller, Identify, IdentifyError, Unrecorded,
};
use golden_app_axum_single_client_certificate::listen;
use golden_app_axum_single_client_certificate::timeout::{self, Work};
use golden_app_axum_single_client_certificate::web::{self, BuiltApp, BuiltFile, Site};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Notify;
use tower::ServiceExt;

const PAGE: &str = "<!doctype html>\n<html lang=\"en\">\n  <head>\n    <title>The app</title>\n    <script type=\"module\" src=\"/assets/app-1a2b.js\"></script>\n  </head>\n  <body><div id=\"root\"></div></body>\n</html>\n";
const SCRIPT: &str = "console.log(\"the app\");\n";
const STYLES: &str = "body { margin: 0; }\n";
const PICTURE: &str = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>\n";
/// What stands for the script, compressed. Nothing here reads it as gzip:
/// it has only to be other bytes than the script's.
const ZIPPED: &[u8] = &[0x1f, 0x8b, 0x08, 0x00, 0x7a, 0x69, 0x70];

/// A folder of one test's own, gone when the test is.
struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let folder = std::env::temp_dir().join(format!("web-test-{}", uuid::Uuid::new_v4()));

        std::fs::create_dir_all(&folder).expect("a folder to write a built app in");

        Self(folder)
    }

    fn write(&self, path: &str, content: impl AsRef<[u8]>) {
        let at = self.0.join(path);

        std::fs::create_dir_all(at.parent().expect("a folder")).expect("its folder");
        std::fs::write(at, content).expect("the file written");
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        // Left where it is if the system will not let go of it: it is in the
        // system's own folder for such things.
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A built app, as a build leaves one.
fn built() -> Scratch {
    let folder = Scratch::new();

    folder.write("index.html", PAGE);
    folder.write("assets/app-1a2b.js", SCRIPT);
    folder.write("assets/app-1a2b.js.gz", ZIPPED);
    folder.write("assets/app-3c4d.css", STYLES);
    folder.write("favicon.svg", PICTURE);

    folder
}

/// That app, read as the program reads it when it starts.
fn read() -> BuiltApp {
    web::read_built_app(built().path()).expect("the built app, read")
}

/// Someone who holds every role the project's rules name, whatever a request
/// carries: who the service's own tests call as (`tests/app.rs`). These are
/// about where a request goes and not about who sent it, and a caller who is
/// nobody would be refused before a route is reached in a project that asks.
/// Who is let in under the prefix is `web/test`'s to say, of the program.
#[derive(Clone)]
struct Anyone;

impl Identify for Anyone {
    async fn identify(
        &self,
        _header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        Ok(Caller::Identified {
            subject: "a test".to_string(),
            roles: app::ROLES.iter().map(|role| role.to_string()).collect(),
            issuer: None,
        })
    }
}

/// The API alone, as the program is with no `WEB_ROOT`: over memory, called
/// by someone who may do everything, keeping no record.
fn api() -> Router {
    app::memory_app_with(Unrecorded, Anyone)
}

/// The whole site: an API under an app, with a count of its own that
/// nothing here asks.
fn whole(api: Router, site: Site) -> Router {
    web::in_front_of(api, site, &Work::default())
}

/// The whole site: that API under the app, told nothing.
fn site() -> Router {
    whole(
        api(),
        Site {
            app: read(),
            ..Site::default()
        },
    )
}

struct Answer {
    status: StatusCode,
    headers: HeaderMap,
    body: Bytes,
}

impl Answer {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.get(name).and_then(|value| value.to_str().ok())
    }

    fn text(&self) -> String {
        String::from_utf8(self.body.to_vec()).expect("text")
    }
}

async fn asked(app: Router, request: Request<Body>) -> Answer {
    let response = app.oneshot(request).await.expect("an answer");
    let status = response.status();
    let headers = response.headers().clone();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("a body");

    Answer {
        status,
        headers,
        body,
    }
}

/// A request with these header lines and no body.
fn request(method: Method, target: &str, lines: &[(&str, &str)]) -> Request<Body> {
    lines
        .iter()
        .fold(
            Request::builder().method(method).uri(target),
            |request, (name, value)| request.header(*name, *value),
        )
        .body(Body::empty())
        .expect("a request")
}

async fn get_from(app: Router, target: &str, lines: &[(&str, &str)]) -> Answer {
    asked(app, request(Method::GET, target, lines)).await
}

/// How a browser asks for a page.
const AS_PAGE: &[(&str, &str)] = &[("accept", "text/html,application/xhtml+xml,*/*;q=0.8")];

/// The number a page was told its styles must carry.
fn nonce_of(page: &str) -> String {
    page.split("<meta name=\"csp-nonce\" content=\"")
        .nth(1)
        .and_then(|rest| rest.split('"').next())
        .expect("the page is told a number")
        .to_string()
}

#[tokio::test]
async fn the_built_app_is_read_once_and_a_compressed_copy_goes_with_its_file() {
    let folder = built();
    let app = web::read_built_app(folder.path()).expect("the built app, read");
    let mut paths: Vec<&str> = app.files.keys().map(String::as_str).collect();

    paths.sort_unstable();

    // Every file but two: the page, which is never sent as a file, and the
    // compressed copy, which is how the script is sent and not a file of its
    // own.
    assert_eq!(
        paths,
        [
            "/assets/app-1a2b.js",
            "/assets/app-3c4d.css",
            "/favicon.svg"
        ]
    );
    assert_eq!(app.page, PAGE);

    let script = &app.files["/assets/app-1a2b.js"];

    assert_eq!(script.content_type, "text/javascript; charset=utf-8");
    assert_eq!(script.body, SCRIPT.as_bytes());
    assert_eq!(script.zipped.as_deref(), Some(ZIPPED));
    assert!(script.lasting);

    let picture = &app.files["/favicon.svg"];

    assert_eq!(picture.content_type, "image/svg+xml");
    assert_eq!(picture.zipped, None);
    assert!(!picture.lasting);

    // What was read is what is served, whatever happens to the folder
    // afterwards: with the folder gone, the script is still answered.
    let site = whole(
        api(),
        Site {
            app,
            ..Site::default()
        },
    );

    drop(folder);

    let answer = get_from(site, "/assets/app-1a2b.js", &[]).await;

    assert_eq!(answer.status, StatusCode::OK);
    assert_eq!(answer.body, SCRIPT.as_bytes());
}

// A link in the built app's folder is not followed: it would serve whatever
// it leads to, from anywhere on the machine. Where the system lets a test
// make one.
#[cfg(unix)]
#[test]
fn a_link_in_the_built_app_is_passed_over() {
    let outside = Scratch::new();
    let folder = built();

    outside.write("secret.txt", "not the app's");
    outside.write("more/secret.txt", "not the app's either");
    std::os::unix::fs::symlink(
        outside.path().join("secret.txt"),
        folder.path().join("secret.txt"),
    )
    .expect("a link to a file");
    std::os::unix::fs::symlink(outside.path().join("more"), folder.path().join("more"))
        .expect("a link to a folder");

    let app = web::read_built_app(folder.path()).expect("the built app, read");

    assert!(
        !app.files.keys().any(|path| path.contains("secret")),
        "{:?}",
        app.files.keys()
    );

    // Nor is the page read through one: a folder whose page is a link is
    // not a built app, whatever the link leads to, and nothing is served
    // from it.
    let linked = Scratch::new();

    outside.write("index.html", PAGE);
    linked.write("assets/app-1a2b.js", SCRIPT);
    std::os::unix::fs::symlink(
        outside.path().join("index.html"),
        linked.path().join("index.html"),
    )
    .expect("a link to a page");

    let refused = web::read_built_app(linked.path()).expect_err("a page that is a link");

    assert!(refused.starts_with("WEB_ROOT is "), "{refused}");
    assert!(
        refused.contains("index.html is a link, which is not followed"),
        "{refused}"
    );
}

#[test]
fn a_folder_with_no_built_app_in_it_is_said_and_serves_nothing() {
    let nowhere = std::env::temp_dir().join("no-such-folder-anywhere");
    let refused = web::read_built_app(&nowhere).expect_err("nothing to read");

    assert!(refused.starts_with("WEB_ROOT is "), "{refused}");
    assert!(
        refused.contains("index.html could not be read"),
        "{refused}"
    );
    assert!(refused.contains("npm run build"), "{refused}");
    assert!(
        refused.ends_with("Leave WEB_ROOT unset to serve the API alone."),
        "{refused}"
    );

    // A folder that is there, with something else in it.
    let other = Scratch::new();

    other.write("assets/app-1a2b.js", SCRIPT);
    assert!(
        web::read_built_app(other.path())
            .expect_err("no page")
            .contains("index.html could not be read")
    );

    // And a page with nowhere to write what the app is told.
    other.write("index.html", "<html><body></body></html>");
    assert!(
        web::read_built_app(other.path())
            .expect_err("no head")
            .contains("has no </head> for the app's settings to go before")
    );
}

// The folder one short of the built app has a page too: the one the build
// starts from, with the app's source, everything installed for it and any
// file of settings beside it. A program that started there would read all
// of that into memory and send it to whoever asked. It is told apart by what
// a package has at its top and a built app has not, and refused in words
// that say where the built app is.
#[test]
fn the_apps_own_folder_is_not_its_built_app_and_serves_nothing() {
    for holds in ["package.json", "node_modules/react/index.js"] {
        let package = Scratch::new();

        package.write("index.html", PAGE);
        package.write("src/web/main.tsx", "// the app's source");
        package.write(".env", "SECRET=not the app's to send");
        package.write(holds, "{}");

        let refused = web::read_built_app(package.path()).expect_err("a package, not a built app");
        let top = holds.split('/').next().expect("a name");

        assert!(refused.starts_with("WEB_ROOT is "), "{refused}");
        assert!(
            refused.contains(&format!("holds a {top}: it is a package")),
            "{refused}"
        );
        assert!(refused.contains("in web/dist/web"), "{refused}");
        assert!(
            refused.ends_with("Leave WEB_ROOT unset to serve the API alone."),
            "{refused}"
        );
    }

    // What the build leaves inside that folder is served as it ever was.
    let package = Scratch::new();

    package.write("package.json", "{}");
    package.write(
        "index.html",
        "<html><head></head><body>source</body></html>",
    );
    package.write("dist/web/index.html", PAGE);
    package.write("dist/web/assets/app-1a2b.js", SCRIPT);

    let app = web::read_built_app(&package.path().join("dist").join("web")).expect("the built app");

    assert_eq!(app.page, PAGE);
    assert_eq!(
        app.files.keys().collect::<Vec<_>>(),
        ["/assets/app-1a2b.js"]
    );
}

// A file of the built app that cannot be read is named: the folder alone
// does not say which of a few hundred it was. Where the system lets a test
// make one, and the test is not run by a user every file can be read by.
#[cfg(unix)]
#[test]
fn a_file_of_the_built_app_that_cannot_be_read_is_named() {
    use std::os::unix::fs::PermissionsExt;

    let folder = built();
    let closed = folder.path().join("assets").join("app-3c4d.css");

    std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(0o000))
        .expect("a file nobody may read");

    // Root reads it anyway, and then there is nothing to refuse.
    if std::fs::read(&closed).is_ok() {
        return;
    }

    let refused = web::read_built_app(folder.path()).expect_err("a file that cannot be read");

    assert!(refused.starts_with("WEB_ROOT is "), "{refused}");
    assert!(
        refused.contains("app-3c4d.css could not be read"),
        "{refused}"
    );
}

#[test]
fn the_settings_say_whether_there_is_an_app_to_serve() {
    let folder = built();
    let root = folder
        .path()
        .to_str()
        .expect("a path that is text")
        .to_string();
    let holding = |settings: Vec<(&'static str, String)>| {
        move |name: &str| {
            settings
                .iter()
                .find(|(named, _)| *named == name)
                .map(|(_, value)| value.clone())
        }
    };

    // Unset, and there and empty, which is unset: the API alone.
    assert_eq!(web::site_from(&holding(vec![])), Ok(None));
    assert_eq!(
        web::site_from(&holding(vec![("WEB_ROOT", " \t".to_string())])),
        Ok(None)
    );
    // Where else the app may speak to is not read without an app.
    assert_eq!(
        web::site_from(&holding(vec![("WEB_CONNECT", "a;b".to_string())])),
        Ok(None)
    );

    let site = web::site_from(&holding(vec![
        ("WEB_ROOT", format!(" {root}\n")),
        ("WEB_CONNECT", "https://sso.example.com".to_string()),
    ]))
    .expect("settings that can be what their names say")
    .expect("a site");

    assert_eq!(site.app.page, PAGE);
    assert_eq!(site.speaks_to, ["https://sso.example.com"]);
    assert_eq!(site.told, []);

    // Both wrong, both said: a line for each.
    let refused = web::site_from(&holding(vec![
        ("WEB_ROOT", format!("{root}-not")),
        ("WEB_CONNECT", "https://a.example;".to_string()),
    ]))
    .expect_err("neither can be what its name says");
    let lines: Vec<&str> = refused.lines().collect();

    assert_eq!(lines.len(), 2, "{refused}");
    assert!(lines[0].starts_with("WEB_ROOT is "), "{refused}");
    assert!(lines[1].starts_with("WEB_CONNECT lists "), "{refused}");
}

#[tokio::test]
async fn a_page_is_answered_with_a_policy_that_names_its_own_number() {
    for target in ["/", "/tasks", "/tasks/3f0c/edit?from=list", "/no/such/page"] {
        let answer = get_from(site(), target, AS_PAGE).await;
        let page = answer.text();
        let nonce = nonce_of(&page);
        let policy = answer
            .header("content-security-policy")
            .expect("a policy")
            .to_string();

        assert_eq!(answer.status, StatusCode::OK, "{target}");
        // The page that was read, with what it is told written before its
        // head ends and nothing else changed.
        assert_eq!(
            page,
            PAGE.replace(
                "  </head>",
                &format!("    <meta name=\"csp-nonce\" content=\"{nonce}\" />\n  </head>")
            ),
            "{target}"
        );
        assert_eq!(
            policy,
            format!(
                "default-src 'none'; script-src 'self'; style-src 'self' 'nonce-{nonce}'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
            ),
            "{target}"
        );
        assert!(!policy.contains("unsafe-inline"), "{policy}");
        // Sixty-four letters and digits of sixteen kinds, which is two
        // version 4 UUIDs: 244 bits nobody could have guessed, where a
        // policy's number is asked to be 128 at the least. And nothing a
        // policy would read as anything but a number.
        assert_eq!(nonce.len(), 64, "{nonce}");
        assert!(
            nonce.chars().all(|letter| letter.is_ascii_hexdigit()),
            "{nonce}"
        );
        // Two of them, and not one written twice.
        assert_ne!(nonce[..32], nonce[32..], "{nonce}");
        assert_eq!(
            answer.header("content-type"),
            Some("text/html; charset=utf-8")
        );
        // Never kept: the number is for this answer and no other.
        assert_eq!(answer.header("cache-control"), Some("no-store"));
        assert_eq!(
            answer.header("content-length"),
            Some(answer.body.len().to_string().as_str())
        );
    }
}

#[tokio::test]
async fn no_two_answers_carry_the_same_number() {
    let site = site();
    let first = nonce_of(&get_from(site.clone(), "/", AS_PAGE).await.text());
    let second = nonce_of(&get_from(site, "/", AS_PAGE).await.text());

    assert_ne!(first, second);
}

#[tokio::test]
async fn the_page_is_told_what_the_settings_say_and_may_speak_where_they_say() {
    let site = whole(
        api(),
        Site {
            app: read(),
            told: vec![("greeting".to_string(), "\"hello\" & <welcome>".to_string())],
            speaks_to: vec!["https://sso.example.com".to_string()],
        },
    );
    let answer = get_from(site, "/tasks", AS_PAGE).await;

    assert!(
        answer.text().contains(
            "<meta name=\"greeting\" content=\"&#34;hello&#34; &#38; &#60;welcome&#62;\" />\n  </head>"
        ),
        "{}",
        answer.text()
    );
    assert!(
        answer
            .header("content-security-policy")
            .is_some_and(|policy| policy.contains("; connect-src 'self' https://sso.example.com; ")),
    );
}

// Every answer, whichever half made it: the page, a file, a refusal, and
// what the API says under /api and at /health.
#[tokio::test]
async fn every_answer_carries_the_headers_that_are_always_sent() {
    for (target, lines) in [
        ("/", AS_PAGE),
        ("/assets/app-1a2b.js", &[][..]),
        ("/assets/gone.js", &[][..]),
        ("/api/health", &[][..]),
        ("/api/no-such-resource-anywhere", &[][..]),
        ("/health", &[][..]),
    ] {
        let answer = get_from(site(), target, lines).await;

        for (name, value) in web::ALWAYS {
            // The page says a policy of its own over the one always sent.
            if target == "/" && name == header::CONTENT_SECURITY_POLICY {
                continue;
            }

            assert_eq!(answer.headers.get(&name), Some(&value), "{target}: {name}");
        }
    }

    let refused = asked(site(), request(Method::POST, "/tasks", &[])).await;

    for (name, value) in web::ALWAYS {
        assert_eq!(
            refused.headers.get(&name),
            Some(&value),
            "POST /tasks: {name}"
        );
    }

    // Seven of them, each said once: a name written twice in the list would
    // be one header the fewer and nothing above would say so.
    let mut names: Vec<String> = web::ALWAYS
        .iter()
        .map(|(name, _)| name.to_string())
        .collect();

    names.sort_unstable();
    names.dedup();
    assert_eq!(
        names,
        [
            "content-security-policy",
            "cross-origin-opener-policy",
            "cross-origin-resource-policy",
            "referrer-policy",
            "strict-transport-security",
            "x-content-type-options",
            "x-frame-options",
        ]
    );

    // And the API alone sends none of them: it is what it was.
    let alone = get_from(api(), "/health", &[]).await;

    for (name, _) in web::ALWAYS {
        assert_eq!(alone.headers.get(&name), None, "{name}");
    }
}

#[tokio::test]
async fn a_path_that_climbs_names_a_page_or_nothing_and_never_a_file_on_the_disk() {
    // Each of these is the app's page, as any path is that is no file: `..`
    // is taken out of a path before it is looked up, written plainly or as
    // `%2e`, and what is left is looked up in what was read and nowhere
    // else.
    for target in [
        "/../../../../etc/passwd",
        "/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
        "/assets/../../etc/passwd",
        "/assets/%2e%2e/%2E%2E/etc/passwd",
        "/..%2f..%2f..%2fetc%2fpasswd",
        "/%2e%2e%2f%2e%2e%2fetc%2fpasswd",
    ] {
        let answer = get_from(site(), target, AS_PAGE).await;

        assert_eq!(answer.status, StatusCode::OK, "{target}");
        assert!(
            answer.text().contains("<div id=\"root\"></div>"),
            "{target}"
        );
    }

    // A file that is there is found by a path that climbs to it, which is
    // the same address to a browser.
    let around = get_from(site(), "/tasks/../assets/%2e/app-1a2b.js", &[]).await;

    assert_eq!(around.status, StatusCode::OK);
    assert_eq!(around.body, SCRIPT.as_bytes());

    // And a file's name in the folder the app was read from is no address.
    let folder = built();
    let on_disk = folder
        .path()
        .join("index.html")
        .display()
        .to_string()
        .replace('\\', "/")
        .replace(' ', "%20");
    let named = if on_disk.starts_with('/') {
        on_disk
    } else {
        format!("/{on_disk}")
    };
    let answer = get_from(
        whole(
            api(),
            Site {
                app: web::read_built_app(folder.path()).expect("the built app, read"),
                ..Site::default()
            },
        ),
        &named,
        &[],
    )
    .await;

    assert_eq!(answer.status, StatusCode::NOT_FOUND, "{named}");
}

#[tokio::test]
async fn nothing_on_the_disk_is_reached_by_a_request_beside_the_app_or_in_it() {
    // The built app in a folder with something beside it that is not the
    // app's, and both left where they are while the site is asked: a server
    // that opened what a request names would find each of these.
    const SECRET: &str = "not the app's to send";
    let folder = Scratch::new();

    folder.write("app/index.html", PAGE);
    folder.write("app/assets/app-1a2b.js", SCRIPT);
    folder.write("secret.txt", SECRET);
    folder.write("app/assets/beside.txt", "x");

    let site = whole(
        api(),
        Site {
            app: web::read_built_app(&folder.path().join("app")).expect("the built app, read"),
            ..Site::default()
        },
    );

    for target in [
        "/../secret.txt",
        "/%2e%2e/secret.txt",
        "/%2E%2E/secret.txt",
        "/assets/../../secret.txt",
        "/assets/%2e%2e/%2e%2e/secret.txt",
        "/..%2fsecret.txt",
        "/..%5csecret.txt",
        "/..\\secret.txt",
        "//../secret.txt",
        "/assets/..%2f..%2fsecret.txt",
    ] {
        for lines in [&[][..], AS_PAGE] {
            let answer = get_from(site.clone(), target, lines).await;

            assert!(
                !answer.text().contains(SECRET),
                "{target} was answered with a file from beside the app"
            );
            assert!(
                answer.status == StatusCode::NOT_FOUND
                    || answer.text().contains("<div id=\"root\"></div>"),
                "{target} was answered {} and not with the page or with nothing",
                answer.status
            );
        }
    }

    // And a file put in the app's own folder after it was read is not the
    // app's: what is served is what was there when the program started.
    folder.write("app/late.txt", SECRET);
    folder.write("app/assets/late.js", SECRET);

    for target in ["/late.txt", "/assets/late.js"] {
        let answer = get_from(site.clone(), target, &[]).await;

        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{target}");
    }
}

// A resource called Asset has its list at `/assets` and each record at
// `/assets/<key>`, which is the folder the build keeps its files in. A
// browser that goes to one says it wants HTML and is given the app: it was
// answered 404, on a reload, in a new tab and from a link.
#[tokio::test]
async fn a_visit_under_the_builds_own_folder_is_the_page() {
    for target in [
        "/assets",
        "/assets/3f0c9a52-6d1e-4c57-9b1a-0d2f6a1c7e55",
        "/assets/41?tab=notes",
        "/assets/report.final",
    ] {
        let answer = get_from(site(), target, AS_PAGE).await;

        assert_eq!(answer.status, StatusCode::OK, "{target}");
        assert!(
            answer.text().contains("<div id=\"root\"></div>"),
            "{target}"
        );
        // Never kept, as the page is nowhere: only a file the build named
        // is, and this is none.
        assert_eq!(answer.header("cache-control"), Some("no-store"));
    }
}

#[tokio::test]
async fn a_file_that_is_missing_is_404_and_not_the_page() {
    for (target, lines) in [
        ("/assets/app-0000.js", &[][..]),
        // As a page loads a script, a stylesheet and a picture: none says
        // it wants HTML, and under the build's folder none is the page.
        ("/assets/app-0000.js", &[("accept", "*/*")][..]),
        ("/assets/no-such-page", &[("accept", "*/*")][..]),
        ("/logo.png", &[("accept", "image/*")][..]),
        (
            "/tasks/../assets/gone.css",
            &[("accept", "text/css,*/*;q=0.1")][..],
        ),
        // The compressed copy is not a file of its own.
        ("/assets/app-1a2b.js.gz", &[][..]),
    ] {
        let answer = get_from(site(), target, lines).await;

        assert_eq!(answer.status, StatusCode::NOT_FOUND, "{target}");
        assert_eq!(
            answer.text(),
            "{\"message\":\"There is nothing at this address.\"}",
            "{target}"
        );
        assert_eq!(
            answer.header("content-type"),
            Some("application/json; charset=utf-8")
        );
        assert_eq!(answer.header("cache-control"), Some("no-store"));
    }
}

#[tokio::test]
async fn a_file_is_sent_as_what_it_is_and_kept_for_as_long_as_its_name_allows() {
    let script = get_from(site(), "/assets/app-1a2b.js", &[]).await;

    assert_eq!(script.status, StatusCode::OK);
    assert_eq!(script.body, SCRIPT.as_bytes());
    assert_eq!(
        script.header("content-type"),
        Some("text/javascript; charset=utf-8")
    );
    // Named after its contents: the same for ever.
    assert_eq!(
        script.header("cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    // It has a compressed copy, and this caller did not ask for it. That
    // the answer depends on the asking is said either way.
    assert_eq!(script.header("content-encoding"), None);
    assert_eq!(script.header("vary"), Some("accept-encoding"));

    for reads in ["gzip", "br, gzip;q=0.8, deflate", "deflate,gzip"] {
        let zipped = get_from(site(), "/assets/app-1a2b.js", &[("accept-encoding", reads)]).await;

        assert_eq!(zipped.status, StatusCode::OK, "{reads}");
        assert_eq!(zipped.body, ZIPPED, "{reads}");
        assert_eq!(zipped.header("content-encoding"), Some("gzip"), "{reads}");
        assert_eq!(zipped.header("vary"), Some("accept-encoding"), "{reads}");
        assert_eq!(
            zipped.header("content-type"),
            Some("text/javascript; charset=utf-8"),
            "{reads}"
        );
    }

    // A caller that reads something else is sent the file as it is, and so
    // is one that names gzip to say it does not read it, whatever else it
    // says of gzip beside that.
    for reads in [
        "br, zstd",
        "gzip;q=0",
        "br, gzip; q=0.0",
        "gzip, gzip;q=0",
        "gzip;q=0, gzip;q=1",
    ] {
        let plain = get_from(site(), "/assets/app-1a2b.js", &[("accept-encoding", reads)]).await;

        assert_eq!(plain.body, SCRIPT.as_bytes(), "{reads}");
        assert_eq!(plain.header("content-encoding"), None, "{reads}");
        assert_eq!(plain.header("vary"), Some("accept-encoding"), "{reads}");
    }

    // A file with no compressed copy is sent as it is whoever asks, and
    // says nothing of depending on the asking.
    let styles = get_from(
        site(),
        "/assets/app-3c4d.css",
        &[("accept-encoding", "gzip")],
    )
    .await;

    assert_eq!(styles.body, STYLES.as_bytes());
    assert_eq!(styles.header("content-encoding"), None);
    assert_eq!(styles.header("vary"), None);

    // A file at the root is not named after its contents, and may be
    // different after a deploy: asked about each time.
    let picture = get_from(site(), "/favicon.svg", &[]).await;

    assert_eq!(picture.body, PICTURE.as_bytes());
    assert_eq!(picture.header("content-type"), Some("image/svg+xml"));
    assert_eq!(picture.header("cache-control"), Some("no-cache"));
}

#[tokio::test]
async fn a_head_is_answered_as_a_get_is_with_no_body() {
    for (target, lines) in [
        ("/tasks", AS_PAGE),
        ("/assets/app-1a2b.js", &[][..]),
        ("/assets/app-1a2b.js", &[("accept-encoding", "gzip")][..]),
        ("/assets/gone.js", &[][..]),
    ] {
        let got = get_from(site(), target, lines).await;
        let head = asked(site(), request(Method::HEAD, target, lines)).await;

        assert_eq!(head.status, got.status, "{target}");
        assert!(head.body.is_empty(), "{target}");
        // How long the body would have been, and everything else said of it.
        for name in [
            "content-length",
            "content-type",
            "content-encoding",
            "cache-control",
            "vary",
        ] {
            assert_eq!(head.header(name), got.header(name), "{target}: {name}");
        }
        assert_eq!(
            head.header("content-length"),
            Some(got.body.len().to_string().as_str()),
            "{target}"
        );
    }
}

#[tokio::test]
async fn the_app_can_only_be_read() {
    for method in [Method::POST, Method::PUT, Method::PATCH, Method::DELETE] {
        for target in ["/", "/tasks", "/assets/app-1a2b.js", "/assets/gone.js"] {
            let answer = asked(site(), request(method.clone(), target, AS_PAGE)).await;

            assert_eq!(
                answer.status,
                StatusCode::METHOD_NOT_ALLOWED,
                "{method} {target}"
            );
            assert_eq!(answer.header("allow"), Some("GET, HEAD"));
            assert_eq!(
                answer.text(),
                "{\"message\":\"The app can only be read. Requests to the service go under /api.\"}"
            );
            assert_eq!(
                answer.header("content-type"),
                Some("application/json; charset=utf-8")
            );
            assert_eq!(answer.header("cache-control"), Some("no-store"));
        }
    }
}

// The prefix on: with an app, the API is under /api and nowhere else but
// /health, and a resource's own path is a page of the app's.
#[tokio::test]
async fn with_an_app_the_api_is_under_its_prefix_with_the_prefix_taken_off() {
    let direct = get_from(api(), "/health", &[]).await;

    for target in ["/api/health", "/health"] {
        let through = get_from(site(), target, &[]).await;

        assert_eq!(through.status, StatusCode::OK, "{target}");
        assert_eq!(through.body, direct.body, "{target}");
    }

    // The API's description of itself goes with the API.
    if let Some(described) = app::OPENAPI_PATH {
        let direct = get_from(api(), described, &[]).await;
        let through = get_from(site(), &format!("/api{described}"), &[]).await;

        assert_eq!(through.status, StatusCode::OK);
        assert_eq!(through.body, direct.body);
        assert_ne!(get_from(site(), described, &[]).await.body, direct.body);
    }

    for resource in app::RESOURCES {
        // Whatever the API answers at the resource's own path, it answers
        // the same under the prefix: both are asked with nothing in them.
        let direct = get_from(api(), &format!("/{resource}"), &[]).await;
        let through = get_from(site(), &format!("/api/{resource}?"), &[]).await;

        assert_eq!(through.status, direct.status, "{resource}");
        assert_eq!(through.body, direct.body, "{resource}");

        // And at that path without the prefix is the app's page, whether or
        // not the request says it wants one: the two are both `/tasks`,
        // which is what the prefix is there to keep apart.
        for lines in [AS_PAGE, &[][..]] {
            let page = get_from(site(), &format!("/{resource}"), lines).await;

            assert_eq!(page.status, StatusCode::OK, "{resource}");
            assert!(
                page.text().contains("<div id=\"root\"></div>"),
                "{resource}"
            );
        }
    }

    // A path the API has nothing at is the API's to refuse, and is not
    // answered with the page, whatever the request says it wants. Nor is
    // the prefix by itself, which is the API's own root.
    for (target, without) in [
        (
            "/api/no-such-resource-anywhere",
            "/no-such-resource-anywhere",
        ),
        ("/api", "/"),
        ("/api/", "/"),
        ("/api?x=1", "/?x=1"),
    ] {
        let unknown = get_from(site(), target, AS_PAGE).await;
        let direct = get_from(api(), without, AS_PAGE).await;

        assert_eq!(unknown.status, StatusCode::NOT_FOUND, "{target}");
        assert_eq!(unknown.status, direct.status, "{target}");
        assert!(
            !unknown.text().contains("<div id=\"root\"></div>"),
            "{target}"
        );
    }

    // Something that only begins as the prefix does is not under it.
    let beside = get_from(site(), "/apiary", AS_PAGE).await;

    assert!(beside.text().contains("<div id=\"root\"></div>"));
}

// A record made under the prefix is the API's own answer, its address
// included: `/tasks/<key>`, as the API says it, which is the record's
// address under the prefix and its page's without.
#[tokio::test]
async fn a_change_sent_under_the_prefix_is_answered_as_the_api_answers_it() {
    // What that comes from, asked of a route of this test's own, so that it
    // is asked in a project with nothing to create as well: a route that
    // asks where a request was sent is told the address with the prefix
    // off, which is what it is told with no app in front.
    let asks = Router::new().route(
        "/where",
        get(|OriginalUri(sent_to): OriginalUri| async move { sent_to.to_string() }),
    );
    let through = get_from(
        whole(
            asks.clone(),
            Site {
                app: read(),
                ..Site::default()
            },
        ),
        "/api/where?page=2",
        &[],
    )
    .await;

    assert_eq!(through.status, StatusCode::OK);
    assert_eq!(through.text(), "/where?page=2");
    assert_eq!(
        get_from(asks, "/where?page=2", &[]).await.text(),
        "/where?page=2"
    );

    // And every resource that takes a create, created both ways. Each has
    // to be made: one that was refused would have no address to look at,
    // and this would have said nothing of it.
    for example in app::examples() {
        if !example.operations.contains(&"create") {
            continue;
        }

        let create = |target: String| {
            Request::builder()
                .method(Method::POST)
                .uri(target)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(example.create.to_string()))
                .expect("a request")
        };
        let direct = asked(api(), create(format!("/{}", example.resource))).await;
        let through = asked(site(), create(format!("/api/{}", example.resource))).await;

        assert_eq!(direct.status, StatusCode::CREATED, "{}", example.resource);
        assert_eq!(through.status, StatusCode::CREATED, "{}", example.resource);

        let at = through.header("location").expect("where the record is");

        assert!(at.starts_with(&format!("/{}/", example.resource)), "{at}");
        assert!(
            direct
                .header("location")
                .is_some_and(|alone| alone.starts_with(&format!("/{}/", example.resource))),
            "{:?}",
            direct.header("location")
        );
    }
}

// The prefix off: with no app, this program is the API alone, and nothing
// is under /api.
#[tokio::test]
async fn with_no_app_the_api_is_at_the_root_and_nothing_is_under_the_prefix() {
    assert_eq!(get_from(api(), "/health", &[]).await.status, StatusCode::OK);
    assert_eq!(
        get_from(api(), "/api/health", &[]).await.status,
        StatusCode::NOT_FOUND
    );
    // No page either: a path it has nothing at is 404, however it is asked.
    assert_eq!(
        get_from(api(), "/", AS_PAGE).await.status,
        StatusCode::NOT_FOUND
    );
}

/// How much is in flight, as a stop would find it now.
async fn in_flight(work: &Work) -> usize {
    work.ended(Duration::ZERO).await
}

// What is around the API stays around it under the prefix: a request that
// takes longer than it is given is answered 408 there, as it is with no app
// in front, and the work it asked for is counted there, for a stop to wait
// for, as long as it goes on.
#[tokio::test]
async fn the_time_a_request_is_given_and_the_count_of_work_still_cover_the_api_under_its_prefix() {
    let slow = Router::new().route(
        "/slow",
        get(|| async {
            tokio::time::sleep(Duration::from_secs(5)).await;

            "done"
        }),
    );
    let (api, work) = timeout::within(slow, Duration::from_millis(50));
    let site = web::in_front_of(
        api,
        Site {
            app: read(),
            ..Site::default()
        },
        &work,
    );

    assert_eq!(in_flight(&work).await, 0);

    let late = get_from(site.clone(), "/api/slow", &[]).await;

    assert_eq!(late.status, StatusCode::REQUEST_TIMEOUT);
    assert_eq!(late.header("connection"), Some("close"));
    // Answered, and not over: what was asked for is still being done, with
    // nobody waiting for it, and that is what the count is for.
    assert_eq!(in_flight(&work).await, 1);

    // The same path without the prefix is a page of the app's, made at once
    // whatever the API is doing. Read to its end, it leaves the count where
    // it was.
    assert_eq!(
        get_from(site, "/slow", AS_PAGE).await.status,
        StatusCode::OK
    );
    assert_eq!(in_flight(&work).await, 1);
}

/// The next piece of a body, as the HTTP library asks for one.
async fn piece_of(body: &mut Body) -> Option<Bytes> {
    std::future::poll_fn(|context| {
        http_body::Body::poll_frame(std::pin::Pin::new(&mut *body), context)
    })
    .await
    .map(|frame| {
        frame
            .expect("a body that does not fail")
            .into_data()
            .expect("bytes, and nothing else")
    })
}

// An answer that is a file, or the page, is work from the moment it is made
// until its last piece has been taken or it has been let go of, which is
// what a connection that has gone does with it. That count is what a stop
// waits for.
#[tokio::test]
async fn a_file_or_the_page_is_work_until_it_has_been_sent() {
    const LONG: usize = 100_000;

    let work = Work::default();
    let mut app = read();

    app.files.insert(
        "/assets/long-5e6f.txt".to_string(),
        BuiltFile {
            content_type: "text/plain; charset=utf-8",
            body: Bytes::from(
                (0..LONG)
                    .map(|at| b'a' + (at % 26) as u8)
                    .collect::<Vec<u8>>(),
            ),
            zipped: None,
            lasting: true,
        },
    );

    let whole = app.files["/assets/long-5e6f.txt"].body.clone();
    let site = web::in_front_of(
        api(),
        Site {
            app,
            ..Site::default()
        },
        &work,
    );
    let answered = |method: Method, target: &'static str, lines: &'static [(&str, &str)]| {
        let site = site.clone();

        async move {
            site.oneshot(request(method, target, lines))
                .await
                .expect("an answer")
        }
    };

    assert_eq!(in_flight(&work).await, 0);

    // A file, a piece at a time: counted while any of it is still to be
    // taken, in pieces small enough that what has been handed over and not
    // yet written is never much, and every byte of it in order.
    let file = answered(Method::GET, "/assets/long-5e6f.txt", &[]).await;

    assert_eq!(
        file.headers().get(header::CONTENT_LENGTH),
        Some(&LONG.into())
    );

    let mut body = file.into_body();
    let mut taken = Vec::new();

    while let Some(piece) = piece_of(&mut body).await {
        assert!(!piece.is_empty());
        assert!(piece.len() <= 8 * 1024, "a piece of {}", piece.len());
        assert_eq!(in_flight(&work).await, 1);
        taken.extend_from_slice(&piece);
    }

    assert_eq!(taken, whole);
    drop(body);
    assert_eq!(in_flight(&work).await, 0);

    // The page, and a file, let go of with nothing read: a client that hung
    // up.
    for (target, lines) in [("/tasks", AS_PAGE), ("/assets/app-1a2b.js", &[][..])] {
        let unread = answered(Method::GET, target, lines).await;

        assert_eq!(unread.status(), StatusCode::OK, "{target}");
        assert_eq!(in_flight(&work).await, 1, "{target}");
        drop(unread);
        assert_eq!(in_flight(&work).await, 0, "{target}");
    }

    // Two at once are two.
    let first = answered(Method::GET, "/tasks", AS_PAGE).await;
    let second = answered(Method::GET, "/assets/long-5e6f.txt", &[]).await;

    assert_eq!(in_flight(&work).await, 2);
    drop(first);
    assert_eq!(in_flight(&work).await, 1);
    drop(second);
    assert_eq!(in_flight(&work).await, 0);

    // And what has no body to send is not counted at all: an answer to a
    // `HEAD`, and a refusal, which is a line of text.
    for (method, target) in [
        (Method::HEAD, "/assets/long-5e6f.txt"),
        (Method::HEAD, "/tasks"),
        (Method::GET, "/assets/gone.js"),
        (Method::POST, "/tasks"),
    ] {
        let answer = answered(method.clone(), target, &[]).await;

        assert_eq!(in_flight(&work).await, 0, "{method} {target}");
        drop(answer);
    }
}

/// A file no connection on this machine holds whole between the two ends of
/// it: its reader has to read for all of it to be sent.
const BIG: usize = 48 * 1024 * 1024;

/// The whole site on a port of this machine, as `src/main.rs` serves it,
/// with one file in it that is `BIG`.
struct Listening {
    address: std::net::SocketAddr,
    work: Work,
    /// Tells it to stop.
    stop: Arc<Notify>,
    /// How much was still in flight when it had stopped.
    stopped: tokio::task::JoinHandle<usize>,
}

async fn listening(limit: Duration) -> Listening {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("a port of this machine");
    let address = listener.local_addr().expect("where it listens");
    let (api, work) = timeout::within(api(), limit);
    let mut app = read();

    app.files.insert(
        "/assets/big-7a8b.bin".to_string(),
        BuiltFile {
            content_type: "application/octet-stream",
            body: Bytes::from(vec![b'a'; BIG]),
            zipped: None,
            lasting: true,
        },
    );

    let site = web::in_front_of(
        api,
        Site {
            app,
            ..Site::default()
        },
        &work,
    );
    let stop = Arc::new(Notify::new());
    let told = Arc::clone(&stop);
    let counted = work.clone();
    let stopped = tokio::spawn(async move {
        listen::serve(listener, site, limit, &counted, async move {
            told.notified().await;
        })
        .await
    });

    Listening {
        address,
        work,
        stop,
        stopped,
    }
}

/// Asks for the big file and reads as far as the end of the answer's header
/// lines. Answers with the connection, how long the answer says its body is,
/// and how much of the body came with the lines.
async fn asked_for_the_big_file(address: std::net::SocketAddr) -> (TcpStream, usize, usize) {
    let mut connection = TcpStream::connect(address).await.expect("a connection");

    connection
        .write_all(b"GET /assets/big-7a8b.bin HTTP/1.1\r\nhost: localhost\r\n\r\n")
        .await
        .expect("a request sent");

    let mut read = Vec::new();
    let mut buffer = [0_u8; 4096];
    let ends = loop {
        if let Some(ends) = read.windows(4).position(|four| four == b"\r\n\r\n") {
            break ends + 4;
        }

        let more = connection.read(&mut buffer).await.expect("an answer");

        assert!(more > 0, "the connection closed before an answer");
        read.extend_from_slice(&buffer[..more]);
    };
    let lines = String::from_utf8_lossy(&read[..ends]).to_ascii_lowercase();
    let length = lines
        .lines()
        .find_map(|line| line.strip_prefix("content-length:"))
        .and_then(|length| length.trim().parse().ok())
        .expect("how long the body is");

    assert!(lines.starts_with("http/1.1 200 "), "{lines}");

    (connection, length, read.len() - ends)
}

/// Reads until so much has been read in all, or the connection ends, and
/// answers with how much has been.
async fn read_to(connection: &mut TcpStream, mut read: usize, until: usize) -> usize {
    let mut buffer = vec![0_u8; 64 * 1024];

    while read < until {
        match connection.read(&mut buffer).await {
            Ok(more) if more > 0 => {
                assert!(buffer[..more].iter().all(|byte| *byte == b'a'));
                read += more;
            }
            // Closed, tidily or not: either way that is all there is.
            _ => break,
        }
    }

    read
}

// The stop every rollout is. A browser half way through the app's script
// when this program is told to stop is sent the rest of it: the stop waits
// for it, as it waits for work the API is doing, for longer than the second
// that is all an answer nobody counted would have had, and is over as soon
// as the file has gone and not when a request's time is up.
#[tokio::test]
async fn a_stop_waits_for_a_file_that_is_still_being_read() {
    const LIMIT: Duration = Duration::from_secs(30);

    let site = listening(LIMIT).await;
    let (mut connection, length, came) = asked_for_the_big_file(site.address).await;

    assert_eq!(length, BIG);

    let read = read_to(&mut connection, came, 1024 * 1024).await;

    assert!(read < BIG / 2);
    assert_eq!(in_flight(&site.work).await, 1);

    site.stop.notify_one();

    let told = Instant::now();

    // Nothing read for twice as long as an answer nobody counted is given.
    tokio::time::sleep(listen::SETTLING * 2).await;
    assert!(!site.stopped.is_finished());
    assert_eq!(in_flight(&site.work).await, 1);

    // And then the rest, which is all there, to the byte.
    assert_eq!(read_to(&mut connection, read, BIG).await, BIG);

    let left = tokio::time::timeout(Duration::from_secs(10), site.stopped)
        .await
        .expect("a stop that ends once the file has been sent")
        .expect("a server that stopped and did not panic");

    assert_eq!(left, 0);
    assert!(told.elapsed() < LIMIT, "{:?}", told.elapsed());
}

// And the other side of it. A client that asks for a file and never reads it
// is waited for as long as a request is given, and no longer: then every
// connection left is closed, as it is, and what was being sent on it is let
// go of.
#[tokio::test]
async fn a_stop_gives_up_on_a_file_nobody_is_reading_when_a_requests_time_is_up() {
    const LIMIT: Duration = Duration::from_secs(3);

    let site = listening(LIMIT).await;
    let (mut connection, length, came) = asked_for_the_big_file(site.address).await;

    assert_eq!(length, BIG);
    assert_eq!(in_flight(&site.work).await, 1);

    site.stop.notify_one();

    let told = Instant::now();
    let left = tokio::time::timeout(
        LIMIT + listen::SETTLING + Duration::from_secs(10),
        site.stopped,
    )
    .await
    .expect("a stop that ends")
    .expect("a server that stopped and did not panic");
    let took = told.elapsed();

    // Waited for, for all of the time a request is given, and not let go
    // after the second every last answer has.
    assert!(took >= LIMIT, "{took:?}");
    assert!(
        took < LIMIT + listen::SETTLING + Duration::from_secs(5),
        "{took:?}"
    );
    // Nothing is left in flight: the connection was closed, and what was
    // being sent on it went with it.
    assert_eq!(left, 0);
    assert_eq!(in_flight(&site.work).await, 0);
    // What the client finds, when it does read, is less than the file.
    assert!(read_to(&mut connection, came, BIG).await < BIG);
}
