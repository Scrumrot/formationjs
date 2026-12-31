---
"@formationjs/project": minor
"@formationjs/cli": minor
---

A template may carry the Gradle Wrapper's jar, at `gradle/wrapper/gradle-wrapper.jar`,
where its SHA-256 is the one Gradle published for 9.9.4. Any other file that is not text is
refused as before. A file a template begins with `#!` is written as one that may be run.
And `--api axum` on a template in another language now names the template that is written
for it.

The file beside the jar is held as well: `gradle/wrapper/gradle-wrapper.properties` has
to name one `distributionUrl` at `https://services.gradle.org/distributions/` and hold
one `distributionSha256Sum`, in plain `key=value` lines. No other file of a template may
be at a path that ends as the jar's does.

`formation upgrade` asks again whether the project's name can be one in a Rust or a Java
project. The name is read there from the project's own manifest, which is a file somebody
may have changed, and a template's files are written with it.
