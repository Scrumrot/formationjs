---
"@formationjs/project": patch
---

Full-stack apps: the web server reads `Accept-Encoding` alike in TypeScript and Rust. Rust now
reads `GZIP` in capitals, and takes `q= 0`, `q=0.0000` and `q=NaN` for no weight rather
than a refusal, as TypeScript did. TypeScript now reads a line holding a byte past ASCII as
nothing, as Rust did.
