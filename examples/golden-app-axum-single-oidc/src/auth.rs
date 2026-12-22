// How this service finds out who is calling: every request carries a token
// signed by an identity provider (OpenID Connect), and this file checks it.
//
// The service never sees a password, a session or a smart card. Signing in is
// the provider's business, whatever it takes there (a certificate on a card, a
// second factor). What reaches this service is the provider's signed statement
// of who that was, and all this file decides is whether to believe it:
//
//   - it was signed by one of the provider's own keys (`OIDC_JWKS_URL`)
//   - the provider is the one this service trusts (`OIDC_ISSUER`)
//   - it was issued for this service and not for another (`OIDC_AUDIENCE`)
//   - it has not expired
//   - it is a token for calling a service with, as far as a token says what
//     it is (see `presented` below)
//
// That last one is about the other token a provider signs. When somebody
// signs in to an application, the provider hands the application an ID token:
// its statement to that application of who signed in. It is signed by the
// same keys, and it is not permission to call anything. A service that took
// one would be called by whoever an application showed it to. A service can
// only go by what a token says of itself, and no one mark is on every
// provider's ID token. These are the marks this file knows, and each refuses
// a token here, always:
//
//   - a header that says it is some other kind of token (`typ`)
//   - Keycloak's own word for what a token is, among its claims (`typ`): it
//     writes `Bearer` in a token for calling a service, `ID` in an ID token,
//     and `DPoP` in one that is good only with a proof this service does not
//     check
//   - Amazon Cognito's word for the same, among its claims (`token_use`): it
//     writes `access` in a token for calling a service and `id` in an ID
//     token, and marks its ID token in no other way
//   - `at_hash` or `c_hash`, which OpenID Connect defines for an ID token
//     and for nothing else
//
// And one mark that is not an ID token's: `cnf`, which binds a token to a
// key. Such a token is good only with a proof that its holder has the key (a
// DPoP proof, the certificate a connection was made with). This service
// checks no such proof, so it does not take the token as one that is good by
// itself.
//
// A provider may sign an ID token that carries none of those. What refuses
// that one is `OIDC_AUDIENCE`: an ID token is meant for the application
// that asked for it, and names that application's client id in `aud`. So
// the name this service goes by at the provider has to be its own, and never
// the client id an application signs people in with. Two settings close what
// is left, where the provider allows: `OIDC_TOKEN_TYPE` and
// `OIDC_AUTHORIZED_PARTIES`, below.
//
// Nothing here closes the case where the provider knows the application and
// the service as one thing (one app registration in Entra ID that is both):
// its ID token names this service in `aud`, says `JWT` in its header, and
// carries none of the marks. Register the service on its own there.
//
// Who may do what once a caller is known is not decided here. It is in
// formation.config.json, as each resource's "access", and is enforced by the
// generated handlers (`src/resources/<name>/handlers.rs`).
//
// The settings, read from the environment when the server starts:
//
//   OIDC_ISSUER       required. The provider, exactly as its tokens name it in
//                     `iss`. For Keycloak: https://<host>/realms/<realm>
//   OIDC_AUDIENCE     required. Who a token must be meant for (`aud`): the name
//                     this service goes by at the provider. A name of its
//                     own: not the client id an application signs people in
//                     with, whose ID tokens carry that id as their `aud`.
//   OIDC_JWKS_URL     required. Where the provider publishes its signing keys,
//                     which is an https:// address. For Keycloak:
//                     <issuer>/protocol/openid-connect/certs
//                     An http:// address is taken for a provider on this
//                     machine and for no other (`localhost`, `127.0.0.1`,
//                     `[::1]`), while the service is being written. With one
//                     anywhere else the server does not start: keys that
//                     come unencrypted are keys whoever is on the way can
//                     replace with their own. See `Keys::at` below.
//   OIDC_JWKS_UNENCRYPTED
//                     optional, and for development only. The host of an
//                     http:// `OIDC_JWKS_URL` on another machine, exactly as
//                     that address writes it, port included
//                     (`keycloak:8080`), to say that keys are to be fetched
//                     from there unencrypted on purpose: a provider run in
//                     the next container, which has no certificate. The
//                     server warns every time it starts with it. Anything
//                     else in it, or it set when nothing is given up, and
//                     the server does not start. See `Keys::at`.
//   OIDC_ROLES_CLAIM  optional. Where in a token the caller's roles are, as a
//                     dotted path. Left unset, they are the roles a caller
//                     has at this service and nowhere else: `roles`, under
//                     the name `OIDC_AUDIENCE` holds, under
//                     `resource_access`, which is where Keycloak puts the
//                     roles of one client. The name is taken whole, dots and
//                     slashes included.
//                     A realm's roles (`realm_access.roles`) are not read
//                     unless this says so. They are every service's at once:
//                     a role somebody was given there for another service
//                     is the same word here. It was the default once, and a
//                     project that goes by it keeps it by setting
//                     OIDC_ROLES_CLAIM=realm_access.roles.
//                     A dotted path cannot name a claim whose own name has
//                     a dot in it (`https://example.com/roles`): each dot
//                     is read as a step down.
//   OIDC_TOKEN_TYPE   optional. `at+jwt`, and nothing else. With it, a token
//                     is taken only when its header says it is an access
//                     token (`typ` of `at+jwt` or `application/at+jwt`, RFC
//                     9068), and one that says `JWT` or nothing is refused.
//                     It closes the door on an ID token for good, and it is
//                     for a provider that issues such tokens: set against
//                     one that does not, every caller is refused. With
//                     anything else in it the server does not start.
//   OIDC_AUTHORIZED_PARTIES
//                     optional. The client ids whose tokens are taken, with
//                     commas between. With it, a token is taken only when it
//                     was issued to one of them: its `azp`, or its
//                     `client_id` where it has no `azp`. One that names
//                     neither is refused. With an entry that is empty the
//                     server does not start.
//   OIDC_CA_FILE      optional. A file of the authorities, as PEM, one after
//                     another, whose word is taken for the provider's own
//                     certificate when its keys are fetched over HTTPS. Left
//                     unset, it is the public authorities compiled into this
//                     program (see `Cargo.toml`). Set, it is the ones in the
//                     file and no others: a provider inside an organisation
//                     is vouched for by the organisation's own authority,
//                     which no public list holds.
//
// The keys' address is asked for, and not looked up from the issuer's own
// discovery document. Whose keys this service believes is the whole of what it
// trusts, so it is written down where it is deployed and can be read there.

use std::error::Error;
use std::str::FromStr;
use std::sync::{Arc, PoisonError};
use std::time::{Duration, Instant};

use jsonwebtoken::errors::ErrorKind;
use jsonwebtoken::jwk::{AlgorithmParameters, EllipticCurve, Jwk, KeyOperations, PublicKeyUse};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde_json::{Map, Value};
use tokio::sync::{Mutex, RwLock};

use crate::app::{Caller, Identify, IdentifyError};

/// The signatures accepted: the ones made with a private key the provider
/// keeps to itself. The family that signs and checks with one shared secret
/// (`HS256`) is left out on purpose. A service that accepted it could be
/// handed a token signed with something it publishes.
///
/// A token signed any other way is refused like any other this service
/// cannot check. That takes in `ES512`, and ML-DSA, the signature NIST
/// standardized against a quantum computer (FIPS 204): the library that
/// checks tokens here has neither yet. A provider that moves to one of them
/// is a provider this list has to follow.
const ALGORITHMS: [Algorithm; 9] = [
    Algorithm::RS256,
    Algorithm::RS384,
    Algorithm::RS512,
    Algorithm::PS256,
    Algorithm::PS384,
    Algorithm::PS512,
    Algorithm::ES256,
    Algorithm::ES384,
    Algorithm::EdDSA,
];

/// How far this machine's clock and the provider's may disagree, in seconds,
/// before a token counts as expired or as not yet valid.
const CLOCK_TOLERANCE_SECONDS: u64 = 5;

/// How long the provider is given to answer with its keys.
const ASKED_FOR: Duration = Duration::from_secs(5);

/// How long the provider's keys are kept before they are asked for again. A
/// key the provider has withdrawn is believed here for no longer than this.
const KEPT_FOR: Duration = Duration::from_secs(600);

/// How soon the keys may be asked for again because a token names a key that
/// is not among them. That is how a provider's change of keys reaches a
/// running service, and it is also something any caller can make up: without
/// a wait, every request with an invented key would be a request to the
/// provider.
const ASKED_AGAIN_AFTER: Duration = Duration::from_secs(30);

/// How long a failure to fetch the keys is answered from, without asking
/// again. With the provider down, each request would otherwise wait its turn
/// to find that out for itself.
const FAILED_FOR: Duration = Duration::from_secs(5);

/// The most a provider's answer may hold and still be read. A set of keys
/// is a few thousand bytes. An answer far past that is not one, and is not
/// taken into memory to find that out.
const LARGEST: usize = 1024 * 1024;

/// The provider's keys: in hand, or fetched from where it publishes them.
#[derive(Debug, Clone)]
pub struct Keys(Source);

#[derive(Debug, Clone)]
enum Source {
    Held(Arc<Vec<Jwk>>),
    Remote(Arc<Remote>),
}

#[derive(Debug)]
struct Remote {
    url: reqwest::Url,
    client: reqwest::Client,
    /// What is held. It is looked at and put back, and never held on to
    /// across a request to the provider: a request whose key is here is
    /// answered at once, whatever another request is waiting for.
    held: RwLock<Fetched>,
    /// Whose turn it is to ask the provider. One request at a time asks, so
    /// a hundred arriving together are one fetch, and the rest go by what
    /// that one came back with.
    asking: Mutex<()>,
}

#[derive(Debug, Default, Clone)]
struct Fetched {
    /// Shared, so that looking is not copying every key.
    keys: Arc<Vec<Jwk>>,
    /// When they were fetched. `None` until the first token arrives.
    at: Option<Instant>,
    /// When the provider was last asked, whatever came of it.
    asked: Option<Instant>,
    /// What the last ask said, if it failed.
    failed: Option<String>,
}

impl Fetched {
    /// Too old to go by, or never fetched.
    fn stale(&self) -> bool {
        self.at.is_none_or(|at| at.elapsed() >= KEPT_FOR)
    }

    /// Whether the provider is to be asked, for a token whose key is among
    /// these (`found`) or is not.
    ///
    /// Both waits are counted from the last ask and not the last answer.
    /// Counted from the last answer, neither would hold while the provider
    /// is down, which is when asking costs every request the most.
    ///
    /// An ask that failed is tried again after the wait for a failure,
    /// whether or not the keys in hand are stale. The longer wait is for a
    /// provider that answered and did not have the key, where asking again
    /// soon is what a made-up key would cost. Held to it after a failure, a
    /// provider that was out of reach for a second left every token signed
    /// with its new key answered as a failure for half a minute.
    fn wanting(&self, found: bool) -> bool {
        let since = |wait: Duration| self.asked.is_none_or(|asked| asked.elapsed() >= wait);

        if self.stale() {
            since(FAILED_FOR)
        } else if self.failed.is_some() {
            !found && since(FAILED_FOR)
        } else {
            !found && since(ASKED_AGAIN_AFTER)
        }
    }

    /// The keys a token could have been signed with, by what is held now and
    /// with nothing asked.
    ///
    /// It fails where the last ask failed and that leaves the token unable
    /// to be checked: there are no keys to go by, or none of them is the
    /// token's and the provider could not say whether it has a new one. A
    /// token whose key is held is checked whatever became of the last ask.
    fn answer(&self, named: Option<&str>, algorithm: Algorithm) -> Result<Vec<Jwk>, IdentifyError> {
        let found = if self.stale() {
            Vec::new()
        } else {
            fitting(&self.keys, named, algorithm)
        };

        match &self.failed {
            Some(why) if found.is_empty() => Err(why.clone().into()),
            _ => Ok(found),
        }
    }
}

/// Whether a key is one a token signed this way could have been signed with:
/// the right kind of key, not marked as being for something else, and not
/// marked as being for another signature.
///
/// A key says what it is for in two ways, and either may be the only one it
/// uses: `use`, and `key_ops`, the operations it may do. One that lists its
/// operations and not `verify` among them checks no signature, as the
/// TypeScript output's library reads it: a key published for encryption alone
/// was otherwise one a token could be checked against here and not there.
///
/// The token says which signature it carries, and the token is the caller's.
/// So what the key is decides, and a token that claims a signature its key is
/// not for is checked against nothing.
fn signs(key: &Jwk, algorithm: Algorithm) -> bool {
    let kind = match (&key.algorithm, algorithm) {
        (
            AlgorithmParameters::RSA(_),
            Algorithm::RS256
            | Algorithm::RS384
            | Algorithm::RS512
            | Algorithm::PS256
            | Algorithm::PS384
            | Algorithm::PS512,
        ) => true,
        (AlgorithmParameters::EllipticCurve(held), Algorithm::ES256) => {
            held.curve == EllipticCurve::P256
        }
        (AlgorithmParameters::EllipticCurve(held), Algorithm::ES384) => {
            held.curve == EllipticCurve::P384
        }
        (AlgorithmParameters::OctetKeyPair(held), Algorithm::EdDSA) => {
            held.curve == EllipticCurve::Ed25519
        }
        _ => false,
    };
    let meant = key
        .common
        .public_key_use
        .as_ref()
        .is_none_or(|meant| *meant == PublicKeyUse::Signature);
    let allowed = key
        .common
        .key_operations
        .as_ref()
        .is_none_or(|allowed| allowed.contains(&KeyOperations::Verify));
    let named = key.common.key_algorithm.is_none_or(|named| {
        Algorithm::from_str(&named.to_string()).is_ok_and(|named| named == algorithm)
    });

    kind && meant && allowed && named
}

/// The keys a token could have been signed with: the one it names, if it
/// names one, and any that fit, if it does not.
fn fitting(keys: &[Jwk], named: Option<&str>, algorithm: Algorithm) -> Vec<Jwk> {
    keys.iter()
        .filter(|key| named.is_none_or(|named| key.common.key_id.as_deref() == Some(named)))
        .filter(|key| signs(key, algorithm))
        .cloned()
        .collect()
}

/// The keys in what a provider publishes: `{ "keys": [...] }`. A key that
/// cannot be read is passed over and not a reason to refuse the rest. A
/// provider lists keys this service has no use for beside the ones it has
/// (Keycloak publishes one for encryption), and may list kinds that did not
/// exist when this was written.
pub fn keys_in(text: &str) -> Result<Vec<Jwk>, String> {
    let parsed: Value = serde_json::from_str(text).map_err(|_| "it is not JSON".to_string())?;
    let Some(Value::Array(listed)) = parsed.get("keys") else {
        return Err("it is not a set of keys: there is no list named \"keys\" in it".to_string());
    };

    Ok(listed
        .iter()
        .filter_map(|key| serde_json::from_value(key.clone()).ok())
        .collect())
}

/// Everything an error has to say, down to what caused it. The HTTP client's
/// own message stops at "error sending request", and why is underneath.
fn said(error: &(dyn Error + 'static)) -> String {
    std::iter::successors(Some(error), |error| (*error).source())
        .map(|error| error.to_string())
        .collect::<Vec<_>>()
        .join(": ")
}

impl Remote {
    async fn fetch(&self) -> Result<Vec<Jwk>, String> {
        let told = |why: String| {
            format!(
                "The identity provider's keys could not be had from {}: {why}",
                self.url
            )
        };
        let mut response = self
            .client
            .get(self.url.clone())
            .send()
            .await
            .map_err(|cause| told(said(&cause)))?;

        if !response.status().is_success() {
            return Err(told(format!("it answered {}", response.status())));
        }

        // Read a piece at a time, and given up on at the limit: what the
        // answer says of its own length is not gone by.
        let mut body = Vec::new();

        while let Some(piece) = response.chunk().await.map_err(|cause| told(said(&cause)))? {
            if body.len() + piece.len() > LARGEST {
                return Err(told(format!(
                    "it answered with more than {LARGEST} bytes, which is no set of keys"
                )));
            }

            body.extend_from_slice(&piece);
        }

        keys_in(&String::from_utf8_lossy(&body))
            .map_err(|why| told(format!("what it answered will not do, {why}")))
    }

    /// The keys a token could have been signed with, asking the provider
    /// when what is held will not do.
    async fn fitting(
        &self,
        named: Option<&str>,
        algorithm: Algorithm,
    ) -> Result<Vec<Jwk>, IdentifyError> {
        let seen = self.held.read().await.clone();
        let found = !seen.stale() && !fitting(&seen.keys, named, algorithm).is_empty();

        if !seen.wanting(found) {
            return seen.answer(named, algorithm);
        }

        let _turn = self.asking.lock().await;
        // Another request may have asked while this one waited its turn. What
        // that one came back with is as good as anything this one would get.
        let now = self.held.read().await.clone();

        if now.asked != seen.asked {
            return now.answer(named, algorithm);
        }

        let came = match self.fetch().await {
            Ok(keys) => Fetched {
                keys: Arc::new(keys),
                at: Some(Instant::now()),
                asked: Some(Instant::now()),
                failed: None,
            },
            // What was held is kept: keys that are still good are still
            // good with the provider out of reach.
            Err(why) => Fetched {
                asked: Some(Instant::now()),
                failed: Some(why),
                ..now
            },
        };

        *self.held.write().await = came.clone();

        came.answer(named, algorithm)
    }
}

/// Whether an address is on this machine: `localhost`, anything in
/// 127.0.0.0/8, or `[::1]`. Read from the address as written. A name that
/// resolves to this machine is not known to, and a name that only says it
/// does (`localhost.` with a dot, `app.localhost`) is somebody else's to
/// answer for.
fn this_machine(url: &reqwest::Url) -> bool {
    url.host_str().is_some_and(|host| {
        host == "localhost"
            || host
                .trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|address| address.is_loopback())
    })
}

/// The host an address names, as the address writes it: what stands between
/// `http://` and the next `/`, `?` or `#`, port included. `None` for an
/// address that is not written that way, and for one with an `@` or a
/// backslash there: `http://keycloak:8080@elsewhere/` is a request to
/// `elsewhere`.
///
/// Text, and not what the reader of addresses makes of it, because this is
/// compared with what somebody wrote in `OIDC_JWKS_UNENCRYPTED` while looking
/// at the address. The TypeScript output takes the same text, so the two
/// cannot differ over what a host is.
fn host_as_written(written: &str) -> Option<&str> {
    let (scheme, rest) = written.split_at_checked(7)?;
    let host = rest.split(['/', '?', '#']).next()?;

    (scheme.eq_ignore_ascii_case("http://") && !host.contains(['@', '\\'])).then_some(host)
}

/// What the server says when it starts fetching keys unencrypted on purpose.
/// Every time, because the setting that allows it is easy to carry from a
/// laptop to somewhere it was never meant for, and this is the one place
/// whoever runs the service there would see it. Public so a test can read it.
pub fn unencrypted_warning(host: &str) -> String {
    format!(
        "OIDC_JWKS_UNENCRYPTED is in use: the identity provider's keys are fetched from {host} over plain http://. Whoever is on the network between this service and {host} can answer with keys of their own and sign tokens this service believes, and nothing would show it. This is for a provider run for development, and for nothing else."
    )
}

impl Keys {
    /// Keys in hand, which are never fetched: what a test signs its own
    /// tokens against, with no provider and no network.
    pub fn held(keys: Vec<Jwk>) -> Keys {
        Keys(Source::Held(Arc::new(keys)))
    }

    /// The keys a provider publishes at an address. Nothing is fetched here.
    /// They are asked for when the first token arrives, kept, and asked for
    /// again when they are ten minutes old or when a token is signed with a
    /// key not among them, which is how a provider's change of keys reaches a
    /// running service.
    ///
    /// `authorities` is the PEM of the authorities believed about the
    /// provider's certificate, for an address that is HTTPS. With none, it is
    /// the public ones compiled in. Either way the machine's own list is not
    /// consulted: the image this service ships as has none, and what a
    /// service trusts should not change with the machine it lands on.
    ///
    /// The address is asked as it is written: an answer that sends the
    /// request somewhere else is not followed there. A proxy named by
    /// `HTTPS_PROXY` (or `HTTP_PROXY`, for an address that is not HTTPS) is
    /// gone through, as the HTTP client does unless told otherwise, except
    /// for an address on this machine, which no proxy can reach.
    ///
    /// An address that is not HTTPS is refused, unless it is on this machine.
    /// The keys are the whole of what this service believes: whoever can
    /// answer for that address can sign a token as anybody. Over HTTPS the
    /// answer is the provider's, or the connection fails. Over plain HTTP it
    /// is whoever is on the way, and nothing would show it. A provider one
    /// host over, inside a cluster or a private network, is not an
    /// exception: that network is exactly where somebody who is already in
    /// would stand.
    ///
    /// There is one way round that, for one case: a provider run for
    /// development in another container or on another host of a machine's
    /// own network, which has no certificate to offer. `unencrypted` is what
    /// `OIDC_JWKS_UNENCRYPTED` holds, empty when it is not set, and what it
    /// has to hold is the host of the address, exactly as the address writes
    /// it, port included. Not `true`: a switch that is on stays on when the
    /// address is changed to somewhere that matters, and nobody reads it
    /// again. A host has to be written a second time, by somebody looking at
    /// it, and the day the address points anywhere else the two no longer
    /// agree and the server stops. For the same reason the setting is
    /// refused where nothing is given up (an https:// address, or one on
    /// this machine): left behind, it would be waiting. So an address that
    /// is taken with the setting set is taken because of it, and
    /// `identify_from` warns every time it starts that way.
    pub fn at(url: &str, unencrypted: &str, authorities: Option<&[u8]>) -> Result<Keys, String> {
        let written = url;
        let url = reqwest::Url::parse(written)
            .map_err(|cause| format!("OIDC_JWKS_URL is not an address ({cause}): {written}"))?;

        // `sso.example.com:8443/certs` is an address to the reader of
        // addresses, with `sso.example.com` for its scheme. Left to start, the
        // server would answer every token with a failure and never say why.
        if !matches!(url.scheme(), "https" | "http") || url.host_str().is_none() {
            return Err(format!(
                "OIDC_JWKS_URL is not an address keys can be fetched from. It has to start with https:// and it is: {written}"
            ));
        }

        // Nothing is given up: the keys come encrypted, or from this machine.
        let safe = url.scheme() == "https" || this_machine(&url);

        if safe && !unencrypted.is_empty() {
            return Err(format!(
                "OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine: its keys come over https://, or from this machine, and nothing is given up. The setting is for a provider run for development and for nothing else, and one left behind is one waiting for the address to change. Remove it. It is: {unencrypted}"
            ));
        }

        if !safe && unencrypted.is_empty() {
            return Err(format!(
                "OIDC_JWKS_URL is an http:// address on another machine, and keys are not fetched from one: they would come unencrypted, and whoever is on the way could put their own in their place and sign tokens this service believes. It has to start with https://. An http:// address is taken only for a provider on this machine (localhost, 127.0.0.1, [::1]), or for one run for development on a host that OIDC_JWKS_UNENCRYPTED names again, and it is: {written}"
            ));
        }

        if !safe && host_as_written(written) != Some(unencrypted) {
            return Err(format!(
                "OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL. It has to be that host exactly as the address writes it, port included: what stands between http:// and the next slash. It is {unencrypted}, and the address is: {written}"
            ));
        }

        let trusted = match authorities {
            Some(pem) => reqwest::Certificate::from_pem_bundle(pem)
                .ok()
                .filter(|listed| !listed.is_empty())
                .ok_or_else(|| {
                    "OIDC_CA_FILE holds no certificate that can be read as PEM.".to_string()
                })?,
            None => webpki_root_certs::TLS_SERVER_ROOT_CERTS
                .iter()
                .filter_map(|authority| reqwest::Certificate::from_der(authority).ok())
                .collect(),
        };
        let asking = reqwest::Client::builder()
            .tls_certs_only(trusted)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(ASKED_FOR);
        let client = if this_machine(&url) {
            asking.no_proxy()
        } else {
            asking
        }
        .build()
        .map_err(|cause| format!("the HTTP client would not be made: {}", said(&cause)))?;

        Ok(Keys(Source::Remote(Arc::new(Remote {
            url,
            client,
            held: RwLock::new(Fetched::default()),
            asking: Mutex::new(()),
        }))))
    }

    /// The keys a token could have been signed with, fetching them if that
    /// is what it takes. It fails only when they could not be had.
    async fn fitting(
        &self,
        named: Option<&str>,
        algorithm: Algorithm,
    ) -> Result<Vec<Jwk>, IdentifyError> {
        match &self.0 {
            Source::Held(keys) => Ok(fitting(keys, named, algorithm)),
            Source::Remote(remote) => remote.fitting(named, algorithm).await,
        }
    }
}

/// What `OIDC_TOKEN_TYPE` asks a token's header to say it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TokenType {
    /// `at+jwt`, or `application/at+jwt`: an access token, as RFC 9068 marks one.
    AtJwt,
}

#[derive(Debug, Clone)]
pub struct Settings {
    pub issuer: String,
    pub audience: String,
    /// The provider's keys, or where to get them.
    pub keys: Keys,
    /// Where in a token the roles are, as the names to go down by.
    pub roles_claim: Vec<String>,
    /// What only a token whose header says it is taken (`OIDC_TOKEN_TYPE`).
    /// `None`, and one that says `JWT` or nothing is taken too.
    pub token_type: Option<TokenType>,
    /// The clients a token has to have been issued to
    /// (`OIDC_AUTHORIZED_PARTIES`). `None`, and a token issued to any client
    /// is taken.
    pub authorized_parties: Option<Vec<String>>,
}

/// How many reasons the server says it refused a signed token for, in one run.
pub const REFUSALS_SHOWN: usize = 20;

/// The reasons the server has already said it refused a signed token for, so
/// that it cannot be made to say them without end. Whoever holds one such
/// token (an application's user holds their own ID token) sets it off with
/// every request they care to send. So each reason is said once, and after
/// `REFUSALS_SHOWN` of them one line says the rest will not be, which is all
/// a request can then add to the output. What the line is for needs no more
/// than that: whoever runs the service is looking for why a caller who
/// signed in is told they did not, the first time it happens.
///
/// A reason is the whole line, with what the token said in it, so a second
/// client that is not on the list is a second line and the same client again
/// is none.
///
/// This is the one thing here that changes after it is made, and it is kept
/// behind `line_for`. It is shared and not copied, like the settings: every
/// resource's routes hold a copy of what identifies callers, and they count
/// together. It holds `REFUSALS_SHOWN` lines and one more, however many are
/// sent.
#[derive(Debug, Clone, Default)]
pub struct Refused(Arc<std::sync::Mutex<Vec<String>>>);

impl Refused {
    /// The line to write of a token refused for this reason, or `None` when
    /// it has been said already or no more are being said. Public so a test
    /// can count them.
    pub fn line_for(&self, why: &str) -> Option<String> {
        // A lock that another thread panicked under still guards a list that
        // is whole: a reason was pushed or it was not.
        let mut told = self.0.lock().unwrap_or_else(PoisonError::into_inner);

        if told.len() > REFUSALS_SHOWN || told.iter().any(|said| said == why) {
            return None;
        }

        told.push(why.to_string());

        Some(if told.len() > REFUSALS_SHOWN {
            no_more_refusals(REFUSALS_SHOWN)
        } else {
            why.to_string()
        })
    }
}

/// What it says in place of the next one, once, and then nothing. Public so a
/// test can read it.
pub fn no_more_refusals(shown: usize) -> String {
    format!(
        "Tokens the provider signed have been refused for {shown} different reasons since this server started, and each was said once. Others are still refused, and are no longer shown."
    )
}

/// Who sent a request, by the token it carries.
///
/// The settings are shared and not copied: every resource's routes hold one
/// of these, and the keys fetched for one are the keys the rest go by. So is
/// what has been said of the tokens refused (`Refused`).
#[derive(Debug, Clone)]
pub struct ByToken {
    settings: Arc<Settings>,
    told: Refused,
}

/// What a header says of a token that is for calling a service with (RFC 9068).
const ACCESS_TOKEN_TYPE: &str = "at+jwt";

/// And what one says that does not tell: every token is a JWT.
const TOKEN_TYPES: [&str; 2] = ["jwt", ACCESS_TOKEN_TYPE];

/// What the header's kind has to be where `OIDC_TOKEN_TYPE` says, in a
/// refusal's words.
const ASKED_OF_TYPE: &str = "OIDC_TOKEN_TYPE takes only one that says at+jwt there (or application/at+jwt), as an access token does where the provider follows RFC 9068.";

/// A header's `typ` as it is compared: a media type, read the way RFC 7515
/// (section 4.1.9) says one is written there. Its letters count whatever
/// their case, and a `typ` may leave `application/` off the front, so `JWT`
/// and `application/jwt` are one type and are compared as `jwt`.
///
/// One `application/` is taken off and no more, and only the letters A to Z
/// are lowered, which is how the TypeScript output of this file does both.
fn kind_of(typ: &str) -> String {
    let lowered = typ.to_ascii_lowercase();

    lowered
        .strip_prefix("application/")
        .map_or_else(|| lowered.clone(), str::to_string)
}

/// How much of what a token said a line of the log shows, in characters.
const SHOWN_AT_MOST: usize = 64;

/// One character of what a token said, as a line of the log writes it. The
/// characters a keyboard has (space to `~`) as they are, with a backslash
/// before a quote and before a backslash. Every other one as its number:
/// `\u` and four digits, twice for a character that takes two (an emoji),
/// which are the two numbers the TypeScript output holds it as.
///
/// What a token says is whatever somebody put in it, and it is written to
/// where the server's warnings go. A line end in it would start a second
/// line that reads as the server's own, and there are more of those than
/// `\n` (U+0085, U+2028). A character that turns the writing round (U+202E),
/// or one that moves a terminal's cursor, would have the line read as
/// something it does not say. None of them reaches the output this way.
fn written(character: char) -> String {
    match character {
        '"' | '\\' => format!("\\{character}"),
        ' '..='~' => character.to_string(),
        _ => character
            .encode_utf16(&mut [0; 2])
            .iter()
            .map(|unit| format!("\\u{unit:04x}"))
            .collect(),
    }
}

/// Text a token said, as a line of the log shows it: between quotes, on one
/// line (`written`), and its first `SHOWN_AT_MOST` characters at most, with
/// how many more there were. A token can say something as long as a request
/// may be, and a line of the log is for reading.
///
/// A character is counted as Unicode counts one (a `char`): an emoji is one,
/// is kept or left out whole, and is written as its two numbers. The
/// TypeScript output counts the same way, so the two write the same line.
fn quoted(said: &str) -> String {
    let text: String = said.chars().take(SHOWN_AT_MOST).map(written).collect();

    match said.chars().count().saturating_sub(SHOWN_AT_MOST) {
        0 => format!("\"{text}\""),
        1 => format!("\"{text}\" (and 1 more character)"),
        more => format!("\"{text}\" (and {more} more characters)"),
    }
}

/// Something a token said, as a line of the log shows it. Anything that is
/// not text is not shown: the two outputs of this file would write a number
/// two ways.
fn shown(said: &Value) -> String {
    said.as_str()
        .map_or_else(|| "something that is not text".to_string(), quoted)
}

/// Whether a token is one to call this service with: each mark this file
/// knows of a token that is for something else, looked for one after
/// another, and the first one found is why it is refused.
///
/// It is asked only of a token that has already held: signed by the provider,
/// for this service, not expired. So the reason it gives is about a token the
/// provider really issued, which is what makes it worth writing down, and
/// nobody without such a token can make the server write anything.
///
/// The header first, then the claims, then the settings that ask for more.
/// The order is the TypeScript output's, so that a token with two things
/// wrong is refused for the same one by both.
///
/// That the two outputs of this file treat a token alike holds for any token
/// a provider issues in practice, and not for every token one could sign.
/// The two read a token's JSON with two libraries, and the one used here will
/// not read some that the other will: a header member that is not the kind
/// of value that member holds (a `cty` that is a number), a name written
/// twice in one object, a number too large to be one, half of a character
/// that takes two. Such a token is no token here, and whoever sent it is
/// nobody, whatever they would be there. Neither is fooled by one: it takes
/// the provider's own key to sign it.
///
/// `said` is the header's `typ`, as the header wrote it.
///
/// Public so a test can ask it about a header and claims with no keys.
pub fn presented(
    said: Option<&str>,
    claims: &Map<String, Value>,
    token_type: Option<TokenType>,
    authorized_parties: Option<&[String]>,
) -> Result<(), String> {
    let refused =
        |why: String| Err::<(), _>(format!("A token the provider signed was refused: {why}"));
    let kind = said.map(kind_of);

    // A header that says the token is some other kind: an ID token and a
    // logout token say so where the provider marks them, and neither is `JWT`.
    if let Some(said) = said.filter(|_| {
        kind.as_deref()
            .is_some_and(|kind| !TOKEN_TYPES.contains(&kind))
    }) {
        return refused(format!(
            "its header says it is {} (\"typ\"), and this service is called with a token that says JWT or at+jwt there (with application/ before it or without), or says nothing. Any other kind is a token for something else.",
            quoted(said)
        ));
    }

    if token_type == Some(TokenType::AtJwt) && kind.as_deref() != Some(ACCESS_TOKEN_TYPE) {
        return refused(match said {
            None => format!(
                "its header does not say what kind of token it is (no \"typ\"), and {ASKED_OF_TYPE}"
            ),
            Some(said) => format!(
                "its header says it is {} (\"typ\"), and {ASKED_OF_TYPE}",
                quoted(said)
            ),
        });
    }

    // Keycloak's own word, among the claims. Exactly `Bearer`: it is the
    // provider's spelling that is held to, and not a media type to compare.
    if let Some(said) = claims
        .get("typ")
        .filter(|said| said.as_str() != Some("Bearer"))
    {
        return refused(format!(
            "it says it is {} (the \"typ\" among its claims), and this service is called with a token that says Bearer there, or says nothing. Keycloak says ID there for an ID token, and DPoP for a token that is good only with a proof this service does not check.",
            shown(said)
        ));
    }

    // Amazon Cognito's own word, among the claims, and the one mark its ID
    // token has: no `typ` in the header or among the claims, and no
    // `at_hash`. Its access token names no audience unless one was asked for,
    // so the name a service is most easily given there is the application's
    // client id, which is the audience of the ID token. This is what refuses
    // that one.
    if let Some(said) = claims
        .get("token_use")
        .filter(|said| said.as_str() != Some("access"))
    {
        return refused(format!(
            "it says it is for {} (its \"token_use\"), and this service is called with a token that says access there, or says nothing. Amazon Cognito says id there for an ID token, and marks one in no other way.",
            shown(said)
        ));
    }

    // There at all, whatever it holds: the claim is the mark.
    if let Some(hash) = ["at_hash", "c_hash"]
        .into_iter()
        .find(|name| claims.contains_key(*name))
    {
        return refused(format!(
            "it carries {hash}, which OpenID Connect puts in an ID token and in nothing else. An ID token tells an application who signed in to it, and is not what a service is called with."
        ));
    }

    // Bound to a key (RFC 7800), by whatever is in it: the thumbprint of a
    // key a DPoP proof is signed with (`jkt`), or of the certificate the
    // connection has to have been made with (`x5t#S256`). It is the provider
    // saying the token is not enough by itself. Nothing here checks the rest,
    // so taking it would make a token that was stolen as good as one that was
    // not, which is what binding it was for.
    if claims.contains_key("cnf") {
        return refused(
            "it carries \"cnf\", which binds a token to a key: it is good only with a proof that whoever sends it has that key (a DPoP proof, or the certificate the connection was made with). This service checks no such proof, and does not take a token that needs one as if it needed none."
                .to_string(),
        );
    }

    let Some(parties) = authorized_parties else {
        return Ok(());
    };
    // `azp` where the token has one, and `client_id` only where it has none:
    // a token that names two clients is held to the first, and is not let in
    // by whichever of them happens to be on the list.
    let Some((claim, party)) = ["azp", "client_id"]
        .into_iter()
        .find_map(|name| claims.get(name).map(|party| (name, party)))
    else {
        return refused(
            "it does not say which client it was issued to (no \"azp\" and no \"client_id\"), and OIDC_AUTHORIZED_PARTIES takes only a token issued to one of the clients it lists."
                .to_string(),
        );
    };

    if party
        .as_str()
        .is_some_and(|party| parties.iter().any(|listed| listed == party))
    {
        Ok(())
    } else {
        refused(format!(
            "it was issued to {} (its \"{claim}\"), which is not among OIDC_AUTHORIZED_PARTIES.",
            shown(party)
        ))
    }
}

/// The token out of an `Authorization: Bearer <token>` header, or `None`
/// when it is not one. The spaces and tabs at the header's ends are let go,
/// and nothing else is: `trim()` would also take off a next-line character,
/// which the TypeScript output of this file does not, and the two must not
/// take one request for two people. (The generated routes hand over no
/// header with such a character in it to begin with.)
fn bearer_of(authorization: &str) -> Option<&str> {
    let (scheme, rest) = authorization.trim_matches([' ', '\t']).split_once(' ')?;
    let token = rest.trim_start_matches(' ');

    (scheme.eq_ignore_ascii_case("bearer") && !token.is_empty() && !token.contains(' '))
        .then_some(token)
}

/// The roles a token says its holder has. A list of names is read as it is,
/// and a single text as names with spaces between, which is how a token
/// spells its `scope`. Anything else is no roles: a caller is never given a
/// role this could not read.
fn roles_in(claims: &Map<String, Value>, path: &[String]) -> Vec<String> {
    let Some((first, rest)) = path.split_first() else {
        return Vec::new();
    };
    let held = rest.iter().fold(claims.get(first), |held, name| {
        held.and_then(Value::as_object)
            .and_then(|held| held.get(name))
    });

    match held {
        Some(Value::Array(listed)) => listed
            .iter()
            .filter_map(|role| role.as_str().map(str::to_string))
            .collect(),
        Some(Value::String(names)) => names
            .split(' ')
            .filter(|role| !role.is_empty())
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

/// Whether a token failed to hold because of the key it was checked with and
/// not because of the token: a key the provider publishes that cannot be
/// used. That is not the caller's to fix, and is not answered as nobody.
fn key_at_fault(kind: &ErrorKind) -> bool {
    matches!(
        kind,
        ErrorKind::InvalidRsaKey(_)
            | ErrorKind::InvalidEcdsaKey
            | ErrorKind::InvalidEddsaKey
            | ErrorKind::InvalidKeyFormat
            | ErrorKind::Provider(_)
    )
}

impl Identify for ByToken {
    /// Nobody, for a request with no token and for one whose token does not
    /// hold: expired, signed by a key the provider does not publish, meant
    /// for somebody else, not a token at all. Each is the caller's to fix.
    ///
    /// It fails when the fault is not the token's. The provider's keys could
    /// not be fetched, or what came back was not keys. The request is then
    /// answered as it would be with the database down: a caller with a good
    /// token must not be told it was refused because this service could not
    /// check.
    ///
    /// Nobody, too, for a token that holds and is not one to call a service
    /// with (`presented`). It is answered as any other token that will not do
    /// is, and the caller is told nothing of why: the reason goes where the
    /// server's warnings go, each reason once (`Refused`), and never the
    /// token.
    async fn identify(
        &self,
        header: &(dyn Fn(&str) -> Option<String> + Sync),
    ) -> Result<Caller, IdentifyError> {
        let settings = &self.settings;
        let authorization = header("authorization").unwrap_or_default();
        let Some(token) = bearer_of(&authorization) else {
            return Ok(Caller::Anonymous);
        };
        // Read before anything is checked, to find which key to check with.
        // Nothing in it is believed: a signature it names that is not on the
        // list is refused here, and the key is chosen by what the key is.
        let Ok(head) = decode_header(token) else {
            return Ok(Caller::Anonymous);
        };

        if !ALGORITHMS.contains(&head.alg) {
            return Ok(Caller::Anonymous);
        }

        // One key, or the token is checked against nothing: with several
        // that fit, which one the provider meant is a guess.
        let fitting = settings.keys.fitting(head.kid.as_deref(), head.alg).await?;
        let [key] = fitting.as_slice() else {
            return Ok(Caller::Anonymous);
        };
        let key = DecodingKey::from_jwk(key).map_err(|cause| {
            format!("A key the identity provider publishes cannot be used: {cause}")
        })?;

        // The one signature the token says it carries, which is on the list
        // and is one its key is for.
        let mut expected = Validation::new(head.alg);

        expected.leeway = CLOCK_TOLERANCE_SECONDS;
        expected.validate_nbf = true;
        expected.set_issuer(&[&settings.issuer]);
        expected.set_audience(&[&settings.audience]);
        // A token has to say when it stops being good. One that does not is
        // good for ever to whoever holds a copy. And it has to say who issued
        // it and for whom: the library, left to itself, checks each of those
        // only where the token has one.
        expected.set_required_spec_claims(&["exp", "iss", "aud"]);

        match decode::<Map<String, Value>>(token, &key, &expected) {
            Ok(checked) => {
                if let Err(why) = presented(
                    head.typ.as_deref(),
                    &checked.claims,
                    settings.token_type,
                    settings.authorized_parties.as_deref(),
                ) {
                    // Said once for each reason, and not for ever: see `Refused`.
                    if let Some(line) = self.told.line_for(&why) {
                        tracing::warn!("{line}");
                    }

                    return Ok(Caller::Anonymous);
                }

                // A token that names nobody identifies nobody, however well it is signed.
                Ok(match checked.claims.get("sub").and_then(Value::as_str) {
                    Some(subject) if !subject.is_empty() => Caller::Identified {
                        subject: subject.to_string(),
                        roles: roles_in(&checked.claims, &settings.roles_claim),
                        // A token is vouched for by the provider that signed it,
                        // which is one, and is checked above. There is no second
                        // name to hold a caller to, as there is for a certificate.
                        issuer: None,
                    },
                    _ => Caller::Anonymous,
                })
            }
            Err(cause) if key_at_fault(cause.kind()) => {
                Err(format!("A key the identity provider publishes cannot be used: {cause}").into())
            }
            Err(_) => Ok(Caller::Anonymous),
        }
    }
}

/// A way of identifying callers out of settings already read. Public so a
/// test can hand it keys of its own and check what this service believes
/// without a provider.
pub fn identify_with(settings: Settings) -> ByToken {
    ByToken {
        settings: Arc::new(settings),
        told: Refused::default(),
    }
}

const SETTINGS: [&str; 3] = ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"];

/// Where the roles are when nobody says: the roles a caller has at this
/// service, which Keycloak puts under `resource_access`, under the client's
/// own name. The audience is one name to go down by, whatever is in it: a
/// name with a dot or a slash (`https://tasks.example.com`) is still one, so
/// the path is made of its three names and never written out and split.
///
/// Not `realm_access.roles`, which it once was. A realm's roles are held by
/// people for every reason the realm has, and a service that reads them
/// takes a role granted for another service as its own.
fn roles_claim_for(audience: &str) -> Vec<String> {
    ["resource_access", audience, "roles"]
        .map(str::to_string)
        .to_vec()
}

/// What `OIDC_AUTHORIZED_PARTIES` lists: client ids with commas between, the
/// spaces around each let go. `None` for a list with an entry that is empty,
/// which is what a comma too many leaves and what a setting of nothing but
/// commas is. That is refused and not passed over: a list somebody mistyped
/// is not the list they meant, and the one thing it decides is whose tokens
/// are taken.
fn parties_in(written: &str) -> Option<Vec<String>> {
    let parties: Vec<String> = written
        .split(',')
        .map(|party| party.trim_matches([' ', '\t', '\r', '\n']).to_string())
        .collect();

    parties
        .iter()
        .all(|party| !party.is_empty())
        .then_some(parties)
}

/// How to find out who sent a request, from the settings the process was
/// started with: it is handed a way to read one by name. It refuses when one
/// is missing, and names every one that is: a service that cannot tell who
/// is calling must not start as if it could.
///
/// A setting that is there and empty is one nobody set: a compose file or a
/// ConfigMap hands on a name with nothing in it. What is let go around one
/// is spaces, tabs and line ends, which is what a file leaves there, and no
/// other character, as in the TypeScript output: `trim()` would also take
/// off a next-line character, and not a byte-order mark, where JavaScript's
/// does the opposite of each.
///
/// It refuses, too, when `OIDC_TOKEN_TYPE` or `OIDC_AUTHORIZED_PARTIES`
/// holds something it cannot mean: a setting that narrows whose tokens are
/// taken, misread, is a service that takes more than whoever set it believes.
///
/// Nothing is fetched here: see `Keys::at`, which is also what refuses an
/// address the keys would come unencrypted from. Where it takes one because
/// `OIDC_JWKS_UNENCRYPTED` says to, this warns on standard error as it
/// returns, every time.
pub fn identify_from(setting: &dyn Fn(&str) -> Option<String>) -> Result<Option<ByToken>, String> {
    let read = |name: &str| {
        setting(name)
            .unwrap_or_default()
            .trim_matches([' ', '\t', '\r', '\n'])
            .to_string()
    };
    let missing: Vec<&str> = SETTINGS
        .into_iter()
        .filter(|name| read(name).is_empty())
        .collect();

    if !missing.is_empty() {
        return Err(format!(
            "This service identifies its callers and was not told how: {} {} not set. See src/auth.rs for what each one is.",
            missing.join(", "),
            if missing.len() == 1 { "is" } else { "are" }
        ));
    }

    // The two that narrow whose tokens are taken, before anything else is
    // read: in this order in the TypeScript output too, so that a service
    // with two settings wrong is told of the same one by both.
    let token_type = match read("OIDC_TOKEN_TYPE").as_str() {
        "" => None,
        "at+jwt" => Some(TokenType::AtJwt),
        other => {
            return Err(format!(
                "OIDC_TOKEN_TYPE can hold one thing, at+jwt: with it, a token is taken only when its header says it is an access token (\"typ\" of at+jwt or application/at+jwt, RFC 9068), which the provider has to be set to issue. Set it to at+jwt, or remove it and a token whose header says JWT or says nothing is taken as well. It is: {other}"
            ));
        }
    };
    let authorized = read("OIDC_AUTHORIZED_PARTIES");
    let authorized_parties = if authorized.is_empty() {
        None
    } else {
        Some(parties_in(&authorized).ok_or_else(|| {
            format!(
                "OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it. With the setting, a token is taken only when it was issued to one of those clients (\"azp\", or \"client_id\" where it has no \"azp\"), and a list with a gap in it is not the list somebody meant. Write each client id with one comma between, or remove the setting. It is: {authorized}"
            )
        })?)
    };

    let audience = read("OIDC_AUDIENCE");
    let roles_claim = read("OIDC_ROLES_CLAIM");
    let authorities = read("OIDC_CA_FILE");
    let trusted = if authorities.is_empty() {
        None
    } else {
        Some(std::fs::read(&authorities).map_err(|cause| {
            format!("OIDC_CA_FILE names {authorities}, which cannot be read ({cause}).")
        })?)
    };

    let unencrypted = read("OIDC_JWKS_UNENCRYPTED");
    let keys = Keys::at(&read("OIDC_JWKS_URL"), &unencrypted, trusted.as_deref())?;

    // Taken with the setting set is taken because of it: `Keys::at` refuses
    // the setting wherever it gives nothing up.
    if !unencrypted.is_empty() {
        tracing::warn!("{}", unencrypted_warning(&unencrypted));
    }

    Ok(Some(identify_with(Settings {
        issuer: read("OIDC_ISSUER"),
        roles_claim: if roles_claim.is_empty() {
            roles_claim_for(&audience)
        } else {
            roles_claim.split('.').map(str::to_string).collect()
        },
        audience,
        keys,
        token_type,
        authorized_parties,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Keys fetched a minute ago, so not stale, with the provider last asked
    /// so many seconds ago, and that ask failed or answered.
    fn fetched(asked: u64, failed: bool) -> Fetched {
        let ago = |seconds: u64| {
            Instant::now()
                .checked_sub(Duration::from_secs(seconds))
                .expect("a time this machine was running at")
        };

        Fetched {
            keys: Arc::new(Vec::new()),
            at: Some(ago(60)),
            asked: Some(ago(asked)),
            failed: failed.then(|| "The provider could not be reached.".to_string()),
        }
    }

    // A token naming a key that is not among those in hand.
    #[test]
    fn an_ask_that_failed_is_made_again_after_the_wait_for_a_failure() {
        assert!(fetched(6, true).wanting(false));
        assert!(!fetched(4, true).wanting(false));
        // One that was answered waits the longer time: a made-up key is
        // not a request to the provider each time it is sent.
        assert!(!fetched(6, false).wanting(false));
        assert!(fetched(31, false).wanting(false));
        // And a token whose key is held asks for nothing, whatever failed.
        assert!(!fetched(31, true).wanting(true));
    }
}
