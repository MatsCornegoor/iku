import { describe, expect, it } from 'vitest'
import cms from '../../../apps/demo/src/iku.config'
import { pathFor } from '@/core/config'
import type { CurrentUser } from '@/core/schema'
import { buildStructure, definePlugin, type DocumentActionComponent, resolveStudio, type StudioConfig, templateValue } from '@/studio/config'
import { createStructureBuilder, findDocument, formatSegment, parseSegment, resolveChild, type StructureNode, unwrap } from '@/studio/structure'

const user: CurrentUser = { id: 'u', email: 'a@example.com', name: 'A', role: 'editor' }
const context = { schema: cms.schema, currentUser: user, dev: false }
const resolve = (config: StudioConfig) => resolveStudio(cms, config, user, pathFor)
const action = (name: string): DocumentActionComponent => Object.assign(() => ({ label: name, onHandle: () => {} }), { action: name })
const names = (actions: DocumentActionComponent[]) => actions.map((a) => a.action)
const post = { documentId: 'x', schemaType: 'post' }

describe('plugins', () => {
  it('apply in order, inner plugins first and the config last', () => {
    const inner = definePlugin({ name: 'inner', document: { actions: [action('a'), action('b')] } })
    const outer = definePlugin(({ extra }: { extra: string }) => ({ name: 'outer', plugins: [inner()], document: { actions: [action(extra)] } }))
    const studio = resolve({
      plugins: [outer({ extra: 'c' })],
      document: { actions: (previous, { schemaType }) => (schemaType === 'post' ? previous.filter((a) => a.action !== 'b') : previous) },
    })
    expect(names(studio.actions(post))).toEqual(['a', 'c'])
    expect(names(studio.actions({ ...post, schemaType: 'page' }))).toEqual(['a', 'b', 'c'])
  })
  it('puts components of the config around those of plugins', () => {
    const [one, two] = [() => null, () => null]
    const studio = resolve({ plugins: [{ name: 'p', form: { components: { input: one } } }], form: { components: { input: two } } })
    expect(studio.formComponents.input).toEqual([two, one])
  })
  it('tells plugins about developer mode', () => {
    const tools = (dev: boolean) => resolveStudio(cms, { tools: (previous, { dev }) => (dev ? [...previous, { name: 'debug', title: 'Debug', component: () => null }] : previous) }, user, pathFor, dev).tools.map((t) => t.name)
    expect(tools(false)).toEqual([])
    expect(tools(true)).toEqual(['debug'])
  })
  it('keeps the address of the settings page free', () => {
    expect(() => resolve({ tools: [{ name: 'settings', title: 'X', component: () => null }] })).toThrow('cannot be called "settings"')
  })
  it('refuses two tools with one name', () => {
    const tool = { name: 'x', title: 'X', component: () => null }
    expect(() => resolve({ tools: [tool, tool] })).toThrow('two tools are called "x"')
  })
  it('starts from routes for public addresses', () => {
    const studio = resolve({ document: { productionUrl: (previous) => previous && `https://example.com${previous}` } })
    expect(studio.productionUrl({ _type: 'post', slug: { _type: 'slug', current: 'a' } })).toBe('https://example.com/blog/a')
    expect(studio.productionUrl({ _type: 'author' })).toBeNull()
  })
})

describe('templates', () => {
  it('offers one per type, and hides those that need parameters', () => {
    const studio = resolve({ templates: [
      { id: 'short', title: 'Short', schemaType: 'post', value: { title: 'Short' } },
      { id: 'by', title: 'By', schemaType: 'post', parameters: ['author'], value: ({ author }) => ({ author }) },
    ] })
    expect(studio.newDocumentOptions('post').map((t) => t.id)).toEqual(['post', 'short'])
    const by = studio.templates.find((t) => t.id === 'by')!
    // Field defaults fill in what the template leaves out.
    expect(templateValue(by, { author: 'robin' }, studio)).toMatchObject({ _type: 'post', author: 'robin', featured: false })
  })
  it('checks the document type', () => {
    expect(() => resolve({ templates: [{ id: 'x', title: 'X', schemaType: 'nope', value: {} }] })).toThrow('unknown document type "nope"')
  })
})

describe('structure', () => {
  const S = createStructureBuilder(cms.schema)
  const walk = async (options: Parameters<typeof buildStructure>[0], address: string) => {
    const { root, defaultDocument } = buildStructure(options, context)
    let node: StructureNode | undefined = root
    for (const raw of address.split('/')) {
      const next = await resolveChild(node!, parseSegment(raw), context, defaultDocument)
      node = next && unwrap<StructureNode>(next)
      if (!node) return undefined
    }
    return node
  }

  it('nests lists and resolves children by id, also with promises', async () => {
    const structure = () => S.list().title('Root').items([
      S.listItem().title('Blog').child(S.list().title('Blog').items([
        S.listItem().title('By author').child(S.documentTypeList('author').child(async (id) => S.documentTypeList('post').references(id))),
      ])),
    ])
    expect(await walk({ structure }, 'blog/by-author/robin')).toMatchObject({ type: 'documentList', references: 'robin' })
    expect(await walk({ structure }, 'blog/by-author/robin/hello')).toMatchObject({ type: 'document', schemaType: 'post', documentId: 'hello' })
    expect(await walk({ structure }, 'blog/nope')).toBeUndefined()
  })
  it('opens references beside a document, and gives documents their views', async () => {
    const View = () => null
    const options = { defaultDocumentNode: (b: typeof S, { schemaType }: { schemaType: string }) => (schemaType === 'post' ? b.document().views([b.view.form(), b.view.component(View).title('Preview')]) : undefined) }
    expect(await walk(options, 'author/robin/hello,type=post')).toMatchObject({ schemaType: 'post', views: [{ id: 'editor' }, { id: 'preview' }] })
    expect(await walk(options, 'author/robin/hello')).toBeUndefined()
    expect(await walk(options, 'author/robin/hello,type=nope')).toBeUndefined()
  })
  it('marks fixed documents as singletons', async () => {
    const structure = () => S.list().title('Root').items([S.singleton('siteSettings')])
    expect(await walk({ structure }, 'siteSettings')).toMatchObject({ documentId: 'siteSettings', singleton: true })
  })
  it('titles the list with its item', () => {
    expect(S.documentTypeListItem('post').title('Articles').node).toMatchObject({ title: 'Articles', child: { node: { title: 'Articles' } } })
  })
  it('finds the plainest place to edit a document', () => {
    const root = S.list().title('Root').items([
      S.listItem().title('Featured').child(S.documentTypeList('post').filter({ featured: true })),
      S.listItem().title('Blog').child(S.list().title('Blog').items([S.documentTypeListItem('post')])),
      S.singleton('siteSettings'),
    ]).node
    expect(findDocument(root, 'post', 'x')).toEqual(['blog', 'post', 'x'])
    expect(findDocument(root, 'siteSettings', 'siteSettings')).toEqual(['siteSettings'])
    expect(findDocument(root, 'author', 'x')).toBeNull()
  })
  it('rejects lists that cannot be addressed', () => {
    expect(() => S.list().title('Root').items([S.listItem().title('A'), S.listItem().title('A')])).toThrow('two items with id "a"')
    expect(() => S.documentTypeList('nope')).toThrow('unknown document type "nope"')
  })
  it('keeps odd characters in addresses', () => {
    const segment = { id: 'a,b/c', params: { parameters: '{"x":"1,2"}' } }
    expect(parseSegment(formatSegment(segment))).toEqual(segment)
  })
})
