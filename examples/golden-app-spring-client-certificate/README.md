# golden-app-spring-client-certificate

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

With `"auth"` set, these need a caller: [Who is calling](#who-is-calling).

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

| Path                                             | What it is                                                           | Who owns it                          |
| ------------------------------------------------ | -------------------------------------------------------------------- | ------------------------------------ |
| `schemas/`                                       | one schema per entity: the description everything follows from       | you                                  |
| `formation.config.json`                          | which schemas are resources, and what each is generated for          | you                                  |
| `src/main/java/.../<resource>/`                  | a resource: types, validation, repositories, routes                  | generated                            |
| `src/main/java/.../kit/`                         | what every resource is written against                               | generated                            |
| `src/main/java/.../Application.java`             | the class the service is started with                                | generated                            |
| `src/main/java/.../CrossSite.java`               | refuses a write from another site                                    | you                                  |
| `src/main/java/.../SignIn.java`                  | who is calling, where `"auth"` says to ask, with the classes it uses | you                                  |
| `src/test/java/`                                 | a test of each of those                                              | as what it tests                     |
| `src/main/resources/openapi.json`                | the API's description                                                | generated                            |
| `src/main/resources/db/changelog/`               | how the database gets from one version of the schemas to the next    | each migration once written is yours |
| `.../db/changelog/migrations/snapshot.json`      | the tables the last migration left behind                            | formation: commit it, never edit it  |
| `src/main/resources/application*.properties`     | the service's settings                                               | you                                  |
| `build.gradle`, `settings.gradle`                | the build                                                            | you                                  |
| `gradle.properties`                              | the Java release the classes are compiled for                        | you                                  |
| `gradle.lockfile`, `buildscript-gradle.lockfile` | the version of every library, Spring Boot's own choices included     | Gradle: commit them                  |
| `gradlew`, `gradlew.bat`, `gradle/wrapper/`      | the Gradle Wrapper                                                   | Gradle                               |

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
java -jar build/libs/golden-app-spring-client-certificate-0.0.1.jar --spring.profiles.active=migrate   # applies what is pending, and ends
java -jar build/libs/golden-app-spring-client-certificate-0.0.1.jar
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

`"auth"` under `"server"` in `formation.config.json` says whether this service authenticates
its callers, and each resource's `"access"` says who may do what to it:

```json
{
  "server": { "auth": "oidc" },
  "resources": [
    { "schema": "schemas/task.json", "access": { "read": "signed-in", "write": ["maintainer"] } }
  ]
}
```

| `"auth"`             | What it means                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `none`               | Nobody is asked who they are, and every route is open. No resource has an `"access"`.                                              |
| `oidc`               | OpenID Connect. Every request carries a bearer token an identity provider signed, and the service checks it.                       |
| `client-certificate` | Mutual TLS, ended by a proxy in front. It checks the caller's certificate, and says whose it was in a header.                      |
| left out             | The project has a way of its own: a bean of `com.example.golden.kit.Identify`. Until there is one, nobody is known to the service. |

A rule is `"anyone"`, `"signed-in"` or a list of roles, any one of which is enough, for `"read"`
and `"write"` or for one operation by name. `"records"` says which of its records a caller is
given. A caller the service could not identify is answered 401, and one who holds none of the
roles an operation asks for 403. With `oidc` or `client-certificate`, `GET /whoami` answers who
the service takes the caller to be, as JSON.

`SignIn.java`, beside `Application.java`, is what says who is calling. It and the classes it uses
are yours, with their tests. The settings are read from the environment as the service starts,
and it does not start with one that is missing or cannot mean what it says. A setting that is
there and empty is one nobody set. The jar's `migrate` profile asks for none of them.

A header that says who is calling counts only when it arrives once and holds nothing but
printable ASCII, spaces and tabs. Any other is read as one that was not sent.

### A bearer token (`"auth": "oidc"`)

`ByToken.java` checks a token's signature against the provider's published keys, and that it
comes from the provider this service trusts, is meant for this service and has not expired.

| Setting                   | What it is                                                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER`             | required. The provider, exactly as its tokens name it (`iss`)                                                                                 |
| `OIDC_AUDIENCE`           | required. Who a token must be meant for (`aud`): this service's own name at the provider, and not an application's client id                  |
| `OIDC_JWKS_URL`           | required. Where the provider publishes its signing keys, over `https://`                                                                      |
| `OIDC_ROLES_CLAIM`        | optional. Where in a token the roles are, as a dotted path. Left out, `roles` under `OIDC_AUDIENCE`'s name under `resource_access` (Keycloak) |
| `OIDC_TOKEN_TYPE`         | optional. `at+jwt`, to take a token only when its header says it is an access token (RFC 9068)                                                |
| `OIDC_AUTHORIZED_PARTIES` | optional. The client ids whose tokens are taken, with commas between: a token's `azp`, or its `client_id` where it has no `azp`               |
| `OIDC_CA_FILE`            | optional. A PEM file of the authorities believed about the provider's certificate, in place of the ones the Java that runs the service trusts |
| `OIDC_JWKS_UNENCRYPTED`   | optional, and for development only: the host of an `http://` address of keys on another machine, said again (`keycloak:8080`)                 |

```bash
OIDC_ISSUER=https://id.example.com/realms/main \
OIDC_AUDIENCE=golden-app-spring-client-certificate \
OIDC_JWKS_URL=https://id.example.com/realms/main/protocol/openid-connect/certs \
  ./gradlew bootRun
curl -H "authorization: Bearer $TOKEN" localhost:8080/whoami
```

- **Signatures** taken are RS256, RS384, RS512, PS256, PS384, PS512, ES256, ES384 and ES512. One
  made with a shared secret (HS256) is never believed, nor is `none`. EdDSA is not taken: the
  library that checks signatures needs another one for it. An RSA key under 2048 bits is not used,
  nor is a key that says of itself that it has expired, is not yet good or was revoked.
- **Time.** A token has to say when it expires. The two clocks may disagree by 5 seconds.
- **The keys** are fetched when the first token arrives and kept for ten minutes. They are asked
  for again sooner when a token names a key that is not among them, at most every thirty seconds.
  When they cannot be had, a request that carries a token is answered 500 and not 401: the caller
  was not refused, the service could not check.
- **Who waits for the keys.** A request waits for them on one of the server's threads, so the
  waiting is held down. From the ninth minute one request asks for new keys while every other
  goes on with the ones there are. At most 64 requests wait at once for keys there are none of,
  and one more is answered 500 at once: a provider that is slow to answer does not leave the
  service with no thread for the routes that ask for no token. `WAITING_AT_MOST` in
  `ProviderKeys.java` is the number, for a server given fewer threads than Tomcat's 200.
- **Where the keys are.** An address that is not `https://` is taken only on
  this machine, or with `OIDC_JWKS_UNENCRYPTED`, and that warns each time the service starts.
- **Which token.** A provider signs ID tokens with the same keys, and one is not permission to
  call a service. `TokenKind.java` has the marks an ID token is known by, and refuses each. It
  also refuses a token that is bound to a key (`cnf`), since this service checks no such proof. An
  ID token with no mark on it is refused by its audience, so give the service a name of its own at
  the provider. Where the provider knows the application and the service as one thing, nothing
  here closes it: register the service on its own.
- **What is logged.** Why a token the provider signed was refused, once for each reason and for
  the first twenty. Never the token, and never whose it was. The caller is told nothing of why.

The check is made by Spring Security's token decoder (`spring-security-oauth2-jose` in
`build.gradle`) and nothing else of Spring Security is here: no filter stands in front of the
routes. It has not been run against a real identity provider. The tests sign tokens with keys
made for the test.

### A client certificate (`"auth": "client-certificate"`)

`ByCertificate.java` checks nothing itself. A proxy in front (a gateway, an Ingress controller, a
load balancer) ends the TLS connection, checks the caller's certificate, a smart card's for one,
and writes whose it was in headers. This service reads them.

| Setting                       | What it is                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `CLIENT_CERT_SUBJECT_HEADER`  | required. The header the proxy writes the certificate's subject in                                                         |
| `CLIENT_CERT_ISSUER_HEADER`   | with the next, or not at all. The header it writes the certificate's issuer in                                             |
| `CLIENT_CERT_ISSUERS`         | with the one before, or not at all. The issuers whose certificates count, as a JSON list of names                          |
| `CLIENT_CERT_VERIFIED_HEADER` | optional. The header in which the proxy says whether the certificate held, for a proxy that passes a request on either way |
| `CLIENT_CERT_VERIFIED_VALUE`  | optional, and only with the one before. What that header says of one that held. Default `SUCCESS`, which is nginx's word   |
| `CLIENT_CERT_ROLES`           | optional. Who has which roles, as JSON: `{ "<subject>": ["maintainer"] }`                                                  |

```bash
CLIENT_CERT_SUBJECT_HEADER=x-client-subject \
CLIENT_CERT_ISSUER_HEADER=x-client-issuer \
CLIENT_CERT_ISSUERS='["CN=MY AUTHORITY"]' \
  ./gradlew bootRun
curl -H 'x-client-subject: CN=ME' -H 'x-client-issuer: CN=MY AUTHORITY' localhost:8080/whoami
```

- **The service believes those headers, so whoever can send it one is whoever they say they
  are.** Nothing but the proxy may reach the service, and the proxy has to write each header
  itself on every request, over what a client sent under the same name. Neither can be checked
  from inside. Send a request through the proxy with the subject's header set to somebody else,
  and see who `/whoami` says you are: it has to be you. Then the issuer's header, the same way.
- **Say whose certificates count.** A subject is only a name, and any authority in the proxy's
  trust bundle can write any subject. With `CLIENT_CERT_ISSUERS` set, a caller is somebody only
  when the issuer the proxy names is one of those, compared whole. Without it the service warns
  each time it starts that every issuer is taken.
- **The caller is the subject**, whole and exactly as the proxy wrote it. That is what `/whoami`
  answers, what the audit record holds and what `CLIENT_CERT_ROLES` is written against. Somebody
  who is not listed there is signed in with no roles.

This has not been run behind a real proxy. The tests stand where one would be and write what one
writes.

### A way of your own

Take `"auth"` out of the config, state the rules, and supply one bean of
`com.example.golden.kit.Identify`, which is given a request's headers and returns a `Caller`. Check a
token's signature, issuer, audience and expiry there, and do not trust a header a client could
have sent itself. `/whoami` is generated only for the two ways above.

**To start asking in a project that was created open**, set `"auth"`, give every resource an
`"access"`, and run `formation sync` and then `formation upgrade`, which writes `SignIn.java` and
the classes it uses, and for `oidc` changes `build.gradle` and `gradle.lockfile`.

### On record

Each attempt to change a record is written to standard output as a line of JSON
(`"log": "audit"`), with who made it. A bean of `com.example.golden.kit.Audit` sends the entries
elsewhere.

## A write from another site

A page on any site can have a browser send a request to an address it knows, and the browser sends
a person's certificate with it, whichever page asked (cross-site request forgery). `CrossSite.java`
answers 403 to a request by any method but `GET`, `HEAD` and `OPTIONS` that a browser says came
from another site: by `Sec-Fetch-Site`, and by `Origin` against `Host` where a browser sends no
such header. A program that is no browser sends neither and is not affected. The routes refuse
such a write too: a body is read only where its `Content-Type` is `application/json`, which no
page can send to another site unasked. So do not add a CORS filter that lets every origin in.

## What is not here yet

A health check, a container image, deployment files, a CI workflow, lists as CSV, lists that
can be followed, states with moves, GraphQL, tools for an agent, and a web app. A config or a
schema that asks for one is refused by name, and nothing is written.
