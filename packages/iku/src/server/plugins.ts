/** Runs what plugins do on the server. */
import type { ResolvedConfig } from '../core/config.js'
import { type ContentStore, createContentStore, type PublishEvents } from '../core/content-store.js'
import type { Db } from '../core/db.js'
import { AppError, notFound } from '../core/errors.js'
import { log } from '../core/log.js'
import type { SendMail } from '../core/mailer.js'
import { createPluginStore } from '../core/plugin-store.js'
import { type Forward, loadPart, type Plugin, type PluginContext, type PluginEvents, type PluginRoute, type PluginServer } from '../core/plugins.js'

export interface PluginRunner extends PublishEvents {
  notFound: (path: string) => Promise<Forward | null>
  context: (name: string) => PluginContext
  routes: (name: string) => Promise<PluginRoute[]>
  /** Names the plugin in the log and in the answer. What went wrong is only in the log. */
  attempt: <T>(name: string, doing: string, run: () => T | Promise<T>, /** An error that is meant to be seen stays as it is. */ known?: boolean) => Promise<T>
}

/** The documents of a site, with the events of its plugins. */
export function openContent(db: Db, config: ResolvedConfig, sendMail: SendMail | null = null): { content: ContentStore; plugins: PluginRunner } {
  const { schema, indexedFields, translations, history } = config
  const plugins = createRunner(config, (name) => ({ config, content, store: createPluginStore(db, name), sendMail }))
  const content: ContentStore = createContentStore({ db, schema, indexedFields, translations, history, events: config.plugins.some((p) => p.server) ? plugins : undefined })
  return { content, plugins }
}

function createRunner(config: ResolvedConfig, context: PluginRunner['context']): PluginRunner {
  const parts = new Map<string, Promise<PluginServer>>()
  const attempt: PluginRunner['attempt'] = async (name, doing, run, known) => {
    try { return await run() } catch (error) {
      if (known && error instanceof AppError) throw error
      log.error('plugin.failed', { plugin: name, doing, error })
      throw new AppError(500, 'plugin_failed', `The plugin "${name}" failed. The log of the server says why`)
    }
  }
  const serverOf = ({ name, server }: Plugin) => {
    const part = parts.get(name) ?? attempt<PluginServer>(name, 'loading', () => (server ? loadPart(server) : {}))
    parts.set(name, part)
    // The next one may try again.
    part.catch(() => parts.delete(name))
    return part
  }
  /** Asks each plugin in turn, until one has an answer. */
  async function ask<K extends keyof PluginEvents>(event: K, details: object, failed?: (error: unknown, name: string) => void) {
    for (const plugin of config.plugins) {
      try {
        const run = (await serverOf(plugin)).events?.[event] as ((event: object) => unknown) | undefined
        const answer = run && await attempt(plugin.name, event, () => run({ ...details, ...context(plugin.name) }))
        if (answer) return answer
      } catch (error) { if (failed) failed(error, plugin.name); else throw error }
    }
  }
  return {
    attempt, context,
    before: async (details) => (await ask('beforePublish', details)) as string | undefined,
    after: async (details) => {
      await ask('afterPublish', details, (error, plugin) => log.error('plugin.after_publish_failed', { plugin, document: details.id, error }))
    },
    notFound: async (path) => ((await ask('notFound', { path }, () => {})) as Forward | undefined) ?? null,
    async routes(name) {
      const plugin = config.plugins.find((p) => p.name === name)
      if (!plugin) throw notFound('Page')
      const { routes = [] } = await serverOf(plugin)
      // One without a right `access` would be open to people it is not meant for.
      for (const r of routes) if (!['public', 'editor', 'admin'].includes(r.access)) throw new AppError(500, 'plugin_failed', `The route "${r.path}" of the plugin "${name}" has to say who may use it: public, editor or admin`)
      return routes
    },
  }
}
