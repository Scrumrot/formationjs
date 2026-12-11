# The way in from outside the cluster: a name, a certificate for the name, and
# a load balancer that ends TLS and hands each request to a pod. None of it is
# made until `domain` is set, and until then nothing here is reachable from
# outside the cluster at all.
#
# It has been applied once, in us-east-1, with authorities and certificates
# made for the purpose: the README says what was seen and what was not.
#
# It is made here and not by the cluster (an Ingress), for one reason: the
# load balancer can ask every caller for a certificate of their own and check
# it, which is how a smart card signs somebody in, and that is a setting of
# the listener that the cluster's own way of making load balancers does not
# document. The cluster is told about it instead: ../../kubernetes/aws-door
# binds the pods to the target group made here.
#
# Three things it does not decide:
#
#   - Whose name it is. `domain` is yours, and so is the DNS it is in.
#   - Who signs the certificate. With `zone_id`, AWS issues one and proves the
#     name is yours by a record in that zone. Without, `certificate_arn` names
#     one you brought: issued by an authority of your own and imported, or
#     issued by AWS after you made the record yourself.
#   - Who signs the callers' certificates, where they have them
#     (`client_ca_bundle`), and which of those signers' certificates sign
#     people in (`client_issuers`). See below.
#
# What it hands requests to (which pods, on which port) is in door-target.tf.

locals {
  door = var.domain != ""

  # AWS issues the certificate, unless one was brought.
  door_issued = local.door && var.certificate_arn == ""

  # Callers are asked for a certificate, and it is checked.
  door_asks = local.door && var.client_ca_bundle != ""

  # The same, as a word the overlay is told (kubernetes.tf) and marks the
  # pods with: `certificates`, or `nothing`.
  door_checks = local.door_asks ? "certificates" : "nothing"

  # Where the load balancer's own addresses are: the one range that holds
  # every public subnet (network.tf numbers them from 128, a /24 each). It is
  # what the overlay's policy lets in. Nothing else is in those subnets but
  # the way out, which starts no connection to a pod.
  door_network = cidrsubnet(local.cidr, 6, 32)
}

# ---- The certificate for the name ------------------------------------------

resource "aws_acm_certificate" "door" {
  count = local.door_issued ? 1 : 0

  domain_name       = var.domain
  validation_method = "DNS"

  # A replacement is issued before the one in use is given up.
  lifecycle {
    create_before_destroy = true
  }
}

# The record that proves the name is yours to ask a certificate for. AWS
# renews the certificate for as long as this record stays.
resource "aws_route53_record" "door_proof" {
  count = local.door_issued ? 1 : 0

  zone_id = var.zone_id
  name    = one(aws_acm_certificate.door[0].domain_validation_options).resource_record_name
  type    = one(aws_acm_certificate.door[0].domain_validation_options).resource_record_type
  records = [one(aws_acm_certificate.door[0].domain_validation_options).resource_record_value]
  ttl     = 60

  allow_overwrite = true
}

# Waits until the certificate is issued: a listener cannot be given one that
# is not.
resource "aws_acm_certificate_validation" "door" {
  count = local.door_issued ? 1 : 0

  certificate_arn         = aws_acm_certificate.door[0].arn
  validation_record_fqdns = aws_route53_record.door_proof[*].fqdn
}

# ---- Whose certificates callers may present --------------------------------
#
# With `client_ca_bundle` set, nobody gets as far as the service without a
# certificate signed by one of the authorities in that file. The load
# balancer asks for it while the connection is made, checks it against the
# bundle and against the revocation lists it has been given, and refuses the
# connection otherwise. A request it lets through carries the certificate's
# subject in `X-Amzn-Mtls-Clientcert-Subject` and its issuer in
# `X-Amzn-Mtls-Clientcert-Issuer`, which is what a project created with
# `--auth client-certificate` reads (the overlay tells it so). Both were seen
# where this was applied, the second on 10 December 2026.
#
# What that does not cover, and is yours to know:
#
#   - What a certificate is for. The load balancer checks a signature, a date
#     and the lists: that much was seen. Whether it reads anything more of a
#     certificate (its key usage, its policy) has not been seen, and what is
#     written here assumes that it does not: that every certificate under
#     any authority in the bundle gets as far as the service, which under a
#     root is the certificates of its email, device and software authorities
#     as much as the ones on people's cards. That is an assumption, made the
#     way round that costs nothing if it is wrong, and not something observed
#     of AWS. Two things answer it, and both are needed. Keep the bundle to the
#     authorities that issue to the people who sign in. And name those
#     issuers in `client_issuers`: the service takes a caller for somebody
#     only when the issuer the load balancer names is one of them. Where one root signs
#     for people and for other things too, that is the intermediates that issue people's
#     identity certificates and not the root. Whether the load
#     balancer verifies a certificate against intermediates with no root in
#     the bundle is for you to see when you apply. If it has to have the
#     root, the list is all that stands between the rest of that root's
#     certificates and the service. None of this is something this project
#     has checked, what the load balancer reads of a certificate with AWS or
#     which authorities belong here against what their organisation publishes: confirm
#     it, with whoever accredits the system.
#   - Revocation is by list only. The load balancer reads lists (CRLs, as
#     PEM) that are handed to it, and refused a certificate on one where this
#     was applied. AWS documents no asking of an authority whether a
#     certificate still holds (no OCSP), and this takes it that there is
#     none. A list is as current as the last apply that uploaded it:
#     `client_revocation_lists`, kept up to date by whoever runs this, on
#     whatever schedule the authority publishes.
#   - AWS limits what a trust store holds. As it documented them when this
#     was written: 25 authorities, a chain four deep, a list of 50 MB, 30
#     lists, half a million entries. None was reached here. Some of those
#     can be raised by asking AWS. An authority with many intermediates and
#     large lists does not fit as it comes.
#   - AWS's documentation does not say what the load balancer does with
#     those headers when a caller sends their own. Where it was applied it
#     wrote over the subject's, and on 10 December 2026 over the issuer's
#     too, sent by a caller naming another issuer on the list. The README
#     has the requests that find out, one for each, and they are worth two
#     minutes before anybody is trusted by it.

resource "aws_s3_bucket" "door_trust" {
  count = local.door_asks ? 1 : 0

  # A bucket's name is one among all of AWS's, so it is given a prefix and
  # AWS finishes it. A prefix is at most 37 long.
  bucket_prefix = "${substr(var.name, 0, 30)}-trust-"

  # It holds certificates of authorities and lists of serial numbers, all of
  # them published by the authority already. It goes when the rest goes.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "door_trust" {
  count = local.door_asks ? 1 : 0

  bucket = aws_s3_bucket.door_trust[0].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Every version is kept, and a trust store is told which one it read. A new
# file is then a change Terraform sees, and the load balancer is told of it.
resource "aws_s3_bucket_versioning" "door_trust" {
  count = local.door_asks ? 1 : 0

  bucket = aws_s3_bucket.door_trust[0].id

  versioning_configuration {
    status = "Enabled"
  }
}

# Under the project's key (keys.tf), like the rest of what is kept. What is
# in it is public already, so this is not for secrecy: it is so that
# nothing this deployment keeps is under a key AWS holds except the one
# thing that has to be (logs.tf), and nobody has to work out which bucket
# is which.
#
# It has a cost, which is that reading the files now takes the key. The
# load balancer reads them as whoever applies this, AWS's page says
# (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/configuring-mtls-with-elb.html),
# and that page says nothing of a bucket under a key. So that a trust store
# can be made from one is taken from how S3 works: whoever may read the
# object and use the key through S3 is given it. It was seen where this was
# applied, on 10 December 2026, in us-east-1.
# If the apply stops at `aws_lb_trust_store.door` saying it cannot read the
# bundle, this is where to look, and writing `AES256` below with no key,
# as logs.tf has it for the other bucket, is the way back.
resource "aws_s3_bucket_server_side_encryption_configuration" "door_trust" {
  count = local.door_asks ? 1 : 0

  bucket = aws_s3_bucket.door_trust[0].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = local.key_arn
    }

    # One call to KMS for the bucket and not one for every file.
    bucket_key_enabled = true
  }

  # One change to a bucket's settings at a time: S3 refuses two at once.
  depends_on = [aws_s3_bucket_versioning.door_trust]
}

# A file is uploaded again when its contents change, which `source_hash`
# is for. It was `etag`, and under a key it cannot be: what S3 calls the
# ETag of an object encrypted with a KMS key is not a checksum of its
# contents, so every plan would find the file changed, upload it again, and
# hand the load balancer a new version of the same thing.
resource "aws_s3_object" "door_authorities" {
  count = local.door_asks ? 1 : 0

  bucket      = aws_s3_bucket_versioning.door_trust[0].bucket
  key         = "authorities.pem"
  source      = var.client_ca_bundle
  source_hash = filemd5(var.client_ca_bundle)

  # Said of the file itself, and not left to what the bucket does with a
  # file that says nothing: S3 gives no time by which a bucket's new
  # setting holds for every upload, and a file that went up a moment early
  # would be under S3's own key with nothing to show it. Said here, it is
  # also read back, so a plan finds a file that is under another key.
  server_side_encryption = "aws:kms"
  kms_key_id             = local.key_arn

  # Uploaded once the bucket encrypts with the key, and not a moment
  # before, under whatever it did until then.
  depends_on = [aws_s3_bucket_server_side_encryption_configuration.door_trust]
}

resource "aws_s3_object" "door_revoked" {
  for_each = local.door_asks ? toset(var.client_revocation_lists) : toset([])

  bucket      = aws_s3_bucket_versioning.door_trust[0].bucket
  key         = "revoked/${basename(each.value)}"
  source      = each.value
  source_hash = filemd5(each.value)

  server_side_encryption = "aws:kms"
  kms_key_id             = local.key_arn

  depends_on = [aws_s3_bucket_server_side_encryption_configuration.door_trust]
}

resource "aws_lb_trust_store" "door" {
  count = local.door_asks ? 1 : 0

  # At most 32 long, as a load balancer's and a target group's names are.
  name = "${substr(var.name, 0, 26)}-trust"

  ca_certificates_bundle_s3_bucket         = aws_s3_object.door_authorities[0].bucket
  ca_certificates_bundle_s3_key            = aws_s3_object.door_authorities[0].key
  ca_certificates_bundle_s3_object_version = aws_s3_object.door_authorities[0].version_id
}

resource "aws_lb_trust_store_revocation" "door" {
  for_each = aws_s3_object.door_revoked

  trust_store_arn = aws_lb_trust_store.door[0].arn

  revocations_s3_bucket         = each.value.bucket
  revocations_s3_key            = each.value.key
  revocations_s3_object_version = each.value.version_id

  # A list cannot be changed where it is: a new version of its file is a
  # new list, and the old one goes. Left to itself Terraform takes the old
  # one away first, and until the new one is read the load balancer has no
  # list from that authority, and lets in a certificate the authority has
  # revoked. So the new one is added before the old one is taken away. A
  # file uploaded again under the key (above) is such a new version, once,
  # for a deployment that had its lists before it had a key. That the load
  # balancer holds two versions of one list for that moment has not been
  # seen: if it refuses the second, the apply stops with the old one still
  # there.
  lifecycle {
    create_before_destroy = true
  }
}

# ---- The load balancer -----------------------------------------------------

resource "aws_security_group" "door" {
  count = local.door ? 1 : 0

  name        = "${var.name}-door"
  description = "The way in to ${var.name}: HTTPS, from whoever may call"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.name}-door" }
}

resource "aws_vpc_security_group_ingress_rule" "door_https" {
  for_each = local.door ? toset(var.door_access_cidrs) : toset([])

  security_group_id = aws_security_group.door[0].id
  description       = "HTTPS, from ${each.value}"

  cidr_ipv4   = each.value
  ip_protocol = "tcp"
  from_port   = 443
  to_port     = 443
}

# The load balancer goes to the pods and nowhere else: it has no other rule
# out, so not to the database and not to the internet.
resource "aws_vpc_security_group_egress_rule" "door_to_pods" {
  count = local.door ? 1 : 0

  security_group_id = aws_security_group.door[0].id
  description       = "The pods it hands requests to"

  referenced_security_group_id = aws_eks_cluster.this.vpc_config[0].cluster_security_group_id

  ip_protocol = "tcp"
  from_port   = local.door_port
  to_port     = local.door_port
}

resource "aws_vpc_security_group_ingress_rule" "pods_from_door" {
  count = local.door ? 1 : 0

  security_group_id = aws_eks_cluster.this.vpc_config[0].cluster_security_group_id
  description       = "Requests, from the load balancer of ${var.name}"

  referenced_security_group_id = aws_security_group.door[0].id

  ip_protocol = "tcp"
  from_port   = local.door_port
  to_port     = local.door_port
}

resource "aws_lb" "door" {
  count = local.door ? 1 : 0

  name               = "${substr(var.name, 0, 27)}-door"
  load_balancer_type = "application"

  # With `door_internal`, it has no address the internet can reach, and is for
  # callers who are already on a network joined to this one. It is in the
  # same subnets either way: what makes a subnet public is a way out, and
  # being in one gives nothing an address of its own.
  internal        = var.door_internal
  subnets         = aws_subnet.public[*].id
  security_groups = [aws_security_group.door[0].id]

  # A header whose name is not one HTTP allows is dropped and not passed on.
  # The service believes headers, so what reaches it is kept to what the load
  # balancer understands.
  drop_invalid_header_fields = true

  # A request that two readers could split differently is refused, and not
  # passed on for the service to read its own way.
  desync_mitigation_mode = "strictest"

  # As the database is: it cannot be deleted until the deployment has been
  # declared disposable.
  enable_deletion_protection = !var.disposable

  # Every request it answered or refused, written to the bucket logs.tf
  # makes: when, from which address, for what, and what it was answered.
  access_logs {
    bucket  = aws_s3_bucket.door_logs[0].id
    prefix  = "access"
    enabled = true
  }

  # And every connection, while callers are asked for a certificate: whose
  # certificate it was and whether it was let in. A caller the load balancer
  # turns away for their certificate never makes a request, so this is the
  # only place they are recorded at all. With nobody asked for one it would
  # say little the requests do not.
  connection_logs {
    bucket  = aws_s3_bucket.door_logs[0].id
    prefix  = "connections"
    enabled = local.door_asks
  }

  # The load balancer tries the bucket when it is told to write there, and
  # is refused until the policy says it may.
  depends_on = [aws_s3_bucket_policy.door_logs]
}

# The pods the load balancer sends to. There is one group while callers are
# asked for a certificate and another while they are not, and never one that
# is both: its name says which, and a target group cannot be renamed, so a
# change of that answer is a new, empty group. The listener below is
# replaced with it.
#
# That is how turning the certificate check off is kept from leaving the
# servers that relied on it within reach. A server started while
# certificates were checked believes the header that names a caller's
# certificate, and a load balancer that checks none hands on whatever a
# caller wrote in it. Changed where it stood, the listener would be sending
# everybody's requests to exactly those servers from the moment of the apply
# until somebody replaced them. As it is, the listener that checked is
# deleted, then the group it sent to, and the listener made in its place
# sends to a group nothing is bound to: the way in answers nobody, whatever
# is running, until ../../kubernetes/aws-door is applied again, and that
# binds only servers it started itself, told what is checked now. The lines
# to run, and what they leave, are at the top of its kustomization.yaml.
#
# The same happens the other way, when the check is turned on, where it is
# not needed and costs the same few minutes with no way in.
#
# What Terraform has no hand in is the cluster: it does not apply the
# overlay, and nothing here stops a door.env written by hand.
resource "aws_lb_target_group" "door" {
  count = local.door ? 1 : 0

  # At most 32 long.
  name        = "${substr(var.name, 0, 27)}-${local.door_asks ? "cert" : "door"}"
  vpc_id      = aws_vpc.this.id
  target_type = "ip"
  protocol    = "HTTP"
  port        = local.door_port

  # A pod that is leaving goes on answering for five seconds
  # (DRAIN_SECONDS in ../../kubernetes/base). The load balancer is told to
  # stop sending to it well inside the time the pod is given to finish.
  deregistration_delay = 15

  health_check {
    path                = "/health"
    matcher             = "200"
    interval            = 10
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 2
  }

  tags = {
    # What lets the cluster register its pods here: it may touch only target
    # groups that carry its own name.
    "eks:eks-cluster-name" = aws_eks_cluster.this.name
  }
}

resource "aws_lb_listener" "door" {
  count = local.door ? 1 : 0

  load_balancer_arn = aws_lb.door[0].arn
  port              = 443
  protocol          = "HTTPS"

  # TLS 1.3, and 1.2 with the ciphers that keep forward secrecy, and the
  # post-quantum key exchange for a client that can do it. A browser from
  # before that still connects, by a classical exchange: unlike the
  # database's, this door has callers nobody here chose. With `fips`, the
  # same from the modules AWS has had validated under FIPS 140.
  ssl_policy = var.fips ? "ELBSecurityPolicy-TLS13-1-2-Res-FIPS-PQ-2025-09" : "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09"

  # The one issued here, once it is issued, or the one that was brought.
  certificate_arn = local.door_issued ? one(aws_acm_certificate_validation.door[*].certificate_arn) : var.certificate_arn

  dynamic "mutual_authentication" {
    for_each = local.door_asks ? [aws_lb_trust_store.door[0].arn] : []

    content {
      mode            = "verify"
      trust_store_arn = mutual_authentication.value

      # A certificate past its date is refused, as one that was never signed is.
      ignore_client_certificate_expiry = false

      # The caller's browser is told which authorities are accepted, so it
      # offers the certificates that could be right and not every one on the
      # card.
      advertise_trust_store_ca_names = "on"
    }
  }

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.door[0].arn
  }

  # The lists of what was revoked are there before anybody is let in by a
  # certificate that might be on one.
  depends_on = [aws_lb_trust_store_revocation.door]

  # Replaced, and not changed, when the target group is: see the target
  # group. It is also what turns the check off at all. As the provider is
  # written (read in its source at 6.74, and not seen happen), a listener
  # with no `mutual_authentication` here is one whose setting it was not
  # asked about, and it plans no change to a listener that has one: the
  # listener would go on checking against a trust store that the same apply
  # then fails to delete, because it is in use. A listener made anew is made
  # as written.
  lifecycle {
    replace_triggered_by = [aws_lb_target_group.door[count.index].arn]
  }
}

# The name, pointed at the load balancer, where the zone is here to point it in.
resource "aws_route53_record" "door" {
  count = local.door && var.zone_id != "" ? 1 : 0

  zone_id = var.zone_id
  name    = var.domain
  type    = "A"

  alias {
    name                   = aws_lb.door[0].dns_name
    zone_id                = aws_lb.door[0].zone_id
    evaluate_target_health = true
  }
}
