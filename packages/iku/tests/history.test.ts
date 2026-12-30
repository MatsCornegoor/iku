import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineConfig } from '@/core/config'
import type { Db } from '@/core/db'
import { type Cms, createCms } from '@/server/cms'
import { testDb } from './helpers'

const types = [{ name: 'note', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'about', type: 'reference', to: [{ type: 'note' }] }] }] as any
let db: Db
let cms: Cms
let ann: { id: string; email: string; name: string; role: 'admin' | 'editor' }
let bo: typeof ann
const open = async (history?: false | { versions: number }) => { cms = await createCms(defineConfig({ title: 'T', types, history }), { db }) }
beforeEach(async () => {
  db = await testDb()
  await open()
  const add = (name: string) => cms.auth.createUser({ name, email: `${name}@example.com`, role: 'editor', password: 'correct horse' })
  ann = await add('ann'); bo = await add('bo')
  return () => { vi.useRealTimers() }
})
const save = (title: string, rev: string | null, user = ann, more: object = {}) => cms.content.save('n', { _type: 'note', title }, rev, { userId: user.id, ...more })
/** Newest first, as `kind title by`. */
const seen = async () => Promise.all((await cms.content.versions('n')).map(async (v) => `${v.kind} ${(await cms.content.version('n', v.id)).title} ${v.user?.name ?? '-'}`))

describe('version history', () => {
  it('keeps one version per person per session, and marks what was published', async () => {
    let { rev } = await save('a', null)
    ;({ rev } = await save('ab', rev))
    ;({ rev } = await save('abc', rev))
    expect(await seen()).toEqual(['edited abc ann'])
    ;({ rev } = await cms.content.publish('n', rev, ann))
    expect(await seen()).toEqual(['published abc ann'])
    ;({ rev } = await save('abcd', rev))
    ;({ rev } = await save('bo was here', rev, bo))
    await cms.content.publish('n', rev, ann)
    expect(await seen()).toEqual(['published bo was here ann', 'edited bo was here bo', 'edited abcd ann', 'published abc ann'])
  })
  it('starts a new version after ten minutes', async () => {
    const { rev } = await save('a', null)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 })
    await save('b', rev)
    expect(await seen()).toEqual(['edited b ann', 'edited a ann'])
  })
  it('keeps what is written over on purpose', async () => {
    const { rev } = await save('first tab', null)
    await save('second tab', rev, ann, { checkpoint: true })
    expect(await seen()).toEqual(['edited second tab ann', 'edited first tab ann'])
  })
  it('restores into the draft and leaves the live version alone', async () => {
    await cms.content.save('m', { _type: 'note', title: 'm' }, null)
    let { rev } = await cms.content.save('n', { _type: 'note', title: 'old', about: { _type: 'reference', _ref: 'm' } }, null, { userId: ann.id })
    ;({ rev } = await save('new', rev, bo))
    await cms.content.publish('m', (await cms.content.get('m')).rev)
    ;({ rev } = await cms.content.publish('n', rev, bo))
    expect(await cms.content.backlinks('m')).toEqual([])
    const old = (await cms.content.versions('n')).at(-1)!
    const restored = await cms.content.restore('n', old.id, rev, bo.id)
    expect(restored).toMatchObject({ hasChanges: true, draft: { title: 'old' }, published: { title: 'new' } })
    expect(await cms.content.backlinks('m')).toHaveLength(1)
    expect((await seen())[0]).toBe('restored old bo')
    await cms.content.discard('n', restored.rev, ann.id)
    expect((await seen())[0]).toBe('discarded new ann')
    await expect(cms.content.restore('n', old.id, rev)).rejects.toMatchObject({ code: 'rev_mismatch' })
    await expect(cms.content.restore('m', old.id, (await cms.content.get('m')).rev)).rejects.toMatchObject({ status: 404 })
  })
  it('records nothing for a save that lost', async () => {
    const { rev } = await save('a', null)
    const results = await Promise.allSettled([save('left', rev, bo), save('right', rev, ann)])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const titles = await seen()
    expect(titles[0]).toContain((await cms.content.get('n')).draft.title)
    expect(titles.join()).not.toMatch(/left.*right|right.*left/)
  })
  it('starts with how older content was before its first change', async () => {
    await open(false)
    let { rev } = await save('live', null)
    ;({ rev } = await cms.content.publish('n', rev))
    ;({ rev } = await save('draft', rev))
    expect(await seen()).toEqual([])
    await open()
    await save('now', rev)
    expect(await seen()).toEqual(['edited now ann', 'edited draft -', 'published live -'])
  })
  it('keeps the newest ones, and nothing of a deleted document', async () => {
    await open({ versions: 3 })
    let rev: string | null = null
    for (const title of ['1', '2', '3', '4', '5']) ({ rev } = await save(title, rev, ann, { checkpoint: true }))
    expect(await seen()).toEqual(['edited 5 ann', 'edited 4 ann', 'edited 3 ann'])
    await cms.auth.removeUser(ann.id)
    expect((await seen())[0]).toBe('edited 5 -')
    await cms.content.remove('n')
    expect((await db.execute('SELECT * FROM document_versions')).rows).toHaveLength(0)
  })
})
