import { Readable } from 'node:stream'
import { text } from 'node:stream/consumers'
import { beforeAll, describe, expect, it } from 'vitest'
import { type Auth, createAuth, type Session } from '@/core/auth'
import type { Db } from '@/core/db'
import { readEnv } from '@/core/env'
import { createLocalDriver, createMediaStore, createS3Driver } from '@/core/media-store'
import { tempDir, testDb } from './helpers'

let db: Db
let auth: Auth
beforeAll(async () => { db = await testDb(); auth = createAuth(db) })
const person = (email: string, role = 'editor') => ({ email, name: 'Someone', role, password: 'correct horse' })

describe('auth', () => {
  it('logs in, resolves the session and logs out', async () => {
    await auth.createUser(person('Admin@Example.com', 'admin'))
    const { token, user } = await auth.login('admin@example.com ', 'correct horse') as Session
    expect(user.role).toBe('admin')
    expect(await auth.userForToken(token)).toMatchObject({ email: 'admin@example.com' })
    const { rows } = await db.execute('SELECT * FROM sessions')
    expect(JSON.stringify(rows)).not.toContain(token)
    await auth.logout(token)
    expect(await auth.userForToken(token)).toBeNull()
  })
  it('gives the same error for a wrong password and an unknown account', async () => {
    const errors = await Promise.all([['admin@example.com', 'nope'], ['ghost@example.com', 'nope']].map(([e, p]) => auth.login(e, p).catch((x) => x.message)))
    expect(new Set(errors).size).toBe(1)
  })
  it('limits attempts per account', async () => {
    await auth.createUser(person('limited@example.com'))
    for (let i = 0; i < 10; i++) await auth.login('limited@example.com', 'wrong').catch(() => {})
    await expect(auth.login('limited@example.com', 'correct horse')).rejects.toMatchObject({ status: 429 })
  })
  it('never loses the last admin', async () => {
    const [admin] = (await auth.listUsers()).filter((u) => u.role === 'admin')
    await expect(auth.removeUser(admin.id)).rejects.toMatchObject({ code: 'last_admin' })
    await expect(auth.updateUser(admin.id, { role: 'editor' })).rejects.toMatchObject({ code: 'last_admin' })
    const second = await auth.createUser(person('second@example.com', 'admin'))
    await auth.updateUser(admin.id, { role: 'editor' })
    await expect(auth.removeUser(second.id)).rejects.toMatchObject({ code: 'last_admin' })
  })
  it('ends sessions on password change and removal', async () => {
    const user = await auth.createUser(person('temp@example.com'))
    const first = await auth.login(user.email, 'correct horse') as Session
    await auth.updateUser(user.id, { password: 'another password' })
    expect(await auth.userForToken(first.token)).toBeNull()
    const next = await auth.login(user.email, 'another password') as Session
    await auth.removeUser(user.id)
    expect(await auth.userForToken(next.token)).toBeNull()
  })
  it('rejects weak and duplicate accounts', async () => {
    await expect(auth.createUser({ ...person('x@example.com'), password: 'short' })).rejects.toMatchObject({ status: 400 })
    await expect(auth.createUser(person('admin@example.com'))).rejects.toMatchObject({ code: 'email_taken' })
  })
})

const uuid = (id: string) => `00000000-0000-0000-0000-${id.charCodeAt(0).toString().padStart(12, '0')}`
describe('media', () => {
  it('uploads, records and deletes a file', async () => {
    const storage = createLocalDriver(tempDir())
    const media = createMediaStore({ db, storage })
    const ticket = await media.presign({ filename: 'Mijn Foto é.TXT', mimeType: 'text/plain', size: 5 })
    expect(ticket.key).toMatch(/\/mijn-foto-e\.txt$/)
    await expect(media.complete({ key: ticket.key })).rejects.toMatchObject({ status: 400 })
    await storage.write(ticket.key, Readable.from([Buffer.from('hello')]))
    await expect(storage.write(ticket.key, Readable.from(['x']))).rejects.toMatchObject({ status: 409 })
    const asset = await media.complete({ key: ticket.key, meta: { filename: 'Mijn Foto.txt' } })
    expect(asset).toMatchObject({ id: ticket.id, size: 5, mimeType: 'text/plain' })
    expect(await text(await storage.read(ticket.key))).toBe('hello')
    expect((await media.list({ search: 'mijn', kind: 'file' })).total).toBe(1)
    await db.execute('INSERT INTO doc_refs (source_id, target_id, field_path) VALUES (?, ?, ?)', ['doc', asset.id, 'x.asset'])
    await expect(media.remove(asset.id)).rejects.toMatchObject({ code: 'referenced' })
    await db.execute('DELETE FROM doc_refs WHERE source_id = ?', ['doc'])
    await media.remove(asset.id)
    expect(await storage.head(ticket.key)).toBeNull()
  })
  it('describes, tags, filters and sorts files', async () => {
    const media = createMediaStore({ db, storage: createLocalDriver(tempDir()) })
    await db.execute('DELETE FROM media_assets')
    const add = (id: string, mime: string, size: number, meta: object) => db.execute('INSERT INTO media_assets VALUES (?, ?, ?, ?, ?, ?, ?)', [id, `2024/01/${uuid(id)}/${id}.x`, `/${id}`, mime, size, JSON.stringify(meta), size])
    await add('a', 'image/png', 1, { filename: 'beach.png', width: 20, height: 10 })
    await add('b', 'image/png', 2, { filename: 'Area.png', width: 10, height: 20 })
    await add('c', 'video/mp4', 3, { filename: 'clip.mp4' })
    await db.execute('INSERT INTO doc_refs (source_id, target_id, field_path) VALUES (?, ?, ?)', ['doc', 'a', 'x.asset'])
    const ids = async (query: Parameters<typeof media.list>[0]) => (await media.list(query)).items.map((f) => f.id)

    expect(await ids({})).toEqual(['c', 'b', 'a'])
    expect(await ids({ order: 'name' })).toEqual(['b', 'a', 'c'])
    expect(await ids({ kind: 'file' })).toEqual(['c'])
    expect(await ids({ kind: 'document' })).toEqual([])
    expect(await ids({ shape: 'landscape' })).toEqual(['a'])
    expect(await ids({ show: 'used' })).toEqual(['a'])
    expect(await ids({ show: 'unused' })).toEqual(['c', 'b'])

    // Each keeps what the other wrote.
    await Promise.all([media.update('a', { alt: ' People on a beach ' }), media.update('a', { title: 'Summer' })])
    expect((await media.get('a')).meta).toEqual({ filename: 'beach.png', width: 20, height: 10, alt: 'People on a beach', title: 'Summer' })
    expect(await ids({ show: 'no-alt' })).toEqual(['b'])
    expect(await ids({ search: 'people' })).toEqual(['a'])
    expect(await ids({ search: 'beach summer people' })).toEqual(['a'])
    expect(await ids({ search: 'beach winter' })).toEqual([])
    expect((await media.update('a', { title: '' })).meta.title).toBeUndefined()

    await media.tagMany(['a', 'b'], { add: ['team', ' 2024 ', 'team'] })
    await media.tagMany(['b'], { add: ['office'], remove: ['2024'] })
    expect(await media.tags()).toEqual([{ tag: '2024', count: 1 }, { tag: 'office', count: 1 }, { tag: 'team', count: 2 }])
    expect((await media.get('b')).meta.tags).toEqual(['office', 'team'])
    expect(await ids({ tag: 'team' })).toEqual(['b', 'a'])
    expect(await ids({ show: 'no-tags' })).toEqual(['c'])

    expect(await media.usedBy('a')).toEqual(['doc'])
    expect(await media.removeMany(['a', 'b', 'gone'])).toEqual({ removed: ['b'], used: ['a'] })
    expect(await ids({})).toEqual(['c', 'a'])
    await db.execute('DELETE FROM doc_refs WHERE source_id = ?', ['doc'])
  })
  it('refuses disallowed types, big files and path traversal', async () => {
    const storage = createLocalDriver(tempDir())
    const media = createMediaStore({ db, storage })
    await expect(media.presign({ filename: 'x.html', mimeType: 'text/html', size: 1 })).rejects.toMatchObject({ status: 400 })
    await expect(media.presign({ filename: 'x.png', mimeType: 'image/png', size: 1e12 })).rejects.toMatchObject({ status: 413 })
    await expect(storage.read('../../etc/passwd')).rejects.toMatchObject({ status: 400 })
  })
  it('signs the type and size of S3 uploads', async () => {
    const driver = createS3Driver(readEnv({ S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'k', S3_SECRET_ACCESS_KEY: 's', S3_PUBLIC_URL: 'https://cdn.example.com/', S3_ENDPOINT: 'https://r2.example.com' }))
    const url = new URL(await driver.uploadUrl('2026/01/a.png', 'image/png', 12))
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe('content-length;content-type;host')
    expect(driver.publicUrl('a')).toBe('https://cdn.example.com/a')
    expect(() => readEnv({ S3_BUCKET: 'only' })).toThrow('S3_PUBLIC_URL')
  })
})
