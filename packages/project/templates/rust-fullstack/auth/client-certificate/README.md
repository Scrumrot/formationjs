<!-- formation:blocks -->

<!-- formation:block opening -->

```bash
cargo test

cd web
npm install       # once
npm run dev       # the app on http://localhost:5173, the API on http://localhost:3000
npm test          # after `cargo build`, one folder up: these tests ask the real service
```

`npm run dev` starts both and stops both: the API, with `cargo run` in the folder above,
and the app on [Vite](https://vite.dev), which redraws a page as you save it. It also
says who you are, in place of the proxy that will say it once the project is deployed
([Signing in](#signing-in)). `npm run dev:web` starts the app by itself. The API is not
started again when its code changes: stop `npm run dev` and start it, and cargo compiles
what changed. Open the app and there is a page for every resource: a table of its
records, a form in a dialog to add or change one, and a button to remove one.

`cargo run` by itself does not start the API, and `npm run dev:api` is `cargo run` in
the folder above and nothing more. The service goes by what a proxy in front of it says
of a caller's certificate, and stops, saying so, until it is told which header that is
said in. [Who is calling](#who-is-calling) has the settings. `npm run dev` gives them,
and the top of `web/scripts/dev.mjs` lists each one it gives; started by itself, the API
has them from the terminal it is started in, or it stops.

<!-- formation:end -->

<!-- formation:block opening-2 -->

The API needs no database. With `DATABASE_URL` set, the server uses that Postgres and
sets its tables up from `migrations/` the first time. Without it, records are kept in
memory and are gone when the process stops, which is enough to see the API answer.

<!-- formation:end -->

<!-- formation:block opening-3 -->

Sent like that, each of those but the last is answered `401`. The project is created with
every operation open to whoever is signed in and to nobody else, and a request is
somebody's when it carries what the proxy writes of a certificate.
[Who is calling](#who-is-calling) has a request that does, and says who may do what.

<!-- formation:end -->

<!-- formation:block what-is-here -->

| Path                            | What it is                                                                 | Who owns it                         |
| ------------------------------- | -------------------------------------------------------------------------- | ----------------------------------- |
| `schemas/`                      | one schema per entity: the description everything follows from             | you                                 |
| `formation.config.json`         | which schemas are resources, and what each is generated for                | you                                 |
| `src/resources/<name>/`         | a resource in the service: types, validation, repository, routes, table    | generated, then you                 |
| `src/resources/mod.rs`          | the resources' modules, declared                                           | generated                           |
| `src/app.rs`                    | every resource mounted on one app, in memory or on Postgres                | generated                           |
| `migrations/*.sql`              | how the database gets from one version of the schemas to next              | written once, yours                 |
| `migrations/snapshot.json`      | the tables the last migration left behind                                  | formation: commit it, never edit it |
| `src/main.rs`                   | the entry point: database, migrations, listen                              | you                                 |
| `src/database.rs`               | connecting to Postgres, and applying migrations                            | you                                 |
| `src/auth.rs`                   | how the server finds out who is calling: from what a proxy in front says   | you                                 |
| `src/settings.rs`               | where it listens and how long a request is given, from settings            | you                                 |
| `src/timeout.rs`                | what happens to a request that takes too long                              | you                                 |
| `src/listen.rs`                 | serving connections: how long one has to ask, and how a stop goes          | you                                 |
| `src/cross_site.rs`             | the rule that refuses a write a page of another site had sent              | you                                 |
| `src/logging.rs`                | how what the server says about itself is written                           | you                                 |
| `src/lib.rs`                    | the crate's modules                                                        | you                                 |
| `.cargo/config.toml`            | what `cargo run` sets: this machine alone                                  | you                                 |
| `tests/app.rs`                  | the service as a whole, in memory and on Postgres                          | you                                 |
| `Cargo.toml`                    | the crates the generated code uses, and why each feature is on             | you                                 |
| `web/src/resources/<name>/`     | a resource in the app: client, form, table, pages                          | generated, then you                 |
| `web/src/web/pages.tsx`         | every resource's page, and who each is shown to                            | generated                           |
| `web/src/web/resource-map.tsx`  | each resource's form, details and client, for a screen of yours            | generated                           |
| `web/src/web/theme.ts`          | what the app looks like, from `theme` in the config                        | generated                           |
| `web/src/web/App.tsx`           | the frame around a page: the bar, the navigation, what went wrong          | you                                 |
| `web/src/web/session.ts`        | who is looking, and what requests are sent with                            | you                                 |
| `web/src/web/router.ts`         | which page an address is: the browser's own history, no library            | you                                 |
| `web/src/web/main.tsx`          | the entry point: the theme, and the app put on the page                    | you                                 |
| `web/src/web/mount.tsx`         | putting the app on the page, and the screen shown if it stops              | you                                 |
| `web/index.html`                | the one page the browser is sent                                           | you                                 |
| `web/vite.config.ts`            | the development server, the build, and where `/api` goes                   | you                                 |
| `web/scripts/dev.mjs`           | `npm run dev`: the API and the app, started together, and somebody to be   | you                                 |
| `web/src/web-server.ts`         | the deployed app's entry point: serve it, and hand `/api` on               | you                                 |
| `web/src/front.ts`              | how: what each request is answered with, and under which policy            | you                                 |
| `web/src/front-settings.ts`     | what the deployed app is told, and which headers are handed on             | you                                 |
| `web/test/service.ts`           | the service as cargo built it, started for a test of the app               | you                                 |
| `web/test/caller.ts`            | who a test of the app calls the service as, and what it is started knowing | you                                 |
| `web/test/service.test.ts`      | that starting it says what to do, and does not wait, where it is not built | you                                 |
| `web/test/web.test.tsx`         | the app in a browser's document, against the real service                  | you                                 |
| `web/test/front.test.ts`        | what serves the app, asked over HTTP as a browser asks                     | you                                 |
| `web/test/in-front.test.tsx`    | the two joined: what serves the app, in front of the real service          | you                                 |
| `web/test/certificate.test.tsx` | who the app takes somebody for, and the service through what serves it     | you                                 |
| `web/package.json`              | the app's packages, and its scripts                                        | you                                 |
| `Dockerfile`                    | the service as an image: the program and its migrations                    | you                                 |
| `web/Dockerfile`                | what serves the app as an image: the built app and one program             | you                                 |
| `compose.yaml`                  | both images beside a real Postgres, migrations as their own step           | you                                 |
| `.github/workflows/ci.yml`      | each half checked, known vulnerabilities in each, both images              | you                                 |
| `deploy/kubernetes/`            | the project on a cluster: a base, and an overlay per place                 | you                                 |
| `deploy/terraform/aws/`         | a cluster, a Postgres and a registry on AWS, for that base                 | you                                 |

<!-- formation:end -->

<!-- formation:block the-web-app -->

When something goes wrong it is said where it happened and never thrown away. A page
that could not be loaded says so in its own place, with a button to load it again. A form
the API refused shows each message under the field it is about. An address that is no
page says so, and one this viewer is not shown says that instead. If a component throws,
the whole app is replaced by a screen that says it
stopped, with the error and a button to load it again (`web/src/web/mount.tsx`).

**Who is looking.** `web/src/web/session.ts` is the one place the app's requests go out
through, and so the one place that knows who is looking. `pages.tsx` carries each
resource's rules from the config: a page is in the navigation only for a viewer who may
list it, and its New, Edit and Remove buttons are drawn only for a viewer the rule lets
through. The API still decides; the app only stops offering what would be refused.
[Signing in](#signing-in) says how somebody comes to be known.

<!-- formation:end -->

<!-- formation:block the-web-app-2 -->

That service goes by what a proxy says of a certificate, here as anywhere, and does not
start until it is told which header that is said in. `web/test/caller.ts` is where the
tests say. The service is told two headers of the tests' own, one for a certificate's
subject and one for its issuer, and whose certificates count, as a deployed one is, and
that one made-up subject holds every role the project's rules name. Each request the
tests send as somebody carries those two headers, written as the proxy would write them.
What the shell that runs the tests holds under a `CLIENT_CERT_…` name is not handed to
the service: a test says each of those, or it is not said.

<!-- formation:end -->

<!-- formation:block the-web-app-3 -->

- `test/web.test.tsx` draws the app in a browser's document (jsdom) against that service.
  It goes through every page `pages.tsx` lists: each is in the navigation, and each whose
  resource has an example is drawn with that example written to the service. So a
  resource you add is covered by it, with no test written for it.
- `test/front.test.ts` holds what serves the built app to its own rules, with something
  standing where the service would be that says what it was asked.
- `test/in-front.test.tsx` joins them: what serves the app, in front of the real service,
  with a record sent through it and listed back, and the app drawn from there. And with
  the service asked who is calling through it: the somebody it would have said, asked
  directly, and nobody where nothing was sent that says who.
- `test/certificate.test.tsx` draws the app behind a stand-in for the proxy, for somebody
  it knows, somebody it does not, and somebody it stops knowing. Then it asks the real
  service who is calling through what serves the app, with header lines written out one
  by one. The proxy's one line of each is somebody. No line, or a certificate no listed
  authority issued, is nobody. A caller's own line beside the proxy's is nobody,
  whichever came first, and so is a request that calls the proxy's header the
  connection's. One of over a thousand lines is answered `431` and the service is not
  asked.
- `test/service.test.ts` holds `test/service.ts` itself to what a run depends on it for
  when something is not as it should be: a service that is not built, a program that will
  not start or will not stop, a shell that holds a `DATABASE_URL` of its own, or a
  proxy's header of its own.

<!-- formation:end -->

<!-- formation:block signing-in -->

## Signing in

Nobody signs in on a page. Whoever is looking is whoever the browser's certificate says
(a smart card's, for one). The browser shows it to the proxy in front of the app while it
connects, the proxy checks it and tells the service whose it was, and `src/auth.rs` reads
that ([Who is calling](#who-is-calling)). `web/src/web/session.ts` is the app's half, and
there is little of it:

- Who the viewer is, and the roles they hold, is asked of the service (`/whoami`). A page
  cannot read the certificate its own connection was made with.
- Nothing is kept in the page: no token, and so nothing for a script to take.
- There is no Sign out. A page cannot take a certificate back from a connection, so the
  app does not offer a button that would only seem to.
- Somebody the service does not know is told so, and told that which certificate is
  shown is between the browser and the proxy. The button asks the service again.

The bar shows the certificate's subject whole. It is long, and it is exactly what
`CLIENT_CERT_ROLES` is written against, so somebody missing a role can read off what to
ask for.

**While developing** there is no proxy and no certificate, so `npm run dev` has the
development server say who you are in the proxy's place (`web/vite.config.ts`,
`web/scripts/dev.mjs`): a made-up subject that holds every role `formation.config.json`
names. `DEV_CLIENT_SUBJECT` makes you somebody else, `DEV_CLIENT_SUBJECT=nobody` shows
what somebody with no certificate is shown, and `CLIENT_CERT_ROLES` gives out fewer
roles. It says who issued your certificate too, a made-up authority
(`DEV_CLIENT_ISSUER`) that the service is told is the one whose certificates count, so
that what runs on your machine is the check and not the arrangement without it. Set
`CLIENT_CERT_ISSUERS` to a list that authority is not on to see what a certificate from
the wrong one is shown: the same as nobody. None of that is in the built app: what
serves it (`web/src/web-server.ts`) writes no such header.

**Deployed**, the proxy stands in front of what serves the app and not in front of the
service: requests under `/api` are handed on with the proxy's headers as they came, line
for line. So it is the app's port that the proxy alone must reach (`base/identity.yaml`
has that policy written out), and the app alone that reaches the service
(`base/web.yaml`).

What serves the app hands on a header only when it was told of it, so it has to be told
which headers the proxy writes, and is told by the settings the service is told them by:
`CLIENT_CERT_SUBJECT_HEADER`, `CLIENT_CERT_ISSUER_HEADER` and
`CLIENT_CERT_VERIFIED_HEADER`. `compose.yaml` hands them to both containers from your
shell, and `base/web.yaml` reads the ConfigMap the server reads. Told none, it hands on
nothing that says who is calling, and everybody is nobody:
[Serving the app](#serving-the-app) has the rest.

`web/test/certificate.test.tsx` draws the app behind a stand-in for the proxy, for
somebody it knows, somebody it does not, and somebody it stops knowing.

<!-- formation:end -->

<!-- formation:block serving-the-app-2 -->

In this project it reads three settings more, which are the service's: the ones that
name a header the proxy writes. It reads no header itself. They say which headers it
hands on.

| Setting                       | What it is                                                      |
| ----------------------------- | --------------------------------------------------------------- |
| `CLIENT_CERT_SUBJECT_HEADER`  | the header the proxy writes a certificate's subject in          |
| `CLIENT_CERT_ISSUER_HEADER`   | the header it writes the issuer in, where the service reads one |
| `CLIENT_CERT_VERIFIED_HEADER` | the header its verdict is in, where the service reads one       |

<!-- formation:end -->

<!-- formation:block serving-the-app-3 -->

**What the service is handed.** A request's header lines, for the few headers on a list,
and no line of any other. The list is short on purpose. What serves the app is the first
thing a request from outside meets, and whatever it hands on, the service may one day
come to believe: so it hands on what it knows the service to read, and a header nobody
named stops here. As created that is the two that say what a request's body is
(`Content-Type` and `Content-Encoding`), `If-Match`, the version of a record a save was made from, which the generated routes hold the save to, `Accept`, which a list is asked for as CSV by,
and the headers the service is
told to believe about a certificate, and no others: whatever
`CLIENT_CERT_SUBJECT_HEADER`, `CLIENT_CERT_ISSUER_HEADER` and
`CLIENT_CERT_VERIFIED_HEADER` name, read here from the settings the service reads them
from (`sentOnFrom`, in `web/src/front-settings.ts`), so that the two cannot be told
different headers. `compose.yaml` hands them to both containers from your shell, and on
a cluster `base/web.yaml` reads the ConfigMap the server reads (`{{slug}}-identity`),
when a pod starts and not again: after that ConfigMap is first made, or a header's name
in it changes, `kubectl rollout restart deployment/{{slug}}-web --namespace {{slug}}`.
Started by hand (`npm run start:web`, or the `docker run` line under
[In a container](#in-a-container)), it is told them as the service is: in its shell, or
with `--env`. Told none of them, this hands on nothing that says who is calling, the service takes
every caller for nobody, and the process says so when it starts. That is the safe way
for the two to disagree: a header the service was told of and this was not is a header
the service is never sent. No `Authorization` is handed on, and no cookie. `SENT_ON` in
`web/src/front.ts` is the first two, with why each is on the list and what was left
off (no `Accept`, no `User-Agent`: nothing the project is created with
reads one). `Origin` and `Sec-Fetch-Site` are left off too: they are read here, to refuse a write from another site, and are nothing the service has to be told. Where the body ends is not on a list at all. What serves the app says it to
the service itself, for every request, from how the body arrived: in chunks, or by its
length. Left to what a request says of itself, a body can reach the service as a second
request that nothing here read, with a certificate's subject written in it by the caller
(`framed`, in `web/src/front.ts`, says what was tried). And an answer that begins before a request's body has arrived closes the connection it was asked on, so that what is left of the body is never taken for the next caller's request (`closesEarly`, in the same file).

`API_FORWARD_HEADERS` adds to the list where the app is deployed, with commas between
(`API_FORWARD_HEADERS=if-none-match,x-request-id`), for routes of your own that come to read
a header. To add one for every deployment, write it in `sentOnFrom`, in
`web/src/front-settings.ts`. The process says what it hands on, in a line of its own,
each time it starts. A name that could never be handed on stops it instead, with a line
that says which, whichever setting named it: one of the four headers written here
(below), one that is about a connection, or something that is no header's name.

A header on the list is handed on as it arrived: every line of it, in order, a header
sent twice as two, each name as written. The service decides who is calling from them,
and takes a header that says so and arrived twice for one not sent, so this must not be
where two become one. What is never handed on, whatever the list says, is what was about
the connection and not the request: `Connection`, `Keep-Alive`, `TE`, `Trailer`,
`Transfer-Encoding`, `Upgrade`, `Proxy-Authenticate`, `Proxy-Authorization`, and every
header the request's own `Connection` lines name (RFC 9110, 7.6.1). A caller who names
the proxy's header there has asked for it to be dropped, and is nobody to the service. A
request for the service with 94 header lines or more is answered `431` here and goes no
further. What is handed on is at most six lines longer than what arrived, and the
service is kept under a hundred: `web/src/front.ts` has the arithmetic, and
`test/front.test.ts` asks for each of these over a socket.

<!-- formation:end -->

<!-- formation:block serving-the-app-4 -->

To serve `web/dist/web/` from something else (a CDN, an object store behind a gateway),
that has the same rules to keep: requests under `/api` go to the service with the `/api`
taken off, with no header the service is not meant to read, and with the lines of the
headers it is meant to read as they arrived, two of one name still two, and any other
path that is not a file is answered with `index.html`. See that it does the first of
those before it is trusted with it: one that joins two headers of a name into one hands
the service a caller it would have refused, and one that hands on every header hands on
whichever the service comes to believe next. The settings are then the build's
(`VITE_…`), and the policy is that thing's to send.

<!-- formation:end -->

<!-- formation:block on-kubernetes -->

**There is one thing to do first, and it is yours to decide.** The servers do not start
until they are told which header a proxy writes a certificate's subject in, and a cluster
on your own machine has no such proxy. As the project is created, `local/identity.yaml`
tells them nothing: the lines below make everything, and the servers stop as they start,
saying which setting they lack. To try the project there, take the `#` off the ConfigMap
at the end of that file, which holds the made-up names [Who is calling](#who-is-calling)
uses for trying the project by hand. Somebody to the servers is then a request that
carries both headers, `x-client-subject` and `x-client-issuer`, with the made-up
authority that file lists. A browser sends neither, so the app opened through the forward
below shows what somebody with no certificate is shown.

Take the `#` off before the first apply, or start the app's pods again after it. The
pods that serve the app read the same ConfigMap, for the two headers' names, and hand on
to the servers only the headers they were told of. Unlike the servers they start without
it, and are not started again when it is made: pods that started untold hand on neither
header, and every request through them is nobody's, until
`kubectl rollout restart deployment/{{slug}}-web --namespace {{slug}}`.

**Those settings are for a cluster that is yours alone, and are never a deployment's.**
No proxy writes headers by those names, so none writes over them: behind any proxy, a
caller's own arrive as they were sent, and whoever can reach a server is whoever they say
they are. What keeps that to you is that nothing reaches the servers but your forward,
which takes a cluster that enforces policies
([Who the pods may talk to](#who-the-pods-may-talk-to) has the line that tells). What a
deployment says in their place is in `base/identity.yaml`.

<!-- formation:end -->

<!-- formation:block who-the-pods-may-talk-to -->

| Policy                                         | In                    | What it lets                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{slug}}-default-deny`                        | `base/network.yaml`   | nothing, to or from any pod of the project's                                                                                                                                                                                                                                                                                                      |
| `{{slug}}-dns`                                 | `base/network.yaml`   | every pod look up a name, at the cluster's own DNS (the `kube-dns` pods in `kube-system`) and nowhere else                                                                                                                                                                                                                                        |
| `{{slug}}-web-to-api`, `{{slug}}-api-from-web` | `base/web.yaml`       | the app's pods ask the server's, and nothing else ask them                                                                                                                                                                                                                                                                                        |
| `{{slug}}-from-proxy`                          | `base/identity.yaml`  | the proxy in, to the app's pods, once it is said which proxy that is: the file is about that proxy and holds this with a `#` on every line                                                                                                                                                                                                        |
| `{{slug}}-database`, `{{slug}}-postgres`       | `local/postgres.yaml` | the server and the migrations reach the Postgres pod, and nothing else reach it                                                                                                                                                                                                                                                                   |
| `{{slug}}-database`                            | `aws/network.yaml`    | the server and the migrations out to the network the database is in, on port 5432                                                                                                                                                                                                                                                                 |
| `{{slug}}-dns-address`                         | `aws/network.yaml`    | every pod look up a name at the one address Terraform writes: the `.10` address of the range the cluster gives its Services. On EKS in Auto Mode the DNS is not pods that a policy can name, and that address is where AWS says it answers. That is AWS's documented arrangement, and it held where these files were applied, on 10 December 2026 |

<!-- formation:end -->

<!-- formation:block who-the-pods-may-talk-to-2 -->

Four things follow from starting shut.

- **Nothing lets a request in.** `kubectl port-forward` is not stopped, since it arrives
  inside the pod. Anything else is: an Ingress controller or a gateway is let in by the
  overlay that adds it, with a policy that names who. It is let in to the app's pods
  (`app.kubernetes.io/component: web`, port 8080) and not the server's. The top of
  `base/network.yaml` has one written out, for the server: change the component and the
  port. For the proxy that checks callers' certificates, `base/identity.yaml` has it
  written out for the app's pods already.
- **An overlay of your own says where the database is**, as `local/` and `aws/` each do.
  Without that the server cannot reach it, and a server that cannot reach its database
  does not start.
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

**The lines below do not bring this project up by themselves.** Its servers do not start
until they are told which header a proxy writes a certificate's subject in, and under
`deploy/kubernetes/aws` nothing checks a certificate. So `aws/identity.yaml` tells them
nothing, on purpose, and offers nothing to take a `#` off: the lines make everything, the
servers stop as they start, saying which setting they lack, and the release waits at
`kubectl rollout status` until it gives up.

What checks a certificate on AWS is the load balancer Terraform makes once it is given a
domain and whose certificates to take: [A way in](#a-way-in) and
[Callers with a certificate](#callers-with-a-certificate), below. Say both in
`terraform.tfvars` before the first release, and release with
`deploy/kubernetes/aws-door` in the `kubectl apply` line in place of
`deploy/kubernetes/aws`. Every other line is as it is written.

<!-- formation:end -->

<!-- formation:block what-is-recorded -->

**These logs name people, and so does the service's own.** An address a caller came from
is in the load balancer's log and the network's. A caller's certificate's subject is in
the load balancer's connection log, and in the service's record of
[who changed what](#who-changed-what): on a smart card that subject may be the holder's
name and an ID number (`CN=LAST.FIRST.MIDDLE.1234567890`). So who may read these is a
decision, and nothing here makes it. As applied, it is everyone in the account
whose role lets them read CloudWatch Logs or that bucket, and everyone who may read pods'
logs in the cluster. Narrow both, in IAM and in the cluster's own roles, to the people
whose work it is.

<!-- formation:end -->

<!-- formation:block a-way-in -->

Nothing above can be reached from outside the cluster. Give Terraform a domain and it
makes the way in (`door.tf`): a load balancer in front of what serves the app, a
certificate for the name, and the check of each caller's own certificate, which this
project goes by ([callers with a certificate](#callers-with-a-certificate), below). In a
file called `terraform.tfvars`, beside the configuration:

<!-- formation:end -->

<!-- formation:block callers-with-a-certificate -->

`deploy/kubernetes/aws-door/` is everything `deploy/kubernetes/aws/` is, with the pods
bound to the load balancer and a policy that lets it in. From then on it is the overlay a
release applies, in place of the other. The apply
writes `door.env` beside it (which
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
- **What reaches the pods.** The load balancer reaches the pods that serve the app, on
  their port (8080: `door-target.tf`), and nothing else does. Its security group is let
  in on the one port, and `aws-door/door.yaml` lets in the addresses it sends from. The
  server's pods are reached by the app's alone (`base/web.yaml`), and not by the load
  balancer.
- **Whose certificates it checks.** Nobody's, until it is told whose, and until then the
  project's server does not start behind it. That is the next section.

#### Callers with a certificate

Name who signs the certificates callers sign in with (a smart card's, for one), and what
those authorities have taken back:

```hcl
client_ca_bundle        = "authorities.pem" # PEM, one authority after another
client_issuers          = ["CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US"] # whose certificates sign people in
client_revocation_lists = ["revoked.pem"]   # CRLs, as PEM
```

The load balancer then asks every caller for a certificate while the connection is made,
and refuses one that no authority in the file signed, that is past its date, or that is on
a list. A request it lets through carries the certificate's subject in the header
`X-Amzn-Mtls-Clientcert-Subject`, and its issuer in `X-Amzn-Mtls-Clientcert-Issuer`: both
were seen where this was applied.

The project's server reads those headers, and is told their names, and which issuers sign
people in (`client_issuers`), by the overlay, from Terraform, and by nothing else. While
the load balancer checks no certificates the names are empty and the server does not
start. That is on purpose: a load balancer that asks nobody for a certificate passes on
whatever a caller wrote in those headers. Name the authorities and the issuers, and make
the change by the three lines below. Who has which roles is `CLIENT_CERT_ROLES` in
`aws-door/identity.yaml`, by subject exactly as `/api/whoami` answers it, and the server
reads it when it starts, so
`kubectl rollout restart deployment/{{slug}} --namespace {{slug}}` after a change to it. A change of `client_issuers` needs no such restart: the overlay writes the list on the server's pods as well as in their settings (the annotation `door-issuers`), so applying the overlay with a new list replaces them, as a release does.

**Turning the check of certificates on, or off, is three lines in this order**, and the
way in answers nobody from the first until the last has finished:

```bash
terraform -chdir=deploy/terraform/aws apply
kubectl delete targetgroupbinding {{slug}}-door --namespace {{slug}} --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/aws-door
```

A server started while certificates were checked believes the header that names a
caller, and goes on believing it for as long as it runs. Were the check taken off the
load balancer while such a server was behind it, whoever wrote the header would be
whoever they wrote. Two things keep a server from being behind a load balancer it was
not started for, and neither is a step for somebody to remember.

- **Terraform does not change the load balancer where it stands.** When whether it
  checks certificates changes, either way, the listener and the target group are both
  replaced (`door.tf`), and the new target group has no pod in it. The pods are still
  bound to the old one, which is gone. So from that apply the way in answers `503` to
  everybody, and that is the first line doing its work, not a fault.
- **Every pod is marked with what the load balancer checked when the pod was made**
  (the label `door-checks`, which the overlay writes from `door.env`), and every Service
  sends only to pods that carry the mark for what it checks now: the one the load
  balancer is bound to, in front of what serves the app, and the one the app asks the
  server through. So when the third line binds the first to the new target group, a
  server left running from before is behind neither. Where the check was taken off, the
  new servers do not start, as above, and nobody is let in. What serves the app does
  start, so the way in answers `503` until that is up, and then answers every request
  for the server `502`: the project has nothing to go by any more, and is to become one
  that asks somebody else.

The second line is there because a binding cannot be pointed at another target group
once it is made. Nothing is restarted by hand: a new mark is a change to the pods, and
the third line replaces them.

What this does not cover is a change made behind its back, and there are two. The check
turned off on the listener itself, in AWS's console or by its CLI, leaves the target
group and the pods behind it where they were, the servers believing the header, until
the next `terraform apply` puts the check back. And `door.env` is a file: edited by hand
to name the new target group beside the old mark, it says what is not so, and the
overlay believes it. Neither is done by accident and nothing here stops either. Who may
change a listener is IAM's to say (`elasticloadbalancing:ModifyListener`), and `door.env`
is written by Terraform and by nobody else.

What to know before anybody is trusted by it:

- **Take it that the load balancer does not check what a certificate is for.** It checks
  that an authority in the file signed it, its dates and the lists: that much was seen
  where this was applied. Whether it reads anything more of a certificate (its key usage,
  its policy) has not been seen, and this project assumes that it does not: that every
  certificate under any authority in the file gets as far as the service, and that any of
  those authorities can put anybody's name on one. That is an assumption, made the way
  round that costs nothing if it is wrong, and not something observed of AWS. It is why
  `client_issuers` has to be set with `client_ca_bundle`, and Terraform refuses the one
  without the other: the service takes a caller for somebody only when the issuer the
  load balancer names is on the list ([Who is calling](#who-is-calling)). Where one root
  signs for people and for other things too, what belongs in the file and on the list is
  the authorities that issue people's identity certificates: those intermediates, and any
  others whose certificates you accept for signing in. Not the root. Under the root, every email, device and software
  certificate would sign in, if the load balancer does not tell one from a person's, as
  is assumed. Whether the load balancer verifies a certificate against intermediates
  with no root in the file is for you to see when you apply. If it has to have the root,
  the list is all that keeps the rest of that root's certificates out. **All of this is
  guidance for you to confirm**: what the load balancer reads of a certificate, with
  AWS, and which authorities belong here, against what the organisation that issues the
  certificates publishes and with whoever accredits the system. None of it is something this project has verified.
- **A name on the list is the issuer as the load balancer writes it**, which AWS
  documents as the name in RFC 2253 form: most specific part first, commas with no space
  after them. Where this was applied, on 10 December 2026, it wrote an authority made as
  `/C=US/O=Formation Proof/CN=Formation Proof Authority` that way:
  `CN=Formation Proof Authority,O=Formation Proof,C=US`. A name with more in it, or with
  a character that has to be escaped, has not been seen. A name that does not match
  signs nobody in, so the mistake shows at once: somebody with a good certificate is
  answered as nobody by `/api/whoami`, and
  `kubectl logs deployment/{{slug}} --namespace {{slug}}` has the issuer as it was
  written, to put in `client_issuers`.
- **Revocation is by list, and a list is as current as the last apply.** The load
  balancer reads the lists it was handed, and a certificate on one was refused where this
  was applied. AWS documents no asking of an authority whether a certificate still holds
  (no OCSP), and this project takes it that there is none. Fetch the authority's lists and
  apply on the schedule it publishes them, or a certificate taken back yesterday is let
  in today.
- **AWS limits what it will hold.** As it documented them when this was written: 25
  authorities, a chain four deep, 30 lists, 50 MB a list, half a million entries. None of
  those was reached here. Some can be raised by asking AWS. A large authority has more
  than fits, so name the ones that sign what your callers sign in with, not every one it
  has.
- **Two things to see for yourself.** AWS's documentation does not say what the load
  balancer does with these headers when a caller sends their own. Where this was applied
  it wrote over both (below): the subject's, and the issuer's, which a caller with a good
  certificate sent naming another issuer on the list. That is what was seen, and not a
  promise of AWS's. Send each, with a certificate of yours, and read what comes back:

  ```bash
  curl --cert me.pem --key me.key -H "X-Amzn-Mtls-Clientcert-Subject: CN=somebody else" https://app.example.com/api/whoami
  curl --cert me.pem --key me.key -H "X-Amzn-Mtls-Clientcert-Issuer: CN=not on the list" https://app.example.com/api/whoami
  ```

  The subject has to be yours both times, and the issuer in the second answer has to be
  your certificate's own. An answer of nobody to the second means the load balancer
  handed your header on, and then a caller chooses their issuer: the request that shows
  it outright is one with a certificate from an authority in the file that is not on the
  list, sending the header with a name that is. That has to be answered as nobody. If
  either goes the other way, do not put this in front of anybody.

**None of this has been applied to AWS for a project of this shape.** The way in has been
applied twice in front of a project created with `--template rust-service`, which is this
project's service with no app in front of it, the second time on 10 December 2026, and
once in front of an app created with
`--template fullstack`, which is this project's app in front of the TypeScript service,
both from one image. There the load balancer led to what serves the app and not to the
server, a caller was served the app's page, and a pod that is not the project's could
reach neither what serves the app nor the server behind it. What this project adds to
those two is a second image, pulled from the same registry under a tag of its own, behind
the same load balancer.

All three went by a certificate, as this project does, in `us-east-1`, with an authority
and certificates made for the purpose, and what is known of the check is what was seen
there. The last, on 10 December 2026, was the only one made after the service read who
issued a certificate, with `client_issuers`, and after the listener and the target group
came to be replaced when the check changes.

- The cluster bound its pods to the target group Terraform made, and the load balancer
  found them healthy. A plan after the apply found nothing to do.
- With no authorities named, the servers did not start, and said why.
- With them named: a caller with no certificate, one the authority had taken back, one
  past its date, and one signed by an authority nobody named were each refused while the
  connection was made. A caller with a good one was answered by `whoami` with their
  certificate's subject, and so was the same caller sending that header with somebody
  else's name in it, once, twice, and in lower case. On 10 December 2026 `whoami` named
  their certificate's issuer as well, and went on naming it when they sent the issuer's
  header with another issuer on the list. The record of who changed what named them.
- A pod in the cluster that is not the project's could not reach a server to tell it
  anything.
- TLS 1.3 and 1.2 were accepted and 1.1 was not, nothing answered on port 80, and a client
  offering the post-quantum key exchange alone was given it.
- On 10 December 2026 the check of certificates was turned on, and then off, by the three
  lines above. Each time Terraform replaced the listener and the target group together, and a plan after
  found nothing to do. With the check taken off and the overlay not yet applied, the way
  in had no server to hand a request to, and a caller with no certificate who wrote the
  header was answered by no server, though the servers that would believe it were still
  running.

What was not: a certificate issued by AWS and a name pointed by it (`zone_id`), since the
runs brought their own certificate and called the load balancer by its address; a real
authority's lists, at their real size; the load balancer's FIPS policy (`fips = true`);
and GovCloud, where nothing here says a load balancer checks callers' certificates at
all.

That addition is held to less than either of them, and this is how much. Each time
formation changes, a project like this one is created and put through its own checks: the
crate's format, lints, tests and build; the app's types, its tests against the program
that build left, which stand where the proxy would, and its own build; what serves the
built app, in front of that program told which headers to read, where one line of each
is somebody, none is nobody, two of one are nobody, and a record sent as that somebody
is found in the service; `formation sync`, which must change nothing; and a second
resource added to both halves and tested in both. And the files in this folder and
`compose.yaml`
are read as they are written, for what they must say: which image each thing runs, who
may reach whom, where the way in leads.

<!-- formation:end -->

<!-- formation:block a-way-in-2 -->

**That walk is not of this project.** The project it walks asks nobody who they are, and
this one goes by a certificate a proxy has checked. What the two have in common is held
there: how each image is built, the pods and who may reach whom, a release of two
images.

**A second walk is of a project created as this one was**, each time formation changes,
and holds what is this project's alone as far as a cluster in a container. Told nothing,
its server has to stop and say which setting it lacks, under cargo and as the image.
Told the made-up names [Who is calling](#who-is-calling) gives, it is asked who a caller
is under cargo, as the image, in compose and on that cluster: somebody for a request
that carries both headers, and nobody for one that carries neither, the subject alone, or
an authority that is not on the list. In compose the same is asked through what serves
the app, under `/api`: what the proxy wrote has to reach the server as it was sent,
under the names both containers are told from the one shell, and a
caller who sent none has to stay nobody on the way. On the cluster
`local/identity.yaml` is held to making nothing as it is created, the `#` is taken off as
[On Kubernetes](#on-kubernetes) says, and a second version of both images is deployed
over the first, the first over the second, and the servers evicted, with every request
made as somebody. A pod that serves the app is asked there for a list as somebody, on
its own port, and has to have it from the server across the project's policies. Its
Terraform is formatted, validated and tested with no account.

Then the overlay with a way in is applied on that cluster, since it is the one this
project is released with. The overlay for AWS alone is held to telling the servers
nothing. In place of the `door.env` Terraform writes there is one that says certificates
are checked, in the two headers `door.tf` has the load balancer name a certificate in,
with the made-up authority as the one whose certificates count; and in place of what
binds pods to a load balancer, a kind of thing by that name that does nothing. A record
is written with those two headers, as the load balancer would have named somebody, and
read back. The same record has to be refused to a request with neither header, with the
subject alone, with an authority that is not on the list, and with the made-up names
`local/identity.yaml` offers, which no load balancer writes. A pod that
serves the app is then asked for a list with the two headers, on its own port, and has
to have it from the server.

What neither walk has done is put a load balancer in front of this project. Nothing
stands in for one: no certificate is checked by anything, nothing writes over a header a
caller sent, and the policy that lets a load balancer's addresses in is built and lets
nobody in. So the first `terraform apply` with a domain, and the first `kubectl apply`
after it, are checks nobody has run for you, as well as steps on the way. Nor has the second asked a pod that serves the app, on the cluster, who a
request with no headers is from: that is asked of the servers there, and through what
serves the app in compose.

Newer than the runs before 10 December 2026, and applied to AWS only then, in front of a
project created with `--template rust-service`: the namespace and what it holds pods to;
where names may be asked; everything under [What is recorded](#what-is-recorded) and
under [What it is encrypted with](#what-it-is-encrypted-with); and the replacing of the
listener and the target group when the check of certificates changes. Past that one
apply, what can hold them with no account is Terraform's own tests, which the second walk
runs, and what the overlays for AWS build to, which is yours to look at, as above.
Eight things only an apply shows. What that one showed is said of each it could, and the first
apply of this project's shape is yours:

- **That both images are pulled.** The overlay writes the registry's address over the
  name of each image and leaves its tag (`aws/kustomization.yaml`), so the pods that
  serve the app ask for the release's tag with `-web` after it. A tag that was not pushed
  is a pod that waits (`ImagePullBackOff`, in `kubectl describe pod`).
- **That a certificate signs somebody in through both images.** The load balancer's two
  headers reach the server through what serves the app, which is the program that was
  seen to hand them on in front of the TypeScript service. In front of this one, in an
  image of its own, it has handed them on one machine only, in the project's tests and
  formation's checks, written there by a stand-in for the load balancer. What the second
  walk has it hand on, in compose and from a pod of its own, are headers of made-up
  names.
- **The order things are replaced in when the check of certificates is turned off**, or
  on: that Terraform replaces the target group and the listener together as `door.tf`
  asks it to, and that between the three lines above nothing is behind the way in that
  believes a header nobody vouches for. Where this was applied Terraform replaced them
  together, both ways, and once the check was taken off, until the overlay was applied,
  the way in had no server to hand a request to.

<!-- formation:end -->

<!-- formation:block who-is-calling -->

A proxy in front of the project checks each caller's certificate, and says whose it was
in a header: that is `"auth": "client-certificate"`, under `"server"` in
`formation.config.json`. Each resource's `"access"` says who may do what to it:

```json
{
  "server": { "auth": "client-certificate" },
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

How a caller is identified is `src/auth.rs`, which is yours, and it checks nothing
itself. A proxy in front of the project (a gateway, an Ingress controller, a cloud's load
balancer) ends the TLS connection, asks the caller for a certificate, checks it against
the authorities it trusts and against what they have revoked, and passes the request on
with headers that say whose certificate it was and who issued it. `src/auth.rs` reads those
headers. It is how a smart card signs somebody in with no identity provider in between.
It reads these when the server starts, and the server does not start without the first:

| Setting                       | What it is                                                                                                                                                                 |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLIENT_CERT_SUBJECT_HEADER`  | the header the proxy writes the certificate's subject in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Subject`                             |
| `CLIENT_CERT_ISSUER_HEADER`   | with the next, or not at all. The header the proxy writes the certificate's issuer in. For an AWS Application Load Balancer that verifies, `X-Amzn-Mtls-Clientcert-Issuer` |
| `CLIENT_CERT_ISSUERS`         | with the one before, or not at all. The issuers whose certificates sign people in, as a JSON list of names: `["<issuer>"]`                                                 |
| `CLIENT_CERT_VERIFIED_HEADER` | optional. The header in which the proxy says whether the certificate held, for a proxy that can pass a request on either way                                               |
| `CLIENT_CERT_VERIFIED_VALUE`  | optional. What that header says of a certificate that held. Default `SUCCESS`, which is nginx's word. Set without that header, the server does not start                   |
| `CLIENT_CERT_ROLES`           | optional. Who has which roles, as JSON: `{ "<subject>": ["maintainer"] }`                                                                                                  |

`compose.yaml` hands each of them on from your shell, and `base/api.yaml` reads them
from a ConfigMap named `{{slug}}-identity`. What serves the app is told the three that
name a header, from the same two places: it reads no header of the proxy's, and hands on
to the service the ones those three name and no other that says who is calling. Told
none it hands on none, and everybody is nobody.

The caller is the certificate's subject, whole, exactly as the proxy wrote it, such as
`CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US`. That is what
`/whoami` answers, what the record of who changed what holds, and what
`CLIENT_CERT_ROLES` is written against. It is never taken apart to find a name or a
number in it: proxies write a subject out differently, and a reader that gets one of them
wrong takes one person for another. A header that is not plain text is read as one that
was not sent, for the same reason. A certificate says who somebody is and nothing of
what they may do here, so the roles are written down where the service is deployed, and
somebody who is not listed is signed in with no roles. They are read once, when the
server starts, which suits a few people and a prototype: `roles_in` in `src/auth.rs` is
the function to replace with a table or a directory.

**Say whose certificates count.** A subject is only a name. Unless you know otherwise
of yours, a proxy lets through every certificate that any authority in its trust bundle
signed, whatever the certificate is for, and any of those authorities can write any
subject. So in a bundle of more than one authority (the ones that issue to people beside
the ones for email, devices and software under the same root, or yours and a partner's)
a certificate from the wrong one that carries somebody's subject is that somebody, with
their roles. `CLIENT_CERT_ISSUER_HEADER` and `CLIENT_CERT_ISSUERS` are what stops that: a
caller is somebody only when the issuer the proxy names is one of the names listed,
compared whole and exactly, spaces and tabs at either end aside. A certificate from any
other issuer, or a request that names none, is nobody's. The issuer a caller was let in
under is in what `/whoami` answers (`"issuer"`) and on the record of everything they
change. Who somebody is stays the subject, and the roles stay written against the subject
alone: somebody whose card is issued again by another of the listed authorities keeps
their roles.

Set both, or neither. The server does not start on one without the other, on a list with
nothing in it, or on one that is not a JSON list of names. Nor on a name that holds a
character that is not printable ASCII (a letter with an accent, a tab, a no-break space
pasted in from a document): an issuer is read from the proxy's header in those characters
alone, so such a name could never match, and the server says which name it is. A name on
the list is the issuer exactly as this proxy writes it, for the reason a subject is. To
find it, list what you expect, sign in with a real certificate and ask `/api/whoami`: an
answer that names you has the issuer in it. An answer of nobody means the name as listed
is not the name as written, and the server has said so in its output, with the name as
the proxy wrote it, to be copied from there. It says so once for each issuer, for the
first twenty in a run, and then once that it will show no more: somebody with a
certificate from another authority cannot fill the output by asking again. A name that
never matches signs nobody in. It never signs everybody in.

With neither set the issuer is not read, and a caller is whoever the subject says. The
server says so in its output every time it starts: that every certificate the proxy
vouches for signs its holder in, whichever authority issued it. That is right for one
arrangement and no other: a proxy whose trust bundle holds one authority, which signs
for nothing but the people meant to sign in. It is an assumption about the proxy that
nothing in the service can check, so say whose certificates count wherever the bundle
is, or could come to be, more than that. And it is a check of a name the proxy read off
the certificate, not a second check of the signature: keep the bundle itself to
authorities that would not sign under one another's names. `src/auth.rs` has the whole of
it.

**The service believes those headers, so whoever can send it one is whoever they say
they are.** Three things have to be true where it runs, and none can be checked from
inside it:

- Nothing but the proxy reaches what serves the app. On Kubernetes that is
  `base/network.yaml`, which lets nothing in, and one policy that lets the proxy in and
  nothing wider: `base/identity.yaml` has it written out, for the overlay that adds the
  proxy. It also takes a cluster that enforces policies, and
  [Who the pods may talk to](#who-the-pods-may-talk-to) has the line that tells.
- Nothing but what serves the app reaches the service. On Kubernetes that is the two
  policies in `base/web.yaml`, and nothing lets the proxy past the app.
- The proxy writes those headers itself on every request, over whatever a client sent
  under the same names. Not every proxy's documentation says that it does, so find out,
  for each header the service is told to read. Send a request through the proxy with the
  subject's header already set to somebody else, and see who `/api/whoami` says you are:
  it has to be you. Then the issuer's, which is the one a proxy may not write at all.
  With a certificate from an authority the proxy trusts and you have not listed, send the
  issuer's header set to an issuer that is listed: the answer has to be nobody. A proxy
  that writes the subject and leaves the issuer to the caller makes the list check
  nothing. With no such certificate to hand, send your own with the issuer's header set
  to a name that is not listed: you have to be let in all the same, under your
  certificate's own issuer, and an answer of nobody means the proxy handed yours on. The
  same for the verdict's header, where one is read.

Nothing in `compose.yaml` is such a proxy. Its ports are published on this machine
alone, and whatever runs on the machine can send any header it likes, so with this way of
asking it is for trying the project and not for running it. While developing,
`npm run dev` stands in for the proxy: [Signing in](#signing-in) says how. To be somebody
to the service with neither, say which headers and send them yourself:

```bash
CLIENT_CERT_SUBJECT_HEADER=x-client-subject \
CLIENT_CERT_ISSUER_HEADER=x-client-issuer \
CLIENT_CERT_ISSUERS='["CN=MY AUTHORITY"]' \
  cargo run
curl -H 'x-client-subject: CN=ME' -H 'x-client-issuer: CN=MY AUTHORITY' http://localhost:3000/whoami
```

Leave the issuer's header off the request, or name another authority in it, and the
answer is nobody.

This has not been run behind a real proxy or with a real card. The project's tests stand
where the proxy would be and write what one writes.

A header that says who is calling counts only when it arrives once. A request with two
of a header the proxy writes is read as carrying none, and its sender is nobody. A proxy
that adds its header beside the caller's own, where it should have written over it, hands
on both: one of the two is the caller's, and nothing says which. The generated routes ask
the request for every header of that name and go by one only when there is one
(`sent_once`, in each resource's `routes.rs` and in `src/app.rs`).

A header also counts only when its value holds nothing but printable ASCII, spaces and
tabs: a subject or an issuer with any other byte in it is not read (that is `to_str`, in
`sent_once`), and `src/auth.rs` lets go of the spaces and tabs at a value's ends and of
nothing else. The TypeScript templates read a header the same way, so a service rewritten
from one to the other takes the same request for the same caller. They also refuse to
read any such header in a request of a hundred header lines or more, because the server
under them drops lines past a count without a word. Nothing in the service has to: the
server under it (hyper) refuses a request with more than a hundred headers outright,
with its own answer, before a route sees it. That is the server's default and nothing in
this project sets it, so a change to how the server is built (`src/listen.rs`) is where
to look if that bound is ever raised.

**All of that holds through what serves the app, which is how a deployed request
arrives.** `web/src/front.ts` hands `/api` on with the lines of a header as they arrived
(`rawHeaders`, and not the headers as Node puts them together, in which two of one name
are already one): every line of it, in order, a repeat as a repeat, each name as it was
written. So the service is handed two subjects as two, and rules on them as above. The
headers the settings above name are the only ones that say who is calling which it hands
on: what it hands on at all is a short list, and every other header a caller writes
stops there. And a request for the service that arrives with 94 header lines or more is
refused by what serves the app (`431`) and the service is not asked.
[Serving the app](#serving-the-app) has the list and what is left off on the way, and
`web/test/certificate.test.tsx` sends the real service each of those through it.

Changing `"auth"` in the config changes the generated routes at the next sync, and the
pages' rules, and no file of yours. The files of yours that are written for this way of
asking would have to change with it: `src/auth.rs`, `web/src/web/session.ts`,
`web/src/front-settings.ts` (which says that the proxy's headers are handed on to the
service), `web/vite.config.ts` and `web/scripts/dev.mjs`, and `web/test/caller.ts` with
the test beside it. The server refuses to start while the config says callers are identified and
`src/auth.rs` identifies nobody.

`cargo test` checks the rules as they are written: every operation that is not open to
anyone answers `401` to a caller it cannot identify, and every one that asks for a role
answers `403` to a caller who holds none. The tests read the rules from `app::GRANTS`,
which is generated from the config, so a rule changed there is held to on the next run.
`npm test`, in `web/`, holds the app to the same rules as the pages carry them: who is
shown which page.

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
- **Entries name people.** Each says who asked: the caller's subject, which for somebody
  signed in with a certificate is the name and the ID number on it. With reads on record
  the log says who looked at which record and when, of everybody who uses the service.
  Who may read the log then matters as much as who may read the records.

Neither is decided here. How long entries are kept, and who may read them, is decided
where the server's output is collected.

Two things to read it by, with reads in it as without:

- **A request whose caller could not be worked out is on record by nobody named.** Where
  a resource asks who is calling and finding that out fails outright, the request is
  answered `500` before any handler runs. Its entry says what was asked for and of which
  record, with `500` and no `"caller"`. Not `anonymous`, who is somebody with no proof
  and is refused: this caller may have had every right, and nobody found out. The
  server's own output says what failed.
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
