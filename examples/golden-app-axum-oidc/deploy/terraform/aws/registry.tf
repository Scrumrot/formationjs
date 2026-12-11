# Where the image is pushed. A tag names one image for good: a release is a
# new tag, so what a tag ran yesterday is what it runs today, and going back a
# version is going back a tag.
resource "aws_ecr_repository" "this" {
  name                 = var.name
  image_tag_mutability = "IMMUTABLE"
  force_delete         = var.disposable

  # The images, under the project's key (keys.tf). Told nothing, ECR
  # encrypts them with keys S3 holds. It is decided when the registry is
  # made and cannot be changed after, which is ECR's rule: a different key
  # here is a different, empty registry, and every image pushed again.
  #
  # ECR keeps a grant on the key for the registry, and by AWS's page it is
  # ECR that uses the key at every push and pull: the page asks nothing of
  # the key from a machine that pulls, and the machines here are given
  # nothing (cluster.tf). That is the page, and where this was applied, on
  # 10 December 2026, the machines pulled the image so. ECR
  # gives the grant up when the registry is deleted, which is why whoever
  # deletes one has to be allowed `kms:RetireGrant`:
  # https://docs.aws.amazon.com/AmazonECR/latest/userguide/encryption-at-rest.html
  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = local.key_arn
  }

  image_scanning_configuration {
    scan_on_push = true
  }
}
