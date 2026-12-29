<!-- formation:blocks -->

<!-- formation:block opening -->

```bash
cargo test

cd web
npm install       # once
npm run dev       # the app on http://localhost:5173, the API on http://localhost:3000
npm test          # after `cargo build`, one folder up: these tests ask the real service
```

`npm run dev` starts three things and stops them: the API, with `cargo run` in the folder
above; the app on [Vite](https://vite.dev), which redraws a page as you save it; and
somewhere to sign in, an identity provider to develop against on http://localhost:9090,
which both of the others are pointed at ([Signing in](#signing-in)). `npm run dev:web`
and `npm run dev:identity` start one of them by itself. The API is not started again
when its code changes: stop `npm run dev` and start it, and cargo compiles what changed.
Open the app, sign in, and there is a page for every resource: a table of its records, a
form in a dialog to add or change one, and a button to remove one.

`cargo run` by itself does not start the API, and `npm run dev:api` is `cargo run` in
the folder above and nothing more. The service checks a token on every request, and
stops, saying which setting it was not given, until it is told whose tokens to take.
[Who is calling](#who-is-calling) has the three settings. `npm run dev` gives them, as
the top of `web/scripts/dev.mjs` says; started by itself, the API has them from the
terminal it is started in, or it stops.

<!-- formation:end -->

<!-- formation:block opening-2 -->

The API needs no database. With `DATABASE_URL` set, the server uses that Postgres and
sets its tables up from `migrations/` the first time. Without it, records are kept in
memory and are gone when the process stops, which is enough to see the API answer.

<!-- formation:end -->

<!-- formation:block opening-3 -->

Sent like that, each of those but the last is answered `401`. The project is created with
every operation open to whoever is signed in and to nobody else, and a request says who
sent it with a token, in `Authorization: Bearer …`.
[Who is calling](#who-is-calling) says which token, and who may do what.

<!-- formation:end -->

<!-- formation:block what-is-here -->

| Path                           | What it is                                                                 | Who owns it                         |
| ------------------------------ | -------------------------------------------------------------------------- | ----------------------------------- |
| `schemas/`                     | one schema per entity: the description everything follows from             | you                                 |
| `formation.config.json`        | which schemas are resources, and what each is generated for                | you                                 |
| `src/resources/<name>/`        | a resource in the service: types, validation, repository, routes, table    | generated, then you                 |
| `src/resources/mod.rs`         | the resources' modules, declared                                           | generated                           |
| `src/app.rs`                   | every resource mounted on one app, in memory or on Postgres                | generated                           |
| `migrations/*.sql`             | how the database gets from one version of the schemas to next              | written once, yours                 |
| `migrations/snapshot.json`     | the tables the last migration left behind                                  | formation: commit it, never edit it |
| `src/main.rs`                  | the entry point: database, migrations, listen                              | you                                 |
| `src/database.rs`              | connecting to Postgres, and applying migrations                            | you                                 |
| `src/auth.rs`                  | how the server finds out who is calling: by a token, which it checks       | you                                 |
| `src/settings.rs`              | where it listens and how long a request is given, from settings            | you                                 |
| `src/timeout.rs`               | what happens to a request that takes too long                              | you                                 |
| `src/listen.rs`                | serving connections: how long one has to ask, and how a stop goes          | you                                 |
| `src/cross_site.rs`            | the rule that refuses a write a page of another site had sent              | you                                 |
| `src/logging.rs`               | how what the server says about itself is written                           | you                                 |
| `src/web.rs`                   | the built app, served by the service: what each request is answered with   | you                                 |
| `src/told.rs`                  | what the app is told where it runs: where somebody signs in                | you                                 |
| `src/lib.rs`                   | the crate's modules                                                        | you                                 |
| `.cargo/config.toml`           | what `cargo run` sets: this machine alone                                  | you                                 |
| `tests/app.rs`                 | the service as a whole, in memory and on Postgres                          | you                                 |
| `tests/web.rs`                 | the service as the whole site: the app at the root, the API under `/api`   | you                                 |
| `tests/told.rs`                | what the page says of signing in, and where its policy lets the app reach  | you                                 |
| `Cargo.toml`                   | the crates the generated code uses, and why each feature is on             | you                                 |
| `web/src/resources/<name>/`    | a resource in the app: client, form, table, pages                          | generated, then you                 |
| `web/src/web/pages.tsx`        | every resource's page, and who each is shown to                            | generated                           |
| `web/src/web/resource-map.tsx` | each resource's form, details and client, for a screen of yours            | generated                           |
| `web/src/web/theme.ts`         | what the app looks like, from `theme` in the config                        | generated                           |
| `web/src/web/App.tsx`          | the frame around a page: the bar, the navigation, what went wrong          | you                                 |
| `web/src/web/session.ts`       | who is looking, and what requests are sent with                            | you                                 |
| `web/src/web/router.ts`        | which page an address is: the browser's own history, no library            | you                                 |
| `web/src/web/main.tsx`         | the entry point: the theme, and the app put on the page                    | you                                 |
| `web/src/web/mount.tsx`        | putting the app on the page, and the screen shown if it stops              | you                                 |
| `web/index.html`               | the one page the browser is sent                                           | you                                 |
| `web/vite.config.ts`           | the development server, the build, and where `/api` goes                   | you                                 |
| `web/scripts/dev.mjs`          | `npm run dev`: the API, the app and somewhere to sign in, started together | you                                 |
| `web/dev/identity.ts`          | a sign-in provider to develop against, and for nothing else                | you                                 |
| `web/dev/clients.ts`           | the scripts that may sign in to it by themselves, if any                   | you                                 |
| `web/dev/serve-identity.ts`    | `npm run dev:identity`: that provider, started by itself                   | you                                 |
| `web/scripts/zip.mjs`          | the end of `npm run build`: a compressed copy beside each built file       | you                                 |
| `web/test/service.ts`          | the service as cargo built it, started for a test of the app               | you                                 |
| `web/test/caller.ts`           | who a test of the app calls the service as, and what it is started knowing | you                                 |
| `web/test/service.test.ts`     | that starting it says what to do, and does not wait, where it is not built | you                                 |
| `web/test/web.test.tsx`        | the app in a browser's document, against the real service                  | you                                 |
| `web/test/in-one.test.tsx`     | the real service as the whole site: serving an app, and asked under `/api` | you                                 |
| `web/test/sign-in.test.tsx`    | from the Sign in button to a page, and which token the service takes       | you                                 |
| `web/package.json`             | the app's packages, and its scripts                                        | you                                 |
| `Dockerfile`                   | the project as one image: the program, its migrations and the built app    | you                                 |
| `compose.yaml`                 | that image beside a real Postgres, migrations as their own step            | you                                 |
| `.github/workflows/ci.yml`     | each half checked, known vulnerabilities in each, the image                | you                                 |
| `deploy/kubernetes/`           | the project on a cluster: a base, and an overlay per place                 | you                                 |
| `deploy/terraform/aws/`        | a cluster, a Postgres and a registry on AWS, for that base                 | you                                 |

<!-- formation:end -->

<!-- formation:block the-web-app -->

When something goes wrong it is said where it happened and never thrown away. A page
that could not be loaded says so in its own place, with a button to load it again. A form
the API refused shows each message under the field it is about. An address that is no
page says so, and one this viewer is not shown says that instead. If a component throws,
the whole app is replaced by a screen that says it
stopped, with the error and a button to load it again (`web/src/web/mount.tsx`).

**Who is looking.** `web/src/web/session.ts` is the one place the app's requests go out
through, and so the one place that knows who is signed in. `pages.tsx` carries each
resource's rules from the config: a page is in the navigation only for a viewer who may
list it, and its New, Edit and Remove buttons are drawn only for a viewer the rule lets
through. The API still decides; the app only stops offering what would be refused.
[Signing in](#signing-in) says how somebody comes to be known.

<!-- formation:end -->

<!-- formation:block the-web-app-2 -->

That service checks tokens, here as anywhere, and does not start until it is told whose.
`web/test/caller.ts` is where the tests say: the provider this project develops against
(`web/dev/identity.ts`) is started for the test as well, on a port of its own, with keys
it made as it started, the service is told to believe that provider and no other, and
the tests call it with a token signed in for there, as somebody who holds every role the
project's rules name. What the shell that runs the tests holds under an `OIDC_…` name is
not handed to the service: a test says each of those, or it is not said.

<!-- formation:end -->

<!-- formation:block the-web-app-3 -->

- `test/web.test.tsx` draws the app in a browser's document (jsdom) against that service.
  It goes through every page `pages.tsx` lists: each is in the navigation, and each whose
  resource has an example is drawn with that example written to the service. So a
  resource you add is covered by it, with no test written for it.
- `test/in-one.test.tsx` starts that service as it is deployed, told of a built app to
  serve (a page and a script the test writes, so nothing has to be built for it): the
  page and its policy, a file and a missing one, a record sent under `/api` and listed
  back, and the app drawn from there. The rules of serving themselves are held on the
  service's side, by `cargo test` (`tests/web.rs`).
- `test/sign-in.test.tsx` takes somebody from the Sign in button to a page with nothing
  stood in for: the app, the development provider, and the service checking that
  provider's tokens. It holds what the app says when a sign-in runs out, with a token
  signed for three seconds and waited for, so that one case takes about ten. It holds
  which token the service takes: the one for calling a service and not the ID token,
  asked directly and of the program as the whole site, under `/api`, where two tokens in
  one request are nobody's. And it signs somebody in with the app built for no provider
  at all, from what the program wrote into the page it served.
- `test/service.test.ts` holds `test/service.ts` itself to what a run depends on it for
  when something is not as it should be: a service that is not built, a program that will
  not start or will not stop, a shell that holds a `DATABASE_URL` of its own, or a
  provider of its own.

<!-- formation:end -->

<!-- formation:block signing-in -->

## Signing in

Somebody signs in at an identity provider (Keycloak, Entra ID, Okta: anything that speaks
OpenID Connect), not here. The app sends the browser to the provider, which does whatever
signing in takes there (a password, a second factor, a certificate on a card), and the
browser comes back with a token. `web/src/web/session.ts` is the app's half of that and
`src/auth.rs` is the service's, which checks the token on every request. Four things are
decided in `session.ts`:

- The app is a public client using the authorization code flow with PKCE. It holds no
  secret, because a browser cannot keep one.
- The token is kept in memory and nowhere else: not in `localStorage`, where any script on
  the page could read it for as long as it is good. Loading the app again asks the
  provider again, without a click, and the provider answers at once while its own sign-in
  still holds.
- Who the viewer is, and the roles they hold, is asked of the service (`/whoami`) and not
  read out of the token. The buttons the app offers follow what the service says.
- Signing out signs out the app's other tabs in the same browser. A tab that is loaded is
  told, and draws nothing more. One that is at the provider, or on its way there or back,
  reads when the sign-out was (a time in `localStorage`, and nothing of who) and does not
  finish a sign-in begun before it. The service is told nothing: a token is good there
  until it runs out, whoever holds it.

When a token runs out, the next request any page makes is answered 401, and the app goes
back to asking the viewer to sign in, saying that the sign-in ran out. The service checks
a token itself and asks the provider nothing about it, so a sign-in taken away at the
provider goes on being taken here until its token runs out. How long that is, the
provider sets. If somebody signs in and the service does not know them, the app
says that the two halves are pointed at different providers, since signing in again would
end the same way.

**While developing**, `npm run dev` starts a provider with the rest, at
`http://localhost:9090` (`web/dev/identity.ts`), and points both halves at it. It asks for
no password: its page asks who you are and which roles you hold, and believes you. That
makes trying the app as a maintainer and then as somebody with no role two clicks, and
makes it unfit for anything else. It listens on this machine only, sends a browser back
only to this machine, and forgets every token it signed when it stops. The roles its page
offers are the ones the rules in `formation.config.json` name. Start it with
`IDENTITY_LIFETIME=30` to see what the app does when a sign-in runs out after half a
minute.

The service fetches that provider's keys over plain `http://`, which it does for a
provider on the machine it runs on and for no other
([Who is calling](#who-is-calling)), and is told nothing more than a deployed one is:
which provider, what it is called there (`api`, unless `OIDC_AUDIENCE` says otherwise),
and where the keys are.

**A script signs in as itself**, with nobody at a browser. Name it in `dev.env` beside
`formation.config.json` (make the file: only the provider reads it), on
one line, with the roles it gets:

```bash
DEV_CLIENTS='[{"id":"nightly","secret":"development-only-nightly","roles":["maintainer"]}]'
```

Start `npm run dev` again, ask the provider for a token, and send it as a person's is sent:

```bash
curl http://localhost:9090/token -d grant_type=client_credentials \
  -d client_id=nightly -d client_secret=development-only-nightly
```

The answer's `access_token` goes in an `Authorization: Bearer` header. The service checks
it exactly as it checks a person's and takes the script to be `client:nightly`, a name
nobody can sign in at the page under; the token also says `"gty": "client-credentials"`. No
script can sign in until `dev.env` names one, and a request from a page in a browser is
refused. This is the development provider's (`web/dev/clients.ts`) and is not deployed. The
secret is in the repository and is worth nothing anywhere else, which is why it has to
begin with `development-only-`. A real client, with a secret that is one, is made at the
provider you deploy with, and is never named here.

**With a real provider**, set these and `npm run dev` starts no provider of its own:

| Setting               | Read by     | What it is                                                        |
| --------------------- | ----------- | ----------------------------------------------------------------- |
| `OIDC_ISSUER`         | the service | the provider, exactly as its tokens name it                       |
| `OIDC_AUDIENCE`       | the service | who a token must be meant for: the service's name at the provider |
| `OIDC_JWKS_URL`       | the service | where the provider publishes its signing keys                     |
| `VITE_OIDC_ISSUER`    | the app     | the same provider                                                 |
| `VITE_OIDC_CLIENT_ID` | the app     | the app's name at the provider: a public client                   |
| `VITE_OIDC_SCOPE`     | the app     | what to ask for. Default `openid`                                 |

At the provider, the app is a public client with the app's own address (its origin, with
`/`) as a redirect URI, and its tokens have to name the service as their audience.

The `VITE_` settings are for `npm run dev`, and are read when the app is built. A
deployed app is not built for a provider: it is told, by the program that serves it,
from that process's own `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_SCOPE` (see
[Serving the app](#serving-the-app)). `OIDC_ISSUER` is the setting the service takes
tokens by, and the two are one process here: it is given once and read once, so the app
cannot be sent to one provider while the service takes another's tokens. `compose.yaml`
reads all three from your shell or a `.env` file, and on Kubernetes the pod reads the
ConfigMap `{{slug}}-identity` (`base/api.yaml`), which `base/identity.yaml` has written
out for the service's settings and where `OIDC_CLIENT_ID` is a line to add, for the
app.

`web/test/sign-in.test.tsx` takes somebody from the Sign in button to a page with nothing
stood in for: the app, the development provider, and the service checking that provider's
tokens.

<!-- formation:end -->

<!-- formation:block in-a-container -->

**As it stands that does not come up, and nor does the `docker run` further down.** The
program stops as it starts, saying which settings it lacks, until it is told whose tokens
to believe. `compose.yaml` hands each of those settings on from the shell it is started
in and gives none a value, and `docker run` takes each as an `--env`:

```bash
OIDC_ISSUER=https://sso.example.com/realms/app \
OIDC_AUDIENCE={{slug}} \
OIDC_JWKS_URL=https://sso.example.com/realms/app/protocol/openid-connect/certs \
  docker compose up --build
```

Those addresses are an example, and nothing made up will do in their place: the program
fetches the provider's keys from `OIDC_JWKS_URL` when the first token arrives, so there
has to be a provider, somewhere the container reaches. `localhost` in a container is the
container, and not this machine: the provider `npm run dev` starts is not at that name
from inside one. A provider run in the next container has no certificate to offer, and
the program takes keys from it over `http://` only when it is told so a second time
(`OIDC_JWKS_UNENCRYPTED`, under [Who is calling](#who-is-calling)). The app is told where
to sign in by the same process, from `OIDC_ISSUER` and `OIDC_CLIENT_ID`
([Serving the app](#serving-the-app)).

<!-- formation:end -->

<!-- formation:block serving-the-app -->

- **Serves the built app.** The files are read once, when it starts, and a request is
  answered from that list or not at all: nothing a request names is looked up on the
  disk, so no path, however it is written, reaches a file outside the app. A file the
  build named after its contents (`/assets/…`) may be kept by a browser for good; the
  page is fetched again each time. That rule goes by the folder and not by the name: a
  file of your own put in `web/public/assets/` is kept for a year too, so put one that
  changes anywhere else. A path that is no file is answered with the page,
  because `/tasks` is a page only the app knows. A file that is missing is answered 404.
  Under `/assets/` only a browser visiting an address (its `Accept` names `text/html`) is
  given the page, so a resource called Asset has its records there too.
  The app can only be read: anything but `GET` and `HEAD` outside `/api` is answered 405.
  A folder with no `index.html` in it is not served: the program says which folder and
  does not start.
- **Answers under `/api` itself.** One origin for both halves, as while developing: no
  CORS, and no second address for a browser to reach. Nothing is handed on to anything:
  a request under `/api` goes to the routes in the same process, with every header line
  as it arrived, and everything under `/api` is the API's to answer, a path it has
  nothing at included.
- **Sends a Content-Security-Policy with no `unsafe-inline` in it.** Scripts from this
  origin only. {{ui}} writes `<style>` elements as it draws, so styles are let in from this
  origin or carrying a number made for that one answer, which `web/src/web/main.tsx`
  hands to what writes them. Requests go to this origin and to the origins `WEB_CONNECT`
  names. Beside it, on every answer the program makes, the API's too: no framing, no
  guessing at a file's type, no referrer, and `Strict-Transport-Security`. The two
  answers the HTTP library writes by itself carry none of them, since nothing here sees
  them: 400 for what is not HTTP, and 431 for a request with too many header lines. Nor
  does the `403` for a write from another site, which is answered where connections are
  taken, before `src/web.rs` is asked (see "A write from another site"). Change what is
  let in in `policy_for`, in `src/web.rs`.
- **Tells the app what its settings say.** `src/told.rs` names what is read from this
  process's settings and written into the page, where `served()` in
  `web/src/web/served.ts` reads it. That is how one image is deployed in more than one
  place. As created it tells the app where to sign in (the three `OIDC_…` settings
  below) and the number its styles carry: the file is where to add a setting of your
  own. Nothing there is a secret, and nothing that is one may be added: the page is sent
  to anyone who asks.

| Setting          | What it is                                                                   |
| ---------------- | ---------------------------------------------------------------------------- |
| `WEB_ROOT`       | the folder the built app is in. Unset or empty: the API alone, at the root   |
| `WEB_CONNECT`    | other origins the app may send requests to, with spaces between. Unset: none |
| `OIDC_ISSUER`    | the provider, exactly as the service is told it: the one setting, read once  |
| `OIDC_CLIENT_ID` | the name the app goes by at the provider                                     |
| `OIDC_SCOPE`     | what to ask for. Default `openid`                                            |

All of them are read once, when the program starts, with the service's own settings
([below](#where-it-listens-and-for-how-long)): `PORT`, `HOST`, `DRAIN_SECONDS` and the
rest are the one program's, and there is no second set. Each origin in `WEB_CONNECT` is held
to being one: `https`, `http`, `wss` or `ws`, then `://`, a host (which may begin `*.`)
and a port where it has one, with nothing after. Anything else (a path, a `;`, one of the
policy's own words such as `*` or `'unsafe-inline'`) stops the program with a line that
says so, where there is an app to serve: with `WEB_ROOT` unset, `WEB_CONNECT` is not read.

The provider's origin is added to what the app may speak to, from `OIDC_ISSUER`: the
app asks the provider where to send the browser, and hands it the code the browser comes
back with. One that takes a sign-in's code at another origin than its issuer's needs
that one in `WEB_CONNECT`: the browser's console names the origin the policy refused. A
provider at an address no policy can name (anything but `https` or `http`, or a host
written in anything but letters, digits, `-` and dots between them, which an IPv6
address is) stops the program with a line that says so, where there is an app to serve.
So does one with a name or a password in its address, before an `@`: the page is sent to
anyone who asks for it, and would have carried them. With no `OIDC_CLIENT_ID` the
program warns of it as it starts, and serves the app: one built with
`VITE_OIDC_CLIENT_ID` carries its own name, and one built with none says it has not
been told where to send anybody. It warns as well of a provider over plain `http` that
is not at `localhost` or `127.0.0.1`: the service can be told to take such a provider's
tokens, and the app will not sign anybody in at one.

Who is calling is decided from a request's header lines, and the service takes an
`Authorization` header that arrived twice for one not sent. That is only worth anything
if two lines sent to the site are still two when the routes read them, and here nothing
stands between: a request under `/api` is handed to the routes as it arrived.

<!-- formation:end -->

<!-- formation:block serving-the-app-2 -->

To serve `web/dist/web/` from something else (a CDN, an object store behind a gateway),
leave `WEB_ROOT` unset where the service runs, and that thing has the same rules to keep:
requests under `/api` go to the service with the `/api` taken off and their header lines
as they arrived, two of one name still two, and any other path that is not a file is
answered with `index.html`. See that it does the first of those before it is trusted
with it: one that joins two headers of a name into one hands the service a caller it
would have refused. The settings are then the build's (`VITE_…`), and the policy is that
thing's to send.

<!-- formation:end -->

<!-- formation:block where-it-listens-and-for-how-long -->

- **Its answer.** A request with no answer begun `REQUEST_TIMEOUT_SECONDS` later is
  answered `408 Request Timeout`, with no body and `Connection: close`, and its
  connection is closed. Everything a handler waits for is inside that time: reading the
  body, a query, the identity provider's keys.
- **Its body.** Past that moment reading the body fails, at the moment and not after it,
  whether the rest never comes, comes a byte at a time, or is all there unread. Work that
  was still waiting for its body ends there, having changed nothing, and what goes on
  record is the 408 its sender was told. The other half of a body cannot arrive after its
  sender was told 408 and be carried out.

<!-- formation:end -->

<!-- formation:block on-kubernetes -->

**There are two things to fill in first.** One is the range of addresses the identity
provider answers in, as the `cidr` at the bottom of
`deploy/kubernetes/base/identity.yaml`. The project is not applied until that line is
filled in. The `kubectl apply` below makes everything else, says of the one policy that
it is invalid and where to look, and fails. The file says what to put.

The other is whose tokens the servers believe. On a cluster of your own that is the
ConfigMap at the end of `deploy/kubernetes/local/identity.yaml`, which makes nothing as
the project is created: take the `#` off it and put a provider's addresses in. Left as
it is, the servers stop as they start, saying which settings they lack. The addresses
written there are an example's, and nothing made up will do in their place: the servers
fetch the provider's keys, so there has to be a provider.

<!-- formation:end -->

<!-- formation:block who-the-pods-may-talk-to -->

| Policy                                   | In                    | What it lets                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{slug}}-default-deny`                  | `base/network.yaml`   | nothing, to or from any pod of the project's                                                                                                                                                                                                                                                                                                      |
| `{{slug}}-dns`                           | `base/network.yaml`   | every pod look up a name, at the cluster's own DNS (the `kube-dns` pods in `kube-system`) and nowhere else                                                                                                                                                                                                                                        |
| `{{slug}}-identity-provider`             | `base/identity.yaml`  | the server out on HTTPS to the addresses the file names, to fetch the keys tokens are checked against. As created it names none: where your provider is, is yours to say, at the bottom of the file, and until it is said a cluster refuses this one policy and the apply fails                                                                   |
| `{{slug}}-database`, `{{slug}}-postgres` | `local/postgres.yaml` | the server and the migrations reach the Postgres pod, and nothing else reach it                                                                                                                                                                                                                                                                   |
| `{{slug}}-database`                      | `aws/network.yaml`    | the server and the migrations out to the network the database is in, on port 5432                                                                                                                                                                                                                                                                 |
| `{{slug}}-dns-address`                   | `aws/network.yaml`    | every pod look up a name at the one address Terraform writes: the `.10` address of the range the cluster gives its Services. On EKS in Auto Mode the DNS is not pods that a policy can name, and that address is where AWS says it answers. That is AWS's documented arrangement, and it held where these files were applied, on 10 December 2026 |

<!-- formation:end -->

<!-- formation:block who-the-pods-may-talk-to-2 -->

Five things follow from starting shut.

- **Nothing lets a request in.** `kubectl port-forward` is not stopped, since it arrives
  inside the pod. Anything else is: an Ingress controller, a gateway
  or another service is let in by the overlay that adds it, with a policy that names who.
  The top of `base/network.yaml` has one written out.
- **An overlay of your own says where the database is**, as `local/` and `aws/` each do.
  Without that the server cannot reach it, and a server that cannot reach its database
  does not start.
- **The project says where its provider is, and is not applied until it has.** A policy
  names addresses and cannot name a host, and which addresses your provider answers at is
  not something these files can know. So where the range goes, at the bottom of
  `base/identity.yaml`, there is a sentence, and a cluster refuses a policy whose range is
  not one. `kubectl apply --kustomize` makes everything else, says

  ```text
  The NetworkPolicy "{{slug}}-identity-provider" is invalid: spec.egress[0].to[0].ipBlock.cidr:
  Invalid value: "say where the identity provider is: see deploy/kubernetes/base/identity.yaml":
  must be a valid CIDR value, (e.g. 10.9.8.0/24 or 2001:db8::/64)
  ```

  and fails, each time, until the line is filled in. With `--dry-run=server` it says the
  same and makes nothing. With `--dry-run=client` the cluster is not asked, and nothing is
  said. What a failed apply did make depends on what else has been said. As the project
  was created, with no ConfigMap `{{slug}}-identity`, it is a server that does not start:
  each pod says which of its three settings it was not given, is restarted, and nothing
  answers. With that ConfigMap made and the line still not filled in, it is a server that
  starts and reaches no provider, and answers 500 to a request that carries a token. An
  address nothing answers at would have been taken without a word, and found out by a
  caller. The file says what to put for a provider whose addresses stay put, for one in
  the cluster, and for one whose addresses cannot be listed. What it does not do unasked
  is let the server out to anywhere on that port: anywhere is the rest of the cluster,
  the address a machine's metadata is served at, and every address on the internet. Only
  the server is let out. What serves the app asks the provider nothing: the browser does.

- **Names are looked up at the cluster's DNS and nowhere else.** Port 53 to any address
  is a way out for whatever a pod holds, a name at a time. A cluster whose DNS is not
  pods labelled `k8s-app: kube-dns` in `kube-system` (k3s, kind, minikube, Docker Desktop
  and EKS's CoreDNS all are) needs the policy `{{slug}}-dns` changed to say what it is, or
  nothing of the project's can find its database by name.
- **A policy is only as good as what enforces it.** A cluster whose network does not
  enforce policies takes these, lists them, and does nothing with them. This tells which
  yours is, once the project is deployed from `local/`:

  ```bash
  kubectl run stranger --namespace default --rm --attach --restart=Never --image=postgres:18 \
    --command -- pg_isready --host={{slug}}-postgres.{{slug}} --timeout=5
  ```

  The stranger is put in `default`, and so calls the database by its namespace as well as
  its name. In the project's own namespace a pod made this way would be refused before
  it asked anything, since it starts as root.

  `no response` is a cluster that enforces them: a pod that is nothing of this project's
  got no answer from its database. `accepting connections` is one that does not.

<!-- formation:end -->

<!-- formation:block on-aws -->

**There are two things to fill in before the first release**, as there are
[on a cluster of your own](#on-kubernetes). The project is not applied until
`deploy/kubernetes/base/identity.yaml` says where its identity provider is: the release
below makes everything else and fails at that one policy
([who the pods may talk to](#who-the-pods-may-talk-to)).

The other is whose tokens the servers believe, which on AWS is the ConfigMap at the end
of `deploy/kubernetes/aws/identity.yaml`. Terraform makes no identity provider, so
nothing it writes says which is yours, and the file makes nothing as the project is
created: take the `#` off the ConfigMap and put your provider's addresses in. Left as it
is, the servers stop as they start, saying which settings they lack, and the release
waits at `kubectl rollout status` until it gives up. The app's own settings go in the
same ConfigMap, and `OIDC_CLIENT_ID` is a line to add there for it.

<!-- formation:end -->

<!-- formation:block what-is-recorded -->

**These logs say where people came from, and the service's own names them.** An address a
caller came from is in the load balancer's log and the network's. Who a caller is, is in
the service's record of [who changed what](#who-changed-what): the name the identity
provider knows them by (a token's `sub`), which at one provider is a number that means
nothing elsewhere and at another is somebody's address. So who may read these is a
decision, and nothing here makes it. As applied, it is everyone in the account
whose role lets them read CloudWatch Logs or that bucket, and everyone who may read pods'
logs in the cluster. Narrow both, in IAM and in the cluster's own roles, to the people
whose work it is.

<!-- formation:end -->

<!-- formation:block callers-with-a-certificate -->

`deploy/kubernetes/aws-door/` is everything `deploy/kubernetes/aws/` is, with the pods
bound to the load balancer and a policy that lets it in. From then on it is the overlay a
release applies, in place of the other. It is the same base underneath, so the project
is not applied by this overlay either until `deploy/kubernetes/base/identity.yaml` says
where its identity provider is. Whose tokens the servers believe is said once, in
`deploy/kubernetes/aws/identity.yaml`, and this overlay has what that file makes. The
apply writes `door.env` beside it (which
target group, which addresses the load balancer sends from, what it checks of a caller,
which header it names a caller's certificate in), to be committed as the other two files
are. `kubectl delete --kustomize deploy/kubernetes/aws-door` takes away what the same
line takes for `aws/`, which this overlay holds whole: the namespace, and everything in
it.

- **The certificate for the name.** With `zone_id`, AWS issues it, proves the name is
  yours by a record in that zone, renews it, and points the name at the load balancer.
  Where the name's DNS is somewhere else, give `certificate_arn` in its place (a
  certificate already in AWS Certificate Manager: one from an authority of your own,
  imported, say) and point the name at the output `door_address` yourself.
- **What it accepts.** HTTPS on port 443 and nothing else: there is no listener on port
  80, not even one that redirects. TLS 1.3, and 1.2 with forward secrecy, with the
  post-quantum key exchange for a client that can do it. Unlike the database it does not
  insist on that, because its callers are browsers nobody here chose. With `fips = true`
  it is AWS's FIPS policy of the same.
- **Who may reach it.** Whoever `door_access_cidrs` names, as IPv4 ranges, and Terraform
  plans no way in until it is said: the networks callers come from, or, for people behind
  a boundary of their own (an agency network on its way to GovCloud through a cloud
  access point), the ranges that boundary sends from. For something meant for anyone,
  `["0.0.0.0/0"]`, written out. `door_internal = true` gives it no address the internet
  can reach.
- **What it writes down.** Every request, and every connection where it asks for
  certificates, in a bucket of its own ([What is recorded](#what-is-recorded)).
- **What reaches the pods.** The load balancer and nothing else. Its security group is
  let in on the one port, and `aws-door/door.yaml` lets in the addresses it sends from.
  Behind it is the one program: the app at the root, and the API under `/api`.
- **What it can do that this project does not use.** `door.tf` can have the load
  balancer ask each caller for a certificate of their own, and `door.env` carries what
  it would then tell a service that goes by one. This project's service does not: it
  goes by the token a request carries, whatever the request came through, and reads no
  header of the load balancer's (`aws-door/identity.yaml` says so). Leave
  `client_ca_bundle` unset.

**None of this has been applied to AWS for a project of this shape.** Everything under
`deploy/` is, file for file, what a project created with
`--template rust-service --auth oidc` has: this project's service with no app, in one
image behind one Service. The way in has been applied twice in front of a project of
that template, the second time on 10 December 2026, and each went by a certificate the
load balancer checked: nothing of formation's has been applied to AWS with an identity
provider in it. What this project
adds is inside the image, where nothing under `deploy/` looks: the built app, and the
program serving it.

That addition is held to this much. Each time formation changes, a project like this one
is created and put through its own checks: the crate's format, lints, tests and build,
the tests of what serves the app among them; the app's types, its tests against the
program that build left, with somebody signed in at it, and its own build; the program
started as its image starts it, told where the built app is and whose tokens to take,
against a stand-in for a provider, and asked for a page, its policy and a script, where
the page names that provider and the policy lets the app reach it, a token for calling
the service is somebody under `/api`, the ID token signed beside it is nobody, and a
record sent as that somebody is read back; `formation sync`, which must change nothing;
and a second resource added to both halves and tested in both.

A second check deploys a project of this template, on a machine and not on AWS: one
that asks nobody who they are, created from what would be published. Its app is
installed, typechecked, tested and
built. Its image is built and run told nothing, where it serves the page under its
policy, the script that page names, and the API under `/api`, as a user that is not
root, with no compiler and no Node in it, and stops when asked. `docker compose up` is
run with it, and a record written under `/api` is still there after a `down` and an
`up`. Then it is deployed to a cluster in a container, with the lines
`deploy/kubernetes/local/kustomization.yaml` gives. The page and its script are asked for
through the Service. A second version with a migration is deployed over the first, and
the first over the second, while the servers are asked without a break. The servers are
evicted as a machine being emptied evicts them. The overlay for AWS is applied on that
cluster, with a stand-in for what Terraform makes, and the Terraform is formatted,
validated and tested with no account. After each of those deploys the page is asked for
again.

<!-- formation:end -->

<!-- formation:block a-way-in-2 -->

**That walk is not of this project.** The project it walks asks nobody who they are, and
this one sends its callers to an identity provider. What the two have in common is held
there: how the image is built, the pods and who may reach them, a release and going
back.

**A second walk is of a project created as this one was**, each time formation changes,
and holds what is this project's alone as far as a cluster in a container. Told nothing,
its program has to stop and say which settings it lacks, under cargo and as the image.
Told of keys in the next container and not that they come unencrypted, the image has to
stop and say why. Beside a stand-in for a provider, which is a provider's keys and
tokens signed with them and nobody signing in, it is asked who a caller is under cargo,
as the image, in compose and on that cluster: somebody for a token the stand-in's key
signed for this service, and nobody with no token, with one another key signed, one
meant for another service, one from another provider, or one that has expired. In
compose the page it serves has to name the provider and the app's name there, under a
policy that lets the app reach the provider.

On the cluster it is first applied as it was created, which has to fail on the one
policy whose `cidr` nobody has filled in. Then the two things
[On Kubernetes](#on-kubernetes) says to fill in are filled in, with the stand-in's
address and port, and a second version is deployed over the first, the first over the
second, and the servers evicted, with every request carrying a token.

Then its overlay for AWS is applied on that cluster, with a stand-in for what Terraform
makes and the stand-in for a provider still beside it. As created,
`deploy/kubernetes/aws/identity.yaml` has to make nothing. The `#` is taken off the
ConfigMap at its end and the stand-in's addresses written there, with one line more that
is not yours to add: `OIDC_JWKS_UNENCRYPTED`, since the stand-in has no certificate. A
record is written with a token and read back, and the same record asked for with no
token has to be refused. The overlay with a way in is built with that ConfigMap in it,
and not applied. Its Terraform is formatted, validated and tested with no account.

What neither walk has done is apply this project to AWS, or to any cluster with a real
provider's addresses in its files. Nor has either fetched keys over HTTPS from a pod: the
stand-in has no certificate, and the servers take its keys as `OIDC_JWKS_UNENCRYPTED`
lets them. So the first release on AWS, and the first token checked on a cluster against
a provider with a certificate, are checks nobody has run for you, as well as steps on
the way.

Newer than the first of those applies, and applied to AWS only on 10 December 2026, in
front of a project of that template: the namespace and what it holds pods to; where
names may be asked; and everything under [What is recorded](#what-is-recorded) and under
[What it is encrypted with](#what-it-is-encrypted-with). Past that one apply, what can
hold them with no account is Terraform's own tests, which the second walk runs, and what
the overlays build to, which is yours to look at, as above. Seven things only an apply
shows. What that one showed is said of each it could, and the first apply of this
project's shape is yours:

- **That the server reaches the provider's keys.** The one policy that lets it out names
  the addresses you wrote (`base/identity.yaml`). Whether those are where the provider
  answers, as the cluster reaches it, is seen when the first token arrives: where they
  are not, a request that carries one is answered `500`, and the server's output says
  why.
- **That somebody can sign in at all.** Every check of this project signs in at a
  stand-in on one machine. A real provider, the app's address on this deployment as its
  redirect URI, the page told the provider by the program that serves it (`OIDC_ISSUER`
  and `OIDC_CLIENT_ID`, from the ConfigMap), and the browser sent there and back through
  the load balancer: the first sign-in is the first time any of that is seen.

<!-- formation:end -->

<!-- formation:block who-is-calling -->

Every request carries a token an identity provider signed, and the service checks it:
that is `"auth": "oidc"`, under `"server"` in `formation.config.json`. Each resource's
`"access"` says who may do what to it:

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

A rule is `"anyone"`, `"signed-in"` (whoever the service could identify) or a list of
roles, any one of which is enough. `"read"` covers reading one record and listing them,
and `"write"` covers creating, updating and deleting, unless the operation has a rule of
its own. Every operation a resource has must be covered: nothing is granted by leaving
it out, and `formation sync` stops and says which is missing. The project is created
with `"read"` and `"write"` open to whoever is signed in.

A rule is about an operation on a resource. There is none about which of its records a
caller is given: `"records"`, which says that in a project with a TypeScript API, is
refused here.

The rules are generated into each resource's `handlers.rs` as a table of constants
(`MAY_CREATE` and the rest), and every handler asks its own before it looks at anything
else about the request. A caller the service could not identify is answered `401`, with
what to come back with in `WWW-Authenticate`. One it could, who holds none of the roles
an operation asks for, is answered `403`. `GET /whoami` answers who the service takes
the caller to be, as JSON: it is what the app asks before it draws anything for
somebody, at `/api/whoami` on its own address. The same rules are generated into
`web/src/web/pages.tsx`, which is how the app knows what to offer whom.

How a caller is identified is `src/auth.rs`, which is yours. It checks the token's
signature against the provider's published keys, and that it comes from the provider
this service trusts, is meant for this service and has not expired. It reads these from
the environment when the server starts, and the server does not start without the first
three:

| Setting                   | What it is                                                                                                                                                                                                   |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `OIDC_ISSUER`             | the provider, exactly as its tokens name it (`iss`)                                                                                                                                                          |
| `OIDC_AUDIENCE`           | who a token must be meant for (`aud`): this service's name at the provider, which is its own and not an application's client id                                                                              |
| `OIDC_JWKS_URL`           | where the provider publishes its signing keys, over `https://`                                                                                                                                               |
| `OIDC_ROLES_CLAIM`        | optional. Where in a token the caller's roles are, as a dotted path. Left out, the roles they hold at this service alone: `roles` under `OIDC_AUDIENCE`'s name under `resource_access` (Keycloak). See below |
| `OIDC_TOKEN_TYPE`         | optional. `at+jwt`, to take a token only when its header says it is an access token (RFC 9068). See below                                                                                                    |
| `OIDC_AUTHORIZED_PARTIES` | optional. The client ids whose tokens are taken, with commas between. See below                                                                                                                              |
| `OIDC_CA_FILE`            | optional. A PEM file of the authorities believed about the provider's own certificate, in place of the public ones compiled in                                                                               |
| `OIDC_JWKS_UNENCRYPTED`   | optional, and for development only: the host of an `http://` `OIDC_JWKS_URL` in another container, said again. See below                                                                                     |

The service never sees a password or a smart card. Signing in, with whatever it takes (a
certificate on a card, a second factor), is the identity provider's, and what reaches this
service is the provider's signed statement of who that was. `compose.yaml` hands them
on from your shell or a `.env` file, and `base/api.yaml` reads them
from a ConfigMap named `{{slug}}-identity`. The app's own settings go in the same
ConfigMap, since the service is what serves it: `OIDC_CLIENT_ID`, and `OIDC_SCOPE` and
`WEB_CONNECT` where they are wanted.

The provider's keys are fetched when the first token arrives and kept for ten minutes.
They are asked for again sooner when a token names a key that is not among them, at most
every thirty seconds, which is how a provider's change of keys reaches a running service.
When they cannot be had, a request that carries a token is answered `500` and not `401`:
the caller was not refused, the service could not check. A token signed with a shared
secret (`HS256`) is never believed, nor one that does not say when it expires, who issued
it or who it is for.

The keys come over HTTPS, and whose word is taken for the provider's certificate is
compiled into the program: the public authorities, as Mozilla lists them
(`webpki-root-certs` in `Cargo.toml`), and not whatever the machine holds. A provider
inside an organisation answers with a certificate the organisation's own authority
signed, which no public list has. Name that authority's certificate in `OIDC_CA_FILE`,
and it is believed in place of the public ones, for fetching the keys and for nothing
else. What goes in the file is the authority's own certificate as PEM, the one at the top
that is signed by itself, and after it any between that and the provider's own that the
provider does not send. The server reads it once, as it starts: with a file it cannot
read, or one that holds no certificate, it does not start, and says which.

Where the file is depends on where the server runs:

- Under `cargo run`, anywhere on the machine: `OIDC_CA_FILE=/path/to/authority.pem`.
- In compose the setting is a path inside the container, so the container has to be given
  the file as well. `compose.yaml` has the lines for that behind a `#`: put the
  certificate at `deploy/identity-ca.pem`, take the `#` off, and set
  `OIDC_CA_FILE=/etc/identity-ca/ca.pem`.
- On Kubernetes the file is a ConfigMap named `{{slug}}-identity-ca`, which
  `base/api.yaml` mounts at `/etc/identity-ca` wherever there is one. A project with none
  runs as it did. `local/identity.yaml` and `aws/identity.yaml` offer that ConfigMap, and
  the setting beside the others, each behind a second `#`, and `base/identity.yaml` says
  what a server says when it has one and not the other. A server reads the file when it
  starts and not again: after either ConfigMap is made or changed,
  `kubectl rollout restart deployment/{{slug}} --namespace {{slug}}` starts the servers
  again.

What has been tried is the program, where this template is kept: started beside a
provider whose certificate an authority made for the purpose signed, it does not fetch
the keys untold, and does once the authority is named. This project's own tests do not
try it: it takes a server with a certificate, and nothing in `Cargo.toml` makes one. What
has not been tried is a real organisation's certificates, and a pod reading the file on a
cluster. What these manifests build has been read as text, and no server has been
started from them with such a provider beside it.

Checking a token takes three crates in `Cargo.toml` that a service which asked nobody
would not have: `jsonwebtoken`, `reqwest` and `webpki-root-certs`. And on Kubernetes the
server has to be let out to fetch the keys, which is the policy in `base/identity.yaml`.

**Which token.** A provider signs more than one kind of token with the same keys. When
somebody signs in to an application, the application is handed an ID token: the
provider's statement, to that application, of who signed in. It is not permission to call
anything, and a service that took one would be called by whoever an application showed it
to. This project's own app is handed both, and sends the service the one for calling it
(`web/src/web/session.ts`). A token does not have to say which kind it is, and no one
mark is on every provider's ID token. `src/auth.rs` goes by the marks it knows, and
refuses a token that

- says in its header that it is anything but a JWT or an access token (a `typ` other
  than `JWT` or `at+jwt`, with `application/` before it or without, in letters of
  either case),
- says among its claims that it is anything but `Bearer` (a `typ` there is Keycloak's
  own: it writes `ID` in an ID token, and `DPoP` in a token that is good only with a
  proof of possession, which this service does not check),
- says among its claims that it is for anything but `access` (a `token_use` there is
  Amazon Cognito's own: it writes `id` in an ID token, and marks one in no other way),
  or
- carries `at_hash` or `c_hash`, which OpenID Connect defines for an ID token and for
  nothing else.

It also refuses a token that carries `cnf`, which is not an ID token's mark. It binds a
token to a key, and such a token is good only with a proof that whoever sends it has that
key: a DPoP proof, or the certificate the connection was made with. This service checks
no such proof, so a project whose provider issues DPoP or certificate-bound tokens cannot
use this template as it is.

A caller with such a token is answered as with any token that will not do: `401`, and
nothing of why. Why is on the server's output, once for each reason and for the first
twenty of them, and never the token. What a token said is shown there in plain
characters, and 64 of them at most.

That does not refuse an ID token that carries none of those marks, and a provider may
sign one. What does is the audience. An ID token names the application it was issued to in
`aud`, so give this service a name of its own at the provider for `OIDC_AUDIENCE`, and
never the client id the app signs people in with. Two settings close what is left, where
the provider allows:

- `OIDC_TOKEN_TYPE=at+jwt` takes a token only when its header says it is an access
  token (`at+jwt` or `application/at+jwt`), which is how RFC 9068 tells the two apart
  for good. The provider has to be set to issue such tokens: against one that is not,
  every caller is refused. With anything else in the setting the server does not start.
- `OIDC_AUTHORIZED_PARTIES=web-app,cli` takes a token only when it was issued to one of
  the clients listed: its `azp`, or its `client_id` where it has no `azp`. A token that
  names neither is refused, and that is every token of a provider that names the client
  some other way (Okta writes `cid`, and Entra ID `appid` in its version 1 tokens): do
  not set it against one. With an entry that is empty the server does not start.

One case nothing above is sure to close: a provider that knows the application and the
service as one thing, as one app registration in Entra ID that is both. Its ID token
names this service in `aud`, says `JWT` in its header and carries none of the marks, and
it is taken. Register the service on its own there.

**Whose roles.** With `OIDC_ROLES_CLAIM` left out, a caller's roles are the ones they hold
at this service and nowhere else: `roles`, under the name `OIDC_AUDIENCE` holds, under
`resource_access`, which is where Keycloak puts the roles of one client. The audience is
taken as one name, dots and slashes included. A realm's roles (`realm_access.roles`) are
not read unless the setting says so, because they are every service's at once: somebody
made a `maintainer` there for another service would be one here. They were what a project
read when the setting was left out, before, so a project that goes by them sets
`OIDC_ROLES_CLAIM=realm_access.roles` to go on doing so. Without it, a caller whose roles
are only the realm's is signed in with none, and is answered `403` wherever a role is
asked for. The setting is a dotted path, one name to a step, so it cannot name a claim
whose own name has a dot in it (`https://example.com/roles`).

`OIDC_JWKS_URL` is an `https://` address. The keys are the whole of what the service
believes, and keys that come unencrypted are keys whoever is on the way can replace with
their own. An `http://` address is taken for a provider on the machine the service is
being written on (`localhost`, `127.0.0.1`, `[::1]`) and for no other: with one anywhere
else, a host inside the cluster or a private network included, the server does not start,
and says why. Neither does it with an address that is not one of the two. The provider
`npm run dev` starts is on this machine, and so is the one the app's tests start, which
is why neither says anything more.

There is one way to say otherwise, and it is for development only. A provider run in the
next container (`http://keycloak:8080`, under compose or in a local cluster) has no
certificate to offer, and is not on the machine the service runs on. Set
`OIDC_JWKS_UNENCRYPTED` to the host of `OIDC_JWKS_URL`, exactly as that address writes
it, port included (`keycloak:8080`), and the service fetches the keys from there over
plain `http://`, and warns that it does every time it starts. It is the host, and not a
yes, so that it cannot be left on: point `OIDC_JWKS_URL` at any other host and the two no
longer agree, and the server does not start. Nor does it start with the setting beside an
`https://` address or one on this machine, where nothing is given up, so that one left
behind is noticed. Nothing here sets it, and it is not for anywhere a real person signs
in: whoever is on the network between the service and that host can answer with keys of
their own, and sign in as anybody.

This has not been run against a real identity provider. The service's tests sign tokens
with keys made for the test, and the app's tests and formation's own checks start the
program against a stand-in that publishes keys the way a provider does and signs
somebody in the way one does (`web/dev/identity.ts`).

A token counts only when it arrives once. A request with two `Authorization` headers is
read as carrying none, and its sender is nobody: one of the two is the caller's own, and
nothing says which. The generated routes ask the request for every header of that name
and go by one only when there is one (`sent_once`, in each resource's `routes.rs` and in
`src/app.rs`).

It also counts only when its value holds nothing but printable ASCII, spaces and tabs: a
token with any other byte in it is not read (that is `to_str`, in `sent_once`), and
`src/auth.rs` lets go of the spaces and tabs at a value's ends and of nothing else. The
TypeScript templates read a header the same way, so a service rewritten from one to the
other takes the same request for the same caller. They also refuse to read any such
header in a request of a hundred header lines or more, because the server under them
drops lines past a count without a word. Nothing in the service has to: the server under
it (hyper) refuses a request with more than a hundred headers outright, with its own
answer, before a route sees it. That is the server's default and nothing in this project
sets it, so a change to how the server is built (`src/listen.rs`) is where to look if
that bound is ever raised.

**All of that holds where the program serves the app, which is how a deployed request
arrives.** A request under `/api` is handed to the routes in the same process as it
arrived (`src/web.rs`): every header line, in order, a repeat as a repeat, each name as
it was written. So two `Authorization` headers are two to the routes, which rule on
them as above, and nothing is left off on the way, since there is no way: the bound on
header lines is the server's own, on any path. `web/test/sign-in.test.tsx` sends the
real service one token and two under `/api`.

Changing `"auth"` in the config changes the generated routes at the next sync, and the
pages' rules, and no file of yours. The files of yours that are written for this way of
asking would have to change with it: `src/auth.rs`, `web/src/web/session.ts`,
`web/scripts/dev.mjs` and `web/dev/`, `web/test/caller.ts` with the test beside it, and
what `Cargo.toml` and `web/package.json` bring in for it. The server refuses to start
while the config says callers are identified and `src/auth.rs` identifies nobody.

`cargo test` checks the rules as they are written: every operation that is not open to
anyone answers `401` to a caller it cannot identify, and every one that asks for a role
answers `403` to a caller who holds none. The tests read the rules from `app::GRANTS`,
which is generated from the config, so a rule changed there is held to on the next run.
`npm test`, in `web/`, holds the app to the same rules as the pages carry them: who is
shown which page, and what somebody who signed in with no role is shown where a rule
names one.

<!-- formation:end -->

<!-- formation:block who-changed-what -->

An entry also says who tried, as `"caller"`: the same thing `/whoami` answers, so
`{ "kind": "anonymous" }` for somebody who was refused because the service could not
identify them.

<!-- formation:end -->

<!-- formation:block who-changed-what-2 -->

- **Who, where nobody is asked.** A resource whose every operation is open to `"anyone"`
  asks nobody who they are, so its entries do not say.
- **What was written.** It names the record by its key and holds none of its fields. A
  log is kept longer than the records it is about and read by more people.
- **Proof of where a request came from.** It says the address the connection came from,
  which behind a proxy is the proxy's, and what the request's headers said, which is
  anybody's word ([Which request, and from where](#which-request-and-from-where)).
- **A guarantee.** The entry is written after the change and not with it, so a process
  that dies between the two has changed a record and said nothing. A record that has to
  hold whatever happens is written in the same transaction as the change, in the
  resource's Postgres repository (`src/resources/<name>/postgres.rs`).

<!-- formation:end -->

<!-- formation:block reads-too -->

An entry for a read is an entry like any other: which resource, the record for a `read`,
what it was answered with (`200`, `404`, `401`, `403`, and `422` for a list that was asked
for wrongly), and by whom, where the resource asks who is calling. A caller who was
refused a read is on record as refused. A list's entry names no record. Where it was answered `200` it says how many
records it handed over, as `"returned"`, and neither which they were nor what the list
was asked for: a filter's value is a record's value, and is no more for a log than the
record is. `/health`, `/whoami` and the service's description are no resource's, and
leave nothing.

Two things come with it, and both are yours to weigh before it is turned on:

- **The record gets much larger.** Most of what a service is asked is to read, so most of
  what is then kept is entries for reads: one for every page of every list anybody looks
  at, and the app asks for a page of a list each time one is drawn. Whatever collects the
  server's output has to have room for that, for as long as the entries are kept.
- **Entries name people.** Each says who asked: the caller's subject, which is the name
  the identity provider knows them by. With reads on record the log says who looked at
  which record and when, of everybody who uses the service. Who may read the log then
  matters as much as who may read the records.

Neither is decided here. How long entries are kept, and who may read them, is decided
where the server's output is collected.

Two things to read it by, with reads in it as without:

- **A request whose caller could not be worked out is on record by nobody named.** Where
  a resource asks who is calling and finding that out fails outright (the identity
  provider's keys cannot be fetched, say), the request is answered `500` before any
  handler runs. Its entry says what was asked for and of which record, with `500` and no
  `"caller"`. Not `anonymous`, who is somebody with no proof and is refused: this caller
  may have had every right, and nobody found out. The server's own output says what
  failed.
- **A request the time limit gave up on may be on record as answered.** Its caller was
  told `408`, and the work went on to its end and was put on record as what it came to:
  `200`, for a read. So the record can say a read was answered that nobody received. It
  errs that way and never the other: nothing is handed over that it does not hold.

<!-- formation:end -->

<!-- formation:block what-holds-it -->

`cargo test` holds the project to it: each resource's example is created, replaced,
revised and deleted and the entries are compared, a body that is refused is on record
as refused, a key 300 characters long is on record as the `404` it was answered, and a
request whose entry cannot be kept is answered as failed. The tests read `"audit"` from
`formation.config.json`. Where it says reads are kept, a list and a read are compared
the same way, a caller refused either is on record as refused, and a list or a read
whose entry cannot be kept is answered `500` with nothing of a record in it. Where it
does not, reading is checked to leave nothing.

The cases about who is refused are made from the rules in `formation.config.json`, and
counted against them: a rule that names roles and was held to nothing fails the run.

<!-- formation:end -->
