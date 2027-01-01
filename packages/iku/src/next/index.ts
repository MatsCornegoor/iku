import type { ResolvedConfig } from '../core/config.js'
import { type Db, openDb } from '../core/db.js'
import { readEnv } from '../core/env.js'
import { type Cms, createCms } from '../server/cms.js'
import { type AdminPageOptions, createAdminMetadata, createAdminPage, type StudioComponent } from './admin.js'
import { createHandlers } from './handlers.js'
import { currentUser } from './http.js'
import { createSite, revalidateContent } from './site.js'

export { revalidateContent }
export { VisualEditing } from './visual-editing.js'
export { CmsImage, type CmsImageProps } from './image.js'
export type { SiteQuery, Translation } from './site.js'

// Next.js loads this module several times: per bundle, and again after each edit in development.
// They share one connection, while each builds its own store so that schema changes take effect.
const shared = globalThis as typeof globalThis & { __ikuDb?: Db }

/** Connects Iku to a Next.js app. Call it once, in a file that only the server imports. */
export function createIku(config: ResolvedConfig) {
  let cms: Promise<Cms> | undefined
  /** The running instance. A failed start is not kept, so the next request tries again. */
  const getCms = (): Promise<Cms> => (cms ??= (async () => {
    const env = readEnv()
    return createCms(config, { env, db: shared.__ikuDb ??= openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN) })
  })().catch((error) => { cms = undefined; throw error }))

  return {
    config, getCms,
    /** For `app/api/cms/[...path]/route.ts`. */
    handlers: createHandlers(getCms),
    /** For `app/admin/[[...path]]/page.tsx`. */
    adminPage: (Studio: StudioComponent, options?: AdminPageOptions) => createAdminPage(getCms, Studio, options),
    /** Also for that page: `export const metadata = adminMetadata`. */
    adminMetadata: createAdminMetadata(config),
    currentUser: () => currentUser(getCms),
    ...createSite(getCms, config),
  }
}
