# golden-app-spring

An HTTP API in Java, on Spring Boot (Java) and Postgres, created with
[formation](https://github.com/Scrumrot/formationjs).

```bash
./gradlew bootRun     # http://localhost:8080, keeping its records in memory
./gradlew check       # compiles it, runs the tests and checks their coverage
```

On Windows, `.\gradlew.bat` in place of `./gradlew`. The Gradle Wrapper downloads Gradle the
first time and checks what it got against the SHA-256 in
`gradle/wrapper/gradle-wrapper.properties`. The machine needs a JDK, 17 or newer, and nothing
else.

```bash
curl localhost:8080/tasks
curl -X POST localhost:8080/tasks -H 'content-type: application/json' -d '{"title":"Write the docs"}'
curl 'localhost:8080/tasks?done=false&limit=10'
curl -X PATCH localhost:8080/tasks/<id> -H 'content-type: application/json' -d '{"done":true}'
curl localhost:8080/openapi.json     # the API, described: OpenAPI 3.1
```

The routes answer as formation's TypeScript and Rust services do: the same statuses, bodies,
filters, ranges, sorts, cursors and `ETag`s. `/openapi.json` lists what each resource takes.

`./gradlew bootRun` listens on this machine alone. `SERVER_ADDRESS` and `SERVER_PORT` say
otherwise, and they are Spring's own names: whatever Spring reads from the environment or a
properties file, this service reads too. The jar listens on every address unless it is told not
to, which is what a container needs.

## What is here

| Path                                             | What it is                                                        | Who owns it                          |
| ------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------ |
| `schemas/`                                       | one schema per entity: the description everything follows from    | you                                  |
| `formation.config.json`                          | which schemas are resources, and what each is generated for       | you                                  |
| `src/main/java/.../<resource>/`                  | a resource: types, validation, repositories, routes               | generated                            |
| `src/main/java/.../kit/`                         | what every resource is written against                            | generated                            |
| `src/main/java/.../Application.java`             | the class the service is started with                             | generated                            |
| `src/test/java/`                                 | a test of each of those                                           | generated                            |
| `src/main/resources/openapi.json`                | the API's description                                             | generated                            |
| `src/main/resources/db/changelog/`               | how the database gets from one version of the schemas to the next | each migration once written is yours |
| `.../db/changelog/migrations/snapshot.json`      | the tables the last migration left behind                         | formation: commit it, never edit it  |
| `src/main/resources/application*.properties`     | the service's settings                                            | you                                  |
| `build.gradle`, `settings.gradle`                | the build                                                         | you                                  |
| `gradle.properties`                              | the Java release the classes are compiled for                     | you                                  |
| `gradle.lockfile`, `buildscript-gradle.lockfile` | the version of every library, Spring Boot's own choices included  | Gradle: commit them                  |
| `gradlew`, `gradlew.bat`, `gradle/wrapper/`      | the Gradle Wrapper                                                | Gradle                               |

The classes are in the package `com.example.golden`. `"out"` in `formation.config.json` is its folder.

Code of your own goes in a file beside a generated one, and not in it. A `@Configuration` or a
controller anywhere under `com.example.golden` is found by Spring as the generated ones are. formation
records what it wrote in `.formation/manifest.json`: syncing again regenerates the files you
have not touched and refuses, writing nothing, if you have edited one it would change (`--force`
overwrites). Commit the manifest.

`formation upgrade` brings the files that are yours up to a newer formation's and keeps your
changes: it says of each file what it did, and leaves for you what it could not put together.

Made on Windows, the repository does not know that `gradlew` is a program. Say so once, or a
build on Linux cannot start it: `git update-index --chmod=+x gradlew`.

## Changing it

formation is a command, not a dependency of this build. With Node installed:

```bash
npx @formationjs/cli add schemas/customer.json    # a new resource, from a schema
npx @formationjs/cli sync                         # after editing a schema or the config
```

Each writes the resource's classes and their tests, the description, and, where a table changed,
the next migration. A schema is a JSON Schema or an OpenAPI document. Read a migration before
you apply it: a change that could lose data says so in the file.

**The Java release** is `javaRelease` in `gradle.properties`: 17, 21 or 25. The source is the
same for each. The JDK that builds the service has to be that release or a newer one.

**A dependency** is added in `build.gradle`, and the lock files are then written again:
`./gradlew dependencies --write-locks`. A build that asks for what they do not hold fails.

## The database

With `DATABASE_URL` set, the service keeps its records in that Postgres. Without it, it keeps
them in memory, says so in a warning as it starts, and loses them when it stops.

```bash
export DATABASE_URL='postgres://app:secret@localhost:5432/app'
./gradlew bootJar
java -jar build/libs/golden-app-spring-0.0.1.jar --spring.profiles.active=migrate   # applies what is pending, and ends
java -jar build/libs/golden-app-spring-0.0.1.jar
```

- **Migrations** are SQL files in `src/main/resources/db/changelog/migrations/`, one Liquibase
  changeset each. The service does not apply them as it starts, and does not start on a database
  that is behind: it names what is pending. So the service can sign in as a user who may not
  change tables. One that a database has had must stay as it was: Liquibase keeps its checksum.
- **The password** can be in a file. `DATABASE_PASSWORD_FILE` names one that holds the password
  and nothing else, beside a `DATABASE_URL` that names a user and no password. It is read again
  for each connection the service opens, so a password that is changed there is used without a
  restart. The service does not start with the password given both ways, or with a file and no
  `DATABASE_URL`.
- **Liquibase 5** is under FSL-1.1-ALv2, which is not an open-source licence. It may be used for
  anything but a product that competes with Liquibase. `build.gradle` says where it comes in.

## The tests

`./gradlew check` runs the generated tests: each resource through its routes with an example
record made from its schema, the kit, and the service started as a whole. It fails where fewer
than 80% of the lines or of the branches were reached. A project passes that from its first
build, with no test of yours. Code you add is counted with the rest.

With `TEST_DATABASE_URL` set to a Postgres, the same tests also run over the Postgres
repositories, each in a schema of its own that is dropped afterwards. Without it they are left
out and the build says so. Where `CI` is set, a build without it fails.

The coverage report SonarQube reads is `build/reports/jacoco/test/jacocoTestReport.xml`, written
by each `check`. Set `sonar.coverage.jacoco.xmlReportPaths` to it where the scanner is not told.

## Who is calling

As created, the routes are open to anyone. To say who may do what, state `"access"` in each
resource's entry in `formation.config.json` (`"anyone"`, `"signed-in"` or a list of roles, for
`"read"` and `"write"`) and sync. formation generates no sign-in for Java yet, so the project
supplies the part that finds out who is calling: one bean of `com.example.golden.kit.Identify`, which
is given a request's headers and returns a `Caller`. Until there is one nobody is known, and a
route that is not open to anyone answers 401. Check a token's signature, issuer, audience and
expiry there, and do not trust a header a client could have sent itself.

Each attempt to change a record is written to standard output as a line of JSON
(`"log": "audit"`). A bean of `com.example.golden.kit.Audit` sends the entries elsewhere.

## What is not here yet

A health check, a container image, deployment files, a CI workflow, sign-in, lists as CSV, lists
that can be followed, states with moves, GraphQL, tools for an agent, and a web app. A config or a
schema that asks for one is refused by name, and nothing is written.
