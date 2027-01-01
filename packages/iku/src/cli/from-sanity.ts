import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, relative, resolve } from 'node:path'

/** Icons by Sanity and the Lucide icon that takes their place, when the names differ. */
const ICONS = new Map(`
  Add:Plus AddCircle:CirclePlus AddDocument:FilePlus AddUser:UserPlus Archive ArrowDown ArrowLeft ArrowRight ArrowUp Asterisk BarChart:ChartColumn
  Basket:ShoppingBasket Bell Bill:Receipt BlockContent:FileText BlockElement:Square Blockquote:TextQuote Bold Bolt:Zap Book Bookmark Bottle:Milk Bug
  BulbOutline:Lightbulb Calendar Case:Briefcase Checkmark:Check CheckmarkCircle:CircleCheck ChevronDown ChevronLeft ChevronRight ChevronUp Clipboard
  Clock:History Close:X Code CodeBlock:SquareCode Cog:Settings Collapse:Minimize2 Comment:MessageSquare Component Compose:SquarePen
  Controls:SlidersHorizontal Copy CreditCard Crop Cube:Box Dashboard:LayoutDashboard Database Desktop:Monitor Document:File DocumentPdf:FileText
  DocumentSheet:FileSpreadsheet DocumentText:FileText DocumentVideo:FileVideo Documents:Files DoubleQuote:Quote Download DragHandle:GripVertical
  EarthAmericas:Globe EarthGlobe:Globe Edit:Pencil EllipsisHorizontal:Ellipsis EllipsisVertical Envelope:Mail ErrorOutline:CircleAlert Expand:Maximize2
  EyeClosed:EyeOff EyeOpen:Eye Filter:ListFilter Folder Hash Heart HeartFilled:Heart HelpCircle:CircleHelp Home:House Image Images Inbox
  InfoOutline:Info Inline:WrapText InlineElement:Component InsertAbove:BetweenHorizontalStart InsertBelow:BetweenHorizontalEnd Italic Joystick:Gamepad2
  Json:Braces Launch:ExternalLink Leave:LogOut Link Lock Marker:MapPin MasterDetail:Columns2 Menu MobileDevice:Smartphone Moon Number:Hash
  Olist:ListOrdered Package Pause Pin:MapPin Play Plug Presentation:AppWindow Projects:FolderKanban Publish:CloudUpload Redo:Redo2 Refresh:RotateCw
  Remove:Minus RemoveCircle:CircleMinus Reset:RotateCcw Rocket Schema:Workflow Search Share:Share2 Sort:ArrowUpDown Sparkles
  SplitHorizontal:SquareSplitHorizontal SplitVertical:SquareSplitVertical Square Stack:Layers StackCompact:Rows3 Star StarFilled:Star Strikethrough
  String:Type Sun Sync:RefreshCw Tag Tags Target Terminal Text:Type ThLarge:LayoutGrid ThList:LayoutList Token:Coins Translate:Languages Trash:Trash2
  Trolley:ShoppingCart Ulist:List Underline Undo:Undo2 Unlink Unlock:LockOpen Unpublish:CloudOff Upload User Users Video WarningOutline:TriangleAlert
  Wrench
`.trim().split(/\s+/).map((pair) => pair.split(':') as [string, string?]).map(([from, to = from]) => [`${from}Icon`, `${to}Icon`]))

/** Where each name lives here, and under which name if that is another one. */
const MODEL = names('defineType defineField defineArrayMember defineDocument Rule CurrentUser ValidationContext PreviewProps InputProps FieldProps ItemProps SchemaTypeDefinition:NamedDefinition FieldDefinition DocumentDefinition ObjectDefinition ArrayDefinition StringDefinition ReferenceDefinition ImageDefinition BlockDefinition ConditionalPropertyCallbackContext:ConditionalContext defineQuery groq')
const STUDIO = names('definePlugin structureTool deskTool:structureTool presentationTool StructureBuilder Tool Template DocumentActionComponent DocumentActionProps DocumentActionDescription DocumentBadgeComponent useCurrentUser:useUser')
const SOURCES = /^(sanity|sanity\/(structure|desk|presentation)|next-sanity|groq|@sanity\/types)$/
const ADVICE: [RegExp, string][] = [
  [/^@sanity\/vision/, 'there is no Vision here; leave it out'],
  [/^@sanity\/ui/, 'use the components in iku-cms/ui, or plain HTML'],
  [/^@sanity\/image-url/, 'show the image with CmsImage from iku-cms/next, or ask for image.asset->url and crop with imageCrop from iku-cms'],
  [/^@sanity\/icons/, 'no Lucide icon with the same meaning is known; choose one, or install @sanity/icons'],
  [/^sanity-plugin-|^@sanity\/.*(plugin|input)/, 'plugins for Sanity do not run here; leave it out or write a small one'],
  [/^(next-sanity|@sanity\/(client|preview))/, 'use fetchContent or client from your iku.ts'],
]
const NAME_ADVICE: Record<string, string> = {
  useClient: 'use useGroq or useApi from iku-cms/studio', set: 'call onChange(value) instead', unset: 'call onChange(undefined) instead',
  PatchEvent: 'call onChange(value) instead', defineConfig: 'the settings are in iku.config.ts and studio.tsx',
}
const CODE = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs'])
const FOLDERS = ['schemas', 'schemaTypes', 'schema'].flatMap((n) => ['sanity/', 'src/sanity/', 'studio/', '', 'src/', 'studio/src/'].map((p) => p + n))

function names(list: string) { return new Map(list.split(' ').map((pair) => pair.split(':') as [string, string?]).map(([from, to = from]) => [from, to])) }

export interface Todo { file: string; line: number; what: string; advice: string }

/** Rewrites the imports of one file. Whatever has no counterpart stays as it is, and is reported. */
export function convertSource(source: string, file = ''): { code: string; todo: Todo[]; lucide: boolean } {
  const todo: Todo[] = []
  let lucide = false
  // Only static imports at the start of a line, so that code in texts and comments stays the same.
  const code = source.replace(/^import\s+(type\s+)?([^'";]*?)\s*from\s*(['"])([^'"]+)\3(;?)/gm, (whole, type: string | undefined, clause: string, quote: string, from: string, end: string, at: number) => {
    const report = (what: string, advice: string) => { todo.push({ file, line: source.slice(0, at).split('\n').length, what, advice }) }
    const adviceFor = () => ADVICE.find(([p]) => p.test(from))?.[1] ?? 'has no counterpart here'
    const icons = /^@sanity\/icons(\/|$)/.test(from)
    if (!icons && !SOURCES.test(from)) {
      if (/^(sanity|next-sanity|@sanity|@portabletext\/editor)(\/|$)|^sanity-plugin-/.test(from)) report(from, adviceFor())
      return whole
    }
    const list = /^\{([^}]*)\}$/s.exec(clause)
    if (!list) {
      if (from === 'groq' && /^\w+$/.test(clause)) return `import { groq${clause === 'groq' ? '' : ` as ${clause}`} } from ${quote}iku-cms${quote}${end}`
      report(from, adviceFor())
      return whole
    }
    const groups = new Map<string, string[]>()
    for (const item of list[1].split(',').map((s) => s.trim()).filter(Boolean)) {
      const [, only = '', name, , local = name] = /^(type\s+)?([\w$]+)(\s+as\s+([\w$]+))?$/.exec(item) ?? []
      const [target, to] = icons ? ['lucide-react', ICONS.get(name)] : MODEL.has(name) ? ['iku-cms', MODEL.get(name)] : ['iku-cms/studio', STUDIO.get(name)]
      if (!name || !to) { report(`${name ?? item} from ${from}`, NAME_ADVICE[name] ?? adviceFor()); groups.set(from, [...(groups.get(from) ?? []), item]); continue }
      if (icons) lucide = true
      groups.set(target, [...(groups.get(target) ?? []), `${only}${to}${to === local ? '' : ` as ${local}`}`])
    }
    return [...groups].map(([target, items]) => `import ${type ?? ''}{ ${items.join(', ')} } from ${quote}${target}${quote}${end}`).join('\n')
  })
  return { code, todo, lucide }
}

async function* walk(folder: string): AsyncGenerator<string> {
  for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
    // Links are left out: they could lead anywhere.
    if (entry.isDirectory()) yield* walk(join(folder, entry.name))
    else if (entry.isFile()) yield join(folder, entry.name)
  }
}

export interface SchemaCopy { from: string; to: string; written: string[]; kept: string[]; todo: Todo[]; outside: string[]; lucide: boolean; config?: string }

/**
 * Copies the schemas of a Sanity project, given its folder or that of the schemas, into this one.
 * The project is only read, and files that already exist here are never overwritten.
 */
export async function copySchemas(source: string, directory = process.cwd()): Promise<SchemaCopy> {
  const root = resolve(source)
  if (!(await stat(root).catch(() => null))?.isDirectory()) throw new Error(`${source} is not a folder`)
  const studio = ['ts', 'tsx', 'js', 'jsx', 'mjs'].flatMap((e) => [`sanity.config.${e}`, `studio/sanity.config.${e}`]).map((f) => join(root, f)).find(existsSync)
  const found = FOLDERS.map((f) => join(root, f)).find(existsSync)
  if (studio && !found) throw new Error(`No folder with schemas found in ${source}. Give that folder itself, such as ${join(source, 'sanity/schemas')}`)
  const from = found ?? root
  const base = existsSync(join(directory, 'src/app')) ? 'src/' : ''
  const to = join(directory, base, 'schemas')
  if (to === from || to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) throw new Error('The schemas are already in this project. Run this in the project that moves to Iku')

  const result: SchemaCopy = { from, to: relative(directory, to), written: [], kept: [], todo: [], outside: [], lucide: false }
  const outside = new Set<string>()
  let index = ''
  for await (const path of walk(from)) {
    const name = relative(from, path)
    if (!CODE.has(extname(path))) continue
    const file = join(result.to, name)
    const { code, todo, lucide } = convertSource(await readFile(path, 'utf8'), file)
    if (/^index\.\w+$/.test(name)) index = code
    for (const [, target] of code.matchAll(/^(?:import|export)\s[^'"]*from\s*['"](\.{1,2}\/[^'"]*|[@~]\/[^'"]*)['"]/gm)) {
      if (!target.startsWith('.') || relative(from, resolve(dirname(path), target)).startsWith('..')) outside.add(`${file}: ${target}`)
    }
    if (existsSync(join(directory, file))) { result.kept.push(file); continue }
    await mkdir(dirname(join(directory, file)), { recursive: true })
    await writeFile(join(directory, file), code)
    result.written.push(file)
    result.todo.push(...todo)
    result.lucide ||= lucide
  }
  if (!result.written.length && !result.kept.length) throw new Error(`No schema files found in ${from}`)
  result.outside = [...outside]

  // The usual shapes of schemas/index: a named list, a default list, or `schema = { types }`.
  const named = /export const (\w+)\b[^=\n]*=\s*(\[|\{)/.exec(index)
  const list = named ? { imported: `{ ${named[1]} }`, types: named[2] === '[' ? named[1] : `${named[1]}.types` } : /export default/.test(index) ? { imported: 'schemaTypes', types: 'schemaTypes' } : null
  const config = `${base}iku.config.ts`
  if (list && !existsSync(join(directory, config))) {
    const title = studio && /\btitle:\s*(['"])((?:(?!\1)[^\\\n])+)\1/.exec(await readFile(studio, 'utf8'))?.[2]
    await writeFile(join(directory, config), `import { defineConfig } from 'iku-cms'
import ${list.imported} from './schemas'

/** \`routes\` says where documents live on the site: \`{ page: '', post: 'blog' }\` puts a post on /blog/its-slug. */
export default defineConfig({ title: ${JSON.stringify(title ?? 'My site')}, types: ${list.types}, routes: {} })
`)
    result.config = config
  }
  return result
}
