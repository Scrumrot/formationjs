# What is written down about this deployment while it runs, and for how
# long. The service's own output says what the service did, the record of
# who changed what among it. The rest say what was done to the things it
# runs on. They are what is read after something has gone wrong:
#
#   the service    what every container prints, the server's own record of
#                  who changed what among it, in CloudWatch. Collected by an
#                  add-on of the cluster's (below): a container's output
#                  otherwise lasts only as long as its pod
#   the cluster    what its control plane was asked and by whom (the audit
#                  log among them), in CloudWatch. cluster.tf turns it on
#   the network    every connection in the VPC, let through or refused, in
#                  CloudWatch
#   the database   who connected, as whom, and when they left, and what the
#                  server said, in CloudWatch. database.tf turns it on
#   the way in     every request, and every connection when callers are
#                  asked for a certificate, in an S3 bucket. Only once there
#                  is a way in (`domain`): until then there is nothing to
#                  record
#
# Three things are true of all of them.
#
# They are charged for, by what is written and by what is kept, and a busy
# network writes a great deal. `log_retention_days` is the one number that
# decides how long.
#
# They name people. A connection is recorded with the address it came from.
# A caller who signs in with a certificate is recorded by its subject, which
# on a smart card may be the holder's name and an ID number. So who may read
# CloudWatch Logs and this bucket in this account is who may read that, and
# is for whoever owns the account to decide: nothing here grants it to
# anybody.
#
# And they are kept from being lost, not from being read or changed by
# somebody with the account's own permissions. The four in CloudWatch are
# encrypted with the project's key (keys.tf), and the bucket with keys S3
# holds, because a load balancer writes to no other kind (below). Neither
# is a lock on who reads them: the key's policy lets a group be decrypted
# for whoever in the account is allowed to read the group, and keys.tf says
# why it has to. A deployment that has to show its records were
# not altered sends them somewhere its own administrators cannot write,
# which is not done here.
#
# What the key does change is how long they can be read: for as long as the
# key lives, and no longer. A group left behind by a destroy outlives the
# deployment, and not the key. The destroy that leaves it stops before the
# key, and the one that finishes later asks for the key to be deleted:
# keys.tf says what to do before that if the records are to be kept.
#
# The log groups are made here, before what writes to them. EKS, RDS and
# the add-on's Fluent Bit each make their own when there is none, and a
# group made that way keeps what it holds for ever, at a cost nobody chose,
# unencrypted, with nothing here able to say otherwise.

# Which account this is, for two places below that have to say whose logs
# are meant: AWS's log delivery writes under the account's number, and is
# trusted only when it is acting for this account.
data "aws_caller_identity" "current" {}

# ---- The cluster -----------------------------------------------------------

# The name is EKS's and not a choice: it writes to the group of exactly this
# name, and makes one itself if it is not there first.
resource "aws_cloudwatch_log_group" "cluster" {
  name              = "/aws/eks/${var.name}/cluster"
  retention_in_days = var.log_retention_days

  # Under the project's key, as each group here is. CloudWatch Logs is let
  # use the key for a group by that group's name, in the key's policy
  # (keys.tf), which lists these names a second time: a group added here
  # is added there, or it cannot be made. What is already in a group when
  # it is first given a key stays as it was written.
  kms_key_id = local.key_arn

  # A deployment nobody called disposable leaves its records behind when it
  # is destroyed: Terraform lets go of the group and does not delete it. The
  # records then go when their days are up. A group left behind has to be
  # deleted, or imported, before this name is made again.
  skip_destroy = !var.disposable
}

# ---- The network -----------------------------------------------------------

resource "aws_cloudwatch_log_group" "network" {
  name              = "/aws/vpc-flow-log/${var.name}"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.key_arn
  skip_destroy      = !var.disposable
}

# What AWS's flow logs act as when they write. It is trusted only for this
# account's own flow logs in this region, so that nobody else's can be made
# to write here by naming this role.
resource "aws_iam_role" "flow_logs" {
  name = "${var.name}-flow-logs"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole"]
      Principal = { Service = "vpc-flow-logs.amazonaws.com" }
      Condition = {
        StringEquals = { "aws:SourceAccount" = data.aws_caller_identity.current.account_id }
        ArnLike = {
          "aws:SourceArn" = "arn:${data.aws_partition.current.partition}:ec2:${var.region}:${data.aws_caller_identity.current.account_id}:vpc-flow-log/*"
        }
      }
    }]
  })
}

# It may write to the one group, and nothing else. AWS's own example lets it
# make groups and write to all of them.
#
# And it may use the project's key, through CloudWatch Logs alone. AWS's
# page on a group under a key now says that whoever writes to one needs the
# key as well as CloudWatch Logs does, which it used not to say:
# https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/encrypt-log-data-kms.html
# This role is the one writer here that is a role of this account's. The
# cluster and the database have their logs written by AWS. Whether a flow
# log is refused without this has not been seen. A flow log that cannot
# write is still listed as active, and says nothing, so it is given: the
# actions are that page's, and they are good for nothing outside
# CloudWatch Logs.
resource "aws_iam_role_policy" "flow_logs" {
  name = "write-the-flow-log"
  role = aws_iam_role.flow_logs.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "logs:DescribeLogStreams",
        ]
        Resource = "${aws_cloudwatch_log_group.network.arn}:*"
      },
      {
        # Asked of every group, as a list: it cannot be narrowed to one.
        Effect   = "Allow"
        Action   = ["logs:DescribeLogGroups"]
        Resource = "*"
      },
      {
        Effect = "Allow"
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
          "kms:Describe*",
        ]
        Resource = local.key_arn
        Condition = {
          StringEquals = { "kms:ViaService" = "logs.${var.region}.amazonaws.com" }
        }
      },
    ]
  })
}

# Every connection, the refused as well as the accepted: what was turned
# away is the half that says somebody was trying.
resource "aws_flow_log" "network" {
  vpc_id          = aws_vpc.this.id
  traffic_type    = "ALL"
  log_destination = aws_cloudwatch_log_group.network.arn
  iam_role_arn    = aws_iam_role.flow_logs.arn

  # The role can write before it is asked to.
  depends_on = [aws_iam_role_policy.flow_logs]
}

# ---- The database ----------------------------------------------------------

# Named as RDS names them, one for each kind of log database.tf has it send:
# what the server writes (connections among it), and what an upgrade of the
# major version writes.
resource "aws_cloudwatch_log_group" "database" {
  for_each = toset(local.database_logs)

  name              = "/aws/rds/instance/${var.name}/${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.key_arn
  skip_destroy      = !var.disposable
}

# ---- What the containers print ---------------------------------------------
#
# The server prints a line of JSON for every attempt to change a record,
# with `"log": "audit"` in it (the README, Who changed what). The cluster
# keeps a container's output only as long as the pod, so without this the
# one record of who changed what is gone at the next release.
#
# What carries it out of the cluster is AWS's CloudWatch Observability
# add-on, which EKS installs and keeps. Its page:
# https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/install-CloudWatch-Observability-EKS-addon.html
# says "By default, the add-on uses Fluent Bit to collect container logs
# from all pods and then sends the logs to CloudWatch Logs", and AWS lists
# the add-on for "EC2, EKS Auto Mode, EKS Hybrid Nodes":
# https://docs.aws.amazon.com/eks/latest/userguide/workloads-add-ons-available-eks.html
# It runs on every machine, in its own namespace, and reads every
# container's output from the machine's disk: the project's pods are not
# changed for it, and nothing in the overlay knows of it.
#
# Fluent Bit writes to three groups, by names its chart gives them and not
# ones chosen here (the chart's values.yaml, containerLogs.fluentBit, at
# https://github.com/aws-observability/helm-charts):
#
#   application   the output of every container, the server's among it
#   dataplane     what the machine's kubelet and container runtime said
#   host          the machine's own system log
#
# The last two are not what this was made for, and come with it: the chart
# sends all three or, with a configuration of one's own written out in full
# in place of the chart's, what that says. They are kept, and charged for,
# the same way. On a machine Auto Mode makes they may stay nearly empty.
#
# It was applied to AWS once, on 10 December 2026, in us-east-1: the
# add-on came up, and `application` had a stream in it under the project's
# key. `dataplane` and `host` were not looked at. Past that, it is written
# from AWS's pages, the add-on's chart and Fluent Bit's source, and
# `terraform test` shows what a plan asks for and not that AWS agrees.

locals {
  # The last part of each group's name, as the chart writes it: under
  # `/aws/containerinsights/<cluster>/`. keys.tf names the same groups.
  container_logs = ["application", "dataplane", "host"]

  # Who Fluent Bit runs as, as the cluster knows it. The add-on installs
  # into `amazon-cloudwatch` (AWS's page names it, and runs `kubectl -n
  # amazon-cloudwatch` against it). Fluent Bit has no service account of its
  # own: the chart's DaemonSet runs it as the CloudWatch agent's, which is
  # `cloudwatch-agent` unless told otherwise (`serviceAccountName` in
  # fluent-bit-daemonset.yaml is the chart's
  # `cloudwatch-agent.serviceAccountName`, and that is `default
  # "cloudwatch-agent"` in _helpers.tpl). AWS's page
  # gives the same name for the association: `serviceAccount=cloudwatch-agent`.
  container_logs_namespace       = "amazon-cloudwatch"
  container_logs_service_account = "cloudwatch-agent"
}

# Made here, before the add-on, as every group in this file is: "Fluent Bit
# creates the following log groups if they don't already exist" (AWS's page
# on its logs), and one it makes is unencrypted and kept for ever. Fluent Bit
# is not let make one (below), so with these gone it writes nowhere, rather
# than somewhere nobody chose.
resource "aws_cloudwatch_log_group" "containers" {
  for_each = toset(local.container_logs)

  name              = "/aws/containerinsights/${var.name}/${each.key}"
  retention_in_days = var.log_retention_days
  kms_key_id        = local.key_arn
  skip_destroy      = !var.disposable
}

# What Fluent Bit acts as when it writes. EKS Pod Identity is who may take
# it up, for a pod of this cluster that runs as the agent's service account
# in the add-on's namespace, held to that by the same three conditions as
# the role in password.tf, and for the same reason: the namespace and the
# service account are only names, and another cluster in the account could
# have the same. AWS's page: "EKS Pod Identity is the recommended option",
# from version 3.1.0 of the add-on.
resource "aws_iam_role" "container_logs" {
  # `-pod-logs` and not `-container-logs`: a name of 50 (variables.tf) and
  # that would be 65, and IAM takes 64.
  name = "${var.name}-pod-logs"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Principal = { Service = "pods.eks.amazonaws.com" }
      Condition = {
        StringEquals = {
          "aws:RequestTag/eks-cluster-arn"            = local.cluster_arn
          "aws:RequestTag/kubernetes-namespace"       = local.container_logs_namespace
          "aws:RequestTag/kubernetes-service-account" = local.container_logs_service_account
        }
      }
    }]
  })
}

# It may write to the three groups, and nothing else. AWS's page has the
# role given CloudWatchAgentServerPolicy, which lets it make log groups,
# write to every group in the account, change how long any group is kept,
# put metrics, send traces to X-Ray and read parameters: what the add-on's
# metrics and Application Signals use, which are off (below).
#
# What Fluent Bit calls is read from its own source, the CloudWatch Logs
# output (plugins/out_cloudwatch_logs/cloudwatch_api.c, at
# https://github.com/fluent/fluent-bit): `CreateLogStream` for each stream,
# and `PutLogEvents` for what goes in it. Two more are there and left out:
#
#   CreateLogGroup       called only when CreateLogStream finds no group.
#                        The groups are made above, first, and are to stay
#                        the only ones: a group Fluent Bit made would be
#                        unencrypted and kept for ever
#   PutRetentionPolicy   called only when Fluent Bit is told a number of
#                        days, which the chart does not tell it. How long is
#                        `log_retention_days`, and nothing in the cluster
#                        is to change it
#
# Fluent Bit's own page lists those four for "Resource": "*":
# https://docs.fluentbit.io/manual/pipeline/outputs/cloudwatch
#
# If this is too narrow, nothing stops: the add-on is ACTIVE and the
# application group stays empty, and Fluent Bit's own output says what it
# was refused: `kubectl logs -n amazon-cloudwatch daemonset/fluent-bit`.
#
# The CloudWatch agent runs as the same service account, and so as this
# role. With its metrics off it has nothing to send, and this lets it send
# nothing but log lines to these three groups.
resource "aws_iam_role_policy" "container_logs" {
  name = "write-the-containers-logs"
  role = aws_iam_role.container_logs.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = [for kind in local.container_logs : "${aws_cloudwatch_log_group.containers[kind].arn}:*"]
      },
      {
        # The project's key, through CloudWatch Logs alone: the groups are
        # under it, and whoever writes to one needs the key as well as
        # CloudWatch Logs does. The same actions as the flow log's role
        # (above), from the same page.
        Effect = "Allow"
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
          "kms:Describe*",
        ]
        Resource = local.key_arn
        Condition = {
          StringEquals = { "kms:ViaService" = "logs.${var.region}.amazonaws.com" }
        }
      },
    ]
  })
}

# The add-on. No version is named, as in password.tf: EKS installs the one
# it recommends for the cluster's Kubernetes on the day this is first
# applied, and a later apply does not move it. Pod Identity needs 3.1.0 or
# later, and the settings below 8.0.0 or later (the next comment).
resource "aws_eks_addon" "container_logs" {
  cluster_name = aws_eks_cluster.this.name
  addon_name   = "amazon-cloudwatch-observability"

  # The container logs on, and everything else it does off. This project
  # asked for a record of what its service printed, and not for monitoring.
  # Left at the add-on's own defaults it also collects the cluster's metrics
  # (Container Insights), instruments applications (Application Signals),
  # serves an endpoint any pod may send telemetry to (OTLP), which the agent
  # writes to log groups the sender names, and scrapes Prometheus targets.
  # Each of those is charged for, and each would need the role to do more
  # than write to three groups. To have one, change its `false` to `true`
  # (the cluster's metrics are `containerInsights`), and give the role what
  # AWS's page asks for it, which for most is CloudWatchAgentServerPolicy.
  #
  # The names and their defaults are from AWS's pages for the add-on:
  # "Features that are on by default" on the page above, and its pages for
  # OTLP and for ServiceMonitor and PodMonitor targets, both on by default
  # from version 8.0.0. Each version has a schema of what it takes, and
  # AWS's page on configuring the add-on speaks of an update that "fails
  # because a configuration value isn't valid":
  # https://docs.aws.amazon.com/AmazonCloudWatch/latest/monitoring/eks-observability-addon-configure.html
  # Whether a name it does not know is refused, or ignored the way
  # password.tf's add-on ignores one, the page does not say. An apply that
  # stops here over one of these names has found a version older than these
  # pages: `aws eks describe-addon-configuration --addon-name
  # amazon-cloudwatch-observability --addon-version <version>` gives what it
  # takes.
  configuration_values = jsonencode({
    containerLogs         = { enabled = true }
    containerInsights     = { enabled = false }
    applicationSignals    = { enabled = false }
    otlp                  = { enabled = false }
    otelPrometheusMonitor = { enabled = false }
    otelContainerInsights = { enabled = false }
  })

  # What ties the agent's service account to the role, made by EKS with the
  # add-on, in the add-on's namespace, so that it is there before the first
  # pod is: a pod started before its association has no role until it is
  # started again.
  pod_identity_association {
    service_account = local.container_logs_service_account
    role_arn        = aws_iam_role.container_logs.arn
  }

  # The groups, or Fluent Bit finds none and writes nowhere. And the role's
  # policy, or its first lines are refused.
  depends_on = [
    aws_cloudwatch_log_group.containers,
    aws_iam_role_policy.container_logs,
  ]
}

# ---- The way in ------------------------------------------------------------
#
# A load balancer writes its logs to S3 and nowhere else. The bucket is
# private, takes no request that is not over TLS, is encrypted, and empties
# itself of anything older than `log_retention_days`.

resource "aws_s3_bucket" "door_logs" {
  count = local.door ? 1 : 0

  # A bucket's name is one among all of AWS's, so it is given a prefix and
  # AWS finishes it. A prefix is at most 37 long.
  bucket_prefix = "${substr(var.name, 0, 31)}-logs-"

  # Unlike the bucket the authorities are read from, this one holds what
  # cannot be made again. It is deleted with what is in it only by a
  # deployment that was called disposable. Otherwise `terraform destroy`
  # stops at it, as it stops at the database.
  force_destroy = var.disposable
}

resource "aws_s3_bucket_public_access_block" "door_logs" {
  count = local.door ? 1 : 0

  bucket = aws_s3_bucket.door_logs[0].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# With keys S3 holds (SSE-S3), and not with the project's key (keys.tf),
# which is what everything else here is under. It is the only kind a load
# balancer can write its logs under: it cannot use a key of the account's
# own, and so not the project's. This is the one thing the deployment
# keeps that is not under that key, and it is said here so that it stays
# so: it reads as an oversight, and putting it right is how the load
# balancer's logs would stop.
resource "aws_s3_bucket_server_side_encryption_configuration" "door_logs" {
  count = local.door ? 1 : 0

  bucket = aws_s3_bucket.door_logs[0].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "door_logs" {
  count = local.door ? 1 : 0

  bucket = aws_s3_bucket.door_logs[0].id

  rule {
    id     = "keep-for-the-retention-and-no-longer"
    status = "Enabled"

    # Everything in the bucket.
    filter {}

    expiration {
      days = var.log_retention_days
    }

    # An upload that was begun and never finished is not a log, and is
    # charged for until it is removed.
    abort_incomplete_multipart_upload {
      days_after_initiation = 7
    }
  }
}

# Who delivers a load balancer's logs. AWS has named it in two ways, and its
# page gives both:
# https://docs.aws.amazon.com/elasticloadbalancing/latest/application/enable-access-logging.html
#
#   a service   logdelivery.elasticloadbalancing.amazonaws.com, with no
#               region in its name. It is the policy the page gives first
#               and recommends, and beside it the page spells a bucket's
#               name the way GovCloud does. The page does not say that the
#               service delivers in every region.
#   an account  of AWS's own, a different one in each region that was open
#               before August 2022. The page calls this the legacy policy,
#               says it is still supported, lists the accounts, and says
#               that a region not in its list does not support it. What
#               GovCloud's own guide says of these logs is said of this
#               policy, and it names GovCloud's two accounts.
#
# Which of the two delivers in a given region has not been seen from these
# files. They were applied with a load balancer's logs turned on once, on
# 10 December 2026, in us-east-1: the apply did not stop, and AWS said the
# load balancer writes to the bucket, but no log in it was looked at. They
# have not been applied in GovCloud. So the bucket lets in both, for the
# same one action on the same two folders: the service always, and the region's
# account where the page lists one. In a region the page does not list
# there is no account to name, and the service is let in alone.
#
# What is given up is small: one more principal of AWS's own may put objects
# under this account's number, in a bucket that holds nothing else.
#
# Neither of these has been seen here, and each has an error of its own, at
# a place of its own in the apply:
#
#   MalformedPolicy: Invalid principal in policy
#       at aws_s3_bucket_policy.door_logs, before any load balancer is
#       made. S3 did not take the policy: one of the two it names is nobody
#       S3 knows in this AWS, and it does not say which. The account is
#       from AWS's own list for this region, so try the service's name
#       first: take the first entry out of `door_log_writers` below, the
#       one with `kind = "Service"`, and the region's account is let in
#       alone. If the region has no account in `door_log_accounts`, there
#       is then nobody to let in, and AWS's page is where to look for who
#       delivers there.
#
#   Access Denied for bucket
#       at aws_lb.door, after the policy was taken. The page says that
#       turning the logs on has Elastic Load Balancing check the bucket and
#       write a test file to it, and this is that check failing: what
#       delivers in this region is neither of the two the policy names.
#       There is no entry to take out for this one. What is missing is the
#       region's account: see whether the page lists one for it that
#       `door_log_accounts` below does not have, and add it.
#
# The second should stop the apply that makes the load balancer, and not be
# found out by a log that is missing. Should: that the check is made at the
# apply is the page's word, and has not been seen here.
locals {
  # The page's list of Elastic Load Balancing's accounts, by each region's
  # code. A region the page comes to list is added here.
  door_log_accounts = {
    "us-east-1"      = "127311923021"
    "us-east-2"      = "033677994240"
    "us-west-1"      = "027434742980"
    "us-west-2"      = "797873946194"
    "af-south-1"     = "098369216593"
    "ap-east-1"      = "754344448648"
    "ap-southeast-3" = "589379963580"
    "ap-south-1"     = "718504428378"
    "ap-northeast-3" = "383597477331"
    "ap-northeast-2" = "600734575887"
    "ap-southeast-1" = "114774131450"
    "ap-southeast-2" = "783225319266"
    "ap-northeast-1" = "582318560864"
    "ca-central-1"   = "985666609251"
    "eu-central-1"   = "054676820928"
    "eu-west-1"      = "156460612806"
    "eu-west-2"      = "652711504416"
    "eu-south-1"     = "635631232127"
    "eu-west-3"      = "009996457667"
    "eu-north-1"     = "897822967062"
    "me-south-1"     = "076674570225"
    "sa-east-1"      = "507241528517"
    "us-gov-east-1"  = "190560391635"
    "us-gov-west-1"  = "048591011584"
  }

  # Who is let in to write: the service, and after it the account of the
  # region this is in. For a region that is not in the list there is no
  # account, and so no second statement in the policy below. The account is
  # named the way its own AWS names things: GovCloud's accounts are
  # GovCloud's, and are not found under the commercial regions' spelling.
  door_log_writers = concat(
    [{
      sid  = "LoadBalancerLogs"
      kind = "Service"
      name = "logdelivery.elasticloadbalancing.amazonaws.com"
    }],
    [
      for region, account in local.door_log_accounts : {
        sid  = "LoadBalancerLogsAsTheRegionsAccount"
        kind = "AWS"
        name = "arn:${data.aws_partition.current.partition}:iam::${account}:root"
      }
      if region == var.region
    ],
  )
}

# Who may write here: what delivers a load balancer's logs (above), under
# this account's number, and only to the two folders the load balancer
# below is told to use. And nobody at all, whoever they are, over anything
# but TLS.
resource "aws_s3_bucket_policy" "door_logs" {
  count = local.door ? 1 : 0

  bucket = aws_s3_bucket.door_logs[0].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat(
      [
        for writer in local.door_log_writers : {
          Sid       = writer.sid
          Effect    = "Allow"
          Principal = { (writer.kind) = writer.name }
          Action    = "s3:PutObject"
          Resource = [
            "${aws_s3_bucket.door_logs[0].arn}/access/AWSLogs/${data.aws_caller_identity.current.account_id}/*",
            "${aws_s3_bucket.door_logs[0].arn}/connections/AWSLogs/${data.aws_caller_identity.current.account_id}/*",
          ]
        }
      ],
      [{
        Sid       = "TLSOnly"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.door_logs[0].arn,
          "${aws_s3_bucket.door_logs[0].arn}/*",
        ]
        Condition = {
          Bool = { "aws:SecureTransport" = "false" }
        }
      }],
    )
  })

  # One change to a bucket's settings at a time: S3 refuses two at once.
  depends_on = [aws_s3_bucket_public_access_block.door_logs]
}
