# The key. What this deployment keeps is encrypted with it:
#
#   the database   its disk, and with it its backups and every snapshot
#                  (database.tf)
#   its password   the secret in Secrets Manager that RDS keeps it in
#                  (database.tf, password.tf)
#   the cluster    everything its API stores, the Secrets among it
#                  (cluster.tf)
#   the registry   the images (registry.tf)
#   the logs       the containers', the cluster's, the network's and the
#                  database's, in CloudWatch (logs.tf)
#   the way in     the bucket callers' authorities are read from (door.tf)
#
# It is a key in KMS that is this account's own, which AWS calls a customer
# managed key. Told nothing, each of those encrypts with a key AWS holds for
# the account, and the difference is who decides. Who may use this one is
# said here, in the policy below. Every use of it is in the account's
# CloudTrail. It can be turned off, and then nothing above can be read. And
# its key material is replaced every year, which is asked for below and is
# not what KMS does unless told. None of that is this account's to say of a
# key AWS holds.
#
# One key, and not one for each thing. Whoever has to answer for this
# deployment then has one policy to read, one rotation to show and one key
# whose use to watch. What a key apiece would add is that no use could reach
# another's data, and the policy says that of the one key: each statement is
# one kind of use, held to it by a condition. What one key costs is that
# they stand together: turned off, or deleted, it takes the database, the
# cluster, the registry and the logs with it at once. A use that had to be
# handed to somebody else alone (another account reading the logs, say)
# would be the reason for a second key, and nothing here is one.
#
# A program that makes and holds its keys somewhere else names one in
# `key_arn`, and then no key is made here.
#
# Four things to know of it before it is applied, and before it is
# destroyed.
#
# IT CANNOT BE DELETED AT ONCE. KMS waits between seven and thirty days
# after it is asked, and that is not this file's to shorten. Until the wait
# is over the key is still in the account, cannot be used, and can be had
# back: `aws kms cancel-key-deletion`, and then `aws kms enable-key`, since
# it comes back turned off. After it, whatever was encrypted with the key
# is unreadable for good, by anybody, AWS included.
# https://docs.aws.amazon.com/kms/latest/developerguide/deleting-keys.html
#
# `disposable` decides the wait as it decides the rest: seven days for a
# deployment that was declared disposable, which is the least there is, and
# thirty for any other. So a deployment taken down leaves one thing behind
# for a week, a key waiting to be deleted, and what the account is asked
# afterwards lists it. That is not a leak. Its alias goes at once, so the
# same name can be made again the same day.
#
# WHAT A DESTROY LEAVES CAN BE READ ONLY WHILE THE KEY LIVES. A destroy of
# a deployment nobody called disposable lets go of its log groups and
# leaves them in the account (logs.tf), and then stops at the database. It
# does not get as far as the key, which the database still uses, so those
# records can be read for as long as the key is left where it is. What
# ends that is the destroy that does finish, of the same deployment since
# declared disposable. It asks for the key to be deleted, and the log
# groups left earlier are under it, as is any snapshot of the database
# that somebody took by hand. They are still listed and still charged for,
# and nobody can read them from that moment, or ever again once the wait
# is over. To keep what they hold, call the deletion off within the wait,
# with the two lines above, and the key stays, and is charged for, for as
# long as the records are wanted. Or have Terraform let go of the key
# beforehand, between the apply that declares the deployment disposable
# and the destroy, which is the usual way to keep one thing out of a
# destroy and has not been tried on this:
#
#   terraform state rm 'aws_kms_key.this[0]' 'aws_kms_alias.this[0]'
#
# The thirty days are for a key deleted any other way, of which these files
# have one: a deployment that is told `key_arn` after it was applied has
# its own key deleted by that apply (below).
#
# IT IS DECIDED WHEN A THING IS MADE. Which key the database, the registry
# and the cluster are under cannot be changed afterwards, by AWS's own
# rule, and Terraform does what that leaves it. Read in the provider's
# source at 6.74, and not seen happen:
#
#   the database   is replaced: deleted, and made again empty. Where it is
#                  protected from deletion the apply stops there instead
#   its password   keeps the key it was first put under. AWS says the key
#                  of a secret RDS manages cannot be changed, and what
#                  Terraform plans for a different one has not been seen
#   the registry   is replaced: deleted, and made again with no images.
#                  With images in it and not disposable, the apply stops
#   the cluster    can be given a key where it had none, in place, and can
#                  never have it taken away or changed. Taking it away is
#                  planned as a new cluster. A different key is planned as
#                  a change and none is made: the cluster keeps the key it
#                  has
#   the logs       are changed in place. What was written before stays as
#                  it was written, and what is written after is under the
#                  key
#   the bucket     is changed in place. A file already in it stays as it
#                  was written until it is uploaded again
#
# So `key_arn` is chosen before the first apply, like `region`. Named
# afterwards, it has the key made here deleted while the cluster, which
# cannot change keys, is still under it: a cluster whose key is gone
# cannot be had back. And a deployment that was applied before these files
# had a key is not brought under one by applying them: the README says
# what each of the five does then, and what to do instead for the
# database.
#
# WHOEVER APPLIES THIS HAS TO BE ALLOWED TO. Making a key and its alias,
# reading it back, and handing it to the services that use it are calls to
# KMS, and the README lists them beside the rest of what an apply needs.
# The policy below lets nobody do them: it lets IAM say who may.
#
# It was applied to AWS once, on 10 December 2026, in us-east-1, by a
# deployment under its own key from its first apply, and the policy let
# each service in: the apply finished, AWS said the database, its
# password, the cluster, the registry and the log groups were under the
# key, and the logs were written. Past that, what holds it is
# `terraform test`, which shows what a plan asks for and not that AWS
# agrees. The policy is written from AWS's pages for each service, and
# narrower than the examples on them. If it is too narrow somewhere, an
# apply stops at the thing that could not use the key, with an error that
# names KMS
# (`AccessDenied`, or `KMSKeyNotAccessibleFault` from RDS), and the
# statement to widen is the one whose comment names that thing.

locals {
  # The key everything here is encrypted with, by its full name: the one
  # made below, or the one that was named. By its full name everywhere,
  # and never by its id or an alias: the database reports the full name
  # back, and a plan that compared it with anything shorter would find a
  # different key and a database to replace.
  key_arn = var.key_arn != "" ? var.key_arn : one(aws_kms_key.this[*].arn)

  # The services that use the key for whoever asked them to, and so are
  # named in its policy by the name KMS knows each by. The name ends the
  # same way in every AWS, GovCloud included: KMS's page says so.
  # https://docs.aws.amazon.com/kms/latest/developerguide/conditions-kms.html#conditions-kms-via-service
  # CloudWatch Logs is not in that page's list. Its name is from its own
  # page (below), which writes it the same way.
  #
  # The cluster is not among them. EKS is not in that page's list, and it
  # reaches the key another way (below).
  key_services = [
    for service in ["rds", "ecr", "s3", "logs", "secretsmanager"] : "${service}.${var.region}.amazonaws.com"
  ]

  # The log groups logs.tf makes, each by the name CloudWatch Logs encrypts
  # under: it says which group it is working for every time it uses the
  # key, and the policy holds it to these. They are spelled out a second
  # time here, and not read off the groups, because a group is made with
  # the key and the key's policy would then be waiting for the group.
  # `terraform test` holds the two lists to each other.
  key_log_groups = [
    for group in concat(
      ["/aws/eks/${var.name}/cluster", "/aws/vpc-flow-log/${var.name}"],
      [for kind in local.database_logs : "/aws/rds/instance/${var.name}/${kind}"],
      [for kind in local.container_logs : "/aws/containerinsights/${var.name}/${kind}"],
    ) :
    "arn:${data.aws_partition.current.partition}:logs:${var.region}:${data.aws_caller_identity.current.account_id}:log-group:${group}"
  ]
}

resource "aws_kms_key" "this" {
  count = var.key_arn == "" ? 1 : 0

  description = "What ${var.name} keeps is encrypted with this: its database, its cluster, its images and its logs"

  # New key material every year, which is KMS's own period, by KMS itself.
  # What was encrypted before is still read: KMS keeps the older material
  # and knows which was used. Nothing is encrypted again by this, and
  # nothing that names the key changes. KMS does not do it unless asked.
  enable_key_rotation = true

  # The wait before it is deleted (above). Read when the key is destroyed,
  # from what was last applied: a destroy that follows an apply with
  # `disposable = true` waits the seven days.
  deletion_window_in_days = var.disposable ? 7 : 30

  # Who may do what with it. A key's policy is the first word on that, not
  # the last: nobody in the account can use a key on IAM's say-so unless
  # the key's own policy hands that decision to IAM, and what a policy
  # leaves out nobody can do at all. AWS's default hands IAM everything
  # (`kms:*`). This hands over less, in three statements.
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Running the key, by whoever in this account IAM allows: reading
        # it and its policy, its rotation, its tags and aliases, turning it
        # off, asking for it to be deleted, and handing it to a service.
        # The list is the one AWS's console writes for a key's
        # administrators, and `kms:RetireGrant` with it, which ECR asks of
        # whoever deletes a repository. It is what Terraform itself calls,
        # and without it the key could not be changed or deleted by
        # anybody, the account's owner included.
        #
        # What is not in it is using the key: encrypting and decrypting.
        # A role allowed to decrypt with every key in the account, which is
        # a common thing for a role to be allowed, cannot with this one.
        #
        # Handing the key to a service (`kms:CreateGrant`, in
        # `kms:Create*`) is how the database, the registry and the cluster
        # come to use it: each is made by somebody who is allowed that, and
        # keeps a grant of its own for as long as it lives. It could be
        # held to grants made by a service on the caller's behalf
        # (`kms:GrantIsForAWSResource`), and is not, because AWS says that
        # condition is not supported when a cluster is made:
        # https://docs.aws.amazon.com/eks/latest/userguide/enable-kms.html
        # So whoever IAM lets run the key can give its use to themselves,
        # as they can by rewriting this policy. The statement keeps out the
        # many who may use keys, not the few who may run them.
        Sid       = "RunByWhoeverTheAccountAllows"
        Effect    = "Allow"
        Principal = { AWS = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action = [
          "kms:Create*",
          "kms:Describe*",
          "kms:Enable*",
          "kms:List*",
          "kms:Put*",
          "kms:Update*",
          "kms:Revoke*",
          "kms:Disable*",
          "kms:Get*",
          "kms:Delete*",
          "kms:TagResource",
          "kms:UntagResource",
          "kms:ScheduleKeyDeletion",
          "kms:CancelKeyDeletion",
          "kms:RotateKeyOnDemand",
          "kms:RetireGrant",
        ]
        Resource = "*"
      },
      {
        # Using the key, by whoever in this account IAM allows, and only
        # through a service that keeps this deployment's data. Nobody is
        # let use it by calling KMS themselves. Through S3 it is whoever
        # applies this, uploading the authorities' files, and the load
        # balancer reading them as that same person (door.tf). Through
        # CloudWatch Logs it is whoever writes to or reads the groups
        # (logs.tf). RDS's and ECR's pages ask whoever makes a database or
        # a repository for a grant and no more. The keys AWS holds for
        # those two can be used through them as well, so this one can,
        # rather than have an apply find what the pages left out.
        #
        # Through Secrets Manager it is two. Whoever applies this, when RDS
        # makes the secret the database's password is kept in on their
        # behalf: RDS's page asks them for `kms:Decrypt` and
        # `kms:GenerateDataKey`, and for a grant, which is in the statement
        # above.
        # https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html
        # And the role the pods read the password as, which IAM allows
        # `kms:Decrypt` and nothing more (password.tf). What changes the
        # password each week is RDS, and how it comes by the key then is
        # not on that page: by the grant, as this is written. If it is
        # not, the secret says so, as a status of `impaired`, which is a
        # password that can still be read and is no longer changed.
        Sid       = "UsedThroughWhatKeepsTheData"
        Effect    = "Allow"
        Principal = { AWS = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
        ]
        Resource = "*"
        Condition = {
          StringEquals = { "kms:ViaService" = local.key_services }
        }
      },
      {
        # CloudWatch Logs itself, which encrypts what is written to a group
        # and decrypts what is read from it as a service and not as
        # anybody in the account. It is the statement AWS's page gives,
        # held to the groups this deployment has and no other group in the
        # account:
        # https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/encrypt-log-data-kms.html
        # The service is named with its region, as that page has it, in
        # GovCloud as anywhere. A group cannot be made with the key until
        # this is in the key's policy, which is why the policy is written
        # on the key and not as a resource of its own that a group might
        # be made before.
        #
        # That page now also asks the key of whoever calls CloudWatch
        # Logs to write to a group or to read one. The next statement is
        # for them.
        Sid       = "UsedByCloudWatchLogsForTheseGroups"
        Effect    = "Allow"
        Principal = { Service = "logs.${var.region}.amazonaws.com" }
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
          "kms:Describe*",
        ]
        Resource = "*"
        Condition = {
          ArnEquals = { "kms:EncryptionContext:aws:logs:arn" = local.key_log_groups }
        }
      },
      {
        # Whoever in this account writes to those groups or reads them,
        # through CloudWatch Logs and for those groups alone. AWS's page
        # asks the key of each of them, and two of the four writers are
        # not this configuration's to give it to: the cluster's log and
        # the database's are written by roles AWS keeps in the account for
        # its own services, whose permissions nothing here can add to.
        # (The other two are the roles logs.tf makes for the network's log
        # and for the containers', which are given it there as well.)
        # Whether AWS's two are refused without this has not been seen, and
        # it is not left to be found out: a log that is refused the key
        # stops no apply and fails nothing. It is a group that stays empty, and the first anybody
        # knows of it is the day the record is wanted.
        #
        # It is the shape of the policy on the keys AWS holds for an
        # account: anybody at all, held to this account
        # (`kms:CallerAccount`) and to one service (`kms:ViaService`),
        # and here to these groups besides. So who reads a group is
        # decided where it was before there was a key, by who IAM lets
        # read the group. The key is not a second lock on the logs, and
        # logs.tf says what would be one.
        Sid       = "UsedByWhoeverWritesOrReadsTheseGroups"
        Effect    = "Allow"
        Principal = { AWS = "*" }
        Action = [
          "kms:Encrypt",
          "kms:Decrypt",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "kms:CallerAccount" = data.aws_caller_identity.current.account_id
            "kms:ViaService"    = "logs.${var.region}.amazonaws.com"
          }
          ArnEquals = { "kms:EncryptionContext:aws:logs:arn" = local.key_log_groups }
        }
      },
    ]
  })
}

# A name for it, so that it can be found in the console and in CloudTrail
# by what it is for. Nothing here uses the key by this name (above).
resource "aws_kms_alias" "this" {
  count = var.key_arn == "" ? 1 : 0

  name          = "alias/${var.name}"
  target_key_id = aws_kms_key.this[0].key_id
}

# What is not under the key, and why:
#
#   - The load balancer's logs (logs.tf). A load balancer writes them only
#     to a bucket encrypted with keys S3 holds.
#   - The machines' own disks. Auto Mode makes them, and puts them under a
#     key of the account's only for a NodeClass that names one
#     (`ephemeralStorage.kmsKeyID`). A NodeClass is an object in the
#     cluster, which Terraform does not reach into (kubernetes.tf), and
#     the built-in one this cluster uses names none. The service keeps
#     nothing on a machine's disk: its data is in the database.
#   - Terraform's state (versions.tf), which is wherever it was put.
#   - The database's performance data. Performance Insights is not turned
#     on. Turned on, it takes a key of its own argument
#     (`performance_insights_kms_key_id`), and this is the one to give it.
