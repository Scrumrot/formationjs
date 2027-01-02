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

#[path = "../linked/src/graphql/mod.rs"]
pub mod graphql;

// The same over the resources above, which have a field of every kind between
// them, and point at nothing.
#[path = "graphql/mod.rs"]
pub mod own_graphql;

// And a project whose lists can be followed, as `formation sync` wrote it in
// followed/ (see `generate.mjs`). Its config puts its modules a folder down
// (`src/followed`), so that they are `crate::followed::...` here and stand
// beside the linked project's and not in their place.
//
// In a file of its own (`followed.rs`) and not between braces here. A path
// given inside braces is read from a folder named for the module, which this
// crate does not have: Windows finds the file all the same, and Linux does not.
pub mod followed;

// And the linked project again, asking who is calling and putting what is read
// on record, with a graph that does both, in guarded/. In a file of its own for
// the same reason.
pub mod guarded;

// And four of its resources once more, under the same rules and with reads on
// record, as a federated subgraph, in joined/. All of it is `formation sync`'s, the
// graph too.
#[path = "../joined/src/joined/mod.rs"]
pub mod joined;
