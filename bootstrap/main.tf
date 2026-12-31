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

variable "mail_domain" {
  description = "Domain the sign-in emails come from. Its DNS must be in Route 53 in this account. Set to \"\" to skip email setup."
  type        = string
  default     = "mnlhl.com"
}

variable "budget_email" {
  description = "Email that gets a warning when the account's monthly AWS bill passes the limit. Leave empty to skip the budget."
  type        = string
  default     = ""
}

variable "budget_limit_usd" {
  type    = number
  default = 10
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

# Sign-in code emails. Cognito's emailed one-time codes must be sent through Amazon SES.
# This verifies the domain (DKIM records go into Route 53 automatically). SES also starts every
# account in a "sandbox": see the README steps for requesting production access.
data "aws_route53_zone" "mail" {
  count        = var.mail_domain == "" ? 0 : 1
  name         = var.mail_domain
  private_zone = false
}

resource "aws_sesv2_email_identity" "mail" {
  count          = var.mail_domain == "" ? 0 : 1
  email_identity = var.mail_domain
  dkim_signing_attributes { next_signing_key_length = "RSA_2048_BIT" }
}

resource "aws_route53_record" "mail_dkim" {
  count   = var.mail_domain == "" ? 0 : 3
  zone_id = data.aws_route53_zone.mail[0].zone_id
  name    = "${aws_sesv2_email_identity.mail[0].dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.mail_domain}"
  type    = "CNAME"
  ttl     = 600
  records = ["${aws_sesv2_email_identity.mail[0].dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"]
}

# The payments inbox: Venmo and PayPal "paid you" emails forwarded to payments@pay.<mail_domain>
# are stored in a private bucket, where the deployed mail function picks them up. It lives on its own
# subdomain so no existing email is touched. Note SES allows one active receipt rule set per region.
variable "payments_subdomain" {
  description = "Subdomain of mail_domain that receives forwarded payment emails."
  type        = string
  default     = "pay"
}

locals {
  inbox         = var.mail_domain == "" ? 0 : 1
  inbox_domain  = "${var.payments_subdomain}.${var.mail_domain}"
  inbox_address = "payments@${local.inbox_domain}"
}

resource "aws_s3_bucket" "mail" {
  count  = local.inbox
  bucket = "mnl-website-mail-${local.acct}"
}
resource "aws_s3_bucket_public_access_block" "mail" {
  count                   = local.inbox
  bucket                  = aws_s3_bucket.mail[0].id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}
resource "aws_s3_bucket_lifecycle_configuration" "mail" {
  count  = local.inbox
  bucket = aws_s3_bucket.mail[0].id
  rule {
    id     = "forget-old-mail"
    status = "Enabled"
    filter {}
    expiration { days = 30 }
  }
}
resource "aws_s3_bucket_policy" "mail" {
  count  = local.inbox
  bucket = aws_s3_bucket.mail[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "SesStoresMail"
      Effect    = "Allow"
      Principal = { Service = "ses.amazonaws.com" }
      Action    = "s3:PutObject"
      Resource  = "${aws_s3_bucket.mail[0].arn}/inbox/*"
      Condition = { StringEquals = { "AWS:SourceAccount" = local.acct } }
    }]
  })
}

resource "aws_route53_record" "mail_inbox" {
  count   = local.inbox
  zone_id = data.aws_route53_zone.mail[0].zone_id
  name    = local.inbox_domain
  type    = "MX"
  ttl     = 600
  records = ["10 inbound-smtp.${local.r}.amazonaws.com"]
}

resource "aws_ses_receipt_rule_set" "mail" {
  count         = local.inbox
  rule_set_name = "mnl-website-inbound"
}
resource "aws_ses_receipt_rule" "payments" {
  count         = local.inbox
  name          = "mnl-website-payments"
  rule_set_name = aws_ses_receipt_rule_set.mail[0].rule_set_name
  recipients    = [local.inbox_address]
  enabled       = true
  scan_enabled  = true # adds the sender checks and virus verdict the mail function relies on
  s3_action {
    bucket_name       = aws_s3_bucket.mail[0].id
    object_key_prefix = "inbox/"
    position          = 1
  }
  depends_on = [aws_s3_bucket_policy.mail]
}
resource "aws_ses_active_receipt_rule_set" "mail" {
  count         = local.inbox
  rule_set_name = aws_ses_receipt_rule_set.mail[0].rule_set_name
  depends_on    = [aws_ses_receipt_rule.payments]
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
      { Sid = "OwnSitePhotos", Effect = "Allow", Action = ["s3:PutObject", "s3:DeleteObject"],
      Resource = ["arn:aws:s3:::mnl-website-site-*/players/*", "arn:aws:s3:::mnl-website-site-*/team-logos/*"] },
      { Sid = "OwnMailRead", Effect = "Allow", Action = "s3:GetObject", Resource = "arn:aws:s3:::mnl-website-mail-*/*" },
      # Lets the morning schedule start the Slack function.
      { Sid = "StartSlackPost", Effect = "Allow", Action = "lambda:InvokeFunction",
      Resource = "arn:aws:lambda:${local.r}:${local.acct}:function:mnl-website-slack" },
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
      # The deploy only connects the mail bucket (made here) to its function; it cannot read the mail.
      { Sid = "MailBucketTrigger", Effect = "Allow", Action = ["s3:ListBucket", "s3:GetBucketLocation", "s3:GetBucketNotification", "s3:PutBucketNotification"],
      Resource = "arn:aws:s3:::mnl-website-mail-*" },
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
      # Lets the pool send its emails through the verified SES identity (Cognito makes its own service-linked role).
      { Sid = "SesReadIdentity", Effect = "Allow", Action = ["ses:GetIdentityVerificationAttributes", "ses:GetEmailIdentity", "ses:ListIdentities"], Resource = "*" },
      { Sid = "CognitoEmailServiceRole", Effect = "Allow", Action = "iam:CreateServiceLinkedRole",
        Resource = "arn:aws:iam::${local.acct}:role/aws-service-role/email.cognito-idp.amazonaws.com/AWSServiceRoleForAmazonCognitoIdpEmailService",
      Condition = { StringEquals = { "iam:AWSServiceName" = "email.cognito-idp.amazonaws.com" } } },
      { Sid = "ReadBoundary", Effect = "Allow", Action = ["iam:GetPolicy", "iam:GetPolicyVersion"], Resource = aws_iam_policy.boundary.arn },
      { Sid = "PassOwnRolesToLambdaOnly", Effect = "Allow", Action = "iam:PassRole", Resource = "arn:aws:iam::${local.acct}:role/mnl-website-*",
      Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } } },
      { Sid = "PassScheduleRoleToSchedulerOnly", Effect = "Allow", Action = "iam:PassRole", Resource = "arn:aws:iam::${local.acct}:role/mnl-website-slack-schedule",
      Condition = { StringEquals = { "iam:PassedToService" = "scheduler.amazonaws.com" } } },
      { Sid = "Schedules", Effect = "Allow", Action = ["scheduler:CreateSchedule", "scheduler:GetSchedule", "scheduler:UpdateSchedule", "scheduler:DeleteSchedule"],
      Resource = "arn:aws:scheduler:${local.r}:${local.acct}:schedule/default/mnl-website-*" },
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

# A cheap tripwire: emails you if the bill is heading past the limit (this site should cost about $0-1 a month).
resource "aws_budgets_budget" "monthly" {
  count        = var.budget_email == "" ? 0 : 1
  name         = "mnl-website-monthly"
  budget_type  = "COST"
  limit_amount = tostring(var.budget_limit_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 80
    threshold_type             = "PERCENTAGE"
    notification_type          = "ACTUAL"
    subscriber_email_addresses = [var.budget_email]
  }
  notification {
    comparison_operator        = "GREATER_THAN"
    threshold                  = 100
    threshold_type             = "PERCENTAGE"
    notification_type          = "FORECASTED"
    subscriber_email_addresses = [var.budget_email]
  }
}

output "payments_address" { value = local.inbox == 0 ? "" : local.inbox_address }
output "deploy_role_arn" { value = aws_iam_role.deploy.arn }
output "state_bucket_name" { value = aws_s3_bucket.state.id }
output "region" { value = var.region }
