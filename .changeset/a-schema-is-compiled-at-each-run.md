---
"@formationjs/cli": patch
"@formationjs/ingest-zod": patch
---

A Zod schema is compiled at each run. The loader kept its compiled copies in the folder for temporary files, and ran the ones it found there. On a machine with several users that is a folder they all write in, so a copy could be somebody else's. A run that reads a Zod schema takes about 0.15 seconds longer.
