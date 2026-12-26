# What ../../kubernetes/aws is told. Two things there are known only once
# this has been applied, and neither is a secret, so they are written beside
# the overlay as files, to be committed with it:
#
#   terraform.env     where the registry is, which addresses are this
#                     network's own, which is where the overlay's policy
#                     lets the service go to find the database, the one
#                     address that answers the cluster's DNS (cluster.tf),
#                     which is the only place the overlay lets a pod ask
#                     for a name, where the database is (a URL with no
#                     password in it), and which secret in Secrets Manager
#                     holds its password, by name
#   database-ca.pem   the authorities that sign RDS's certificates in this
#                     region, which is what lets the service check that the
#                     database answering is the one it was sent to
#
# The one secret, the database's password, is not written anywhere, here or
# in the state: AWS keeps it, and the pods read it from AWS (password.tf).
# What is written is which secret it is, and a name is not a secret.

locals {
  # Where RDS publishes the certificates it signs with, in each AWS this has
  # been written for. GovCloud's is one host for both of its regions, and is
  # named after the western one whichever is asked about.
  # https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/UsingWithRDS.SSL.html
  truststores = {
    aws        = "truststore.pki.rds.amazonaws.com"
    aws-us-gov = "truststore.pki.us-gov-west-1.rds.amazonaws.com"
  }

  # Empty for an AWS that is not in the list, which the fetch below refuses
  # by name. A guess would fetch another AWS's certificates, and the service
  # would then refuse its own database, at the end of an apply and not here.
  truststore = lookup(local.truststores, data.aws_partition.current.partition, "")
}

# Fetched, unless a file was handed over in its place (`database_ca_file`).
# This is the one thing an apply reaches for that is not AWS's API, and a
# network that lets Terraform reach the API may not let it reach this.
data "http" "database_ca" {
  count = var.database_ca_file == "" ? 1 : 0

  url = "https://${local.truststore}/${var.region}/${var.region}-bundle.pem"

  lifecycle {
    precondition {
      condition     = local.truststore != ""
      error_message = "Where RDS publishes its certificates is not known here for the partition ${data.aws_partition.current.partition}. Add it to local.truststores in kubernetes.tf."
    }

    postcondition {
      condition     = self.status_code == 200 && startswith(self.response_body, "-----BEGIN CERTIFICATE-----")
      error_message = "The certificate bundle for ${var.region} could not be fetched from AWS."
    }
  }
}

locals {
  overlay = "${path.module}/../../kubernetes/aws"

  # Where the overlay mounts database-ca.pem in a pod. It is named in the
  # database's URL (below) and in the overlay's patch, and the two have to
  # agree.
  database_ca_path = "/etc/database-ca/ca.pem"

  # The DATABASE_URL the service is given: encrypted, with the server's
  # certificate and name checked, and with no password in it. The service
  # reads its password from a file (DATABASE_PASSWORD_FILE) and refuses to
  # start if this holds one as well.
  database_address = join("", [
    "postgres://${aws_db_instance.this.username}",
    "@${aws_db_instance.this.address}:${aws_db_instance.this.port}/${aws_db_instance.this.db_name}",
    "?sslmode=verify-full&sslrootcert=${local.database_ca_path}",
  ])
}

resource "local_file" "overlay_facts" {
  filename        = "${local.overlay}/terraform.env"
  file_permission = "0644"
  content         = <<-EOT
    registry=${aws_ecr_repository.this.repository_url}
    network=${aws_vpc.this.cidr_block}
    dns=${local.cluster_dns}
    database=${local.database_address}
    database_secret=${local.database_secret}
  EOT
}

locals {
  # From the file where one was named, and read as it is: which authorities
  # it holds is whoever carried it across's to have checked. It is read at
  # every plan, so it has to stay where it was said to be. A partition these
  # files do not know where to fetch for (`truststores`, above) is not
  # refused when a file is named, since nothing is fetched.
  #
  # Less one thing: the mark some editors and Windows PowerShell's
  # `Out-File -Encoding utf8` put at the start of a file they save (a byte
  # order mark). A bundle carried across on such a machine begins with it,
  # looks no different on a screen, and is no PEM to what reads the mounted
  # file. Tried with such a file: left on, the plan refuses it for not
  # beginning with a certificate, and taken off, the overlay is written the
  # bundle without it. No test here keeps one, since a file with a
  # character nobody can see in it is what a project should not hold.
  database_ca = var.database_ca_file == "" ? data.http.database_ca[0].response_body : trimprefix(file(var.database_ca_file), "\ufeff")
}

resource "local_file" "database_ca" {
  filename        = "${local.overlay}/database-ca.pem"
  file_permission = "0644"
  content         = local.database_ca

  lifecycle {
    # What the fetch is held to (above), held of a file too. It does not
    # say the file is the right one: a bundle for another region begins the
    # same way, and the service then refuses its own database, which
    # `kubectl logs` of the migration says in as many words.
    precondition {
      condition     = startswith(local.database_ca, "-----BEGIN CERTIFICATE-----")
      error_message = "The file named in database_ca_file does not begin with a certificate in PEM. It is the bundle RDS publishes for the region, as it was downloaded."
    }

    # A copy that was cut short begins as it should, and is found out by
    # the migration, on the cluster, as a database it will not trust.
    precondition {
      condition     = endswith(trimspace(local.database_ca), "-----END CERTIFICATE-----")
      error_message = "The database's certificate bundle does not end with the end of a certificate in PEM: it was cut short on the way, or something follows the certificates. It is the bundle RDS publishes for the region, as it was downloaded."
    }

    # The README says this file is no secret and may be committed, and it is
    # written into the overlay with everybody allowed to read it. A file
    # that holds a certificate and its key in one begins as a bundle does.
    precondition {
      condition     = !strcontains(local.database_ca, "PRIVATE KEY")
      error_message = "The file named in database_ca_file holds a private key. Nothing here wants one: it is written into the overlay, readable by anybody and fit to commit. Hand over the certificates alone."
    }
  }
}

# What ../../kubernetes/aws-door is told, once there is a way in (door.tf):
# which target group the pods are bound to, which addresses the load balancer
# sends from, what it checks of a caller (`certificates`, or `nothing`),
# which headers it writes a caller's certificate's subject and issuer in,
# and which issuers sign people in (`client_issuers`, as the JSON list the
# server reads).
#
# What it checks is written on every pod the overlay starts, and only pods
# that carry the word that is true now are bound to the target group, which
# is itself a different one for each answer (door.tf has why).
#
# The last three are empty unless the load balancer checks certificates. A
# project that goes by those headers (`--auth client-certificate`) is told
# their names from here and from nowhere else, and does not start while the
# subject's is empty: a load balancer that asks nobody for a certificate
# passes on whatever a caller wrote in that header, and a server that
# believed it would take anybody's word for who they are.
#
# The issuers are written with the header they are read from, or neither is:
# the server does not start on one without the other.
resource "local_file" "door_facts" {
  count = local.door ? 1 : 0

  filename        = "${path.module}/../../kubernetes/aws-door/door.env"
  file_permission = "0644"
  content         = <<-EOT
    target_group=${aws_lb_target_group.door[0].arn}
    network=${local.door_network}
    checks=${local.door_checks}
    subject_header=${local.door_asks ? "X-Amzn-Mtls-Clientcert-Subject" : ""}
    issuer_header=${local.door_asks ? "X-Amzn-Mtls-Clientcert-Issuer" : ""}
    issuers=${local.door_asks ? jsonencode([for issuer in var.client_issuers : trimspace(issuer)]) : ""}
  EOT
}
