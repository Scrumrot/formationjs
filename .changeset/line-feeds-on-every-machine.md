---
"@formationjs/project": patch
"@formationjs/cli": patch
---

A created project has a `.gitattributes` that keeps its text files with a line feed on every machine. Without one, the first commit on Windows warned once for each file ("LF will be replaced by CRLF"), about 170 times, and a fresh clone there had every generated file with the other line ending, which the next `sync` took for changed and wrote again. A project made before this can add the one line itself: `* text=auto eol=lf`.

The READMEs say two things they left out. Under the first commands: that a project which asks who is calling answers them 401 as they stand, and where it is told what each has to carry. Beside "A page of your own": how to put a page of the project's own in place of the generated page for one record, with a page that does it, and what the project's tests then ask of it.
