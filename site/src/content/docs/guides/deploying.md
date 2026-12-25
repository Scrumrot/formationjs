---
title: Deploying
description: Run a created project in a container, on Kubernetes, and on AWS with the Terraform it
  comes with, and what of that has been run.
sidebar:
  order: 7
---

A created project comes with three ways to run it somewhere other than `npm run dev`:

- **Compose** runs it on one machine, the way it is deployed, and needs only Docker. Its
  database's password is written in the open, so it is for your own machine.
- **The Kubernetes folders** run it on a cluster you already have.
- **The Terraform** makes a cluster and a database on AWS, and the same Kubernetes folders
  put the project there. This is the one that costs money: about $194 a month with nothing
  using it.

After this page you know what each part is, the commands that use it, what AWS will charge
for, and what of it has actually been run.

## In a container

A project that asks who is calling does not come up this way as it was created.
`compose.yaml` hands the settings that say how a caller is identified on from your shell or
a `.env` file, and gives none a value, so the server stops as it starts and says which
settings it lacks. With `--auth oidc` they are `OIDC_ISSUER`, `OIDC_AUDIENCE` and
`OIDC_JWKS_URL`: see
[Signing in, Where the settings go](/formationjs/guides/signing-in/#where-the-settings-go).
With `--auth client-certificate` it is `CLIENT_CERT_SUBJECT_HEADER`.

```bash
docker compose up --build      # the API on http://localhost:3000, and a Postgres
docker compose down            # stop; the data stays in a volume
docker compose down --volumes  # stop, and throw the data away
```

In `fullstack` and `rust-fullstack` the first line also serves the app, on
`http://localhost:8080`. In `rust-fullstack-single` the app is on port 3000, with the API
under `/api`.

`compose.yaml` runs the project the way it is deployed: the image the `Dockerfile` builds, a
real Postgres, and a service of its own (`migrate`) that applies the migrations before the
API starts. A [migration](/formationjs/reference/glossary/#migration) is a SQL file that
changes the database's tables.

The rule to keep in any deployment: the server creates the tables in an empty database, and
does nothing to a database that already has them. Later migrations are applied only by the
`migrate` step, never because a container restarted.

The image runs as a user that is not root, finishes the requests in flight when it is told
to stop, and has a health check on `/health`. The user and password in `compose.yaml` are
for your own machine and are not secrets.

- **Where things come from.** Each image the project is built on is named by its tag and its
  digest (`node:26-slim@sha256:...`). For a place that cannot pull from Docker Hub or the
  public npm registry, set `NODE_IMAGE` (a build argument; `RUST_IMAGE` and `RUNTIME_IMAGE`
  in a Rust project), put your registry in `.npmrc`, and set `POSTGRES_IMAGE` for compose.
- **What it is made of.** `npm run sbom` writes a software bill of materials (an
  [SBOM](/formationjs/reference/glossary/#sbom-and-cyclonedx)): a list of every installed
  package, with its version, source, checksum and licence. The format is CycloneDX, which
  the tools that look packages up against known vulnerabilities read. It stops at npm: the
  base image is not in it, and a Rust project writes none.
- **CI.** `.github/workflows/ci.yml` installs, typechecks, tests, builds, writes the SBOM,
  asks whether anything has a known vulnerability, and builds the image. It publishes
  nothing.

:::caution[Not run on GitHub]

A created project's CI workflow has not yet run on GitHub. Its commands have been run, in a
clean container.

:::

## On Kubernetes

`deploy/kubernetes/` holds the files that tell a cluster how to run the project. They are
laid out for [kustomize](/formationjs/reference/glossary/#kustomize), the part of `kubectl`
that lays one folder of files over another. `base/` holds what is the same everywhere. Each
other folder is an [overlay](/formationjs/reference/glossary/#overlay): the changes for one
place.

Four of Kubernetes' words are used below. A pod is one running copy of a container. A
Service is one address in front of several pods. A Job is something run once, to its end. A
namespace is a named part of a cluster, with rules of its own.

- **`base/`**: two servers behind a Service and the migrations as a Job, in a namespace
  named for the project. The pods run as a user that is not root, on a file system they
  cannot write to. The namespace holds every pod in it to the `restricted` Pod Security
  Standard, the strictest of the three Kubernetes defines: a pod that may run as root, gain
  privileges, mount a folder of the machine's or share its network is refused.
- **`local/`**: an overlay for a cluster on your own machine (Docker Desktop, kind, k3d,
  minikube), with a Postgres.
- **`aws/`** and **`aws-door/`**: overlays for the cluster the Terraform makes (below).

To run the project on a cluster on your own machine:

```bash
docker build --tag my-app:local .
# Put the image where the cluster can see it. On kind: kind load docker-image my-app:local
# On k3d: k3d image import my-app:local    On Docker Desktop: nothing to do.
kubectl delete job my-app-migrate --namespace my-app --ignore-not-found   # a Job cannot be changed, so the old one goes first
kubectl apply --kustomize deploy/kubernetes/local
kubectl wait --for=condition=complete job/my-app-migrate --namespace my-app
kubectl rollout status deployment/my-app --namespace my-app
kubectl port-forward service/my-app 3000:80 --namespace my-app            # the API on http://localhost:3000
```

The same lines with a new tag are a deploy. The new servers wait until the Job has run the
migrations, and the old servers answer meanwhile. A server told to stop goes on answering
for `DRAIN_SECONDS` (5), so a rollout refuses no request.

`kubectl delete --kustomize deploy/kubernetes/local` takes the namespace away with
everything in it. On a cluster of your own that includes the database's disk, and what was
stored on it.

**A pod of the project's can talk only to what a policy allows.** By default a pod of this
project can neither send nor receive traffic: `base/network.yaml` sets that. Each connection
a pod needs (the cluster's DNS, the database, the identity provider) is allowed by a policy
of its own. No policy lets a request in from outside the cluster: an overlay that adds an
Ingress or a gateway adds the policy that names it.

- A project with `--auth oidc` cannot be applied until you fill in two things. Write the
  range of addresses its identity provider answers in at the bottom of
  `deploy/kubernetes/base/identity.yaml`. The comment at the top of that file says what to
  write for a hosted provider (a cloud's sign-in service), whose addresses are many and
  change, and for a provider inside the cluster. And say which provider in the ConfigMap at
  the end of `deploy/kubernetes/local/identity.yaml`.
  [Signing in](/formationjs/guides/signing-in/#where-the-settings-go) shows that ConfigMap
  filled in.
- A project with `--auth client-certificate` does not start until it is told which header a
  proxy writes, and a cluster on your machine has no proxy. The ConfigMap at the end of
  `deploy/kubernetes/local/identity.yaml` has made-up names for trying it there, behind a
  `#`. Never use them in a deployment.

**Going back a version.** Deploy the earlier tag. Migrations are not undone, so the database
keeps its newer tables. The earlier version starts on them, and its output lists the
migrations it does not know. It reads and writes the columns it knows and leaves the others
alone.

There are two things the earlier version cannot run on:

- A table that has lost a column it still uses. So take a column away in two deploys: first
  a version that no longer uses it, then the migration.
- A column the later version made required and gave no default. The earlier version does
  not know the column, so it cannot write a new record to that table.

## On AWS

`deploy/terraform/aws/` makes a place on AWS for the project, and `deploy/kubernetes/aws/`
is the overlay that puts it there. Terraform makes:

- **a network** of its own, a VPC over two zones, with one NAT gateway;
- **a cluster**: EKS in Auto Mode, which makes and retires the machines itself. No machine
  has a public address;
- **a Postgres**: RDS, PostgreSQL 18, with no public address, a week of backups, and
  protection from deletion. It accepts only TLS 1.3 with a post-quantum key exchange, so a
  client that cannot do both does not connect, and the service checks the database's
  certificate. `database_key_exchange` in `variables.tf` changes what it accepts;
- **a registry**: ECR, where a tag cannot be pushed over;
- **a record of what is asked of them**: the containers' output, the cluster's audit log,
  the network's connections and the database's log, in CloudWatch, kept a year;
- **a key** in KMS, the project's own, that the database, the cluster's stored data, the
  images and the logs are encrypted with.

Nobody is handed the database's password. RDS makes it, keeps it in Secrets Manager and
changes it every seven days, and the pods that sign in to the database read it as a file.
While it changes, a connection opened in the minute before the pods' file catches up is
refused, about once a week.

This is the one shape the Terraform makes. The project has no smaller or cheaper setup for
AWS.

### Before you apply

:::caution[It costs money from the first minute]

The cluster, the NAT gateway and the database are each billed by the hour, deployed to or
not: about $194 a month with nothing using it, which is about $6.40 a day, and about $218 a
month with a way in from outside. [What it costs](#what-it-costs) has every line. Taking it
down again is two commands: [Taking it down](#taking-it-down).

:::

- **Tools.** Terraform 1.9 or newer, the AWS CLI signed in to an account, `kubectl` and
  Docker.
- **Permissions.** Whoever applies the Terraform needs a role that may make, read and delete
  everything above.
  [docs/deploy-role.md](https://github.com/Scrumrot/formationjs/blob/main/docs/deploy-role.md)
  is that policy, as three documents to fill in, with an account of how much of it a real
  apply used. Without them the apply stops part way, with what it had made still up and
  billed.
- **A domain, to be reached from outside.** What the steps below make first can be reached
  only through a tunnel from your own machine. For anybody else to reach it, Terraform needs
  a domain as well, and a certificate for it: either the domain's Route 53 zone is in this
  AWS account, or you bring a certificate that is already in AWS Certificate Manager and
  point the name yourself. That is step 5, [A way in](#5-a-way-in).
- **With `--auth oidc`, where your identity provider is**: its addresses, for step 3.

To check the configuration without an AWS account, run `terraform test` in
`deploy/terraform/aws`. It runs the configuration against stand-ins that make nothing on
AWS.

### 1. Say where, and who may manage the cluster

Copy the example settings, from the project's folder:

```bash
cd deploy/terraform/aws
cp terraform.tfvars.example terraform.tfvars
```

Two settings in `terraform.tfvars` have no default, and Terraform plans nothing until both
are filled in:

```hcl
region           = "us-east-1"
api_access_cidrs = ["203.0.113.7/32"]
```

- `region` is where all of it is made.
- `api_access_cidrs` is the addresses that may manage the cluster with `kubectl`, as ranges.
  For one machine, write its public address with `/32` after it:
  `curl https://checkip.amazonaws.com` prints yours. This is not who may use the app.

The file has both, empty, with the other settings most often changed. Nothing that belongs
in it is a secret, so commit it: the next apply is then told the same.

### 2. Make the place

In the same folder:

```bash
terraform init
terraform apply
aws eks update-kubeconfig --region "$(terraform output -raw region)" --name "$(terraform output -raw cluster)"
```

`terraform apply` says what it will make and asks before it makes it. It takes about twenty
minutes. The last line points `kubectl` at the new cluster.

The apply writes two files into `deploy/kubernetes/aws/`: `terraform.env` and
`database-ca.pem`. Neither is a secret, the overlay does not build without them, and both
are to be committed.

Terraform keeps a file of its own, its state, that lists what it made. Without the state
Terraform does not know what it made, and can neither change it nor take it down. By default
the state is a file beside the configuration, on your own machine, and `.gitignore` keeps it
out of the repository. For anything kept longer than a week, or applied by more than one
person, keep it in S3: `versions.tf` has the lines for an S3 backend with a `#` on each, and
says how the state is moved there.

### 3. Say who signs people in

A project created with `--auth none` skips this step.

- **With `--auth oidc`**, fill in two things before the first release. Write the range of
  addresses your identity provider answers in at the bottom of
  `deploy/kubernetes/base/identity.yaml`. The top of that file says what to write for a
  hosted provider, whose addresses change, and for one inside the cluster. And take the `#`
  off the ConfigMap at the end of
  `deploy/kubernetes/aws/identity.yaml`, and put your provider's addresses in it.
  [Signing in](/formationjs/guides/signing-in/#where-the-settings-go) shows it filled in.
  Left as created, the release fails at one policy, and the servers stop as they start,
  saying which settings they lack.
- **With `--auth client-certificate`**, the project is not brought up by step 4 at all.
  Under the `aws` overlay nothing checks a certificate, so its servers are told nothing, on
  purpose, and stop as they start. Go to step 5, name the authorities that sign your
  callers' certificates there, and release with `deploy/kubernetes/aws-door`.

### 4. Release

Run these from the project's own folder, which is `cd ../../..` from where Terraform ran.
The project here is called `my-app`:

```text
registry="$(terraform -chdir=deploy/terraform/aws output -raw registry)"
region="$(terraform -chdir=deploy/terraform/aws output -raw region)"
aws ecr get-login-password --region "$region" | docker login --username AWS --password-stdin "${registry%%/*}"
docker build --platform linux/amd64 --tag "$registry:0.1.0" .
docker push "$registry:0.1.0"
kubectl delete job my-app-migrate --namespace my-app --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/aws
kubectl wait --for=condition=complete --timeout=10m job/my-app-migrate --namespace my-app
kubectl rollout status deployment/my-app --namespace my-app
kubectl port-forward service/my-app 3000:80 --namespace my-app
```

What the lines do, in order: sign Docker in to the registry Terraform made, build the image
and push it, delete the last release's migration Job, apply the overlay, wait for the
migrations, wait for the servers, and open a tunnel from your machine to the service. The
image is built for `linux/amd64` because that is what the cluster's machines are. The first
release waits a minute or two longer, because the cluster makes a machine when the first pod
needs one.

With the tunnel open, ask from a second terminal:

```text
curl http://localhost:3000/health
```

The answer is `{"ok":true}`.

A whole app changes those ten lines, and how depends on the template:

- **`rust-fullstack-single`**: the ten lines are right as they are. Its one image is the app
  and the service together, so the tunnel leads to the app, on `http://localhost:3000`, with
  the API under `/api`.
- **`fullstack`**: put these two lines in place of the last one. They wait for the app as
  well, and tunnel to the app and not to the service. The app is then on
  `http://localhost:8080`:

  ```bash
  kubectl rollout status deployment/my-app-web --namespace my-app
  kubectl port-forward service/my-app-web 8080:80 --namespace my-app
  ```

- **`rust-fullstack`**: put the same two lines in place of the last one. This project is
  two images, so also build and push the one that serves the app, from `web`. Add these two
  lines after the `docker push` line. Without them the app's pods have no image to pull:

  ```text
  docker build --platform linux/amd64 --tag "$registry:0.1.0-web" web
  docker push "$registry:0.1.0-web"
  ```

Whichever it is, the project is now running on AWS, and nobody but you can reach it.

**Each release after that is a new tag.** Change `0.1.0` in the two `docker` lines, and
`newTag` in `deploy/kubernetes/aws/kustomization.yaml`, and run the lines again. A
`rust-fullstack` project has four `docker` lines and two `newTag`s, `0.1.0` and `0.1.0-web`:
change all of them. The registry does not let a tag be pushed twice, so what a tag names
does not change. Going back a version is putting the old tag back in `newTag` and applying.

### 5. A way in

Give Terraform a domain and it makes a way in from outside the cluster: a load balancer that
ends TLS, a certificate for the name, and, where callers sign in with a certificate, the
check of that certificate. Add three lines to `terraform.tfvars`:

```hcl
domain            = "app.example.com"
zone_id           = "Z0123456789ABCDEFGHIJ" # the Route 53 zone the name is in, when it is in this account
door_access_cidrs = ["203.0.113.0/24"]      # who may reach it. For anyone: ["0.0.0.0/0"]
```

Then apply again, and release with the `aws-door` overlay:

```bash
terraform -chdir=deploy/terraform/aws apply
kubectl apply --kustomize deploy/kubernetes/aws-door
```

- **The certificate.** With `zone_id`, AWS issues the certificate, renews it, and points the
  name at the load balancer. Where the name's DNS is somewhere else, leave `zone_id` out and
  give `certificate_arn`: a certificate for the name that is already in AWS Certificate
  Manager. Then point the name yourself at the address
  `terraform -chdir=deploy/terraform/aws output -raw door_address` prints.
- **From then on `aws-door` is the overlay a release applies.** In the lines of step 4,
  write `deploy/kubernetes/aws-door` in place of `deploy/kubernetes/aws`. The tag is still
  `newTag` in `deploy/kubernetes/aws/kustomization.yaml`.
- **The apply writes `door.env`** into `deploy/kubernetes/aws-door/`. It is not a secret,
  and is committed like the other two files.
- **What the load balancer accepts.** HTTPS on port 443 and nothing else. Nothing listens on
  port 80, not even to redirect.
- **Callers who sign in with a certificate.** Set `client_ca_bundle` and `client_issuers` as
  well. The load balancer then asks every caller for a certificate and refuses a connection
  without one, which makes it the proxy a `--auth client-certificate` project stands behind.

Turning the check of certificates on or off later is three lines, in this order. From the
end of the first line the way in answers nobody, until the servers the last line starts
are ready:

```bash
terraform -chdir=deploy/terraform/aws apply
kubectl delete targetgroupbinding my-app-door --namespace my-app --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/aws-door
```

`terraform -chdir=deploy/terraform/aws output -raw url` prints the address people reach the
project by. Ask `/health` under it, from an address `door_access_cidrs` names. Where the
load balancer asks callers for a certificate, send yours with the request.

The way in can be added at any time after the place is made: `door.tf` makes nothing while
`domain` is empty. Every run so far added it by a second apply, after the first release.

### Taking it down

Nothing is destroyed by accident: `terraform destroy` stops at the database until the
deployment has been declared disposable. This takes everything down, the data included, with
no last snapshot of the database:

```bash
cd deploy/terraform/aws
terraform apply -var disposable=true
terraform destroy -var disposable=true
```

The key is not gone at once: KMS waits seven days before deleting it, and while it waits it
is not charged for. If an apply stopped part way, the first of those two lines would stop
where it stopped before: the project's README has the lines for that case.

### What it costs

The cluster, the NAT gateway and the database are each billed by the hour, deployed to or
not. The KMS key is a dollar a month, plus a dollar after each of its first two yearly
rotations, plus three cents per ten thousand uses past twenty thousand a month (AWS's prices
when the project's README was written). The logs are charged by how much is written and how
long it is kept; `log_retention_days` is the number that changes that.

What that comes to, for a month of 730 hours with the defaults in `variables.tf`, at AWS's
prices for `us-east-1` on 15 December 2026:

| What                                       | AWS's price                                 |     A month |
| ------------------------------------------ | ------------------------------------------- | ----------: |
| The cluster                                | $0.10 an hour                               |      $73.00 |
| A machine for the pods, a `c6a.large`      | $0.0765 an hour, and $0.00918 for Auto Mode |      $62.55 |
| That machine's 84 GB of disk               | $0.08 a gigabyte                            |       $6.72 |
| The NAT gateway                            | $0.045 an hour                              |      $32.85 |
| The gateway's public address               | $0.005 an hour                              |       $3.65 |
| The database, a `db.t4g.micro` in one zone | $0.016 an hour                              |      $11.68 |
| The database's 20 GB                       | $0.115 a gigabyte                           |       $2.30 |
| The key                                    | $1                                          |       $1.00 |
| The database's password, which AWS keeps   | $0.40                                       |       $0.40 |
| **With nothing using it**                  |                                             | **$194.15** |

That is about $6.40 a day. The machine is the cluster's to choose. The one priced is what it
chose on 10 December for a `rust-service` project, one machine with two processors and 4 GB;
a project with more to run is given more, or bigger. `database_multi_az = true` doubles both
of the database's lines.

[A way in](#5-a-way-in) adds a load balancer at $0.0225 an hour ($16.43 a month), a public
address in each of its two zones at $0.005 an hour ($7.30) unless `door_internal` is set,
and, where it asks callers for a certificate,
$0.005 an hour for the authorities it checks
them against ($3.65): about
$218 a month in all, or $222.

Charged by use, and in none of those figures:

- What goes through the NAT gateway, in either direction: $0.045 a gigabyte. Every image a
  machine pulls comes in that way.
- The logs: $0.50 for each gigabyte written, $0.03 a month for each gigabyte kept, and
  $0.005 for each gigabyte a query reads.
- Images in the registry: $0.10 a gigabyte a month.
- What the load balancer carries: $0.008 for each capacity unit, each hour.
- Data sent out to the internet, traffic between zones, a Route 53 zone, and tax.

The prices are from AWS's price list, which `aws pricing get-products` reads, and they
change. Other regions are priced differently.

**What one short run was billed.** The bill agrees with the table. The run of 10 December
stood for about twenty-five minutes with a way in, and ran three minutes past midnight UTC.
AWS's Cost Explorer, read on 18 December, has $0.23 for it before tax, a figure AWS still
marks as an estimate until the month is closed:

| What                                 |       Used | Billed |
| ------------------------------------ | ---------: | -----: |
| The NAT gateway, by the hour begun   |    2 hours | $0.090 |
| The cluster                          | 0.34 hours | $0.034 |
| The machine, with Auto Mode          | 0.36 hours | $0.031 |
| What went through the NAT gateway    |    0.66 GB | $0.030 |
| The load balancer, by the hour begun |     1 hour | $0.023 |
| The database and its disk            | 0.45 hours | $0.009 |
| Traffic between zones                |     1.0 GB | $0.006 |
| Public addresses, in all             |     1 hour | $0.005 |
| The machine's disk                   |            | $0.003 |
| The password AWS keeps, and the rest |            | $0.001 |

Each hourly price billed is the one given above. What a short run shows that a month does
not: the NAT gateway and the load balancer are charged for every hour they begin, so half an
hour across an hour's end is two hours of gateway. The gateway and what went through it were
over half of the bill.

### What is not here

- **An alarm.** Nothing here reads the logs or tells anybody when something is wrong.
  `kubectl rollout status` says whether a release came up, and `/health` whether a server
  answers.
- **A command that restores the database.** RDS keeps a week of backups, and restoring from
  one is done with AWS's own tools.
- **A pipeline that deploys.** The lines above are run by a person.
- **Survival of a zone.** There is one NAT gateway and, unless `database_multi_az` is set,
  one database machine.

### GovCloud and FIPS

The same Terraform is written to run in AWS GovCloud (US) with `region` the one thing to
change: what differs there is worked out from the account Terraform is signed in to, and
`terraform test` holds it. `fips = true` has Terraform's own calls use AWS's endpoints
validated under FIPS 140, a US government standard for encryption. None of it has been
applied in GovCloud, and whether GovCloud has everything asked for (EKS Auto Mode,
PostgreSQL 18, the post-quantum key exchange) only an apply there will show.

## What has been run on AWS

Applying to AWS cannot happen in CI, so it is done by a person with a script
(`pnpm prove:aws` in formation's repository) that applies, deploys, checks and destroys.

- **10 December 2026, `rust-service`, with the way in.** Applied in `us-east-1` by a role
  holding exactly the policies in `docs/deploy-role.md`. AWS refused none of its 2,070
  calls. Terraform made 51 things (64 with the way in), a second plan found nothing to do,
  every check of the script's five stages held, and the destroy took all of it, leaving the
  key waiting its seven days. It was the first apply of the namespace and pod rules, the
  logs, the KMS key and the password RDS keeps.
- **Earlier runs.** A `rust-service` project was applied and destroyed twice, and the way in
  was applied in front of one going by a certificate: a caller with no certificate, a
  revoked one, an expired one and one from an authority nobody named were refused, and a
  caller sending somebody else's name in the header was still told their own. AWS does not
  document that last behaviour, so it is what was seen and not a promise. A `fullstack`
  project was applied once, with the way in leading to what serves the app. These runs came
  before the changes the 10 December run was the first to apply.

:::caution[Not run on AWS]

- The current Terraform and manifests on any template but `rust-service`. A `fullstack`
  project ran only on the earlier version, and `service` alone, `rust-fullstack` and
  `rust-fullstack-single` have never been applied.
- A certificate AWS issues and a name pointed at the load balancer (the runs imported their
  own certificate, with no Route 53 zone).
- `fips = true`, and anything in GovCloud.

Nor is there a pipeline that deploys: the lines are run by a person.

:::

What runs in CI with no account: the project's Terraform tests, and the overlays deployed on
a local cluster that enforces network policy, with a stand-in for each thing Terraform would
make.
