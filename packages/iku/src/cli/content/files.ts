/** The files in a folder with content: which there are, and which of them documents may use. */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, posix, resolve, sep } from 'node:path'
import { ALLOWED, MAX_UPLOAD_BYTES } from '../../core/media-store.js'
import type { SchemaType } from '../../core/schema/index.js'
import { imageSize, type ImageSize } from '../image-size.js'
import type { Fault } from './advice.js'
import type { ContentFile, ContentFolder } from './types.js'

const EXTENSIONS: Record<string, string> = { jpeg: 'jpg', tif: 'tiff' }
export const extensionOf = (name: string) => {
  const extension = /\.(\w+)$/.exec(name)?.[1].toLowerCase() ?? ''
  return EXTENSIONS[extension] ?? extension
}

/**
 * From the content: another picture with the same name is a new file, so that pages that are online keep the old one
 * until they are published again.
 */
export const fileId = (bytes: Buffer) => `file-${createHash('sha256').update(bytes).digest('hex').slice(0, 40)}`

/** All files, without hidden ones and `node_modules`. Links are not followed, and reported when they point elsewhere. */
export function listFiles(root: string, outside: (file: string) => void): string[] {
  const leavesFolder = (path: string) => !existsSync(path) || !realpathSync(path).startsWith(root + sep)
  const walk = (folder: string): string[] => {
    const entries = readdirSync(join(root, folder), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))
    return entries.flatMap((entry) => {
      const path = posix.join(folder, entry.name)
      if (entry.name.startsWith('.') || entry.name === 'node_modules') return []
      if (entry.isSymbolicLink()) { if (leavesFolder(join(root, path))) outside(path); return [] }
      return entry.isDirectory() ? walk(path) : entry.isFile() ? [path] : []
    })
  }
  return walk('')
}

/** The file behind a path from a document, which may not leave the folder, also not through a link. */
function inside(root: string, path: string): { file: string } | Fault {
  const fix = 'Put the file in the folder, and write its path from there, such as "./images/bread.jpg"'
  const fromRoot = 'Write the path from the folder that you apply, also in a file in a subfolder: "./images/bread.jpg"'
  if (/^[a-z][a-z\d+.-]+:/i.test(path) || path.startsWith('//')) return { message: `"${path}" is an address. Files are not downloaded`, fix }
  if (/^([/\\~]|[a-z]:)/i.test(path)) return { message: `"${path}" is a path outside the folder`, fix }
  if (path.includes('\\') || path.includes('\0')) return { message: `"${path}" is not a path`, fix: 'Separate folders with "/"' }
  if (path.split('/').includes('..')) return { message: `"${path}" has ".." in it`, fix: fromRoot }
  const file = resolve(root, path)
  if (!existsSync(file)) return { message: `There is no file "${path}"`, fix }
  const real = realpathSync(file)
  if (!real.startsWith(root + sep)) return { message: `"${path}" is a link to something outside the folder`, fix: 'Put the file itself in the folder' }
  if (!statSync(real).isFile()) return { message: `"${path}" is not a file`, fix }
  return { file: real }
}

/** Reads the files that documents use, each of them once, and adds them to `files`. `used` has their paths. */
export function createFileReader({ root, files, warnings }: Pick<ContentFolder, 'root' | 'files' | 'warnings'>) {
  const used = new Set<string>()
  const known = new Map<string, ContentFile | Fault>()

  /** `written` is the path in the document, `file` the one in the folder, and `path` the one on this computer. */
  function open(written: string, file: string, path: string): ContentFile | Fault {
    const extension = extensionOf(file)
    const mimeType = Object.keys(ALLOWED).find((m) => ALLOWED[m] === extension)
    if (!mimeType) {
      return { message: `Files of type "${extension || 'unknown'}" are not allowed`, fix: `Use one of: ${Object.values(ALLOWED).join(', ')}` }
    }
    const { size } = statSync(path)
    if (size > MAX_UPLOAD_BYTES) return { message: `"${written}" is larger than 100 MB`, fix: 'Make the file smaller' }
    if (!size) return { message: `"${written}" is empty`, fix: 'Put a real file there' }
    const bytes = readFileSync(path)
    let dimensions: ImageSize | undefined
    try { dimensions = imageSize(bytes, mimeType) } catch (error) {
      const fix = 'Save the image again, with the extension of its real type'
      return { message: `"${written}" cannot be used. ${(error as Error).message}`, fix }
    }
    if (mimeType.startsWith('image/') && !dimensions) {
      const fix = mimeType === 'image/svg+xml' ? 'Add a viewBox to the <svg>' : 'Use jpg, png, webp, gif, avif or svg'
      warnings.push({ file, message: 'The width and height of this image could not be read, and a site may need them', fix })
    }
    const id = fileId(bytes)
    const found = files.get(id) ?? { id, file, path, mimeType, size, dimensions }
    files.set(id, found)
    return found
  }

  function read(written: string): ContentFile | Fault {
    const place = inside(root, written)
    if ('message' in place) return place
    const file = place.file.slice(root.length + 1).split(sep).join('/')
    used.add(file).add(posix.normalize(written))
    const found = known.get(file) ?? open(written, file, place.file)
    known.set(file, found)
    return found
  }
  return { read, used }
}

/** Whether a field takes a file, as the browser decides it from `accept`. */
export function accepts(type: SchemaType, { mimeType, file }: ContentFile): boolean {
  if (type.kind === 'image' && !mimeType.startsWith('image/')) return false
  const list: string[] = String(type.options.accept ?? '').split(',').map((a) => a.trim().toLowerCase()).filter(Boolean)
  const fits = (accept: string) => {
    if (accept.startsWith('.')) return extensionOf(accept) === extensionOf(file)
    return accept.endsWith('/*') ? mimeType.startsWith(accept.slice(0, -1)) : accept === '*' || accept === mimeType
  }
  return !list.length || list.some(fits)
}
