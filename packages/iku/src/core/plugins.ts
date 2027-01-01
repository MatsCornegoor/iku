import type { PluginOptions } from '../studio/config.js'
import type { ResolvedConfig } from './config.js'
import type { ContentStore, Json } from './content-store.js'
import type { SendMail } from './mailer.js'
import type { PluginStore } from './plugin-store.js'
import type { CurrentUser, DocumentDefinition, NamedDefinition } from './schema/index.js'

/** What events and routes can use. */
export interface PluginContext {
  config: ResolvedConfig
  content: ContentStore
  /** For what is not content, such as messages of visitors: nothing else can read it. */
  store: PluginStore
  /** Sends an email through Resend, or null when that is not set up. */
  sendMail: SendMail | null
}
export interface PublishEvent extends PluginContext {
  id: string
  type: string
  /** What goes online. */
  document: Json
  /** What was online until now. */
  previous: Json | null
  /** Empty for the command line, and for what plugins publish. */
  user?: CurrentUser
}
export interface PluginEvents {
  /** Return a text to stop it, which the editor then sees. It can be asked more than once, so only look here and change nothing. */
  beforePublish?: (event: PublishEvent) => string | void | Promise<string | void>
  /** The document is online, also when this fails. */
  afterPublish?: (event: PublishEvent) => void | Promise<void>
  /** Nothing is at this address of the site. Return where to go instead. Visitors choose the path, so never make `to` out of it. */
  notFound?: (event: PluginContext & { /** Starts with a slash, and does not end with one. */ path: string }) => Forward | void | Promise<Forward | void>
}
/** The cache tag of pages that lead somewhere else because of a plugin. */
export const FORWARDED = 'iku-forwarded'
export interface Forward { to: string; permanent?: boolean }

export interface PluginRoute {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** Behind `/api/cms/plugins/<name>/`. `*` matches one part, `**` the rest. */
  path: string
  access: 'public' | 'editor' | 'admin'
  /** The largest body it takes. By default 10 kB for `public`, and 5 MB for others. */
  maxBytes?: number
  /** Gives JSON, or a `Response`. */
  handler: (context: PluginContext & { request: Request; /** The values behind `*`. */ params: string[]; user: CurrentUser | null; /** The address of whoever asks, in a `public` route. Only known with `CLIENT_IP_HEADER`, or on Vercel. */ visitor?: string; /** Call this after changing something public. */ clearCache: () => void }) => unknown
}
export interface PluginServer { events?: PluginEvents; routes?: PluginRoute[] }
type File<T> = () => T | Promise<T | { default: T }>

/** Adds a feature to a site, by one line in `iku.config.ts`. */
export interface Plugin {
  /** Small letters, digits and dashes. */
  name: string
  /** Types to add, or a function that gets what the site has. */
  types?: NamedDefinition[] | ((site: { types: NamedDefinition[]; routes: Record<string, string> }) => NamedDefinition[])
  /** Changes types that exist, by name: `{ post: (type) => ({ ...type, fields: [...type.fields, more] }) }`. */
  adjust?: Record<string, (type: DocumentDefinition) => NamedDefinition>
  /**
   * Events and routes, in a file that only the server loads: `() => (typeof window === 'undefined' ? import('./server') : {})`.
   * The server, every page and the studio read the config, and this condition is how Next.js knows what to leave out where.
   */
  server?: File<PluginServer>
  /** What a plugin in `studio.tsx` can have, in a file that only the studio loads: `() => (typeof window === 'undefined' ? {} : import('./studio'))`. */
  studio?: File<PluginOptions | {}>
}

/** `definePlugin({...})` or `definePlugin((options) => ({...}))`; both give a function to call in `plugins`. */
export function definePlugin<O = void>(plugin: Plugin | ((options: O) => Plugin)): (options: O) => Plugin {
  return typeof plugin === 'function' ? plugin : () => plugin
}

/** The result of `server` or `studio`, with or without a default export. */
export async function loadPart<T extends object>(load: File<T>): Promise<T> {
  const part = await load()
  return 'default' in part ? part.default : part
}

/** The types of the site, with what the plugins add and change. */
export function withPlugins(types: NamedDefinition[], routes: Record<string, string>, plugins: Plugin[]): NamedDefinition[] {
  const added = new Map<string, string>()
  const attempt = <T>({ name }: Plugin, run: () => T): T => {
    try { return run() } catch (error) { throw new Error(`The plugin "${name}" failed: ${error instanceof Error ? error.message : error}`, { cause: error }) }
  }
  for (const [i, plugin] of plugins.entries()) {
    if (typeof plugin !== 'object' || !/^[a-z][a-z0-9-]*$/.test(plugin.name)) throw new Error(`Plugin ${i + 1} ${typeof plugin === 'function' ? 'has to be called: write "()" behind it' : `needs a name of small letters, digits and dashes, and has "${plugin?.name}"`}`)
    const same = plugins.findIndex((p) => p.name === plugin.name)
    if (same < i) throw new Error(`Plugins ${same + 1} and ${i + 1} are both called "${plugin.name}". Remove one, or give it another name`)
    for (const type of attempt(plugin, () => (typeof plugin.types === 'function' ? plugin.types({ types, routes }) : plugin.types ?? []))) {
      if (added.has(type.name)) throw new Error(`The plugins "${added.get(type.name)}" and "${plugin.name}" both add the type "${type.name}"`)
      if (types.some((t) => t.name === type.name)) throw new Error(`The plugin "${plugin.name}" adds the type "${type.name}", which this site already has`)
      added.set(type.name, plugin.name)
      types = [...types, type]
    }
  }
  // Afterwards, so that the order of the plugins does not matter.
  for (const plugin of plugins) for (const [name, change] of Object.entries(plugin.adjust ?? {})) {
    const type = types.find((t) => t.name === name)
    if (!type) throw new Error(`The plugin "${plugin.name}" changes the type "${name}", which does not exist`)
    const next = attempt(plugin, () => change(type as DocumentDefinition))
    if (next?.name !== name || next.type !== type.type) throw new Error(`The plugin "${plugin.name}" has to keep the name and the kind of the type "${name}"`)
    types = types.map((t) => (t === type ? next : t))
  }
  return types
}
