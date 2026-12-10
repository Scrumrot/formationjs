# This service on AWS: a network, a Kubernetes cluster, a Postgres and an
# image registry. What runs in the cluster is not here. It is in
# ../../kubernetes, and `kubectl` puts it there once this has made the place.
#
#   network.tf      a VPC over two zones
#   cluster.tf      the cluster (EKS, with Auto Mode making the machines)
#   database.tf     the Postgres (RDS)
#   password.tf     the database's password: kept and changed by AWS, and
#                   read by the pods from where AWS keeps it
#   registry.tf     where the image is pushed (ECR)
#   keys.tf         the key all of those are encrypted with (KMS)
#   logs.tf       what is recorded about all of the above, and for how long
#   door.tf         the way in from outside, once there is a domain
#   kubernetes.tf   what ../../kubernetes/aws is told about all of the above
#   outputs.tf      what you are told
#
# The lines to run are at the top of ../../kubernetes/aws/kustomization.yaml.
# What it has to be told before it will plan anything (where, and who may
# reach the cluster) is in terraform.tfvars.example, to copy.
terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.74"
    }
    http = {
      source  = "hashicorp/http"
      version = "~> 3.6"
    }
    local = {
      source  = "hashicorp/local"
      version = "~> 2.9"
    }
  }

  # No backend is named, so the state is a file beside this one
  # (terraform.tfstate), in the clear, on the disk of whoever applied.
  #
  # The state holds no password. The database's is made and kept by AWS
  # (database.tf), and what the state has of it is the name of the secret
  # it is in. What the state does hold is everything else Terraform made,
  # by name and in full: the network, who may reach the cluster, every
  # role's policy. .gitignore keeps it out of the repository, and that is
  # all that is done for it here. For anything that is not thrown away the
  # same week, keep the state somewhere that is encrypted, that keeps every
  # version, that only the people who apply this can read, and that two of
  # them cannot write at once. An S3 bucket does all four. Make the bucket
  # by hand, in the same account and partition, with versioning on and
  # public access blocked; take the `#` off what is below; and run
  # `terraform init -migrate-state`, which moves the file there. Then delete
  # the copy on your disk, and terraform.tfstate.backup with it.
  #
  # backend "s3" {
  #   bucket = "the-bucket-you-made"
  #   key    = "golden-app-axum-fullstack-client-certificat/terraform.tfstate"
  #   # The bucket's own region, written out: a backend reads no variables.
  #   region = "us-gov-west-1"
  #   # Encrypted where it is kept, on top of what the bucket does itself.
  #   encrypt = true
  #   # One apply at a time: a second is told who holds the lock. From
  #   # Terraform 1.10.
  #   use_lockfile = true
  #   # With `fips`, the same for what Terraform sends to the bucket.
  #   # use_fips_endpoint = true
  # }
  #
  # https://developer.hashicorp.com/terraform/language/backend/s3
  #
  # A state written before the password was AWS's to keep still has the old
  # one in it, in every version of the file that was kept. That password
  # stopped working when the database was handed over, which is the apply
  # that brought this file in: the README says more.
}

provider "aws" {
  region = var.region

  # Whether what Terraform itself sends AWS goes to the endpoints AWS has had
  # validated under FIPS 140. See the variable.
  use_fips_endpoint = var.fips

  default_tags {
    tags = {
      project    = var.name
      managed-by = "terraform"
    }
  }
}

# Which AWS this is: `aws` for the commercial regions, `aws-us-gov` for
# GovCloud. AWS is not one place but several that share nothing, and two
# things here are spelled differently in each: the names of AWS's own
# policies (cluster.tf) and where RDS publishes the certificates it signs
# with (kubernetes.tf). Both are read off this, which AWS answers from the
# credentials and the region, so that the region is the one thing to change.
data "aws_partition" "current" {}
