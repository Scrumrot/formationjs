---
"@formationjs/api-spring": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

A Java service has what it takes to be deployed. `GET /health` says the process is up, as in
the other languages, and `GET /health/ready` says whether to send it requests: it is 503
while the database does not answer, and from the moment the service is told to stop. Both are
open to anyone, put nothing on record and never say why. `formation sync` refuses a resource
or a description at either path.

Told to stop, the service goes on answering for `DRAIN_SECONDS`, answers the requests in
flight for 30 seconds at the most, and then closes its connections to the database.

`formation create --template spring-service` also writes a `Dockerfile` on Amazon Corretto
17, a `compose.yaml` with Postgres, a CI workflow, and Kubernetes files for a cluster of your
own. There are no files for AWS yet.
