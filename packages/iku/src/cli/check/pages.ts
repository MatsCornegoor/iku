/** Requests the pages of a site, and what is on them. Only GET and HEAD, and only to the site itself. */
import type { ResolvedConfig } from '../../core/config.js'
import { groupBy, messageOf, plural, type Problem } from './problem.js'
import { type ContentLink, type Page, placeOf, type Routes, tidyPath } from './routes.js'

export interface PagesOptions {
  url: string
  config: ResolvedConfig
  routes: Pick<Routes, 'pages' | 'links' | 'drafts' | 'published' | 'reported'>
  /** Started by this command, so it has the content of now. */
  own?: boolean
  /** At most this many pages. */
  max?: number
  /** For everything together. */
  seconds?: number
  errorFor?: (digest?: string) => string | undefined
  /** Addresses of files that are known to be missing. */
  missing?: string[]
  /** Whether the project has the two files, when that was already reported. */
  hasApi?: boolean
  hasAdmin?: boolean
}
export interface PagesResult { problems: Problem[]; pages: number; links: number; images: number; skipped: string[] }

interface Answer { status: number; /** Where it ended. */ path: string; hops: string[]; /** Why there is no status. */ failed?: string; /** Went to another site, which is not followed. */ away?: string; type: string; body: string }

const MAX_BODY = 5 * 1024 * 1024
export const isLocal = (url: string) => /^(localhost|127\.[\d.]+|\[::1\]|.*\.localhost)$/.test(new URL(url).hostname)

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' }
const decode = (text: string) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? all))

/** The links and images of a page that are on the same site, as paths. */
export function findTargets(html: string, page: string, origin: string): { links: Set<string>; images: Set<string> } {
  const links = new Set<string>()
  const images = new Set<string>()
  const add = (to: Set<string>, value: string | undefined) => {
    if (!value || value.startsWith('#')) return
    try {
      const url = new URL(value.trim(), new URL(page, origin))
      if (url.origin === origin && /^https?:$/.test(url.protocol)) to.add(url.pathname + url.search)
    } catch { /* not an address */ }
  }
  const visible = html.replace(/<!--[^]*?-->|<(script|style)\b[^]*?<\/\1\s*>/gi, '')
  for (const [, tag, rest] of visible.matchAll(/<(a|img|source|video)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi)) {
    const attribute = (name: string) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(rest); return m ? decode(m[1] ?? m[2] ?? m[3]) : undefined }
    if (tag.toLowerCase() === 'a') add(links, attribute('href'))
    else if (tag.toLowerCase() === 'video') add(images, attribute('poster'))
    // Without "src" there is only a list of sizes. One of them is enough.
    else add(images, attribute('src') ?? attribute('srcset')?.trim().split(/\s/)[0])
  }
  return { links, images }
}

/** Errors that React puts inside a page, also when the page itself was already on its way with status 200. */
export function findErrors(html: string): { digest: string; message?: string }[] {
  const found = new Map<string, string | undefined>()
  for (const [, digest, rest] of html.matchAll(/[\da-f]+:E\{\\"digest\\":\\"(.*?)\\"(?=(.{0,2000}))/g)) {
    // Without a message, the next one belongs to another error.
    const message = /^,\\"name\\":\\".*?\\",\\"message\\":\\"(.*?)(?<!\\)\\"/.exec(rest)?.[1]
    found.set(digest, message?.replace(/\\\\n[^]*/, '').replace(/\\+"/g, '"').replace(/\\u([\da-f]{4})/g, (_, code) => String.fromCharCode(parseInt(code, 16))))
  }
  return [...found].map(([digest, message]) => ({ digest, message }))
}
/** Next.js also uses these for redirects, pages that are not found, and parts for the browser only. */
const isSignal = (digest: string) => /^(NEXT_|BAILOUT_|DYNAMIC_|HANGING_)/.test(digest)

/** Every type in turn, with the front page first, so that a limit leaves out as few kinds of pages as possible. */
function inTurn(pages: Page[]): Page[] {
  const types = groupBy(pages, (p) => p.type)
  const longest = Math.max(0, ...[...types.values()].map((t) => t.length))
  const mixed = Array.from({ length: longest }, (_, i) => [...types.values()].flatMap((t) => t[i] ?? [])).flat()
  return [...mixed.filter((p) => p.path === '/'), ...mixed.filter((p) => p.path !== '/')]
}

export async function checkPages({ url, config, routes, own = false, max = 100, seconds = 180, errorFor, missing = [], hasApi = true, hasAdmin = true }: PagesOptions): Promise<PagesResult> {
  const { origin } = new URL(url)
  const local = isLocal(origin)
  const problems: Problem[] = []
  const skipped: string[] = []
  const add = (where: string | undefined, message: string, fix: string, level: Problem['level'] = 'error') => problems.push({ level, check: 'pages', where, message, fix })
  const done = (pages = 0, links = 0, images = 0): PagesResult => ({ problems, pages, links, images, skipped })
  const deadline = AbortSignal.timeout(seconds * 1000)
  /** The site asks to slow down. */
  let busy = false

  async function request(path: string, method: 'GET' | 'HEAD' = 'GET'): Promise<Answer> {
    const hops: string[] = []
    let at = origin + path
    const answer = (rest: Partial<Answer>): Answer => ({ status: 0, path: at.slice(origin.length) || '/', hops, type: '', body: '', ...rest })
    try {
      for (;;) {
        const response = await fetch(at, {
          method, redirect: 'manual', signal: AbortSignal.any([deadline, AbortSignal.timeout(local ? 60_000 : 20_000)]),
          // `next dev` then leaves out its cache, which commands that change content cannot clear.
          headers: { accept: 'text/html,*/*', 'user-agent': 'iku-cms-check', ...(local && { 'cache-control': 'no-cache' }) },
        })
        const location = response.status >= 300 && response.status < 400 && response.headers.get('location')
        if (!location) {
          const type = response.headers.get('content-type') ?? ''
          const readable = method === 'GET' && /html|json/.test(type) && Number(response.headers.get('content-length') ?? 0) < MAX_BODY
          const body = readable ? await response.text() : ''
          if (!readable) await response.body?.cancel()
          if (response.status === 429) busy = true
          return answer({ status: response.status, type, body })
        }
        await response.body?.cancel()
        const to = new URL(location, at)
        if (to.origin !== origin) return answer({ status: response.status, away: to.href })
        hops.push(to.pathname + to.search)
        if (hops.length > 5) return answer({ failed: `keeps redirecting: ${[path, ...hops.slice(0, 3)].join(' → ')} → …` })
        at = to.href
      }
    } catch (error) {
      if (deadline.aborted) return answer({ failed: 'time' })
      return answer({ failed: (error as Error).name === 'TimeoutError' ? 'does not answer in time' : `does not answer: ${messageOf(error)}` })
    }
  }
  /** A few at a time, and slower for a site that others may be using. Gives what was not done. */
  async function visit<T>(items: T[], run: (item: T) => Promise<boolean>): Promise<number> {
    const queue = items.values()
    let finished = 0
    await Promise.all(Array.from({ length: local ? 4 : 2 }, async () => {
      while (!deadline.aborted && !busy) {
        const { value, done: empty } = queue.next()
        if (empty) return
        if (await run(value)) finished++
        if (!local) await new Promise((next) => setTimeout(next, 200))
      }
    }))
    return items.length - finished
  }

  // Is this the right site, with the same content?
  const health = await request('/api/cms/health')
  if (health.failed) { add(origin, health.failed === 'time' ? 'The site does not answer in time' : `The site ${health.failed}`, own ? 'Run `npm run dev` to see why' : 'Start the site, or leave out --url to let this command start it'); return done() }
  if (health.away) {
    const to = new URL(health.away)
    add(origin, `This address redirects to ${to.origin}, and only the given site is checked`, `Use --url ${to.origin}`)
    return done()
  }
  if (health.status === 401 || health.status === 403) { add(origin, `The site asks to sign in (${health.status})`, 'Use an address that everyone can open, or leave out --url'); return done() }
  let state: { ok?: boolean } | undefined
  try { state = JSON.parse(health.body) } catch { /* not ours */ }
  if (health.status >= 500 && hasApi) { add(`${origin}/api/cms/health`, `The API of the site gives an error (${health.status})${errorFor?.() ? `: ${errorFor()}` : ''}`, 'Check that the site can reach its database: LIBSQL_URL and LIBSQL_AUTH_TOKEN. The log of the site says more'); return done() }
  if (!state?.ok && hasApi) { add(origin, `There is no Iku API at ${origin}/api/cms (${health.status}), so this is probably another site`, 'Check the address and the port, or leave out --url to let this command start the site'); return done() }
  const sample = !own && state?.ok && routes.pages.find((p) => config.schema.getDocument(p.type)?.publicApi)
  if (sample) {
    const answer = await request(`/api/cms/content/${encodeURIComponent(sample.type)}?limit=1`)
    let first: { _id?: string } | undefined
    try { if (answer.status === 200) first = JSON.parse(answer.body).items[0] ?? {} } catch { /* asked another way */ }
    if (first && !routes.published.has(String(first._id))) {
      add(origin, `The site uses another database than this command: ${first._id ? `"${first._id}" is not in` : `it has no published "${sample.type}", unlike`} the database above`, 'Give this command the LIBSQL_URL of the site, or leave out --url to let it start the site with the database above')
      return done()
    }
  }

  const pages = inTurn(routes.pages.some((p) => p.path === '/') ? routes.pages : [{ id: '', type: '', path: '/', later: false }, ...routes.pages])
  /** What was found on each page, to report it in the order of the pages. */
  const results: (() => void)[] = []
  const links = new Map<string, string[]>()
  const images = new Map<string, string[]>()
  const visited = new Set<string>()
  /** The same problem on several pages is one problem. */
  const failures = new Map<string, { page: Page; message: string; fix: string; level: Problem['level']; others: string[] }>()
  const fail = (page: Page, key: string, message: string, fix: string, level: Problem['level'] = 'error') => {
    const known = failures.get(key)
    if (known) known.others.push(page.path)
    else failures.set(key, { page, message, fix, level, others: [] })
  }
  const WORK = 'Correct the code of the page so that it also works with this content. Fields can be empty: write post.title ?? \'\''

  const leftPages = await visit([...pages.slice(0, max).entries()], async ([index, page]) => {
    const answer = await request(encodeURI(page.path))
    const { status, hops, body } = answer
    if (answer.failed === 'time' || status === 429) return false
    visited.add(tidyPath(page.path))
    const through = hops.length ? `redirects to ${hops.at(-1)}, which ` : ''
    const errors = findErrors(body).filter((e) => !isSignal(e.digest))
    const found = status === 200 ? findTargets(body, answer.path, origin) : { links: [], images: [] }
    // Without a digest it is the latest one, so that has to be asked now.
    const latest = status >= 500 && !errors.length ? errorFor?.() : undefined
    const why = () => (errors[0] ? errorFor?.(errors[0].digest) ?? errors[0].message : latest)
    const route = config.routes[page.type]
    // A page that was already on its way cannot change its status any more.
    const notFound = status === 404 || (status === 200 && /E\{\\"digest\\":\\"NEXT_HTTP_ERROR_FALLBACK;404/.test(body))
    results[index] = () => {
      if (answer.failed) fail(page, answer.failed, `The page ${answer.failed}`, 'Look at the redirects of this page, in its code and in next.config')
      else if (notFound && !page.type) fail(page, '404', `There is no front page (404)${routes.published.size ? '' : '. Nothing is published yet'}`, `${Object.values(config.routes).includes('') ? 'Publish a document with the slug "home", or make' : 'Make'} app/page.tsx`, routes.published.size ? 'error' : 'warning')
      else if (notFound && page.later) fail(page, `later ${page.type}`, `The page ${through}is not found (404). Its publish date is in the future, so this can be meant that way`, 'Nothing, if the site hides it until then', 'warning')
      else if (notFound) fail(page, `404 ${page.type}`, `The page ${through}is not found (404), but routes in the config say that documents of type "${page.type}" live there`, `Make a page for /${route ? `${route}/` : ''}[slug] that finds this document, or change routes`)
      else if (status >= 400) { const text = why(); fail(page, `${status} ${text}`, `The page ${through}gives an error (${status})${text ? `: ${text}` : ''}`, text ? WORK : status < 500 ? 'Visitors cannot open this page. Look at its code, and at proxy.ts' : 'The log of the site has the error. Without --url, this command starts the site itself and shows it') }
      else if (errors.length) { const text = why(); fail(page, `part ${text ?? errors[0].digest}`, `A part of the page gives an error${text ? `: ${text}` : ''}`, WORK) }
      // A drawing can have a title too.
      else if (status === 200 && page.type && /<html[\s>]/i.test(body) && !/<title[^>]*>\s*[^<\s]/i.test(body.replace(/<svg[^]*?<\/svg>/gi, ''))) fail(page, 'title', 'The page has no title, for browser tabs and search results', 'Give `title` in generateMetadata of the page', 'warning')
      for (const [from, to] of [[found.links, links], [found.images, images]] as const) for (const target of from) to.set(target, [...(to.get(target) ?? []), page.path])
    }
    return true
  })
  for (const result of results) result?.()
  const notDone = Math.max(0, pages.length - max)
  const reason = () => (busy ? 'the site asked to slow down' : `it took more than ${seconds} seconds`)
  if (notDone) skipped.push(`${notDone} of ${plural(pages.length, 'page')}: more than --max ${max}`)
  if (leftPages) skipped.push(`${plural(leftPages, 'page')}: ${reason()}`)
  for (const { page, message, fix, level, others } of failures.values()) {
    add(`${page.path}${page.id ? `  ${placeOf(page)}` : ''}`, `${message}${others.length ? `. The same for ${others.slice(0, 3).join(', ')}${others.length > 3 ? ` and ${others.length - 3} more` : ''}` : ''}`, fix, level)
  }

  // The studio and the API are not for visitors, and a link to a page that was requested is known to work or reported.
  const known = (path: string) => visited.has(tidyPath(path)) || /^\/(admin|api)(\/|$)/.test(tidyPath(path)) || routes.reported.has(tidyPath(path))
  const missingFiles = hasApi ? missing : [...missing, '/api/cms/media/']
  const inContent = groupBy(routes.links.filter((l) => !known(l.path)), (l) => l.path.split('#')[0])
  const targets = [
    ...[...images].filter(([path]) => !missingFiles.some((m) => tidyPath(path).includes(m) || (path.startsWith('/_next/image') && new URLSearchParams(path.split('?')[1]).get('url')?.includes(m)))).map(([path, from]) => ({ path, from, image: true })),
    ...[...new Set([...inContent.keys(), ...[...links.keys()].filter((path) => !known(path))])].map((path) => ({ path, from: links.get(path) ?? [], image: false })),
  ]
  const limit = local ? 500 : 100
  let counted = { links: 0, images: 0 }
  const leftTargets = await visit(targets.slice(0, limit), async ({ path, from, image }) => {
    let answer = await request(path, 'HEAD')
    // Some servers only know GET.
    if (answer.status === 405 || answer.status === 501) answer = await request(path)
    const { status, failed, hops, away } = answer
    if (failed === 'time' || status === 429) return false
    counted = { links: counted.links + (image ? 0 : 1), images: counted.images + (image ? 1 : 0) }
    const places = inContent.get(path)?.map((l: ContentLink) => l.where) ?? from
    const where = `${places.slice(0, 3).join(', ')}${places.length > 3 ? ` and ${places.length - 3} more` : ''}`
    const what = `The ${image ? 'image' : 'link to'} ${path} `
    const end = hops.length ? `redirects to ${hops.at(-1)}, which ` : ''
    const draft = routes.drafts.get(tidyPath(path))
    if (image && !failed && !away && (status >= 400 || /^text\/html/.test(answer.type))) {
      add(where, `${what}does not load (${status}${status < 400 ? ', but it is a page' : ''})`, /^\/_next\/image/.test(path) ? 'Check that the file exists, and that `images` in next.config allows its address and size' : 'Correct the address, or put the file in the public folder')
    } else if (failed) add(where, `${what}${failed}`, 'Look at that page, and at the redirects in next.config')
    else if (!image && (status === 404 || status === 410 || status >= 500)) {
      add(where, `${what}${end}${status >= 500 ? `gives an error (${status})` : `leads nowhere (${status})`}`, draft ? `"${draft}" has this address, but is not published. Publish it, or remove the link` : status >= 500 ? 'Open that page to see the error' : 'Correct the link, or make that page')
    }
    return true
  })
  const leftOver = leftTargets + Math.max(0, targets.length - limit)
  if (leftOver) skipped.push(`${plural(leftOver, 'link or image', 'links and images')}: ${leftTargets ? reason() : `more than ${limit}`}`)

  // The studio is large, so this is only asked of a site on this computer.
  if (local && hasAdmin && hasApi && !busy && !deadline.aborted) {
    const { status, body } = await request('/admin')
    const [error] = findErrors(body).filter((e) => !isSignal(e.digest))
    const text = (status >= 500 || error) && (errorFor?.(error?.digest) ?? error?.message)
    // What breaks every page was reported already.
    if (text && problems.some((p) => p.message.includes(text))) return done(pages.length - notDone - leftPages, counted.links, counted.images)
    if (status >= 500 || error) add('/admin', `The studio gives an error (${status})${text ? `: ${text}` : ''}`, 'Look at studio.tsx, the plugins and the content types')
    else if (status === 404) add('/admin', 'The studio is not found (404)', 'Compare app/admin/[[...path]]/page.tsx with the one that `npx iku-cms init` writes')
  }
  return done(pages.length - notDone - leftPages, counted.links, counted.images)
}
