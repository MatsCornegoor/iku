import { existsSync } from 'node:fs'
import { pathToString } from '../core/paths.js'
import type { ResolvedConfig } from '../core/config.js'
import { createCms } from '../server/cms.js'

/** Prints one line per check; returns false when something is broken. */
export async function doctor(config: ResolvedConfig): Promise<boolean> {
  let healthy = true
  const report = (level: 'ok' | 'warn' | 'fail', message: string) => {
    if (level === 'fail') healthy = false
    console.log(`${{ ok: '✓', warn: '!', fail: '✗' }[level]} ${message}`)
  }
  let cms
  try {
    cms = await createCms(config)
  } catch (error) {
    report('fail', error instanceof Error ? error.message : String(error))
    return false
  }
  report('ok', `Schema: ${cms.config.schema.documentTypes.length} document types`)
  const version = (await cms.db.execute('SELECT sqlite_version() AS v')).rows[0].v
  report('ok', `Database: ${cms.env.LIBSQL_URL.split('?')[0]} (SQLite ${version})`)
  report((await cms.auth.countUsers()) ? 'ok' : 'warn', `Accounts: ${await cms.auth.countUsers()}`)

  // Without the part after "?", which is only there for the browser's cache.
  if (config.logo?.startsWith('/')) report(existsSync(`public${config.logo.split('?')[0]}`) ? 'ok' : 'warn', `Logo: public${config.logo}`)

  const mail = !!cms.env.RESEND_API_KEY && !!cms.env.EMAIL_FROM
  if (config.twoFactor && !mail) report('fail', 'Sign-in codes: on, but RESEND_API_KEY and EMAIL_FROM are not both set, so nobody can sign in')
  else if (cms.env.RESEND_API_KEY && !mail && config.twoFactor !== false) report('warn', 'Sign-in codes: off, because EMAIL_FROM is not set')
  else report('ok', `Sign-in codes: ${config.twoFactor ?? mail ? 'on' : 'off'}`)

  report('ok', `Assistant: ${cms.env.ANTHROPIC_API_KEY ? `connected to ${cms.env.IKU_AI_MODEL}` : 'off, set ANTHROPIC_API_KEY to use it'}`)

  try {
    await cms.media.storage.check()
    report('ok', `Storage: ${cms.media.storage.name}`)
  } catch (error) {
    report('fail', `Storage: ${error instanceof Error ? error.message : error}`)
  }

  const { rows: dangling } = await cms.db.execute(
    `SELECT source_id, field_path, target_id FROM doc_refs WHERE weak = 0
     AND target_id NOT IN (SELECT id FROM documents) AND target_id NOT IN (SELECT id FROM media_assets) LIMIT 20`)
  for (const r of dangling) report('warn', `Broken reference: ${r.source_id} → ${r.target_id} (${r.field_path})`)
  if (!dangling.length) report('ok', 'References: none broken')

  // Content that was valid when published can stop matching after the schema in code changes.
  let checked = 0
  let invalid = 0
  for (let offset = 0; ; offset += 200) {
    const { items } = await cms.content.list({ perspective: 'published', order: [{ field: '_createdAt' }], limit: 200, offset })
    for (const item of items) {
      checked++
      const errors = (await cms.content.validate(item.id, item.published!)).filter((m) => m.level === 'error')
      if (!errors.length) continue
      invalid++
      report('warn', `Published ${item.type} ${item.id} no longer matches the schema: ${errors.slice(0, 3).map((m) => `${pathToString(m.path) || 'document'}: ${m.message}`).join('; ')}`)
    }
    if (items.length < 200) break
  }
  if (!invalid) report('ok', `Published content: ${checked} documents match the schema`)
  cms.db.close()
  return healthy
}
