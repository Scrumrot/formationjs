---
"@formationjs/client-fetch": patch
"@formationjs/cli": patch
---

A program can follow a list for as long as it runs. The generated client of a followed list has `followOn({ filter, from }, onEvent, signal)`, which makes one connection after another and tells each state of a record once. `follow` is one connection, which the service closes every quarter of an hour, and the next one tells some records again. A script had to write the loop around it, and one that did answered the same message twice. `followOn` goes on from the place it got to, at once after a connection that was closed in order, and after a wait where one was cut, the service is full or cannot be reached. `from` is `"now"`, `"start"` or a date and time. It comes back when its signal is aborted, or with an answer that trying again would not better.

The client's `headers` may be a function that returns a promise, so that a token is renewed for each request without another client. An object, or a function that returns one, works as before.

**In a project you have,** the next `sync` writes `client.ts` again for every resource. Code of your own that writes out a whole client of a followed list as an object, in a test for example, has one more method to give.
