# One-time setup: lets GitHub Actions in monday-night-lights/mnl-website deploy
# this project's AWS resources with short-lived credentials (no stored keys).
# Run once from your computer with your own AWS login:  tofu init && tofu apply
# Creates only new mnl-website-* resources; does not change anything existing.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

variable "region" {
  type    = string
  default = "us-east-2"
}

variable "create_github_oidc_provider" {
  description = "false if IAM > Identity providers already lists token.actions.githubusercontent.com"
  type        = bool
  default     = true
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "mnl-website" } }
}

data "aws_caller_identity" "me" {}

locals {
  acct = data.aws_caller_identity.me.account_id
  r    = var.region
  # GitHub's subject format for repos created after July 2026 includes permanent IDs.
  subs = [
    "repo:monday-night-lights@26492656/mnl-website@1498285485:ref:refs/heads/main",
    "repo:monday-night-lights@26492656/mnl-website@1498285485:environment:production",
    "repo:monday-night-lights/mnl-website:ref:refs/heads/main",
    "repo:monday-night-lights/mnl-website:environment:production",
  ]
  oidc_arn = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : "arn:aws:iam::${local.acct}:oidc-provider/token.actions.githubusercontent.com"
}

resource "aws_iam_openid_connect_provider" "github" {
  count          = var.create_github_oidc_provider ? 1 : 0
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# Private bucket for the main app's OpenTofu state.
resource "aws_s3_bucket" "state" {
  bucket = "mnl-website-tfstate-${local.acct}"
  lifecycle { prevent_destroy = true }
}
resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}
resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Ceiling for any role the deploy creates (e.g. the Lambda's own role).
resource "aws_iam_policy" "boundary" {
  name = "mnl-website-permissions-boundary"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "OwnTables", Effect = "Allow", Action = "dynamodb:*",
      Resource = ["arn:aws:dynamodb:${local.r}:${local.acct}:table/mnl-website-*", "arn:aws:dynamodb:${local.r}:${local.acct}:table/mnl-website-*/*"] },
      { Sid = "OwnLogs", Effect = "Allow", Action = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      Resource = ["arn:aws:logs:${local.r}:${local.acct}:log-group:/aws/lambda/mnl-website-*", "arn:aws:logs:${local.r}:${local.acct}:log-group:/aws/lambda/mnl-website-*:*"] },
      { Sid      = "OwnUserPoolAdmin", Effect = "Allow",
        Action   = ["cognito-idp:Admin*", "cognito-idp:ListUsers", "cognito-idp:ListUsersInGroup", "cognito-idp:ListGroups"],
        Resource = "arn:aws:cognito-idp:${local.r}:${local.acct}:userpool/*",
      Condition = { StringEquals = { "aws:ResourceTag/Project" = "mnl-website" } } },
    ]
  })
}

# What the GitHub deploy may do: only mnl-website-* things in this region.
resource "aws_iam_policy" "deploy" {
  name = "mnl-website-github-deploy"
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Sid = "StateList", Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketVersioning"], Resource = aws_s3_bucket.state.arn },
      { Sid = "StateObjects", Effect = "Allow", Action = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource = "${aws_s3_bucket.state.arn}/*" },
      { Sid = "SiteBucket", Effect = "Allow", Action = "s3:*",
      Resource = ["arn:aws:s3:::mnl-website-site-*", "arn:aws:s3:::mnl-website-site-*/*"] },
      # CloudFront cannot limit "create" to a name, so this covers CloudFront only (it grants nothing else).
      { Sid = "SiteCloudFront", Effect = "Allow", Action = "cloudfront:*", Resource = "*" },
      { Sid = "Lambda", Effect = "Allow", Action = "lambda:*",
      Resource = ["arn:aws:lambda:${local.r}:${local.acct}:function:mnl-website-*", "arn:aws:lambda:${local.r}:${local.acct}:function:mnl-website-*:*"] },
      { Sid = "DynamoDB", Effect = "Allow", Action = "dynamodb:*",
      Resource = ["arn:aws:dynamodb:${local.r}:${local.acct}:table/mnl-website-*", "arn:aws:dynamodb:${local.r}:${local.acct}:table/mnl-website-*/*"] },
      { Sid = "Logs", Effect = "Allow", Action = "logs:*",
      Resource = ["arn:aws:logs:${local.r}:${local.acct}:log-group:/aws/lambda/mnl-website-*", "arn:aws:logs:${local.r}:${local.acct}:log-group:/aws/lambda/mnl-website-*:*"] },
      { Sid = "LogsDescribe", Effect = "Allow", Action = "logs:DescribeLogGroups", Resource = "*" },
      { Sid = "CognitoCreateTagged", Effect = "Allow", Action = ["cognito-idp:CreateUserPool", "cognito-idp:TagResource"], Resource = "*",
      Condition = { StringEquals = { "aws:RequestTag/Project" = "mnl-website" } } },
      { Sid = "CognitoManageTagged", Effect = "Allow", Action = "cognito-idp:*", Resource = "arn:aws:cognito-idp:${local.r}:${local.acct}:userpool/*",
      Condition = { StringEquals = { "aws:ResourceTag/Project" = "mnl-website" } } },
      { Sid = "CognitoRead", Effect = "Allow", Action = ["cognito-idp:DescribeUserPoolDomain", "cognito-idp:ListUserPools"], Resource = "*" },
      { Sid      = "CreateRolesOnlyWithBoundary", Effect = "Allow",
        Action   = ["iam:CreateRole", "iam:PutRolePermissionsBoundary", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy"],
        Resource = "arn:aws:iam::${local.acct}:role/mnl-website-*",
      Condition = { StringEquals = { "iam:PermissionsBoundary" = aws_iam_policy.boundary.arn } } },
      { Sid = "ManageOwnRoles", Effect = "Allow",
        Action = ["iam:GetRole", "iam:DeleteRole", "iam:UpdateRole", "iam:UpdateAssumeRolePolicy", "iam:TagRole", "iam:UntagRole",
        "iam:GetRolePolicy", "iam:DeleteRolePolicy", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListInstanceProfilesForRole"],
      Resource = "arn:aws:iam::${local.acct}:role/mnl-website-*" },
      { Sid = "ReadBoundary", Effect = "Allow", Action = ["iam:GetPolicy", "iam:GetPolicyVersion"], Resource = aws_iam_policy.boundary.arn },
      { Sid = "PassOwnRolesToLambdaOnly", Effect = "Allow", Action = "iam:PassRole", Resource = "arn:aws:iam::${local.acct}:role/mnl-website-*",
      Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } } },
    ]
  })
}

# The role GitHub Actions signs in as: this repo only, main branch or production env.
resource "aws_iam_role" "deploy" {
  name                 = "GitHubActions-mnl-website-deploy"
  max_session_duration = 3600
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = local.oidc_arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = { "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com" }
        StringLike   = { "token.actions.githubusercontent.com:sub" = local.subs }
      }
    }]
  })
}

resource "aws_iam_role_policy_attachment" "deploy" {
  role       = aws_iam_role.deploy.name
  policy_arn = aws_iam_policy.deploy.arn
}

output "deploy_role_arn" { value = aws_iam_role.deploy.arn }
output "state_bucket_name" { value = aws_s3_bucket.state.id }
output "region" { value = var.region }
