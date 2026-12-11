---
title: Signing in
description: Create a project that asks who is calling, by a token from an OpenID Connect provider or by a certificate a proxy checked, and say who may do what.
sidebar:
  order: 5
---

A project can be created to ask who is calling. After this page you can choose how, write
the rules for who may read, write and delete each resource, and tell a deployed project
where its identity provider is.

```bash
npm create formation@latest my-app -- --template fullstack --auth oidc
```

| `--auth`             | How a caller is identified                                                                |
| -------------------- | ----------------------------------------------------------------------------------------- |
| `none`               | Nobody is asked, and every route is open. The default.                                    |
| `oidc`               | A request carries a token signed by an identity provider, as `Authorization: Bearer ...`. |
| `client-certificate` | A proxy in front checks the caller's certificate, and says whose it was in a header.      |

All five templates take `--auth`.

## Who may do what

Each resource in `formation.config.json` has an `access` rule:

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
- `"read"` covers reading one record and listing them. `"write"` covers creating, changing
  and deleting. A rule named for one operation (`"list"`, `"read"`, `"create"`, `"update"`,
  `"delete"`) takes their place for that operation. A `PATCH` is an update.
- **Nothing is allowed by being left out.** With `auth` set, a resource with no `access`, or
  an operation no rule covers, stops `sync` with nothing written. An `access` in a project
  whose `auth` is `none` is refused too, since nothing would enforce it.
- `formation add` gives a new resource `{ "read": "signed-in", "write": "signed-in" }` and
  says so. Tighten it in the config and run `npm run sync`.

The rules are checked in the generated handlers, before anything else a handler does, so
they hold under every framework. A caller the service cannot identify is answered `401`,
and one who holds none of the roles asked for is answered `403`. `/health` and
`/openapi.json` stay open.

A project that asks also answers `GET /whoami`, to anyone, with who it takes the caller to
be: `{ "kind": "anonymous" }`, or `{ "kind": "identified", "subject": "...", "roles": [...] }`.
The app asks this rather than reading roles out of a token, so it shows a page or a button
only to somebody the service's own rule lets through. The service still decides.

`npm test` holds every operation to its rule: each one not open to anyone answers `401` to
a caller it cannot identify, and each one that names roles answers `403` to a caller who
holds none.

:::note[Not here yet]
A rule is about an operation on a resource. There is none yet about which records a
caller may touch.
:::

## With tokens: `--auth oidc`

Somebody signs in at an identity provider (Keycloak, Entra ID, Okta, anything that speaks
OpenID Connect), not in the project. In the app, `src/web/session.ts` uses the
authorization code flow with PKCE as a public client and keeps the token in memory only.
The service never sees a password: `src/auth.ts` checks the token's signature against the
provider's published keys, its issuer, its audience and its expiry, using the `jose`
library.

### While developing

`npm run dev` starts a sign-in page of its own at `http://localhost:9090`
(`dev/identity.ts`) and points both halves at it. It asks for no password: you say who you
are and which roles you hold, from the roles the config's rules name. That makes trying the
app as a maintainer and then as somebody with no role two clicks, and makes it unfit for
anything else. It listens on your machine only. Set `OIDC_ISSUER` and it is not started.

### Telling the service where the provider is

The service does not start without the first three:

| Setting                   | What it is                                                                                                                                     |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `OIDC_ISSUER`             | the provider, exactly as its tokens name it (`iss`)                                                                                            |
| `OIDC_AUDIENCE`           | who a token must be meant for (`aud`): this service's own name at the provider, not an app's client id                                         |
| `OIDC_JWKS_URL`           | where the provider publishes its signing keys, over `https://`                                                                                 |
| `OIDC_ROLES_CLAIM`        | optional: where in a token the roles are, as a dotted path                                                                                     |
| `OIDC_TOKEN_TYPE`         | optional: `at+jwt`, to take only tokens whose header says they are access tokens                                                               |
| `OIDC_AUTHORIZED_PARTIES` | optional: the client ids whose tokens are taken, with commas between                                                                           |
| `OIDC_CA_FILE`            | optional: a PEM file of the authorities to believe about the provider's certificate, for a provider an organisation's own authority signed for |

Left out, `OIDC_ROLES_CLAIM` means the roles the caller holds at this service alone, which
Keycloak writes under `resource_access.<audience>.roles`. A realm's roles are every
service's at once, so they are not read unless you set it to `realm_access.roles`.

The app is told the same provider. While developing that is `VITE_OIDC_ISSUER`,
`VITE_OIDC_CLIENT_ID` and `VITE_OIDC_SCOPE` (default `openid`). Deployed, the app is not
built for a provider: what serves it tells it, from that process's own `OIDC_ISSUER`,
`OIDC_CLIENT_ID` and `OIDC_SCOPE`. At the provider, the app is a public client whose
redirect URI is the app's own address.

On Kubernetes the settings come from a ConfigMap named `<project>-identity`, and the pods
may reach the provider only at the addresses you write at the bottom of
`deploy/kubernetes/base/identity.yaml`. Until that line is filled in, the apply fails at
that one policy. [Deploying](/formationjs/guides/deploying/) has the rest.

### What is checked about a token

Besides the signature, issuer, audience and expiry, `src/auth.ts` refuses a token the
provider signed for something else:

- a header `typ` that is not a JWT's or an access token's;
- a claim that says it is not a bearer token (Keycloak's `typ`) or not for access (Amazon
  Cognito's `token_use`);
- `at_hash` or `c_hash`, which only an ID token carries;
- `cnf`, which binds a token to a key whose proof nothing here checks. A provider that
  issues DPoP or certificate-bound tokens cannot be used with the template as it is.

Such a caller is answered `401`, and why is written on the server's output, never the
token. `OIDC_TOKEN_TYPE` and `OIDC_AUTHORIZED_PARTIES` close what is left, where the
provider allows.

The keys are fetched only over `https://`, except from the same machine (`localhost`,
`127.0.0.1`, `[::1]`). For a provider in the next container while developing,
`OIDC_JWKS_UNENCRYPTED` names its host (`keycloak:8080`) and the server warns every time
it starts. Never set it anywhere a real person signs in.

:::caution[What has been run]
The token checks are held by the project's own tests, against a stand-in provider. Neither
language has been run against a real identity provider, and no cluster has been run with
an `OIDC_CA_FILE` provider beside it. The Rust checker does not take `ES512` or the ML-DSA
signatures.
:::

## With certificates: `--auth client-certificate`

Nobody sends the service anything to check. A proxy in front (a gateway, a cloud's load
balancer) ends the TLS connection, checks the caller's certificate, and passes on whose it
was in a header. `src/auth.ts` reads that header, takes the subject whole as who the
caller is, and gives them the roles written for that subject. It adds no dependency.

| Setting                       | What it is                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `CLIENT_CERT_SUBJECT_HEADER`  | required: the header the proxy writes the subject in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Subject` |
| `CLIENT_CERT_ISSUER_HEADER`   | with the next, or not at all: the header the proxy writes the issuer in                                                                    |
| `CLIENT_CERT_ISSUERS`         | with the one before, or not at all: the issuers whose certificates count, as a JSON list                                                   |
| `CLIENT_CERT_VERIFIED_HEADER` | optional: where the proxy says whether the certificate held                                                                                |
| `CLIENT_CERT_VERIFIED_VALUE`  | optional: what that header says of one that held. Default `SUCCESS`                                                                        |
| `CLIENT_CERT_ROLES`           | optional: who has which roles, as JSON: `{ "<subject>": ["maintainer"] }`                                                                  |

**Say whose certificates count.** Any authority the proxy trusts can write any subject.
With `CLIENT_CERT_ISSUER_HEADER` and `CLIENT_CERT_ISSUERS` set, a certificate from another
issuer is nobody. With neither, the service assumes the proxy trusts one authority, and
says so on its output every time it starts.

**The service believes the header**, so two things have to be true where it runs, and
neither can be checked from inside it: nothing but the proxy can reach the project, and
the proxy writes those headers itself on every request, over whatever a caller sent. The
project's README gives the requests that find out whether your proxy does.

A header that says who is calling counts only when it arrives once and holds only
printable ASCII, spaces and tabs. A request of a hundred header lines or more names nobody.

While developing, `npm run dev` stands in for the proxy with a made-up subject that holds
every role the config names. `DEV_CLIENT_SUBJECT` makes you somebody else, and
`DEV_CLIENT_SUBJECT=nobody` shows what somebody with no certificate sees. In the app there
is no Sign out, since a page cannot take a certificate back from a connection.

On AWS the load balancer Terraform makes can be that proxy: give it the authorities that
sign callers' certificates and it asks every caller for one. See
[Deploying](/formationjs/guides/deploying/).

:::caution[What has been run]
The one proxy any of this has been run behind is the AWS load balancer Terraform makes,
with an authority and certificates made for the purpose: a `rust-service` project on 10
December 2026, and a `fullstack` project in an earlier run
([Deploying](/formationjs/guides/deploying/)). Nothing has been run with a real card, and
the projects' own tests stand where any other proxy would be.
:::

## Asking later

To start asking in a project created open: set `auth` under `server`, give every resource
an `access`, run `npm run sync`, and make `identifyFrom` in `src/auth.ts` return how. The
server refuses to start while the config says callers are identified and `src/auth.ts`
identifies nobody. In a Rust whole app, the files that sign somebody in come from the
template and `sync` does not write them, so choose `--auth` when you create it.
