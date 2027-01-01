/**
 * Finds GROQ queries in source files without running them. A small tokenizer is enough for that, and
 * keeps a TypeScript compiler out of the dependencies. It knows comments, strings, templates,
 * regular expressions and JSX, because a quote in any of those would otherwise hide what follows.
 */
export interface SourceFile { /** As shown in messages. */ path: string; text: string }
export interface FoundQuery {
  text: string; file: string; line: number
  /** The constant it is stored in. */
  name?: string
  /** TypeScript knows the exact text, so that the result type can be looked up by it. */
  exact: boolean
  /** Put together from parts, so lines inside it cannot be pointed at. */
  joined: boolean
  /** From `` groq`…` `` by itself, which may be a part of a query instead of a whole one. */
  tagged: boolean
}
export interface UnreadableQuery { file: string; line: number; what: string }

interface Token { kind: 'word' | 'string' | 'template' | 'mark'; text: string; at: number; /** Texts and expressions of a template, in turn. */ parts?: (string | Token[])[] }
interface Text { text: string; exact: boolean; joined: boolean }

const WORD = /[\p{ID_Continue}$\u200c\u200d]+/uy
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' }
const unescape = (raw: string) => raw.replace(/\r\n?/g, '\n').replace(/\\(?:u\{([\da-f]+)\}|u([\da-f]{4})|x([\da-f]{2})|(\n)|([^]))/giu, (_, a, b, c, newline, other) =>
  a || b || c ? String.fromCodePoint(Number.parseInt(a ?? b ?? c, 16)) : newline ? '' : ESCAPES[other] ?? other)
/** After these, a `/` starts a regular expression and a `<` starts JSX. */
const BEFORE_VALUE = /^(?:[(,=:[!&|?{};+\-*%~^]|=>|return|typeof|case|default|in|of|delete|void|throw|new|else|do|await|yield)$/

export function tokenize(source: string, jsx = true): Token[] {
  let at = 0
  const match = (pattern: RegExp) => { pattern.lastIndex = at; return pattern.exec(source)?.[0] }

  function quoted(): string | undefined {
    const found = match(source[at] === '"' ? /"(?:[^"\\\n]|\\[^])*"/y : /'(?:[^'\\\n]|\\[^])*'/y)
    if (found === undefined) return undefined
    at += found.length
    return unescape(found.slice(1, -1))
  }

  function template(): (string | Token[])[] {
    const parts: (string | Token[])[] = []
    at++
    for (let start = at; at < source.length;) {
      if (source[at] === '\\') at += 2
      else if (source[at] === '`') { parts.push(unescape(source.slice(start, at++))); break }
      else if (source.startsWith('${', at)) {
        parts.push(unescape(source.slice(start, at)))
        at += 2
        parts.push(code())
        start = ++at
      } else at++
    }
    return parts
  }

  /** Reads an element, and gives the code inside it. Nothing when it turns out to be something else, such as type parameters. */
  function element(): Token[] | undefined {
    const tokens: Token[] = []
    const braces = () => { tokens.push({ kind: 'mark', text: '{', at: at++ }, ...code(), { kind: 'mark', text: '}', at: at++ }) }
    at++
    const name = match(/[\w$.:-]*/y)!
    at += name.length
    if (/^\s*(?:,|extends\b)/.test(source.slice(at, at + 20))) return undefined
    for (; ; at++) {
      if (at >= source.length) return undefined
      if (source.startsWith('/>', at)) { at += 2; return tokens }
      if (source[at] === '>') { at++; break }
      const attribute = match(/"[^"]*"|'[^']*'|\/\*[^]*?\*\/|\/\/.*/y)
      if (attribute) at += attribute.length - 1
      else if (source[at] === '{') { braces(); at-- }
    }
    while (at < source.length) {
      if (source[at] === '{') braces()
      else if (source.startsWith('</', at)) {
        const end = match(/<\/\s*([\w$.:-]*)\s*>/y)
        if (!end || end.replace(/[</>\s]/g, '') !== name) return undefined
        at += end.length
        return tokens
      } else if (source[at] === '<') {
        const inner = element()
        if (!inner) return undefined
        tokens.push(...inner)
      } else at++
    }
    return undefined
  }

  /** Until the brace that closes what is around it. */
  function code(): Token[] {
    const tokens: Token[] = []
    for (let depth = 0; at < source.length;) {
      const char = source[at]
      const skipped = match(/\s+|\/\/.*|\/\*[^]*?\*\//y)
      if (skipped) { at += skipped.length; continue }
      if (char === '}' && depth-- === 0) break
      if (char === '{') depth++
      const start = at
      const word = match(WORD)
      if (word) { at += word.length; tokens.push({ kind: 'word', text: word, at: start }); continue }
      if (char === '`') { const parts = template(); tokens.push({ kind: 'template', text: '', at: start, parts }); continue }
      if (char === '"' || char === "'") {
        const text = quoted()
        if (text !== undefined) { tokens.push({ kind: 'string', text, at: start }); continue }
      }
      const last = tokens.at(-1)
      if (!last || (last.kind !== 'string' && last.kind !== 'template' && BEFORE_VALUE.test(last.text))) {
        const expression = char === '/' && match(/\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/\w*/y)
        if (expression) { at += expression.length; tokens.push({ kind: 'word', text: '', at: start }); continue }
        if (jsx && char === '<' && /[\p{ID_Start}$_>]/u.test(source[at + 1] ?? '')) {
          const inside = element()
          if (inside) { tokens.push(...inside, { kind: 'word', text: '', at: start }); continue }
          at = start
        }
      }
      const mark = source.startsWith('=>', at) ? '=>' : char
      at += mark.length
      tokens.push({ kind: 'mark', text: mark, at: start })
    }
    return tokens
  }
  return code()
}

/** A template stands for the code inside it too. */
const flatten = (tokens: Token[]): Token[] => tokens.flatMap((t) => [t, ...(t.parts?.flatMap((p) => (typeof p === 'string' ? [] : flatten(p))) ?? [])])

const OPEN = /^[([{]$/, CLOSE = /^[)\]}]$/
const is = (token: Token | undefined, text: string) => token?.text === text && token.kind !== 'string'
const INTERESTING = /\b(?:defineQuery|groq|fetchContent|client)\b/

export function findQueries(files: SourceFile[]): { queries: FoundQuery[]; unreadable: UnreadableQuery[] } {
  const sources = new Map(files.map((f) => [f.path, f.text]))
  const read = new Map<string, Token[]>()
  const tokensOf = (path: string) => {
    if (!read.has(path)) read.set(path, flatten(tokenize(sources.get(path)!, !/\.[cm]?ts$/.test(path))))
    return read.get(path)!
  }
  const lineOf = (path: string, at: number) => sources.get(path)!.slice(0, at).split('\n').length
  /** Where `` groq`…` `` became part of another query. */
  const parts = new Set<string>()

  /** Index after the value that starts here: at the comma, or at whatever closes what is around it. */
  function endOf(tokens: Token[], start: number): number {
    let depth = 0
    for (let i = start; i < tokens.length; i++) {
      if (tokens[i].kind !== 'mark') continue
      if (OPEN.test(tokens[i].text)) depth++
      else if (CLOSE.test(tokens[i].text) && depth-- === 0) return i
      else if (!depth && /^[,;]$/.test(tokens[i].text)) return i
    }
    return tokens.length
  }

  function imported(path: string, tokens: Token[], name: string, seen: string[]): Text | undefined {
    for (let i = 0; i < tokens.length; i++) {
      if (!is(tokens[i], 'import')) continue
      const from = tokens.findIndex((t, n) => n > i && is(t, 'from'))
      if (from < 0 || tokens[from + 1]?.kind !== 'string') continue
      const local = tokens.findIndex((t, n) => n > i && n < from && is(t, name) && /^[,}]$/.test(tokens[n + 1]?.text))
      if (local < 0) { i = from; continue }
      const original = is(tokens[local - 1], 'as') ? tokens[local - 2].text : name
      const exports = files.filter((f) => f.path !== path && new RegExp(`\\bexport\\s+const\\s+${original.replace(/\$/g, '\\$')}\\b`).test(f.text))
      // Without reading the aliases of the project: when several files export this name, the address has to end like the file.
      const address = tokens[from + 1].text.replace(/^(?:[@~]?\/|\.{1,2}\/)+/, '').replace(/\.[cm]?[jt]sx?$/, '')
      const fits = exports.length > 1 ? exports.filter((f) => `/${f.path.replace(/(?:\/index)?\.[cm]?[jt]sx?$/, '')}`.endsWith(`/${address}`)) : exports
      return fits.length === 1 ? constant(fits[0].path, tokensOf(fits[0].path), original, Infinity, seen) : undefined
    }
  }

  /** The text of a constant. Of several with the same name, the one right before its use. */
  function constant(path: string, tokens: Token[], name: string, before: number, seen: string[]): Text | undefined {
    const key = `${path} ${name}`
    if (seen.includes(key)) return undefined
    const found = tokens.flatMap((t, i) => (is(t, 'const') && is(tokens[i + 1], name) ? [i + 1] : []))
    const at = found.findLast((i) => tokens[i].at < before) ?? found[0]
    if (at === undefined) return imported(path, tokens, name, [...seen, key])
    const typed = is(tokens[at + 1], ':')
    const start = typed ? tokens.findIndex((t, i) => i > at && is(t, '=')) : at + 1
    if (!is(tokens[start], '=')) return undefined
    const result = value(path, tokens, start + 1, false, [...seen, key])
    return result && { ...result, exact: result.exact && !typed, joined: true }
  }

  /** The text that an expression gives, when that is certain. `literal`: TypeScript keeps the exact text of a template here. */
  function value(path: string, tokens: Token[], start: number, literal: boolean, seen: string[] = []): Text | undefined {
    let at = start
    let result: Text | undefined
    for (; ;) {
      const token = tokens[at]
      let term: Text | undefined
      if (!token) return undefined
      const constAfter = (i: number) => literal || (is(tokens[i], 'as') && is(tokens[i + 1], 'const'))
      const next = is(tokens[at + 1], '(') ? endOf(tokens, at + 2) + 1 : at + 1
      if (token.kind === 'string') { term = { text: token.text, exact: true, joined: false }; at++ }
      else if (token.kind === 'template') {
        const end = skipTemplate(tokens, at)
        term = filled(path, token, constAfter(end), seen)
        at = end
      } else if (is(token, '(')) { term = value(path, tokens, at + 1, literal, seen); at = endOf(tokens, at + 1) + 1 }
      else if (is(token, 'defineQuery') && is(tokens[at + 1], '(')) { term = value(path, tokens, at + 2, true, seen); at = next }
      else if (tagAt(tokens, at)) {
        const template = is(token, 'groq') ? at + 1 : at + 3
        term = filled(path, tokens[template], false, seen)
        if (term) term.exact = false
        at = skipTemplate(tokens, template)
      } else if (token.kind === 'word' && !/^\d/.test(token.text)) { term = constant(path, tokens, token.text, token.at, seen); at++ }
      if (!term) return undefined
      result = result ? { text: result.text + term.text, exact: false, joined: true } : term
      if (is(tokens[at], 'as') || is(tokens[at], 'satisfies')) {
        if (!is(tokens[at + 1], 'const')) result = { ...result, exact: result.exact && is(tokens[at], 'satisfies') }
        at += 2
      }
      if (is(tokens[at], '+')) { at++; continue }
      // Anything else that follows, such as `.trim()` or `? … : …`, changes the text. A word starts the next line.
      return !tokens[at] || tokens[at].kind === 'word' || (tokens[at].kind === 'mark' && /^[,;)\]}]$/.test(tokens[at].text)) ? result : undefined
    }
  }
  /** `` groq`…` `` and `` String.raw`…` ``. */
  const tagAt = (tokens: Token[], i: number) =>
    (is(tokens[i], 'groq') && tokens[i + 1]?.kind === 'template') || (is(tokens[i], 'String') && is(tokens[i + 2], 'raw') && tokens[i + 3]?.kind === 'template')
  /** The code inside a template follows it in the list. */
  const skipTemplate = (tokens: Token[], at: number) => at + flatten([tokens[at]]).length

  function filled(path: string, token: Token, literal: boolean, seen: string[]): Text | undefined {
    let text = ''
    let exact = literal || token.parts!.length === 1
    for (const part of token.parts!) {
      if (typeof part === 'string') { text += part; continue }
      // Constants are looked up in the whole file, from where this stands.
      const inner = flatten(part)
      const name = inner.length === 1 && inner[0].kind === 'word' ? inner[0] : undefined
      const found = name ? constant(path, tokensOf(path), name.text, name.at, seen) : value(path, inner, 0, literal, seen)
      if (!found) return undefined
      parts.add(found.text)
      text += found.text
      exact &&= found.exact
    }
    return { text, exact, joined: token.parts!.length > 1 }
  }

  const queries: (FoundQuery & { byName: boolean })[] = []
  const unreadable: UnreadableQuery[] = []
  for (const { path, text } of files) {
    if (!INTERESTING.test(text)) continue
    const tokens = tokensOf(path)
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]
      const tagged = tagAt(tokens, i) && is(token, 'groq')
      const fetch = is(token, 'fetchContent') ? 'fetchContent' : is(token, 'fetch') && is(tokens[i - 1], '.') && is(tokens[i - 2], 'client') ? 'client.fetch' : undefined
      const defined = is(token, 'defineQuery')
      if ((!fetch && !defined && !tagged) || is(tokens[i - 1], 'function')) continue
      let open = i + 1
      if (!tagged && is(tokens[open], '<')) while (open < tokens.length && !is(tokens[open], '(')) open++
      if (!tagged && (!is(tokens[open], '(') || is(tokens[open + 1], ')'))) continue
      const at = tagged ? i : open + 1
      // The JSON form, and a query that is found by itself.
      if (fetch && (is(tokens[at], '{') || is(tokens[at], 'defineQuery') || tagAt(tokens, at))) continue
      const found = value(path, tokens, at, true)
      // The address of something else with the name `client`.
      if (fetch === 'client.fetch' && found && /^(?:https?:|\/(?!\/))/.test(found.text)) continue
      const line = lineOf(path, (tokens[at].kind === 'template' || tokens[at].kind === 'string' ? tokens[at] : token).at)
      if (!found) {
        // An options object in a constant is the JSON form.
        const name = tokens[at].text
        if (fetch && tokens.some((t, n) => is(t, name) && is(tokens[n - 1], 'const') && is(tokens[n + 1], '=') && is(tokens[n + 2], '{'))) continue
        unreadable.push({ file: path, line, what: tagged ? 'groq`…`' : `${fetch ?? 'defineQuery'}(…)` })
        continue
      }
      const named = is(tokens[i - 1], '=') && is(tokens[i - 3], 'const') ? tokens[i - 2].text : undefined
      const inDefine = tagged && is(tokens[i - 1], '(') && is(tokens[i - 2], 'defineQuery')
      if (!inDefine) queries.push({ ...found, file: path, line, name: named, tagged, byName: tokens[at].kind === 'word' && !!fetch })
    }
  }
  // What is stored in a constant is reported where that is, and a part only as the query it ends up in.
  return { queries: queries.filter((q) => (q.byName ? !queries.some((other) => !other.byName && other.text === q.text) : !q.tagged || !parts.has(q.text))), unreadable }
}
