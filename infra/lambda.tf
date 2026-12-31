# The whole API is one function. `npm run build:lambda` writes dist/lambda/index.mjs first.
data "archive_file" "api" {
  type        = "zip"
  source_dir  = "${path.module}/../dist/lambda"
  output_path = "${path.module}/../dist/api.zip"
}

resource "aws_iam_role" "api" {
  name                 = "${local.name}-api"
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

resource "aws_iam_role_policy" "api" {
  name = "api"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query", "dynamodb:BatchWriteItem"]
        Resource = aws_dynamodb_table.main.arn
      },
      {
        # Player photos (players/<id>.jpg) and uploaded team logos (team-logos/*.png) in the site bucket.
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:DeleteObject"]
        Resource = [
          "${aws_s3_bucket.site.arn}/players/*",
          "${aws_s3_bucket.site.arn}/team-logos/*",
        ]
      },
      {
        # Linking a player's email in People creates their login.
        Effect   = "Allow"
        Action   = ["cognito-idp:AdminCreateUser", "cognito-idp:AdminGetUser"]
        Resource = aws_cognito_user_pool.main.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.api.arn}:*"
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/${local.name}-api"
  retention_in_days = 30
}

resource "aws_lambda_function" "api" {
  function_name    = "${local.name}-api"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  memory_size      = 512
  timeout          = 15
  # Caps how many copies run at once, so a flood of requests cannot run up a bill. -1 leaves it uncapped.
  reserved_concurrent_executions = var.api_max_concurrency
  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256

  environment {
    variables = {
      TABLE_NAME          = aws_dynamodb_table.main.name
      USER_POOL_ID        = aws_cognito_user_pool.main.id
      USER_POOL_CLIENT_ID = aws_cognito_user_pool_client.web.id
      ADMIN_EMAILS        = var.admin_emails
      SITE_BUCKET         = aws_s3_bucket.site.id
      SITE_URL            = var.site_domain == "" ? "" : "https://${var.site_domain}" # team logos on the Elo picture
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  depends_on = [aws_iam_role_policy.api]
}

# A public HTTPS address for the function, free of charge. Reads are open to
# everyone; the function itself checks the Cognito token on anything that writes.
resource "aws_lambda_function_url" "api" {
  function_name      = aws_lambda_function.api.function_name
  authorization_type = "NONE"

  cors {
    allow_origins = local.site_origins
    allow_methods = ["GET", "POST", "PUT", "PATCH", "DELETE"]
    allow_headers = ["authorization", "content-type"]
    max_age       = 86400
  }
}

# The function URL resource already adds the public lambda:InvokeFunctionUrl
# statement itself. Lambda also needs lambda:InvokeFunction for URL calls.
resource "aws_lambda_permission" "url_invoke_function" {
  statement_id             = "mnl-website-url-invoke-function"
  function_name            = aws_lambda_function.api.function_name
  action                   = "lambda:InvokeFunction"
  principal                = "*"
  invoked_via_function_url = true
}

# A second copy of the same code that only serves the calendar feeds, which the site's own domain
# reaches through CloudFront (/calendar/...). It is separate from the API so the site does not depend on
# the API's address, and it only gets what the feeds read: the table.
resource "aws_lambda_function" "calendar" {
  function_name    = "${local.name}-calendar"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  memory_size      = 256
  timeout          = 10
  filename         = data.archive_file.api.output_path
  source_code_hash = data.archive_file.api.output_base64sha256

  environment {
    variables = {
      TABLE_NAME = aws_dynamodb_table.main.name
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.api.name
  }

  depends_on = [aws_iam_role_policy.api]
}

resource "aws_lambda_function_url" "calendar" {
  function_name      = aws_lambda_function.calendar.function_name
  authorization_type = "NONE"
}

resource "aws_lambda_permission" "calendar_url_invoke_function" {
  statement_id             = "mnl-website-calendar-url-invoke-function"
  function_name            = aws_lambda_function.calendar.function_name
  action                   = "lambda:InvokeFunction"
  principal                = "*"
  invoked_via_function_url = true
}
