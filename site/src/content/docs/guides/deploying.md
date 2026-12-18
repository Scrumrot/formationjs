---
title: Deploying
description: Run a created project in a container, on Kubernetes, and on AWS with the Terraform it comes with, and what of that has been run.
sidebar:
  order: 7
---

A created project comes with what it takes to run somewhere else. After this page you know
what each part is, the commands that use it, what AWS will charge for, and what of it has
actually been run.

## In a container

```bash
docker compose up --build      # the API on http://localhost:3000, and a Postgres
docker compose down            # stop; the data stays in a volume
docker compose down --volumes  # stop, and throw the data away
```

`compose.yaml` runs the project the way it is deployed: the image the `Dockerfile` builds,
a real Postgres, and the migrations applied by a service of their own (`migrate`) before
the API starts. The server itself only ever sets up an empty database, so a migration
reaches a database because a step ran it, never because a container restarted.

The image runs as a user that is not root, finishes the requests in flight when it is told
to stop, and has a health check on `/health`. The user and password in `compose.yaml` are
for your own machine and are not secrets.

- **Where things come from.** Each image the project is built on is named by its tag and
  its digest (`node:26-slim@sha256:...`). For a place that cannot pull from Docker Hub or
  the public npm registry, set `NODE_IMAGE` (a build argument; `RUST_IMAGE` and
  `RUNTIME_IMAGE` in a Rust project), put your registry in `.npmrc`, and set
  `POSTGRES_IMAGE` for compose.
- **What it is made of.** `npm run sbom` writes every installed package, with its version,
  source, checksum and licence, as CycloneDX. It stops at npm: the base image is not in
  it, and a Rust project writes none.
- **CI.** `.github/workflows/ci.yml` installs, typechecks, tests, builds, writes the SBOM,
  asks whether anything has a known vulnerability, and builds the image. It publishes
  nothing.

:::caution[Not run on GitHub]
A created project's CI workflow has not yet run on GitHub. Its commands have been run, in
a clean container.
:::

## On Kubernetes

`deploy/kubernetes/` is the project as a cluster runs it, as kustomize folders:

- **`base/`**: two servers behind a Service and the migrations as a Job, in a namespace
  named for the project. The pods run as a user that is not root, on a file system they
  cannot write to, under the `restricted` Pod Security Standard.
- **`local/`**: an overlay for a cluster on your own machine (Docker Desktop, kind, k3d,
  minikube), with a Postgres.
- **`aws/`** and **`aws-door/`**: overlays for the cluster the Terraform makes (below).

```bash
docker build --tag my-app:local .
kubectl delete job my-app-migrate --namespace my-app --ignore-not-found
kubectl apply --kustomize deploy/kubernetes/local
kubectl wait --for=condition=complete job/my-app-migrate --namespace my-app
kubectl rollout status deployment/my-app --namespace my-app
kubectl port-forward service/my-app 3000:80 --namespace my-app
```

Between the first two lines, put the image where the cluster can see it
(`kind load docker-image my-app:local`, `k3d image import my-app:local`, or nothing on
Docker Desktop). The same lines with a new tag are a deploy: the Job is deleted first
because a Job cannot be changed, and the new servers wait until it has run. A server told
to stop goes on answering for `DRAIN_SECONDS` (5) so a rollout refuses no request.

**No pod may talk to anything it has not been let to.** `base/network.yaml` shuts every pod
of the project's in, both ways, and each thing a pod needs (the cluster's DNS, the
database, the identity provider) is let by a policy of its own. Nothing lets a request in
from outside: an overlay that adds an Ingress or a gateway adds the policy that names it.

- A project with `--auth oidc` is not applied until you write the range of addresses its
  provider answers in at the bottom of `deploy/kubernetes/base/identity.yaml`, and say
  which provider in the ConfigMap at the end of `deploy/kubernetes/local/identity.yaml`.
- A project with `--auth client-certificate` does not start until it is told which header
  a proxy writes, and a cluster on your machine has no proxy. The ConfigMap at the end of
  `deploy/kubernetes/local/identity.yaml` has made-up names for trying it there, behind a
  `#`. They are never a deployment's.

To go back a version, deploy the earlier tag. Migrations are not undone: the earlier
version starts on the later tables and says which migrations it does not hold. Take a
column away in two deploys: first a version that no longer uses it, then the migration.

## On AWS

`deploy/terraform/aws/` makes a place on AWS for the project, and
`deploy/kubernetes/aws/` is the overlay that puts it there. Terraform makes:

- **a network** of its own, a VPC over two zones, with one NAT gateway;
- **a cluster**: EKS in Auto Mode, which makes and retires the machines itself. No machine
  has a public address;
- **a Postgres**: RDS, PostgreSQL 18, with no public address, a week of backups, and
  protection from deletion. It takes TLS 1.3 with the post-quantum key exchange and nothing
  else, and the service checks its certificate;
- **a registry**: ECR, where a tag cannot be pushed over;
- **a record of what is asked of them**: the containers' output, the cluster's audit log,
  the network's connections and the database's log, in CloudWatch, kept a year;
- **a key** in KMS, the project's own, that the database, the cluster's stored data, the
  images and the logs are encrypted with.

Nobody is handed the database's password. RDS makes it, keeps it in Secrets Manager and
changes it every seven days, and the pods that sign in to the database read it as a file.
While it changes, a connection opened in the minute before the pods' file catches up is
refused, about once a week.

You need Terraform 1.9 or newer, the AWS CLI signed in to an account, `kubectl` and Docker.
Two settings have no default and must be written in `terraform.tfvars` before anything is
planned: `region`, and `api_access_cidrs`, who may reach the cluster's API.

```bash
cd deploy/terraform/aws
cp terraform.tfvars.example terraform.tfvars   # fill in region and api_access_cidrs
terraform init
terraform apply
aws eks update-kubeconfig --region "$(terraform output -raw region)" --name "$(terraform output -raw cluster)"
```

The apply takes about twenty minutes, and writes `terraform.env` and `database-ca.pem`
beside the overlay, which are not secrets and are committed. Then each release builds and
pushes an image and applies the overlay, with the lines at the top of
`deploy/kubernetes/aws/kustomization.yaml`. `terraform test` in the same folder needs no
account: it runs the configuration against providers that make nothing.

:::caution[It costs money from the first minute]
The cluster, the NAT gateway and the database are each billed by the hour, deployed to or
not. The KMS key is a dollar a month, plus a dollar after each of its first two yearly
rotations, plus three cents per ten thousand uses past twenty thousand a month (AWS's
prices when the project's README was written). The logs are charged by how much is
written and how long it is kept; `log_retention_days` is the number that changes that.
:::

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

That is about $6.40 a day. The machine is the cluster's to choose. The one priced is what
it chose on 10 December for a `rust-service` project, one machine with two processors and
4 GB; a project with more to run is given more, or bigger. `database_multi_az = true`
doubles both of the database's lines.

[A way in](#a-way-in) adds a load balancer at $0.0225 an hour ($16.43 a month), a public
address in each of its two zones at $0.005 an hour ($7.30) unless `door_internal` is set,
and, where it asks callers for a certificate, $0.005 an hour for the authorities it checks
them against ($3.65): about $218 a month in all, or $222.

Charged by use, and in none of those figures:

- What goes through the NAT gateway, in either direction: $0.045 a gigabyte. Every image a
  machine pulls comes in that way.
- The logs: $0.50 for each gigabyte written, $0.03 a month for each gigabyte kept, and
  $0.005 for each gigabyte a query reads.
- Images in the registry: $0.10 a gigabyte a month.
- What the load balancer carries: $0.008 for each capacity unit, each hour.
- Data sent out to the internet, traffic between zones, a Route 53 zone, and
  tax.

The prices are from AWS's price list, which `aws pricing get-products` reads, and they
change. Other regions are priced differently.

One short run has been billed, and the bill agrees with the table. The run of 10 December
stood for about twenty-five minutes with a way in, and ran three minutes past midnight
UTC. AWS's Cost Explorer, read on 18 December, has $0.23 for it before tax, a figure AWS
still marks as an estimate until the month is closed:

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

Each hourly price billed is the one given above. What a short run shows that a month
does not: the NAT gateway and the load balancer are charged for every hour they begin,
so half an hour across an hour's end is two hours of gateway. The gateway and what went
through it were over half of the bill.

Nothing is destroyed by accident: `terraform destroy` stops at the database until the
deployment has been declared disposable. To take everything down, the data included:

```bash
cd deploy/terraform/aws
terraform apply -var disposable=true
terraform destroy -var disposable=true
```

The key is not gone at once: KMS waits seven days before deleting it, and while it waits
it is not charged for. Terraform's state is a file beside the configuration; `versions.tf`
has an S3 backend written out behind `#` for anything kept longer than a week.

### A way in

Nothing above can be reached from outside the cluster. Give Terraform a domain and it makes
a way in: a load balancer that ends TLS, a certificate for the name, and, where callers
sign in with a certificate, the check of that certificate.

```hcl
domain            = "app.example.com"
zone_id           = "Z0123456789ABCDEFGHIJ" # the Route 53 zone, when it is in this account
door_access_cidrs = ["203.0.113.0/24"]      # who may reach it
```

Then apply, and release with `deploy/kubernetes/aws-door` in place of
`deploy/kubernetes/aws`. Set `client_ca_bundle` (and `client_issuers`) for callers who sign
in with a certificate: the load balancer then asks every caller for one and refuses a
connection without, which makes it the proxy a `--auth client-certificate` project stands
behind.

### What whoever applies must be allowed

Whoever applies the Terraform needs a role that may make, read and delete everything above.
[docs/deploy-role.md](https://github.com/Scrumrot/formationjs/blob/main/docs/deploy-role.md)
is that policy, as three documents to fill in, with an account of how much of it a real
apply used.

### GovCloud and FIPS

The same Terraform is written to run in AWS GovCloud (US) with `region` the one thing to
change: what differs there is worked out from the account Terraform is signed in to, and
`terraform test` holds it. `fips = true` has Terraform's own calls use AWS's FIPS 140
validated endpoints. None of it has been applied in GovCloud, and whether GovCloud has
everything asked for (EKS Auto Mode, PostgreSQL 18, the post-quantum key exchange) only an
apply there will show.

## What has been run on AWS

Applying to AWS cannot happen in CI, so it is done by a person with a script
(`pnpm prove:aws` in formation's repository) that applies, deploys, checks and destroys.

- **10 December 2026, `rust-service`, with the way in.** Applied in `us-east-1` by a role
  holding exactly the policies in `docs/deploy-role.md`. AWS refused none of its 2,070
  calls. Terraform made 51 things (64 with the way in), a second plan found nothing to do,
  every check of its five stages held, and the destroy took all of it, leaving the key
  waiting its seven days. It was the first apply of the namespace and pod rules, the logs,
  the KMS key and the password RDS keeps.
- **Earlier runs.** A `rust-service` project was applied and destroyed twice, and the way
  in was applied in front of one going by a certificate: a caller with no certificate, a
  revoked one, an expired one and one from an authority nobody named were refused, and a
  caller sending somebody else's name in the header was still told their own. AWS does
  not document that last behaviour, so it is what was seen and not a promise. A
  `fullstack` project was applied once, with the way in leading to what serves the app.
  These runs came before the changes the 10 December run was the first to apply.

:::caution[Not run on AWS]

- The current Terraform and manifests on any template but `rust-service`. A `fullstack`
  project ran only on the earlier version, and `service` alone, `rust-fullstack` and
  `rust-fullstack-single` have never been applied.
- A certificate AWS issues and a name pointed at the load balancer (the runs imported
  their own certificate, with no Route 53 zone).
- `fips = true`, and anything in GovCloud.

Nor is there a pipeline that deploys: the lines are run by a person.
:::

What runs in CI with no account: the project's Terraform tests, and the overlays deployed
on a local cluster that enforces network policy, with a stand-in for each thing Terraform
would make.
