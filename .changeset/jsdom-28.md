---
"@formationjs/project": patch
---

A full-stack project is created with jsdom `^28.1.0` for its page tests, where it had `^26.1.0`. jsdom 26
depended on `whatwg-encoding`, so every `npm install` of a new project printed a warning that the package is
deprecated; jsdom 28 does not depend on it, and the warning is gone. 28.1.0 is the newest jsdom that runs on
Node 22.12, which a created project still asks for.
