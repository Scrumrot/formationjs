---
"@formationjs/resource": minor
"@formationjs/server-kit": minor
"@formationjs/api-hono": minor
"@formationjs/api-express": minor
"@formationjs/api-fastify": minor
"@formationjs/api-axum": minor
"@formationjs/project": minor
"@formationjs/cli": minor
---

A project refuses a write that a page of another site had a browser send. It took one
before, and this changes what a project answers, so read on before you sync.

A page on any site can have a browser send a `POST` to an address it knows: a form, or
`fetch` with `mode: "no-cors"`. The browser sends it with whatever it holds for that address.
With `"auth": "client-certificate"` that is the person's certificate, so the request arrived
as theirs, and the routes read its body as JSON whatever the request called it. A record was
made. A page cannot send `Content-Type: application/json` to another site without asking
first, and nothing here answers that asking, which is why the body came as `text/plain`.

Two rules refuse it now, each enough by itself, in TypeScript and in Rust alike, whichever
way a project asks who is calling.

**The routes read a body only under its own type.** A `POST`, `PUT` or `PATCH` with a body is
read as JSON only with `Content-Type: application/json` (any case, parameters such as
`charset` allowed), and a list's import as CSV only with `text/csv`. Anything else is
answered `415` before a byte of the body is read:

```json
{
  "error": "unsupported_media_type",
  "message": "The body was not read: the request's Content-Type does not say it is one this takes. Send a record as JSON, with Content-Type: application/json."
}
```

That is what a project refuses now that it took before:

- a body with no `Content-Type` at all, which `curl -d` without `-H` does not send as JSON
  (it says `application/x-www-form-urlencoded`), and which a script may have left out;
- `text/plain`, `application/x-www-form-urlencoded`, `multipart/form-data`;
- a type that ends in `+json`, such as `application/merge-patch+json`. A `PATCH` here is
  taken as `application/json`.

The generated client, the pages and the import already send `application/json` and
`text/csv`, so an app made here is not changed by it. The OpenAPI document describes the
`415` on every operation with a body. A request is still refused for who is calling (`401`,
`403`) and for a record that is not there (`404`) before its type is asked.

This rule is generated code. An existing project gains it with `formation sync`.

**Where a browser's request arrives, a write from elsewhere is refused.** A request by any
method but `GET`, `HEAD` and `OPTIONS` is answered `403`, with `"error": "cross_site"` and a
sentence, where the browser says it comes from another site:

- with `Sec-Fetch-Site`, only `same-origin` and `none` pass. `same-site` does not: a sibling
  under the same registered name is somebody else;
- with no `Sec-Fetch-Site` and an `Origin`, the `Origin` has to be the host the request was
  addressed to (`Host`), under `http` or `https`;
- with neither, it passes. A program that is no browser sends neither, and is not what this
  is about: `curl`, a script and another service go on as before.

It is the rule Go's `http.CrossOriginProtection` keeps. No setting turns it off, and there is
no list of other origins to let in: a page of another origin that is to write here calls
from its own server, or is served from this origin. It is kept by what serves the app
(`src/front.ts`, or `src/listen.rs` in a Rust project) and by the service's own listener
(`src/listen.ts`, `src/listen.rs`), from one writing of it: `src/cross-site.ts`, or
`src/cross_site.rs`. The two are held to one table of cases by their tests.

This rule is in files a project is created with, which `formation sync` does not write.
A project created before this has the first rule after a sync and not this one, until it is
upgraded:

```bash
npx @formationjs/cli@latest upgrade --dry-run    # what would change, and what would not
npx @formationjs/cli@latest upgrade
```

That adds `src/cross-site.ts` and its test (`src/cross_site.rs` and `tests/cross_site.rs`
in a Rust project), and takes the listener and what serves the app with the rule in them
(`src/listen.ts`, `src/front.ts`, `src/listen.rs`, `src/lib.rs`), merging where the
project edited one.

A resource can no longer be called `UNSUPPORTED`: the generated handlers now declare a
constant of that name, and `formation add` refuses it as it refuses `Record`
(`resource/name-reserved`).

One test of an existing Rust project fails after a sync alone:
`a_body_that_is_not_json_is_told_so` in `tests/app.rs` sends its broken body with no
`Content-Type`, and is now answered `415` where it expects `400`. The upgrade brings the
test as it is now. By hand, add `.header(header::CONTENT_TYPE, "application/json")` to its
request. An existing TypeScript project's own tests pass after a sync as they are.

The development server of a full-stack project gives no page of another origin leave to
ask (`cors: false` in the created `vite.config.ts`). Left as Vite has it, a page on another
port of the same machine could read the service's answers as whoever is developing. Nothing
deployed was affected. A project that exists gets this by `formation upgrade`.
