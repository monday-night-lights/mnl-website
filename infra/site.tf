# The public stats site: static files in a private S3 bucket, served by
# CloudFront over HTTPS. No servers. See docs/site.md.

locals {
  site_host      = var.site_domain
  site_custom    = var.site_domain != "" && var.site_certificate_arn != ""
  site_origins   = concat(var.site_origins, local.site_host != "" ? ["https://${local.site_host}"] : [], ["https://${aws_cloudfront_distribution.site.domain_name}"])
  # Every place the site can live gets a sign-in return page (site/auth.html) and a sign-out landing page.
  callback_urls = distinct(concat(var.callback_urls, [for o in local.site_origins : "${o}/auth.html"]))
  logout_urls   = distinct(concat(var.logout_urls, [for o in local.site_origins : "${o}/"]))
}

resource "aws_s3_bucket" "site" {
  bucket = "${local.name}-site-${local.acct}"
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "site" {
  name                              = "${local.name}-site"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Browser security headers on every response. The page scripts still use a few inline handlers,
# so script-src allows 'unsafe-inline'; connect-src and img-src still stop a stolen token being sent anywhere else.
resource "aws_cloudfront_response_headers_policy" "site" {
  name = "${local.name}-security-headers"

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = false
      override                   = true
    }
    content_type_options { override = true }
    frame_options {
      frame_option = "SAMEORIGIN" # the scorekeeper page previews the overlay in a same-site frame
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
    content_security_policy {
      override = true
      content_security_policy = join("; ", [
        "default-src 'self'",
        "script-src 'self' 'unsafe-inline'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com",
        "img-src 'self' data: blob:",
        "frame-src 'self' https://player.twitch.tv", # the overlay previews, and the stream on Finals nights
        "connect-src 'self' https://*.lambda-url.${var.region}.on.aws https://*.auth.${var.region}.amazoncognito.com",
        "frame-ancestors 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "object-src 'none'",
      ])
    }
  }
}

# Calendar feeds are cached for 5 minutes. The query string is part of the cache key because
# ?alert=60 changes the file (it adds a reminder).
resource "aws_cloudfront_cache_policy" "calendar" {
  name        = "${local.name}-calendar"
  default_ttl = 300
  min_ttl     = 0
  max_ttl     = 600

  parameters_in_cache_key_and_forwarded_to_origin {
    enable_accept_encoding_gzip   = true
    enable_accept_encoding_brotli = false
    cookies_config { cookie_behavior = "none" }
    headers_config { header_behavior = "none" }
    query_strings_config { query_string_behavior = "all" }
  }
}

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  default_root_object = "index.html"
  price_class         = "PriceClass_100" # US, Canada and Europe edges: the cheapest tier
  aliases             = local.site_custom ? [var.site_domain] : []
  comment             = "mnl-website public site"

  origin {
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_id                = "site"
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }

  # The calendar function, reached only for calendar subscriptions so the address people add to their calendar
  # is on the league's own domain (https://<site>/calendar/...) and not a long AWS address.
  origin {
    domain_name = trimsuffix(trimprefix(aws_lambda_function_url.calendar.function_url, "https://"), "/")
    origin_id   = "api"
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  default_cache_behavior {
    target_origin_id       = "site"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    # AWS "CachingOptimized"; the deploy invalidates after each upload.
    cache_policy_id = "658327ea-f89d-4fab-a63d-7e88639e58f6"
  }

  # Calendar feeds. The API sets the cache time (5 minutes); nothing is forwarded to it.
  ordered_cache_behavior {
    path_pattern           = "calendar/*"
    target_origin_id       = "api"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = false # the API already compresses
    cache_policy_id        = aws_cloudfront_cache_policy.calendar.id
  }

  # Photos change when a player uploads one, so they are never cached at the edge
  # (the browser keeps them for 5 minutes via the object's Cache-Control).
  ordered_cache_behavior {
    path_pattern           = "players/*"
    target_origin_id       = "site"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = false
    cache_policy_id        = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # AWS "CachingDisabled"
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate {
    cloudfront_default_certificate = local.site_custom ? null : true
    acm_certificate_arn            = local.site_custom ? var.site_certificate_arn : null
    ssl_support_method             = local.site_custom ? "sni-only" : null
    minimum_protocol_version       = local.site_custom ? "TLSv1.2_2021" : null
  }
}

# Only this distribution may read the bucket.
resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "CloudFrontRead"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.site.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } }
    }]
  })
}

# Tells the pages where the API is, so no address is typed into the code.
resource "aws_s3_object" "config" {
  bucket        = aws_s3_bucket.site.id
  key           = "config.js"
  content_type  = "application/javascript"
  cache_control = "no-cache"
  content = "window.MNL = ${jsonencode({
    apiUrl = trimsuffix(aws_lambda_function_url.api.function_url, "/")
    auth = {
      domain   = "https://${aws_cognito_user_pool_domain.main.domain}.auth.${var.region}.amazoncognito.com"
      clientId = aws_cognito_user_pool_client.web.id
    }
  })};\n"
}
