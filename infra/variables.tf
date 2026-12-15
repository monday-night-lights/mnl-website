variable "region" {
  type    = string
  default = "us-east-2"
}

variable "callback_urls" {
  description = "Where Cognito may send people back after sign-in (the site's sign-in page)."
  type        = list(string)
  default     = ["http://localhost:5173/auth/callback", "https://mnlhl.com/auth/callback"]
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
