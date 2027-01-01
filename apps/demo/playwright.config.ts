import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// Runs against the production build (`pnpm build` first), because caching only behaves for real there.
// Each port gets its own copy of the app and its own database: the page cache is written to the app
// folder, so shards running side by side would otherwise see each other's pages.
const port = Number(process.env.E2E_PORT ?? 3111)
const data = process.env.E2E_DATA ?? join(tmpdir(), `iku-e2e-${port}`)

// Set E2E_BASE_URL to test a running, seeded installation instead, such as the Docker stack.
const external = process.env.E2E_BASE_URL

// The first server talks to a stand-in for Claude, on a port 300 higher.
const claude = `http://localhost:${port + 300}`
// The second server has no SITE_URL, runs in developer mode and asks for sign-in codes, on a port 100 higher.
const outbox = `http://localhost:${port + 200}`
// Empty counts as not set, and wins from an .env file: tests may never reach live storage or send real email.
const OFF = Object.fromEntries(['LIBSQL_AUTH_TOKEN', 'S3_ENDPOINT', 'S3_PUBLIC_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLIC_URL', 'SITE_URL', 'RESEND_API_KEY', 'EMAIL_FROM', 'ANTHROPIC_API_KEY'].map((name) => [name, '']))
const server = (port: number, data: string, env: Record<string, string> = {}) => ({
  command: `rm -rf "${data}" && mkdir -p "${data}" && cp -R .next/standalone "${data}/app" && pnpm -s run seed && pnpm -s run cms user:create --email admin@example.com --name Ada && node "${data}/app/apps/demo/server.js"`,
  url: `http://localhost:${port}/api/cms/health`,
  reuseExistingServer: false,
  stdout: 'ignore' as const,
  env: { ...OFF, PORT: String(port), LIBSQL_URL: `file:${data}/cms.db`, MEDIA_DIR: `${data}/media`, USER_PASSWORD: 'correct-horse', LOG_LEVEL: 'warn', ...env },
})

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: `test-results/${port}`,
  timeout: 25_000,
  // Lets shards split one file. Within a shard, tests share a database and run one at a time.
  fullyParallel: true,
  workers: 1,
  reporter: 'list',
  use: { baseURL: external ?? `http://localhost:${port}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  webServer: external ? undefined : [server(port, data, { SITE_URL: `http://localhost:${port}`, ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: claude }), { command: 'node tests/e2e/claude.mjs', url: claude, reuseExistingServer: false, env: { PORT: String(port + 300) } }, server(port + 100, `${data}-dev`, { IKU_DEV: '1', RESEND_API_KEY: 'test', EMAIL_FROM: 'Iku <iku@example.com>', RESEND_BASE_URL: outbox }), { command: 'node tests/e2e/outbox.mjs', url: outbox, reuseExistingServer: false, env: { PORT: String(port + 200) } }],
})
