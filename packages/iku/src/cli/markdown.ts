import { Marked, type Token, type Tokens } from 'marked'
import type { Json } from '../core/content-store.js'
import type { SchemaType } from '../core/schema/index.js'

/** What cannot be written this way, and what to do instead. */
export type Complain = (message: string, fix: string) => void

const MARKS: Record<string, [mark: string, name: string]> = { strong: ['strong', 'Bold text'], em: ['em', 'Italic text'], del: ['strike-through', 'Struck-out text'], codespan: ['code', 'Code'] }
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', euro: '€', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', middot: '·', times: '×' }
const decode = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (all, number, hex, name) => {
  if (name) return ENTITIES[name] ?? all
  const code = number ? Number(number) : parseInt(hex, 16)
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all
})
const values = (items: { value: string }[]) => items.map((i) => i.value).join(', ') || 'none'

/**
 * Turns Markdown into blocks of rich text, without the `_key` of the blocks. Only what `block` allows gets
 * through; `other` are the things that the same list can hold, for the advice. `key` gives the same keys every time.
 */
export function markdownToBlocks(markdown: string, block: SchemaType, { other = [], key, complain }: { other?: SchemaType[]; key: (place: string) => string; complain: Complain }): Json[] {
  const blocks: Json[] = []
  const image = other.find((m) => m.kind === 'image')
  const between = (m: SchemaType) => `Make the field a list, and put { "_type": "${m.name}", ${m.kind === 'image' ? '"asset": "./images/example.jpg"' : '…'} } between two { "_markdown": "…" } items`
  const elsewhere = other.length ? `Write it as text, or use something else that this field can hold: ${other.map((m) => m.name).join(', ')}. ${between(other[0])}` : 'Write it as text: this field cannot hold anything else'

  function add(tokens: Token[], style: string, extra: Json = {}) {
    if (!block.styles.some((s) => s.value === style)) {
      const [message, fix] = /^h\d$/.test(style) ? [`A heading of level ${style[1]} ("${'#'.repeat(Number(style[1]))} …") is not allowed here`, 'Use another level'] : ['A quote ("> …") is not allowed here', 'Write it as a normal paragraph']
      return complain(message, `${fix}. The styles of this field are: ${values(block.styles)}`)
    }
    const at = String(blocks.length)
    const children: Json[] = []
    const markDefs: Json[] = []
    const write = (text: string, marks: string[]) => {
      const last = children.at(-1)
      if (last && JSON.stringify(last.marks) === JSON.stringify(marks)) last.text += text
      else if (text) children.push({ _type: 'span', _key: key(`${at}.${children.length}`), text, marks })
    }
    const walk = (list: Token[], marks: string[]): void => list.forEach((token) => {
      const inner = (token as Tokens.Generic).tokens
      switch (token.type) {
        // A line break in the source is a space, as on any page made from Markdown.
        case 'text': return inner ? walk(inner, marks) : write(decode(token.text).replace(/[ \t]*\n[ \t]*/g, ' '), marks)
        case 'escape': return write(token.text, marks)
        case 'br': return write('\n', marks)
        case 'strong': case 'em': case 'del': case 'codespan': {
          const [mark, name] = MARKS[token.type]
          if (!block.decorators.some((d) => d.value === mark)) return complain(`${name} ("${token.raw}") is not allowed here`, `Write it as plain text. The marks of this field are: ${values(block.decorators)}`)
          const next = marks.includes(mark) ? marks : [...marks, mark]
          return token.type === 'codespan' ? write(token.text, next) : walk(inner ?? [], next)
        }
        case 'link': {
          const link = block.annotations.find((a) => a.name === 'link' && a.fields.some((f) => f.name === 'href'))
          // Marked also finds addresses in normal text.
          if (!link && (token as { autolink?: boolean }).autolink) return walk(inner ?? [], marks)
          if (!link) return complain(`A link ("${token.raw}") is not allowed here`, `Write it as plain text. What this field can put behind text: ${block.annotations.map((a) => a.name).join(', ') || 'nothing'}`)
          if (token.title && !link.fields.some((f) => f.name === 'title')) return complain(`A link with a title ("${token.title}") is not allowed here`, 'Write [text](address) without the part in quotes')
          const id = key(`${at}.link${markDefs.length}`)
          markDefs.push({ _type: 'link', _key: id, href: decode(token.href), ...(token.title && { title: token.title }) })
          return walk(inner ?? [], [...marks, id])
        }
        case 'image': return complain(`An image ("${token.raw}") cannot be inside Markdown`, image ? between(image) : elsewhere)
        case 'checkbox': return complain('A list with checkboxes is not possible in rich text', 'Use a normal list, without "[ ]"')
        case 'html': return complain(`HTML ("${token.raw.trim().slice(0, 60)}") is not possible in rich text`, 'Use Markdown, or write \\< for a real <')
        default: return complain(`"${token.raw.trim().slice(0, 60)}" is not possible in rich text`, 'Write it as plain text')
      }
    })
    walk(tokens, [])
    // A block always has text in it, also when that is empty.
    if (!children.length) children.push({ _type: 'span', _key: key(`${at}.0`), text: '', marks: [] })
    blocks.push({ _type: block.name, style, ...extra, markDefs, children })
  }

  function items(list: Tokens.List, level: number) {
    const listItem = list.ordered ? 'number' : 'bullet'
    if (!block.lists.some((l) => l.value === listItem)) return complain(`A ${list.ordered ? 'numbered' : 'bulleted'} list is not allowed here`, `Use paragraphs. The lists of this field are: ${values(block.lists)}`)
    for (const item of list.items) {
      let texts = 0
      for (const token of item.tokens) {
        if (token.type === 'list') items(token as Tokens.List, level + 1)
        else if (token.type === 'text' || token.type === 'paragraph') {
          if (texts++) complain(`A list item has more than one paragraph ("${token.raw.trim().slice(0, 60)}")`, 'Keep one paragraph per item, or put the text after the list')
          else add((token as Tokens.Generic).tokens ?? [token], 'normal', { listItem, level })
        } else if (token.type !== 'space') refuse(token, ' in a list item')
      }
      // An item without text still counts.
      if (!item.tokens.length) add([], 'normal', { listItem, level })
    }
  }

  const NAMES: Record<string, string> = { code: 'A code block', table: 'A table', hr: 'A horizontal line ("---")', heading: 'A heading', blockquote: 'A quote', list: 'A list' }
  const refuse = (token: Token, where = '') => token.type === 'checkbox' ? complain('A list with checkboxes is not possible in rich text', 'Use a normal list, without "[ ]"') : token.type === 'html'
    ? complain(`HTML ("${token.raw.trim().slice(0, 60)}") is not possible in rich text`, 'Use Markdown, or write \\< for a real <')
    : complain(`${NAMES[token.type] ?? `"${token.raw.trim().slice(0, 60)}"`} is not possible${where || ' in rich text'}`, where ? 'Put it before or after that' : token.type === 'code' && !/^ {0,3}(```|~~~)/.test(token.raw) ? 'Start the line without spaces: four or more make it code' : elsewhere)

  for (const token of new Marked({ gfm: true }).lexer(markdown)) {
    const inner = (token as Tokens.Generic).tokens ?? []
    if (token.type === 'paragraph') add(inner, 'normal')
    else if (token.type === 'heading') add(inner, `h${(token as Tokens.Heading).depth}`)
    else if (token.type === 'list') items(token as Tokens.List, 1)
    else if (token.type === 'blockquote') {
      for (const part of inner) {
        if (part.type === 'paragraph') add((part as Tokens.Paragraph).tokens, 'blockquote')
        else if (part.type !== 'space') refuse(part, ' in a quote')
      }
    } else if (token.type !== 'space' && token.type !== 'def') refuse(token)
  }
  return blocks
}
