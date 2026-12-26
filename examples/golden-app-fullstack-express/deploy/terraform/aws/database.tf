# The Postgres. It is in the private subnets with no public address, and its
# security group lets in the cluster and nothing else.

resource "aws_db_subnet_group" "this" {
  name       = var.name
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_security_group" "database" {
  name        = "${var.name}-database"
  description = "The database of ${var.name}: reached from its cluster only"
  vpc_id      = aws_vpc.this.id

  tags = { Name = "${var.name}-database" }
}

resource "aws_vpc_security_group_ingress_rule" "database_from_cluster" {
  security_group_id = aws_security_group.database.id
  description       = "Postgres, from the pods of the cluster"

  # The security group EKS makes for the cluster, which every machine Auto
  # Mode makes is in.
  referenced_security_group_id = aws_eks_cluster.this.vpc_config[0].cluster_security_group_id

  ip_protocol = "tcp"
  from_port   = 5432
  to_port     = 5432
}

# How the database encrypts what is sent to it. Nothing connects without TLS
# 1.3, and the key exchange it accepts is the post-quantum one alone
# (X25519MLKEM768: a classical exchange and ML-KEM together), so what is
# recorded today cannot be read by whoever one day has a quantum computer.
# RDS's own default is classical. A client that cannot do the exchange is
# turned away: change `database_key_exchange` to let one in.
resource "aws_db_parameter_group" "this" {
  name        = var.name
  family      = "postgres18"
  description = "TLS 1.3 only, with the key exchange of ${var.name}"

  parameter {
    name  = "rds.force_ssl"
    value = "1"

    # It is what this version of PostgreSQL on RDS already does, and it is
    # said here so that it stays so. AWS does not record a setting that is
    # its own default as changed, and goes on reporting it as one that waits
    # for a restart. Said any other way, every plan after the first finds
    # this one line to change.
    apply_method = "pending-reboot"
  }

  parameter {
    name  = "ssl_min_protocol_version"
    value = "TLSv1.3"
  }

  parameter {
    name  = "ssl_groups"
    value = var.database_key_exchange
  }

  # Who connected, written down: that a connection arrived and from where,
  # which user it signed in as and by what means, and that it was let in.
  # PostgreSQL logs none of it unless told to. From version 18 the setting
  # is a list of which steps to record and no longer on or off, and these
  # three are what "on" used to be.
  parameter {
    name  = "log_connections"
    value = "receipt,authentication,authorization"
  }

  # And when each one left, and how long it had been there.
  parameter {
    name  = "log_disconnections"
    value = "1"
  }

  # What was done, and not only who came: pgAudit, which writes a line to
  # the same log for each statement of the kinds `database_audit` names.
  # The library is always loaded, whatever is recorded, so that recording
  # more, or less, is a change that takes effect at once and never waits for
  # a restart.
  #
  # The list is what RDS loads for PostgreSQL 11 and later when it is told
  # nothing ("the database loads this library by default", of
  # pg_stat_statements, on the page for Performance Insights' SQL
  # statistics), with pgaudit after it. Written as `pgaudit` alone, as
  # AWS's own setup page has it, it would unload pg_stat_statements without
  # a word. RDS adds a library of its own (rdsutils) that is not said here.
  #
  # It is read once, when PostgreSQL starts, and RDS takes it only to be
  # applied at the next reboot. A database made by this apply starts with
  # it. One that was already there does not load it until it is rebooted,
  # and the README says how and what that costs.
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements,pgaudit"
    apply_method = "pending-reboot"
  }

  # Read each time a statement is, so applied at once. AWS's own example
  # sets it to be applied at the next reboot, and RDS took it so where this
  # was applied, on 10 December 2026, in a parameter group it made then.
  # If an apply is refused here for the way it is applied, it is
  # `apply_method = "pending-reboot"`, as above, and a change of what is
  # recorded then waits for a reboot.
  parameter {
    name  = "pgaudit.log"
    value = var.database_audit
  }

  # Not said, and so left at pgAudit's own default, which is off: the values
  # a statement was sent with are not written beside it. They are the data
  # itself (the name, the record, the password a user was given), and the
  # log is kept a year and read by more people than the tables are. The
  # service sends its values apart from its statements, so what is written
  # of what it does is the statement's text, with $1 and $2 where the values
  # were. Not written out as "0" either: a setting written at its own
  # default is how rds.force_ssl, above, became a line every plan found.
}

locals {
  # The logs RDS is asked to send to CloudWatch, where logs.tf has a group
  # waiting for each: what the server writes, which is where the connections
  # and statements above are recorded, and what an upgrade of the major
  # version writes. RDS has a third, of sign-ins by IAM that failed, and
  # nothing signs in to this database that way.
  #
  # Which statements are recorded is `database_audit`. pgAudit's lines say
  # "AUDIT:" and come to this group with everything else the server says.
  database_logs = ["postgresql", "upgrade"]
}

resource "aws_db_instance" "this" {
  identifier = var.name

  engine = "postgres"
  # The major version. RDS chooses the minor one and keeps it patched.
  engine_version = "18"

  instance_class    = var.database_instance_class
  allocated_storage = var.database_storage_gb
  storage_type      = "gp3"
  # At rest, with AES-256, under the project's key (keys.tf) and not the one
  # AWS holds for the account, which is what RDS uses when it is not told.
  # The disk, the backups below, every snapshot and the last one are all
  # under it, and none of them can be read once the key is gone. It is
  # decided when the database is made: RDS does not change the key of one
  # that exists, so a different key here is a different, empty database.
  storage_encrypted = true
  kms_key_id        = local.key_arn

  # One user, who owns the database, and one password, which is AWS's to
  # make, to keep and to change. RDS makes it when the database is made,
  # puts it in Secrets Manager as a secret of its own, and from then on
  # changes it there and on the database every seven days. Terraform never
  # sees it: what it is told is the secret's name, and that is all its
  # state holds. No output holds it either.
  # https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/rds-secrets-manager.html
  #
  # The secret is encrypted with the project's key (keys.tf), which is said
  # here and has to be: left unsaid, it is under the key AWS holds for
  # Secrets Manager in this account. Like the database's own key, it is
  # decided once. AWS says the key of a secret RDS manages cannot be
  # changed afterwards.
  #
  # Who reads it is the pods that sign in to the database, as a file, from
  # Secrets Manager itself: password.tf has how, and what happens while it
  # is changing. Nothing puts it in the cluster as a Secret.
  #
  # The secret belongs to the database: RDS deletes it when the database is
  # deleted, and it cannot be deleted or changed by itself.
  #
  # On a database that was made with a password of Terraform's own, this is
  # a change in place and is made at once, whatever the maintenance window:
  # the README says what that does to servers that are running.
  #
  # A deployment with more than one service gives each a role of its own.
  db_name                       = "app"
  username                      = "app"
  manage_master_user_password   = true
  master_user_secret_kms_key_id = local.key_arn

  db_subnet_group_name   = aws_db_subnet_group.this.name
  vpc_security_group_ids = [aws_security_group.database.id]
  parameter_group_name   = aws_db_parameter_group.this.name
  publicly_accessible    = false
  multi_az               = var.database_multi_az

  # Its logs, to the groups logs.tf made for them. Without this they stay on
  # the database's own disk for a few days and are gone.
  enabled_cloudwatch_logs_exports = local.database_logs

  # A week of backups, from which it can be restored to any second.
  backup_retention_period = 7

  # Kept from being deleted, and snapshotted if it ever is, unless the whole
  # deployment has been declared disposable.
  deletion_protection       = !var.disposable
  skip_final_snapshot       = var.disposable
  final_snapshot_identifier = var.disposable ? null : "${var.name}-final"

  # Or RDS makes groups of its own, which keep everything for ever.
  depends_on = [aws_cloudwatch_log_group.database]
}
