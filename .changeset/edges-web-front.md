---
"@formationjs/project": patch
---

The web front of a full-stack project checks the settings it writes into a page before it
starts. `WEB_CONNECT` must be origins and nothing else (`https://sso.example.com`, or
`https://*.example.com`), and `OIDC_ISSUER` must name an origin and hold no name or
password: anything else stops the process with a line saying which setting and why, where
it used to go into the page's content security policy as written. A setting with spaces
around it is read without them.

It also ends an answer that the service left half said. Where the service closed its
connection in the middle of an answer, the browser waited for the rest for ever. And a
browser that says `gzip;q=0` is no longer sent gzip.

In the client-certificate sign-in of both languages, `CLIENT_CERT_VERIFIED_VALUE` set to
the empty text is read as not set, and so as `SUCCESS`: empty, it matched a request with no
such header at all.
