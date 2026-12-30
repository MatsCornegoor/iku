// The standalone server changes its working directory, so relative paths are resolved here first.
// That way `npm start`, `npm run dev` and `npx iku-cms` all use the same database and media folder.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

if (existsSync('.env')) process.loadEnvFile('.env')
const url = process.env.LIBSQL_URL || 'file:./data/cms.db'
process.env.LIBSQL_URL = url.startsWith('file:') ? `file:${resolve(url.slice(5))}` : url
process.env.MEDIA_DIR = resolve(process.env.MEDIA_DIR || './data/media')
await import('../.next/standalone/apps/demo/server.js')
