// Not generated. The joined project's two modules, under the names its own files
// call them by: `crate::joined::resources` and `crate::joined::app`. What answers
// GraphQL is a child of the app module (`crate::joined::app::graphql`), since
// `formation sync` wrote all of it.
//
// Here, beside them, and not in src/ as the guarded project's is. Rust looks for
// the children of a file it is given the path of beside that file, and those of a
// file it finds by name in the folder of that name, which is where sync puts
// src/app/graphql. So it is this file that is given by its path (src/lib.rs).

pub mod app;
pub mod resources;
