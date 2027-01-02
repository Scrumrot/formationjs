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
| `Dockerfile`, `.dockerignore`                    | the image the service ships as                                       | you                                  |
| `compose.yaml`                                   | that image beside a Postgres, on one machine                         | you                                  |
| `deploy/kubernetes/`                             | the service as a cluster runs it                                     | you                                  |
| `.github/workflows/ci.yml`                       | the checks each push and pull request goes through                   | you                                  |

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
- **A migration that is killed** part way (out of memory, or its machine gone) leaves Liquibase's
  lock taken. That lock is a row in the table `databasechangeloglock`, and not one the database
  lets go of with the connection. The next run waits five minutes for it and ends with
  `Could not acquire change log lock`. Once no migration is running, let it go by hand:
  `update databasechangeloglock set locked = false, lockgranted = null, lockedby = null where id = 1;`
  Two migrations started together are safe: the second waits for the first.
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

## GraphQL

With `"graphql": "graph"` under `"server"` in `formation.config.json` it answers GraphQL as
well, at `POST /graphql`: queries and mutations over the same records, by the same handlers.
`formation create --graphql graph` sets it. To add it here, set the key, run
`npx @formationjs/cli sync`, and add the library it then names under `dependencies` in
`build.gradle`, with no version:

```groovy
implementation 'com.graphql-java:graphql-java'
```

Then write the lock files again, which has to reach Maven Central:
`./gradlew dependencies --write-locks`. Until both are done the service does not compile, and
every sync says which is missing. The schema is `src/main/resources/schema.graphqls`, and what
answers it is in the kit (`Graph`, and the classes named after it).

Who may call, which records are theirs, what is put on record, the limit on a body, the time a
body has to arrive and the refusal of a write from another site are what they are for a route.
`GraphqlTest` holds that: it starts the service, asks it over GraphQL and by the routes, and
compares the answers and the entries. A record that cannot be written is that field's error, with
the route's own body under `extensions`, and the response itself is a `200`.

The graph asks the generated routes of a resource and no others. A controller of your own for
the same records, under rules of its own, is not reached through `/graphql`.

With `"subgraph"` in place of `"graph"` it is a federated subgraph (Apollo Federation 2): one of
several services whose schemas a gateway joins into one. It answers the same, and three things
besides. Its schema marks each type that can be read by its key (`@key`). `_service` answers that
schema to anybody. `_entities` answers the records a gateway names by their keys, each as a read by
the resource's own handler, under the same rules and with the same entry on record, and no more
than 201 in one request. It needs the same library and no other.

Keep a subgraph on a network only the gateway is on, and have the gateway pass on who is calling as
a client would say it, since this service decides for itself who may read what.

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

## Whether it is up, and how it stops

The **health check** is two addresses, open to anyone whatever `"auth"` says. Nobody is asked who
they are, and nothing is put on record.

| Address             | What it says                                              | Answers                                  |
| ------------------- | --------------------------------------------------------- | ---------------------------------------- |
| `GET /health`       | the process is up (liveness). It asks nothing of anything | 200 `{"ok":true}`                        |
| `GET /health/ready` | send it requests (readiness)                              | 200 `{"ok":true}`, or 503 `{"ok":false}` |

It is not ready while the database does not answer, and from the moment it is told to stop. In
memory there is no database to ask. The answer never says why. The log does, once as the
database goes away and once as it comes back, and that line says it by the code the database gave
and not in the database's words. Two other lines do use those words, and they can name the
database's host, its port and the user: the connection pool's own warning, about once a minute
while the database is away, and the error of a request that failed for want of it. The password
is in none of them.

The database is asked over a connection of its own, so a service whose ten connections are all at
work is still ready. That connection is told what the pool is told (`spring.datasource.hikari.*`),
so it signs in as a request does. It is asked once a second at the most, however many ask. One
that does not answer is given up on after about two seconds, and only the one question waits for
that: whoever asks meanwhile is told the last answer at once.
Something else the service cannot do without is added as a bean of `com.example.golden.kit.Ready`.

**Told to stop** (SIGTERM), the service does four things in this order (graceful shutdown):

1. It goes on answering for `DRAIN_SECONDS`, and asks each client to close its connection. What
   sends it requests may take a moment to hear that it is leaving. Unset, this is 0. It is a whole
   number from 0 to 3600, and the service does not start with anything else.
2. It takes no new request, and answers the ones in flight for 30 seconds at the most
   (`spring.lifecycle.timeout-per-shutdown-phase` in `application.properties`).
3. It stops Tomcat and closes its connections to the database. A request that is still not
   answered is lost.
4. It ends with 143, which is how Java says it was asked to.

Whatever runs the service has to wait for all of that before it kills it. `compose.yaml` and
`deploy/kubernetes/base/api.yaml` give it 60 seconds: 5 to go on answering on Kubernetes, 30 for
what is in flight, 20 allowed for the third step, and a margin. Raise it with `DRAIN_SECONDS`.

A request has no time limit of its own. How long a statement may take is the database's to say:
`application.properties` has the line for it.

## In a container

```bash
docker compose up --build     # http://localhost:8080
```

builds the image and runs it beside a Postgres, with the migrations as a step of their own before
the service starts. The image is built with Amazon Corretto 17, by this project's own Gradle
Wrapper and from its lock files, and holds the jar and a Java without a compiler. To migrate with
it, give it one argument: `--spring.profiles.active=migrate`.

- **Who it runs as.** User 10001, which is not root and has no name. It writes to `/tmp` and
  nowhere else, so the rest can be read-only (`docker run --read-only --tmpfs /tmp`). The service
  needs no shell. Amazon's image has one all the same, and there is no official Corretto 17 image
  without.
- **Memory.** Java's heap may take half of the memory the container is given
  (`-XX:MaxRAMPercentage=50` in the `Dockerfile`). The other half is for what is not the heap. So
  give the container a limit, and change that one number. A service that runs out of heap ends and
  is started again.
- **Encryption.** The Postgres in `compose.yaml` offers a post-quantum key exchange and a
  classical one. Java 17 has only classical ones, so the service uses that. With the first alone it
  could not connect. The service encrypts where the database can, and logs a warning as it starts
  where it cannot. For a database on a network you do not own, put `?sslmode=verify-full` in `DATABASE_URL`.
- **The workflow** (`.github/workflows/ci.yml`) runs `./gradlew check` against a Postgres, and
  builds the image. It names each action by its commit, with the release in a comment: a tag can
  be pointed at other code tomorrow. To move one, change the commit and the comment together.
- **Another release of Java.** Change `javaRelease` in `gradle.properties`, both images in the
  `Dockerfile`, and `java-version` in `.github/workflows/ci.yml`.

**Who is calling** is told to a container as it is to the jar: each setting in its environment.
`compose.yaml` hands on the ones in your shell or in a `.env` file beside it. For `OIDC_CA_FILE`
the container also needs the file. Put it at `deploy/identity-ca.pem`, take the `#` off the lines
under `volumes` in `compose.yaml`, and set `OIDC_CA_FILE=/etc/identity-ca/ca.pem`. The headers a
client certificate is read from are the proxy's to write, and nothing in `compose.yaml` is that
proxy. Publish the service to the proxy alone: whoever else reaches it can write them too.

## On Kubernetes

`deploy/kubernetes/base` is what is the same on every cluster: two servers behind a Service, the
migrations as a Job, a namespace that refuses a pod with more privileges than these have, and
network policies that let the pods reach nothing but what is named. `deploy/kubernetes/local` is an
overlay for a cluster on your own machine, with a Postgres.

```bash
docker build --tag golden-app-spring-client-certificate:local .
kubectl delete job golden-app-spring-client-certificate-migrate --namespace golden-app-spring-client-certificate --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/local
kubectl wait --for=condition=complete job/golden-app-spring-client-certificate-migrate --namespace golden-app-spring-client-certificate
kubectl rollout status deployment/golden-app-spring-client-certificate --namespace golden-app-spring-client-certificate
kubectl port-forward service/golden-app-spring-client-certificate 8080:80 --namespace golden-app-spring-client-certificate
```

Between the first two lines, put the image where the cluster can see it: `kind load docker-image
golden-app-spring-client-certificate:local`, `k3d image import golden-app-spring-client-certificate:local`, or nothing on Docker Desktop.

- **The database** is in a Secret named `golden-app-spring-client-certificate-database`: under `url` where it is, with no
  password in it, and under `password` the password, which the pods are given as a file. A
  deployment makes its own, in an overlay of its own. The top of `base/kustomization.yaml` shows
  the shape.
- **The probes.** A server is sent requests while `/health/ready` answers 200, and is started
  again when `/health` stops answering. So while the database is away no server is sent any.
  `base/api.yaml` says what to change for the servers to go on answering.
- **Memory.** A server asks for 384Mi and may not pass 768Mi. The service as it was created used
  about 155Mi with nothing to do and 320Mi with two hundred callers at once. Watch yours
  (`kubectl top pod`), and change the limit in your overlay: the heap follows it.
- **Who is calling.** The settings are the keys of a ConfigMap named `golden-app-spring-client-certificate-identity`.
  `base/identity.yaml` has one written out, and `local/identity.yaml` is where it goes on a cluster
  of your own. The file `OIDC_CA_FILE` names is a second ConfigMap, `golden-app-spring-client-certificate-identity-ca`, which
  the pods find at `/etc/identity-ca/ca.pem`. With `oidc` the cluster refuses one policy until you
  have written where your provider is, at the end of `base/identity.yaml`. With
  `client-certificate`, the policy that lets the proxy in and nobody else is there to fill in.
- **Whether your cluster enforces the policies.** One that does not takes them and says nothing.
  This asks for the database from outside the project, and `no response` is the right answer:

  ```bash
  kubectl run stranger --namespace default --rm --attach --restart=Never --image=postgres:18 \
    --command -- pg_isready --host=golden-app-spring-client-certificate-postgres.golden-app-spring-client-certificate --timeout=5
  ```

Nothing here has been applied to a cluster yet. That the files are well formed is checked, and
that the image runs as they have it run is too: as that user, on a read-only file system, in that
much memory. An Ingress or a gateway, its certificate and the policy that lets it in are yours to
add. The files for AWS that formation's TypeScript and Rust services have (Terraform, and an
overlay that goes with it) are not built for Java yet.

## What is not here yet

Deployment files for AWS, a check of the libraries against known vulnerabilities, a time limit on a
request, lists as CSV, lists that can be followed, states with moves, tools for an agent, and a web
app. A config or a schema that asks for one of formation's own features is refused by name, and
nothing is written.
