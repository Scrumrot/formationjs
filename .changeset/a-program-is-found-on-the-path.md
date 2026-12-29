---
"@formationjs/cli": patch
---

On Windows, `formation` no longer starts a `git.exe` or a `rustfmt.exe` that lies in the project. It starts both by name in the project's folder, and Windows looks in that folder before the search path, so a program of that name in a project ran in place of the real one: at `formation upgrade` for `git`, and at any run that writes Rust for `rustfmt`. A project's files are not all your own. A template writes some, and so does whoever a repository was cloned from.

Each is now looked for on the search path alone and started by its whole path. An entry of the search path that is no whole path (`.`, an empty one, `bin`) is passed over on every system, since it means a folder under wherever the run happens to be. Where the only `git` or `rustfmt` you have is reached through such an entry, the run goes on as it does on a machine without one, and says so.
