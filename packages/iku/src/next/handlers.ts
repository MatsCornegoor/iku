import { Readable } from 'node:stream'
import { cookies, draftMode } from 'next/headers'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import type { Session } from '../core/auth.js'
import { PUBLIC_EXPAND } from '../core/content-store.js'
import { AppError, badRequest, notFound } from '../core/errors.js'
import { MEDIA_CHOICES, type MediaQuery } from '../core/media-store.js'
import type { Perspective } from '../core/query.js'
import type { Cms } from '../server/cms.js'
import { chat } from '../server/assistant.js'
import { mcp, wrongKey } from '../server/mcp.js'
import { type Budget, createBudget, timed } from '../server/budget.js'
import { readQuery } from '../server/params.js'
import { summarize } from '../server/summaries.js'
import { type Access, body, clientIp, type GetCms, type Handler, type Identify, isHttps, readBytes, respond, SESSION_COOKIE } from './http.js'
import { revalidateContent } from './site.js'

const PUBLIC = { headers: { 'access-control-allow-origin': '*' } }
const typesOf = (search: URLSearchParams) => search.get('type')?.split(',')
const publicType = (cms: Cms, type: string) => { if (!cms.config.schema.getDocument(type)?.publicApi) throw notFound('Content type') }
/** Lists filtered with GROQ in the structure, or in the options of a reference. */
async function idsFromGroq(cms: Cms, search: URLSearchParams, perspective: Perspective): Promise<string[] | undefined> {
  const filter = search.get('groq')
  if (!filter) return undefined
  let params = {}
  try { params = JSON.parse(search.get('params') ?? '{}') } catch { throw badRequest('"params" must be a JSON object') }
  const types = typesOf(search)?.filter(Boolean)
  const ids = await cms.groq(`*[${types?.length ? '_type in $ikuTypes && ' : ''}(${filter})]._id`, { ...params, ikuTypes: types }, { perspective, maxMs: GROQ_MS })
  if (!Array.isArray(ids)) throw badRequest('This GROQ filter does not select documents')
  return ids
}
/** For requests that anyone can make. */
const SMALL = 10_000
const fileIds = z.array(z.string().max(200)).min(1).max(1000)
const tagNames = z.array(z.string().max(60)).max(50)
/** One slow query keeps everyone else waiting. */
const GROQ_MS = 3000
const BUSY = 'Too many requests. Try again in a minute.'
/** Per minute. Requests are only counted for visitors whose address is known. Searches read everything, so those count in milliseconds, also for all visitors together. */
const requests = createBudget(600, BUSY)
const visitorSearching = createBudget(5_000, BUSY)
const searching = createBudget(20_000, BUSY)
/** GROQ of one editor, in milliseconds. */
const queries = createBudget(20_000, 'Your queries take too much time. Try again in a minute.')
function countRequest(cms: Cms, request: NextRequest): string | undefined {
  const visitor = clientIp(request, cms.env.CLIENT_IP_HEADER)
  if (visitor) { requests.assert(visitor); requests.spend(visitor, 1) }
  return visitor
}
/** A browser that signed in before, so that wrong guesses of others do not lock its owner out. */
const DEVICE_COOKIE = 'iku_device'
async function signIn(request: NextRequest, { token, user, expiresAt, device }: Session) {
  const jar = await cookies()
  const options = { httpOnly: true, sameSite: 'lax', secure: isHttps(request) } as const
  jar.set(SESSION_COOKIE, token, { ...options, path: '/', expires: new Date(expiresAt) })
  jar.set(DEVICE_COOKIE, device.token, { ...options, path: '/api/cms/auth', expires: new Date(device.expiresAt) })
  return { user }
}
/** A conversation has small pictures in it. */
const MAX_CHAT = 20 * 1024 * 1024
const MCP = 'mcp'
/** A key only opens MCP, and a session does not. */
const byKey: Identify = async (cms, request) => {
  const user = await cms.auth.userForKey(/^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1])
  if (!user) throw wrongKey()
  return user
}
const localOnly = (cms: Cms) => { if (cms.media.storage.name !== 'local') throw notFound('File') }

type Route = [method: string, path: string, access: Access, handler: Handler]
/** Method, path (`*` matches one part, `**` the rest), who may use it, and what it does. */
const ROUTES: Route[] = [
  ['GET', 'health', 'public', async ({ cms }) => {
    const start = performance.now()
    await cms.db.execute('SELECT 1')
    return { ok: true, databaseMs: Math.round(performance.now() - start), storage: cms.media.storage.name }
  }],

  // --- Published content, readable by anyone ---
  ['GET', 'content/*', 'public', async ({ request, params: [type], cms }) => {
    publicType(cms, type)
    const query = readQuery(request.nextUrl.searchParams)
    const visitor = countRequest(cms, request)
    const read = () => cms.content.query({ ...query, type, perspective: 'published', publicOnly: true, limits: PUBLIC_EXPAND })
    return NextResponse.json(await (query.search ? timed([[searching, 'everyone'], ...(visitor ? [[visitorSearching, visitor] as [Budget, string]] : [])], read) : read()), PUBLIC)
  }],
  ['GET', 'content/*/*', 'public', async ({ request, params: [type, slug], cms }) => {
    publicType(cms, type)
    countRequest(cms, request)
    const { expand } = readQuery(request.nextUrl.searchParams)
    const { items } = await cms.content.query({ type, filter: { slug }, limit: 1, expand, perspective: 'published', publicOnly: true, limits: PUBLIC_EXPAND })
    if (!items[0]) throw notFound()
    return NextResponse.json(items[0], PUBLIC)
  }],

  // --- Signing in ---
  ['POST', 'auth/login', 'public', async ({ request, cms }) => {
    const { email, password } = await body(request, z.object({ email: z.string().max(254), password: z.string().max(200) }), SMALL)
    const result = await cms.auth.login(email, password, clientIp(request, cms.env.CLIENT_IP_HEADER), request.cookies.get(DEVICE_COOKIE)?.value)
    return 'challenge' in result ? result : signIn(request, result)
  }],
  /** The second step, when the site asks for a code. */
  ['POST', 'auth/code', 'public', async ({ request, cms }) => {
    const { challenge, code } = await body(request, z.object({ challenge: z.string().max(100), code: z.string().max(20) }), SMALL)
    return signIn(request, await cms.auth.loginWithCode(challenge, code, request.cookies.get(DEVICE_COOKIE)?.value))
  }],
  ['POST', 'auth/logout', 'public', async ({ cms }) => {
    const jar = await cookies()
    const token = jar.get(SESSION_COOKIE)?.value
    if (token) await cms.auth.logout(token)
    jar.delete(SESSION_COOKIE)
    ;(await draftMode()).disable()
  }],
  ['GET', 'users', 'admin', async ({ cms }) => ({ items: await cms.auth.listUsers() })],
  ['POST', 'users', 'admin', async ({ request, cms }) => cms.auth.createUser(await body(request, z.unknown()))],
  ['PATCH', 'users/*', 'admin', async ({ request, params: [id], cms }) => cms.auth.updateUser(id, await body(request, z.unknown()))],
  ['DELETE', 'users/*', 'admin', async ({ params: [id], cms }) => cms.auth.removeUser(id)],

  // --- Documents ---
  ['GET', 'documents', 'editor', async ({ request, cms, user }) => {
    const search = request.nextUrl.searchParams
    const ids = search.get('ids')?.split(',').filter(Boolean).slice(0, 200)
    if (ids) return { items: await summarize(cms, [...(await cms.content.getMany(ids)).values()]), total: ids.length }
    const perspective = search.get('perspective') === 'published' ? 'published' : 'draft'
    const result = await cms.content.list({ ...readQuery(search), type: typesOf(search), ids: search.get('groq') ? await timed([[queries, user.id]], () => idsFromGroq(cms, search, perspective)) : undefined, unpublished: search.has('unpublished'), perspective })
    return { ...result, items: await summarize(cms, result.items, perspective) }
  }],
  /** Any GROQ query, drafts included. Only for editors: a query may read everything, and can be slow. */
  ['POST', 'groq', 'editor', async ({ request, cms, user }) => {
    const { query, params, perspective } = await body(request, z.object({ query: z.string().max(20_000), params: z.record(z.string(), z.unknown()).optional(), perspective: z.enum(['draft', 'published']).optional() }))
    return { result: (await timed([[queries, user.id]], () => cms.groq(query, params, { perspective, maxMs: GROQ_MS }))) ?? null }
  }],
  /** The assistant. The browser sends the whole conversation, as nothing of it is stored here. */
  ['POST', 'chat', 'editor', async ({ request, cms, user }) => {
    const { messages } = await body(request, z.object({ messages: z.array(z.unknown()).min(1).max(400) }), MAX_CHAT)
    return chat(cms, user, messages, { signal: request.signal })
  }],
  /** For apps such as Claude Code. Only with a key: see `byKey`. */
  ['POST', MCP, 'editor', async ({ request, cms, user }) => {
    const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
    const origin = URL.parse(`${isHttps(request) ? 'https' : 'http'}://${host}`)?.origin ?? request.nextUrl.origin
    const { status, body: answer } = await mcp(cms, user, { message: await body(request, z.unknown()), header: (name) => request.headers.get(name), origin })
    return answer === undefined ? new Response(null, { status }) : NextResponse.json(answer, { status })
  }],
  ['GET', 'keys', 'editor', async ({ cms, user }) => ({ items: await cms.auth.listKeys(user.id) })],
  ['POST', 'keys', 'editor', async ({ request, cms, user }) => cms.auth.createKey(user.id, await body(request, z.unknown()))],
  ['DELETE', 'keys/*', 'editor', async ({ params: [id], cms, user }) => cms.auth.removeKey(user.id, id)],
  ['GET', 'documents/*', 'editor', async ({ params: [id], cms }) => cms.content.get(id)],
  /** Saves the draft. `rev` must be the revision that was edited, or null for a new document. */
  ['PUT', 'documents/*', 'editor', async ({ request, params: [id], cms, user }) => {
    const { draft, rev, checkpoint } = await body(request, z.object({ draft: z.record(z.string(), z.unknown()), rev: z.string().nullable(), checkpoint: z.boolean().optional() }))
    return cms.content.save(id, draft, rev, { user, checkpoint })
  }],
  ['DELETE', 'documents/*', 'editor', async ({ params: [id], cms, user }) => { await cms.content.remove(id, user); revalidateContent() }],
  ['GET', 'documents/*/references', 'editor', async ({ params: [id], cms }) => ({ items: await cms.content.backlinks(id) })],
  /** Every language version of a document. Empty for a document that is not saved yet. */
  ['GET', 'documents/*/translations', 'editor', async ({ params: [id], cms }) => ({
    items: (await cms.content.translationsOf(id)).map((r) => ({ id: r.id, language: r.draft.language, status: r.status, document: { _id: r.id, _type: r.type, language: r.draft.language, slug: r.draft.slug, title: r.draft.title } })),
  })],
  ['POST', 'documents/*/translations', 'editor', async ({ request, params: [id], cms, user }) => cms.content.translate(id, (await body(request, z.object({ language: z.string().max(40) }))).language, user)],
  ['GET', 'documents/*/versions', 'editor', async ({ params: [id], cms }) => ({ items: await cms.content.versions(id) })],
  ['GET', 'documents/*/versions/*', 'editor', async ({ params: [id, version], cms }) => {
    if (!/^\d{1,15}$/.test(version)) throw notFound('Version')
    return { content: await cms.content.version(id, Number(version)) }
  }],
  ['POST', 'documents/*/restore', 'editor', async ({ request, params: [id], cms, user }) => {
    const { rev, version } = await body(request, z.object({ rev: z.string(), version: z.number().int() }))
    return cms.content.restore(id, version, rev, user)
  }],
  /** Sent by every open document, once a minute by default. */
  ['POST', 'documents/*/presence', 'editor', async ({ request, params: [documentId], cms, user }) => {
    const { client, leave, editing, seconds } = await body(request, z.object({ client: z.string().min(1).max(64), leave: z.boolean().optional(), editing: z.boolean().default(false), seconds: z.number().min(5).max(600).default(60) }))
    if (leave) return cms.presence.leave(documentId, client, user.id)
    return cms.presence.beat({ documentId, client, userId: user.id, editing, seconds })
  }],
  ['POST', 'documents/*/*', 'editor', async ({ request, params: [id, action], cms, user }) => {
    const { rev } = await body(request, z.object({ rev: z.string() }))
    if (action === 'discard') return cms.content.discard(id, rev, user)
    if (action !== 'publish' && action !== 'unpublish') throw notFound('Action')
    const record = action === 'publish' ? await cms.content.publish(id, rev, user) : await cms.content.unpublish(id, rev, user)
    revalidateContent()
    return record
  }],
  /** Turns draft preview on (`?path=/about`) or off (`?off=1&path=/about`), then goes to that page. */
  ['GET', 'preview', 'editor', async ({ request }) => {
    const search = request.nextUrl.searchParams
    const draft = await draftMode()
    if (search.has('off')) draft.disable()
    else draft.enable()
    const path = search.get('path') ?? '/'
    // Only a path on this site: `//host` and `/\host` would leave it, also with a tab in between, which browsers drop.
    return new NextResponse(null, { status: 307, headers: { location: /^\/(?![/\\])[^\\\x00-\x1f\x7f]*$/.test(path) ? path : '/' } })
  }],

  // --- Media ---
  ['GET', 'media', 'editor', async ({ request, cms }) => {
    const search = request.nextUrl.searchParams
    const choice = (name: keyof typeof MEDIA_CHOICES) => MEDIA_CHOICES[name].find((c) => c === search.get(name))
    return cms.media.list({
      search: search.get('search') ?? undefined, tag: search.get('tag') || undefined, limit: Number(search.get('limit')) || undefined, offset: Number(search.get('offset')) || undefined,
      kind: choice('kind'), show: choice('show'), shape: choice('shape'), order: choice('order'),
    } as MediaQuery)
  }],
  ['GET', 'media/tags', 'editor', async ({ cms }) => ({ items: await cms.media.tags() })],
  ['POST', 'media/tags', 'editor', async ({ request, cms }) => {
    const { ids, ...changes } = await body(request, z.object({ ids: fileIds, add: tagNames.optional(), remove: tagNames.optional() }))
    await cms.media.tagMany(ids, changes)
    revalidateContent()
  }],
  ['POST', 'media/delete', 'editor', async ({ request, cms }) => cms.media.removeMany((await body(request, z.object({ ids: fileIds }))).ids)],
  ['POST', 'media/presign', 'editor', async ({ request, cms }) =>
    cms.media.presign(await body(request, z.object({ filename: z.string().min(1).max(300), mimeType: z.string(), size: z.int().positive() })))],
  ['POST', 'media/complete', 'editor', async ({ request, cms }) =>
    cms.media.complete(await body(request, z.object({
      key: z.string(),
      meta: z.object({ filename: z.string().max(300), width: z.int().positive(), height: z.int().positive() }).partial().optional(),
    })))],
  // Only used when no S3 bucket is configured: the app stores and serves files itself.
  ['GET', 'media/file/**', 'public', async ({ params: [key], cms }) => {
    localOnly(cms)
    const file = await cms.media.storage.head(key)
    if (!file) throw notFound('File')
    return new Response(Readable.toWeb(await cms.media.storage.read(key)) as ReadableStream, {
      headers: {
        'content-type': file.mimeType, 'content-length': String(file.size), 'cache-control': 'public, max-age=31536000, immutable',
        // Uploads share the site's origin here, so an SVG opened directly must not be able to run scripts.
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox", 'x-content-type-options': 'nosniff',
      },
    })
  }],
  ['PUT', 'media/file/**', 'editor', async ({ request, params: [key], cms }) => {
    localOnly(cms)
    if (!request.body) throw badRequest('No file was sent')
    await cms.media.storage.write(key, Readable.fromWeb(request.body as any), { mimeType: '', size: 0 })
  }],
  ['GET', 'media/*', 'editor', async ({ params: [id], cms }) => cms.media.get(id)],
  ['GET', 'media/*/documents', 'editor', async ({ params: [id], cms }) => ({ items: await summarize(cms, [...(await cms.content.getMany(await cms.media.usedBy(id))).values()].sort((a, b) => b.updatedAt - a.updatedAt)) })],
  ['PATCH', 'media/*', 'editor', async ({ request, params: [id], cms }) => {
    const text = z.string().max(2000).nullable()
    const asset = await cms.media.update(id, await body(request, z.object({ title: text, alt: text, description: text, credit: text, tags: tagNames }).partial()))
    // Pages may show these, through a GROQ query.
    revalidateContent()
    return asset
  }],
  ['DELETE', 'media/*', 'editor', async ({ params: [id], cms }) => cms.media.remove(id)],
]

/** The routes of one plugin, behind its name. They go through the same checks as the others. */
async function pluginRoutes(getCms: GetCms, name = ''): Promise<Route[]> {
  const { plugins } = await getCms()
  return (await plugins.routes(name)).map((route) => [route.method, ['plugins', name, ...route.path.split('/')].filter(Boolean).join('/'), route.access, async ({ request, params, cms, user }) => {
    const open = route.access === 'public'
    if (open) countRequest(cms, request)
    // Read here, so that a plugin cannot forget to limit it.
    const sized = request.body ? new NextRequest(request.url, { method: request.method, headers: request.headers, body: await readBytes(request, route.maxBytes ?? (open ? SMALL : undefined)) }) : request
    return plugins.attempt(name, `${route.method} ${route.path}`, () => route.handler({ request: sized, params, user, config: cms.config, content: cms.content, clearCache: revalidateContent }), true)
  }])
}

/** The values behind the wildcards, or null when the path does not match. */
export function matchPath(pattern: string, path: string[]): string[] | null {
  const parts = pattern.split('/')
  const found: string[] = []
  for (const [i, part] of parts.entries()) {
    if (part === '**') return path.length > i ? [...found, path.slice(i).join('/')] : null
    if (path[i] === undefined || (part !== '*' && part !== path[i])) return null
    if (part === '*') found.push(path[i])
  }
  return path.length === parts.length ? found : null
}

type RouteContext = { params: Promise<{ path: string[] }> }
export function createHandlers(getCms: GetCms) {
  async function dispatch(request: NextRequest, path: string[], who?: Identify): Promise<Response> {
    const method = request.method === 'HEAD' ? 'GET' : request.method
    if (method === 'POST' && path.join('/') === 'batch' && !who) return respond(getCms, request, 'editor', batch, [])
    let routes = ROUTES
    if (path[0] === 'plugins') try { routes = await pluginRoutes(getCms, path[1]) } catch (error) { return respond(getCms, request, 'public', () => { throw error }, []) }
    let wrongMethod = false
    for (const [routeMethod, pattern, access, handler] of routes) {
      const found = matchPath(pattern, path)
      if (found && routeMethod === method) return respond(getCms, request, access, handler, found, pattern === MCP ? byKey : who)
      wrongMethod ||= !!found
    }
    return respond(getCms, request, 'public', () => { throw wrongMethod ? new AppError(405, 'method_not_allowed', `${method} is not supported here`) : notFound('Page') }, [])
  }

  /**
   * Several requests in one call: changes first and in order, then everything that reads, together.
   * Each goes through the same checks as it would alone, and one that fails does not stop the others.
   */
  const batch: Handler = async ({ request, user }) => {
    const items = await body(request, z.array(z.object({ method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), path: z.string().startsWith('/'), body: z.unknown().optional() })).min(1).max(20))
    // All addresses are checked before anything is changed.
    const urls = items.map((item) => {
      const url = new URL(`/api/cms${item.path}`, request.nextUrl.origin)
      // Checked after the address is resolved. Signing in, files and pages do not answer with JSON alone.
      if (!/^\/api\/cms\/(documents|media(?!\/file\/)|query|groq|users|keys)(\/|$)/.test(url.pathname)) throw badRequest(`${item.path} cannot be part of a batch`)
      try { return { url, path: url.pathname.split('/').slice(3).map(decodeURIComponent) } } catch { throw badRequest(`${item.path} is not a valid address`) }
    })
    const run = async (item: (typeof items)[number], i: number) => {
      const { url, path } = urls[i]
      const headers = new Headers(request.headers)
      headers.delete('content-length')
      const inner = new NextRequest(url, { method: item.method, headers, ...(item.method !== 'GET' && item.body !== undefined && { body: JSON.stringify(item.body) }) })
      const response = await dispatch(inner, path, async () => user)
      return { status: response.status, body: await response.json() }
    }
    const results: Awaited<ReturnType<typeof run>>[] = []
    for (const [i, item] of items.entries()) if (item.method !== 'GET') results[i] = await run(item, i)
    await Promise.all(items.map(async (item, i) => { if (item.method === 'GET') results[i] = await run(item, i) }))
    return results
  }

  const handle = async (request: NextRequest, { params }: RouteContext) => dispatch(request, (await params).path)
  return { GET: handle, POST: handle, PUT: handle, PATCH: handle, DELETE: handle }
}
