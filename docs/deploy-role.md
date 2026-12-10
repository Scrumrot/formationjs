# What whoever applies has to be allowed

A created project's Terraform (`deploy/terraform/aws`) is applied by somebody, and in an
account that is looked after that somebody is a role, which someone has to write a
policy for before the first apply. This
page is that policy: three documents to fill in and paste, and an account of how much of
each has been seen to be needed.

It is for the project as the templates make it today, with a way in that asks callers
for a certificate, which is the most that is ever made. A project created without one
needs less and is not harmed by the rest.

## How much of this has been seen

- **Seen: 134 of the 212 actions below.** A created project was applied to
  AWS and destroyed four times on 2 and 3 December 2026, in `us-east-1`, with
  certificates checked at a load balancer. CloudTrail's event history holds the 4,183
  calls the applying role made. Each distinct call was looked up in AWS's Service
  Authorization Reference for the action that allows it, since the two are often
  spelled differently: the call `GetBucketEncryption` is allowed by
  `s3:GetEncryptionConfiguration`, and a call that carries tags or a role needs the
  action for those as well.
- **Read, and seen by nothing: the other 78.** The Terraform has grown since
  those applies: a key of the project's own, log groups and the network's log, a
  password AWS keeps, two add-ons, a certificate AWS issues. What those need is read
  from what the provider does for each and from AWS's pages, and
  [the table below](#what-no-apply-has-been-seen-to-need) says why each action is
  here. No apply has made any of them.
- **Seen by nothing: where each action is allowed.** The `Resource` and `Condition` of
  every statement are written from how the Terraform names what it makes. The role that
  made the applies above was allowed more widely than this, so nothing shows that these
  are not too narrow somewhere. That is the first thing an apply under these policies
  will find, and [the last section](#finding-what-is-missing) says how to read what it
  finds.
- **Never seen: anything in GovCloud.** `PARTITION` is the one thing here that is
  spelled differently there. Whether every service asked for is there is for the apply
  to show.

## What to fill in

| Written here | Put in its place                                                                |
| ------------ | ------------------------------------------------------------------------------- |
| `PARTITION`  | `aws`, or `aws-us-gov` in GovCloud                                              |
| `REGION`     | the region in `terraform.tfvars`                                                |
| `ACCOUNT`    | the account's twelve digits                                                     |
| `NAME`       | `name` in `terraform.tfvars`, which is the project's own name unless it was set |
| `ZONE_ID`    | `zone_id` in `terraform.tfvars`. With none, take those two statements out       |

Two names are cut where `NAME` is long. The buckets are named by its first 30
characters and `-trust-`, and by its first 31 and `-logs-`: for a longer name, cut
`NAME` the same way in the four lines that name a bucket.

They are three policies and not one because a policy of one's own may hold 6,144
characters, and each is under that. Who may take the role is not here: that is the
account's to say.

## The policies

### `NAME-deploy-network`

The network, and the way in.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "Network",
      "Effect": "Allow",
      "Action": [
        "ec2:AllocateAddress",
        "ec2:AssociateRouteTable",
        "ec2:AttachInternetGateway",
        "ec2:AuthorizeSecurityGroupEgress",
        "ec2:AuthorizeSecurityGroupIngress",
        "ec2:CreateFlowLogs",
        "ec2:CreateInternetGateway",
        "ec2:CreateNatGateway",
        "ec2:CreateRoute",
        "ec2:CreateRouteTable",
        "ec2:CreateSecurityGroup",
        "ec2:CreateSubnet",
        "ec2:CreateTags",
        "ec2:CreateVpc",
        "ec2:DeleteFlowLogs",
        "ec2:DeleteInternetGateway",
        "ec2:DeleteNatGateway",
        "ec2:DeleteRouteTable",
        "ec2:DeleteSecurityGroup",
        "ec2:DeleteSubnet",
        "ec2:DeleteTags",
        "ec2:DeleteVpc",
        "ec2:DescribeAccountAttributes",
        "ec2:DescribeAddresses",
        "ec2:DescribeAddressesAttribute",
        "ec2:DescribeAvailabilityZones",
        "ec2:DescribeFlowLogs",
        "ec2:DescribeInternetGateways",
        "ec2:DescribeNatGateways",
        "ec2:DescribeNetworkAcls",
        "ec2:DescribeNetworkInterfaces",
        "ec2:DescribeRouteTables",
        "ec2:DescribeSecurityGroupRules",
        "ec2:DescribeSecurityGroups",
        "ec2:DescribeSubnets",
        "ec2:DescribeVpcAttribute",
        "ec2:DescribeVpcs",
        "ec2:DetachInternetGateway",
        "ec2:DisassociateAddress",
        "ec2:DisassociateRouteTable",
        "ec2:GetSecurityGroupsForVpc",
        "ec2:ModifyVpcAttribute",
        "ec2:ReleaseAddress",
        "ec2:RevokeSecurityGroupEgress",
        "ec2:RevokeSecurityGroupIngress"
      ],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "WayIn",
      "Effect": "Allow",
      "Action": [
        "elasticloadbalancing:AddTags",
        "elasticloadbalancing:AddTrustStoreRevocations",
        "elasticloadbalancing:CreateListener",
        "elasticloadbalancing:CreateLoadBalancer",
        "elasticloadbalancing:CreateTargetGroup",
        "elasticloadbalancing:CreateTrustStore",
        "elasticloadbalancing:DeleteListener",
        "elasticloadbalancing:DeleteLoadBalancer",
        "elasticloadbalancing:DeleteTargetGroup",
        "elasticloadbalancing:DeleteTrustStore",
        "elasticloadbalancing:DescribeCapacityReservation",
        "elasticloadbalancing:DescribeListenerAttributes",
        "elasticloadbalancing:DescribeListeners",
        "elasticloadbalancing:DescribeLoadBalancerAttributes",
        "elasticloadbalancing:DescribeLoadBalancers",
        "elasticloadbalancing:DescribeTags",
        "elasticloadbalancing:DescribeTargetGroupAttributes",
        "elasticloadbalancing:DescribeTargetGroups",
        "elasticloadbalancing:DescribeTargetHealth",
        "elasticloadbalancing:DescribeTrustStoreAssociations",
        "elasticloadbalancing:DescribeTrustStoreRevocations",
        "elasticloadbalancing:DescribeTrustStores",
        "elasticloadbalancing:ModifyListener",
        "elasticloadbalancing:ModifyLoadBalancerAttributes",
        "elasticloadbalancing:ModifyTargetGroupAttributes",
        "elasticloadbalancing:RemoveTags",
        "elasticloadbalancing:RemoveTrustStoreRevocations"
      ],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "Certificate",
      "Effect": "Allow",
      "Action": [
        "acm:AddTagsToCertificate",
        "acm:DeleteCertificate",
        "acm:DescribeCertificate",
        "acm:ListCertificates",
        "acm:ListTagsForCertificate",
        "acm:RequestCertificate"
      ],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "NamesInTheZone",
      "Effect": "Allow",
      "Action": [
        "route53:ChangeResourceRecordSets",
        "route53:GetHostedZone",
        "route53:ListResourceRecordSets"
      ],
      "Resource": "arn:PARTITION:route53:::hostedzone/ZONE_ID"
    },
    {
      "Sid": "WaitingForTheZone",
      "Effect": "Allow",
      "Action": ["route53:GetChange"],
      "Resource": "arn:PARTITION:route53:::change/*"
    }
  ]
}
```

### `NAME-deploy-cluster`

The cluster, the database, the registry and the logs.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "Cluster",
      "Effect": "Allow",
      "Action": [
        "eks:CreateAccessEntry",
        "eks:CreateAddon",
        "eks:CreateCluster",
        "eks:CreatePodIdentityAssociation",
        "eks:DeleteAddon",
        "eks:DeleteCluster",
        "eks:DeletePodIdentityAssociation",
        "eks:DescribeAddon",
        "eks:DescribeCluster",
        "eks:DescribePodIdentityAssociation",
        "eks:DescribeUpdate",
        "eks:ListAccessEntries",
        "eks:ListPodIdentityAssociations",
        "eks:TagResource",
        "eks:UntagResource",
        "eks:UpdateAddon",
        "eks:UpdateClusterConfig",
        "eks:UpdateClusterVersion",
        "eks:UpdatePodIdentityAssociation"
      ],
      "Resource": [
        "arn:PARTITION:eks:REGION:ACCOUNT:cluster/NAME",
        "arn:PARTITION:eks:REGION:ACCOUNT:addon/NAME/*",
        "arn:PARTITION:eks:REGION:ACCOUNT:podidentityassociation/NAME/*",
        "arn:PARTITION:eks:REGION:ACCOUNT:access-entry/NAME/*"
      ]
    },
    {
      "Sid": "DatabaseRead",
      "Effect": "Allow",
      "Action": [
        "rds:DescribeDBInstances",
        "rds:DescribeDBParameterGroups",
        "rds:DescribeDBParameters",
        "rds:DescribeDBSubnetGroups",
        "rds:ListTagsForResource"
      ],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "Database",
      "Effect": "Allow",
      "Action": [
        "rds:AddTagsToResource",
        "rds:CreateDBInstance",
        "rds:CreateDBParameterGroup",
        "rds:CreateDBSnapshot",
        "rds:CreateDBSubnetGroup",
        "rds:DeleteDBInstance",
        "rds:DeleteDBParameterGroup",
        "rds:DeleteDBSubnetGroup",
        "rds:ModifyDBInstance",
        "rds:ModifyDBParameterGroup",
        "rds:RemoveTagsFromResource"
      ],
      "Resource": [
        "arn:PARTITION:rds:REGION:ACCOUNT:db:NAME",
        "arn:PARTITION:rds:REGION:ACCOUNT:subgrp:NAME",
        "arn:PARTITION:rds:REGION:ACCOUNT:pg:NAME",
        "arn:PARTITION:rds:REGION:ACCOUNT:og:*",
        "arn:PARTITION:rds:REGION:ACCOUNT:snapshot:NAME-final"
      ]
    },
    {
      "Sid": "DatabasePassword",
      "Effect": "Allow",
      "Action": ["secretsmanager:CreateSecret", "secretsmanager:TagResource"],
      "Resource": "arn:PARTITION:secretsmanager:REGION:ACCOUNT:secret:rds!db-*"
    },
    {
      "Sid": "RegistrySignIn",
      "Effect": "Allow",
      "Action": ["ecr:GetAuthorizationToken"],
      "Resource": "*"
    },
    {
      "Sid": "Registry",
      "Effect": "Allow",
      "Action": [
        "ecr:BatchCheckLayerAvailability",
        "ecr:BatchGetImage",
        "ecr:CompleteLayerUpload",
        "ecr:CreateRepository",
        "ecr:DeleteRepository",
        "ecr:DescribeImages",
        "ecr:DescribeRepositories",
        "ecr:InitiateLayerUpload",
        "ecr:ListTagsForResource",
        "ecr:PutImage",
        "ecr:TagResource",
        "ecr:UntagResource",
        "ecr:UploadLayerPart"
      ],
      "Resource": "arn:PARTITION:ecr:REGION:ACCOUNT:repository/NAME"
    },
    {
      "Sid": "LogGroupsRead",
      "Effect": "Allow",
      "Action": ["logs:DescribeLogGroups"],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "LogGroups",
      "Effect": "Allow",
      "Action": [
        "logs:AssociateKmsKey",
        "logs:CreateLogGroup",
        "logs:DeleteLogGroup",
        "logs:DeleteRetentionPolicy",
        "logs:DisassociateKmsKey",
        "logs:ListTagsForResource",
        "logs:PutRetentionPolicy",
        "logs:TagResource",
        "logs:UntagResource"
      ],
      "Resource": [
        "arn:PARTITION:logs:REGION:ACCOUNT:log-group:/aws/eks/NAME/*",
        "arn:PARTITION:logs:REGION:ACCOUNT:log-group:/aws/vpc-flow-log/NAME*",
        "arn:PARTITION:logs:REGION:ACCOUNT:log-group:/aws/rds/instance/NAME/*",
        "arn:PARTITION:logs:REGION:ACCOUNT:log-group:/aws/containerinsights/NAME/*"
      ]
    }
  ]
}
```

### `NAME-deploy-identity`

The project's own roles, its key and its buckets.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ProjectRoles",
      "Effect": "Allow",
      "Action": [
        "iam:CreateRole",
        "iam:DeleteRole",
        "iam:DeleteRolePolicy",
        "iam:GetRole",
        "iam:GetRolePolicy",
        "iam:ListAttachedRolePolicies",
        "iam:ListInstanceProfilesForRole",
        "iam:ListRolePolicies",
        "iam:PutRolePolicy",
        "iam:TagRole",
        "iam:UntagRole",
        "iam:UpdateAssumeRolePolicy"
      ],
      "Resource": "arn:PARTITION:iam::ACCOUNT:role/NAME-*"
    },
    {
      "Sid": "PoliciesOfAwsForThem",
      "Effect": "Allow",
      "Action": ["iam:AttachRolePolicy", "iam:DetachRolePolicy"],
      "Resource": "arn:PARTITION:iam::ACCOUNT:role/NAME-*",
      "Condition": {
        "ArnEquals": {
          "iam:PolicyARN": [
            "arn:PARTITION:iam::aws:policy/AmazonEKSClusterPolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEKSComputePolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEKSBlockStoragePolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEKSLoadBalancingPolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEKSNetworkingPolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEKSWorkerNodeMinimalPolicy",
            "arn:PARTITION:iam::aws:policy/AmazonEC2ContainerRegistryPullOnly"
          ]
        }
      }
    },
    {
      "Sid": "HandingThemToAws",
      "Effect": "Allow",
      "Action": ["iam:PassRole"],
      "Resource": "arn:PARTITION:iam::ACCOUNT:role/NAME-*"
    },
    {
      "Sid": "RolesAwsMakesForItself",
      "Effect": "Allow",
      "Action": ["iam:CreateServiceLinkedRole"],
      "Resource": "arn:PARTITION:iam::ACCOUNT:role/aws-service-role/*",
      "Condition": {
        "StringEquals": {
          "iam:AWSServiceName": [
            "eks.amazonaws.com",
            "elasticloadbalancing.amazonaws.com",
            "rds.amazonaws.com"
          ]
        }
      }
    },
    {
      "Sid": "KeyMadeAndFound",
      "Effect": "Allow",
      "Action": ["kms:CreateKey", "kms:ListAliases"],
      "Resource": "*",
      "Condition": {
        "StringEquals": {
          "aws:RequestedRegion": "REGION"
        }
      }
    },
    {
      "Sid": "Key",
      "Effect": "Allow",
      "Action": [
        "kms:CreateAlias",
        "kms:CreateGrant",
        "kms:Decrypt",
        "kms:DeleteAlias",
        "kms:DescribeKey",
        "kms:EnableKeyRotation",
        "kms:GenerateDataKey",
        "kms:GetKeyPolicy",
        "kms:GetKeyRotationStatus",
        "kms:ListResourceTags",
        "kms:PutKeyPolicy",
        "kms:RetireGrant",
        "kms:ScheduleKeyDeletion",
        "kms:TagResource",
        "kms:UntagResource",
        "kms:UpdateAlias"
      ],
      "Resource": [
        "arn:PARTITION:kms:REGION:ACCOUNT:key/*",
        "arn:PARTITION:kms:REGION:ACCOUNT:alias/NAME"
      ]
    },
    {
      "Sid": "Buckets",
      "Effect": "Allow",
      "Action": [
        "s3:CreateBucket",
        "s3:DeleteBucket",
        "s3:DeleteBucketPolicy",
        "s3:GetAccelerateConfiguration",
        "s3:GetBucketAcl",
        "s3:GetBucketCORS",
        "s3:GetBucketLogging",
        "s3:GetBucketObjectLockConfiguration",
        "s3:GetBucketPolicy",
        "s3:GetBucketPublicAccessBlock",
        "s3:GetBucketRequestPayment",
        "s3:GetBucketTagging",
        "s3:GetBucketVersioning",
        "s3:GetBucketWebsite",
        "s3:GetEncryptionConfiguration",
        "s3:GetLifecycleConfiguration",
        "s3:GetReplicationConfiguration",
        "s3:ListBucket",
        "s3:ListBucketVersions",
        "s3:ListTagsForResource",
        "s3:PutBucketPolicy",
        "s3:PutBucketPublicAccessBlock",
        "s3:PutBucketTagging",
        "s3:PutBucketVersioning",
        "s3:PutEncryptionConfiguration",
        "s3:PutLifecycleConfiguration",
        "s3:TagResource",
        "s3:UntagResource"
      ],
      "Resource": ["arn:PARTITION:s3:::NAME-trust-*", "arn:PARTITION:s3:::NAME-logs-*"]
    },
    {
      "Sid": "WhatIsKeptInThem",
      "Effect": "Allow",
      "Action": [
        "s3:DeleteObject",
        "s3:DeleteObjectVersion",
        "s3:GetObject",
        "s3:GetObjectTagging",
        "s3:GetObjectVersion",
        "s3:PutObject",
        "s3:PutObjectTagging"
      ],
      "Resource": ["arn:PARTITION:s3:::NAME-trust-*/*", "arn:PARTITION:s3:::NAME-logs-*/*"]
    }
  ]
}
```

## What no apply has been seen to need

Each is here because the Terraform now makes something the applies of December did not,
or because CloudTrail's history could not have shown it.

| Action                                                                                                                                                                                                                                                                               | Why it is here                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ec2:CreateFlowLogs`<br>`ec2:DescribeFlowLogs`<br>`ec2:DeleteFlowLogs`                                                                                                                                                                                                               | The network's flow log (`logs.tf`)                                                                                                                                                                            |
| `ec2:DeleteTags`<br>`elasticloadbalancing:RemoveTags`<br>`rds:RemoveTagsFromResource`<br>`eks:UntagResource`<br>`iam:UntagRole`<br>`ecr:UntagResource`<br>`logs:UntagResource`<br>`kms:UntagResource`<br>`s3:UntagResource`                                                          | A tag taken off when the provider's tags change                                                                                                                                                               |
| `acm:RequestCertificate`<br>`acm:DescribeCertificate`<br>`acm:ListTagsForCertificate`<br>`acm:AddTagsToCertificate`                                                                                                                                                                  | The certificate AWS issues where `zone_id` is set (`door.tf`); the applies that were seen were handed one                                                                                                     |
| `route53:ChangeResourceRecordSets`<br>`route53:GetHostedZone`<br>`route53:ListResourceRecordSets`<br>`route53:GetChange`                                                                                                                                                             | The record that proves the name, and the name itself (`door.tf`, with `zone_id`)                                                                                                                              |
| `eks:CreateAddon`<br>`eks:DescribeAddon`<br>`eks:UpdateAddon`<br>`eks:DeleteAddon`                                                                                                                                                                                                   | The two add-ons: the containers' logs (`logs.tf`) and the database's password (`password.tf`)                                                                                                                 |
| `eks:CreatePodIdentityAssociation`<br>`eks:DescribePodIdentityAssociation`<br>`eks:UpdatePodIdentityAssociation`<br>`eks:DeletePodIdentityAssociation`<br>`eks:ListPodIdentityAssociations`                                                                                          | The role a pod reads the password by, and the one the logs are written by                                                                                                                                     |
| `eks:CreateAccessEntry`                                                                                                                                                                                                                                                              | AWS lists it for creating a cluster whose creator is its first administrator                                                                                                                                  |
| `eks:UpdateClusterConfig`<br>`eks:UpdateClusterVersion`<br>`eks:DescribeUpdate`                                                                                                                                                                                                      | A change to the cluster in place: its version, its logging                                                                                                                                                    |
| `rds:CreateDBSnapshot`                                                                                                                                                                                                                                                               | The last snapshot taken when a database that is not `disposable` is destroyed                                                                                                                                 |
| `secretsmanager:CreateSecret`<br>`secretsmanager:TagResource`                                                                                                                                                                                                                        | The password AWS makes and keeps (`manage_master_user_password`): AWS's page for it names these two, with `kms:DescribeKey`, `kms:Decrypt`, `kms:GenerateDataKey` and `kms:CreateGrant` on a key of one's own |
| `logs:CreateLogGroup`<br>`logs:DeleteLogGroup`<br>`logs:PutRetentionPolicy`<br>`logs:DeleteRetentionPolicy`<br>`logs:AssociateKmsKey`<br>`logs:DisassociateKmsKey`<br>`logs:ListTagsForResource`<br>`logs:TagResource`                                                               | The log groups (`logs.tf`), made ahead of what writes to them so that they are encrypted and kept for a time that was chosen                                                                                  |
| `iam:PutRolePolicy`<br>`iam:GetRolePolicy`<br>`iam:DeleteRolePolicy`                                                                                                                                                                                                                 | The three roles with a policy of the project's own: the flow log, the containers' logs, the password                                                                                                          |
| `iam:UpdateAssumeRolePolicy`                                                                                                                                                                                                                                                         | A change to who may take one of the project's roles                                                                                                                                                           |
| `kms:CreateKey`<br>`kms:CreateAlias`<br>`kms:DeleteAlias`<br>`kms:UpdateAlias`<br>`kms:ListAliases`<br>`kms:GetKeyPolicy`<br>`kms:GetKeyRotationStatus`<br>`kms:ListResourceTags`<br>`kms:PutKeyPolicy`<br>`kms:EnableKeyRotation`<br>`kms:ScheduleKeyDeletion`<br>`kms:TagResource` | The project's own key (`keys.tf`), where `key_arn` is not given                                                                                                                                               |
| `kms:RetireGrant`                                                                                                                                                                                                                                                                    | ECR asks it of whoever deletes a repository made under a key, by the project's README, which reads it from the provider                                                                                       |
| `s3:PutBucketTagging`<br>`s3:GetBucketTagging`                                                                                                                                                                                                                                       | A bucket's tags by the older calls: the applies that were seen tagged a bucket as it was made and read its tags with `s3:ListTagsForResource`, and a provider of another version may not                      |
| `kms:Decrypt`<br>`kms:GenerateDataKey`                                                                                                                                                                                                                                               | Writing the authorities into the bucket under that key, and the password's secret (above)                                                                                                                     |
| `s3:PutEncryptionConfiguration`<br>`s3:PutLifecycleConfiguration`<br>`s3:PutBucketPolicy`<br>`s3:DeleteBucketPolicy`<br>`s3:ListBucket`<br>`s3:ListBucketVersions`                                                                                                                   | The buckets' encryption, the time the load balancer's logs are kept, who may write them, and emptying a bucket that is destroyed                                                                              |
| `s3:PutObject`<br>`s3:GetObject`<br>`s3:GetObjectTagging`<br>`s3:PutObjectTagging`<br>`s3:GetObjectVersion`<br>`s3:DeleteObject`<br>`s3:DeleteObjectVersion`                                                                                                                         | The authorities and the revocation lists kept in the bucket: calls on an object are not in CloudTrail's event history, so these could not have been seen                                                      |

## Seen, and left out

- `acm:ImportCertificate`. The applies that were seen were handed a certificate made for
  the run, by the AWS CLI and not by Terraform. Whoever imports a certificate by hand,
  where there is no zone for AWS to prove a name in, needs it. Terraform does not.
- `sts:GetCallerIdentity`, which is every apply's first call and needs no permission.
- Four calls that were refused at the time and are still not here, made by hand from the
  AWS CLI while looking for what a destroy had left: `tagging:GetResources`,
  `secretsmanager:ListSecrets`, and `kms:ListAliases` and `iam:GetRolePolicy`, which are
  both here now for what Terraform makes.

## What is wider than it looks

- **The project's own roles can be given anything.** `iam:PutRolePolicy` on `NAME-*`
  cannot be held to what the policy says, so whoever applies can write any permission
  into a role and hand that role to the cluster or to a pod. A permissions boundary on
  the roles the Terraform makes is the usual answer. The Terraform sets none, and that
  is not built.
- **The key is every key.** The statement `Key` allows its actions on `key/*`, because a
  key's id is not known until it is made. Once it is, put its ARN there, or give the
  Terraform a key of your own (`key_arn`) and name that one from the start.
- **The network and the way in are everything in the region.** A VPC, a subnet or a load
  balancer has no name to be allowed by before it exists. Everything the Terraform makes
  is tagged `project = NAME`, which a condition could hold them to. That has not been
  tried.
- **A role is handed over to whoever asks.** `iam:PassRole` names the project's roles
  and not which service they may be handed to. AWS's pages do not say which service the
  machines' role is handed to when a cluster looks after its own machines, and the
  project's README records what was seen: allowed to hand roles to
  `eks.amazonaws.com` alone, an apply made everything but the cluster.
- **Option groups.** `Database` allows `og:*` because a database is made in the default
  option group, whose name is AWS's.

## What it does not cover

- **State kept in S3.** `versions.tf` has that backend written out behind `#`. Used, it
  needs its bucket read and written by this role as well.
- **The cluster itself.** Whoever creates the cluster is its first administrator, which
  is how `kubectl` is allowed afterwards. Nothing in IAM says so beyond
  `eks:DescribeCluster`.
- **A change in place that nobody has made.** These cover making everything, reading it
  back, the changes the applies above made, and taking it all down. A change to
  something else in place can ask for an action that is not here.

## Finding what is missing

An apply that is refused says which action and on what, in the error. After one that
got further, CloudTrail has every refusal, by the name of the session the role was taken
under:

```sh
aws cloudtrail lookup-events \
  --lookup-attributes AttributeKey=Username,AttributeValue=<the session's name> \
  --query "Events[?contains(CloudTrailEvent, 'AccessDenied')].[EventSource, EventName]" \
  --output text | sort -u
```

The same history, read without the filter, is how the list above was made, and is how
to make it again once an apply there has run: it is kept for ninety days and costs
nothing to read. Calls on an object in a bucket are not in it.

AWS also publishes a tool that reads a plan (`terraform show -json`) and writes a
policy for it, `iam-policy-autopilot`. It was not used for this page.
