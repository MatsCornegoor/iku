import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ResolvedConfig } from '../core/config.js'
import type { DocumentRecord } from '../core/content-store.js'
import { pathToString } from '../core/paths.js'
import type { Marker } from '../core/schema/index.js'
import { createCms } from '../server/cms.js'
import type { ContentCms } from './content/target.js'

type Opened = ContentCms & Pick<Awaited<ReturnType<typeof createCms>>, 'env'>
export interface Finding { level: 'ok' | 'warn' | 'fail'; message: string; fix?: string }

/** The settings, the accounts and the storage. With `readOnly`, the media folder is not made either. */
export async function* checkSettings({ config, env, db, media }: Opened, { root = '.', readOnly = false } = {}): AsyncGenerator<Finding> {
  const users = Number((await db.execute('SELECT count(*) AS total FROM users')).rows[0].total)
  yield { level: users ? 'ok' : 'warn', message: `Accounts: ${users}`, fix: 'npx iku-cms user:create --email you@example.com' }

  // Without the part after "?", which is only there for the browser's cache.
  if (config.logo?.startsWith('/')) yield { level: existsSync(join(root, `public${config.logo.split('?')[0]}`)) ? 'ok' : 'warn', message: `Logo: public${config.logo}`, fix: 'Put the file there, or change `logo` in the config' }

  const mail = !!env.RESEND_API_KEY && !!env.EMAIL_FROM
  if (config.twoFactor && !mail) yield { level: 'fail', message: 'Sign-in codes: on, but RESEND_API_KEY and EMAIL_FROM are not both set, so nobody can sign in', fix: 'Set both, or put `twoFactor: false` in the config' }
  else if (env.RESEND_API_KEY && !mail && config.twoFactor !== false) yield { level: 'warn', message: 'Sign-in codes: off, because EMAIL_FROM is not set', fix: 'Set EMAIL_FROM, or put `twoFactor: false` in the config' }
  else yield { level: 'ok', message: `Sign-in codes: ${config.twoFactor ?? mail ? 'on' : 'off'}` }

  yield { level: 'ok', message: `Assistant: ${env.ANTHROPIC_API_KEY ? `connected to ${env.IKU_AI_MODEL}` : 'off, set ANTHROPIC_API_KEY to use it'}` }

  try {
    if (!readOnly || media.storage.name !== 'local') await media.storage.check()
    yield { level: 'ok', message: `Storage: ${media.storage.name}` }
  } catch (error) {
    yield { level: 'fail', message: `Storage: ${error instanceof Error ? error.message : error}`, fix: 'Check the S3_* settings. `npx iku-cms storage:setup` makes the bucket' }
  }
}

/** References to something that does not exist. */
export async function brokenReferences({ db }: Pick<ContentCms, 'db'>): Promise<{ source: string; target: string; path: string; published: boolean }[]> {
  const { rows } = await db.execute(
    `SELECT source_id, field_path, target_id, in_published FROM doc_refs WHERE weak = 0
     AND target_id NOT IN (SELECT id FROM documents) AND target_id NOT IN (SELECT id FROM media_assets) LIMIT 20`)
  return rows.map((r) => ({ source: String(r.source_id), target: String(r.target_id), path: String(r.field_path), published: !!r.in_published }))
}

/** All documents, in parts. */
export async function* readDocuments({ content }: Pick<ContentCms, 'content'>, perspective: 'draft' | 'published'): AsyncGenerator<DocumentRecord[]> {
  for (let offset = 0; ; offset += 200) {
    const { items } = await content.list({ perspective, order: [{ field: '_createdAt' }], limit: 200, offset })
    yield items
    if (items.length < 200) return
  }
}

/** Content that was valid when published can stop matching after the schema in code changes. */
export async function invalidDocuments({ content }: Pick<ContentCms, 'content'>, items: DocumentRecord[]): Promise<{ item: DocumentRecord; errors: Marker[] }[]> {
  const found: { item: DocumentRecord; errors: Marker[] }[] = []
  for (let i = 0; i < items.length; i += 10) {
    found.push(...await Promise.all(items.slice(i, i + 10).map(async (item) => ({ item, errors: (await content.validate(item.id, item.published!)).filter((m) => m.level === 'error') }))))
  }
  return found.filter((f) => f.errors.length)
}

/** Prints one line per check; returns false when something is broken. `check` looks at the same things, and more. */
export async function doctor(config: ResolvedConfig): Promise<boolean> {
  let healthy = true
  const report = ({ level, message, fix }: Finding) => {
    if (level === 'fail') healthy = false
    console.log(`${{ ok: '✓', warn: '!', fail: '✗' }[level]} ${message}${fix && level !== 'ok' ? `\n  → ${fix}` : ''}`)
  }
  let cms
  try {
    cms = await createCms(config)
  } catch (error) {
    report({ level: 'fail', message: error instanceof Error ? error.message : String(error) })
    return false
  }
  report({ level: 'ok', message: `Schema: ${cms.config.schema.documentTypes.length} document types` })
  const version = (await cms.db.execute('SELECT sqlite_version() AS v')).rows[0].v
  report({ level: 'ok', message: `Database: ${cms.env.LIBSQL_URL.split('?')[0]} (SQLite ${version})` })
  for await (const finding of checkSettings(cms)) report(finding)

  const broken = await brokenReferences(cms)
  for (const r of broken) report({ level: 'warn', message: `Broken reference: ${r.source} → ${r.target} (${r.path})` })
  if (!broken.length) report({ level: 'ok', message: 'References: none broken' })

  let checked = 0
  let invalid = 0
  for await (const items of readDocuments(cms, 'published')) {
    checked += items.length
    for (const { item, errors } of await invalidDocuments(cms, items)) {
      invalid++
      report({ level: 'warn', message: `Published ${item.type} ${item.id} no longer matches the schema: ${errors.slice(0, 3).map((m) => `${pathToString(m.path) || 'document'}: ${m.message}`).join('; ')}` })
    }
  }
  if (!invalid) report({ level: 'ok', message: `Published content: ${checked} documents match the schema` })
  cms.db.close()
  return healthy
}
