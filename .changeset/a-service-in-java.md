---
"@formationjs/api-spring": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
"create-formation": minor
---

A service in Java. `formation create my-api --template spring-service` writes the
tasks API on Spring Boot and Postgres as a Gradle project, and `formation sync` and
`formation add` keep it in step. `./gradlew check` compiles it, runs the generated tests
and fails under 80% coverage, which a created project passes as it is. The Java package is
`--java-package` (`javaPackage` in the MCP tool `create_project`), or the project's name.

With no `DATABASE_URL` it keeps its records in memory and says so.
`DATABASE_PASSWORD_FILE` names a file the password is read from. Sign-in, a web app, a
typed client, GraphQL, tools, CSV, a followed list, a state with moves and a field only
the app can fill are not built for Java yet, and each is refused by name before a file is
written.
