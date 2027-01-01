import { parse, type SchemaType as GroqSchema, typeEvaluate, type TypeNode } from 'groq-js'
import type { ResolvedConfig } from '../core/config.js'
import { findMissing } from './check.js'
import { groqSchema, NOWHERE, readItemName, SHARED } from './schema.js'
import { findQueries, type SourceFile } from './sources.js'

export type { SourceFile }
export interface TypeProblem {
  /** An error is a mistake in a query. With a warning, a result stays `any`. */
  level: 'error' | 'warning'
  file: string; line: number; message: string
}
export interface GeneratedTypes {
  /** The whole generated file. */
  text: string
  problems: TypeProblem[]
  queries: number
  /** Queries that were read, but of which TypeScript does not see the exact text, such as `` groq`…` ``. */
  untyped: { file: string; line: number }[]
}

const HEADER = `/* eslint-disable */
// Made by \`npx iku-cms types\`. Do not edit: run it again after changing content types or queries.
//
// Fields of your own can always be missing, required ones too: previews show unfinished drafts.
// A reference that is followed can give null, for example in a draft or when it is weak.
`

const IMPORTS = ['ImageCrop', 'ImageHotspot', 'Reference']
const pascal = (name: string) => name.replace(/(?:^|[^A-Za-z0-9]+)([A-Za-z0-9]|$)/g, (_, c: string) => c.toUpperCase()).replace(/^(?=\d)/, '_')
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name))
const indent = (code: string) => code.replaceAll('\n', '\n  ')
const block = (lines: string[]) => (lines.length ? `{\n${lines.map((l) => `  ${indent(l)}\n`).join('')}}` : '{}')

/** The same for types that mean the same, in whatever order groq-js put them. */
function identity(node: TypeNode): string {
  switch (node.type) {
    case 'object': return `{${Object.entries(node.attributes).map(([name, a]) => `${name}${a.optional ? '?' : ''}:${identity(a.value)}`).sort().join()}}${node.dereferencesTo ?? ''}`
    case 'array': return `[${identity(node.of)}]`
    case 'union': return `(${[...new Set(node.of.map(identity))].sort().join('|')})`
    case 'inline': return `#${node.name}`
    default: return `${node.type}${'value' in node ? JSON.stringify(node.value) : ''}`
  }
}

function createPrinter(schema: GroqSchema) {
  const names = new Map<string, string>()
  const taken = new Set([...IMPORTS, 'Omit'])
  const unique = (name: string) => {
    let result = pascal(name) || '_'
    for (let n = 2; taken.has(result); n++) result = `${pascal(name)}${n}`
    taken.add(result)
    return result
  }
  /** Shapes that have a name already. */
  const known = new Map(Object.entries(SHARED).map(([name, node]) => [identity(node), name]))

  const members = (node: TypeNode): TypeNode[] => (node.type === 'union' ? node.of.flatMap(members) : [node])
  function print(node: TypeNode, top = false): string {
    const name = top ? undefined : known.get(identity(node))
    if (name) return name
    switch (node.type) {
      case 'string': case 'number': case 'boolean': return node.value === undefined ? node.type : JSON.stringify(node.value)
      case 'inline': return names.get(node.name) ?? 'unknown'
      case 'array': { const of = print(node.of); return members(node.of).length > 1 || (!of.startsWith('{') && of.includes(' & ')) ? `(${of})[]` : `${of}[]` }
      case 'object': return printObject(node)
      case 'union': {
        const of = members(node)
        // References to several types, and to nothing, are written as one.
        const references = of.flatMap((n) => (n.type === 'object' && n.dereferencesTo !== undefined ? [{ to: n.dereferencesTo, shape: identity({ ...n, dereferencesTo: undefined }) }] : []))
        const parts = of.map((n) => (n.type === 'object' && n.dereferencesTo !== undefined ? printObject(n, references.filter((r) => r.shape === identity({ ...n, dereferencesTo: undefined })).map((r) => r.to)) : print(n)))
        const all = [...new Set(parts)]
        return [...all.filter((p) => p !== 'null'), ...(all.includes('null') ? ['null'] : [])].join(' | ') || 'never'
      }
      default: return node.type
    }
  }
  function printObject(node: TypeNode & { type: 'object' }, targets = node.dereferencesTo === undefined ? undefined : [node.dereferencesTo]): string {
    const { _ref, _type, _weak, _key, ...rest } = node.attributes
    const to = targets?.filter((t) => t !== NOWHERE)
    if (to?.length && _ref && _type?.value.type === 'string' && _type.value.value && !Object.keys(rest).length) {
      const args = [[...new Set(to)].sort().map((t) => JSON.stringify(t)).join(' | '), ...(_type.value.value === 'reference' ? [] : [JSON.stringify(_type.value.value)])]
      return `Reference<${args.join(', ')}>${_key ? ' & { _key: string }' : ''}`
    }
    return block(Object.entries(node.attributes).map(([name, a]) => `${key(name)}${a.optional ? '?' : ''}: ${print(a.value)}`))
  }

  for (const entry of schema) {
    const item = readItemName(entry.name)
    if (item) {
      const [name, as] = [names.get(item[0])!, JSON.stringify(item[1])]
      names.set(entry.name, `${item[0] === item[1] ? name : `Omit<${name}, "_type">`} & { _type: ${as}; _key: string }`)
    } else if (!entry.name.startsWith('sanity.')) names.set(entry.name, unique(entry.name))
    const name = names.get(entry.name)
    if (name && (entry.type === 'document' || item)) known.set(identity(entry.type === 'document' ? { type: 'object', attributes: entry.attributes } : entry.value), name)
  }
  return { print, names, unique }
}

/** Calls `parse`, with numbers for parameters where only those are allowed: `[$from...$to]` and `[$index]`. */
const parseQuery = (query: string) => parse(query.replace(/\[\s*(?:\$\w+|\d+)\s*(\.{2,3})\s*(?:\$\w+|\d+)\s*\]/g, (found, dots) => (found.includes('$') ? `[0${dots}1]` : found)).replace(/\[\s*\$\w+\s*\]/g, '[0]'))

/**
 * Makes the types of a project: one per content type, and the result of every query in `files`.
 * Only reads, and the same input always gives the same text.
 */
export function generateTypes(config: ResolvedConfig, files: SourceFile[]): GeneratedTypes {
  const schema = groqSchema(config)
  // groq-js sorts unions in place. In a copy, so that the types below keep the order of the config.
  const sorted = structuredClone(schema)
  const { print, names, unique } = createPrinter(schema)
  const { queries, unreadable } = findQueries(files)
  const problems: TypeProblem[] = unreadable.map(({ file, line, what }) => ({
    level: 'warning', file, line, message: `${what} cannot be read without running the code, so its result is any. Write the query here, or in a constant with defineQuery(…)`,
  }))

  const results = new Map<string, { type: string; names: string[] }>()
  for (const query of queries) {
    const known = results.get(query.text)
    if (known) { if (query.name && !known.names.includes(query.name)) known.names.push(query.name); continue }
    /** Of a word in the query. */
    const lineOf = (word: string) => {
      const at = query.joined ? -1 : query.text.search(new RegExp(`(?<![\\w$])${word.replace(/[^\w]/g, '\\$&')}(?!\\w)`))
      return query.line + (at < 0 ? 0 : query.text.slice(0, at).split('\n').length - 1)
    }
    let tree
    try { tree = parseQuery(query.text) } catch (error) {
      const { message, line = 1 } = error as Error & { line?: number }
      // A part that is put into a query in a way that cannot be followed, such as by a function.
      const part = query.tagged && !query.text.includes('*')
      problems.push({ level: part ? 'warning' : 'error', file: query.file, line: query.line + (query.joined ? 0 : line - 1), message: part ? 'This is not a whole query, so it was not checked' : `This query is not valid. ${message}` })
      continue
    }
    try {
      const type = typeEvaluate(tree, sorted)
      for (const missing of findMissing(tree, sorted)) problems.push({ level: 'error', file: query.file, line: lineOf(missing.name), message: missing.message })
      results.set(query.text, { type: print(type), names: query.name ? [query.name] : [] })
    } catch (error) {
      problems.push({ level: 'warning', file: query.file, line: query.line, message: `The type of this query could not be worked out, so its result is any. ${(error as Error).message}` })
    }
  }

  const declarations = schema.flatMap((entry) => {
    const name = names.get(entry.name)
    return name && !readItemName(entry.name) ? [`export type ${name} = ${print(entry.type === 'document' ? { type: 'object', attributes: entry.attributes } : entry.value, true)}`] : []
  })
  const ordered = [...results].sort(([a], [b]) => (a < b ? -1 : 1))
  const resultNames = new Map<string, string>()
  for (const [query, { type, names: constants }] of ordered) {
    const [first, ...others] = constants.sort().map((c) => unique(`${c}Result`))
    if (!first) continue
    resultNames.set(query, first)
    declarations.push(`/** ${query.replace(/\s+/g, ' ').trim().replaceAll('*/', '*\\/')} */\nexport type ${first} = ${type}`, ...others.map((o) => `export type ${o} = ${first}`))
  }
  const documents = schema.flatMap((s) => (s.type === 'document' && names.has(s.name) ? [`${key(s.name)}: ${names.get(s.name)}`] : []))
  const module = [
    `/** Document types, for \`fetchContent({ type })\`. */\ninterface IkuDocuments ${block(documents)}`,
    `/** Results of queries, for \`fetchContent(query)\` and \`client.fetch(query)\`. */\ninterface IkuQueries ${block(ordered.map(([query, { type }]) => `${JSON.stringify(query)}: ${resultNames.get(query) ?? type}`))}`,
  ]
  const body = `${declarations.join('\n\n')}\n\ndeclare module 'iku-cms' ${block(module)}\n`
  const used = IMPORTS.filter((name) => new RegExp(`\\b${name}\\b(?!")`).test(body))
  return {
    text: `${HEADER}import ${used.length ? `type { ${used.join(', ')} } from ` : ''}'iku-cms'\n\n${body}`,
    problems: problems.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1)),
    queries: results.size,
    untyped: queries.filter((q) => !q.exact && results.has(q.text)).map(({ file, line }) => ({ file, line })),
  }
}
