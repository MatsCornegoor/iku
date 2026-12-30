import { type Auth, createAuth } from '../core/auth.js'
import type { ResolvedConfig } from '../core/config.js'
import { type ContentStore, createContentStore } from '../core/content-store.js'
import { type Db, openDb } from '../core/db.js'
import { type Env, readEnv } from '../core/env.js'
import { createGroq, type Groq } from '../core/groq.js'
import { log } from '../core/log.js'
import { createMailer } from '../core/mailer.js'
import { createMediaStore, createStorage, type MediaStore } from '../core/media-store.js'
import { migrate } from '../core/migrate.js'
import { fillLanguage } from '../core/translations.js'
import { createPresence, type Presence } from '../core/presence.js'

export interface Cms { env: Env; config: ResolvedConfig; db: Db; content: ContentStore; media: MediaStore; auth: Auth; presence: Presence; groq: Groq }

/** Opens the database, brings its tables up to date, and connects everything. Close it with `cms.db.close()`. */
export async function createCms(config: ResolvedConfig, options: { env?: Env; db?: Db } = {}): Promise<Cms> {
  const start = performance.now()
  const env = options.env ?? readEnv()
  const db = options.db ?? openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
  try {
    await migrate(db, config.indexedFields)
    const filled = config.translations ? await fillLanguage(db, config.translations) : 0
    if (filled) log.info('translations.language_filled', { documents: filled, language: config.translations!.defaultLanguage })
    const sendMail = createMailer(env)
    const twoFactor = config.twoFactor ?? !!sendMail
    // Without a sender nobody could sign in, or codes would be left out without anyone noticing.
    if (!sendMail && (twoFactor || (env.RESEND_API_KEY && config.twoFactor !== false))) log.warn('auth.two_factor_incomplete', { on: twoFactor, missing: ['RESEND_API_KEY', 'EMAIL_FROM'].filter((k) => !env[k as keyof Env]) })
    const auth = createAuth(db, { twoFactor, sendMail, title: config.title })
    if (env.ADMIN_EMAIL && env.ADMIN_PASSWORD && (await auth.countUsers()) === 0) {
      await auth.createUser({ email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD, name: 'Admin', role: 'admin' })
        .then(() => log.info('auth.first_admin_created'))
        .catch((error) => { if (error.code !== 'email_taken') throw error })
    }
    const storage = createStorage(env)
    log.info('cms.ready', { ms: Math.round(performance.now() - start), database: env.LIBSQL_URL.split(':')[0], storage: storage.name })
    const content = createContentStore({ db, schema: config.schema, indexedFields: config.indexedFields, translations: config.translations, history: config.history })
    const indexed = await content.refreshSearch()
    if (indexed) log.info('search.refreshed', { documents: indexed })
    const media = createMediaStore({ db, storage })
    return { env, config, db, auth, content, media, presence: createPresence(db), groq: createGroq({ content, assets: media.getMany }) }
  } catch (error) {
    if (!options.db) db.close()
    throw error
  }
}
