/** Writes a folder with content to the database and the storage. */
import { readFile } from 'node:fs/promises'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import type { AssetMeta } from '../../core/media-store.js'
import { checkContent, type ContentOptions, type ContentPlan } from './check.js'
import { fileId } from './files.js'
import { readContent } from './read.js'
import type { ContentCms } from './target.js'

/** Files first, so that documents never point at something that is not there yet. The documents are written together, or not at all. */
export async function writeContent(cms: ContentCms, plan: ContentPlan): Promise<void> {
  if (plan.errors.length) throw new Error('This content has errors, so nothing was written')
  for (const { id, file, path, mimeType, size, dimensions, alt } of plan.uploads) {
    const meta: AssetMeta = { ...dimensions, ...(alt && { alt }) }
    await cms.media.importAsset({
      id, filename: basename(file), mimeType, size, meta,
      open: async () => {
        const bytes = await readFile(path)
        if (fileId(bytes) !== id) throw new Error(`${file} changed while this was running. Run it again`)
        return Readable.from([bytes])
      },
    })
  }
  await cms.content.applyAll(plan.changes)
  for (const { id, alt } of plan.texts) await cms.media.update(id, { alt })
}

/** Reads, checks and writes a folder. Nothing is written when the plan has errors, or with `dryRun`. */
export async function applyContent(
  cms: ContentCms, folder: string, { dryRun = false, ...options }: ContentOptions & { dryRun?: boolean } = {},
): Promise<ContentPlan & { written: boolean }> {
  const plan = await checkContent(cms, readContent(folder, cms.config), options)
  const written = !dryRun && !plan.errors.length
  if (written) await writeContent(cms, plan)
  return { ...plan, written }
}
