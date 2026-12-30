import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDb } from '@/core/db'
import { createLocalDriver } from '@/core/media-store'
import { migrate } from '@/core/migrate'
import { exportBundle, importBundle, rebaseMedia } from '@/cli/export-bundle'
import { provisionDatabase } from '@/cli/provision-org'
import { tempDir, testDb } from './helpers'

describe('export and import', () => {
  it('round-trips every row, awkward text included', async () => {
    const db = await testDb(['rank'])
    const awkward = JSON.stringify({ _type: 'post', slug: 'x', rank: 3, title: `it's "quoted"; -- not a comment\n\r\u2028 é 🎉` })
    await db.execute('INSERT INTO documents (id, draft_json, published_json, rev, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', ['a', awkward, awkward, 'r', 1, 2])
    await db.batch(Array.from({ length: 450 }, (_, i) => ({ sql: 'INSERT INTO documents (id, draft_json, rev, created_at, updated_at) VALUES (?, ?, ?, 1, 2)', args: [`n${i}`, `{"_type":"post"}\n--${i}`.split('\n')[0], 'r'] })))
    await db.execute('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)', ['u', 'a@b.c', "O'Neil\nJr", 'admin', 'h', 1])
    await db.execute('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', ['SESSIONHASH', 'u', 1, 1])

    const mediaDir = tempDir()
    const storage = createLocalDriver(mediaDir)
    const key = '2026/01/00000000-0000-0000-0000-000000000001/a.txt'
    mkdirSync(dirname(join(mediaDir, key)), { recursive: true })
    writeFileSync(join(mediaDir, key), 'file body')
    await db.execute('INSERT INTO media_assets (id, storage_key, public_url, mime_type, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)', ['m', key, 'https://old/a.txt', 'text/plain', 9, 1])

    const directory = join(tempDir(), 'bundle')
    expect(await exportBundle({ db, storage, directory, withMedia: true })).toEqual({ documents: 451, media: 1, downloaded: 1, missing: [] })
    expect(readFileSync(join(directory, 'media', key), 'utf8')).toBe('file body')
    expect(readFileSync(join(directory, 'backup.sql'), 'utf8')).not.toContain('SESSIONHASH')
    expect(statSync(join(directory, 'backup.sql')).mode & 0o077).toBe(0)

    const target = openDb(`file:${join(tempDir(), 'target.db')}`)
    await importBundle(target, directory)
    await migrate(target, ['rank'])
    for (const table of ['documents', 'users', 'media_assets']) {
      const sql = `SELECT * FROM ${table} ORDER BY id`
      expect((await target.execute(sql)).rows.map((r) => ({ ...r }))).toEqual((await db.execute(sql)).rows.map((r) => ({ ...r })))
    }
    await expect(importBundle(target, directory)).rejects.toThrow('already contains')
    await rebaseMedia(target, storage)
    expect((await target.execute('SELECT public_url FROM media_assets')).rows[0].public_url).toBe(`/api/cms/media/file/${key}`)
    target.close()
  })
})

describe('provisioning', () => {
  const fake = (databases: { name: string; hostname: string }[]) => {
    const calls: unknown[][] = []
    const client = {
      groups: { list: async () => [], create: async (...a: unknown[]) => void calls.push(['group', ...a]) },
      databases: {
        list: async () => databases,
        create: async (name: string, o: unknown) => { calls.push(['create', name, o]); return { name, hostname: `${name}-org.turso.io` } },
        createToken: async (name: string, o: unknown) => { calls.push(['token', name, o]); return { jwt: 'jwt' } },
      },
    }
    return { calls, client: client as any }
  }
  it('creates the group, database and token', async () => {
    const { client, calls } = fake([])
    expect(await provisionDatabase(client, { name: 'acme', group: 'default', location: 'ams' })).toEqual({ url: 'libsql://acme-org.turso.io', authToken: 'jwt', created: true })
    expect(calls).toEqual([['group', 'default', 'ams'], ['create', 'acme', { group: 'default' }], ['token', 'acme', { authorization: 'full-access' }]])
  })
  it('reuses an existing database', async () => {
    const { client, calls } = fake([{ name: 'acme', hostname: 'h.turso.io' }])
    expect((await provisionDatabase(client, { name: 'acme', group: 'g', location: 'ams' })).created).toBe(false)
    expect(calls.some((c) => c[0] === 'create')).toBe(false)
    await expect(provisionDatabase(client, { name: 'Bad Name', group: 'g', location: 'ams' })).rejects.toThrow('lowercase')
  })
})
