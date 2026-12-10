// What the app is told about signing in, where it is joined to what serves
// the app: `src/told.rs` says it, and `site_from` (`src/web.rs`) is what asks
// and what the page and its policy are then written from. What each setting
// comes to by itself is held beside the code, in `src/told.rs`.
//
// This is in a file of its own, which makes it a program of its own, on
// purpose, for the reason `tests/warnings.rs` gives: `tracing` remembers
// whether anybody was listening the first time a warning was given. So the
// rule for this file is that nothing in it calls `site_from` except inside a
// `with_default` (`started`, below, is the one place).

use std::path::PathBuf;

use serde_json::Value;

use golden_app_axum_single_oidc::logging::{self, Format, Kept};
use golden_app_axum_single_oidc::web::{Site, page_for, policy_for, site_from};

const ISSUER: &str = "https://sso.example.test:8443/realms/app";
const PAGE: &str = "<!doctype html><html><head><title>The app</title></head><body></body></html>";

/// A built app in a folder of this test's own, gone when the test is.
struct Built(PathBuf);

impl Built {
    fn new() -> Built {
        let folder = std::env::temp_dir().join(format!("told-test-{}", uuid::Uuid::new_v4()));

        std::fs::create_dir_all(&folder).expect("a folder to write a built app in");
        std::fs::write(folder.join("index.html"), PAGE).expect("the app's page");

        Built(folder)
    }
}

impl Drop for Built {
    fn drop(&mut self) {
        // Left where it is if the system will not let go of it yet.
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// The site a server started with these settings would serve, and every
/// warning it gave in finding out, as the server writes them.
fn started(pairs: &[(&str, &str)]) -> (Result<Option<Site>, String>, Vec<Value>) {
    let built = Built::new();
    let root = built.0.display().to_string();
    let kept = Kept::default();
    let site =
        tracing::subscriber::with_default(logging::subscriber(Format::Json, kept.clone()), || {
            site_from(&|name| match name {
                "WEB_ROOT" => Some(root.clone()),
                _ => pairs
                    .iter()
                    .find(|(held, _)| *held == name)
                    .map(|(_, value)| value.to_string()),
            })
        });
    let warned = kept
        .text()
        .lines()
        .map(|line| serde_json::from_str(line).expect("a line of JSON"))
        .collect();

    (site, warned)
}

#[test]
fn the_page_says_where_to_sign_in_and_its_policy_lets_the_app_reach_the_provider() {
    let (site, warned) = started(&[
        ("OIDC_ISSUER", ISSUER),
        ("OIDC_CLIENT_ID", "web"),
        ("WEB_CONNECT", "https://tokens.example.test"),
    ]);
    let site = site.expect("settings that can be read").expect("a site");

    assert_eq!(
        site.told,
        vec![
            ("oidc-issuer".to_string(), ISSUER.to_string()),
            ("oidc-client-id".to_string(), "web".to_string()),
        ]
    );
    // The provider's origin, and then what was listed beside it.
    assert_eq!(
        site.speaks_to,
        vec![
            "https://sso.example.test:8443".to_string(),
            "https://tokens.example.test".to_string(),
        ]
    );
    assert_eq!(warned, Vec::<Value>::new());

    // And what a browser is then sent: each under the name the app reads it
    // by (`web/src/web/session.ts`), and a policy with both places in the
    // one rule that says where requests may go.
    let page = page_for(PAGE, "a-number", &site.told);

    assert!(
        page.contains(&format!(
            r#"<meta name="oidc-issuer" content="{ISSUER}" />"#
        )),
        "{page}"
    );
    assert!(
        page.contains(r#"<meta name="oidc-client-id" content="web" />"#),
        "{page}"
    );
    assert!(!page.contains("oidc-scope"), "{page}");

    let policy = policy_for("a-number", &site.speaks_to);

    assert!(
        policy.split("; ").any(|rule| rule
            == "connect-src 'self' https://sso.example.test:8443 https://tokens.example.test"),
        "{policy}"
    );
}

#[test]
fn a_missing_client_name_is_warned_of_once_and_the_site_is_served() {
    let (site, warned) = started(&[("OIDC_ISSUER", ISSUER)]);
    let site = site.expect("settings that can be read").expect("a site");

    assert_eq!(
        site.told,
        vec![("oidc-issuer".to_string(), ISSUER.to_string())]
    );
    assert_eq!(warned.len(), 1, "{warned:?}");
    assert_eq!(warned[0]["level"], "WARN");
    assert!(
        warned[0]["message"]
            .as_str()
            .is_some_and(|message| message.starts_with("OIDC_CLIENT_ID is not set: ")),
        "{warned:?}"
    );
}

// With every other line there is to say, as a start that is refused says
// them: the one about the provider beside the one about `WEB_CONNECT`.
#[test]
fn a_provider_no_policy_can_name_stops_the_start_with_every_other_refusal() {
    let (site, warned) = started(&[
        (
            "OIDC_ISSUER",
            "https://sso.example.test;script-src/realms/app",
        ),
        ("OIDC_CLIENT_ID", "web"),
        ("WEB_CONNECT", "*"),
    ]);
    let refused = site.expect_err("a start that is refused");
    let lines: Vec<&str> = refused.lines().collect();

    assert_eq!(lines.len(), 2, "{refused}");
    assert!(
        lines[0].starts_with(
            r#"OIDC_ISSUER is "https://sso.example.test;script-src/realms/app". The app signs in there"#
        ),
        "{refused}"
    );
    assert!(
        lines[1].starts_with(r#"WEB_CONNECT lists "*"."#),
        "{refused}"
    );
    // Nothing is warned of a site that is not served.
    assert_eq!(warned, Vec::<Value>::new());
}

// The API alone tells no app anything: no page, so no policy to name the
// provider in, and nothing to warn of.
#[test]
fn with_no_app_to_serve_nothing_is_asked_of_where_the_provider_is() {
    let kept = Kept::default();
    let site =
        tracing::subscriber::with_default(logging::subscriber(Format::Json, kept.clone()), || {
            site_from(&|name| match name {
                "OIDC_ISSUER" => Some("https://[::1]:8443/realms/app".to_string()),
                _ => None,
            })
        });

    assert_eq!(site, Ok(None));
    assert_eq!(kept.text(), "");
}
