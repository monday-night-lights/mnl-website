variable "region" {
  type    = string
  default = "us-east-2"
}

variable "callback_urls" {
  description = "Where Cognito may send people back after sign-in (the site's sign-in page)."
  type        = list(string)
  default     = ["http://localhost:5173/auth.html"]
}

variable "logout_urls" {
  type    = list(string)
  default = ["http://localhost:5173/", "https://mnlhl.com/"]
}

variable "site_origins" {
  description = "Web origins allowed to call the API from a browser."
  type        = list(string)
  default     = ["http://localhost:5173", "https://mnlhl.com", "https://www.mnlhl.com"]
}

variable "admin_emails" {
  description = "Comma-separated emails that count as commissioner (can link players to logins)."
  type        = string
  default     = ""
}

variable "google_client_id" {
  description = "Google OAuth client id. Leave empty to turn Sign in with Google off."
  type        = string
  default     = ""
}

variable "google_client_secret" {
  type      = string
  default   = ""
  sensitive = true
}

variable "apple_services_id" {
  description = "Sign in with Apple Services ID (e.g. com.mnlhl.signin). Leave empty to turn Sign in with Apple off."
  type        = string
  default     = ""
}

variable "apple_team_id" {
  type    = string
  default = ""
}

variable "apple_key_id" {
  type    = string
  default = ""
}

variable "apple_private_key" {
  description = "Contents of the AuthKey_XXXX.p8 file."
  type        = string
  default     = ""
  sensitive   = true
}

variable "site_domain" {
  description = "Address the public site answers on, e.g. beta.mnlhl.com. Leave empty to use the CloudFront address."
  type        = string
  default     = ""
}

variable "site_certificate_arn" {
  description = "ACM certificate (in us-east-1) covering site_domain. Needed only when site_domain is set."
  type        = string
  default     = ""
}

variable "ses_from_email" {
  description = "Address sign-in codes are sent from, e.g. no-reply@mnlhl.com. Its domain must be verified in SES (see bootstrap/). Empty leaves the pool on Cognito's own sender, which cannot send one-time-code emails."
  type        = string
  default     = ""
}
