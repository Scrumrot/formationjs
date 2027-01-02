---
"@formationjs/api-spring": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
---

A project in Java can ask for GraphQL: `"graphql": "graph"` under `"server"` is taken beside
`"api": "spring"`, and `formation create --template spring-service --graphql graph` makes a
project with it. `"subgraph"` stays refused beside Spring.

- `POST /graphql` is a controller beside the routes, so the limit on a body, the refusal of an
  address not written as its own and the filter that refuses a write from another site cover
  it. Who is calling, the access and record rules and the audit record are the routes' own.
- The library that reads GraphQL, `com.graphql-java:graphql-java`, is in `build.gradle` and
  `gradle.lockfile` of a project created with GraphQL, and in no other project.
- In a project that is there already, set the key and run `formation sync`. It warns with
  `graphql/package-missing` at `build.gradle` until that asks for the library, and then at
  `gradle.lockfile` until `./gradlew dependencies --write-locks` has been run.
- The project gets a test, `GraphqlTest`, that starts the service and compares what it answers,
  stores and puts on record over GraphQL and by the routes.
- A resource or a description at `/graphql` is refused by name.
- The graph asks the handlers of the routes its schema was written from, and of no class
  that is not one of them. Spring hands it every `Routes` there is, and a controller of a project's own for the
  same resource could take the place of the generated one, with its rules. Two sets of
  handlers for one resource now stop the service as it starts.
- `graphql`, `org.dataloader` and `org.reactivestreams` are refused as a project's package:
  they are where the library's classes are.

A Java project that does not ask for GraphQL is written what it was, but for one line of the
README and a section in it that says how to turn GraphQL on.

`@formationjs/api-spring`: `GRAPHQL_LIBRARY`, `GRAPHQL_DEPENDENCIES` and `GRAPHQL_LOCKED` are
what a project's two files have for it. `emitSpringGraph` writes `GraphqlTest` too, and with no
resource at all is refused as `graphql/nothing-to-ask`.
