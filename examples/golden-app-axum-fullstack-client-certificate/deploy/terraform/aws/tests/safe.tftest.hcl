# What can be said of this configuration without an AWS account. `terraform
# test` runs it against providers that make nothing and return made-up
# values, so these hold the decisions that are easy to lose in an edit and
# costly to lose in production. They do not show that AWS accepts any of it:
# only an apply does.

mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names = ["us-east-1a", "us-east-1b", "us-east-1c"]
    }
  }

  # The commercial regions, unless a run says otherwise. Left to be made up
  # it would be a random word, which is no AWS at all.
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  # The account, for the two places that say whose logs are meant.
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }

  # A flow log checks that where it is told to write has the form of a name.
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:us-east-1:123456789012:log-group:made-up"
    }
  }

  # The database checks that the key it is given has the form of a name,
  # and so does everything else that is handed one.
  mock_resource "aws_kms_key" {
    defaults = {
      arn = "arn:aws:kms:us-east-1:123456789012:key/made-up"
    }
  }

  # The secret RDS makes for the database's password, which is all a plan
  # knows of the password: a made-up database would have none, and nothing
  # could then be said of who may read it.
  mock_resource "aws_db_instance" {
    defaults = {
      master_user_secret = [
        {
          kms_key_id    = "arn:aws:kms:us-east-1:123456789012:key/made-up"
          secret_arn    = "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!db-made-up"
          secret_status = "active"
        },
      ]
    }
  }

  # A made-up value is a random word, and the cluster checks that what it is
  # given for a role has the form of one.
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::123456789012:role/made-up"
    }
  }

  # The same for what the way in is made of: a listener checks the form of
  # each name it is handed.
  mock_resource "aws_lb" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:loadbalancer/app/made-up/0123456789abcdef"
    }
  }

  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/made-up/0123456789abcdef"
    }
  }

  mock_resource "aws_lb_trust_store" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-1:123456789012:truststore/made-up/0123456789abcdef"
    }
  }

  # And what AWS answers a request for a certificate with: the one record
  # that proves the name is the asker's.
  mock_resource "aws_acm_certificate" {
    defaults = {
      arn = "arn:aws:acm:us-east-1:123456789012:certificate/made-up"
      domain_validation_options = [
        {
          domain_name           = "app.example.com"
          resource_record_name  = "_made-up.app.example.com."
          resource_record_type  = "CNAME"
          resource_record_value = "_made-up.acm-validations.aws."
        },
      ]
    }
  }

  mock_resource "aws_acm_certificate_validation" {
    defaults = {
      certificate_arn = "arn:aws:acm:us-east-1:123456789012:certificate/made-up"
    }
  }
}

mock_provider "http" {
  mock_data "http" {
    defaults = {
      status_code   = 200
      response_body = "-----BEGIN CERTIFICATE-----\nnot a certificate\n-----END CERTIFICATE-----\n"
    }
  }
}

mock_provider "local" {}

# What every run below is told unless it says otherwise. The first two have
# no default, so there is no run without them: that a deployment cannot be
# planned until somebody has said where it is and who may reach its cluster
# is the point of their having none. The ranges are ones set aside for
# examples, so that a run that lost its own would not pass on `0.0.0.0/0`.
#
# The third is asked for only with a way in. It is here so that each run
# that makes one is about what its name says, and the one that leaves it
# out is the one that says so.
variables {
  region            = "us-east-1"
  api_access_cidrs  = ["203.0.113.0/24"]
  door_access_cidrs = ["198.51.100.0/24"]
}

run "as_created" {
  command = apply

  assert {
    condition     = aws_db_instance.this.publicly_accessible == false
    error_message = "The database has an address the internet can reach."
  }

  assert {
    condition     = aws_db_instance.this.storage_encrypted
    error_message = "The database's disk is not encrypted."
  }

  assert {
    condition     = aws_db_instance.this.deletion_protection && !aws_db_instance.this.skip_final_snapshot
    error_message = "The database can be deleted, or deleted without a last snapshot, by a deployment nobody called disposable."
  }

  assert {
    condition     = aws_db_instance.this.backup_retention_period > 0
    error_message = "The database keeps no backups."
  }

  assert {
    condition = {
      for parameter in aws_db_parameter_group.this.parameter : parameter.name => parameter.value
      if !startswith(parameter.name, "log_") && !startswith(parameter.name, "pgaudit.") && parameter.name != "shared_preload_libraries"
      } == {
      "rds.force_ssl"            = "1"
      "ssl_min_protocol_version" = "TLSv1.3"
      "ssl_groups"               = "X25519MLKEM768"
    }
    error_message = "The database accepts something other than TLS 1.3 with the post-quantum key exchange alone."
  }

  # ---- The database's password (database.tf, password.tf)
  #
  # AWS makes it, keeps it and changes it, and Terraform is told nothing but
  # which secret it is in. Said the old way, with a password of Terraform's
  # own making, it is in the state in the clear and nothing ever changes it.

  assert {
    condition     = aws_db_instance.this.manage_master_user_password == true && aws_db_instance.this.password == null
    error_message = "The database's password is not AWS's to keep and to change, or Terraform is handed one of its own, which its state then holds."
  }

  assert {
    condition     = aws_db_instance.this.master_user_secret_kms_key_id == aws_kms_key.this[0].arn
    error_message = "The secret the database's password is kept in is under the key AWS holds for Secrets Manager, and not the project's."
  }

  # Nothing Terraform says holds a password: the address has a user and no
  # password, and what is said of the secret is its name.
  assert {
    condition     = startswith(output.database_address, "postgres://app@") && !can(regex("^postgres://[^@/]*:", output.database_address)) && !strcontains(output.database_address, "password")
    error_message = "The address the service is given has a password in it, or signs in as somebody other than the database's one user."
  }

  assert {
    condition     = output.database_secret == "arn:aws:secretsmanager:us-east-1:123456789012:secret:rds!db-made-up" && output.database_secret == aws_db_instance.this.master_user_secret[0].secret_arn
    error_message = "Whoever applied is not told which secret holds the database's password, by its name."
  }

  # What mounts the secret in a pod is installed, and is told to keep the
  # file up to date: left at the driver's own default it reads the secret
  # once, and a pod holds the first password for as long as it lives.
  assert {
    condition     = aws_eks_addon.secrets_store.addon_name == "aws-secrets-store-csi-driver-provider" && aws_eks_addon.secrets_store.cluster_name == aws_eks_cluster.this.name
    error_message = "What mounts the database's password in a pod is not installed in the cluster, or is something other than AWS's add-on for it."
  }

  assert {
    condition     = jsonencode(jsondecode(aws_eks_addon.secrets_store.configuration_values)) == jsonencode({ "secrets-store-csi-driver" = { enableSecretRotation = true, rotationPollInterval = "60s" } })
    error_message = "The file a pod reads the password from is not brought up to date when the password changes, or not once a minute, or the add-on is told something else besides."
  }

  # Who may take up the role that reads the secret: EKS Pod Identity, for a
  # pod of this cluster that runs as the one service account in the
  # project's namespace.
  assert {
    condition = jsonencode(jsondecode(aws_iam_role.password.assume_role_policy).Statement) == jsonencode([{
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { StringEquals = { "aws:RequestTag/eks-cluster-arn" = "arn:aws:eks:us-east-1:123456789012:cluster/golden-app-axum-fullstack-client-certificat", "aws:RequestTag/kubernetes-namespace" = "golden-app-axum-fullstack-client-certificat", "aws:RequestTag/kubernetes-service-account" = "golden-app-axum-fullstack-client-certificat-database" } }
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
    }])
    error_message = "The role that reads the database's password can be taken up by something other than EKS Pod Identity, or for a pod that does not run as the project's one service account for it."
  }

  assert {
    condition     = aws_eks_pod_identity_association.password.cluster_name == aws_eks_cluster.this.name && aws_eks_pod_identity_association.password.namespace == "golden-app-axum-fullstack-client-certificat" && aws_eks_pod_identity_association.password.service_account == "golden-app-axum-fullstack-client-certificat-database" && aws_eks_pod_identity_association.password.role_arn == aws_iam_role.password.arn
    error_message = "The role that reads the database's password is not tied to the service account the overlay has the server and the migration run as, in the project's namespace, in this cluster."
  }

  # And what that role may do: read the one secret, and decrypt with the
  # project's key through Secrets Manager. Nothing is named by a `*`.
  assert {
    condition = jsonencode(jsondecode(aws_iam_role_policy.password.policy).Statement) == jsonencode([
      {
        Action   = ["secretsmanager:GetSecretValue", "secretsmanager:DescribeSecret"]
        Effect   = "Allow"
        Resource = aws_db_instance.this.master_user_secret[0].secret_arn
      },
      {
        Action    = ["kms:Decrypt"]
        Condition = { StringEquals = { "kms:ViaService" = "secretsmanager.us-east-1.amazonaws.com" } }
        Effect    = "Allow"
        Resource  = aws_kms_key.this[0].arn
      },
    ]) && aws_iam_role_policy.password.role == aws_iam_role.password.name
    error_message = "The role the pods read the database's password as may read another secret, or do more with this one than read it, or use the project's key otherwise than through Secrets Manager."
  }

  # ---- What is recorded (logs.tf)

  assert {
    condition = {
      for parameter in aws_db_parameter_group.this.parameter : parameter.name => parameter.value
      if startswith(parameter.name, "log_")
      } == {
      "log_connections"    = "receipt,authentication,authorization"
      "log_disconnections" = "1"
    }
    error_message = "The database does not write down who connected to it, as whom, and when they left."
  }

  # What was done, as well as who came: pgAudit is loaded, beside what RDS
  # loads when it is told nothing, and records changes of the database's
  # shape and of who may do what. Nothing records the values statements
  # were sent with (database.tf says why).
  assert {
    condition = {
      for parameter in aws_db_parameter_group.this.parameter : parameter.name => parameter.value
      if startswith(parameter.name, "pgaudit.") || parameter.name == "shared_preload_libraries"
      } == {
      "shared_preload_libraries" = "pg_stat_statements,pgaudit"
      "pgaudit.log"              = "ddl,role"
    }
    error_message = "The database does not load pgAudit, or no longer loads pg_stat_statements, or records something other than changes of its shape and its roles, or the values statements were sent with."
  }

  # Read once, when PostgreSQL starts: RDS refuses it any other way.
  assert {
    condition     = one([for parameter in aws_db_parameter_group.this.parameter : parameter.apply_method if parameter.name == "shared_preload_libraries"]) == "pending-reboot"
    error_message = "shared_preload_libraries is not applied at the next reboot, which is the one way RDS takes it."
  }

  assert {
    condition     = contains(aws_db_instance.this.enabled_cloudwatch_logs_exports, "postgresql") && toset([for group in aws_cloudwatch_log_group.database : group.name]) == toset([for kind in aws_db_instance.this.enabled_cloudwatch_logs_exports : "/aws/rds/instance/${aws_db_instance.this.identifier}/${kind}"])
    error_message = "The database's log stays on its own disk, or goes to a group that was not made here and so keeps everything for ever."
  }

  assert {
    condition     = toset(aws_eks_cluster.this.enabled_cluster_log_types) == toset(["api", "audit", "authenticator", "controllerManager", "scheduler"])
    error_message = "The cluster does not write down what it was asked and by whom: its audit log, or another of its control plane's, is off."
  }

  assert {
    condition     = aws_cloudwatch_log_group.cluster.name == "/aws/eks/${aws_eks_cluster.this.name}/cluster"
    error_message = "The group made for the cluster's logs is not the one EKS writes to, so EKS makes its own, which keeps everything for ever."
  }

  assert {
    condition     = aws_flow_log.network.vpc_id == aws_vpc.this.id && aws_flow_log.network.traffic_type == "ALL" && aws_flow_log.network.log_destination == aws_cloudwatch_log_group.network.arn
    error_message = "The network's connections are not all written down: the refused are left out, or the accepted, or there is no flow log on the VPC."
  }

  assert {
    condition     = jsondecode(aws_iam_role.flow_logs.assume_role_policy).Statement[0].Principal.Service == "vpc-flow-logs.amazonaws.com" && jsondecode(aws_iam_role.flow_logs.assume_role_policy).Statement[0].Condition.StringEquals["aws:SourceAccount"] == "123456789012"
    error_message = "The role the flow log writes as can be taken up by something other than this account's own flow logs."
  }

  assert {
    condition     = jsondecode(aws_iam_role_policy.flow_logs.policy).Statement[0].Resource == "${aws_cloudwatch_log_group.network.arn}:*" && !contains(flatten([for statement in jsondecode(aws_iam_role_policy.flow_logs.policy).Statement : statement.Action]), "logs:CreateLogGroup")
    error_message = "The role the flow log writes as may write to groups other than its own, or make new ones."
  }

  # ---- What the containers print (logs.tf)
  #
  # The service's record of who changed what is on its output, and lasts as
  # long as its pod unless something carries it out. The add-on does, to
  # three groups whose names are its chart's: made here first, or Fluent Bit
  # makes its own, unencrypted and kept for ever.

  assert {
    condition     = toset([for group in aws_cloudwatch_log_group.containers : group.name]) == toset(["/aws/containerinsights/golden-app-axum-fullstack-client-certificat/application", "/aws/containerinsights/golden-app-axum-fullstack-client-certificat/dataplane", "/aws/containerinsights/golden-app-axum-fullstack-client-certificat/host"])
    error_message = "The groups made for the containers' output are not the ones the add-on's Fluent Bit writes to, so it makes its own, which are unencrypted and keep everything for ever."
  }

  assert {
    condition     = aws_eks_addon.container_logs.addon_name == "amazon-cloudwatch-observability" && aws_eks_addon.container_logs.cluster_name == aws_eks_cluster.this.name
    error_message = "Nothing carries the containers' output out of the cluster: AWS's CloudWatch Observability add-on is not installed in it."
  }

  # The container logs on, and every kind of monitoring the add-on does
  # unless told off: this asked for a record, and the role is not let do
  # more than write one.
  assert {
    condition     = jsonencode(jsondecode(aws_eks_addon.container_logs.configuration_values)) == jsonencode({ applicationSignals = { enabled = false }, containerInsights = { enabled = false }, containerLogs = { enabled = true }, otelContainerInsights = { enabled = false }, otelPrometheusMonitor = { enabled = false }, otlp = { enabled = false } })
    error_message = "The add-on is not told to send the containers' logs, or is left to collect metrics, instrument applications, take telemetry from any pod or scrape targets as well, or is told something else besides."
  }

  assert {
    condition     = one(aws_eks_addon.container_logs.pod_identity_association).service_account == "cloudwatch-agent" && one(aws_eks_addon.container_logs.pod_identity_association).role_arn == aws_iam_role.container_logs.arn
    error_message = "The add-on's Fluent Bit is not given the role it writes as, by the service account the chart runs it as."
  }

  # Who may take up that role: EKS Pod Identity, for a pod of this cluster
  # that runs as the agent's service account in the add-on's namespace.
  assert {
    condition = jsonencode(jsondecode(aws_iam_role.container_logs.assume_role_policy).Statement) == jsonencode([{
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Condition = { StringEquals = { "aws:RequestTag/eks-cluster-arn" = "arn:aws:eks:us-east-1:123456789012:cluster/golden-app-axum-fullstack-client-certificat", "aws:RequestTag/kubernetes-namespace" = "amazon-cloudwatch", "aws:RequestTag/kubernetes-service-account" = "cloudwatch-agent" } }
      Effect    = "Allow"
      Principal = { Service = "pods.eks.amazonaws.com" }
    }])
    error_message = "The role the containers' logs are written as can be taken up by something other than EKS Pod Identity, or for a pod other than the add-on's, in this cluster."
  }

  # And what it may do: write lines to the three groups, and use the
  # project's key through CloudWatch Logs. It may not make a group, so a
  # group it finds missing stays missing rather than coming back
  # unencrypted, and may not change how long any is kept.
  assert {
    condition = jsonencode(jsondecode(aws_iam_role_policy.container_logs.policy).Statement) == jsonencode([
      {
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Effect   = "Allow"
        Resource = [for kind in ["application", "dataplane", "host"] : "${aws_cloudwatch_log_group.containers[kind].arn}:*"]
      },
      {
        Action    = ["kms:Encrypt", "kms:Decrypt", "kms:ReEncrypt*", "kms:GenerateDataKey*", "kms:Describe*"]
        Condition = { StringEquals = { "kms:ViaService" = "logs.us-east-1.amazonaws.com" } }
        Effect    = "Allow"
        Resource  = aws_kms_key.this[0].arn
      },
    ]) && aws_iam_role_policy.container_logs.role == aws_iam_role.container_logs.name
    error_message = "The role the containers' logs are written as may write to groups other than the three, make a group, change how long one is kept, or use the project's key otherwise than through CloudWatch Logs."
  }

  assert {
    condition = alltrue([
      for group in concat([aws_cloudwatch_log_group.cluster, aws_cloudwatch_log_group.network], values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) :
      group.retention_in_days == 365 && group.skip_destroy
    ])
    error_message = "A log is kept for something other than the year that was asked for, or is deleted with a deployment nobody called disposable."
  }

  # ---- What it is all encrypted with (keys.tf)
  #
  # A key of the account's own is made unless one is named, and each thing
  # that keeps data is under it by the key's full name. Left out of any one
  # of these, that thing is still encrypted, with a key AWS holds, and
  # nothing about the deployment says so.

  assert {
    condition     = length(aws_kms_key.this) == 1 && aws_kms_key.this[0].enable_key_rotation
    error_message = "No key is made for a deployment that named none, or the key's material is never replaced."
  }

  assert {
    condition     = aws_kms_key.this[0].deletion_window_in_days == 30
    error_message = "The key of a deployment nobody called disposable is deleted sooner than the longest KMS waits, and what was encrypted with it has that much less time to be had back."
  }

  assert {
    condition     = aws_kms_alias.this[0].name == "alias/${aws_db_instance.this.identifier}" && aws_kms_alias.this[0].target_key_id == aws_kms_key.this[0].key_id
    error_message = "The key cannot be found by the deployment's name."
  }

  assert {
    condition     = aws_db_instance.this.kms_key_id == aws_kms_key.this[0].arn
    error_message = "The database's disk, its backups and its snapshots are under the key AWS holds for the account, and not the project's."
  }

  assert {
    condition     = try(one(one(aws_eks_cluster.this.encryption_config).provider).key_arn, "") == aws_kms_key.this[0].arn && try(one(aws_eks_cluster.this.encryption_config).resources, toset([])) == toset(["secrets"])
    error_message = "What the cluster's API stores, its Secrets among it, is under a key AWS owns, and not the project's."
  }

  assert {
    condition = alltrue([
      for group in concat([aws_cloudwatch_log_group.cluster, aws_cloudwatch_log_group.network], values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) :
      group.kms_key_id == aws_kms_key.this[0].arn
    ])
    error_message = "A log group is not under the project's key."
  }

  assert {
    condition     = try(one(aws_ecr_repository.this.encryption_configuration).encryption_type, "") == "KMS" && try(one(aws_ecr_repository.this.encryption_configuration).kms_key, "") == aws_kms_key.this[0].arn
    error_message = "The images are under keys S3 holds, or under the key AWS holds for the account, and not the project's."
  }

  assert {
    condition     = output.key == aws_kms_key.this[0].arn
    error_message = "Whoever applied is not told which key it is all under."
  }

  # The policy: four statements, each of them letting somebody in. No
  # statement is everything (`kms:*`), which is AWS's default and what
  # this policy is written to be less than: a `*` only ever ends a name
  # (`kms:Describe*`), so that none stands for half of what KMS can do.
  # And nobody is let in from outside the account.
  assert {
    condition     = [for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement.Sid] == ["RunByWhoeverTheAccountAllows", "UsedThroughWhatKeepsTheData", "UsedByCloudWatchLogsForTheseGroups", "UsedByWhoeverWritesOrReadsTheseGroups"] && alltrue([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement.Effect == "Allow" && statement.Resource == "*" && alltrue([for action in statement.Action : can(regex("^kms:[A-Za-z]+\\*?$", action))])])
    error_message = "The key's policy has a statement nobody here wrote, or one that lets everything be done with the key."
  }

  assert {
    condition     = jsonencode([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement.Principal]) == jsonencode([{ AWS = "arn:aws:iam::123456789012:root" }, { AWS = "arn:aws:iam::123456789012:root" }, { Service = "logs.us-east-1.amazonaws.com" }, { AWS = "*" }])
    error_message = "The key's policy lets in somebody other than this account, as IAM allows, CloudWatch Logs in this region, and whoever its last statement's conditions leave."
  }

  # The statement that has no condition is for running the key and names
  # none of the actions that encrypt or decrypt. That is all this holds.
  # It does not hold that whoever runs the key cannot use it: handing the
  # key to a service is among what running it is (`kms:Create*`, which a
  # cluster cannot be made without), and they can hand it to themselves.
  # keys.tf and the README say so.
  assert {
    condition = alltrue([
      for action in one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "RunByWhoeverTheAccountAllows"]).Action :
      !can(regex("^kms:(Encrypt|Decrypt|ReEncrypt|GenerateDataKey)", action))
    ]) && !can(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "RunByWhoeverTheAccountAllows"]).Condition)
    error_message = "The statement for running the key also lets it be encrypted and decrypted with, or has a condition somebody added."
  }

  # And whoever may use it may only through a service that keeps this
  # deployment's data.
  assert {
    condition     = jsonencode(try(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedThroughWhatKeepsTheData"]).Condition, null)) == jsonencode({ StringEquals = { "kms:ViaService" = ["rds.us-east-1.amazonaws.com", "ecr.us-east-1.amazonaws.com", "s3.us-east-1.amazonaws.com", "logs.us-east-1.amazonaws.com", "secretsmanager.us-east-1.amazonaws.com"] } })
    error_message = "The key can be used by somebody in the account otherwise than through RDS, ECR, S3, CloudWatch Logs or Secrets Manager in this region, or not through one of them."
  }

  # CloudWatch Logs is held to the groups made here, and the list in the
  # policy is the list of those groups: it is written out twice (keys.tf
  # says why), and a group in one and not the other either cannot be made
  # or lets the service use the key for a group that is not there.
  assert {
    condition = toset(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedByCloudWatchLogsForTheseGroups"]).Condition.ArnEquals["kms:EncryptionContext:aws:logs:arn"]) == toset([
      for group in concat([aws_cloudwatch_log_group.cluster, aws_cloudwatch_log_group.network], values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) :
      "arn:aws:logs:us-east-1:123456789012:log-group:${group.name}"
    ])
    error_message = "CloudWatch Logs may use the key for a group other than the ones made here, or not for one of them."
  }

  # The last statement names anybody at all, and its three conditions are
  # everything that makes that nobody else: this account, through
  # CloudWatch Logs in this region, for the same groups.
  assert {
    condition     = jsonencode(try(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedByWhoeverWritesOrReadsTheseGroups"]).Condition.StringEquals, null)) == jsonencode({ "kms:CallerAccount" = "123456789012", "kms:ViaService" = "logs.us-east-1.amazonaws.com" }) && toset(try(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedByWhoeverWritesOrReadsTheseGroups"]).Condition.ArnEquals["kms:EncryptionContext:aws:logs:arn"], [])) == toset(one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedByCloudWatchLogsForTheseGroups"]).Condition.ArnEquals["kms:EncryptionContext:aws:logs:arn"]) && alltrue([for action in one([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement if statement.Sid == "UsedByWhoeverWritesOrReadsTheseGroups"]).Action : can(regex("^kms:(Encrypt|Decrypt|ReEncrypt\\*|GenerateDataKey\\*)$", action))])
    error_message = "The statement that lets in whoever writes to the log groups or reads them is not held to this account, to CloudWatch Logs in this region and to these groups, or lets more be done than encrypting and decrypting."
  }

  # The role the flow log writes as is given the key through CloudWatch
  # Logs and no other way.
  assert {
    condition     = [for statement in jsondecode(aws_iam_role_policy.flow_logs.policy).Statement : try(statement.Condition.StringEquals["kms:ViaService"], "") if statement.Resource == aws_kms_key.this[0].arn] == ["logs.us-east-1.amazonaws.com"] && alltrue([for statement in jsondecode(aws_iam_role_policy.flow_logs.policy).Statement : statement.Resource == aws_kms_key.this[0].arn if anytrue([for action in statement.Action : startswith(action, "kms:")])])
    error_message = "The role the flow log writes as may use the project's key otherwise than through CloudWatch Logs, or may use another key."
  }

  # ---- Who may reach the cluster

  assert {
    condition     = toset(aws_eks_cluster.this.vpc_config[0].public_access_cidrs) == toset(["203.0.113.0/24"])
    error_message = "The cluster's API server is open to addresses other than the ones that were named."
  }

  assert {
    condition     = aws_vpc_security_group_ingress_rule.database_from_cluster.cidr_ipv4 == null && aws_vpc_security_group_ingress_rule.database_from_cluster.cidr_ipv6 == null
    error_message = "The database is open to a range of addresses, not to the cluster's security group alone."
  }

  assert {
    condition     = toset(aws_eks_cluster.this.vpc_config[0].subnet_ids) == toset(aws_subnet.private[*].id)
    error_message = "The cluster's machines are not all in the private subnets."
  }

  # Found by the first apply: without it the cluster is made, and answers
  # whoever made it "Unauthorized".
  assert {
    condition     = aws_eks_cluster.this.access_config[0].bootstrap_cluster_creator_admin_permissions
    error_message = "Whoever makes the cluster is not let in to it, and then nobody is."
  }

  # Also found by the first apply. AWS reports a setting left at its own
  # default as one that waits for a restart, whatever it was told, so said
  # any other way the plan after every apply has this to change.
  assert {
    condition     = one([for parameter in aws_db_parameter_group.this.parameter : parameter.apply_method if parameter.name == "rds.force_ssl"]) == "pending-reboot"
    error_message = "rds.force_ssl is not applied the way AWS reports it, so no plan after the first would be empty."
  }

  assert {
    condition     = alltrue([for subnet in aws_subnet.private : !subnet.map_public_ip_on_launch])
    error_message = "A private subnet gives what is started in it a public address."
  }

  assert {
    condition     = aws_ecr_repository.this.image_tag_mutability == "IMMUTABLE" && !aws_ecr_repository.this.force_delete
    error_message = "A pushed tag can be replaced, or the registry deleted with images in it."
  }

  assert {
    condition     = endswith(output.database_address, "?sslmode=verify-full&sslrootcert=/etc/database-ca/ca.pem")
    error_message = "The URL the service is given does not have the database's certificate checked."
  }

  assert {
    condition     = local_file.overlay_facts.content == "registry=${aws_ecr_repository.this.repository_url}\nnetwork=${aws_vpc.this.cidr_block}\ndns=172.20.0.10/32\ndatabase=${output.database_address}\ndatabase_secret=${output.database_secret}\n"
    error_message = "The overlay is not told where the registry is, which addresses are the network's, which one answers the cluster's DNS, where the database is and which secret holds its password, in the form kustomize reads."
  }

  # The overlay is told which secret, and never what is in it: every line
  # it is handed is one of these five, and none of them is a password.
  assert {
    condition     = [for line in split("\n", trimspace(local_file.overlay_facts.content)) : split("=", line)[0]] == ["registry", "network", "dns", "database", "database_secret"] && !strcontains(local_file.overlay_facts.content, "password=")
    error_message = "The file the overlay is told things in, which is committed, holds something other than the five things it is told, and one of them may be a password."
  }

  # The one address the overlay lets pods ask for names at is the `.10`
  # address of the range the cluster is given, which is where AWS says a
  # cluster in Auto Mode answers them. It is worked out from that range,
  # and that range is not EKS's own choice of one, so the three cannot come
  # apart.
  assert {
    condition     = aws_eks_cluster.this.kubernetes_network_config[0].service_ipv4_cidr == "172.20.0.0/16" && strcontains(local_file.overlay_facts.content, "\ndns=${cidrhost(aws_eks_cluster.this.kubernetes_network_config[0].service_ipv4_cidr, 10)}/32\n")
    error_message = "The address the overlay is told answers DNS is not the tenth of the range the cluster gives its Services, with /32 after it."
  }
}

# ---- What has no default, and what is refused ------------------------------

run "no_range_for_the_api_server" {
  command = plan

  variables {
    api_access_cidrs = []
  }

  expect_failures = [var.api_access_cidrs]
}

run "a_word_where_a_range_belongs" {
  command = plan

  variables {
    api_access_cidrs = ["203.0.113.0/24", "anyone"]
  }

  expect_failures = [var.api_access_cidrs]
}

# One machine, or the 256 around it? It is not guessed.
run "a_range_that_does_not_start_where_it_says" {
  command = plan

  variables {
    api_access_cidrs = ["203.0.113.7/24"]
  }

  expect_failures = [var.api_access_cidrs]
}

# Open to everybody is still a thing that can be asked for. It is asked for
# by writing it.
run "every_address_written_out" {
  command = plan

  variables {
    api_access_cidrs = ["0.0.0.0/0"]
  }

  assert {
    condition     = toset(aws_eks_cluster.this.vpc_config[0].public_access_cidrs) == toset(["0.0.0.0/0"])
    error_message = "A deployment that wrote out every address was given something else."
  }
}

run "a_region_that_is_not_one" {
  command = plan

  variables {
    region = "Virginia"
  }

  expect_failures = [var.region]
}

run "a_time_cloudwatch_does_not_keep_logs_for" {
  command = plan

  variables {
    log_retention_days = 100
  }

  expect_failures = [var.log_retention_days]
}

# The same files in GovCloud, which is another AWS: its own account, its own
# names for AWS's policies, and its own place for RDS's certificates. Asked
# of the eastern region because that is the one the certificates' host is not
# named after. What this cannot show is that GovCloud has everything these
# files ask for: only an apply there does.
run "on_govcloud" {
  command = plan

  variables {
    region = "us-gov-east-1"
  }

  override_data {
    target = data.aws_partition.current
    values = {
      partition = "aws-us-gov"
    }
  }

  assert {
    condition = alltrue([
      for attachment in concat(values(aws_iam_role_policy_attachment.cluster), values(aws_iam_role_policy_attachment.node)) :
      startswith(attachment.policy_arn, "arn:aws-us-gov:iam::aws:policy/")
    ])
    error_message = "A policy of AWS's own is asked for by its name in the commercial regions, which GovCloud does not have."
  }

  assert {
    condition     = data.http.database_ca[0].url == "https://truststore.pki.us-gov-west-1.rds.amazonaws.com/us-gov-east-1/us-gov-east-1-bundle.pem"
    error_message = "The database's certificates are fetched from somewhere GovCloud's are not published."
  }

  assert {
    condition     = jsondecode(aws_iam_role.flow_logs.assume_role_policy).Statement[0].Condition.ArnLike["aws:SourceArn"] == "arn:aws-us-gov:ec2:us-gov-east-1:123456789012:vpc-flow-log/*"
    error_message = "The flow log's role trusts flow logs named the way the commercial regions name them, which GovCloud's are not."
  }

  # The key's policy names the account, a service and seven log groups, and
  # each is spelled as GovCloud spells it. The services are named with the
  # region and end as they do everywhere, which is what KMS's page says of
  # every AWS.
  assert {
    condition     = jsonencode([for statement in jsondecode(aws_kms_key.this[0].policy).Statement : statement.Principal]) == jsonencode([{ AWS = "arn:aws-us-gov:iam::123456789012:root" }, { AWS = "arn:aws-us-gov:iam::123456789012:root" }, { Service = "logs.us-gov-east-1.amazonaws.com" }, { AWS = "*" }])
    error_message = "The key's policy names the account, or CloudWatch Logs, the way the commercial regions do, and in GovCloud that is nobody."
  }

  assert {
    condition     = jsonencode(jsondecode(aws_kms_key.this[0].policy).Statement[1].Condition.StringEquals["kms:ViaService"]) == jsonencode(["rds.us-gov-east-1.amazonaws.com", "ecr.us-gov-east-1.amazonaws.com", "s3.us-gov-east-1.amazonaws.com", "logs.us-gov-east-1.amazonaws.com", "secretsmanager.us-gov-east-1.amazonaws.com"])
    error_message = "The key can be used through services in a region this deployment is not in."
  }

  # Who may take up the role that reads the database's password is a
  # service, named the same in every AWS: EKS's page writes it so.
  assert {
    condition     = jsondecode(aws_iam_role.password.assume_role_policy).Statement[0].Principal.Service == "pods.eks.amazonaws.com"
    error_message = "The role that reads the database's password trusts something other than EKS Pod Identity."
  }

  assert {
    condition     = jsondecode(aws_kms_key.this[0].policy).Statement[3].Condition.StringEquals["kms:ViaService"] == "logs.us-gov-east-1.amazonaws.com"
    error_message = "Whoever writes to the log groups is let use the key through CloudWatch Logs in a region this deployment is not in."
  }

  assert {
    condition     = toset(jsondecode(aws_kms_key.this[0].policy).Statement[2].Condition.ArnEquals["kms:EncryptionContext:aws:logs:arn"]) == toset(["arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/eks/${var.name}/cluster", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/vpc-flow-log/${var.name}", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/rds/instance/${var.name}/postgresql", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/rds/instance/${var.name}/upgrade", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/containerinsights/${var.name}/application", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/containerinsights/${var.name}/dataplane", "arn:aws-us-gov:logs:us-gov-east-1:123456789012:log-group:/aws/containerinsights/${var.name}/host"])
    error_message = "CloudWatch Logs is let use the key for log groups named the way the commercial regions name them, which GovCloud's are not."
  }

  # The role the containers' logs are written as trusts the cluster by
  # GovCloud's name for it, and uses the key through CloudWatch Logs in
  # GovCloud's region.
  assert {
    condition     = jsondecode(aws_iam_role.container_logs.assume_role_policy).Statement[0].Condition.StringEquals["aws:RequestTag/eks-cluster-arn"] == "arn:aws-us-gov:eks:us-gov-east-1:123456789012:cluster/${var.name}" && jsondecode(aws_iam_role.container_logs.assume_role_policy).Statement[0].Principal.Service == "pods.eks.amazonaws.com"
    error_message = "The role the containers' logs are written as trusts a cluster named the way the commercial regions name it, which in GovCloud is no cluster."
  }

  assert {
    condition     = jsondecode(aws_iam_role_policy.container_logs.policy).Statement[1].Condition.StringEquals["kms:ViaService"] == "logs.us-gov-east-1.amazonaws.com"
    error_message = "The role the containers' logs are written as is let use the key through CloudWatch Logs in a region this deployment is not in."
  }
}

run "in_the_commercial_regions" {
  command = plan

  assert {
    condition = alltrue([
      for attachment in concat(values(aws_iam_role_policy_attachment.cluster), values(aws_iam_role_policy_attachment.node)) :
      startswith(attachment.policy_arn, "arn:aws:iam::aws:policy/")
    ])
    error_message = "A policy of AWS's own is not asked for by its name in the commercial regions."
  }

  assert {
    condition     = data.http.database_ca[0].url == "https://truststore.pki.rds.amazonaws.com/us-east-1/us-east-1-bundle.pem"
    error_message = "The database's certificates are not fetched from where the commercial regions' are published."
  }
}

run "an_aws_this_was_not_written_for" {
  command = plan

  override_data {
    target = data.aws_partition.current
    values = {
      partition = "aws-cn"
    }
  }

  expect_failures = [data.http.database_ca]
}

# An apply that cannot reach where the bundle is published is handed it as
# a file, and then fetches nothing: not in an AWS these files know, and not
# in one they do not, which is no longer refused for want of an address.
run "the_databases_authorities_from_a_file" {
  command = plan

  variables {
    database_ca_file = "tests/authorities.pem"
  }

  override_data {
    target = data.aws_partition.current
    values = {
      partition = "aws-cn"
    }
  }

  assert {
    condition     = length(data.http.database_ca) == 0
    error_message = "The bundle is fetched although a file was handed over in its place."
  }

  assert {
    condition     = local_file.database_ca.content == file("tests/authorities.pem")
    error_message = "What the overlay is given is not the file that was named."
  }
}

# A file that is not a bundle is refused at the plan, and not found out by
# a service that cannot reach its database.
run "a_file_that_is_no_bundle" {
  command = plan

  variables {
    database_ca_file = "tests/safe.tftest.hcl"
  }

  expect_failures = [local_file.database_ca]
}

# One that was cut short on the way begins as a bundle does.
run "a_bundle_cut_short" {
  command = plan

  variables {
    database_ca_file = "tests/authorities-cut.pem"
  }

  expect_failures = [local_file.database_ca]
}

# And so does a certificate saved with its key, which would be written
# where anybody reads it.
run "a_bundle_with_a_key_in_it" {
  command = plan

  variables {
    database_ca_file = "tests/authorities-with-key.pem"
  }

  expect_failures = [local_file.database_ca]
}

run "disposable" {
  command = plan

  variables {
    disposable = true
  }

  assert {
    condition     = !aws_db_instance.this.deletion_protection && aws_db_instance.this.skip_final_snapshot && aws_ecr_repository.this.force_delete
    error_message = "A deployment called disposable cannot be destroyed in one go."
  }

  assert {
    condition     = !aws_cloudwatch_log_group.cluster.skip_destroy && !aws_cloudwatch_log_group.network.skip_destroy && alltrue([for group in concat(values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) : !group.skip_destroy])
    error_message = "A deployment called disposable leaves its log groups behind, charged for, and in the way of the next one of its name."
  }

  # A key is never deleted at once. Seven days is the least KMS waits.
  assert {
    condition     = aws_kms_key.this[0].deletion_window_in_days == 7
    error_message = "The key of a deployment called disposable waits longer to be deleted than KMS makes it."
  }
}

# ---- A key that was named (keys.tf) ----------------------------------------

# For the program whose keys are made somewhere else. None is made here,
# and everything is under the one that was named.
run "under_a_key_that_was_named" {
  command = apply

  variables {
    key_arn = "arn:aws:kms:us-east-1:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab"
  }

  assert {
    condition     = length(aws_kms_key.this) == 0 && length(aws_kms_alias.this) == 0
    error_message = "A key, or a name for one, is made for a deployment that named a key of its own."
  }

  assert {
    condition = aws_db_instance.this.kms_key_id == var.key_arn && try(one(one(aws_eks_cluster.this.encryption_config).provider).key_arn, "") == var.key_arn && try(one(aws_ecr_repository.this.encryption_configuration).kms_key, "") == var.key_arn && alltrue([
      for group in concat([aws_cloudwatch_log_group.cluster, aws_cloudwatch_log_group.network], values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) :
      group.kms_key_id == var.key_arn
    ])
    error_message = "The database, the cluster, the registry or a log group is under a key other than the one that was named."
  }

  assert {
    condition     = length([for statement in jsondecode(aws_iam_role_policy.flow_logs.policy).Statement : statement if anytrue([for action in statement.Action : startswith(action, "kms:")])]) == 1 && alltrue([for statement in jsondecode(aws_iam_role_policy.flow_logs.policy).Statement : statement.Resource == var.key_arn if anytrue([for action in statement.Action : startswith(action, "kms:")])])
    error_message = "The role the flow log writes as is given a key other than the one that was named, or none."
  }

  assert {
    condition     = [for statement in jsondecode(aws_iam_role_policy.container_logs.policy).Statement : statement.Resource if anytrue([for action in statement.Action : startswith(action, "kms:")])] == [var.key_arn]
    error_message = "The role the containers' logs are written as is given a key other than the one that was named, or none."
  }

  assert {
    condition     = output.key == var.key_arn
    error_message = "Whoever applied is told of a key other than the one they named."
  }

  # The secret the password is kept in is under the key that was named,
  # and the role that reads it is given that key and no other.
  assert {
    condition     = aws_db_instance.this.master_user_secret_kms_key_id == var.key_arn && [for statement in jsondecode(aws_iam_role_policy.password.policy).Statement : statement.Resource if anytrue([for action in statement.Action : startswith(action, "kms:")])] == [var.key_arn]
    error_message = "The secret the database's password is kept in, or the role that reads it, is under a key other than the one that was named."
  }
}

# With `fips`, what fetches the password for the pods asks Secrets Manager
# through its FIPS endpoint, and is still told to keep the file up to date.
run "the_password_under_fips" {
  command = plan

  variables {
    fips = true
  }

  assert {
    condition     = jsonencode(jsondecode(aws_eks_addon.secrets_store.configuration_values)) == jsonencode({ "secrets-store-csi-driver" = { enableSecretRotation = true, rotationPollInterval = "60s" }, useFipsEndpoint = true })
    error_message = "With `fips`, what fetches the database's password is not told to use the FIPS endpoint, or is no longer told to keep the file up to date."
  }
}

# A key encrypts only what is in its own region.
run "a_key_in_another_region" {
  command = plan

  variables {
    key_arn = "arn:aws:kms:us-west-2:123456789012:key/1234abcd-12ab-34cd-56ef-1234567890ab"
  }

  expect_failures = [var.key_arn]
}

# The database reports its key by the key's own name, so a plan would find
# an alias to be a different key, and a database to replace.
run "a_key_by_its_alias" {
  command = plan

  variables {
    key_arn = "arn:aws:kms:us-east-1:123456789012:alias/mine"
  }

  expect_failures = [var.key_arn]
}

run "a_key_by_its_id_alone" {
  command = plan

  variables {
    key_arn = "1234abcd-12ab-34cd-56ef-1234567890ab"
  }

  expect_failures = [var.key_arn]
}

run "a_key_exchange_rds_does_not_have" {
  command = plan

  variables {
    database_key_exchange = "X25519MLKEM768,MLKEM1024"
  }

  expect_failures = [var.database_key_exchange]
}

# ---- Which statements are recorded (database.tf) ----------------------------

# More, asked for by name: every change to a record as well.
run "every_write_recorded" {
  command = plan

  variables {
    database_audit = "ddl,role,write"
  }

  assert {
    condition     = one([for parameter in aws_db_parameter_group.this.parameter : parameter.value if parameter.name == "pgaudit.log"]) == "ddl,role,write"
    error_message = "A deployment that asked for every write to be recorded was given something else."
  }
}

# Nothing, which still loads the library: recording again is then a change
# that takes effect at once, with no reboot.
run "no_statement_recorded" {
  command = plan

  variables {
    database_audit = "none"
  }

  assert {
    condition     = one([for parameter in aws_db_parameter_group.this.parameter : parameter.value if parameter.name == "pgaudit.log"]) == "none" && one([for parameter in aws_db_parameter_group.this.parameter : parameter.value if parameter.name == "shared_preload_libraries"]) == "pg_stat_statements,pgaudit"
    error_message = "A deployment that asked for no statement to be recorded was given something else, or no longer loads pgAudit."
  }
}

run "a_class_pgaudit_does_not_have" {
  command = plan

  variables {
    database_audit = "ddl,everything"
  }

  expect_failures = [var.database_audit]
}

run "a_class_written_twice" {
  command = plan

  variables {
    database_audit = "ddl,role,ddl"
  }

  expect_failures = [var.database_audit]
}

run "nothing_and_something_at_once" {
  command = plan

  variables {
    database_audit = "none,ddl"
  }

  expect_failures = [var.database_audit]
}

run "a_name_aws_would_refuse" {
  command = plan

  variables {
    name = "My_API"
  }

  expect_failures = [var.name]
}

# ---- The way in (door.tf) --------------------------------------------------

run "with_no_domain" {
  command = plan

  assert {
    condition     = length(aws_lb.door) == 0 && length(aws_lb_listener.door) == 0 && length(aws_security_group.door) == 0 && length(aws_acm_certificate.door) == 0
    error_message = "Something of a way in is made for a deployment that was given no domain."
  }

  assert {
    condition     = length(local_file.door_facts) == 0 && output.url == "" && output.door_address == ""
    error_message = "The overlay is told of a way in that does not exist."
  }

  assert {
    condition     = length(aws_s3_bucket.door_logs) == 0 && output.door_logs == ""
    error_message = "A bucket is made for the logs of a load balancer that does not exist."
  }
}

# Nobody is asked who may use a way in that is not there.
run "with_no_domain_and_nobody_named" {
  command = plan

  variables {
    door_access_cidrs = []
  }

  assert {
    condition     = length(aws_lb.door) == 0
    error_message = "A way in is made for a deployment that was given no domain."
  }
}

run "a_way_in_for_nobody_in_particular" {
  command = plan

  variables {
    domain            = "app.example.com"
    zone_id           = "Z0123456789ABCDEFGHIJ"
    door_access_cidrs = []
  }

  expect_failures = [var.door_access_cidrs]
}

# The load balancer's rule takes IPv4, and is told so here and not by AWS.
run "a_way_in_from_a_range_that_is_not_one" {
  command = plan

  variables {
    domain            = "app.example.com"
    zone_id           = "Z0123456789ABCDEFGHIJ"
    door_access_cidrs = ["198.51.100.0/24", "2001:db8::/32"]
  }

  expect_failures = [var.door_access_cidrs]
}

run "with_a_domain_in_a_zone_here" {
  command = apply

  variables {
    domain  = "app.example.com"
    zone_id = "Z0123456789ABCDEFGHIJ"
  }

  assert {
    condition     = aws_lb_listener.door[0].protocol == "HTTPS" && aws_lb_listener.door[0].port == 443
    error_message = "The way in answers something other than HTTPS."
  }

  assert {
    condition     = aws_lb_listener.door[0].ssl_policy == "ELBSecurityPolicy-TLS13-1-2-Res-PQ-2025-09"
    error_message = "The way in takes an older TLS than 1.2, or does not offer the post-quantum key exchange."
  }

  assert {
    condition     = aws_lb_listener.door[0].certificate_arn == aws_acm_certificate_validation.door[0].certificate_arn
    error_message = "The listener is given a certificate before it is known to be issued."
  }

  assert {
    condition     = length(aws_lb_listener.door[0].mutual_authentication) == 0 && length(aws_lb_trust_store.door) == 0 && length(aws_s3_bucket.door_trust) == 0
    error_message = "Callers are asked for a certificate, or a trust store is made, with no authorities named."
  }

  assert {
    condition     = [for rule in aws_vpc_security_group_ingress_rule.door_https : "${rule.cidr_ipv4} ${rule.ip_protocol} ${rule.from_port}-${rule.to_port}"] == ["198.51.100.0/24 tcp 443-443"]
    error_message = "The load balancer lets in something other than HTTPS, or from somewhere other than the ranges that were named."
  }

  assert {
    condition     = aws_vpc_security_group_egress_rule.door_to_pods[0].cidr_ipv4 == null && aws_vpc_security_group_egress_rule.door_to_pods[0].referenced_security_group_id == aws_eks_cluster.this.vpc_config[0].cluster_security_group_id && aws_vpc_security_group_egress_rule.door_to_pods[0].from_port == local.door_port && aws_vpc_security_group_egress_rule.door_to_pods[0].to_port == local.door_port
    error_message = "The load balancer can reach something other than the cluster's pods on the port they answer on."
  }

  assert {
    condition     = aws_vpc_security_group_ingress_rule.pods_from_door[0].cidr_ipv4 == null && aws_vpc_security_group_ingress_rule.pods_from_door[0].referenced_security_group_id == aws_security_group.door[0].id
    error_message = "The pods are opened to a range of addresses, not to the load balancer's security group alone."
  }

  assert {
    condition     = aws_lb.door[0].drop_invalid_header_fields && aws_lb.door[0].desync_mitigation_mode == "strictest" && aws_lb.door[0].enable_deletion_protection
    error_message = "The load balancer passes on headers it should drop, or requests it should refuse, or can be deleted by a deployment nobody called disposable."
  }

  assert {
    condition     = aws_lb_target_group.door[0].target_type == "ip" && aws_lb_target_group.door[0].tags["eks:eks-cluster-name"] == aws_eks_cluster.this.name
    error_message = "The cluster cannot bind its pods to the target group: it is not of addresses, or does not carry the cluster's name."
  }

  assert {
    condition     = alltrue([for subnet in aws_subnet.public : cidrsubnet(local.door_network, 2, 0) == subnet.cidr_block || cidrsubnet(local.door_network, 2, 1) == subnet.cidr_block])
    error_message = "A public subnet is outside the range the overlay lets the load balancer in from."
  }

  assert {
    condition     = local_file.door_facts[0].content == "target_group=${aws_lb_target_group.door[0].arn}\nnetwork=10.0.128.0/22\nchecks=nothing\nsubject_header=\nissuer_header=\nissuers=\n"
    error_message = "The overlay is not told which target group and which addresses, in the form kustomize reads, or is told that certificates are checked, or of a header nothing checks."
  }

  # The group's name says what the load balancer checks, which is what makes
  # a change of that a new group (door.tf).
  assert {
    condition     = endswith(aws_lb_target_group.door[0].name, "-door")
    error_message = "The target group of a way in that checks no certificates is named as the one that does."
  }

  # ---- What is recorded of the way in (logs.tf)

  assert {
    condition     = aws_lb.door[0].access_logs[0].enabled && aws_lb.door[0].access_logs[0].bucket == aws_s3_bucket.door_logs[0].id && aws_lb.door[0].access_logs[0].prefix == "access"
    error_message = "The load balancer does not write down the requests it is sent, or writes them somewhere other than the bucket made for them."
  }

  assert {
    condition     = !aws_lb.door[0].connection_logs[0].enabled
    error_message = "Connections are logged for a load balancer that asks nobody for a certificate."
  }

  assert {
    condition     = aws_s3_bucket_public_access_block.door_logs[0].block_public_acls && aws_s3_bucket_public_access_block.door_logs[0].block_public_policy && aws_s3_bucket_public_access_block.door_logs[0].ignore_public_acls && aws_s3_bucket_public_access_block.door_logs[0].restrict_public_buckets
    error_message = "The bucket the load balancer's logs are in can be made public."
  }

  # Nobody is let in by the policy but what delivers a load balancer's logs,
  # under both of the names AWS has for it (logs.tf): the service, and the
  # account its page lists for this region.
  assert {
    condition     = jsonencode([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement.Principal if statement.Effect == "Allow"]) == jsonencode([{ Service = "logdelivery.elasticloadbalancing.amazonaws.com" }, { AWS = "arn:aws:iam::127311923021:root" }])
    error_message = "In us-east-1 the bucket the logs are in lets in something other than the log delivery service and the account AWS lists for that region, or leaves one of them out."
  }

  # And each of them only to write, to the two folders, under this account's
  # number.
  assert {
    condition = alltrue([
      for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement :
      statement.Effect == "Deny" || (
        statement.Action == "s3:PutObject" &&
        statement.Resource == ["${aws_s3_bucket.door_logs[0].arn}/access/AWSLogs/123456789012/*", "${aws_s3_bucket.door_logs[0].arn}/connections/AWSLogs/123456789012/*"]
      )
    ])
    error_message = "The policy of the bucket the logs are in lets what it lets in do more than write this account's logs to the two folders the load balancer uses."
  }

  assert {
    condition     = one([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement if statement.Effect == "Deny"]).Condition.Bool["aws:SecureTransport"] == "false" && one([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement if statement.Effect == "Deny"]).Principal == "*" && one([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement if statement.Effect == "Deny"]).Action == "s3:*"
    error_message = "The bucket the logs are in answers a request that did not come over TLS."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.door_logs[0].rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "The bucket the logs are in is not encrypted the one way a load balancer can write to."
  }

  assert {
    condition     = one(aws_s3_bucket_lifecycle_configuration.door_logs[0].rule).status == "Enabled" && one(one(aws_s3_bucket_lifecycle_configuration.door_logs[0].rule).expiration).days == 365
    error_message = "The load balancer's logs are kept for something other than the year that was asked for."
  }

  assert {
    condition     = !aws_s3_bucket.door_logs[0].force_destroy
    error_message = "The bucket the logs are in is deleted, with the logs, by a deployment nobody called disposable."
  }

  assert {
    condition     = aws_route53_record.door[0].name == "app.example.com" && output.url == "https://app.example.com"
    error_message = "The name is not pointed at the load balancer."
  }
}

# GovCloud's accounts are GovCloud's own, and are named the way GovCloud
# names things. Asked of the western region, which is where a deployment
# there usually is.
run "a_way_in_on_govcloud" {
  command = apply

  variables {
    region  = "us-gov-west-1"
    domain  = "app.example.com"
    zone_id = "Z0123456789ABCDEFGHIJ"
  }

  override_data {
    target = data.aws_partition.current
    values = {
      partition = "aws-us-gov"
    }
  }

  assert {
    condition     = jsonencode([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement.Principal if statement.Effect == "Allow"]) == jsonencode([{ Service = "logdelivery.elasticloadbalancing.amazonaws.com" }, { AWS = "arn:aws-us-gov:iam::048591011584:root" }])
    error_message = "In us-gov-west-1 the bucket the logs are in does not let in both the log delivery service and the account AWS lists for that region, named as GovCloud names it."
  }

  assert {
    condition = alltrue([
      for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement :
      statement.Effect == "Deny" || (
        statement.Action == "s3:PutObject" &&
        statement.Resource == ["${aws_s3_bucket.door_logs[0].arn}/access/AWSLogs/123456789012/*", "${aws_s3_bucket.door_logs[0].arn}/connections/AWSLogs/123456789012/*"]
      )
    ])
    error_message = "The policy of the bucket the logs are in lets what it lets in do more than write this account's logs to the two folders the load balancer uses."
  }
}

# A region AWS's page lists no account for (Zurich, opened after the list
# was closed). The page says such a region does not support the older
# policy, so the service is let in and nothing is put beside it.
run "a_way_in_where_aws_lists_no_account" {
  command = apply

  variables {
    region  = "eu-central-2"
    domain  = "app.example.com"
    zone_id = "Z0123456789ABCDEFGHIJ"
  }

  assert {
    condition     = jsonencode([for statement in jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement : statement.Principal if statement.Effect == "Allow"]) == jsonencode([{ Service = "logdelivery.elasticloadbalancing.amazonaws.com" }])
    error_message = "In a region AWS lists no account for, the bucket the logs are in lets in something other than the log delivery service alone."
  }

  assert {
    condition     = length(jsondecode(aws_s3_bucket_policy.door_logs[0].policy).Statement) == 2
    error_message = "In a region AWS lists no account for, the policy has something other than the one statement that lets the service write and the one that refuses what is not over TLS."
  }
}

# Callers with certificates, a certificate that was brought, and a name whose
# DNS is somewhere else.
run "asking_callers_for_a_certificate" {
  command = apply

  variables {
    domain                  = "app.example.com"
    certificate_arn         = "arn:aws:acm:us-east-1:123456789012:certificate/brought"
    client_ca_bundle        = "tests/authorities.pem"
    client_issuers          = ["CN=Test Authority,O=Example,C=US", " CN=Another Authority,O=Example,C=US "]
    client_revocation_lists = ["tests/revoked.pem"]
  }

  assert {
    condition     = one(aws_lb_listener.door[0].mutual_authentication).mode == "verify" && one(aws_lb_listener.door[0].mutual_authentication).trust_store_arn == aws_lb_trust_store.door[0].arn
    error_message = "A caller's certificate is not checked against the authorities that were named."
  }

  assert {
    condition     = one(aws_lb_listener.door[0].mutual_authentication).ignore_client_certificate_expiry == false
    error_message = "A certificate past its date is let in."
  }

  assert {
    condition     = [for revocation in aws_lb_trust_store_revocation.door : revocation.revocations_s3_key] == ["revoked/revoked.pem"]
    error_message = "The list of revoked certificates is not given to the trust store."
  }

  assert {
    condition     = aws_s3_bucket_public_access_block.door_trust[0].block_public_acls && aws_s3_bucket_public_access_block.door_trust[0].block_public_policy && aws_s3_bucket_public_access_block.door_trust[0].ignore_public_acls && aws_s3_bucket_public_access_block.door_trust[0].restrict_public_buckets
    error_message = "The bucket the authorities are read from can be made public."
  }

  # The two buckets are encrypted differently, on purpose: the authorities
  # under the project's key, and the load balancer's logs with keys S3
  # holds, which is the only kind a load balancer writes under (logs.tf).
  assert {
    condition     = try(one(one(aws_s3_bucket_server_side_encryption_configuration.door_trust[0].rule).apply_server_side_encryption_by_default).sse_algorithm, "") == "aws:kms" && try(one(one(aws_s3_bucket_server_side_encryption_configuration.door_trust[0].rule).apply_server_side_encryption_by_default).kms_master_key_id, "") == aws_kms_key.this[0].arn && try(one(aws_s3_bucket_server_side_encryption_configuration.door_trust[0].rule).bucket_key_enabled, false)
    error_message = "The bucket the authorities are read from is not under the project's key."
  }

  assert {
    condition     = one(one(aws_s3_bucket_server_side_encryption_configuration.door_logs[0].rule).apply_server_side_encryption_by_default).sse_algorithm == "AES256"
    error_message = "The bucket the logs are in is not encrypted the one way a load balancer can write to: it has been put under a key, and the logs stop."
  }

  # Under a key, what S3 calls an object's ETag is not a checksum of it, so
  # a change to a file is told by a checksum Terraform keeps for itself.
  assert {
    condition     = aws_s3_object.door_authorities[0].source_hash == filemd5("tests/authorities.pem") && [for list in aws_s3_object.door_revoked : list.source_hash] == [filemd5("tests/revoked.pem")]
    error_message = "A file of authorities, or of what they took back, is not uploaded again when it changes, or is uploaded again by every apply."
  }

  # Each file says which key it is under, and is not left to what the
  # bucket does with a file that says nothing.
  assert {
    condition     = aws_s3_object.door_authorities[0].server_side_encryption == "aws:kms" && aws_s3_object.door_authorities[0].kms_key_id == aws_kms_key.this[0].arn && alltrue([for list in aws_s3_object.door_revoked : list.server_side_encryption == "aws:kms" && list.kms_key_id == aws_kms_key.this[0].arn])
    error_message = "A file of authorities, or of what they took back, does not say it is under the project's key."
  }

  # A different group from the one a way in that checks nothing has, by its
  # name, which is what makes Terraform replace it, and the listener with
  # it, when the answer changes. The overlay is told the same word.
  assert {
    condition     = endswith(aws_lb_target_group.door[0].name, "-cert") && strcontains(local_file.door_facts[0].content, "\nchecks=certificates\n")
    error_message = "A way in that checks certificates has the target group of one that does not, or the overlay is not told that certificates are checked."
  }

  # Whose certificate was presented, and whether it was let in: the one
  # record there is of a caller who was turned away for theirs.
  assert {
    condition     = aws_lb.door[0].connection_logs[0].enabled && aws_lb.door[0].connection_logs[0].bucket == aws_s3_bucket.door_logs[0].id && aws_lb.door[0].connection_logs[0].prefix == "connections"
    error_message = "The connections of callers who are asked for a certificate are not written down."
  }

  assert {
    condition     = endswith(local_file.door_facts[0].content, "\nsubject_header=X-Amzn-Mtls-Clientcert-Subject\nissuer_header=X-Amzn-Mtls-Clientcert-Issuer\nissuers=[\"CN=Test Authority,O=Example,C=US\",\"CN=Another Authority,O=Example,C=US\"]\n")
    error_message = "The overlay is not told which headers a caller's certificate and its issuer are named in, or which issuers sign people in, as the list the server reads."
  }

  assert {
    condition     = aws_lb_listener.door[0].certificate_arn == "arn:aws:acm:us-east-1:123456789012:certificate/brought" && length(aws_acm_certificate.door) == 0
    error_message = "A certificate is issued where one was brought."
  }

  assert {
    condition     = length(aws_route53_record.door) == 0 && length(aws_route53_record.door_proof) == 0
    error_message = "A DNS record is made in a zone that was not given."
  }
}

run "a_domain_with_no_certificate" {
  command = plan

  variables {
    domain = "app.example.com"
  }

  expect_failures = [var.certificate_arn]
}

run "something_that_is_not_a_domain" {
  command = plan

  variables {
    domain  = "https://app.example.com/"
    zone_id = "Z0123456789ABCDEFGHIJ"
  }

  expect_failures = [var.domain]
}

run "authorities_with_no_way_in" {
  command = plan

  variables {
    client_ca_bundle = "tests/authorities.pem"
    client_issuers   = ["CN=Test Authority,O=Example,C=US"]
  }

  expect_failures = [var.client_ca_bundle]
}

run "authorities_that_are_not_there" {
  command = plan

  variables {
    domain           = "app.example.com"
    zone_id          = "Z0123456789ABCDEFGHIJ"
    client_ca_bundle = "tests/no-such-file.pem"
    client_issuers   = ["CN=Test Authority,O=Example,C=US"]
  }

  expect_failures = [var.client_ca_bundle]
}

# Any authority in the bundle can put any name on a certificate. With nothing
# said of whose certificates count, the service would believe all of them.
run "authorities_with_no_issuers_named" {
  command = plan

  variables {
    domain           = "app.example.com"
    zone_id          = "Z0123456789ABCDEFGHIJ"
    client_ca_bundle = "tests/authorities.pem"
  }

  expect_failures = [var.client_issuers]
}

run "issuers_with_no_authorities" {
  command = plan

  variables {
    domain         = "app.example.com"
    zone_id        = "Z0123456789ABCDEFGHIJ"
    client_issuers = ["CN=Test Authority,O=Example,C=US"]
  }

  expect_failures = [var.client_issuers]
}

run "an_issuer_with_no_name" {
  command = plan

  variables {
    domain           = "app.example.com"
    zone_id          = "Z0123456789ABCDEFGHIJ"
    client_ca_bundle = "tests/authorities.pem"
    client_issuers   = ["CN=Test Authority,O=Example,C=US", " "]
  }

  expect_failures = [var.client_issuers]
}

run "revoked_with_no_authorities" {
  command = plan

  variables {
    domain                  = "app.example.com"
    zone_id                 = "Z0123456789ABCDEFGHIJ"
    client_revocation_lists = ["tests/revoked.pem"]
  }

  expect_failures = [var.client_revocation_lists]
}

run "a_way_in_under_fips" {
  command = plan

  variables {
    domain  = "app.example.com"
    zone_id = "Z0123456789ABCDEFGHIJ"
    fips    = true
  }

  assert {
    condition     = aws_lb_listener.door[0].ssl_policy == "ELBSecurityPolicy-TLS13-1-2-Res-FIPS-PQ-2025-09"
    error_message = "A deployment that asked for FIPS ends TLS with a policy that is not AWS's FIPS one."
  }
}

run "a_way_in_that_is_disposable" {
  command = plan

  variables {
    domain     = "app.example.com"
    zone_id    = "Z0123456789ABCDEFGHIJ"
    disposable = true
  }

  assert {
    condition     = !aws_lb.door[0].enable_deletion_protection && aws_s3_bucket.door_logs[0].force_destroy
    error_message = "A deployment called disposable cannot be destroyed in one go."
  }
}

run "a_way_in_whose_logs_are_kept_three_months" {
  command = plan

  variables {
    domain             = "app.example.com"
    zone_id            = "Z0123456789ABCDEFGHIJ"
    log_retention_days = 90
  }

  # The one number is every log's: the groups in CloudWatch and the bucket.
  assert {
    condition = alltrue([
      for group in concat([aws_cloudwatch_log_group.cluster, aws_cloudwatch_log_group.network], values(aws_cloudwatch_log_group.database), values(aws_cloudwatch_log_group.containers)) :
      group.retention_in_days == 90
    ]) && one(one(aws_s3_bucket_lifecycle_configuration.door_logs[0].rule).expiration).days == 90
    error_message = "A log is kept for something other than the time that was asked for."
  }
}
