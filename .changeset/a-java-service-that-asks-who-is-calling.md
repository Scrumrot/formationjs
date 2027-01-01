---
"@formationjs/api-spring": minor
"@formationjs/registry": minor
"@formationjs/project": minor
"@formationjs/cli": minor
"@formationjs/mcp": minor
"create-formation": minor
---

A Java service that authenticates its callers. `formation create my-api --template
spring-service --auth oidc` checks a bearer token against an identity provider's published
keys, and `--auth client-certificate` reads whose certificate the proxy in front checked. Both
go by the settings the TypeScript and Rust templates have, answer `/whoami`, and do not start
with a setting that is missing. `oidc` adds one library to the build, Spring Security's token
decoder, and none of its filters.

A created Java service also refuses a write a browser sends for a page of another site, as the
other two do. In a template, a folder named `{{package}}` is written as the folders of a Java
project's package.
