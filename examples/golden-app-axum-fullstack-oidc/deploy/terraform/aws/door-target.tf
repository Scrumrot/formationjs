# What the way in (door.tf) hands requests to. It is a file of its own
# because it is the one thing about the door that is the project's and not
# AWS's, and it has to agree with ../../kubernetes/aws-door/door.yaml, which
# names the Service those pods are behind.

locals {
  # The port the pods that serve the app listen on (`containerPort` in
  # ../../kubernetes/base/web.yaml). The load balancer sends to the pods
  # themselves, not through the Service, so it is this port and not the
  # Service's that its security group is opened for.
  door_port = 8080
}
