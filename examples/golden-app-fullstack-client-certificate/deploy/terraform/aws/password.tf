# The database's password: AWS's to make, to keep and to change, and the
# pods' to read from where AWS keeps it.
#
# RDS makes the password and puts it in Secrets Manager (database.tf), and
# changes it there every seven days. What is here is the other half: how
# the two kinds of pod that sign in to the database, the server and the
# migration, come to hold it, without it ever being in Terraform's state, in
# an output, or in a Secret in the cluster.
#
#   - They mount it as a file. What mounts it is the Secrets Store CSI
#     driver with AWS's provider for it, which runs on every machine and is
#     installed below as an add-on of the cluster's.
#   - They are let read it by who they run as. A pod that runs as the
#     service account named below is handed, by EKS Pod Identity, a role
#     that may read this one secret and nothing else.
#   - Which secret, and which part of it becomes the file, is said in the
#     overlay: ../../kubernetes/aws/database.yaml. kubernetes.tf tells the
#     overlay the secret's name.
#
# WHEN THE PASSWORD CHANGES. RDS sets the new password on the database and
# writes it to the secret. The file in each pod follows the next time the
# driver looks, which is once a minute (below), and the machine the pod is
# on hands the file over on a turn of its own: allow two. In between, the
# file holds a password the database no longer takes:
#
#   - Connections that are open stay open. Postgres asks for a password
#     when a session starts and never again.
#   - A connection opened in between is refused, and the request that
#     needed it fails. A server that is busy has its connections open
#     already and may not open one. A quiet one lets its connections go
#     once they have been idle a while, and opens one for the next request.
#   - Once the file has caught up, the next connection signs in with the
#     new password. Nothing is restarted: the service reads the file again
#     for the connections it opens (DATABASE_PASSWORD_FILE).
#   - A pod that starts in between is refused too, stops, and is
#     started again by the cluster. A migration that does is tried again by
#     its Job.
#
# So a change of password is, at the worst, a minute or two once a week in
# which some requests fail. When that falls is RDS's to say, and it can be
# asked for at a time of one's own, the way RDS's page gives for a password
# it keeps: `aws rds modify-db-instance --db-instance-identifier <name>
# --rotate-master-user-password --apply-immediately`.
#
# It was applied to AWS once, on 10 December 2026, in us-east-1, to a
# database that had its password kept by RDS from the start: the add-on
# came up, the driver was told to keep the file up to date, and the pods
# read the password and signed in. No change of password was made there.
# Past that, it is written from AWS's pages and from the provider's source
# at 6.74, and what holds it is `terraform test`, which shows what a plan
# asks for and not that AWS agrees. What is least sure is said where it is.

locals {
  # The secret RDS made for the password, by its full name. It is all that
  # Terraform knows of the password.
  #
  # `[0]`: a database whose password RDS keeps has exactly one. A database
  # that was applied before RDS kept its password has none until it is
  # handed over, and until then every plan stops here, with `Invalid
  # index`: README.md, The database's password, says what to do first.
  database_secret = aws_db_instance.this.master_user_secret[0].secret_arn

  # The cluster, by its full name, put together and not read from the
  # cluster (`aws_eks_cluster.this.arn`), which nobody knows until it is
  # made: a plan then knows the whole of who the role trusts, and
  # `terraform test` can hold it. The role logs.tf makes for the containers'
  # logs is held to it too.
  cluster_arn = "arn:${data.aws_partition.current.partition}:eks:${var.region}:${data.aws_caller_identity.current.account_id}:cluster/${aws_eks_cluster.this.name}"

  # Who signs in to the database, as the cluster knows them: the namespace
  # the project's pods are in (../../kubernetes/base/namespace.yaml) and
  # the service account the overlay has the server and the migration run as
  # (../../kubernetes/aws/database.yaml). Written here a second time, and
  # the two have to agree: a pod that runs as any other account is refused
  # the secret.
  password_namespace       = "formationjs-example-golden-app-fullstack-cl"
  password_service_account = "formationjs-example-golden-app-fullstack-cl-database"
}

# What mounts the secret in a pod: the Secrets Store CSI driver, and AWS's
# provider for it, as one add-on that EKS installs and keeps.
# https://docs.aws.amazon.com/secretsmanager/latest/userguide/ascp-eks-installation.html
#
# AWS lists it for clusters in Auto Mode and for GovCloud. EKS Pod Identity
# needs nothing installed on a cluster in Auto Mode: its agent is part of
# what Auto Mode brings.
# https://docs.aws.amazon.com/eks/latest/userguide/workloads-add-ons-available-eks.html
#
# No version is named. EKS then installs the one it recommends for the
# cluster's version of Kubernetes on the day this is first applied, and
# Terraform leaves it there: a later apply does not move it. To see what
# there is and choose, `aws eks describe-addon-versions --addon-name
# aws-secrets-store-csi-driver-provider`, and `addon_version` here.
#
# It needs no permissions of its own. What reads the secret does so as the
# pod that mounts it (below).
resource "aws_eks_addon" "secrets_store" {
  cluster_name = aws_eks_cluster.this.name
  addon_name   = "aws-secrets-store-csi-driver-provider"

  # Two things it is told.
  #
  # That a file it has mounted is kept up to date, and how often it looks.
  # Without this it reads the secret once, when the pod starts, and a pod
  # goes on holding the first password for as long as it lives: the driver
  # does not do this unless asked. A minute, and not the driver's own two:
  # it is how long new connections are refused each time the password
  # changes. Each look is one call to Secrets Manager for each pod that
  # mounts the secret, which is a few thousand calls a day and costs cents
  # a month. AWS's page says the add-on does not check what is written for
  # the driver against anything, so a key misspelled here is not refused:
  # it does nothing. The names are the driver's own chart's.
  # https://github.com/kubernetes-sigs/secrets-store-csi-driver/blob/main/charts/secrets-store-csi-driver/README.md
  #
  # And, with `fips`, that it asks Secrets Manager through its FIPS
  # endpoint. It is left out and not written as false otherwise, so that
  # what this hands the add-on without `fips` is only the two lines above.
  configuration_values = jsonencode(merge(
    {
      "secrets-store-csi-driver" = {
        enableSecretRotation = true
        rotationPollInterval = "60s"
      }
    },
    { for name, value in { useFipsEndpoint = true } : name => value if var.fips },
  ))
}

# What a pod that signs in to the database acts as when the driver fetches
# the password for it. EKS Pod Identity is who may take this role up, and
# only for a pod of this cluster that runs as the one service account in
# the one namespace: EKS says which pod it is asking for each time, and the
# conditions hold it to that. The cluster is among them because the other
# two are only names, and another cluster in the account could be given a
# namespace and a service account called the same.
# https://docs.aws.amazon.com/eks/latest/userguide/pod-id-role.html
# https://docs.aws.amazon.com/eks/latest/userguide/pod-id-abac.html
resource "aws_iam_role" "password" {
  name = "${var.name}-password"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Principal = { Service = "pods.eks.amazonaws.com" }
      Condition = {
        StringEquals = {
          "aws:RequestTag/eks-cluster-arn"            = local.cluster_arn
          "aws:RequestTag/kubernetes-namespace"       = local.password_namespace
          "aws:RequestTag/kubernetes-service-account" = local.password_service_account
        }
      }
    }]
  })
}

# It may read the one secret, and nothing else: the two actions AWS's page
# asks for, on this secret by name. AWS's own policy for the purpose
# (AWSSecretsManagerClientReadOnlyAccess) lets a role read every secret in
# the account.
# https://docs.aws.amazon.com/secretsmanager/latest/userguide/ascp-pod-identity-integration.html
#
# And it may decrypt with the project's key, through Secrets Manager alone,
# which is what reading a secret kept under that key takes (keys.tf). Under
# a key that was named (`key_arn`), that key's own policy has to let this
# role do the same, and nothing here can make it.
resource "aws_iam_role_policy" "password" {
  name = "read-the-database-password"
  role = aws_iam_role.password.name

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "secretsmanager:GetSecretValue",
          "secretsmanager:DescribeSecret",
        ]
        Resource = local.database_secret
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = local.key_arn
        Condition = {
          StringEquals = { "kms:ViaService" = "secretsmanager.${var.region}.amazonaws.com" }
        }
      },
    ]
  })
}

# What ties the service account to the role. It is the cluster's to hold,
# and is said to AWS, not written inside the cluster: nothing in the
# overlay names the role, and a service account of the same name in any
# other namespace, or any other cluster, is handed nothing.
#
# The service account does not have to be there yet. The overlay makes it
# with the first release.
resource "aws_eks_pod_identity_association" "password" {
  cluster_name    = aws_eks_cluster.this.name
  namespace       = local.password_namespace
  service_account = local.password_service_account
  role_arn        = aws_iam_role.password.arn
}
