# Sign-in. Essentials tier: free for the first 10,000 monthly active users.
# People sign in with Google or an emailed one-time code; we never store a password.
resource "aws_cognito_user_pool" "main" {
  name                = local.name
  user_pool_tier      = "ESSENTIALS"
  username_attributes = ["email"]
  # Stops a bad apply from deleting every login.
  deletion_protection = "ACTIVE"

  auto_verified_attributes = ["email"]
  mfa_configuration        = "OFF"

  # No sign-up: the commissioner creates every login (linking a player's email in People does it,
  # or `npm run create:logins` for everyone at once).
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  # Choice-based sign-in: emailed code first. Cognito requires PASSWORD to be listed too;
  # the sign-in page just doesn't offer it.
  sign_in_policy {
    allowed_first_auth_factors = ["EMAIL_OTP", "PASSWORD"]
  }

  # Emailed one-time codes must go through Amazon SES (Cognito's own sender cannot send them).
  # With ses_from_email empty the pool falls back to Cognito's sender: Google sign-in still works,
  # but emailed codes do not.
  email_configuration {
    email_sending_account = var.ses_from_email == "" ? "COGNITO_DEFAULT" : "DEVELOPER"
    from_email_address    = var.ses_from_email == "" ? null : "MNL Hockey <${var.ses_from_email}>"
    source_arn            = var.ses_from_email == "" ? null : "arn:aws:ses:${var.region}:${local.acct}:identity/${split("@", var.ses_from_email)[1]}"
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  tags = { Project = "mnl-website" }
}

resource "aws_cognito_identity_provider" "google" {
  count         = var.google_client_id == "" ? 0 : 1
  user_pool_id  = aws_cognito_user_pool.main.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }

  attribute_mapping = {
    email          = "email"
    email_verified = "email_verified"
    name           = "name"
    username = "sub"
  }
}

# Microsoft, for personal accounts (Outlook, Hotmail, Live). Free; no developer fee.
# The issuer is Microsoft's consumer tenant, so work and school accounts cannot sign in.
resource "aws_cognito_identity_provider" "microsoft" {
  count         = var.microsoft_client_id == "" ? 0 : 1
  user_pool_id  = aws_cognito_user_pool.main.id
  provider_name = "Microsoft"
  provider_type = "OIDC"

  provider_details = {
    client_id                 = var.microsoft_client_id
    client_secret             = var.microsoft_client_secret
    authorize_scopes          = "openid email profile"
    attributes_request_method = "GET"
    oidc_issuer               = "https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0"
  }

  attribute_mapping = {
    email = "email"
    name  = "name"
  }
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "${local.name}-web"
  user_pool_id = aws_cognito_user_pool.main.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = local.callback_urls
  logout_urls                          = local.logout_urls
  supported_identity_providers         = concat(["COGNITO"], var.google_client_id == "" ? [] : ["Google"], var.microsoft_client_id == "" ? [] : ["Microsoft"])
  explicit_auth_flows                  = ["ALLOW_USER_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"

  id_token_validity      = 60
  access_token_validity  = 60
  refresh_token_validity = 30
  token_validity_units {
    id_token      = "minutes"
    access_token  = "minutes"
    refresh_token = "days"
  }

  depends_on = [aws_cognito_identity_provider.google, aws_cognito_identity_provider.microsoft]
}

# Cognito-hosted sign-in page at https://<domain>.auth.<region>.amazoncognito.com
resource "aws_cognito_user_pool_domain" "main" {
  domain                = "${local.name}-${local.acct}"
  user_pool_id          = aws_cognito_user_pool.main.id
  managed_login_version = 2
}

resource "aws_cognito_managed_login_branding" "main" {
  client_id                   = aws_cognito_user_pool_client.web.id
  user_pool_id                = aws_cognito_user_pool.main.id
  use_cognito_provided_values = true
  depends_on                  = [aws_cognito_user_pool_domain.main]
}
