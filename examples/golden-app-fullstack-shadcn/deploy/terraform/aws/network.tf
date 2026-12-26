# A network of its own, so that nothing here depends on what the account
# already holds: two zones, each with a private subnet (the cluster's machines
# and the database) and a public one (the way out, and where a load balancer
# would go).

data "aws_availability_zones" "available" {
  state = "available"

  # Regions and not their outposts: a Local Zone has neither EKS nor RDS.
  filter {
    name   = "opt-in-status"
    values = ["opt-in-not-required"]
  }
}

locals {
  cidr  = "10.0.0.0/16"
  zones = slice(data.aws_availability_zones.available.names, 0, 2)
}

resource "aws_vpc" "this" {
  cidr_block = local.cidr

  # The database is reached by a name, and the name has to resolve in here.
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = var.name }
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id

  tags = { Name = var.name }
}

resource "aws_subnet" "private" {
  count = length(local.zones)

  vpc_id            = aws_vpc.this.id
  availability_zone = local.zones[count.index]

  # A quarter of the network each. Every pod has an address of the VPC's own,
  # handed to a machine sixteen at a time, so these are wide on purpose.
  cidr_block = cidrsubnet(local.cidr, 2, count.index)

  # Nothing started here is given an address the internet can reach.
  map_public_ip_on_launch = false

  tags = {
    Name = "${var.name}-private-${local.zones[count.index]}"
    # Where the cluster may put a load balancer that only the VPC can reach.
    "kubernetes.io/role/internal-elb" = "1"
  }
}

resource "aws_subnet" "public" {
  count = length(local.zones)

  vpc_id            = aws_vpc.this.id
  availability_zone = local.zones[count.index]
  cidr_block        = cidrsubnet(local.cidr, 8, 128 + count.index)

  tags = {
    Name = "${var.name}-public-${local.zones[count.index]}"
    # Where the cluster may put a load balancer the internet can reach.
    "kubernetes.io/role/elb" = "1"
  }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.this.id
  }

  tags = { Name = "${var.name}-public" }
}

resource "aws_route_table_association" "public" {
  count = length(local.zones)

  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# The way out for what is in the private subnets: the machines pull their
# images through it. There is one, in the first zone, because each costs by
# the hour. If that zone is lost, so is the way out of the other, and a
# deployment that has to survive that makes one per zone.
resource "aws_eip" "nat" {
  domain = "vpc"

  tags = { Name = "${var.name}-nat" }
}

resource "aws_nat_gateway" "this" {
  allocation_id = aws_eip.nat.id
  subnet_id     = aws_subnet.public[0].id

  tags = { Name = var.name }

  depends_on = [aws_internet_gateway.this]
}

resource "aws_route_table" "private" {
  vpc_id = aws_vpc.this.id

  route {
    cidr_block     = "0.0.0.0/0"
    nat_gateway_id = aws_nat_gateway.this.id
  }

  tags = { Name = "${var.name}-private" }
}

resource "aws_route_table_association" "private" {
  count = length(local.zones)

  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private.id
}
