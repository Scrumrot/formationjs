// Not generated. The golden resources, each a module `formation resource
// --api axum` wrote: see `generate.mjs`, which writes them again, and CI,
// which fails when what it writes is not what is committed.
//
// A library, with the server in `main.rs` beside it, because that is the
// shape a Rust service has: what a library declares `pub` is its interface,
// and is not reported as unused for the binary not happening to call it.

pub mod books;
pub mod devices;
pub mod oddities;
pub mod orders;
pub mod products;
pub mod seats;
pub mod tags;
pub mod tokens;
pub mod visits;

// And a project whose records point at each other, as `formation sync` wrote
// it in linked/ (see `generate.mjs`). Its app module names its resources as
// `crate::resources::...`, which is where a created project has them, so the
// two are taken in at the crate's root, under those names.
#[path = "../linked/src/resources/mod.rs"]
pub mod resources;

#[path = "../linked/src/app.rs"]
pub mod app;
