// What the app is told where it runs. This file is yours.
//
// The program serves the app (`src/web.rs`), and writes into the page, as it
// serves it, a `<meta>` for each thing this file says: so that one built
// image is deployed in one place and in another, and only its settings
// differ. The app reads one by its name: `served("the-name")`, in
// `web/src/web/served.ts`.
//
// This project's routes are open (`"auth": "none"`, in formation.config.json):
// nobody signs in, so there is nowhere to tell the app to send them, and
// nothing here. This file says that, in the shape `src/web.rs` asks in. A
// project created to sign people in has another in its place, which reads
// where from the settings the service itself is started with.
//
// To add something of your own: a name in `told_from` and the setting it is
// read from, and `served("the-name")` in the app to read it. Nothing told is
// a secret, and nothing that is one may be added: the page is sent to anyone
// who asks for it.

/// What the app is told: a name, and what is said under it, for each.
pub fn told_from(_setting: &dyn Fn(&str) -> Option<String>) -> Vec<(String, String)> {
    Vec::new()
}

/// The origins the app has to be able to send requests to because of what it
/// is told, which it may then speak to beside its own and the ones
/// `WEB_CONNECT` lists (`speaks_to_from`, in `src/web.rs`). Each is written
/// into the page's policy, so each has to be an origin and nothing else
/// (`is_origin`, there). An `Err` is a setting that names a place no policy
/// can, in words for whoever starts the server.
pub fn also_speaks_to(_setting: &dyn Fn(&str) -> Option<String>) -> Result<Vec<String>, String> {
    Ok(Vec::new())
}

/// What to say as the server starts, a line for each setting the app will
/// want and was not given. Said and not refused: the site is served.
pub fn unsaid(_setting: &dyn Fn(&str) -> Option<String>) -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::{also_speaks_to, told_from, unsaid};

    // Whatever the process was started with: a setting of a project that
    // signs people in, left in a shell, tells this one's app nothing.
    #[test]
    fn nothing_is_told_and_nowhere_more_is_spoken_to() {
        let set = |name: &str| match name {
            "OIDC_ISSUER" => Some("https://sso.example.com/realms/app".to_string()),
            "OIDC_CLIENT_ID" => Some("web".to_string()),
            _ => None,
        };

        assert_eq!(told_from(&set), Vec::new());
        assert_eq!(also_speaks_to(&set), Ok(Vec::new()));
        assert_eq!(unsaid(&set), Vec::<String>::new());
        assert_eq!(unsaid(&|_| None), Vec::<String>::new());
    }
}
