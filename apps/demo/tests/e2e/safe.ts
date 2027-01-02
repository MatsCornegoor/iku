// Stops the tests before they write anything, when a setting is still live. Runs the way the seed does, to see the settings that it gets.
import { existsSync } from 'node:fs'
import { readEnv } from 'iku-cms/server'

const [claude, outbox] = process.argv.slice(2)
// The build has its own copy of some of these files.
const files = ['.', '.next/standalone/apps/demo'].flatMap((folder) => ['.env.production.local', '.env.local', '.env.production', '.env'].map((name) => `${folder}/${name}`))
for (const file of files) if (existsSync(file)) process.loadEnvFile(file)
const env = readEnv()
const live = [
  !env.LIBSQL_URL.startsWith('file:') && 'LIBSQL_URL',
  env.S3_BUCKET && 'S3_BUCKET',
  env.RESEND_API_KEY && env.RESEND_BASE_URL !== outbox && 'RESEND_API_KEY',
  env.ANTHROPIC_API_KEY && env.ANTHROPIC_BASE_URL !== claude && 'ANTHROPIC_API_KEY',
].filter(Boolean)
if (live.length) {
  console.error(`The browser tests stopped, because they would use something live: ${live.join(', ')}. Switch it off in apps/demo/playwright.config.ts.`)
  process.exit(1)
}
