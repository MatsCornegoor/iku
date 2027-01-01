/** The commands `content:apply` and `content:delete`, and what they print. */
import { resolve } from 'node:path'
import type { ResolvedConfig } from '../../core/config.js'
import { type Env, readEnv } from '../../core/env.js'
import { createCms } from '../../server/cms.js'
import { applyContent } from './apply.js'
import type { ContentOptions, ContentPlan, PlannedDocument } from './check.js'
import { type ContentCms, describeTarget, openForReading, targetOf } from './target.js'
import type { ContentFile, ContentProblem } from './types.js'

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const describeProblem = ({ file, document, path, message, fix }: ContentProblem) => [
  `  ${file}${document ? ` (${document})` : ''}${path ? `  ${path}` : ''}`,
  `    ${message}`,
  ...(fix ? [`    → ${fix}`] : []),
]

function describeDocument({ id, type, action, publish, reason }: PlannedDocument, width: number): string {
  const done = { create: 'new', update: 'changed', none: 'the same', skip: `LEFT ALONE: ${reason ?? 'see the errors'}` }[action]
  return `  ${id.padEnd(width)}  ${type.padEnd(14)}  ${done}${publish ? ', published' : ''}`
}

const describeFile = ({ file, dimensions }: ContentFile) =>
  `  ${file}  new file${dimensions ? `, ${dimensions.width} × ${dimensions.height}` : ''}`

/** How much was done, and what someone may want to do after it. */
function describeResult({ documents, uploads }: ContentPlan, dryRun: boolean): string[] {
  const count = (action: PlannedDocument['action']) => documents.filter((d) => d.action === action).length
  const published = documents.filter((d) => d.publish).length
  const counts = `${count('create')} new, ${count('update')} changed, ${count('none')} the same, ${count('skip')} left alone`
  const lines = [`${dryRun ? 'This would be' : 'Done'}: ${counts}. ${plural(uploads.length, 'new file')}. ${published} published`]
  if (documents.some((d) => d.action === 'skip' && d.reason)) {
    lines.push('To overwrite what was left alone, add --replace. The earlier version stays in the history')
  }
  if (dryRun) lines.push('Nothing was written (--dry-run)')
  else if (published) lines.push('`next dev` shows this at once. A site in production does so after its next build, or when someone publishes in the studio')
  else if (count('create') || count('update')) {
    lines.push('These are drafts, which visitors do not see. Publish them in the studio, or add --publish')
  }
  return lines
}

/** The plan or the result as lines of text. */
export function describeContent(plan: ContentPlan & { written?: boolean }, { dryRun = false }: { dryRun?: boolean } = {}): string[] {
  const { documents, uploads, texts, errors, warnings } = plan
  const warned = warnings.length ? [`${plural(warnings.length, 'warning')}:`, ...warnings.flatMap(describeProblem), ''] : []
  if (errors.length) return [...warned, `${plural(errors.length, 'error')}, so nothing was written:`, ...errors.flatMap(describeProblem)]
  const width = Math.min(40, Math.max(0, ...documents.map((d) => d.id.length)))
  return [
    ...documents.map((d) => describeDocument(d, width)),
    ...uploads.map(describeFile),
    ...(texts.length ? [`  The alternative text of ${plural(texts.length, 'file')} in the media library`] : []),
    '',
    ...warned,
    ...describeResult(plan, dryRun),
  ]
}

async function openForWriting(config: ResolvedConfig, env: Env): Promise<{ cms: ContentCms; close: () => Promise<void> }> {
  const cms = await createCms(config, { env })
  return { cms, close: async () => cms.db.close() }
}

/** The command itself. False when something is wrong. */
export async function contentApply(
  folder: string | undefined, getConfig: () => Promise<ResolvedConfig>,
  { json = false, dryRun = false, publish = false, replace = false }: ContentOptions & { json?: boolean; dryRun?: boolean },
): Promise<boolean> {
  const say = (lines: string[]) => { if (!json) console.log(lines.join('\n')) }
  const sayJson = (result: object) => { if (json) console.log(JSON.stringify(result, null, 2)) }
  let target: ReturnType<typeof targetOf> | undefined
  try {
    if (!folder) throw new Error('Give a folder with content, for example: npx iku-cms content:apply content')
    const config = await getConfig()
    const env = readEnv()
    target = targetOf(env)
    say([...describeTarget(target), ''])
    const { cms, close } = await (dryRun ? openForReading : openForWriting)(config, env)
    try {
      const result = await applyContent(cms, resolve(folder), { dryRun, publish, replace })
      const { documents, uploads, texts, errors, warnings, written } = result
      const files = uploads.map(({ id, file, mimeType, size, dimensions }) => ({ id, file, mimeType, size, ...dimensions }))
      say(describeContent(result, { dryRun }))
      sayJson({ ok: !errors.length, written, dryRun, target, documents, files, texts, errors, warnings })
      return !errors.length
    } finally { await close() }
  } catch (error) {
    if (!json) throw error
    const errors = [{ message: messageOf(error) }]
    sayJson({ ok: false, written: false, dryRun, target, documents: [], files: [], texts: [], errors, warnings: [] })
    return false
  }
}

/** Deletes documents one by one. Checks all ids first, and stops at a document that another one refers to. */
export async function contentDelete(ids: string[], getConfig: () => Promise<ResolvedConfig>): Promise<void> {
  if (!ids.length) throw new Error('Give the id of a document, for example: npx iku-cms content:delete page-about')
  const config = await getConfig()
  const env = readEnv()
  console.log([...describeTarget(targetOf(env)), ''].join('\n'))
  const cms = await createCms(config, { env })
  try {
    const found = await cms.content.getMany(ids)
    const unknown = ids.filter((id) => !found.has(id))
    if (unknown.length) throw new Error(`There is no document ${unknown.map((id) => `"${id}"`).join(' or ')}. Nothing was deleted`)
    for (const id of new Set(ids)) {
      await cms.content.remove(id).catch((error) => { throw new Error(`"${id}" was not deleted. ${messageOf(error)}. Remove that reference first`) })
      console.log(`  ${id}  deleted`)
    }
    console.log('\nIs there still a file for it? Then remove that too, or `content:apply` makes the document again')
  } finally { cms.db.close() }
}
