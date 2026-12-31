# The morning Slack posts (src/slack/post.ts): game-day schedule and Elo ratings.
# Nothing here exists until the SLACK_WEBHOOK_URL repository secret is set. Before setting it,
# apply bootstrap/ once so the deploy role may create the schedule. See docs/slack.md.

variable "slack_webhook_url" {
  description = "Slack incoming webhook for the channel the posts go to. Empty leaves the posts off."
  type        = string
  default     = ""
  sensitive   = true
}

locals {
  slack = nonsensitive(var.slack_webhook_url != "") ? 1 : 0
}

data "archive_file" "slack" {
  type        = "zip"
  source_dir  = "${path.module}/../dist/slack"
  output_path = "${path.module}/../dist/slack.zip"
}

resource "aws_iam_role" "slack" {
  count                = local.slack
  name                 = "${local.name}-slack"
  permissions_boundary = "arn:aws:iam::${local.acct}:policy/mnl-website-permissions-boundary"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy" "slack" {
  count = local.slack
  name  = "slack"
  role  = aws_iam_role.slack[0].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:Query"], Resource = aws_dynamodb_table.main.arn },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.slack[0].arn}:*" },
    ]
  })
}

resource "aws_cloudwatch_log_group" "slack" {
  count             = local.slack
  name              = "/aws/lambda/${local.name}-slack"
  retention_in_days = 30
}

resource "aws_lambda_function" "slack" {
  count            = local.slack
  function_name    = "${local.name}-slack"
  role             = aws_iam_role.slack[0].arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  memory_size      = 256
  timeout          = 30
  filename         = data.archive_file.slack.output_path
  source_code_hash = data.archive_file.slack.output_base64sha256

  environment {
    variables = {
      TABLE_NAME        = aws_dynamodb_table.main.name
      SLACK_WEBHOOK_URL = var.slack_webhook_url
      SITE_URL          = var.site_domain == "" ? "" : "https://${var.site_domain}"
      API_URL           = aws_lambda_function_url.api.function_url # draws the Elo picture
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.slack[0].name
  }

  depends_on = [aws_iam_role_policy.slack]
}

# A failed run is not retried: a retry would repeat whatever had already been posted.
resource "aws_lambda_function_event_invoke_config" "slack" {
  count                  = local.slack
  function_name          = aws_lambda_function.slack[0].function_name
  maximum_retry_attempts = 0
}

resource "aws_iam_role" "slack_schedule" {
  count                = local.slack
  name                 = "${local.name}-slack-schedule"
  permissions_boundary = "arn:aws:iam::${local.acct}:policy/mnl-website-permissions-boundary"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "scheduler.amazonaws.com" }
      Action    = "sts:AssumeRole"
      Condition = { StringEquals = { "aws:SourceAccount" = local.acct } }
    }]
  })
}

resource "aws_iam_role_policy" "slack_schedule" {
  count = local.slack
  name  = "invoke"
  role  = aws_iam_role.slack_schedule[0].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.slack[0].arn }]
  })
}

resource "aws_scheduler_schedule" "slack" {
  count                        = local.slack
  name                         = "${local.name}-slack-morning"
  schedule_expression          = "cron(0 8 * * ? *)"
  schedule_expression_timezone = "America/Detroit"

  flexible_time_window {
    mode = "OFF"
  }

  target {
    arn      = aws_lambda_function.slack[0].arn
    role_arn = aws_iam_role.slack_schedule[0].arn
    input    = jsonencode({})
    retry_policy {
      maximum_retry_attempts = 0
    }
  }

  depends_on = [aws_iam_role_policy.slack_schedule]
}
