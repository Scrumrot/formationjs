// Where what `src/auth.rs` warns of goes: with the server's other warnings
// (`src/logging.rs`), read back here from what was written and not from
// standard error. What the warning says, word for word, is in
// `tests/auth.rs`.
//
// This is in a file of its own, which makes it a program of its own, on
// purpose. `tracing` remembers, for as long as a program runs, whether
// anybody was listening the first time a warning was given. A test here
// listens on its own thread and no other (`with_default`). In one program
// with tests that give the same warning with nobody listening, which
// `tests/auth.rs` has, the warning can be remembered as one nobody hears
// before the test that listens gets to it, and that test then reads nothing.
// Not on every run: only when the threads fall that way.
//
// So the rule for this file is that nothing in it runs the code that warns
// except inside a `with_default`. A test of where a warning went belongs
// here, and every other test in `tests/auth.rs`.

use aws_lc_rs::signature::Ed25519KeyPair;
use jsonwebtoken::jwk::Jwk;
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode, get_current_timestamp};
use serde_json::{Value, json};

use golden_app_axum_fullstack_oidc::app::{Caller, Identify};
use golden_app_axum_fullstack_oidc::auth::{
    Keys, Settings, identify_from, identify_with, unencrypted_warning,
};
use golden_app_axum_fullstack_oidc::logging::{self, Format, Kept};

const ISSUER: &str = "https://sso.example.test/realms/app";
const AUDIENCE: &str = "this-api";

/// A setting read by name out of the ones a process was started with.
fn among(pairs: &[(&str, &str)], name: &str) -> Option<String> {
    pairs
        .iter()
        .find(|(held, _)| *held == name)
        .map(|(_, value)| value.to_string())
}

// Once, as the server starts, and not at all where the setting is not in
// use.
#[test]
fn it_warns_where_the_servers_warnings_go_that_keys_are_fetched_unencrypted() {
    let said_starting_with = |address: &str, unencrypted: &str| {
        let kept = Kept::default();
        let started = tracing::subscriber::with_default(
            logging::subscriber(Format::Json, kept.clone()),
            || {
                identify_from(&|name| {
                    among(
                        &[
                            ("OIDC_ISSUER", ISSUER),
                            ("OIDC_AUDIENCE", AUDIENCE),
                            ("OIDC_JWKS_URL", address),
                            ("OIDC_JWKS_UNENCRYPTED", unencrypted),
                        ],
                        name,
                    )
                })
                .map(|way| way.is_some())
            },
        );

        assert_eq!(started, Ok(true));

        kept.text()
            .lines()
            .map(|line| serde_json::from_str(line).expect("a line of JSON"))
            .collect::<Vec<Value>>()
    };
    let warned = said_starting_with(
        "http://keycloak:8080/realms/app/protocol/openid-connect/certs",
        "keycloak:8080",
    );

    assert_eq!(warned.len(), 1);
    assert_eq!(warned[0]["level"], "WARN");
    assert_eq!(
        warned[0]["message"],
        json!(unencrypted_warning("keycloak:8080"))
    );
    assert!(said_starting_with("https://sso.example.test/certs", "").is_empty());
}

// Why a token the provider signed was refused: where the server's other
// warnings go, once for each reason, and never the token. Which tokens are
// refused, and what is said of each, is in `tests/auth.rs`.
#[test]
fn it_says_why_a_signed_token_was_refused_where_the_servers_warnings_go_and_never_the_token() {
    // A provider for this test: a key made here, and what it publishes.
    let signing = EncodingKey::from_ed_der(
        Ed25519KeyPair::generate()
            .and_then(|pair| pair.to_pkcs8v1())
            .expect("an Ed25519 key")
            .as_ref(),
    );
    let published =
        Jwk::from_encoding_key(&signing, Algorithm::EdDSA).expect("the public half of the key");
    // What an application is handed when alice signs in to it: an ID token,
    // for this service's own audience, which is the case nothing else stops.
    let token = encode(
        &Header::new(Algorithm::EdDSA),
        &json!({
            "iss": ISSUER,
            "aud": AUDIENCE,
            "sub": "alice",
            "exp": get_current_timestamp() + 300,
            "typ": "ID",
            "at_hash": "LDktKdoQak3Pk0cnXxCltA",
        }),
        &signing,
    )
    .expect("a signed token");
    let kept = Kept::default();
    let callers =
        tracing::subscriber::with_default(logging::subscriber(Format::Json, kept.clone()), || {
            let way = identify_with(Settings {
                issuer: ISSUER.to_string(),
                audience: AUDIENCE.to_string(),
                keys: Keys::held(vec![published]),
                roles_claim: Vec::new(),
                token_type: None,
                authorized_parties: None,
            });
            let bearing = |name: &str| {
                name.eq_ignore_ascii_case("authorization")
                    .then(|| format!("Bearer {token}"))
            };

            // On this thread, which is the one that is listening.
            tokio::runtime::Builder::new_current_thread()
                .build()
                .expect("a runtime")
                .block_on(async {
                    // Twice, and again by a copy, as each resource's routes
                    // hold one: they count together.
                    let first = way.identify(&bearing).await;
                    let again = way.identify(&bearing).await;
                    let copied = way.clone().identify(&bearing).await;

                    [first, again, copied].map(|caller| caller.expect("a caller"))
                })
        });

    assert_eq!(
        callers,
        [Caller::Anonymous, Caller::Anonymous, Caller::Anonymous]
    );

    let said = kept.text();
    let warned: Vec<Value> = said
        .lines()
        .map(|line| serde_json::from_str(line).expect("a line of JSON"))
        .collect();

    assert_eq!(warned.len(), 1, "{said}");
    assert_eq!(warned[0]["level"], "WARN");
    assert_eq!(
        warned[0]["message"],
        "A token the provider signed was refused: it says it is \"ID\" (the \"typ\" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check."
    );
    // Not the token, not any part of it, and not who it names.
    assert!(
        token.split('.').all(|part| !said.contains(part)) && !said.contains("alice"),
        "{said}"
    );
}
