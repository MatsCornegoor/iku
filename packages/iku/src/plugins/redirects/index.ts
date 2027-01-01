import { CornerDownRightIcon } from 'lucide-react'
import { definePlugin } from '../../core/plugins.js'
import { type DocumentDefinition } from '../../core/schema/index.js'

export const TYPE = 'redirect'

/** A path on this site, or a full address. Everything else, such as `javascript:` and `//host`, is refused. */
export const isTarget = (url: unknown): url is string =>
  typeof url === 'string' && !/[\\\x00-\x1f\x7f]/.test(url) && (/^\/(?!\/)/.test(url) || (/^https?:\/\//i.test(url) && URL.canParse(url)))

/** `true`, or what is wrong with an old address. There is one way to write each, so that two cannot be the same. */
export function checkFrom(path: string | undefined): true | string {
  if (!path) return true
  if (!path.startsWith('/')) return 'Start with a slash, without the name of the site: /old-page'
  if (/[?#]/.test(path)) return 'Leave out everything from the ? or #'
  if (/\/\/|[\\\x00-\x1f\x7f]/.test(path)) return 'This is not a path on this site'
  if (path.endsWith('/') && path !== '/') return 'Leave out the slash at the end'
  let plain = path
  try { plain = decodeURIComponent(path) } catch { /* A percent sign of its own. */ }
  return plain === path || `Write it the way people read it: ${plain}`
}

const redirect = (to: { type: string }[]): DocumentDefinition => ({
  name: TYPE, type: 'document', icon: CornerDownRightIcon, publicApi: false, ai: false,
  fields: [
    // Called `slug`, because the database keeps those unique and has an index on them.
    { name: 'slug', type: 'string', title: 'Old address', description: 'Only used when there is no page at this address.', options: { placeholder: '/old-page' }, validation: (rule) => rule.required().custom(checkFrom) },
    { name: 'target', type: 'string', title: 'Leads to', initialValue: 'page', options: { layout: 'radio', list: [{ title: 'A page', value: 'page' }, { title: 'Another address', value: 'url' }] }, validation: (rule) => rule.required() },
    // Weak, so that a page with old addresses can still be deleted.
    { name: 'page', type: 'reference', weak: true, to, description: 'Also right after this page moves again.', hidden: ({ document }) => document.target === 'url', validation: (rule) => rule.required() },
    {
      name: 'url', type: 'url', title: 'Address', description: 'A path on this site, such as /sale, or a full address of another site.', options: { allowRelative: true }, hidden: ({ document }) => document.target !== 'url',
      validation: (rule) => rule.required().custom((url?: string) => !url || isTarget(url) || 'Start with a slash, or with https://'),
    },
    { name: 'permanent', type: 'boolean', initialValue: true, description: 'Search engines then replace the old address. Turn it off when the old page comes back.' },
  ],
  preview: {
    select: { slug: 'slug', target: 'target', url: 'url', title: 'page.title', name: 'page.name' },
    prepare: ({ slug, target, url, title, name }) => ({ title: slug, subtitle: `→ ${(target === 'url' ? url : title ?? name) ?? '…'}` }),
  },
})

/** Keeps old addresses working: by itself when a page moves, and for paths that editors add. */
export const redirects = definePlugin({
  name: 'redirects',
  types: ({ types, routes }) => {
    const pages = types.filter((t) => t.type === 'document' && routes[t.name] !== undefined)
    if (!pages.length) throw new Error('add `routes` to the config, which say where pages live')
    return [redirect(pages.map((t) => ({ type: t.name })))]
  },
  server: () => (typeof window === 'undefined' ? import('./server.js') : {}),
  studio: () => (typeof window === 'undefined' ? {} : import('./studio.js')),
})
