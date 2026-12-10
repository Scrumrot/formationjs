output "region" {
  description = "The region all of it is in."
  value       = var.region
}

output "cluster" {
  description = "The cluster's name, for `aws eks update-kubeconfig`."
  value       = aws_eks_cluster.this.name
}

output "registry" {
  description = "Where the image is pushed, without a tag."
  value       = aws_ecr_repository.this.repository_url
}

output "registry_host" {
  description = "The registry's host, which is what `docker login` is given."
  value       = split("/", aws_ecr_repository.this.repository_url)[0]
}

output "key" {
  description = "The key what is kept here is encrypted with, by its ARN: the one made here, or the one `key_arn` named. `aws kms describe-key --key-id` takes it, and says whether the key is on, or waiting to be deleted and until when."
  value       = local.key_arn
}

output "database_address" {
  description = "The DATABASE_URL the service is given: where the database is and who to sign in as, encrypted, with the server's certificate and name checked. There is no password in it, and it is not a secret."
  value       = local.database_address
}

output "database_secret" {
  description = "The secret in Secrets Manager that holds the database's password, by its ARN. RDS made it and changes what it holds every seven days. Whoever is allowed may read the password as it is now with `aws secretsmanager get-secret-value --secret-id`. The pods read it as a file: password.tf."
  value       = local.database_secret
}

output "url" {
  description = "Where this is reached from outside the cluster, once `domain` is set. Empty until then."
  value       = local.door ? "https://${var.domain}" : ""
}

output "door_logs" {
  description = "The S3 bucket the load balancer's logs are in: every request under `access/`, and every connection under `connections/` while callers are asked for a certificate. Empty while there is no way in. The other logs are in CloudWatch: logs.tf names the groups."
  value       = try(aws_s3_bucket.door_logs[0].id, "")
}

output "door_address" {
  description = "The load balancer's own name, which is what `domain` is pointed at (a CNAME, or an alias) when its DNS is not a zone given here. Empty while there is no way in."
  value       = try(aws_lb.door[0].dns_name, "")
}
