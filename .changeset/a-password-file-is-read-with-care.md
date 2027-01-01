---
"@formationjs/project": patch
---

The TypeScript and the Rust service read `DATABASE_PASSWORD_FILE` as the Java one does.
What the setting holds is repeated in a message only where it is a path from a root: a
password has been given for the name of its file before now, and the message is written
to a log. No more than 64 KiB of the file is read, and a longer one is refused as a file
that holds something else, where it was read whole each time a connection was opened
(TypeScript) or every five seconds (Rust). A project gets this at `formation upgrade`.
