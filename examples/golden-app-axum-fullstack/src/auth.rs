// How this service finds out who is calling. As created, it does not:
// formation.config.json says `"auth": "none"`, every route is open, and the
// app is handed no way to identify anyone.
//
// To change that, three things change together:
//
//   1. formation.config.json: set `"auth"` under "server" (`oidc` or
//      `client-certificate`), and give every resource an `"access"`, such as
//      { "read": "signed-in", "write": ["maintainer"] }.
//   2. `formation sync`: the routes are regenerated to ask who is calling.
//   3. This file: make `identify_from` return how. `formation create --auth
//      oidc` writes a project in which this file checks a token an identity
//      provider signed, and whose `Cargo.toml` names the crates that takes.
//      `formation create --auth client-certificate` writes one in which it
//      reads whose certificate a proxy in front says a request came with.
//      Either is the place to start from.
//
// The server will not start half way. With `"auth"` set and this function
// still returning nothing, `src/main.rs` stops and says so: the alternative
// is a service whose every guarded route answers 401 to everybody.

use crate::app::Unidentified;

/// How to find out who sent a request, from the settings the process was
/// started with (it is handed a way to read one by name), or `None` when this
/// service does not ask. An `Err` is a setting that is missing or wrong, in
/// words for whoever starts the server.
///
/// What it returns is anything that is an `app::Identify`. `Unidentified` is
/// named here only because a `None` has to be a `None` of something.
pub fn identify_from(
    _setting: &dyn Fn(&str) -> Option<String>,
) -> Result<Option<Unidentified>, String> {
    Ok(None)
}
