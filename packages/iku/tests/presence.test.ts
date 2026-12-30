import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createAuth } from '@/core/auth'
import { createPresence, type Presence } from '@/core/presence'
import { testDb } from './helpers'

let presence: Presence
const users: Record<string, string> = {}
beforeAll(async () => {
  const db = await testDb()
  presence = createPresence(db)
  for (const name of ['Ada', 'Robin']) users[name] = (await createAuth(db).createUser({ email: `${name}@example.com`, password: 'correct-horse', name, role: 'editor' })).id
  await db.execute(`INSERT INTO documents (id, draft_json, rev, created_at, updated_at) VALUES ('d', '{"_type":"x"}', 'rev-1', 1, 1)`)
})
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })
const beat = (name: string, client: string, more = {}) => presence.beat({ documentId: 'd', client, userId: users[name], editing: false, seconds: 60, ...more })

it('knows who has a document open, until they stop reporting or leave', async () => {
  expect(await beat('Ada', 'a')).toEqual({ others: [], rev: 'rev-1' })
  expect((await beat('Robin', 'r', { editing: true })).others).toMatchObject([{ name: 'Ada', editing: false }])
  expect((await beat('Ada', 'a')).others).toMatchObject([{ name: 'Robin', editing: true }])
  expect((await beat('Ada', 'a', { documentId: 'other' })).others).toEqual([])

  // One missed report is fine, two are not.
  vi.setSystemTime(1_000_000 + 121_000)
  expect((await beat('Ada', 'a')).others).toHaveLength(1)
  vi.setSystemTime(1_000_000 + 151_000)
  expect((await beat('Ada', 'a')).others).toHaveLength(0)

  await beat('Robin', 'r')
  await presence.leave('d', 'r', users.Ada)
  expect((await beat('Ada', 'a')).others).toHaveLength(1)
  await presence.leave('d', 'r', users.Robin)
  expect((await beat('Ada', 'a')).others).toHaveLength(0)
})
