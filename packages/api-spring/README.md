# @formationjs/api-spring

API adapter: a resource as Java classes for Spring Boot, with its model, validation, repository contract and routes.

It generates the same resource the TypeScript and Rust adapters do, over the same contract:
the same statuses, bodies, issues, filters, cursors and `ETag`s. What is known to differ is a
list, each entry pinned beside its reason, in the repository's `examples/golden-java/spec`.

The output is a project's and not a folder's: every class is under one Java package, and a
resource is written against a kit package beside it. So the adapter has a function for each
part, and `formation create --template spring-service` puts them together:

| Function               | What it writes                                                                      |
| ---------------------- | ----------------------------------------------------------------------------------- |
| `emitSpringResource`   | a resource: record, input, rules, repositories, routes, and their tests             |
| `emitSpringKit`        | the package every resource is written against, and its tests                        |
| `emitSpringApp`        | the class the service is started with, and its test                                 |
| `emitSpringOpenApi`    | the OpenAPI 3.1 document, and the route that serves it                              |
| `emitSpringMigrations` | the next migration, as a Liquibase changelog (`inLiquibase` wraps one already made) |
| `emitSpringBuild`      | the Gradle build and the service's settings; `bearerTokens` adds what checks one    |

The generated code keeps to the Java 17 language level and compiles for 17, 21 or 25. It uses
Spring Boot 4.2 on Spring MVC, and with a database Spring's `JdbcClient`, HikariCP, the
PostgreSQL driver and Liquibase 5, which is under the Functional Source License (FSL-1.1-ALv2)
and not an open-source licence. It uses no JPA and no validation library. A schema's
`pattern` is translated to `java.util.regex`, compared with JavaScript on sample text when the
class is generated, and refused by name where the two could differ.

A Java package name becomes the path of a file and a line of source. Each function takes it
through `packageProblem` and writes nothing for one that is not a package.

What it does not generate yet: lists as CSV, a followed list, a state with moves, a field only
the app can fill, sign-in, GraphQL and tools. What can be asked of it is refused by name, with
what to ask for instead, and not emitted wrong.

It takes a schema document (JSON Schema or OpenAPI) and not an authored Zod schema, which can
hold a rule as code that Java could not restate.

One package of [formation](https://github.com/Scrumrot/formationjs#readme), a compiler from a schema to the code that follows from
it: forms, an entity's routes, repository and table, and whole projects. Most people want
[`@formationjs/cli`](https://github.com/Scrumrot/formationjs/tree/main/packages/cli) rather than this package directly; this one
is published on its own so that an adapter can be written against it without a pull
request to the main repository.

MIT licensed.
