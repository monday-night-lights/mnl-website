# On-demand billing: a league night is a few thousand requests, which costs
# pennies, and nothing has to be sized or tuned.
resource "aws_dynamodb_table" "main" {
  name         = "${local.name}-league"
  billing_mode = "PAY_PER_REQUEST"
  hash_key     = "PK"
  range_key    = "SK"

  attribute {
    name = "PK"
    type = "S"
  }
  attribute {
    name = "SK"
    type = "S"
  }

  point_in_time_recovery { enabled = true }
  deletion_protection_enabled = true
  tags                        = { Project = "mnl-website" }
}
