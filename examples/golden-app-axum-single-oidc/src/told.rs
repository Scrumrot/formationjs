// What the app is told where it runs, and where else it may speak to. This
// file is yours.
//
// The program serves the app (`src/web.rs`), and writes into the page, as it
// serves it, a `<meta>` for each thing this file says: so that one built
// image is deployed in one place and in another, and only its settings
// differ. The app reads one by its name: `served("the-name")`, in
// `web/src/web/served.ts`.
//
// Here that is where somebody signs in (`web/src/web/session.ts` reads the
// three names below). The service checks tokens from one provider, which it
// is told as `OIDC_ISSUER` (`src/auth.rs`), and that setting is read here
// too, from the same process's settings: the app cannot be sent to sign in at
// one provider while the service takes another's tokens.
//
//     OIDC_ISSUER     the provider, exactly as its tokens name it. The
//                     service does not start without it
//     OIDC_CLIENT_ID  the name the app goes by at the provider: a public
//                     client, which has no secret
//     OIDC_SCOPE      optional. What to ask for. The app asks for `openid`
//                     when it is told nothing
//
// The app sends requests to the provider: it asks where to send the browser,
// and hands over the code the browser comes back with. A page is served with
// a policy that names every place it may send requests to, so the provider's
// origin is named in it, from `OIDC_ISSUER`. A provider that takes a code at
// another origin than its issuer's needs that one listed in `WEB_CONNECT`.
//
// To add something of your own: a name in `TOLD` and the setting it is read
// from, and `served("the-name")` in the app to read it. Nothing told is a
// secret, and nothing that is one may be added: the page is sent to anyone
// who asks for it.

use url::Url;

use crate::web::{is_origin, set, shown};

/// The name the app reads each by, and the setting it is read from here.
const TOLD: [(&str, &str); 3] = [
    ("oidc-issuer", "OIDC_ISSUER"),
    ("oidc-client-id", "OIDC_CLIENT_ID"),
    ("oidc-scope", "OIDC_SCOPE"),
];

/// What the app is told: a name, and what is said under it, for each.
///
/// One that is not set is not said at all, and not said as nothing: the app
/// then falls back to what it was built with (`VITE_OIDC_CLIENT_ID`), where
/// an empty answer would have been taken for the answer. What is said is the
/// setting as `src/auth.rs` reads it, with what a file leaves around one let
/// go. The app holds the provider to naming itself by exactly these letters,
/// as the service holds a token to, and the two must not differ by a space.
pub fn told_from(setting: &dyn Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    TOLD.iter()
        .filter_map(|(name, from)| set(setting, from).map(|value| (name.to_string(), value)))
        .collect()
}

/// Where the provider is, as a policy names a place: its scheme, host and
/// port, and nothing of its path. `None` where it is nowhere a policy can
/// name.
///
/// Asked of the `url` crate, which is what reads the address as a browser
/// will, and then held to the same letters as an origin somebody listed
/// (`is_origin`): what comes back is written into a header between other
/// rules of the policy, and an address may hold what would end one rule and
/// begin another. `https://sso.example.com;script-src/` is an address.
///
/// Not one with a `*` in its host, which `is_origin` lets a listed origin
/// begin with. A provider is one place, and an address reads `*.example.com`
/// as a host like any other: named in the policy, it let the page send
/// requests to every host under that name.
fn origin_of(issuer: &str) -> Option<String> {
    let address = Url::parse(issuer).ok()?;
    let origin = address.origin();

    (matches!(address.scheme(), "https" | "http") && origin.is_tuple())
        .then(|| origin.ascii_serialization())
        .filter(|origin| is_origin(origin) && !origin.contains('*'))
}

/// Whether an address has a name or a password in it: what stands before an
/// `@`, as in `https://name:password@sso.example.com`. One that is no
/// address at all is taken to, where it has an `@` in it: what cannot be
/// read cannot be asked, and `https://name:password@host:99999` is one that
/// does, which was shown in the refusal with its password.
fn holds_credentials(issuer: &str) -> bool {
    Url::parse(issuer).map_or_else(
        |_| issuer.contains('@'),
        |address| !address.username().is_empty() || address.password().is_some(),
    )
}

/// Whether a provider is asked over plain http somewhere other than this
/// machine. The app asks one over http only at `localhost` or `127.0.0.1`
/// (`overHttp`, in `web/src/web/session.ts`), which is how one is run while
/// developing, and refuses any other before it has sent a request.
fn over_http_elsewhere(issuer: &str) -> bool {
    Url::parse(issuer).is_ok_and(|address| {
        address.scheme() == "http" && !matches!(address.host_str(), Some("localhost" | "127.0.0.1"))
    })
}

/// The origins the app has to be able to send requests to because of what it
/// is told, which it may then speak to beside its own and the ones
/// `WEB_CONNECT` lists (`speaks_to_from`, in `src/web.rs`): the provider's.
///
/// An `Err` is a provider at an address no policy can name, in words for
/// whoever starts the server. Refused, and not left out: with the provider
/// missing from the policy the browser refuses every request the app sends
/// it, and what somebody sees is an app that cannot sign anybody in and does
/// not say why. The service has nothing against such an address. It is this
/// program serving the app that cannot be done, so it is said only where
/// there is an app to serve.
///
/// So is a provider whose address has a name or a password in it. The app is
/// told the setting as it stands (`told_from`), in a page sent to anyone who
/// asks, and a policy would name the place without them and let the page be
/// served. That refusal does not show the setting, as every other does: it
/// is written where the server's lines go, and what it would show is the
/// password.
pub fn also_speaks_to(setting: &dyn Fn(&str) -> Option<String>) -> Result<Vec<String>, String> {
    let Some(issuer) = set(setting, "OIDC_ISSUER") else {
        // Nothing to name. The service does not start without one, and says
        // so itself (`src/auth.rs`).
        return Ok(Vec::new());
    };

    if holds_credentials(&issuer) {
        return Err(
            "OIDC_ISSUER has a name or a password in it, before an @, and is not shown here for that reason. The app is told where to sign in by the page it is served with, and that page is sent to anyone who asks for it: what the setting holds would be written into it. A provider is named by the address its tokens carry as iss, which has neither. Leave WEB_ROOT unset to start the API alone, which serves no page.".to_string(),
        );
    }

    origin_of(&issuer).map(|origin| vec![origin]).ok_or_else(|| {
        format!(
            "OIDC_ISSUER is {}. The app signs in there, and sends requests there to do it, so the page it is served with has to name the provider among the places it may send requests to: and a page's policy cannot name this one. What it can name is https or http, then ://, a host written in letters, digits, - and dots, and a port where there is one: the provider at https://sso.example.com/realms/app is named as https://sso.example.com. Leave WEB_ROOT unset to start the API alone, which serves no page.",
            shown(&issuer)
        )
    })
}

/// What to say as the server starts, a line for each thing about these
/// settings that will keep the app from signing anybody in. Said and not
/// refused. An app built with `VITE_OIDC_CLIENT_ID` carries its own name,
/// and is served as it is. And a provider over plain http that is not on
/// this machine is one the service takes tokens from when it is told to
/// (`OIDC_JWKS_UNENCRYPTED`), for callers that are not this app: refusing
/// it here would stop a service that works because of a page that does not.
///
/// A missing `OIDC_ISSUER` has no line here. Without it nothing is served at
/// all.
pub fn unsaid(setting: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    let nameless = set(setting, "OIDC_CLIENT_ID").is_none().then(|| {
        "OIDC_CLIENT_ID is not set: the app is not told the name it goes by at the provider. It will sign in under the one it was built with (VITE_OIDC_CLIENT_ID), and say it has not been told where to send anybody, if it was built with none.".to_string()
    });
    let unasked = set(setting, "OIDC_ISSUER")
        .filter(|issuer| over_http_elsewhere(issuer))
        .map(|_| {
            "OIDC_ISSUER is over plain http and is not on this machine: the app will sign nobody in there. It asks a provider over http only at localhost or 127.0.0.1, which is how one is run while developing, and any other has to be https. The service takes that provider's tokens as it is told to, whoever sends them.".to_string()
        });

    [nameless, unasked].into_iter().flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::{also_speaks_to, told_from, unsaid};

    const ISSUER: &str = "https://sso.example.com/realms/app";

    /// A setting read by name out of the ones a process was started with.
    fn holding(pairs: &'static [(&'static str, &'static str)]) -> impl Fn(&str) -> Option<String> {
        move |name| {
            pairs
                .iter()
                .find(|(held, _)| *held == name)
                .map(|(_, value)| value.to_string())
        }
    }

    fn said(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect()
    }

    #[test]
    fn the_app_is_told_where_to_sign_in_by_the_names_it_reads() {
        assert_eq!(
            told_from(&holding(&[
                ("OIDC_ISSUER", ISSUER),
                ("OIDC_CLIENT_ID", "web"),
                ("OIDC_SCOPE", "openid profile"),
                // Not the app's to know: who a token must be meant for is
                // the service's own name.
                ("OIDC_AUDIENCE", "this-api"),
            ])),
            said(&[
                ("oidc-issuer", ISSUER),
                ("oidc-client-id", "web"),
                ("oidc-scope", "openid profile"),
            ])
        );
    }

    // Unset, or there and empty: not said, so the app goes by what it was
    // built with and not by an empty answer.
    #[test]
    fn a_setting_that_is_not_set_is_not_said_at_all() {
        assert_eq!(told_from(&holding(&[])), Vec::new());
        assert_eq!(
            told_from(&holding(&[
                ("OIDC_ISSUER", ISSUER),
                ("OIDC_CLIENT_ID", ""),
                ("OIDC_SCOPE", " \t"),
            ])),
            said(&[("oidc-issuer", ISSUER)])
        );
    }

    // As `src/auth.rs` reads the same setting: the app compares what the
    // provider calls itself with this, letter for letter.
    #[test]
    fn what_is_said_is_the_setting_without_what_a_file_leaves_around_one() {
        assert_eq!(
            told_from(&holding(&[
                ("OIDC_ISSUER", " https://sso.example.com/realms/app\r\n"),
                ("OIDC_CLIENT_ID", "\tweb "),
            ])),
            said(&[("oidc-issuer", ISSUER), ("oidc-client-id", "web")])
        );
    }

    #[test]
    fn the_app_may_speak_to_the_provider_by_its_origin_and_not_its_path() {
        let at = |issuer: &'static str| {
            also_speaks_to(&move |name| (name == "OIDC_ISSUER").then(|| issuer.to_string()))
        };

        assert_eq!(at(ISSUER), Ok(vec!["https://sso.example.com".to_string()]));
        // A port that is not the scheme's own is part of where it is, and
        // one that is the scheme's own is not written.
        assert_eq!(
            at("https://sso.example.com:8443/realms/app"),
            Ok(vec!["https://sso.example.com:8443".to_string()])
        );
        assert_eq!(
            at("https://sso.example.com:443/"),
            Ok(vec!["https://sso.example.com".to_string()])
        );
        // The one this project develops against. And one only a cluster can
        // reach, which a policy can name whatever the app makes of it: that
        // is warned of, and not refused (`unsaid`).
        assert_eq!(
            at("http://127.0.0.1:9090"),
            Ok(vec!["http://127.0.0.1:9090".to_string()])
        );
        assert_eq!(
            at("http://keycloak:8080/realms/app"),
            Ok(vec!["http://keycloak:8080".to_string()])
        );
        // As a browser reads it: a host is one host however it is written.
        assert_eq!(
            at("https://SSO.Example.com/realms/app"),
            Ok(vec!["https://sso.example.com".to_string()])
        );
        // Nobody to speak to where nobody was named: the service is what
        // refuses to start, and says which setting.
        assert_eq!(also_speaks_to(&|_| None), Ok(Vec::new()));
        assert_eq!(at(" \n"), Ok(Vec::new()));
    }

    // Each of these is read as an address by something. None is a place a
    // policy can name, and two of them would have written a rule of their
    // own into it.
    #[test]
    fn a_provider_a_policy_cannot_name_is_refused_and_never_written_into_one() {
        for issuer in [
            "sso.example.com/realms/app",
            "not an address",
            "urn:example:provider",
            "ftp://sso.example.com/realms/app",
            "file:///etc/provider",
            "https://[::1]:8443/realms/app",
            "https://sso.example.com;script-src/realms/app",
            "https://sso.example.com,*/realms/app",
            "https://'unsafe-inline'/",
            "https://*/realms/app",
            "https://sso.example.com./realms/app",
        ] {
            let refused =
                also_speaks_to(&move |name| (name == "OIDC_ISSUER").then(|| issuer.to_string()))
                    .expect_err(issuer);

            assert!(
                refused.starts_with(&format!(
                    "OIDC_ISSUER is {}. The app signs in there",
                    serde_json::Value::from(issuer)
                )),
                "{refused}"
            );
            assert!(
                refused.ends_with(
                    "Leave WEB_ROOT unset to start the API alone, which serves no page."
                ),
                "{refused}"
            );
        }
    }

    // The page would have carried them to anyone who asked for it. And the
    // refusal is written where the server's lines go, so it shows none of
    // the setting, the host included.
    #[test]
    fn a_provider_with_a_name_or_a_password_in_its_address_is_refused_and_not_shown() {
        for issuer in [
            "https://admin:hunter2@sso.example.com/realms/app",
            "https://admin@sso.example.com/realms/app",
            "https://:hunter2@sso.example.com/realms/app",
            "http://admin:hunter2@127.0.0.1:9090",
            // No address at all, the port being past what one has: it cannot
            // be asked what it holds, and is not shown.
            "https://admin:hunter2@sso.example.com:99999/realms/app",
        ] {
            let refused =
                also_speaks_to(&move |name| (name == "OIDC_ISSUER").then(|| issuer.to_string()))
                    .expect_err(issuer);

            assert!(
                refused.starts_with("OIDC_ISSUER has a name or a password in it"),
                "{refused}"
            );
            assert!(
                refused.ends_with(
                    "Leave WEB_ROOT unset to start the API alone, which serves no page."
                ),
                "{refused}"
            );
            for held in ["admin", "hunter2", "sso.example.com", "127.0.0.1"] {
                assert!(!refused.contains(held), "{refused}");
            }
        }

        // An @ further on is part of a path, and names nobody.
        assert_eq!(
            also_speaks_to(&|name| {
                (name == "OIDC_ISSUER").then(|| "https://sso.example.com/realms/@app".to_string())
            }),
            Ok(vec!["https://sso.example.com".to_string()])
        );
    }

    // A listed origin may begin `*.`; a provider is one place, and named in
    // the policy this one let the page speak to every host under the name.
    #[test]
    fn a_provider_at_every_host_under_a_name_is_refused() {
        let refused = also_speaks_to(&|name| {
            (name == "OIDC_ISSUER").then(|| "https://*.example.com/realms/app".to_string())
        })
        .expect_err("a provider no policy should name");

        assert!(refused.starts_with("OIDC_ISSUER is "), "{refused}");
        assert!(refused.contains("*.example.com"), "{refused}");
    }

    // The app refuses such a provider before it has asked it anything, and
    // what somebody would see is a page that signs nobody in.
    #[test]
    fn a_provider_over_plain_http_that_is_not_on_this_machine_is_said() {
        let said_of = |issuer: &'static str| {
            unsaid(&move |name| match name {
                "OIDC_ISSUER" => Some(issuer.to_string()),
                "OIDC_CLIENT_ID" => Some("web".to_string()),
                _ => None,
            })
        };

        for issuer in [
            "http://keycloak:8080/realms/app",
            "http://sso.example.com/realms/app",
            "http://10.0.0.7:8080",
        ] {
            let lines = said_of(issuer);

            assert_eq!(lines.len(), 1, "{issuer}");
            assert!(
                lines[0].starts_with("OIDC_ISSUER is over plain http and is not on this machine: "),
                "{}",
                lines[0]
            );
        }
        for issuer in [
            ISSUER,
            "http://localhost:9090/realms/app",
            "http://127.0.0.1:9090",
            "https://keycloak:8443/realms/app",
        ] {
            assert_eq!(said_of(issuer), Vec::<String>::new(), "{issuer}");
        }
    }

    #[test]
    fn a_missing_client_name_is_said_once_and_a_missing_scope_is_not() {
        let line = unsaid(&holding(&[("OIDC_ISSUER", ISSUER)]));

        assert_eq!(line.len(), 1);
        assert!(
            line[0].starts_with("OIDC_CLIENT_ID is not set: "),
            "{}",
            line[0]
        );
        assert_eq!(
            unsaid(&holding(&[
                ("OIDC_ISSUER", ISSUER),
                ("OIDC_CLIENT_ID", " ")
            ])),
            line
        );
        // The scope has a default in the app, and nothing is wanting without
        // one.
        assert_eq!(
            unsaid(&holding(&[
                ("OIDC_ISSUER", ISSUER),
                ("OIDC_CLIENT_ID", "web")
            ])),
            Vec::<String>::new()
        );
    }
}
