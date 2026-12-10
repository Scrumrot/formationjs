variable "name" {
  description = "What everything made here is called: the cluster, the database, the registry."
  type        = string
  default     = "formationjs-example-golden-app-fullstack-oi"

  validation {
    # The one name is used as a database identifier, a registry and a
    # cluster, and this is what all three accept.
    condition     = can(regex("^[a-z][a-z0-9-]{0,49}$", var.name)) && !can(regex("--|-$", var.name))
    error_message = "A name is lowercase letters, digits and single hyphens, starts with a letter, and is at most 50 long."
  }
}

# No default. Where a deployment lives is something somebody wrote down, and
# not something that happened because nothing was said: with a default, a
# deployment meant for GovCloud that forgot the line would be planned in a
# commercial region, with whichever credentials were at hand.
variable "region" {
  description = "The AWS region all of it is made in, which has to be said: us-east-1, for one, or on GovCloud us-gov-west-1 or us-gov-east-1. A GovCloud region takes credentials for a GovCloud account, which is a different account from a commercial one. Choose before the first apply: changing it afterwards makes everything again somewhere else."
  type        = string

  validation {
    condition     = can(regex("^[a-z]{2,}(-[a-z]+)+-[0-9]+$", var.region))
    error_message = "A region is a name like us-east-1 or us-gov-west-1."
  }
}

variable "fips" {
  description = "Whether Terraform talks to AWS through its FIPS 140 validated endpoints. It is about these calls, about the way in, which then ends TLS with AWS's FIPS policy, and about what fetches the database's password for the pods, which then asks Secrets Manager through its FIPS endpoint. It is not about what else the cluster or the database does. Not every service has such an endpoint in every region, and where one is missing the apply fails there."
  type        = bool
  default     = false
}

# The apply fetches these when nothing is said, from where RDS publishes
# them (kubernetes.tf). That is a web address and not AWS's API, so an apply
# from inside a network with no way out to it stops there, at its end. The
# file is the same bundle, fetched once outside and carried in.
variable "database_ca_file" {
  description = "A file holding the authorities that sign RDS's certificates in this region, in PEM, for an apply that cannot reach where AWS publishes them. It is the region's bundle as AWS publishes it (https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html), downloaded somewhere that can and carried across. A path, from this folder or absolute. Empty: the apply fetches the bundle itself."
  type        = string
  default     = ""
}

variable "kubernetes_version" {
  description = "The cluster's Kubernetes version. EKS does not go back a version, and charges more for one past its standard support."
  type        = string
  default     = "1.37"
}

# No default, for the reason `region` has none. The API server is how the
# cluster is run, and it has an address on the internet. Left unsaid, it
# used to be open to every address there is.
variable "api_access_cidrs" {
  description = "Who may reach the cluster's API server, as IPv4 address ranges, which has to be said. It asks for AWS credentials whoever calls, and this decides who gets as far as being asked. Put the ranges the people and pipelines that run the cluster reach AWS from, as AWS sees them: for one machine, its address with /32 after it (`curl https://checkip.amazonaws.com`); for an organisation whose traffic leaves through a boundary of its own (an agency network on its way to GovCloud through a cloud access point), the ranges that boundary sends from, which whoever runs it will tell you. These are public addresses, as AWS sees a caller arrive: an address inside a network of your own (10.0.0.0/8, 192.168.0.0/16 and the like) is not what AWS sees, and EKS may refuse a private or reserved range here, at the apply. Nothing in this file checks for one. `[\"0.0.0.0/0\"]` is every address there is, and is accepted when it is written out."
  type        = list(string)

  validation {
    # An empty list is not nobody: EKS takes it for everybody.
    condition     = length(var.api_access_cidrs) > 0
    error_message = "Name at least one range in `api_access_cidrs`. With none, EKS opens the API server to every address."
  }

  validation {
    # A range AWS would refuse is better refused here than twenty minutes
    # into an apply. The address has to be the range's own first one:
    # 203.0.113.7/24 is somebody meaning either one machine or 256, and it
    # is not for this to guess which.
    condition = alltrue([
      for block in var.api_access_cidrs :
      can(cidrnetmask(block)) && try(cidrhost(block, 0) == split("/", block)[0], false)
    ])
    error_message = "Each of `api_access_cidrs` is an IPv4 range like 203.0.113.0/24, or one address like 203.0.113.7/32, written with the range's first address."
  }
}

variable "log_retention_days" {
  description = "How long what is recorded about this deployment is kept, in days: the cluster's audit log, the network's flow log, the database's log and the load balancer's (logs.tf). After that AWS deletes it. A year is this project's default and nobody's ruling: what a system owes is decided by the baseline its own program is held to and by its records schedule, and is for whoever accredits it to confirm. Some ask for longer. OMB M-21-31, which FedRAMP's Rev. 5 baselines point to, is commonly read as twelve months within reach and eighteen more in cold storage, and is one to check, not one this file has checked for you. Change it by setting `log_retention_days` in terraform.tfvars, to one of the numbers of days CloudWatch takes (the error this variable gives lists them), and applying. Every day is charged for."
  type        = number
  default     = 365

  validation {
    # CloudWatch keeps a log for one of these and no other number, and the
    # one variable is the bucket's as well.
    condition     = contains([1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288, 3653], var.log_retention_days)
    error_message = "CloudWatch keeps logs for 1, 3, 5, 7, 14, 30, 60, 90, 120, 150, 180, 365, 400, 545, 731, 1096, 1827, 2192, 2557, 2922, 3288 or 3653 days."
  }
}

variable "database_instance_class" {
  description = "The size of the machine the database runs on."
  type        = string
  default     = "db.t4g.micro"
}

variable "database_storage_gb" {
  description = "The database's disk, in gigabytes."
  type        = number
  default     = 20
}

variable "database_multi_az" {
  description = "Whether the database keeps a standby in a second zone and fails over to it. It costs a second machine."
  type        = bool
  default     = false
}

variable "database_key_exchange" {
  description = "The TLS key exchange the database accepts (its ssl_groups), most preferred first, separated by commas. The default is post-quantum and is the only one accepted, so a client that cannot do it does not connect."
  type        = string
  default     = "X25519MLKEM768"

  validation {
    # What RDS for PostgreSQL 18 lets the parameter hold.
    condition = alltrue([
      for group in split(",", var.database_key_exchange) :
      contains(["X25519MLKEM768", "SecP256r1MLKEM768", "X25519", "prime256v1", "secp384r1"], group)
    ])
    error_message = "RDS for PostgreSQL accepts X25519MLKEM768, SecP256r1MLKEM768, X25519, prime256v1 and secp384r1."
  }
}

variable "database_audit" {
  description = "Which statements the database writes down, with who ran them (pgAudit's pgaudit.log): `none`, or one or more of `ddl`, `role`, `write`, `read`, `function` and `misc`, separated by commas, or `all`. The default, `ddl,role`, is every change to the database's shape (a table made, altered or dropped) and to who may do what in it (a role made or changed, a grant, a revoke): few lines, and the ones a change of the system or of its access is found by. `write` adds every insert, update and delete, and `read` every select. Each of those puts the text of every statement of that kind in a log that is kept for `log_retention_days` and read by more people than the data is, and is charged for by the line: on a busy service it is most of the log. The values a statement was sent with are never written (database.tf says why). Applied at once, with no restart, once the database has loaded pgAudit."
  type        = string
  default     = "ddl,role"

  validation {
    # The classes RDS's page for pgAudit lists, each once. `none` and `all`
    # are each a whole answer, and are taken alone. A class written twice
    # is refused rather than read, as the slip it most often is.
    condition = contains(["none", "all"], var.database_audit) || (
      alltrue([
        for class in split(",", var.database_audit) :
        contains(["ddl", "function", "misc", "read", "role", "write"], class)
      ]) &&
      length(distinct(split(",", var.database_audit))) == length(split(",", var.database_audit))
    )
    error_message = "`database_audit` is `none`, `all`, or a list of ddl, function, misc, read, role and write, each once, separated by commas with no spaces: `ddl,role`."
  }
}

variable "disposable" {
  description = "Whether all of this may be thrown away with what it holds. While false, the database cannot be deleted, the registry cannot be deleted with images in it, and neither can the bucket the load balancer's logs are in, so `terraform destroy` stops. Set it to true and apply, and then destroy takes everything, the data and every log included, with no last snapshot. The key all of it is encrypted with is the one thing no destroy takes at once: KMS deletes it seven days after such a destroy, and thirty after any other (keys.tf)."
  type        = bool
  default     = false
}

# Empty, and then a key is made: nothing here is left under a key AWS holds
# for want of an answer. It is a variable at all for the program whose keys
# are made and held by somebody other than whoever applies this.
variable "key_arn" {
  description = "A key of your own in KMS, by its ARN, to encrypt with in place of the one made here (keys.tf): the database, the cluster, the registry, the logs and the bucket callers' authorities are read from. Empty, a key is made, with rotation on. A key that is named has to be a symmetric one in this account and in `region`, and its rotation and its policy are yours: nothing here changes either. Its policy has to let in what the policy in keys.tf lets in, CloudWatch Logs for this deployment's log groups above all, or the apply stops at the first thing that cannot use it. Choose before the first apply. Changing it afterwards makes the database and the registry again, empty, and a cluster cannot change its key at all."
  type        = string
  default     = ""

  validation {
    # A key encrypts only what is in its own region, and each of the
    # services says so in its own words, some of them twenty minutes into
    # an apply. An alias is refused as well as an id: the database reports
    # its key by the key's own ARN, and a plan that compared that with an
    # alias would find a database to replace.
    condition     = var.key_arn == "" || can(regex("^arn:[a-z-]+:kms:${var.region}:[0-9]{12}:key/[0-9a-z-]+$", var.key_arn))
    error_message = "`key_arn` is the full ARN of a key in `region`, ending in key/ and the key's id. An alias or an id alone is not taken."
  }
}

# ---- The way in (door.tf). Nothing below makes anything while `domain` is empty.

variable "domain" {
  description = "The name people reach this by (app.example.com). While it is empty there is no way in from outside the cluster: no load balancer and no certificate. Set it and apply, and door.tf makes them."
  type        = string
  default     = ""

  validation {
    condition     = var.domain == "" || can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,}$", var.domain))
    error_message = "A domain is a name like app.example.com: lowercase, with no scheme, no path and no dot at the end."
  }
}

variable "zone_id" {
  description = "The Route 53 hosted zone `domain` is in, by its id, when that zone is in this account. With it, the certificate is issued and renewed by AWS and the name is pointed at the load balancer. Without it, bring a certificate (`certificate_arn`) and point the name yourself, at the output `door_address`."
  type        = string
  default     = ""
}

variable "certificate_arn" {
  description = "A certificate for `domain` that is already in AWS Certificate Manager in this region, by its ARN, to use in place of one issued here: one from an authority of your own, imported, or one AWS issued for a name whose DNS is somewhere else."
  type        = string
  default     = ""

  validation {
    # A load balancer that answers HTTPS has to have a certificate from
    # somewhere, and it is better to be told here than twenty minutes into
    # an apply.
    condition     = var.domain == "" || var.zone_id != "" || var.certificate_arn != ""
    error_message = "A domain needs a certificate: give `zone_id` to have AWS issue one, or `certificate_arn` to use one you have."
  }
}

# Empty, and not anyone, until it is said: a way in is made for somebody,
# and who that is cannot be guessed here. It has a default at all only so
# that a deployment with no way in is not asked who may use it.
variable "door_access_cidrs" {
  description = "Who may reach the way in, as IPv4 address ranges, which has to be said once `domain` is set. Where callers come from known networks, name those, and nothing else gets as far as being asked for a certificate: for people behind a boundary of their own (an agency network on its way to GovCloud through a cloud access point), the ranges that boundary sends from; with `door_internal`, the ranges of the networks joined to this one. For something meant for anyone, `[\"0.0.0.0/0\"]`, written out."
  type        = list(string)
  default     = []

  validation {
    condition     = var.domain == "" || length(var.door_access_cidrs) > 0
    error_message = "Say who may reach the way in: `door_access_cidrs` is empty, and with `domain` set a load balancer is made that nobody could reach. For anyone at all, write [\"0.0.0.0/0\"]."
  }

  validation {
    condition = alltrue([
      for block in var.door_access_cidrs :
      can(cidrnetmask(block)) && try(cidrhost(block, 0) == split("/", block)[0], false)
    ])
    error_message = "Each of `door_access_cidrs` is an IPv4 range like 203.0.113.0/24, or one address like 203.0.113.7/32, written with the range's first address."
  }
}

variable "door_internal" {
  description = "Whether the load balancer has only addresses inside this network, for callers who reach it over a connection to the network (a VPN, a peering) and not over the internet."
  type        = bool
  default     = false
}

variable "client_ca_bundle" {
  description = "A file of the certificate authorities whose certificates callers sign in with (PEM, one after another), for a project whose callers have certificates: a smart card's issuers, say. With it, the load balancer asks every caller for a certificate, refuses a connection without one these authorities signed, and tells the service whose it was and who issued it. Empty, nobody is asked for one. Setting it where it was empty, or emptying it, is more than this apply: the way in then answers nobody until the overlay has been applied again, by the lines at the top of ../../kubernetes/aws-door/kustomization.yaml. What belongs in it is the authorities that issue certificates to the people who sign in, and no more than the load balancer needs to check those: take it that it lets in whatever any authority in this file signed, whatever the certificate is for, which is what this assumes and has not seen otherwise. See `client_issuers`."
  type        = string
  default     = ""

  validation {
    condition     = var.client_ca_bundle == "" || var.domain != ""
    error_message = "Callers' certificates are checked by the way in, and there is none while `domain` is empty."
  }

  validation {
    condition     = var.client_ca_bundle == "" || fileexists(var.client_ca_bundle)
    error_message = "There is no file at `client_ca_bundle`."
  }
}

variable "client_issuers" {
  description = "The issuers whose certificates sign people in, each exactly as the load balancer writes it in `X-Amzn-Mtls-Clientcert-Issuer`: AWS documents that as the issuer's name in RFC 2253 form, such as `CN=EXAMPLE ID CA-59,OU=PKI,OU=Example,O=Example Agency,C=US`. Required with `client_ca_bundle`. The load balancer checks that an authority in the bundle signed a certificate. That it does not check what the certificate is for is assumed here, and has not been seen either way, so the service takes a caller for somebody only when the issuer is one of these, and for nobody otherwise. Where one root signs for people and for other things too, that is the intermediates that issue people's identity certificates, in the bundle and in this list, and not the root: under the root, every email, device and software certificate would sign in, on that assumption. All of it is guidance to confirm, with AWS, against what the authorities publish and with whoever accredits the system, and not something this project has checked. A name that matches nothing signs nobody in, and the server's output then says what the load balancer wrote."
  type        = list(string)
  default     = []

  validation {
    # A bundle with no list is the arrangement this variable exists to end:
    # any authority in the bundle could then put anybody's name on a
    # certificate, and the service would believe it.
    condition     = var.client_ca_bundle == "" || length(var.client_issuers) > 0
    error_message = "Say whose certificates sign people in: `client_issuers` is empty, and with `client_ca_bundle` set the service has to be told which issuers count."
  }

  validation {
    condition     = length(var.client_issuers) == 0 || var.client_ca_bundle != ""
    error_message = "Issuers are of the certificates `client_ca_bundle` lets in, and it is empty."
  }

  validation {
    # The service does not start on a list it cannot read as names, and it is
    # better to be told here than by a pod that will not come up.
    condition     = alltrue([for issuer in var.client_issuers : trimspace(issuer) != ""])
    error_message = "One of `client_issuers` is empty."
  }
}

variable "client_revocation_lists" {
  description = "Files of certificates those authorities have taken back (CRLs, as PEM), each under a file name of its own. The load balancer refuses a certificate that is on one. It reads what it is given here, and AWS documents no asking of an authority (no OCSP): a list is as current as the last apply, so apply as often as the authority publishes."
  type        = list(string)
  default     = []

  validation {
    condition     = length(var.client_revocation_lists) == 0 || var.client_ca_bundle != ""
    error_message = "Revocation lists are for the authorities in `client_ca_bundle`, and it is empty."
  }

  validation {
    condition     = alltrue([for list in var.client_revocation_lists : fileexists(list)])
    error_message = "One of `client_revocation_lists` is not a file."
  }

  validation {
    # They are uploaded under their file names, and two of one name would be
    # one list, with the other silently not there.
    condition     = length(distinct([for list in var.client_revocation_lists : basename(list)])) == length(var.client_revocation_lists)
    error_message = "Two of `client_revocation_lists` have the same file name."
  }
}
