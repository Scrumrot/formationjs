---
title: Signing in
description:
  Create a project that asks who is calling, by a token from an OpenID Connect provider or
  by a certificate a proxy checked, and say who may do what.
sidebar:
  order: 5
---

A project can be created to ask who is calling. After this page you can choose how a caller
is identified, write the rules for who may read, write and delete each
[resource](/formationjs/reference/glossary/#resource) (one kind of record, such as a task,
with the code that serves it), keep people to their own records, and tell a deployed project
where its identity provider is.

## In short

What a project that asks who is calling does for you:

- **It asks on every request.** The rules are checked in the code that answers each request,
  before that code does anything else.
- **Nothing is allowed by being left out.** A resource with no rule stops the generator
  before it writes a file.
- **A page on another site cannot write through a signed-in person's browser.** Such a
  request is refused.
- **Every attempt to change a record is logged**, the ones a rule refused too.
  [Who changed what](/formationjs/guides/who-changed-what/) is about that log.
- **`npm test` holds every operation to its rule**, so a rule that is no longer enforced is
  found by a test and not by a caller.

What is left to you:

- The identity provider, or the proxy that checks certificates, and who holds which role.
- With certificates: making sure nothing but the proxy can reach the project.
- Who may read the logs.
- A run against your own provider. The token checks have been run against a stand-in, and
  not against a real identity provider.

## Choosing how a caller is identified

```bash
npx create-formation@latest my-app --template fullstack --auth oidc
```

| `--auth`             | How a caller is identified                                                                |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `none`               | Nobody is asked, and every route is open. The default.                                    |
| `oidc`               | A request carries a token signed by an identity provider, as `Authorization: Bearer ...`. |
| `client-certificate` | A proxy in front checks the caller's certificate, and says whose it was in a header.      |

- Choose `oidc` if people sign in through a provider such as Keycloak, Entra ID or Okta.
- Choose `client-certificate` if each caller has a certificate (a smart card's, say) and a
  proxy or a load balancer in front of the project checks it.
- Choose `none` only if anybody who can reach the service may use it.

All five templates take `--auth`.

## Who may do what

Each resource in
[`formation.config.json`](/formationjs/reference/glossary/#formation-config-json), the file
that lists a project's resources and choices, has an
[`access`](/formationjs/reference/glossary/#access) rule: who may do what with it.

```json
{
  "server": { "auth": "oidc" },
  "resources": [
    {
      "schema": "schemas/task.json",
      "access": {
        "list": "anyone",
        "read": "signed-in",
        "write": ["maintainer"],
        "delete": ["admin"]
      }
    }
  ]
}
```

- A rule is `"anyone"`, `"signed-in"` (whoever the service could identify), or a list of
  roles, any one of which is enough.
- `"read"` covers reading one record and listing records. `"write"` covers creating,
  changing and deleting. To treat one operation differently, name it: `"list"`, `"read"`,
  `"create"`, `"update"` or `"delete"`. In the example, `"list": "anyone"` is the rule for
  listing, so `"read"` is left with reading one record. `"delete": ["admin"]` is the rule
  for deleting, so `"write"` is left with creating and changing. A `PATCH` is an update.
- **Nothing is allowed by being left out.** With `auth` set, a resource with no `access`, or
  an operation no rule covers, stops [`npm run sync`](/formationjs/reference/glossary/#sync)
  with nothing written. An `access` in a project whose `auth` is `none` is refused too,
  since nothing would enforce it.
- `formation add` gives a new resource `{ "read": "signed-in", "write": "signed-in" }` and
  says so. Tighten it in the config and run `npm run sync`, which writes the generated code
  again from the schemas and the config.

The rules are checked in the generated
[handlers](/formationjs/reference/glossary/#handlers), the code that decides what each route
answers. A handler checks its rule before it does anything else, so the rules hold under
every framework. A caller the service cannot identify is answered `401`. A caller it can
identify, who holds none of the roles asked for, is answered `403`. `/health` and
`/openapi.json` stay open.

A project that asks also answers `GET /whoami`, to anyone, with who it takes the caller to
be: `{ "kind": "anonymous" }`, or
`{ "kind": "identified", "subject": "...", "roles": [...] }`. The `subject` is the caller's
name as the provider or the certificate gives it. The app asks `/whoami` rather than reading
roles out of a token, so it shows a page or a button only to somebody the service's own rule
lets through. The service still decides.

`npm test` holds every operation to its rule: each one not open to anyone answers `401` to a
caller it cannot identify, and each one that names roles answers `403` to a caller who holds
none.

## Whose record it is

An `access` rule is about an operation on a resource. It knows nothing of the record: with
`"write": "signed-in"`, anybody signed in may change anybody's note. Which records a caller
is given is said beside it, under [`records`](/formationjs/reference/glossary/#records).

Say each note belongs to whoever wrote it. Two things are written. In the
[schema](/formationjs/reference/glossary/#schema), a field the server fills with who created
the record:

```json
{
  "title": "Note",
  "type": "object",
  "required": ["text", "author"],
  "properties": {
    "text": { "type": "string", "minLength": 1, "maxLength": 500 },
    "author": { "type": "string", "readOnly": true, "x-formation-caller": "creator" }
  }
}
```

And in the config, a `records` rule in the resource's entry that names that field:

```json
{
  "schema": "schemas/note.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "records": { "read": "all", "write": "author" }
}
```

Run `npm run sync`. What a caller then gets:

- **Creating a note** writes the caller's subject into `author`, whatever the body says.
  Nothing changes it afterwards.
- **Reading** is as before: `"read": "all"` says every note is shown to everybody `access`
  lets read.
- **Changing or deleting somebody else's note** is answered `403`, and nothing is changed.
- **In the app**, the generated pages leave Edit and Remove off a note that is not the
  viewer's, so nobody is offered what will be refused. The service asks again and its answer
  is the one that counts. A page of your own asks nothing of this unless you write it to, so
  it has to handle the `403`.

To hide other people's notes as well, write `"read": "author"`. A note that is not a
caller's to read is then, to that caller, a note that does not exist. It is in no list, no
total and no CSV file, and reading, changing or deleting it is answered `404`, in the same
words as for a key nobody has. It is never a `403`, which would say the note is there.

The rules for writing `records`:

- **`read` is which records a caller sees, and `write` is which they may change.** Write
  `update` and `delete` in place of `write` where the two differ. Each is `"all"` or the
  name of one field. Leaving `read` out, or the rule for a write the resource has, is
  refused: write `"all"` where every record is meant.
- **The field is one of three kinds.** A field marked `"x-formation-caller": "creator"`, as
  above: required, read-only text at the top level of the schema. Or a required list of text
  that names the callers the record is for. Or, for `read` only, a field that points at
  another record: whoever is given that record is given this one.
- **`records` only narrows.** A caller is first asked whether `access` lets them at all, and
  then whether the record is theirs. A caller is known by their subject and nothing else,
  compared exactly as it is spelled.

What `records` does not do:

- **It is for a TypeScript API.** A project on Rust (`"api": "axum"`) refuses a config that
  states `records`, and says so.
- **It needs `auth`.** In a project that asks nobody who they are, `records` is refused.
- **A rule names one field.** There is no role that is given every record, and no "either of
  two fields". A project that needs one of those needs code of its own.
- **Whoever may change a record that names its readers in a list may change that list.**
  Name the `creator` field in `write` where only a record's maker should decide.

The rest, with every case `sync` refuses, is in
[formation's README](https://github.com/Scrumrot/formationjs#who-may-call-it).
[Writing a schema](/formationjs/guides/schemas/) is about the schema's side of it.

## Who may make a move

A record can have a [state](/formationjs/guides/schemas/#a-field-that-is-a-records-state),
such as an expense that is submitted and then approved. The schema says which word may
follow which. From 0.8.0 the config can say who may make each move, by the word moved to:

```json
{
  "schema": "schemas/expense.json",
  "access": { "read": "signed-in", "write": "signed-in" },
  "moves": { "approved": ["approver"], "rejected": ["approver"] }
}
```

- **A grant is `"signed-in"` or a list of roles.** It is asked besides the rule for an
  update, and besides `records` where there is one. A word with no grant asks nothing more
  than an update does.
- **A caller who may not make the move** is answered `401` or `403`.
- **A move the schema does not list** is answered `409` whoever asks, before any grant is
  looked at.
- **The app leaves out the button** for a move the viewer may not make. The service decides.
- **A grant is by the word moved to,** and not by the pair. Whoever may move a record to
  `draft` may do so from every word that lists it.

`sync` refuses a `moves` that would do nothing or could not hold, with
`project/moves-unusable`: in a project with no `auth`, on a resource with no such field or
no `update`, for a word no move leads to, and where `access` opens `update` to `"anyone"`.

## A write from another site

A page on any website can make a visitor's browser send a request to an address it knows.
With `--auth client-certificate` the browser shows the visitor's certificate whichever page
asked, so the request would arrive as theirs. With `--auth oidc` the token is in a header
that only the app's own pages write, so a page elsewhere has no token to send. A created
project refuses such a write whichever `--auth` it has:

- **A request that would change something is refused when a browser says it comes from
  another site.** That is every request except `GET`, `HEAD` and `OPTIONS`. The browser says
  where a request comes from in headers a page cannot set. A page on a sibling address
  (`other.example.com` beside `app.example.com`) counts as another site. The answer is
  `403`:

  ```json
  {
    "error": "cross_site",
    "message": "A browser sent this request for a page of another site, and it would change something here. A write is taken from this app's own pages, and from a program that is no browser."
  }
  ```

- **A program that is no browser passes.** `curl`, a script and another service send no such
  headers, and are let in or kept out by the rules above, as before.
- **No setting turns it off, and there is no list of other sites to let in.** A page on
  another site that has to write here calls from its own server.
- **Such a refusal leaves no entry in the audit log.** The request is stopped where it
  arrives, before any route is asked.
  [Who changed what](/formationjs/guides/who-changed-what/#what-is-logged) is about that
  log.
- **A body is read only when the request says what it is.** Its `Content-Type` header has to
  be `application/json`, or `text/csv` for a file of records. Anything else is answered
  `415` before the body is read. [Resources](/formationjs/guides/resources/) has that
  answer.

The first rule is in files a project is created with. A project created before 0.7.0 gets it
with `formation upgrade`, not with `sync` alone.

## With tokens: `--auth oidc`

[OpenID Connect](/formationjs/reference/glossary/#openid-connect) (OIDC) is a standard way
to sign in through another service, called the identity provider: Keycloak, Entra ID, Okta,
or anything else that speaks it. Somebody signs in there and not in the project, so the
project never sees a password.

In a whole app, one sign-in goes like this:

1. The app sends the browser to the provider, which does whatever signing in takes there: a
   password, a second factor, a certificate on a card.
2. The browser comes back with a one-time code, and the app exchanges the code for an
   [access token](/formationjs/reference/glossary/#access-token-and-id-token): a signed
   statement of who signed in, made for calling a service. This is the authorization code
   flow with [PKCE](/formationjs/reference/glossary/#pkce). With PKCE the app makes up a
   secret for each sign-in and has to show it to exchange the code, so a code somebody else
   got hold of is no use to them.
3. The app sends the token with every request, and the service checks it.

`src/web/session.ts` (`web/src/web/session.ts` in a Rust project) is the app's half. The app
is a "public client": it holds no lasting
secret, because a browser cannot keep one. It keeps the token in memory only, and not in the
browser's storage, where any script on the page could read it.

`src/auth.ts` is the service's half. It uses the `jose` library to check four things about a
token: its signature, against the keys the provider publishes; its issuer, which is the
provider that signed it; its audience, which is the service it was meant for; and its
expiry. In a Rust project `src/auth.rs` checks the same things, with the same settings.

### While developing

In a whole app (`fullstack`, `rust-fullstack` or `rust-fullstack-single`), `npm run dev`
starts a sign-in page of its own at `http://localhost:9090` and points both the app and the
service at it. It asks for no password: you say who you are and which roles you hold, from
the roles the config's rules name. That makes trying the app as a maintainer and then as
somebody with no role two clicks, and makes it unfit for anything else. It listens on your
machine only. Set `OIDC_ISSUER` and it is not started.

**A token for a script.** To call the service from a script while developing, with nobody at
a browser, name the script in `dev.env`, beside `formation.config.json`, on one line, with
the roles it gets:

```text
DEV_CLIENTS='[{"id":"nightly","secret":"development-only-nightly","roles":["maintainer"]}]'
```

Start `npm run dev` again and ask the development provider for a token:

```text
curl http://localhost:9090/token -d grant_type=client_credentials \
  -d client_id=nightly -d client_secret=development-only-nightly
```

Send the answer's `access_token` in an `Authorization: Bearer` header. The service checks it
exactly as it checks a person's, and takes the script to be `client:nightly`. The secret has
to begin with `development-only-`: it is in the repository and is worth nothing anywhere
else. None of this is deployed. A real script gets a real secret at the provider you deploy
with.

### A worked example: Keycloak

Say Keycloak answers at `https://sso.example.com`, and the people who use the project are in
a realm called `app`. A [realm](/formationjs/reference/glossary/#realm) is Keycloak's word
for one set of users. The project is `my-app`.

Three things are made at the provider:

1. **The service, under a name of its own.** Here it is `my-app`. This name is the audience:
   who a token is meant for.
2. **The app, as a public client.** Here it is `my-app-web`. Its redirect URI, the address
   the provider sends the browser back to, is the app's own address ending in `/`. Tokens
   issued to it have to name the service, `my-app`, as their audience.
3. **The roles your rules name**, such as `maintainer` and `admin`, given to people as roles
   of the service `my-app`.

The service is then told where the provider is. It does not start without the first three:

| Setting                   | In this example                                                    | What it is, and what it keeps out                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OIDC_ISSUER`             | `https://sso.example.com/realms/app`                               | The provider, exactly as its tokens name it. A token signed by any other provider is refused.                                                                                                                |
| `OIDC_AUDIENCE`           | `my-app`                                                           | The name you gave the service at the provider. A token the provider issued for another service, or for an app, is refused. The app's client id does not go here.                                             |
| `OIDC_JWKS_URL`           | `https://sso.example.com/realms/app/protocol/openid-connect/certs` | Where the provider publishes the keys its signatures are checked against. It has to be `https://`, so that nobody on the way can swap the keys for their own.                                                |
| `OIDC_ROLES_CLAIM`        | left out, or `realm_access.roles`                                  | Where in a token the roles are, as a dotted path. Left out, only the roles given for this service are read, so a role somebody holds for another service does not count here. See below.                     |
| `OIDC_TOKEN_TYPE`         | left out, or `at+jwt`                                              | Set to `at+jwt`, only a token whose header says it is an access token is taken. Set it only if your provider marks its access tokens that way: if it does not, every caller is refused.                      |
| `OIDC_AUTHORIZED_PARTIES` | `my-app-web`                                                       | The client ids of the apps whose tokens are taken, with commas between. A token issued to any other app at the same provider is refused. Read a token from your provider before you set it: see below.       |
| `OIDC_CA_FILE`            | left out, or `/etc/identity-ca/ca.pem`                             | A PEM file of the certificate authorities to believe about the provider's own certificate. Needed only where an organisation's own authority signed it. Without it such a provider's keys cannot be fetched. |

The app is told the same provider:

| Setting          | In this example                      | What it is                               |
| ---------------- | ------------------------------------ | ---------------------------------------- |
| `OIDC_ISSUER`    | `https://sso.example.com/realms/app` | the same provider                        |
| `OIDC_CLIENT_ID` | `my-app-web`                         | the name the app goes by at the provider |
| `OIDC_SCOPE`     | left out, which means `openid`       | what the app asks the provider for       |

These addresses are the shape the project's own files use for a Keycloak. Nothing has been
run against a real one, so check each against a token from yours.

**Where the roles are.** A [claim](/formationjs/reference/glossary/#claim) is a field inside
a token. Left out, `OIDC_ROLES_CLAIM` reads the roles given to the caller for this service
only, from where Keycloak writes them: `resource_access.<audience>.roles`, which here is
`resource_access.my-app.roles`. Keycloak also has roles that belong to the whole realm, and
so count at every service at once. Those are not read unless you set
`OIDC_ROLES_CLAIM=realm_access.roles`. Another provider may put roles elsewhere: write that
path. A caller whose token has no roles at the path is signed in with none, and is answered
`403` wherever a role is asked for.

**Before you set `OIDC_AUTHORIZED_PARTIES`.** A token is taken only when it names the app it
was issued to in `azp`, or in `client_id` where it has no `azp`. A token that names neither
is refused. Okta writes `cid`, and Entra ID writes `appid` in its version 1 tokens, so
against those every caller would be refused: leave the setting out there.

### Where the settings go

- **While developing**, set them in your shell and `npm run dev` starts no provider of its
  own. The app reads its three under the names `VITE_OIDC_ISSUER`, `VITE_OIDC_CLIENT_ID` and
  `VITE_OIDC_SCOPE`:

  ```text
  OIDC_ISSUER=https://sso.example.com/realms/app \
  OIDC_AUDIENCE=my-app \
  OIDC_JWKS_URL=https://sso.example.com/realms/app/protocol/openid-connect/certs \
  VITE_OIDC_ISSUER=https://sso.example.com/realms/app \
  VITE_OIDC_CLIENT_ID=my-app-web \
    npm run dev
  ```

- **Deployed**, the provider is not built into the app. The server that serves the app reads
  `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_SCOPE` from its own settings and passes them to
  the app, so one image works with any provider. `compose.yaml` hands every setting on from
  your shell or a `.env` file.
- **On Kubernetes**, the settings are a ConfigMap named `<project>-identity`. It is written
  out at the end of `deploy/kubernetes/aws/identity.yaml` with a `#` on every line. Take one
  `#` off each line and put your provider's addresses in:

  ```yaml
  apiVersion: v1
  kind: ConfigMap
  metadata:
    name: "my-app-identity"
    namespace: "my-app"
  data:
    OIDC_ISSUER: https://sso.example.com/realms/app
    OIDC_AUDIENCE: "my-app"
    OIDC_JWKS_URL: https://sso.example.com/realms/app/protocol/openid-connect/certs
  ```

  `deploy/kubernetes/local/identity.yaml` has the same for a cluster on your own machine,
  with no `namespace` line. In a whole app, add the line `OIDC_CLIENT_ID: my-app-web` for
  the app. The servers read the settings when they start, so restart them after a change:
  `kubectl rollout restart deployment/my-app --namespace my-app`. In `fullstack` and
  `rust-fullstack` the app has a deployment of its own, which reads the same ConfigMap:
  restart it too, with
  `kubectl rollout restart deployment/my-app-web --namespace my-app`.

  The pods may reach the provider only at the addresses you write at the bottom of
  `deploy/kubernetes/base/identity.yaml`. Until that line is filled in, the apply fails at
  that one policy. [Deploying](/formationjs/guides/deploying/) has the rest.

### Roles, and how long a sign-in lasts

- **Roles are given at the provider.** The service reads them from each token and keeps no
  list of its own.
- **Taking a role away takes effect with the person's next token.** The service checks a
  token's expiry and asks the provider nothing more about the person, so a token already
  issued is taken until it runs out. The provider sets how long that is.
- **Loading the app again asks the provider again**, because the token was only in memory.
  The provider answers at once, with no click, while its own sign-in still holds.
- **When a token runs out**, the next request is answered `401`, and the app goes back to
  asking the viewer to sign in. What they had typed into a form is lost.
- **Sign out** forgets the token and ends the provider's own sign-in too, where the provider
  says how. From 0.8.0 it reaches every tab of the app in the same browser: each stops
  showing records and forgets its token. The service is told nothing. A token somebody has
  copied is taken until it runs out.

### What is checked about a token

A provider signs more than one kind of token with the same keys. An access token is for
calling a service. An ID token only tells an app who signed in: it is not permission to call
anything, and a service that took one could be called by whoever an app showed it to. The
service takes access tokens and refuses the rest.

A token does not have to say which kind it is, so besides the signature, issuer, audience
and expiry, `src/auth.ts` goes by the marks it knows. It refuses a token that has:

- a header `typ` that says it is anything but a JWT (the usual format of a signed token) or
  an access token;
- a claim that says it is not a bearer token (Keycloak's `typ`) or not for access (Amazon
  Cognito's `token_use`);
- `at_hash` or `c_hash`, which only an ID token carries;
- `cnf`, which ties a token to a key. Such a token is good only with a proof that the sender
  holds the key, and nothing here checks that proof. So a provider that issues DPoP tokens
  (tied to a key the app holds) or certificate-bound tokens (tied to the certificate the
  connection was made with) cannot be used with the template as it is.

Such a caller is answered `401` and told nothing of why. The reason is written on the
server's output, and the token never is.

These checks cannot tell every kind of token apart, because not every provider marks its
tokens. What then keeps an ID token out is the audience: an ID token names the app it was
issued to, which is why the service has a name of its own in `OIDC_AUDIENCE`. Two settings
narrow it further. If your provider marks access tokens `at+jwt`, set `OIDC_TOKEN_TYPE`. If
its tokens name the app they were issued to, list the apps you accept in
`OIDC_AUTHORIZED_PARTIES`.

One case none of this is sure to close: a provider that knows the app and the service as one
thing, as one app registration in Entra ID that is both. Its ID token names the service as
its audience and carries none of the marks, and it is taken. Register the service on its own
there.

The keys are fetched only over `https://`, except from the same machine (`localhost`,
`127.0.0.1`, `[::1]`). For a provider in the next container while developing,
`OIDC_JWKS_UNENCRYPTED` names its host (`keycloak:8080`) and the server warns every time it
starts. Never set it anywhere a real person signs in.

:::caution[What has been run]

The token checks are held by the project's own tests, against a stand-in provider. Neither
language has been run against a real identity provider, and no cluster has been run with an
`OIDC_CA_FILE` provider beside it. The Rust checker does not take tokens signed with `ES512`
(an elliptic-curve signature) or with ML-DSA (a post-quantum one). The TypeScript checker
takes both. The `alg` field in a token's header says which signature your provider uses.

:::

## With certificates: `--auth client-certificate`

The service does not check the certificate itself. A proxy in front of it does (a gateway,
or a cloud's load balancer). The proxy ends the TLS connection, checks the caller's
certificate, and passes on whose it was in a header. `src/auth.ts` reads that header and
gives the caller the roles written for them. It adds no dependency.

The caller is known by the certificate's
[subject](/formationjs/reference/glossary/#subject): the name written in the certificate,
such as
`CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US`. The service
uses the whole of it, exactly as the proxy wrote it, and never takes it apart to find a name
or a number. So write a subject in `CLIENT_CERT_ROLES` exactly as `/whoami` answers it.

| Setting                       | What it is                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLIENT_CERT_SUBJECT_HEADER`  | required: the header the proxy writes the subject in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Subject` |
| `CLIENT_CERT_ISSUER_HEADER`   | optional, and set together with `CLIENT_CERT_ISSUERS`: the header the proxy writes the certificate's issuer in                             |
| `CLIENT_CERT_ISSUERS`         | optional, and set together with `CLIENT_CERT_ISSUER_HEADER`: the issuers whose certificates count, as a JSON list                          |
| `CLIENT_CERT_VERIFIED_HEADER` | optional: the header in which the proxy says whether the certificate held                                                                  |
| `CLIENT_CERT_VERIFIED_VALUE`  | optional: what that header says of a certificate that held. Default `SUCCESS`. Set without that header, the server does not start          |
| `CLIENT_CERT_ROLES`           | optional: who has which roles, as JSON: `{ "<subject>": ["maintainer"] }`                                                                  |

**Roles are written where the service is deployed.** A certificate says who somebody is, and
nothing of what they may do here. Somebody who is not in `CLIENT_CERT_ROLES` is signed in
with no roles. The setting is read once, when the server starts, so start the server again
after changing it.

**Say whose certificates count.** The issuer is the authority that signed a certificate. Any
authority the proxy trusts can write any subject. With `CLIENT_CERT_ISSUER_HEADER` and
`CLIENT_CERT_ISSUERS` set, a caller whose certificate came from an issuer that is not on the
list is nobody. With neither set, the service assumes the proxy trusts one authority, and
says so on its output every time it starts.

**The service believes the header.** So two things have to be true where it runs, and
neither can be checked from inside it:

- Nothing but the proxy can reach the project.
- The proxy writes those headers itself on every request, over whatever a caller sent under
  the same names.

To find out whether your proxy does the second, send a request through it with the subject's
header already set to somebody else, and read who the service says you are. For the AWS load
balancer and a whole app:

```text
curl --cert me.pem --key me.key -H "X-Amzn-Mtls-Clientcert-Subject: CN=somebody else" https://app.example.com/api/whoami
```

The answer has to name you, and not the name you sent. The project's README has the same
check for the issuer's header.

A header that says who is calling counts only when it arrives once and holds only printable
ASCII, spaces and tabs. Otherwise it is read as not sent, and the caller is anonymous. The
same goes for every such header in a request of a hundred header lines or more.

While developing, `npm run dev` stands in for the proxy with a made-up subject that holds
every role the config names. `DEV_CLIENT_SUBJECT` makes you somebody else, and
`DEV_CLIENT_SUBJECT=nobody` shows what somebody with no certificate sees. In the app there
is no Sign out, since a page cannot take a certificate back from a connection.

On AWS the load balancer Terraform makes can be that proxy: give it the authorities that
sign callers' certificates and it asks every caller for one. See
[Deploying](/formationjs/guides/deploying/).

:::caution[What has been run]

The one proxy any of this has been run behind is the AWS load balancer Terraform makes, with
an authority and certificates made for the purpose: a `rust-service` project on 10 December
2026, and a `fullstack` project in an earlier run
([Deploying](/formationjs/guides/deploying/)). Nothing has been run with a certificate from
a real smart card, and the projects' own tests stand where any other proxy would be.

:::

## Asking later

To start asking in a project created open, three things change together:

1. In `formation.config.json`, set `auth` under `server`, and give every resource an
   `access`.
2. Run `npm run sync`, which writes the routes again to ask who is calling.
3. In `src/auth.ts`, change `identifyFrom`. As created it returns `undefined`, which means
   nobody is identified. It has to return the function that identifies a caller. The place
   to start is the `src/auth.ts` of a project created with the `--auth` you want. With
   `oidc`, that file also needs the `jose` package.

The server refuses to start while the config says callers are identified and `src/auth.ts`
identifies nobody. In a Rust whole app, the files that sign somebody in come from the
[template](/formationjs/reference/glossary/#template) and `sync` does not write them, so
choose `--auth` when you create it.
