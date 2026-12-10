// Where what `src/auth.rs` warns of goes: with the server's other warnings
// (`src/logging.rs`), read back here from what was written and not from
// standard error. What the warnings say, word for word, is in
// `tests/auth.rs`.
//
// These are in a file of their own, which makes them a program of their own,
// on purpose. `tracing` remembers, for as long as a program runs, whether
// anybody was listening the first time a warning was given. A test here
// listens on its own thread and no other (`with_default`, `set_default`). In
// one program with tests that give the same warning with nobody listening,
// which most of `tests/auth.rs` does, the warning can be remembered as one
// nobody hears before the test that listens gets to it, and that test then
// reads nothing. Not on every run: only when the threads fall that way.
//
// So the rule for this file is that nothing in it runs the code that warns
// except inside a `with_default` or under a `set_default`. A test of where a
// warning went belongs here, and every other test in `tests/auth.rs`.

use std::collections::HashMap;

use golden_app_axum_fullstack_client_certificate::app::{Caller, Identify};
use golden_app_axum_fullstack_client_certificate::auth::{
    ANY_ISSUER, Issuers, Settings, identify_from, identify_with, turned_away,
};
use golden_app_axum_fullstack_client_certificate::logging::{self, Format, Kept};

// A subject and two authorities as a proxy might name them, made up: the
// authority that issues to people, and one that issues to something else.
const JANE: &str = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
const PEOPLE: &str = "CN=TEST ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";
const EMAIL: &str = "CN=TEST EMAIL CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

/// Something read by name out of pairs: a request's headers as a server hands
/// them on, in any case, or the settings a process was started with.
fn among(pairs: &[(&str, &str)], name: &str) -> Option<String> {
    pairs
        .iter()
        .find(|(held, _)| held.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.to_string())
}

#[tokio::test]
async fn it_says_an_issuer_it_turned_away_where_the_servers_warnings_go_and_says_it_once() {
    let kept = Kept::default();
    // For this thread, until the test ends: the events of nothing else.
    let _said = tracing::subscriber::set_default(logging::subscriber(Format::Text, kept.clone()));
    let way = identify_with(Settings {
        subject_header: "ssl-client-subject-dn".to_string(),
        verified: None,
        issuers: Some(Issuers {
            header: "ssl-client-issuer-dn".to_string(),
            listed: vec![PEOPLE.to_string()],
        }),
        roles: HashMap::new(),
    });

    for _ in 0..3 {
        let caller = way
            .identify(&|name| {
                among(
                    &[
                        ("ssl-client-subject-dn", JANE),
                        ("ssl-client-issuer-dn", EMAIL),
                    ],
                    name,
                )
            })
            .await
            .expect("a caller: reading a header cannot fail");

        assert_eq!(caller, Caller::Anonymous);
    }

    let text = kept.text();

    assert_eq!(text.lines().count(), 1, "{text}");
    assert!(
        text.ends_with(&format!("Z  WARN {}\n", turned_away(EMAIL))),
        "{text}"
    );
}

#[test]
fn what_it_says_when_it_starts_goes_where_the_servers_warnings_go() {
    let kept = Kept::default();
    let started =
        tracing::subscriber::with_default(logging::subscriber(Format::Json, kept.clone()), || {
            identify_from(&|name| {
                among(
                    &[("CLIENT_CERT_SUBJECT_HEADER", "ssl-client-subject-dn")],
                    name,
                )
            })
            .map(|way| way.is_some())
        });
    let said: serde_json::Value =
        serde_json::from_str(kept.text().trim_end()).expect("one line of JSON");

    assert_eq!(started, Ok(true));
    assert_eq!(said["level"], "WARN");
    assert_eq!(said["message"], ANY_ISSUER);
}
