import { randomUUID } from 'node:crypto'
import { cookies } from 'next/headers'
import { type NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { AppError, badRequest } from '../core/errors.js'
import { log } from '../core/log.js'
import type { CurrentUser } from '../core/schema/index.js'
import type { Cms } from '../server/cms.js'

export const SESSION_COOKIE = 'iku_session'

export type GetCms = () => Promise<Cms>
export type Access = 'public' | 'editor' | 'admin'
export interface Context { request: NextRequest; params: string[]; cms: Cms; user: CurrentUser }
export type Handler = (context: Context) => unknown

/** Who is asking. Requests in one batch share the answer. */
export type Identify = (cms: Cms, request: NextRequest) => Promise<CurrentUser | null>
/**
 * The visitor's address, from the header named in `CLIENT_IP_HEADER`. Without that setting it is
 * unknown, because anyone can send such a header when no proxy overwrites it.
 */
export const clientIp = (request: NextRequest, header: string | undefined): string | undefined =>
  (header && request.headers.get(header)?.split(',').at(-1)?.trim()) || undefined

export const identify: Identify = (cms, request) => cms.auth.userForToken(request.cookies.get(SESSION_COOKIE)?.value)

/**
 * Runs a handler with authentication, a same-origin check, error formatting and logging.
 * Every response carries `x-request-id`; the same id is on the log line for that request.
 */
export async function respond(getCms: GetCms, request: NextRequest, access: Access, handler: Handler, params: string[], who: Identify = identify): Promise<Response> {
  const requestId = randomUUID()
  const start = performance.now()
  let response: Response
  let user: CurrentUser | null = null
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') assertSameOrigin(request)
    // A link on another site takes the session along. Only the preview is meant to be opened that way.
    else if (access !== 'public' && request.headers.get('sec-fetch-site') === 'cross-site' && !request.nextUrl.pathname.endsWith('/preview')) throw new AppError(403, 'bad_origin', 'Request blocked: it came from another site')
    const cms = await getCms()
    if (access !== 'public') {
      user = await who(cms, request)
      if (!user) throw new AppError(401, 'unauthenticated', 'Sign in to continue')
      if (access === 'admin' && user.role !== 'admin') throw new AppError(403, 'forbidden', 'Only admins can do this')
    }
    const result = await handler({ request, params, cms, user: user as CurrentUser })
    response = result instanceof Response ? result : NextResponse.json(result ?? { ok: true })
  } catch (error) {
    const known = error instanceof AppError
    if (!known) log.error('request.failed', { requestId, method: request.method, path: request.nextUrl.pathname, error })
    response = NextResponse.json({
      error: known
        ? { code: error.code, message: error.message, details: error.details, requestId }
        : { code: 'internal', message: 'Something went wrong on the server', requestId },
    }, { status: known ? error.status : 500 })
  }
  response.headers.set('x-request-id', requestId)
  if (!response.headers.has('cache-control')) response.headers.set('cache-control', 'no-store')
  log[response.status >= 500 ? 'error' : 'info']('request', {
    requestId, method: request.method, path: request.nextUrl.pathname, status: response.status, ms: Math.round(performance.now() - start), userId: user?.id,
  })
  return response
}

/** Blocks cross-site form posts and fetches. Clients without an Origin header are not browsers. */
function assertSameOrigin(request: NextRequest) {
  const origin = request.headers.get('origin')
  if (!origin) return
  // Without SITE_URL, only the proxy in front knows the public address.
  const site = process.env.SITE_URL?.trim()
  const allowed = [request.headers.get('host'), site ? URL.parse(site)?.host : request.headers.get('x-forwarded-host')]
  const host = URL.parse(origin)?.host
  if (!host || !allowed.includes(host)) throw new AppError(403, 'bad_origin', 'Request blocked: it came from another site')
}

export const isHttps = (request: NextRequest) =>
  !!process.env.SITE_URL?.trim().startsWith('https:') || (request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol).startsWith('https')

/** Enough for the largest document (2 MB) with everything that travels along in a batch. */
const MAX_BODY = 5_000_000

/** Counts while reading, because `Content-Length` can be missing or wrong. */
export async function readBytes(request: NextRequest, max = MAX_BODY): Promise<Buffer<ArrayBuffer>> {
  const parts: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) {
      await reader.cancel().catch(() => {})
      throw new AppError(413, 'too_large', 'This request is too large')
    }
    parts.push(value)
  }
  return Buffer.concat(parts)
}

export async function body<T extends z.ZodType>(request: NextRequest, shape: T, max = MAX_BODY): Promise<z.output<T>> {
  const text = (await readBytes(request, max)).toString('utf8')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw badRequest('The request body is not valid JSON') }
  const parsed = shape.safeParse(json)
  if (!parsed.success) throw badRequest(z.prettifyError(parsed.error), parsed.error.issues)
  return parsed.data
}

/** The signed-in user, for server components. */
export async function currentUser(getCms: GetCms): Promise<CurrentUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value
  return token ? (await getCms()).auth.userForToken(token) : null
}
