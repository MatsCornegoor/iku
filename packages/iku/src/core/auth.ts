import { createHash, randomBytes, randomInt, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import type { Row } from '@libsql/client'
import { z } from 'zod'
import { type Db, isConstraintError } from './db.js'
import { AppError, badRequest, conflict, notFound } from './errors.js'
import type { SendMail } from './mailer.js'
import type { CurrentUser } from './schema/rule.js'

const SESSION_MS = 14 * 24 * 60 * 60 * 1000
const DEVICE_MS = 365 * 24 * 60 * 60 * 1000
const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 10
const CODE_MS = 10 * 60 * 1000
const MAX_GUESSES = 5
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }

// Hashing is slow on purpose. A flood of sign-ins may not take all threads, or pile up without end.
const MAX_HASHING = 2
const MAX_WAITING = 40
let hashing = 0
const waiting: (() => void)[] = []
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (hashing >= MAX_HASHING) {
    if (waiting.length >= MAX_WAITING) throw new AppError(503, 'busy', 'Too many people are signing in. Try again in a moment.')
    // The one that finishes passes its place on.
    await new Promise<void>((go) => waiting.push(go))
  } else hashing++
  try { return await scryptOf(password, salt) } finally {
    const next = waiting.shift()
    if (next) next()
    else hashing--
  }
}
const scryptOf = (password: string, salt: Buffer) => new Promise<Buffer>((done, fail) =>
  scrypt(password.normalize('NFKC'), salt, 32, COST, (error, key) => (error ? fail(error) : done(key))))

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64url')}$${(await derive(password, salt)).toString('base64url')}`
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [, salt, hash] = stored.split('$')
  return timingSafeEqual(await derive(password, Buffer.from(salt, 'base64url')), Buffer.from(hash, 'base64url'))
}
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

const newUser = z.object({
  email: z.email('Enter a valid email address').max(254).transform((v) => v.toLowerCase()),
  name: z.string().trim().min(1, 'Enter a name').max(100),
  role: z.enum(['admin', 'editor']),
  password: z.string().min(10, 'Use at least 10 characters').max(200),
})
const parse = <T extends z.ZodType>(shape: T, input: unknown): z.output<T> => {
  const result = shape.safeParse(input)
  if (!result.success) throw badRequest(result.error.issues[0].message, result.error.issues)
  return result.data
}
const toUser = (row: Row): CurrentUser => ({
  id: String(row.id), email: String(row.email), name: String(row.name), role: row.role as CurrentUser['role'],
})

/** Lets an app work in the name of its owner. The key itself is only known when it is made. */
export interface AccessKey { id: string; name: string; /** The first characters, to recognise it. */ start: string; createdAt: number; usedAt: number | null }
const MAX_KEYS = 20
const MINUTE = 60_000

export interface Session { token: string; user: CurrentUser; expiresAt: number; /** Shows next time that this browser signed in before. */ device: { token: string; expiresAt: number } }
/** Sent back along with the code from the email. */
export interface Challenge { challenge: string }
let decoy: Promise<string> | undefined

export function createAuth(db: Db, { twoFactor = false, sendMail = null, title = 'the studio' }: { /** Everyone also enters a code from an email. */ twoFactor?: boolean; sendMail?: SendMail | null; title?: string } = {}) {
  /** Counts an attempt and throws once the limit is passed. In the database, so it holds across instances. */
  async function countAttempt(key: string, max = MAX_ATTEMPTS) {
    const now = Date.now()
    const [, { rows }] = await db.batch([
      { sql: 'DELETE FROM login_attempts WHERE reset_at < ?', args: [now] },
      { sql: 'INSERT INTO login_attempts (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET count = count + 1 RETURNING count', args: [key, now + WINDOW_MS] },
    ])
    if (Number(rows[0].count) > max) throw new AppError(429, 'rate_limited', 'Too many attempts. Try again in 15 minutes.')
  }

  /** Every statement that could remove the last admin carries this condition. */
  const KEEPS_AN_ADMIN = `(role <> 'admin' OR (SELECT count(*) FROM users WHERE role = 'admin') > 1)`

  const loginKey = (email: string) => sha256(`login:${email}`)
  const deviceKey = (device: string) => sha256(`device:${device}`)
  /**
   * A browser that signed in to this account before has its own count, so its owner always gets in.
   * With a known address, someone else's wrong guesses do not lock an account for its owner, and one
   * address cannot try many accounts. Without it, all there is to count is the account.
   */
  async function countLogin(email: string, ip?: string, device?: string) {
    if (device) {
      const { rows } = await db.execute('SELECT 1 FROM login_devices d JOIN users u ON u.id = d.user_id WHERE d.token_hash = ? AND d.expires_at > ? AND u.email = ?', [sha256(device), Date.now(), email])
      if (rows.length) return countAttempt(deviceKey(device))
    }
    if (!ip) return countAttempt(loginKey(email))
    await countAttempt(sha256(`ip:${ip}`), MAX_ATTEMPTS * 5)
    await countAttempt(sha256(`login:${email}:${ip}`))
    await countAttempt(loginKey(email), MAX_ATTEMPTS * 20)
  }
  const guessKey = (userId: string) => sha256(`code:${userId}`)

  async function startSession(row: Row, ip = '', known = ''): Promise<Session> {
    const token = randomBytes(32).toString('base64url')
    const device = { token: randomBytes(32).toString('base64url'), expiresAt: Date.now() + DEVICE_MS }
    const now = Date.now()
    await db.batch([
      { sql: 'DELETE FROM sessions WHERE expires_at < ?', args: [now] },
      // Only a complete sign-in clears the counters, not a correct password alone.
      { sql: 'DELETE FROM login_attempts WHERE key IN (?, ?, ?, ?) OR reset_at < ?', args: [deviceKey(known), loginKey(String(row.email)), sha256(`login:${row.email}:${ip}`), guessKey(String(row.id)), now] },
      { sql: 'INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', args: [sha256(token), String(row.id), now + SESSION_MS, now] },
      { sql: 'DELETE FROM login_devices WHERE token_hash = ? OR expires_at < ?', args: [sha256(known), now] },
      { sql: 'INSERT INTO login_devices (token_hash, user_id, expires_at) VALUES (?, ?, ?)', args: [sha256(device.token), String(row.id), device.expiresAt] },
    ])
    return { token, user: toUser(row), expiresAt: now + SESSION_MS, device }
  }

  /** Emails a code. What is stored is useless without the challenge, which only the browser that asked for it has. */
  async function sendCode(row: Row): Promise<Challenge> {
    if (!sendMail) throw new AppError(503, 'mail_unavailable', 'This site cannot send sign-in codes at the moment. Ask whoever manages it.')
    const challenge = randomBytes(32).toString('base64url')
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    const now = Date.now()
    await db.batch([
      { sql: 'DELETE FROM login_codes WHERE expires_at < ?', args: [now] },
      { sql: 'INSERT INTO login_codes (token_hash, code_hash, user_id, expires_at) VALUES (?, ?, ?, ?)', args: [sha256(challenge), sha256(`${challenge}:${code}`), String(row.id), now + CODE_MS] },
    ])
    await sendMail({
      to: String(row.email), subject: `Your code for ${title}`,
      text: `Your code is ${code}\n\nIt works for 10 minutes. Did you not try to sign in? Then someone else knows your password: ask an admin to change it.`,
    })
    return { challenge }
  }

  /** The user the code was for. A code works once, and guesses are limited per code and per account. */
  async function useCode(challenge: string, code: string): Promise<Row> {
    const wrong = () => new AppError(401, 'invalid_code', 'This code is incorrect or has expired')
    const token = sha256(challenge)
    const { rows: [found] } = await db.execute(
      'UPDATE login_codes SET attempts = attempts + 1 WHERE token_hash = ? AND expires_at > ? AND attempts < ? RETURNING code_hash, user_id', [token, Date.now(), MAX_GUESSES])
    if (!found) throw wrong()
    await countAttempt(guessKey(String(found.user_id)))
    if (!timingSafeEqual(Buffer.from(sha256(`${challenge}:${code.replace(/\s/g, '')}`)), Buffer.from(String(found.code_hash)))) throw wrong()
    // Deleting decides who was first when the same code is sent twice at once.
    const { rowsAffected } = await db.execute('DELETE FROM login_codes WHERE token_hash = ?', [token])
    const { rows: [user] } = await db.execute('SELECT * FROM users WHERE id = ?', [String(found.user_id)])
    if (!rowsAffected || !user) throw wrong()
    return user
  }

  return {
    /** Gives a session, or a challenge when a code is needed too. */
    async login(email: string, password: string, ip?: string, device?: string): Promise<Session | Challenge> {
      await countLogin(email.trim().toLowerCase(), ip, device)
      const { rows } = await db.execute('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()])
      // Always hash, so response time does not reveal which accounts exist.
      const hash = rows[0] ? String(rows[0].password_hash) : await (decoy ??= hashPassword(randomUUID()))
      if (!(await verifyPassword(password, hash)) || !rows[0]) throw new AppError(401, 'invalid_login', 'Email or password is incorrect')
      // Without a way to send the code this fails, and does not let people in on a password alone.
      return twoFactor ? sendCode(rows[0]) : startSession(rows[0], ip, device)
    },
    async loginWithCode(challenge: string, code: string, device?: string): Promise<Session> { return startSession(await useCode(challenge, code), '', device) },

    async userForToken(token: string | undefined): Promise<CurrentUser | null> {
      if (!token) return null
      const { rows } = await db.execute(
        'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', [sha256(token), Date.now()])
      return rows[0] ? toUser(rows[0]) : null
    },
    async logout(token: string) { await db.execute('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]) },

    /** The key is given once. Only its hash is stored. */
    async createKey(userId: string, input: unknown): Promise<AccessKey & { key: string }> {
      const { name } = parse(z.object({ name: z.string().trim().min(1, 'Enter a name').max(60) }), input)
      const key = `iku_${randomBytes(32).toString('base64url')}`
      const made = { id: randomUUID(), name, start: key.slice(0, 8), createdAt: Date.now(), usedAt: null }
      const { rowsAffected } = await db.execute(
        'INSERT INTO access_keys (id, key_hash, user_id, name, start, created_at) SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM access_keys WHERE user_id = ?) < ?',
        [made.id, sha256(key), userId, name, made.start, made.createdAt, userId, MAX_KEYS])
      if (!rowsAffected) throw conflict('too_many_keys', `You can have ${MAX_KEYS} keys. Remove one you no longer use.`)
      return { ...made, key }
    },
    async listKeys(userId: string): Promise<AccessKey[]> {
      const { rows } = await db.execute('SELECT * FROM access_keys WHERE user_id = ? ORDER BY created_at DESC, id', [userId])
      return rows.map((r) => ({ id: String(r.id), name: String(r.name), start: String(r.start), createdAt: Number(r.created_at), usedAt: r.used_at === null ? null : Number(r.used_at) }))
    },
    async removeKey(userId: string, id: string): Promise<void> {
      const { rowsAffected } = await db.execute('DELETE FROM access_keys WHERE id = ? AND user_id = ?', [id, userId])
      if (!rowsAffected) throw notFound('Key')
    },
    async userForKey(key: string | undefined): Promise<CurrentUser | null> {
      if (!key?.startsWith('iku_')) return null
      const now = Date.now()
      const { rows: [row] } = await db.execute('SELECT u.*, k.id AS key_id, k.used_at FROM access_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?', [sha256(key)])
      if (!row) return null
      // Not with every request: writing is much slower than reading.
      if (now - Number(row.used_at ?? 0) > MINUTE) await db.execute('UPDATE access_keys SET used_at = ? WHERE id = ?', [now, String(row.key_id)])
      return toUser(row)
    },

    async countUsers() { return Number((await db.execute('SELECT count(*) AS n FROM users')).rows[0].n) },
    async listUsers() { return (await db.execute('SELECT * FROM users ORDER BY name, id')).rows.map(toUser) },

    async createUser(input: unknown): Promise<CurrentUser> {
      const user = parse(newUser, input)
      const id = randomUUID()
      try {
        await db.execute('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)',
          [id, user.email, user.name, user.role, await hashPassword(user.password), Date.now()])
      } catch (error) {
        if (isConstraintError(error, 'users.email')) throw conflict('email_taken', 'An account with this email address already exists')
        throw error
      }
      return { id, email: user.email, name: user.name, role: user.role }
    },

    async updateUser(id: string, input: unknown): Promise<void> {
      const change = parse(newUser.pick({ role: true, password: true }).partial(), input)
      if (change.role) {
        const { rowsAffected } = await db.execute(`UPDATE users SET role = ? WHERE id = ? AND (? = 'admin' OR ${KEEPS_AN_ADMIN})`, [change.role, id, change.role])
        if (!rowsAffected) throw conflict('last_admin', 'There must be at least one admin')
      }
      if (change.password) {
        await db.batch([
          { sql: 'UPDATE users SET password_hash = ? WHERE id = ?', args: [await hashPassword(change.password), id] },
          { sql: 'DELETE FROM sessions WHERE user_id = ?', args: [id] },
          { sql: 'DELETE FROM login_codes WHERE user_id = ?', args: [id] },
          { sql: 'DELETE FROM login_devices WHERE user_id = ?', args: [id] },
          { sql: 'DELETE FROM access_keys WHERE user_id = ?', args: [id] },
        ])
      }
    },

    async removeUser(id: string): Promise<void> {
      const [deleted] = await db.batch([
        { sql: `DELETE FROM users WHERE id = ? AND ${KEEPS_AN_ADMIN}`, args: [id] },
        { sql: 'DELETE FROM sessions WHERE user_id NOT IN (SELECT id FROM users)' },
        { sql: 'DELETE FROM login_devices WHERE user_id NOT IN (SELECT id FROM users)' },
        { sql: 'DELETE FROM login_codes WHERE user_id NOT IN (SELECT id FROM users)' },
        { sql: 'DELETE FROM access_keys WHERE user_id NOT IN (SELECT id FROM users)' },
      ])
      if (deleted.rowsAffected) return
      const { rows } = await db.execute('SELECT id FROM users WHERE id = ?', [id])
      throw rows.length ? conflict('last_admin', 'There must be at least one admin') : notFound('User')
    },
  }
}
export type Auth = ReturnType<typeof createAuth>
