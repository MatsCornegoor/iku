import { z } from 'zod'

const optional = z.string().trim().transform((v) => v || undefined).optional()

const envSchema = z.object({
  LIBSQL_URL: z.string().trim().default('file:./data/cms.db'),
  LIBSQL_AUTH_TOKEN: optional,
  S3_ENDPOINT: optional,
  /** Only when browsers reach storage at another address than the server does (Docker + MinIO). */
  S3_PUBLIC_ENDPOINT: optional,
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: optional,
  S3_ACCESS_KEY_ID: optional,
  S3_SECRET_ACCESS_KEY: optional,
  S3_PUBLIC_URL: optional,
  S3_FORCE_PATH_STYLE: z.stringbool().default(false),
  MEDIA_DIR: z.string().default('./data/media'),
  SITE_URL: optional,
  /** Header in which your host or proxy puts the visitor's address, such as `x-forwarded-for`. */
  CLIENT_IP_HEADER: optional,
  /** Both are needed to send sign-in codes by email. */
  RESEND_API_KEY: optional,
  EMAIL_FROM: optional,
  /** Only for tests. The same name as in Resend's own library. */
  RESEND_BASE_URL: z.url().default('https://api.resend.com'),
  /** Connects the assistant in the studio to Claude. */
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_BASE_URL: z.url().default('https://api.anthropic.com'),
  IKU_AI_MODEL: z.string().trim().default('claude-opus-5-6'),
  ADMIN_EMAIL: optional,
  ADMIN_PASSWORD: optional,
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default('info'),
}).superRefine((env, ctx) => {
  const s3 = ['S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_URL'] as const
  if (!s3.some((k) => env[k])) return
  for (const key of s3) if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required when S3 storage is configured' })
})

export type Env = z.infer<typeof envSchema>

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  // Compose files pass unset variables as empty strings; treat those as absent.
  const cleaned = Object.fromEntries(Object.entries(source).filter(([, v]) => v !== ''))
  const parsed = envSchema.safeParse(cleaned)
  if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`)
  // Vercel always sets this header itself, so visitors cannot make one up.
  if (cleaned.VERCEL) parsed.data.CLIENT_IP_HEADER ??= 'x-real-ip'
  return parsed.data
}
