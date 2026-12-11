# The cluster. EKS runs the control plane, and with Auto Mode it also makes
# and retires the machines the pods run on: there is no node group here to
# size, patch or upgrade. A machine is made when a pod needs one, which is why
# a first deploy waits a minute or two before anything starts.

resource "aws_iam_role" "cluster" {
  name = "${var.name}-cluster"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole", "sts:TagSession"]
      Principal = { Service = "eks.amazonaws.com" }
    }]
  })
}

# What EKS asks for in order to run a cluster in Auto Mode: the cluster
# itself, and making machines, volumes, load balancers and network interfaces
# for it. These are AWS's own policies, kept up to date by AWS.
resource "aws_iam_role_policy_attachment" "cluster" {
  for_each = toset([
    "AmazonEKSClusterPolicy",
    "AmazonEKSComputePolicy",
    "AmazonEKSBlockStoragePolicy",
    "AmazonEKSLoadBalancingPolicy",
    "AmazonEKSNetworkingPolicy",
  ])

  role = aws_iam_role.cluster.name
  # The partition is asked for and not written in: the commercial regions
  # spell it one way and GovCloud another. See versions.tf.
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/${each.key}"
}

# What a machine in the cluster may do: join it, and pull images. Pulling from
# the registry in registry.tf needs nothing more, since it is in this account.
resource "aws_iam_role" "node" {
  name = "${var.name}-node"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = ["sts:AssumeRole"]
      Principal = { Service = "ec2.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "node" {
  for_each = toset([
    "AmazonEKSWorkerNodeMinimalPolicy",
    "AmazonEC2ContainerRegistryPullOnly",
  ])

  role       = aws_iam_role.node.name
  policy_arn = "arn:${data.aws_partition.current.partition}:iam::aws:policy/${each.key}"
}

locals {
  # The range the cluster gives its Services their addresses from. It is
  # said here, and not left for EKS to choose between its two, for what
  # follows from it. In Auto Mode CoreDNS runs on each machine and answers
  # at one address, which AWS says is the `.10` address of this range
  # (`10.100.0.0/16` becomes `10.100.0.10/32`) and stays the same for as
  # long as the cluster lives:
  # https://docs.aws.amazon.com/eks/latest/userguide/auto-net-pol.html
  # The overlay lets the project's pods out to that one address for names
  # and to no other (../../kubernetes/aws/network.yaml), and kubernetes.tf
  # tells it which. That is AWS's documented arrangement, and it held where
  # these files were applied, on 10 December 2026. The range is one of the
  # two EKS chooses from, and is nowhere near the network's own
  # (network.tf). It is decided
  # when the cluster is made and cannot be changed after.
  service_cidr = "172.20.0.0/16"
  cluster_dns  = "${cidrhost(local.service_cidr, 10)}/32"
}

resource "aws_eks_cluster" "this" {
  name     = var.name
  role_arn = aws_iam_role.cluster.arn
  version  = var.kubernetes_version

  # What the control plane writes down, all five kinds: every request the
  # API server was sent and who sent it (`audit`), who signed in and as
  # whom (`authenticator`), and what the API server and the two programs
  # that act on its behalf said. They go to the log group logs.tf makes,
  # which is why it is among what this waits for at the bottom.
  enabled_cluster_log_types = ["api", "audit", "authenticator", "controllerManager", "scheduler"]

  # Who may use the cluster is said to AWS, not written in a ConfigMap inside
  # it. Whoever applies this is its first administrator, and that has to be
  # asked for: left unsaid, Terraform makes a cluster nobody can sign in to,
  # which answers its own maker "Unauthorized". It is decided when the cluster
  # is made and cannot be changed after. Anybody else is an
  # `aws_eks_access_entry`, added here.
  access_config {
    authentication_mode                         = "API"
    bootstrap_cluster_creator_admin_permissions = true
  }

  # What the cluster's API stores is encrypted before it is written down,
  # with the project's key (keys.tf). EKS does that anyway from Kubernetes
  # 1.28, for everything the API stores and not Secrets alone, with a key
  # AWS owns and nobody in this account can see, turn off or rotate. Given
  # a key here, it uses that one instead, for all of it:
  # https://docs.aws.amazon.com/eks/latest/userguide/envelope-encryption.html
  #
  # `resources` is the one word the API takes there, and since 1.28 it no
  # longer says how much is encrypted. The provider still asks for it.
  #
  # This keeps what is stored from being read where it is stored. It does
  # not keep a Secret from whoever the cluster lets read Secrets: they are
  # handed it decrypted, as before.
  #
  # It is for the life of the cluster. A cluster with no key can be given
  # one, and one with a key can never have it taken away or changed
  # (keys.tf). And the cluster lives only as long as the key does: with the
  # key turned off its API server does not come back from a restart, and
  # with the key deleted AWS says the cluster cannot be recovered. A
  # destroy takes them in the right order, the cluster first.
  encryption_config {
    provider {
      key_arn = local.key_arn
    }

    resources = ["secrets"]
  }

  # Auto Mode is these three together, and brings its own networking and DNS,
  # so the add-ons a cluster otherwise starts with are left out.
  bootstrap_self_managed_addons = false

  compute_config {
    enabled       = true
    node_pools    = ["general-purpose"]
    node_role_arn = aws_iam_role.node.arn
  }

  kubernetes_network_config {
    service_ipv4_cidr = local.service_cidr

    elastic_load_balancing {
      enabled = true
    }
  }

  storage_config {
    block_storage {
      enabled = true
    }
  }

  vpc_config {
    # The machines go where the cluster is told its subnets are: the private
    # ones, so none of them has an address the internet can reach.
    subnet_ids = aws_subnet.private[*].id

    endpoint_private_access = true
    endpoint_public_access  = true
    public_access_cidrs     = var.api_access_cidrs
  }

  # The roles' permissions have to be there before the cluster is made and
  # still there while it is deleted, or EKS cannot remove what it made. The
  # way out has to be there too, or the first machine cannot pull an image.
  # And the log group, or EKS makes one of its own that keeps everything
  # for ever.
  depends_on = [
    aws_iam_role_policy_attachment.cluster,
    aws_iam_role_policy_attachment.node,
    aws_route_table_association.private,
    aws_cloudwatch_log_group.cluster,
  ]
}
