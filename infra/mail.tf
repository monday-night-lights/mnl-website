# The payments inbox. bootstrap/ owns the address itself (the mail DNS record, the SES receiving rule
# and the bucket each message lands in), because those need the account owner. This is the function
# that reads new messages. See docs/backend.md.
locals {
  mail_bucket = "${local.name}-mail-${local.acct}"
}

data "archive_file" "mail" {
  type        = "zip"
  source_dir  = "${path.module}/../dist/mail"
  output_path = "${path.module}/../dist/mail.zip"
}

resource "aws_iam_role" "mail" {
  name                 = "${local.name}-mail"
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

resource "aws_iam_role_policy" "mail" {
  name = "mail"
  role = aws_iam_role.mail.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:Query"], Resource = aws_dynamodb_table.main.arn },
      { Effect = "Allow", Action = "s3:GetObject", Resource = "arn:aws:s3:::${local.mail_bucket}/*" },
      { Effect = "Allow", Action = ["logs:CreateLogStream", "logs:PutLogEvents"], Resource = "${aws_cloudwatch_log_group.mail.arn}:*" },
    ]
  })
}

resource "aws_cloudwatch_log_group" "mail" {
  name              = "/aws/lambda/${local.name}-mail"
  retention_in_days = 30
}

resource "aws_lambda_function" "mail" {
  function_name    = "${local.name}-mail"
  role             = aws_iam_role.mail.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  memory_size      = 256
  timeout          = 30
  filename         = data.archive_file.mail.output_path
  source_code_hash = data.archive_file.mail.output_base64sha256

  environment {
    variables = {
      TABLE_NAME   = aws_dynamodb_table.main.name
      ADMIN_EMAILS = var.admin_emails # so an admin paying in is never assumed to be paying for themselves
    }
  }

  logging_config {
    log_format = "Text"
    log_group  = aws_cloudwatch_log_group.mail.name
  }

  depends_on = [aws_iam_role_policy.mail]
}

resource "aws_lambda_permission" "mail_s3" {
  statement_id   = "mnl-website-mail-s3"
  function_name  = aws_lambda_function.mail.function_name
  action         = "lambda:InvokeFunction"
  principal      = "s3.amazonaws.com"
  source_arn     = "arn:aws:s3:::${local.mail_bucket}"
  source_account = local.acct
}

resource "aws_s3_bucket_notification" "mail" {
  bucket = local.mail_bucket
  lambda_function {
    lambda_function_arn = aws_lambda_function.mail.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "inbox/"
  }
  depends_on = [aws_lambda_permission.mail_s3]
}
