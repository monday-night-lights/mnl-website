output "api_url" { value = aws_lambda_function_url.api.function_url }
output "user_pool_id" { value = aws_cognito_user_pool.main.id }
output "user_pool_client_id" { value = aws_cognito_user_pool_client.web.id }
output "sign_in_domain" { value = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${var.region}.amazoncognito.com" }
output "table_name" { value = aws_dynamodb_table.main.name }
# Paste this into the Google OAuth client's "Authorized redirect URIs".
output "google_redirect_uri" { value = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${var.region}.amazoncognito.com/oauth2/idpresponse" }
output "site_bucket" { value = aws_s3_bucket.site.id }
output "site_distribution_id" { value = aws_cloudfront_distribution.site.id }
# Point beta.mnlhl.com at this with a CNAME once the certificate is in place.
output "site_cloudfront_domain" { value = aws_cloudfront_distribution.site.domain_name }
