// What this service believes about who is calling, checked with keys made
// here: a provider of its own for the length of a test. Every case signs a
// real token and hands it to the same code the server uses, so what is tested
// is the checking itself and not a stand-in for it.
//
// Most cases hand the checker its keys directly, with no network in them.
// The ones at the end publish the keys at an address on this machine, and
// are about the fetching: that it happens, how often, and what a provider
// that cannot be asked is answered as.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use aws_lc_rs::encoding::{AsDer, Pkcs8V1Der};
use aws_lc_rs::rsa::{KeyPair, KeySize};
use aws_lc_rs::signature::{ECDSA_P256_SHA256_FIXED_SIGNING, EcdsaKeyPair, Ed25519KeyPair};
use axum::Router;
use axum::http::{StatusCode, header};
use axum::routing::get;
use jsonwebtoken::jwk::{Jwk, JwkSet};
use jsonwebtoken::{Algorithm, EncodingKey, Header, crypto, encode, get_current_timestamp};
use serde_json::{Map, Value, json};

use golden_app_axum_fullstack_oidc::app::{Caller, Identify, IdentifyError};
use golden_app_axum_fullstack_oidc::auth::{
    Keys, REFUSALS_SHOWN, Refused, Settings, TokenType, identify_from, identify_with, keys_in,
    no_more_refusals, presented, unencrypted_warning,
};

const ISSUER: &str = "https://sso.example.test/realms/app";
const AUDIENCE: &str = "this-api";
const KEY_ID: &str = "test-key";

/// A provider for one test: the key it signs with, and the one it publishes.
struct Provider {
    algorithm: Algorithm,
    signing: EncodingKey,
    published: Jwk,
}

/// A provider that signs the way most do, with an RSA key.
fn provider() -> Provider {
    provider_signing(Algorithm::RS256)
}

/// A provider with a new key of the kind a signature takes. The keys are
/// made here, each time: no private key is kept beside the tests.
fn provider_signing(algorithm: Algorithm) -> Provider {
    let signing = match algorithm {
        Algorithm::ES256 => EncodingKey::from_ec_der(
            EcdsaKeyPair::generate(&ECDSA_P256_SHA256_FIXED_SIGNING)
                .and_then(|pair| pair.to_pkcs8v1())
                .expect("an elliptic curve key")
                .as_ref(),
        ),
        Algorithm::EdDSA => EncodingKey::from_ed_der(
            Ed25519KeyPair::generate()
                .and_then(|pair| pair.to_pkcs8v1())
                .expect("an Ed25519 key")
                .as_ref(),
        ),
        _ => EncodingKey::from_rsa_der(rsa_key_in(
            AsDer::<Pkcs8V1Der>::as_der(&KeyPair::generate(KeySize::Rsa2048).expect("an RSA key"))
                .expect("the RSA key, written out")
                .as_ref(),
        )),
    };
    let mut published =
        Jwk::from_encoding_key(&signing, algorithm).expect("the public half of the key");

    published.common.key_id = Some(KEY_ID.to_string());

    Provider {
        algorithm,
        signing,
        published,
    }
}

/// The RSA key inside the wrapping one is written out in. What makes keys
/// here writes PKCS#8, which is an RSA key (PKCS#1) with a label in front
/// saying that it is one, and what signs tokens reads the key bare. For a
/// 2048-bit key the label is 26 bytes: the last four of them say that what
/// follows is the key, and how long it is.
fn rsa_key_in(wrapped: &[u8]) -> &[u8] {
    assert_eq!(wrapped[22..24], [0x04, 0x82], "not where the key begins");

    &wrapped[26..]
}

/// What a token says when nothing is wrong with it, with some of it replaced.
/// A `null` takes a claim out.
fn claims(replaced: Value) -> Value {
    let now = get_current_timestamp();
    let mut said = json!({
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": "alice",
        "iat": now,
        "exp": now + 300,
    });

    if let (Some(said), Some(replaced)) = (said.as_object_mut(), replaced.as_object()) {
        for (name, value) in replaced {
            if value.is_null() {
                said.remove(name);
            } else {
                said.insert(name.clone(), value.clone());
            }
        }
    }

    said
}

impl Provider {
    /// A token signed as this provider signs, saying this.
    fn sign(&self, said: Value) -> String {
        self.sign_as(Some("JWT"), said)
    }

    /// The same, with a header that says the token is this kind of token
    /// (`typ`), or says nothing of what it is.
    fn sign_as(&self, kind: Option<&str>, said: Value) -> String {
        let mut head = Header::new(self.algorithm);

        head.kid = Some(KEY_ID.to_string());
        head.typ = kind.map(str::to_string);

        encode(&head, &said, &self.signing).expect("a signed token")
    }

    /// A token with a header written out by hand, signed as this provider
    /// signs: for a header the library that makes tokens here will not write.
    fn sign_under(&self, head: Value, said: Value) -> String {
        let message = format!(
            "{}.{}",
            base64url(head.to_string().as_bytes()),
            base64url(said.to_string().as_bytes())
        );
        let signature =
            crypto::sign(message.as_bytes(), &self.signing, self.algorithm).expect("a signature");

        format!("{message}.{signature}")
    }

    /// A token with nothing wrong with it.
    fn token(&self) -> String {
        self.sign(claims(json!({})))
    }

    fn keys(&self) -> Keys {
        Keys::held(vec![self.published.clone()])
    }
}

fn settings(keys: Keys, roles_claim: &[&str]) -> Settings {
    Settings {
        issuer: ISSUER.to_string(),
        audience: AUDIENCE.to_string(),
        keys,
        roles_claim: roles_claim.iter().map(|name| name.to_string()).collect(),
        token_type: None,
        authorized_parties: None,
    }
}

/// Who a request with this `Authorization` header is taken to be, or why
/// that could not be found out.
async fn asked(
    keys: Keys,
    authorization: Option<&str>,
    roles_claim: &[&str],
) -> Result<Caller, IdentifyError> {
    identify_with(settings(keys, roles_claim))
        .identify(&|name| {
            name.eq_ignore_ascii_case("authorization")
                .then(|| authorization.map(str::to_string))
                .flatten()
        })
        .await
}

/// Who a request with this token is taken to be, by a service holding these
/// keys. The roles are read where a service that is told nothing reads them:
/// this service's own, under its audience.
async fn caller_of(keys: Keys, token: &str) -> Caller {
    asked(
        keys,
        Some(&format!("Bearer {token}")),
        &["resource_access", AUDIENCE, "roles"],
    )
    .await
    .expect("a caller: keys in hand cannot fail to be had")
}

fn identified(subject: &str, roles: &[&str]) -> Caller {
    Caller::Identified {
        subject: subject.to_string(),
        roles: roles.iter().map(|role| role.to_string()).collect(),
        issuer: None,
    }
}

/// Bytes as a token spells them: base64 with `-` and `_`, and no padding.
fn base64url(bytes: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

    bytes
        .chunks(3)
        .flat_map(|chunk| {
            let held = chunk.iter().enumerate().fold(0u32, |held, (index, byte)| {
                held | (u32::from(*byte) << (16 - 8 * index))
            });

            (0..=chunk.len())
                .map(move |index| LETTERS[(held >> (18 - 6 * index)) as usize & 63] as char)
        })
        .collect()
}

#[tokio::test]
async fn it_is_whoever_a_token_the_provider_signed_says_with_the_roles_it_lists() {
    let provider = provider();
    let token = provider.sign(claims(
        json!({ "resource_access": { AUDIENCE: { "roles": ["maintainer", "viewer"] } } }),
    ));

    assert_eq!(
        caller_of(provider.keys(), &token).await,
        identified("alice", &["maintainer", "viewer"])
    );
}

#[tokio::test]
async fn it_is_someone_with_no_roles_when_the_token_lists_none_where_they_are_looked_for() {
    let provider = provider();

    assert_eq!(
        caller_of(provider.keys(), &provider.token()).await,
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_reads_roles_from_wherever_it_is_told_they_are_a_list_or_names_with_spaces_between() {
    let provider = provider();
    let token = provider.sign(claims(
        json!({ "groups": ["a", "b", 3], "scope": "read  write" }),
    ));
    let bearing = format!("Bearer {token}");

    assert_eq!(
        asked(provider.keys(), Some(&bearing), &["groups"])
            .await
            .expect("a caller"),
        identified("alice", &["a", "b"])
    );
    assert_eq!(
        asked(provider.keys(), Some(&bearing), &["scope"])
            .await
            .expect("a caller"),
        identified("alice", &["read", "write"])
    );
    // Nowhere to look, and somewhere that is not there: no roles, and still somebody.
    assert_eq!(
        asked(provider.keys(), Some(&bearing), &[])
            .await
            .expect("a caller"),
        identified("alice", &[])
    );
    assert_eq!(
        asked(provider.keys(), Some(&bearing), &["scope", "deeper"])
            .await
            .expect("a caller"),
        identified("alice", &[])
    );
    // Names that every object answers to in the TypeScript output's language,
    // though nobody wrote them in the token. They are nothing there too: only
    // what the token itself holds is gone down by.
    for path in [
        &["constructor", "name"][..],
        &["__proto__"],
        &["toString", "name"],
        &["groups", "length"],
    ] {
        assert_eq!(
            asked(provider.keys(), Some(&bearing), path)
                .await
                .expect("a caller"),
            identified("alice", &[]),
            "{path:?}"
        );
    }
}

#[tokio::test]
async fn it_is_nobody_with_no_token_and_with_a_header_that_is_not_a_bearer_token() {
    let provider = provider();
    let token = provider.token();

    for authorization in [
        None,
        Some(""),
        Some("Basic YWxpY2U6c2VjcmV0"),
        Some(token.as_str()),
        Some("Bearer"),
        Some("Bearer not-a-token"),
        Some("Bearer a.b.c"),
    ] {
        assert_eq!(
            asked(provider.keys(), authorization, &[])
                .await
                .expect("a caller"),
            Caller::Anonymous,
            "{authorization:?}"
        );
    }

    // However the word is written, and with more than one space after it.
    assert_eq!(
        asked(provider.keys(), Some(&format!("bearer   {token}")), &[])
            .await
            .expect("a caller"),
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_has_expired_or_is_not_yet_good() {
    let provider = provider();
    let now = get_current_timestamp();

    assert_eq!(
        caller_of(
            provider.keys(),
            &provider.sign(claims(json!({ "exp": now - 60 })))
        )
        .await,
        Caller::Anonymous
    );
    assert_eq!(
        caller_of(
            provider.keys(),
            &provider.sign(claims(json!({ "nbf": now + 60 })))
        )
        .await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_does_not_say_when_it_expires() {
    let provider = provider();

    // Signed by the provider, for this service, and good for ever: refused.
    assert_eq!(
        caller_of(
            provider.keys(),
            &provider.sign(claims(json!({ "exp": null })))
        )
        .await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_was_issued_for_another_service_or_by_another_provider() {
    let provider = provider();

    for replaced in [
        json!({ "aud": "another-api" }),
        json!({ "iss": "https://elsewhere.example.test" }),
        // A token that does not say is not one that passes for want of saying.
        json!({ "aud": null }),
        json!({ "iss": null }),
    ] {
        assert_eq!(
            caller_of(provider.keys(), &provider.sign(claims(replaced.clone()))).await,
            Caller::Anonymous,
            "{replaced}"
        );
    }

    // Meant for several, this service among them: that is for this service.
    assert_eq!(
        caller_of(
            provider.keys(),
            &provider.sign(claims(json!({ "aud": ["another-api", AUDIENCE] })))
        )
        .await,
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_was_signed_with_a_key_the_provider_does_not_publish() {
    let trusted = provider();
    let impostor = provider();

    // The impostor's key goes by the same name as the provider's.
    assert_eq!(
        caller_of(trusted.keys(), &impostor.token()).await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_has_been_changed_since_it_was_signed() {
    let provider = provider();
    let token = provider.token();
    let parts: Vec<&str> = token.split('.').collect();
    // The same token with what it says replaced: another name, and every role asked for.
    let forged = base64url(
        claims(json!({ "sub": "mallory", "realm_access": { "roles": ["maintainer"] } }))
            .to_string()
            .as_bytes(),
    );

    assert_eq!(
        caller_of(
            provider.keys(),
            &format!("{}.{forged}.{}", parts[0], parts[2])
        )
        .await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_is_signed_with_nothing_at_all() {
    let provider = provider();
    let unsigned = format!(
        "{}.{}.",
        base64url(
            json!({ "alg": "none", "kid": KEY_ID })
                .to_string()
                .as_bytes()
        ),
        base64url(claims(json!({ "sub": "mallory" })).to_string().as_bytes())
    );

    assert_eq!(
        caller_of(provider.keys(), &unsigned).await,
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_is_signed_with_what_the_provider_publishes() {
    let provider = provider();
    // The shared-secret family, with the published key as the secret: every
    // caller has that key, so a service that took it would take anybody.
    let secret = serde_json::to_vec(&provider.published).expect("the published key, written out");
    let mut head = Header::new(Algorithm::HS256);

    head.kid = Some(KEY_ID.to_string());

    let token = encode(
        &head,
        &claims(json!({ "sub": "mallory" })),
        &EncodingKey::from_secret(&secret).expect("a secret"),
    )
    .expect("a token signed with a secret");

    assert_eq!(caller_of(provider.keys(), &token).await, Caller::Anonymous);
}

#[tokio::test]
async fn it_is_nobody_when_the_token_claims_a_signature_its_key_is_not_for() {
    let rsa = provider();
    let curve = provider_signing(Algorithm::ES256);

    // Signed with a curve's key, and checked by a service whose provider
    // publishes an RSA key under the same name: nobody, and not a failure.
    assert_eq!(
        asked(rsa.keys(), Some(&format!("Bearer {}", curve.token())), &[])
            .await
            .expect("a caller, and not a failure"),
        Caller::Anonymous
    );
}

#[tokio::test]
async fn it_is_nobody_when_the_token_names_nobody() {
    let provider = provider();

    for replaced in [
        json!({ "sub": null }),
        json!({ "sub": "" }),
        json!({ "sub": 7 }),
    ] {
        assert_eq!(
            caller_of(provider.keys(), &provider.sign(claims(replaced.clone()))).await,
            Caller::Anonymous,
            "{replaced}"
        );
    }
}

#[tokio::test]
async fn it_believes_each_kind_of_signature_it_says_it_accepts() {
    for algorithm in [
        Algorithm::RS256,
        Algorithm::PS256,
        Algorithm::ES256,
        Algorithm::EdDSA,
    ] {
        let provider = provider_signing(algorithm);

        assert_eq!(
            caller_of(provider.keys(), &provider.token()).await,
            identified("alice", &[]),
            "{algorithm:?}"
        );
    }
}

#[tokio::test]
async fn it_goes_by_the_one_key_a_token_names_and_by_none_when_several_fit() {
    let first = provider();
    let second = provider();
    let mut other = second.published.clone();

    other.common.key_id = Some("another-key".to_string());

    // Two keys, each with its own name: the token says which.
    assert_eq!(
        caller_of(
            Keys::held(vec![other.clone(), first.published.clone()]),
            &first.token()
        )
        .await,
        identified("alice", &[])
    );

    // A token that names no key, where two would fit: checked against neither.
    let unnamed = encode(
        &Header::new(Algorithm::RS256),
        &claims(json!({})),
        &first.signing,
    )
    .expect("a signed token");

    assert_eq!(
        caller_of(Keys::held(vec![other, first.published.clone()]), &unnamed).await,
        Caller::Anonymous
    );
    // And where one does, that one.
    assert_eq!(
        caller_of(first.keys(), &unnamed).await,
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_reads_the_keys_it_can_out_of_what_a_provider_publishes() {
    let provider = provider();
    let mut published = serde_json::to_value(&provider.published).expect("a key as JSON");

    published["use"] = json!("sig");

    // As Keycloak publishes: a key for encryption beside the one that signs.
    // And a kind of key nobody had heard of when this was written.
    let mut encrypting = published.clone();

    encrypting["use"] = json!("enc");
    encrypting["alg"] = json!("RSA-OAEP");

    let keys = keys_in(
        &json!({
            "keys": [
                encrypting,
                { "kty": "AKP", "alg": "ML-DSA-65", "kid": "later", "pub": "AAAA" },
                "not a key",
                published,
            ]
        })
        .to_string(),
    )
    .expect("the keys that can be read");

    assert_eq!(
        caller_of(Keys::held(keys), &provider.token()).await,
        identified("alice", &[])
    );
    assert!(keys_in("<html>Sign in</html>").is_err());
    assert!(keys_in("{\"keys\": 3}").is_err());
}

// A key may say what it is for by the operations it lists and not by `use`.
// One that does not list `verify` checks no signature, whatever signed the
// token: the TypeScript output refuses it too.
#[tokio::test]
async fn it_checks_no_token_against_a_key_that_lists_what_it_may_do_and_not_verifying() {
    let provider = provider();
    let published = serde_json::to_value(&provider.published).expect("a key as JSON");
    let with = |operations: serde_json::Value| {
        let mut key = published.clone();

        key["key_ops"] = operations;
        keys_in(&json!({ "keys": [key] }).to_string()).expect("the keys that can be read")
    };

    assert_eq!(
        caller_of(Keys::held(with(json!(["encrypt"]))), &provider.token()).await,
        Caller::Anonymous
    );
    assert_eq!(
        caller_of(
            Keys::held(with(json!(["wrapKey", "encrypt"]))),
            &provider.token()
        )
        .await,
        Caller::Anonymous
    );
    assert_eq!(
        caller_of(Keys::held(with(json!(["verify"]))), &provider.token()).await,
        identified("alice", &[])
    );
    assert_eq!(
        caller_of(
            Keys::held(with(json!(["sign", "verify"]))),
            &provider.token()
        )
        .await,
        identified("alice", &[])
    );
}

// ---- A token for something else ------------------------------------------------
//
// The provider signs more than one kind of token with the same keys. The one
// an application is handed when somebody signs in to it (an ID token) is for
// that application, and is not permission to call anything. Each mark of one
// that `src/auth.rs` knows refuses it, and the caller is answered as with any
// token that will not do. The same table is in the TypeScript output's tests
// (`test/auth.test.ts`), with the same sentences.

const REFUSED: &str = "A token the provider signed was refused: ";
const ASKED_OF_TYPE: &str = "OIDC_TOKEN_TYPE takes only one that says at+jwt there (or application/at+jwt), as an access token does where the provider follows RFC 9068.";
const ISSUED_TO_NOBODY: &str = "it does not say which client it was issued to (no \"azp\" and no \"client_id\"), and OIDC_AUTHORIZED_PARTIES takes only a token issued to one of the clients it lists.";
const BOUND_TO_A_KEY: &str = "it carries \"cnf\", which binds a token to a key: it is good only with a proof that whoever sends it has that key (a DPoP proof, or the certificate the connection was made with). This service checks no such proof, and does not take a token that needs one as if it needed none.";

fn not_this_kind(said: &str) -> String {
    format!(
        "{REFUSED}its header says it is {said} (\"typ\"), and this service is called with a token that says JWT or at+jwt there (with application/ before it or without), or says nothing. Any other kind is a token for something else."
    )
}

fn not_bearer(said: &str) -> String {
    format!(
        "{REFUSED}it says it is {said} (the \"typ\" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check."
    )
}

fn not_for_access(said: &str) -> String {
    format!(
        "{REFUSED}it says it is for {said} (its \"token_use\"), and this service is called with a token that says access there, or says nothing. Amazon Cognito says id there for an ID token, and marks one in no other way."
    )
}

fn an_id_tokens(claim: &str) -> String {
    format!(
        "{REFUSED}it carries {claim}, which OpenID Connect puts in an ID token and in nothing else. An ID token tells an application who signed in to it, and is not what a service is called with."
    )
}

fn not_among(said: &str, claim: &str) -> String {
    format!(
        "{REFUSED}it was issued to {said} (its \"{claim}\"), which is not among OIDC_AUTHORIZED_PARTIES."
    )
}

/// What a token says, as the checker is handed it once the token has held.
fn saying(said: Value) -> Map<String, Value> {
    claims(said)
        .as_object()
        .cloned()
        .expect("claims are an object")
}

/// Whether a header that says this and claims that say that are taken, by a
/// service told nothing more.
fn told_nothing(kind: Option<&str>, said: Value) -> Result<(), String> {
    presented(kind, &saying(said), None, None)
}

/// The clients a service is told to take tokens of.
fn listed() -> Vec<String> {
    vec!["web-app".to_string(), "cli".to_string()]
}

/// Who a token is taken to be from, by a service with these settings beside
/// the keys.
async fn taken(
    provider: &Provider,
    token: &str,
    token_type: Option<TokenType>,
    authorized_parties: Option<Vec<String>>,
) -> Caller {
    identify_with(Settings {
        token_type,
        authorized_parties,
        ..settings(provider.keys(), &[])
    })
    .identify(&|name| {
        name.eq_ignore_ascii_case("authorization")
            .then(|| format!("Bearer {token}"))
    })
    .await
    .expect("a caller: keys in hand cannot fail to be had")
}

#[test]
fn it_takes_a_token_whose_header_says_it_is_a_jwt_or_an_access_token_or_says_nothing() {
    for kind in [
        Some("JWT"),
        Some("jwt"),
        Some("Jwt"),
        Some("at+jwt"),
        Some("AT+JWT"),
        Some("application/at+jwt"),
        Some("Application/AT+jwt"),
        // The same type as `JWT`, written whole: a `typ` may leave
        // `application/` off, and one with it there says no more (RFC 7515,
        // section 4.1.9).
        Some("application/jwt"),
        Some("APPLICATION/JWT"),
        // Which is most of them.
        None,
    ] {
        assert_eq!(told_nothing(kind, json!({})), Ok(()), "{kind:?}");
    }
}

#[test]
fn it_refuses_a_token_whose_header_says_it_is_another_kind_and_says_why() {
    for kind in [
        "logout+jwt",
        "dpop+jwt",
        "id_token+jwt",
        "application/logout+jwt",
        // One `application/` is what a `typ` may leave off, and not two.
        "application/application/jwt",
        "application/",
        "text/jwt",
        "JWS",
        "at+jwt ",
        "",
    ] {
        assert_eq!(
            told_nothing(Some(kind), json!({})),
            Err(not_this_kind(&format!("\"{kind}\""))),
            "{kind:?}"
        );
    }
}

// What a refusal shows of what a token said: on one line, in the characters
// a keyboard has, and no more than 64 of them. The same table, with the same
// lines expected, is in the TypeScript output's tests.
#[test]
fn it_shows_what_a_token_said_on_one_line_in_plain_characters_and_no_more_than_64_of_them() {
    let long = "a".repeat(64);

    for (said, shown) in [
        ("id+jwt".to_string(), "\"id+jwt\"".to_string()),
        // A quote and a backslash, so that where the text ends cannot be forged.
        ("a\"b\\c".to_string(), "\"a\\\"b\\\\c\"".to_string()),
        // Every way there is to end a line, and to turn the writing round.
        (
            "one\ntwo\rthree\tfour".to_string(),
            "\"one\\u000atwo\\u000dthree\\u0009four\"".to_string(),
        ),
        (
            "\u{85}\u{2028}\u{2029}\u{202e}\u{7f}\u{9b}\u{1b}[2J".to_string(),
            "\"\\u0085\\u2028\\u2029\\u202e\\u007f\\u009b\\u001b[2J\"".to_string(),
        ),
        // A letter that is not one of the 95, and a character that takes two.
        (
            "caf\u{e9} \u{1f600}".to_string(),
            "\"caf\\u00e9 \\ud83d\\ude00\"".to_string(),
        ),
        // Exactly as many as are shown, and one more.
        (long.clone(), format!("\"{long}\"")),
        (
            format!("{long}b"),
            format!("\"{long}\" (and 1 more character)"),
        ),
        // A character that takes two, at the cut: the last one shown, whole.
        (
            format!("{}\u{1f600}tail", "a".repeat(63)),
            format!(
                "\"{}\\ud83d\\ude00\" (and 4 more characters)",
                "a".repeat(63)
            ),
        ),
        // And the first one left out, whole: it is one character more.
        (
            format!("{long}\u{1f600}"),
            format!("\"{long}\" (and 1 more character)"),
        ),
        (
            "x".repeat(300),
            format!("\"{}\" (and 236 more characters)", "x".repeat(64)),
        ),
    ] {
        let why = told_nothing(Some(&said), json!({})).expect_err("a refusal");

        assert_eq!(why, not_this_kind(&shown), "{said:?}");
        // Whatever it said, the line is one line of plain characters.
        assert!(
            why.chars()
                .all(|character| (' '..='~').contains(&character)),
            "{said:?}"
        );
    }
}

#[test]
fn it_takes_a_token_that_says_it_is_bearer_among_its_claims_and_refuses_any_other_word() {
    assert_eq!(told_nothing(None, json!({ "typ": "Bearer" })), Ok(()));

    for (said, shown) in [
        (json!("ID"), "\"ID\""),
        (json!("Refresh"), "\"Refresh\""),
        (json!("Offline"), "\"Offline\""),
        // Good only with a proof of possession, which nothing here checks.
        (json!("DPoP"), "\"DPoP\""),
        // The provider's spelling, and no other.
        (json!("bearer"), "\"bearer\""),
        (json!(""), "\"\""),
        (json!(7), "something that is not text"),
    ] {
        assert_eq!(
            told_nothing(None, json!({ "typ": said })),
            Err(not_bearer(shown)),
            "{said}"
        );
    }

    // There and holding nothing: `claims` takes a `null` for a claim to leave
    // out, so this one is written here.
    let mut nothing = saying(json!({}));

    nothing.insert("typ".to_string(), Value::Null);

    assert_eq!(
        presented(None, &nothing, None, None),
        Err(not_bearer("something that is not text"))
    );
}

#[test]
fn it_refuses_a_token_that_carries_what_only_an_id_token_does() {
    for claim in ["at_hash", "c_hash"] {
        assert_eq!(
            told_nothing(None, json!({ claim: "LDktKdoQak3Pk0cnXxCltA" })),
            Err(an_id_tokens(claim)),
            "{claim}"
        );

        // There at all is the mark, whatever it holds.
        let mut nothing = saying(json!({}));

        nothing.insert(claim.to_string(), Value::Null);

        assert_eq!(
            presented(None, &nothing, None, None),
            Err(an_id_tokens(claim)),
            "{claim}"
        );
    }
}

// Amazon Cognito's ID token says what it is in one place, and nowhere else.
#[test]
fn it_takes_a_token_that_says_it_is_for_access_and_refuses_any_other_use() {
    assert_eq!(told_nothing(None, json!({ "token_use": "access" })), Ok(()));

    for (said, shown) in [
        (json!("id"), "\"id\""),
        // The provider's spelling, and no other.
        (json!("Access"), "\"Access\""),
        (json!("access "), "\"access \""),
        (json!(""), "\"\""),
        (json!(7), "something that is not text"),
        (json!(["access"]), "something that is not text"),
    ] {
        assert_eq!(
            told_nothing(None, json!({ "token_use": said })),
            Err(not_for_access(shown)),
            "{said}"
        );
    }

    // There and holding nothing: see the same case of `typ`.
    let mut nothing = saying(json!({}));

    nothing.insert("token_use".to_string(), Value::Null);

    assert_eq!(
        presented(None, &nothing, None, None),
        Err(not_for_access("something that is not text"))
    );
}

// A token bound to a key is good only with a proof nothing here checks.
#[test]
fn it_refuses_a_token_that_is_bound_to_a_key_whatever_binds_it() {
    for bound in [
        // To the key a DPoP proof is signed with (RFC 9449).
        json!({ "jkt": "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" }),
        // To the certificate the connection was made with (RFC 8705).
        json!({ "x5t#S256": "bwcK0esc3ACC3DB2Y5_lESsXE8o9ltc05O89jdN-dg2" }),
        json!({}),
        json!("anything"),
    ] {
        assert_eq!(
            told_nothing(None, json!({ "cnf": bound })),
            Err(format!("{REFUSED}{BOUND_TO_A_KEY}")),
            "{bound}"
        );
    }

    // There at all is the mark, whatever it holds.
    let mut nothing = saying(json!({}));

    nothing.insert("cnf".to_string(), Value::Null);

    assert_eq!(
        presented(None, &nothing, None, None),
        Err(format!("{REFUSED}{BOUND_TO_A_KEY}"))
    );
}

// An ID token as Keycloak signs one: more than one mark at once. It is
// refused for the first, in the order the TypeScript output looks for them
// too.
#[test]
fn it_gives_the_first_reason_there_is_for_an_id_token_as_a_provider_signs_one() {
    let signed_in = json!({ "typ": "ID", "azp": "web-app", "at_hash": "LDktKdoQak3Pk0cnXxCltA" });

    assert_eq!(
        told_nothing(Some("JWT"), signed_in.clone()),
        Err(not_bearer("\"ID\""))
    );
    assert_eq!(
        told_nothing(Some("id+jwt"), signed_in),
        Err(not_this_kind("\"id+jwt\""))
    );

    // The marks among the claims, each before the next: what the token says
    // it is, what it says it is for, what only an ID token carries, and then
    // what binds it to a key.
    let every = json!({ "typ": "ID", "token_use": "id", "at_hash": "x", "cnf": {} });
    let without = |names: &[&str]| {
        let mut said = saying(every.clone());

        for name in names {
            said.remove(*name);
        }

        presented(None, &said, None, Some(&listed()))
    };

    assert_eq!(without(&[]), Err(not_bearer("\"ID\"")));
    assert_eq!(without(&["typ"]), Err(not_for_access("\"id\"")));
    assert_eq!(without(&["typ", "token_use"]), Err(an_id_tokens("at_hash")));
    assert_eq!(
        without(&["typ", "token_use", "at_hash"]),
        Err(format!("{REFUSED}{BOUND_TO_A_KEY}"))
    );
    // And only then whose it is.
    assert_eq!(
        without(&["typ", "token_use", "at_hash", "cnf"]),
        Err(format!("{REFUSED}{ISSUED_TO_NOBODY}"))
    );
}

#[test]
fn it_takes_only_what_says_it_is_an_access_token_when_told_to() {
    let strict = |kind: Option<&str>, said: Value| {
        presented(kind, &saying(said), Some(TokenType::AtJwt), None)
    };

    for kind in ["at+jwt", "AT+JWT", "application/at+jwt"] {
        assert_eq!(strict(Some(kind), json!({})), Ok(()), "{kind}");
    }

    assert_eq!(
        strict(Some("JWT"), json!({})),
        Err(format!(
            "{REFUSED}its header says it is \"JWT\" (\"typ\"), and {ASKED_OF_TYPE}"
        ))
    );
    assert_eq!(
        strict(None, json!({})),
        Err(format!(
            "{REFUSED}its header does not say what kind of token it is (no \"typ\"), and {ASKED_OF_TYPE}"
        ))
    );
    // The marks of an ID token still refuse one that says it is an access token.
    assert_eq!(
        strict(Some("at+jwt"), json!({ "at_hash": "x" })),
        Err(an_id_tokens("at_hash"))
    );
}

#[test]
fn it_takes_only_tokens_issued_to_the_clients_it_is_told_of() {
    let parties = listed();
    let held_to = |said: Value| presented(None, &saying(said), None, Some(&parties));

    // By its azp, or by its client_id where it has no azp.
    assert_eq!(held_to(json!({ "azp": "cli" })), Ok(()));
    assert_eq!(held_to(json!({ "client_id": "web-app" })), Ok(()));

    assert_eq!(
        held_to(json!({ "azp": "another" })),
        Err(not_among("\"another\"", "azp"))
    );
    assert_eq!(
        held_to(json!({ "client_id": "another" })),
        Err(not_among("\"another\"", "client_id"))
    );
    // As it is written: a list of names is not matched loosely.
    assert_eq!(
        held_to(json!({ "azp": "Web-App" })),
        Err(not_among("\"Web-App\"", "azp"))
    );
    // The azp is the one held to. A client_id beside it does not let it in.
    assert_eq!(
        held_to(json!({ "azp": "another", "client_id": "web-app" })),
        Err(not_among("\"another\"", "azp"))
    );
    assert_eq!(
        held_to(json!({ "azp": ["web-app"], "client_id": "web-app" })),
        Err(not_among("something that is not text", "azp"))
    );
    assert_eq!(
        held_to(json!({})),
        Err(format!("{REFUSED}{ISSUED_TO_NOBODY}"))
    );
    // Told nothing, a token issued to any client is taken.
    assert_eq!(told_nothing(None, json!({ "azp": "another" })), Ok(()));
}

#[tokio::test]
async fn it_is_nobody_when_the_token_is_one_the_provider_signed_for_something_else() {
    let provider = provider();

    // The same token, with nothing said of what it is, is somebody.
    assert_eq!(
        taken(
            &provider,
            &provider.sign_as(None, claims(json!({}))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );
    assert_eq!(
        taken(
            &provider,
            &provider.sign_as(Some("at+jwt"), claims(json!({ "typ": "Bearer" }))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );

    // An access token as Amazon Cognito signs one, and one whose header
    // writes its type whole.
    assert_eq!(
        taken(
            &provider,
            &provider.sign_as(None, claims(json!({ "token_use": "access" }))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );
    assert_eq!(
        taken(
            &provider,
            &provider.sign_as(Some("application/jwt"), claims(json!({}))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );

    for token in [
        provider.sign_as(Some("logout+jwt"), claims(json!({}))),
        provider.sign(claims(json!({ "typ": "ID" }))),
        provider.sign(claims(json!({ "typ": "DPoP" }))),
        // An ID token as Amazon Cognito signs one: its one mark.
        provider.sign_as(None, claims(json!({ "token_use": "id" }))),
        provider.sign(claims(json!({ "at_hash": "LDktKdoQak3Pk0cnXxCltA" }))),
        provider.sign(claims(json!({ "c_hash": "LDktKdoQak3Pk0cnXxCltA" }))),
        provider.sign(claims(
            json!({ "cnf": { "jkt": "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" } }),
        )),
    ] {
        assert_eq!(
            taken(&provider, &token, None, None).await,
            Caller::Anonymous,
            "{token}"
        );
    }
}

// A header the library here cannot read at all is no token, and the
// TypeScript output answers the same way. One that says its type is nothing
// (`null`) is read as one that does not say.
#[tokio::test]
async fn it_is_nobody_when_the_headers_type_is_not_text_and_reads_a_null_as_not_said() {
    let provider = provider();
    let head = |kind: Value| json!({ "alg": "RS256", "kid": KEY_ID, "typ": kind });

    for kind in [json!(7), json!(["JWT"])] {
        assert_eq!(
            taken(
                &provider,
                &provider.sign_under(head(kind.clone()), claims(json!({}))),
                None,
                None
            )
            .await,
            Caller::Anonymous,
            "{kind}"
        );
    }

    assert_eq!(
        taken(
            &provider,
            &provider.sign_under(head(Value::Null), claims(json!({}))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );
    // And a header written by hand that says JWT is taken, so the two above
    // were refused for what they say and not for how they were made.
    assert_eq!(
        taken(
            &provider,
            &provider.sign_under(head(json!("JWT")), claims(json!({}))),
            None,
            None
        )
        .await,
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_holds_a_token_to_the_settings_that_ask_for_more() {
    let provider = provider();

    assert_eq!(
        taken(
            &provider,
            &provider.sign_as(Some("at+jwt"), claims(json!({}))),
            Some(TokenType::AtJwt),
            None
        )
        .await,
        identified("alice", &[])
    );
    assert_eq!(
        taken(&provider, &provider.token(), Some(TokenType::AtJwt), None).await,
        Caller::Anonymous
    );
    assert_eq!(
        taken(
            &provider,
            &provider.sign(claims(json!({ "azp": "cli" }))),
            None,
            Some(listed())
        )
        .await,
        identified("alice", &[])
    );
    assert_eq!(
        taken(
            &provider,
            &provider.sign(claims(json!({ "azp": "another" }))),
            None,
            Some(listed())
        )
        .await,
        Caller::Anonymous
    );
    assert_eq!(
        taken(&provider, &provider.token(), None, Some(listed())).await,
        Caller::Anonymous
    );
}

#[test]
fn it_says_why_a_token_was_refused_once_for_each_reason_and_stops_after_twenty() {
    let told = Refused::default();
    let id = not_bearer("\"ID\"");

    assert_eq!(told.line_for(&id), Some(id.clone()));
    assert_eq!(told.line_for(&id), None);
    assert_eq!(
        told.line_for(&an_id_tokens("at_hash")),
        Some(an_id_tokens("at_hash"))
    );
    assert_eq!(told.line_for(&id), None);

    // Whoever holds one signed token can send it for ever, and can hold many.
    let told = Refused::default();
    let reasons: Vec<String> = (0..30)
        .map(|index| not_among(&format!("\"client-{index}\""), "azp"))
        .collect();
    let said: Vec<String> = reasons
        .iter()
        .chain(reasons.iter())
        .filter_map(|why| told.line_for(why))
        .collect();

    assert_eq!(REFUSALS_SHOWN, 20);
    assert_eq!(
        said,
        reasons[..20]
            .iter()
            .cloned()
            .chain([
                "Tokens the provider signed have been refused for 20 different reasons since this server started, and each was said once. Others are still refused, and are no longer shown."
                    .to_string()
            ])
            .collect::<Vec<_>>()
    );
    assert_eq!(said.last(), Some(&no_more_refusals(20)));
}

// ---- Fetching the keys --------------------------------------------------------

/// A provider's keys at an address on this machine, for as long as the test
/// runs, with a count of how often they were asked for.
async fn published_at(
    answer: impl Fn() -> (StatusCode, String) + Clone + Send + Sync + 'static,
) -> (String, Arc<AtomicUsize>) {
    let asked = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&asked);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .expect("a port");
    let address = listener.local_addr().expect("the port's number");
    let app = Router::new().route(
        "/certs",
        get(move || {
            let answer = answer.clone();
            let counted = Arc::clone(&counted);

            async move {
                counted.fetch_add(1, Ordering::SeqCst);

                let (status, body) = answer();

                (
                    status,
                    [
                        (header::CONTENT_TYPE, "application/json"),
                        (header::LOCATION, "/elsewhere"),
                    ],
                    body,
                )
            }
        }),
    );

    tokio::spawn(async move {
        axum::serve(listener, app).await.ok();
    });

    (format!("http://{address}/certs"), asked)
}

fn set_of(provider: &Provider) -> String {
    serde_json::to_string(&JwkSet {
        keys: vec![provider.published.clone()],
    })
    .expect("the keys, as a provider publishes them")
}

#[tokio::test]
async fn it_fetches_the_providers_keys_when_the_first_token_arrives_and_keeps_them() {
    let provider = provider();
    let set = set_of(&provider);
    let (address, fetched) = published_at(move || (StatusCode::OK, set.clone())).await;
    let keys = Keys::at(&address, "", None).expect("somewhere to fetch keys from");

    assert_eq!(
        fetched.load(Ordering::SeqCst),
        0,
        "fetched before any token arrived"
    );

    // A request with no token is nobody without the provider being asked.
    assert_eq!(
        asked(keys.clone(), None, &[]).await.expect("a caller"),
        Caller::Anonymous
    );
    assert_eq!(fetched.load(Ordering::SeqCst), 0);

    assert_eq!(
        caller_of(keys.clone(), &provider.token()).await,
        identified("alice", &[])
    );
    assert_eq!(
        caller_of(keys.clone(), &provider.token()).await,
        identified("alice", &[])
    );
    assert_eq!(fetched.load(Ordering::SeqCst), 1, "the keys were not kept");

    // A token naming a key that is not among them, straight after a fetch:
    // nobody, and the provider is not asked again for a name a caller made up.
    let mut head = Header::new(Algorithm::RS256);

    head.kid = Some("made-up".to_string());

    let invented = encode(&head, &claims(json!({})), &provider.signing).expect("a signed token");

    assert_eq!(caller_of(keys.clone(), &invented).await, Caller::Anonymous);
    assert_eq!(
        fetched.load(Ordering::SeqCst),
        1,
        "asked again for a made-up key"
    );
}

/// Stands for an answer too long to write out here.
const LONG: &str = "(a very long answer)";

#[tokio::test]
async fn it_asks_the_provider_once_for_requests_that_arrive_together() {
    let provider = provider();
    let set = set_of(&provider);
    let (address, fetched) = published_at(move || (StatusCode::OK, set.clone())).await;
    let keys = Keys::at(&address, "", None).expect("somewhere to fetch keys from");
    let token = provider.token();
    let together: Vec<_> = (0..20)
        .map(|_| {
            let keys = keys.clone();
            let token = token.clone();

            tokio::spawn(async move { caller_of(keys, &token).await })
        })
        .collect();

    for one in together {
        assert_eq!(
            one.await.expect("a request that ran to its end"),
            identified("alice", &[])
        );
    }

    assert_eq!(
        fetched.load(Ordering::SeqCst),
        1,
        "each request asked for itself"
    );
}

#[tokio::test]
async fn it_goes_on_checking_with_the_keys_it_holds_when_the_provider_stops_answering() {
    let provider = provider();
    let set = set_of(&provider);
    let down = Arc::new(AtomicBool::new(false));
    let switch = Arc::clone(&down);
    let (address, fetched) = published_at(move || {
        if switch.load(Ordering::SeqCst) {
            (StatusCode::SERVICE_UNAVAILABLE, String::new())
        } else {
            (StatusCode::OK, set.clone())
        }
    })
    .await;
    let keys = Keys::at(&address, "", None).expect("somewhere to fetch keys from");

    assert_eq!(
        caller_of(keys.clone(), &provider.token()).await,
        identified("alice", &[])
    );
    down.store(true, Ordering::SeqCst);

    // The keys are minutes from being too old, so nobody has to ask: a good
    // token is still good, and one naming a key nobody has is still nobody.
    assert_eq!(
        caller_of(keys.clone(), &provider.token()).await,
        identified("alice", &[])
    );

    let mut head = Header::new(Algorithm::RS256);

    head.kid = Some("made-up".to_string());

    let invented = encode(&head, &claims(json!({})), &provider.signing).expect("a signed token");

    assert_eq!(caller_of(keys.clone(), &invented).await, Caller::Anonymous);
    assert_eq!(
        caller_of(keys.clone(), &provider.token()).await,
        identified("alice", &[])
    );
    assert_eq!(
        fetched.load(Ordering::SeqCst),
        1,
        "the provider was asked again"
    );
}

#[tokio::test]
async fn it_fails_and_does_not_answer_as_nobody_when_the_providers_keys_could_not_be_had() {
    let provider = provider();
    let bearing = format!("Bearer {}", provider.token());

    // Nothing listens there.
    let nowhere = Keys::at("http://127.0.0.1:1/certs", "", None).expect("somewhere to ask");
    let failure = asked(nowhere, Some(&bearing), &[])
        .await
        .expect_err("a failure, and not nobody");

    assert!(
        failure
            .to_string()
            .contains("could not be had from http://127.0.0.1:1/certs"),
        "{failure}"
    );

    for (status, body, said) in [
        (StatusCode::INTERNAL_SERVER_ERROR, "{}", "it answered 500"),
        // Sent somewhere else: not followed there.
        (StatusCode::FOUND, "", "it answered 302"),
        (StatusCode::OK, "<html>Sign in</html>", "it is not JSON"),
        (StatusCode::OK, "{}", "no list named \"keys\""),
        // Two megabytes of something: not read to its end to find out what.
        (StatusCode::OK, LONG, "more than 1048576 bytes"),
    ] {
        let body = if body == LONG {
            " ".repeat(2 * 1024 * 1024)
        } else {
            body.to_string()
        };
        let (address, _) = published_at(move || (status, body.clone())).await;
        let failure = asked(
            Keys::at(&address, "", None).expect("somewhere to ask"),
            Some(&bearing),
            &[],
        )
        .await
        .expect_err("a failure, and not nobody");

        assert!(failure.to_string().contains(said), "{failure}");
    }
}

// ---- The settings the server starts with ----------------------------------------

/// A setting read by name out of pairs, as the server reads its environment.
fn among(pairs: &[(&str, &str)], name: &str) -> Option<String> {
    pairs
        .iter()
        .find(|(held, _)| *held == name)
        .map(|(_, value)| value.to_string())
}

fn refusal(settings: &[(&str, &str)]) -> String {
    identify_from(&|name| among(settings, name)).expect_err("a refusal to start")
}

#[test]
fn it_names_every_setting_that_is_missing_and_does_not_start_without_them() {
    assert!(
        refusal(&[]).contains("OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL are not set"),
        "{}",
        refusal(&[])
    );
    // One that is there with nothing in it is one nobody set.
    assert!(
        refusal(&[
            ("OIDC_ISSUER", ISSUER),
            ("OIDC_AUDIENCE", AUDIENCE),
            ("OIDC_JWKS_URL", " "),
        ])
        .contains("told how: OIDC_JWKS_URL is not set")
    );
}

#[test]
fn it_does_not_start_with_an_address_that_is_not_one_or_authorities_it_cannot_read() {
    let told = [("OIDC_ISSUER", ISSUER), ("OIDC_AUDIENCE", AUDIENCE)];

    assert!(
        refusal(&[
            told[0],
            told[1],
            ("OIDC_JWKS_URL", "sso.example.test/certs")
        ])
        .contains("OIDC_JWKS_URL is not an address")
    );

    // An address with its scheme left off reads as one, with the host for a
    // scheme. And keys are not fetched by anything but HTTP.
    for written in [
        "sso.example.test:8443/certs",
        "ftp://sso.example.test/certs",
    ] {
        let refused = refusal(&[told[0], told[1], ("OIDC_JWKS_URL", written)]);

        assert!(
            refused.contains("It has to start with https://") && refused.contains(written),
            "{refused}"
        );
    }

    let address = ("OIDC_JWKS_URL", "https://sso.example.test/certs");

    assert!(
        refusal(&[
            told[0],
            told[1],
            address,
            ("OIDC_CA_FILE", "no-such-file.pem")
        ])
        .contains("OIDC_CA_FILE names no-such-file.pem, which cannot be read")
    );
    // A file that is there and holds no authority: this one.
    assert!(
        refusal(&[told[0], told[1], address, ("OIDC_CA_FILE", "Cargo.toml")])
            .contains("OIDC_CA_FILE holds no certificate")
    );
}

// The keys are the whole of what is believed. Fetched unencrypted, they are
// whoever's is on the way.
#[test]
fn it_takes_keys_from_anywhere_over_https_and_from_this_machine_alone_over_plain_http() {
    let taken = |address: &str| Keys::at(address, "", None).is_ok();

    for anywhere in [
        "https://sso.example.test/certs",
        "https://10.0.0.7:8443/certs",
        "HTTPS://sso.example.test/certs",
    ] {
        assert!(taken(anywhere), "{anywhere}");
    }

    for here in [
        "http://localhost/certs",
        "http://localhost:8080/certs",
        "http://LOCALHOST:8080/certs",
        "http://127.0.0.1:8080/certs",
        // All of 127.0.0.0/8 is this machine, however the number is written.
        "http://127.8.9.10/certs",
        "http://127.1/certs",
        "http://[::1]:8080/certs",
    ] {
        assert!(taken(here), "{here}");
    }

    for elsewhere in [
        "http://sso.example.test/certs",
        "http://10.0.0.7:8080/certs",
        "http://192.168.1.5/certs",
        "http://128.0.0.1/certs",
        "http://0.0.0.0:8080/certs",
        "http://[::]/certs",
        "http://[fe80::1]/certs",
        // An address inside the cluster is another machine like any other.
        "http://keycloak.identity.svc.cluster.local:8080/certs",
        "http://keycloak:8080/certs",
        // Names that only look like this machine's.
        "http://localhost.example.test/certs",
        "http://app.localhost/certs",
        "http://127.0.0.1.example.test/certs",
        // This machine named as the user of somewhere else.
        "http://localhost@sso.example.test/certs",
        "http://127.0.0.1:80@sso.example.test/certs",
    ] {
        assert!(!taken(elsewhere), "{elsewhere}");
    }
}

#[test]
fn it_does_not_start_when_the_keys_would_come_unencrypted_from_another_machine_and_says_why() {
    let told = [("OIDC_ISSUER", ISSUER), ("OIDC_AUDIENCE", AUDIENCE)];

    assert_eq!(
        refusal(&[
            told[0],
            told[1],
            ("OIDC_JWKS_URL", "http://sso.example.test/certs")
        ]),
        "OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: http://sso.example.test/certs"
    );
    assert_eq!(
        Keys::at("http://10.0.0.7:8080/certs", "", None).err(),
        Some(
            "OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: http://10.0.0.7:8080/certs"
                .to_string()
        )
    );
}

#[test]
fn it_starts_with_an_http_address_on_this_machine_as_a_provider_run_beside_the_service_has() {
    for here in [
        "http://localhost:8080/certs",
        " http://127.0.0.1:8080/certs ",
        "http://[::1]:8080/certs",
    ] {
        let way = identify_from(&|name| {
            among(
                &[
                    ("OIDC_ISSUER", ISSUER),
                    ("OIDC_AUDIENCE", AUDIENCE),
                    ("OIDC_JWKS_URL", here),
                ],
                name,
            )
        });

        assert!(matches!(way, Ok(Some(_))), "{here}");
    }
}

// ---- Unencrypted from another machine, on purpose --------------------------------
//
// The one way round the refusal above, for a provider run for development in
// the next container, which has no certificate: its host, said again in
// `OIDC_JWKS_UNENCRYPTED`. The same tables are in the TypeScript output's
// tests (`test/auth.test.ts`).

fn mismatch(unencrypted: &str, written: &str) -> String {
    format!(
        "OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It has to be that host exactly as the address writes it, port included: what stands between http:// and the next slash. It is {unencrypted}, and the address is: {written}"
    )
}

fn leftover(unencrypted: &str) -> String {
    format!(
        "OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine: its keys come over https://, or from this machine, and nothing is given up. The setting is for a provider run for development and for nothing else, and one left behind is one waiting for the address to change. Remove it. It is: {unencrypted}"
    )
}

#[test]
fn it_takes_keys_unencrypted_from_the_host_it_is_told_again_exactly_as_the_address_writes_it() {
    for (written, unencrypted) in [
        ("http://keycloak:8080/certs", "keycloak:8080"),
        ("http://keycloak/certs", "keycloak"),
        ("http://keycloak", "keycloak"),
        ("http://keycloak:8080?realm=app", "keycloak:8080"),
        ("http://keycloak:8080#keys", "keycloak:8080"),
        ("http://10.0.0.7:8080/certs", "10.0.0.7:8080"),
        ("http://[fe80::1]:8080/certs", "[fe80::1]:8080"),
        // As the address writes it: its case, and a port it need not have said.
        ("http://Keycloak:8080/certs", "Keycloak:8080"),
        ("http://keycloak:80/certs", "keycloak:80"),
        ("HTTP://keycloak:8080/certs", "keycloak:8080"),
    ] {
        assert!(
            Keys::at(written, unencrypted, None).is_ok(),
            "{written} told {unencrypted}"
        );
    }
}

// Not a switch: anything that is not the host, as the address has it.
#[test]
fn it_refuses_what_it_is_told_when_that_is_not_the_host_of_the_address() {
    for (written, unencrypted) in [
        ("http://keycloak:8080/certs", "true"),
        ("http://keycloak:8080/certs", "1"),
        ("http://keycloak:8080/certs", "*"),
        ("http://keycloak:8080/certs", "keycloak"),
        ("http://keycloak:8080/certs", "keycloak:8081"),
        ("http://keycloak:8080/certs", "keycloak:8080/"),
        ("http://keycloak:8080/certs", "http://keycloak:8080"),
        ("http://keycloak:8080/certs", "KEYCLOAK:8080"),
        ("http://Keycloak:8080/certs", "keycloak:8080"),
        // The port the address did not say is not part of how it writes its host.
        ("http://keycloak/certs", "keycloak:80"),
        ("http://keycloak:80/certs", "keycloak"),
        // The address changed and the setting came along.
        ("http://sso.example.test/certs", "keycloak:8080"),
        // Somebody else's host, with this one for a user's name.
        (
            "http://keycloak:8080@sso.example.test/certs",
            "keycloak:8080",
        ),
        (
            "http://keycloak:8080@sso.example.test/certs",
            "sso.example.test",
        ),
        (
            "http://keycloak:8080@sso.example.test/certs",
            "keycloak:8080@sso.example.test",
        ),
        // A backslash ends a host to the reader of addresses, and not to the eye.
        (
            "http://keycloak:8080\\@sso.example.test/certs",
            "keycloak:8080\\@sso.example.test",
        ),
        ("http://keycloak:8080\\certs", "keycloak:8080"),
        // Two slashes are what an address is written with here.
        ("http:/keycloak:8080/certs", "keycloak:8080"),
        ("http:keycloak:8080/certs", "keycloak:8080"),
    ] {
        assert_eq!(
            Keys::at(written, unencrypted, None).err(),
            Some(mismatch(unencrypted, written)),
            "{written} told {unencrypted}"
        );
    }
}

// Left behind where nothing is given up, it is waiting for the day the
// address changes.
#[test]
fn it_refuses_the_setting_itself_for_an_address_that_gives_nothing_up() {
    for written in [
        "https://sso.example.test/certs",
        "https://keycloak:8080/certs",
        "http://localhost:8080/certs",
        "http://127.0.0.1:8080/certs",
        "http://[::1]:8080/certs",
    ] {
        assert_eq!(
            Keys::at(written, "keycloak:8080", None).err(),
            Some(leftover("keycloak:8080")),
            "{written}"
        );
        // Even naming that address's own host.
        assert_eq!(
            Keys::at(written, "localhost:8080", None).err(),
            Some(leftover("localhost:8080")),
            "{written}"
        );
    }
}

#[test]
fn it_says_an_address_is_not_one_before_anything_about_what_it_is_told() {
    assert!(
        Keys::at("not an address", "keycloak:8080", None)
            .err()
            .is_some_and(|why| why.starts_with("OIDC_JWKS_URL is not an address (")),
    );
    assert_eq!(
        Keys::at("ftp://keycloak:8080/certs", "keycloak:8080", None).err(),
        Some(
            "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: ftp://keycloak:8080/certs"
                .to_string()
        )
    );
}

#[test]
fn it_says_what_is_given_up_when_keys_are_fetched_unencrypted_and_from_which_host() {
    assert_eq!(
        unencrypted_warning("keycloak:8080"),
        "OIDC_JWKS_UNENCRYPTED is in use: the identity provider's keys are fetched from keycloak:8080 over plain http://. Whoever is on the network between this service and keycloak:8080 can answer with keys of their own and sign tokens this service believes, and nothing would show it. This is for a provider run for development, and for nothing else."
    );
}

// From the settings: it starts where the two agree (and gives the warning
// above as it does), and nowhere else.
#[test]
fn it_starts_with_a_development_providers_host_said_again_and_with_nothing_else_there() {
    let keycloak = "http://keycloak:8080/realms/app/protocol/openid-connect/certs";
    let started = |address: &str, unencrypted: &str| {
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
    };

    assert_eq!(started(keycloak, "keycloak:8080"), Ok(true));
    // What a file leaves around a setting is let go.
    assert_eq!(started(keycloak, " keycloak:8080\n"), Ok(true));
    // And one with nothing in it is one nobody set.
    assert_eq!(started("https://sso.example.test/certs", " "), Ok(true));
    assert_eq!(started("http://localhost:8080/certs", ""), Ok(true));

    for unencrypted in [
        "true",
        "1",
        "yes",
        "keycloak",
        "keycloak:8081",
        "KEYCLOAK:8080",
        "*",
    ] {
        assert_eq!(
            started(keycloak, unencrypted),
            Err(mismatch(unencrypted, keycloak)),
            "{unencrypted}"
        );
    }

    assert_eq!(
        started("http://sso.example.test:8080/certs", "keycloak:8080"),
        Err(mismatch(
            "keycloak:8080",
            "http://sso.example.test:8080/certs"
        ))
    );

    for nothing_given_up in [
        "https://sso.example.test/certs",
        "http://localhost:8080/certs",
    ] {
        assert_eq!(
            started(nothing_given_up, "keycloak:8080"),
            Err(leftover("keycloak:8080")),
            "{nothing_given_up}"
        );
    }
}

// The TypeScript output reads a setting with the spaces, tabs and line ends
// around it let go and no other character, and so does this.
#[test]
fn it_counts_a_no_break_space_as_something_a_setting_holds_and_a_line_end_as_nothing() {
    let started = |issuer: &str, address: &str| {
        identify_from(&|name| {
            among(
                &[
                    ("OIDC_ISSUER", issuer),
                    ("OIDC_AUDIENCE", AUDIENCE),
                    ("OIDC_JWKS_URL", address),
                ],
                name,
            )
        })
        .map(|way| way.is_some())
    };

    assert_eq!(
        started(ISSUER, "\thttps://sso.example.test/certs\r\n"),
        Ok(true)
    );
    assert!(
        started(ISSUER, "\u{a0}https://sso.example.test/certs")
            .is_err_and(|why| why.starts_with("OIDC_JWKS_URL is not an address")),
    );
    assert!(
        started("\n", "https://sso.example.test/certs")
            .is_err_and(|why| why.contains("told how: OIDC_ISSUER is not set")),
    );
}

#[test]
fn it_gives_a_way_to_identify_callers_once_it_has_all_three() {
    let way = identify_from(&|name| {
        among(
            &[
                ("OIDC_ISSUER", ISSUER),
                ("OIDC_AUDIENCE", AUDIENCE),
                (
                    "OIDC_JWKS_URL",
                    "https://sso.example.test/realms/app/protocol/openid-connect/certs",
                ),
                ("OIDC_ROLES_CLAIM", ""),
            ],
            name,
        )
    });

    assert!(matches!(way, Ok(Some(_))));
}

// ---- Started from its settings ---------------------------------------------------
//
// Everything above the fetching hands the checker its settings already read.
// These start it the way the server does, from the environment, with the
// provider's keys published at an address on this machine: what is tested is
// what the settings come to mean, and what a setting left out comes to mean.

/// A name with dots and slashes in it, as an audience that is an address has:
/// one name to go down by, and not five.
const AN_ADDRESS: &str = "https://tasks.example.test/api";

/// Who a token saying this is taken to be from, by a service started with
/// these settings beside the three it cannot start without.
async fn started(more: &[(&str, &str)], kind: Option<&str>, said: Value) -> Caller {
    let provider = provider();
    let set = set_of(&provider);
    let (address, _) = published_at(move || (StatusCode::OK, set.clone())).await;
    let settings: Vec<(&str, &str)> = [
        ("OIDC_ISSUER", ISSUER),
        ("OIDC_AUDIENCE", AN_ADDRESS),
        ("OIDC_JWKS_URL", address.as_str()),
    ]
    .into_iter()
    .chain(more.iter().copied())
    .collect();
    let token = provider.sign_as(kind, said);

    identify_from(&|name| among(&settings, name))
        .expect("settings to start with")
        .expect("a way to identify callers")
        .identify(&|name| {
            name.eq_ignore_ascii_case("authorization")
                .then(|| format!("Bearer {token}"))
        })
        .await
        .expect("a caller: the keys are published on this machine")
}

/// A caller with roles in the realm, at this service, and at another.
fn roles_everywhere() -> Value {
    claims(json!({
        "aud": AN_ADDRESS,
        "realm_access": { "roles": ["of-the-realm"] },
        "resource_access": {
            AN_ADDRESS: { "roles": ["maintainer"] },
            "another-api": { "roles": ["of-another-service"] },
        },
    }))
}

#[tokio::test]
async fn it_reads_the_roles_a_caller_has_at_this_service_and_no_others_when_it_is_told_nothing() {
    assert_eq!(
        started(&[], Some("JWT"), roles_everywhere()).await,
        identified("alice", &["maintainer"])
    );
    // A role held in the realm, or at another service, is not one held here.
    assert_eq!(
        started(
            &[],
            Some("JWT"),
            claims(json!({ "aud": AN_ADDRESS, "realm_access": { "roles": ["maintainer"] } }))
        )
        .await,
        identified("alice", &[])
    );
    // There and empty is one nobody set.
    assert_eq!(
        started(
            &[("OIDC_ROLES_CLAIM", " ")],
            Some("JWT"),
            roles_everywhere()
        )
        .await,
        identified("alice", &["maintainer"])
    );
}

#[tokio::test]
async fn it_reads_roles_from_the_realm_when_told_to_as_it_once_did_unasked() {
    assert_eq!(
        started(
            &[("OIDC_ROLES_CLAIM", "realm_access.roles")],
            Some("JWT"),
            roles_everywhere()
        )
        .await,
        identified("alice", &["of-the-realm"])
    );
    assert_eq!(
        started(
            &[("OIDC_ROLES_CLAIM", "resource_access.another-api.roles")],
            Some("JWT"),
            roles_everywhere()
        )
        .await,
        identified("alice", &["of-another-service"])
    );
    // Each dot is a step down, so a claim whose own name has one is out of
    // its reach: said in src/auth.rs, and held to here.
    assert_eq!(
        started(
            &[("OIDC_ROLES_CLAIM", "https://tasks.example.test/roles")],
            Some("JWT"),
            claims(json!({
                "aud": AN_ADDRESS,
                "https://tasks.example.test/roles": ["maintainer"],
            }))
        )
        .await,
        identified("alice", &[])
    );
}

#[tokio::test]
async fn it_goes_by_the_settings_that_narrow_whose_tokens_are_taken() {
    let plain = || claims(json!({ "aud": AN_ADDRESS }));
    let from = |client: &str| claims(json!({ "aud": AN_ADDRESS, "azp": client }));

    // An ID token, with no setting asking for anything.
    assert_eq!(
        started(
            &[],
            Some("JWT"),
            claims(json!({ "aud": AN_ADDRESS, "typ": "ID", "at_hash": "x" }))
        )
        .await,
        Caller::Anonymous
    );

    let strict = [("OIDC_TOKEN_TYPE", " at+jwt\n")];

    assert_eq!(
        started(&strict, Some("at+jwt"), plain()).await,
        identified("alice", &[])
    );
    assert_eq!(
        started(&strict, Some("JWT"), plain()).await,
        Caller::Anonymous
    );

    let listed = [("OIDC_AUTHORIZED_PARTIES", " web-app , cli\n")];

    assert_eq!(
        started(&listed, Some("JWT"), from("cli")).await,
        identified("alice", &[])
    );
    assert_eq!(
        started(&listed, Some("JWT"), from("another")).await,
        Caller::Anonymous
    );
    assert_eq!(
        started(&listed, Some("JWT"), plain()).await,
        Caller::Anonymous
    );
}

/// Why a service does not start with these beside the three it needs.
fn refusal_with(more: &[(&str, &str)]) -> String {
    let settings: Vec<(&str, &str)> = [
        ("OIDC_ISSUER", ISSUER),
        ("OIDC_AUDIENCE", AUDIENCE),
        (
            "OIDC_JWKS_URL",
            "https://sso.example.test/realms/app/protocol/openid-connect/certs",
        ),
    ]
    .into_iter()
    .chain(more.iter().copied())
    .collect();

    refusal(&settings)
}

#[test]
fn it_does_not_start_when_the_tokens_type_is_anything_but_the_one_thing_it_can_hold() {
    for kind in ["JWT", "at+JWT", "application/at+jwt", "true", "access"] {
        assert_eq!(
            refusal_with(&[("OIDC_TOKEN_TYPE", kind)]),
            format!(
                "OIDC_TOKEN_TYPE can hold one thing, at+jwt: with it, a token is taken only when its header says it is an access token (\"typ\" of at+jwt or application/at+jwt, RFC 9068), which the provider has to be set to issue. Set it to at+jwt, or remove it and a token whose header says JWT or says nothing is taken as well. It is: {kind}"
            )
        );
    }

    for kind in ["at+jwt", " "] {
        let settings = [
            ("OIDC_ISSUER", ISSUER),
            ("OIDC_AUDIENCE", AUDIENCE),
            ("OIDC_JWKS_URL", "https://sso.example.test/certs"),
            ("OIDC_TOKEN_TYPE", kind),
        ];

        assert!(
            matches!(identify_from(&|name| among(&settings, name)), Ok(Some(_))),
            "{kind:?}"
        );
    }
}

#[test]
fn it_does_not_start_when_the_list_of_clients_has_an_entry_with_nothing_in_it() {
    for parties in [
        ",",
        "web-app,",
        ",web-app",
        "web-app,,cli",
        "web-app, ,cli",
        " , ",
    ] {
        assert_eq!(
            refusal_with(&[("OIDC_AUTHORIZED_PARTIES", parties)]),
            format!(
                "OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it. With the setting, a token is taken only when it was issued to one of those clients (\"azp\", or \"client_id\" where it has no \"azp\"), and a list with a gap in it is not the list somebody meant. Write each client id with one comma between, or remove the setting. It is: {}",
                parties.trim_matches([' ', '\t', '\r', '\n'])
            ),
            "{parties:?}"
        );
    }

    for parties in ["web-app", "web-app, cli", ""] {
        let settings = [
            ("OIDC_ISSUER", ISSUER),
            ("OIDC_AUDIENCE", AUDIENCE),
            ("OIDC_JWKS_URL", "https://sso.example.test/certs"),
            ("OIDC_AUTHORIZED_PARTIES", parties),
        ];

        assert!(
            matches!(identify_from(&|name| among(&settings, name)), Ok(Some(_))),
            "{parties:?}"
        );
    }
}

// In the order the TypeScript output reads them, so that a service with
// several settings wrong is told of the same one by both.
#[test]
fn it_says_what_is_missing_first_then_the_tokens_type_then_the_clients_then_the_rest() {
    let wrong = |issuer: &'static str, kind: &'static str, parties: &'static str| {
        refusal(&[
            ("OIDC_ISSUER", issuer),
            ("OIDC_AUDIENCE", AUDIENCE),
            ("OIDC_JWKS_URL", "not an address"),
            ("OIDC_TOKEN_TYPE", kind),
            ("OIDC_AUTHORIZED_PARTIES", parties),
            ("OIDC_CA_FILE", "/nowhere/authorities.pem"),
        ])
    };

    assert!(wrong("", "JWT", ",").contains("told how: OIDC_ISSUER is not set"));
    assert!(wrong(ISSUER, "JWT", ",").starts_with("OIDC_TOKEN_TYPE can hold one thing"));
    assert!(wrong(ISSUER, "", ",").starts_with("OIDC_AUTHORIZED_PARTIES is a list"));
    assert!(wrong(ISSUER, "", "").starts_with("OIDC_CA_FILE names"));
}
