import { NextRequest } from 'next/server'
import { beforeAll, expect, it } from 'vitest'
import demo from '../../../apps/demo/src/iku.config'
import type { Session } from '@/core/auth'
import { createHandlers } from '@/next/handlers'
import { SESSION_COOKIE } from '@/next/http'
import { type Cms, createCms } from '@/server/cms'
import { testDb } from './helpers'

let cms: Cms
let handlers: ReturnType<typeof createHandlers>
const tokens: Record<string, string> = {}
beforeAll(async () => {
  cms = await createCms(demo, { db: await testDb() })
  handlers = createHandlers(async () => cms)
  for (const role of ['admin', 'editor'] as const) {
    const user = { email: `${role}@example.com`, password: 'correct-horse' }
    await cms.auth.createUser({ ...user, name: role, role })
    tokens[role] = (await cms.auth.login(user.email, user.password) as Session).token
  }
})
const send = async (items: unknown, { as = 'editor', origin = 'http://localhost' } = {}) => {
  const request = new NextRequest('http://localhost/api/cms/batch', { method: 'POST', headers: { host: 'localhost', origin, cookie: `${SESSION_COOKIE}=${tokens[as] ?? ''}` }, body: JSON.stringify(items) })
  const response = await handlers.POST(request, { params: Promise.resolve({ path: ['batch'] }) })
  return { status: response.status, body: await response.json() }
}
const put = (id: string, title: string, rev: string | null = null) => ({ method: 'PUT', path: `/documents/${id}`, body: { draft: { _type: 'category', title }, rev } })

it('changes first, so that what it reads is up to date', async () => {
  const { status, body } = await send([{ method: 'GET', path: '/documents?type=category' }, put('a', 'New')])
  expect(status).toBe(200)
  expect(body[0].body.items).toMatchObject([{ id: 'a', preview: { title: 'New' } }])
  expect(body[1]).toMatchObject({ status: 200, body: { id: 'a' } })
})

it('reports each failure on its own', async () => {
  const { status, body } = await send([put('a', 'Conflict', 'old-rev'), { method: 'GET', path: '/documents/a' }, { method: 'GET', path: '/documents/nope' }])
  expect(status).toBe(200)
  expect(body.map((r: { status: number }) => r.status)).toEqual([409, 200, 404])
  expect(body[0].body.error.code).toBe('rev_mismatch')
  expect(body[1].body.draft.title).toBe('New')
})

it('gives nobody more access than a separate request would', async () => {
  const users = [{ method: 'GET', path: '/users' }]
  expect((await send(users)).body[0].status).toBe(403)
  expect((await send(users, { as: 'admin' })).body[0].status).toBe(200)
  expect((await send(users, { as: 'nobody' })).status).toBe(401)
  expect((await send(users, { as: 'admin', origin: 'https://evil.example' })).status).toBe(403)
})

it('refuses other addresses before changing anything', async () => {
  for (const path of ['/auth/login', '/documents/../auth/login', '/batch', '/documents/../../../x', '/media/file/x', '/documents/%E0%A4%A']) {
    const { status, body } = await send([put('never', 'Never'), { method: 'POST', path }])
    expect(status, path).toBe(400)
    expect(body.error.message).toMatch(/cannot be part of a batch|not a valid address/)
  }
  expect((await send(Array.from({ length: 21 }, () => ({ method: 'GET', path: '/documents' })))).status).toBe(400)
  await expect(cms.content.get('never')).rejects.toThrow('not found')
})
