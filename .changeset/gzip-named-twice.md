---
"@formationjs/project": patch
---

Full-stack apps: a request that names gzip more than once and refuses it once is sent the
file as it is. `Accept-Encoding: gzip, gzip;q=0` does not say which of the two was meant,
and the first naming settled it: the caller was sent the compressed copy. One refusal among
the namings is now a refusal, in the TypeScript web server and in the Rust one.
