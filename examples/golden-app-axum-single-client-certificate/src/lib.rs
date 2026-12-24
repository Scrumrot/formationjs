// The crate's modules. A library, with the server in `main.rs` beside it,
// because that is the shape a Rust service has: what a library declares `pub`
// is its interface, the tests in `tests/` can reach it, and none of it is
// reported as unused for the binary not happening to call it.
//
// `app` and everything under `resources` are generated: `formation sync`
// writes them from `formation.config.json` and the schemas it names. This
// file, `auth`, `cross_site`, `database`, `listen`, `logging`, `settings` and
// `timeout` are yours.
//
// So are `web`, the built app as this program serves it once it is told where
// that is, and `told`, what the app is told where it runs.

pub mod app;
pub mod auth;
pub mod cross_site;
pub mod database;
pub mod listen;
pub mod logging;
pub mod resources;
pub mod settings;
pub mod timeout;
pub mod told;
pub mod web;
