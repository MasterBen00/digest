// Bindings and secrets that `wrangler types` can't see (secrets, optional R2).
interface Env {
  APP_PASSWORD: string
  SESSION_SECRET: string
  RAW?: R2Bucket
  RESEND_API_KEY?: string
  DIGEST_NOTIFICATION_FROM?: string
  DIGEST_NOTIFICATION_TO?: string
  DIGEST_PUBLIC_URL?: string
}
