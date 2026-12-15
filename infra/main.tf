# The league site's backend: one DynamoDB table, one Lambda (behind a Function
# URL) and a Cognito user pool for sign-in. Everything is named mnl-website-*
# and tagged Project=mnl-website, which is all the GitHub deploy role may touch.
#
# State lives in the bucket made by bootstrap/. Pass it on init:
#   tofu init -backend-config="bucket=mnl-website-tfstate-<acct>" -backend-config="region=us-east-2"

terraform {
  required_version = ">= 1.10"

  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.4" }
  }

  backend "s3" {
    key          = "api/terraform.tfstate"
    use_lockfile = true
    encrypt      = true
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = { Project = "mnl-website" } }
}

data "aws_caller_identity" "me" {}

locals {
  acct = data.aws_caller_identity.me.account_id
  name = "mnl-website"
}
