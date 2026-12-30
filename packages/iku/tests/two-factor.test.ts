import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Auth, type Challenge, createAuth } from '@/core/auth'
import { defineConfig } from '@/core/config'
import type { Db } from '@/core/db'
import { readEnv } from '@/core/env'
import { createMailer, type Mail } from '@/core/mailer'
import { createCms } from '@/server/cms'
import { testDb } from './helpers'

let db: Db
let auth: Auth
let mails: Mail[]
let id: string
const password = 'correct horse'
const email = 'ann@example.com'
const code = () => /code is (\d{6})/.exec(mails.at(-1)!.text)![1]
const other = (value: string) => (value === '000000' ? '000001' : '000000')
const challenge = async () => ((await auth.login(email, password)) as Challenge).challenge

beforeEach(async () => {
  db = await testDb()
  mails = []
  auth = createAuth(db, { twoFactor: true, sendMail: async (mail) => { mails.push(mail) }, title: 'Site' })
  id = (await auth.createUser({ email, name: 'Ann', role: 'editor', password })).id
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('two-step sign-in', () => {
  it('gives no session on a password alone, and one for the code, once', async () => {
    await expect(auth.login(email, 'nope')).rejects.toMatchObject({ code: 'invalid_login' })
    expect(mails).toHaveLength(0)
    const first = await auth.login(email, password)
    expect(Object.keys(first)).toEqual(['challenge'])
    const token = (first as Challenge).challenge
    expect(JSON.stringify((await db.execute('SELECT * FROM login_codes')).rows)).not.toMatch(new RegExp(`${code()}"|${token}`))
    const results = await Promise.allSettled([auth.loginWithCode(token, ` ${code().slice(0, 3)} ${code().slice(3)}`), auth.loginWithCode(token, code())])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    await expect(auth.loginWithCode(token, code())).rejects.toMatchObject({ code: 'invalid_code' })
  })
  it('stops guessing, per code and per account', async () => {
    const guess = async (token: string) => auth.loginWithCode(token, other(code())).catch((e) => e.code)
    const first = await challenge()
    for (let i = 0; i < 5; i++) expect(await guess(first)).toBe('invalid_code')
    await expect(auth.loginWithCode(first, code())).rejects.toMatchObject({ code: 'invalid_code' })
    // A correct password must not give a fresh set of guesses for ever.
    const second = await challenge()
    for (let i = 0; i < 4; i++) await guess(second)
    const third = await challenge()
    await guess(third)
    await expect(auth.loginWithCode(third, code())).rejects.toMatchObject({ status: 429 })
    const sent = mails.length
    for (let i = 0; i < 12; i++) await auth.login(email, password).catch(() => {})
    expect(mails.length - sent).toBeLessThanOrEqual(7)
  })
  it('expires, and ends when the password changes', async () => {
    const old = await challenge()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 })
    await expect(auth.loginWithCode(old, code())).rejects.toMatchObject({ code: 'invalid_code' })
    const next = await challenge()
    await auth.updateUser(id, { password: 'another password' })
    await expect(auth.loginWithCode(next, code())).rejects.toMatchObject({ code: 'invalid_code' })
  })
  it('does not fall back to the password when mail cannot be sent', async () => {
    await expect(createAuth(db, { twoFactor: true }).login(email, password)).rejects.toMatchObject({ code: 'mail_unavailable' })
  })
  it('is on when Resend is set up, unless the config says otherwise', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('LOG_LEVEL', 'warn')
    vi.stubGlobal('fetch', async () => Response.json({ id: '1' }))
    const resend = { RESEND_API_KEY: 'key', EMAIL_FROM: 'a@example.com' }
    const outcome = async (env: Record<string, string>, twoFactor?: boolean) => {
      const cms = await createCms(defineConfig({ title: 'T', types: [], twoFactor }), { db, env: readEnv(env) })
      return cms.auth.login(email, password).then((r) => Object.keys(r)[0], (e) => e.code)
    }
    expect(await outcome({})).toBe('token')
    expect(await outcome(resend)).toBe('challenge')
    expect(await outcome(resend, false)).toBe('token')
    expect(await outcome({}, true)).toBe('mail_unavailable')
    expect(JSON.stringify(log.mock.calls)).toContain('two_factor_incomplete')
    log.mockRestore()
  })
})

describe('mail through Resend', () => {
  const env = readEnv({ RESEND_API_KEY: 'key', EMAIL_FROM: 'Site <a@example.com>' })
  it('sends to the right address, and hides the reason of a failure', async () => {
    const fetch = vi.fn(async () => Response.json({ id: '1' }))
    vi.stubGlobal('fetch', fetch)
    await createMailer(env)!({ to: email, subject: 's', text: 't' })
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.resend.com/emails')
    expect(JSON.parse(String(init.body))).toEqual({ from: 'Site <a@example.com>', to: [email], subject: 's', text: 't' })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', async () => Response.json({ name: 'validation_error', message: `${email} refused` }, { status: 422 }))
    await expect(createMailer(env)!({ to: email, subject: 's', text: '123456' })).rejects.toMatchObject({ code: 'mail_failed' })
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/ann@example|123456/)
    log.mockRestore()
  })
  it('needs both settings', () => { expect(createMailer(readEnv({ RESEND_API_KEY: 'key' }))).toBeNull() })
})
