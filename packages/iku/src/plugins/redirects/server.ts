import { pathFor } from '../../core/config.js'
import type { Json } from '../../core/content-store.js'
import type { PluginContext, PluginEvents } from '../../core/plugins.js'
import { checkFrom, isTarget, TYPE } from './index.js'

const find = async ({ content }: PluginContext, path: string) =>
  (await content.list({ type: TYPE, perspective: 'published', filter: { slug: path }, limit: 1 })).items[0]

/** Documents with a dot in their id are never public. */
const addressOf = ({ config }: PluginContext, id: string, document: Json | null) => (document && !id.includes('.') ? pathFor(config, document) : null)

/** Where a redirect leads now, as it goes in a header. Null when its page is not online, or when the address is not allowed. */
async function targetOf(site: PluginContext, { target, url, page }: Json): Promise<string | null> {
  // What is encoded already stays as it is.
  if (target === 'url') return isTarget(url) ? encodeURI(url).replace(/%25(?=[\da-f]{2})/gi, '%') : null
  const record = page?._ref ? await site.content.find(page._ref) : null
  const path = record && addressOf(site, record.id, record.published)
  return isTarget(path) ? path.split('/').map(encodeURIComponent).join('/') : null
}

/** The path, when an address is on this site. */
function pathOf(address: string): string | null {
  const site = process.env.SITE_URL?.trim() || 'http://site'
  const url = URL.parse(address, site)
  if (!url || url.origin !== URL.parse(site)?.origin) return null
  const path = url.pathname.replace(/(?<=.)\/+$/, '')
  try { return decodeURIComponent(path) } catch { return path }
}

/** Whether someone who follows this ends up where they began. */
async function loops(site: PluginContext, from: string, redirect: Json): Promise<boolean> {
  const seen = [from]
  for (let next: Json | null | undefined = redirect; next;) {
    const to = await targetOf(site, next)
    const path = to && pathOf(to)
    if (!path) return false
    if (seen.includes(path)) return true
    // There is a page here, so nobody goes further.
    if (next.target !== 'url') return false
    seen.push(path)
    next = (await find(site, path))?.published
  }
  return false
}

export const events: PluginEvents = {
  beforePublish: async ({ type, document, ...site }) => {
    if (type === TYPE && await loops(site, document.slug, document)) return 'This redirect leads back to itself'
  },

  async afterPublish({ id, document, previous, user, ...site }) {
    const { content } = site
    const from = addressOf(site, id, previous)
    const to = addressOf(site, id, document)
    if (!from || !to || from === to) return
    if (checkFrom(from) !== true) throw new Error(`"${from}" cannot have a redirect`)
    // The page is back at an address that led to it.
    const back = await find(site, to)
    if (back?.published?.target === 'page' && back.published.page?._ref === id) await content.remove(back.id)
    // It leads to the page and not to an address, so it stays right when the page moves again.
    const old = await find(site, from)
    const draft = { _type: TYPE, slug: from, target: 'page', page: { _type: 'reference', _ref: id, _weak: true }, permanent: true }
    const saved = await content.save(old?.id ?? crypto.randomUUID(), draft, old?.rev ?? null, { userId: user?.id, checkpoint: true })
    await content.publish(saved.id, saved.rev)
  },

  async notFound({ path, ...site }) {
    const redirect = (await find(site, path))?.published
    const to = redirect && await targetOf(site, redirect)
    if (!to || await loops(site, path, redirect)) return
    return { to, permanent: redirect.permanent !== false }
  },
}
