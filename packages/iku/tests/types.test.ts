import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { readSources, reportTypes, writeTypes } from '@/cli/types'
import { defineConfig, type NamedDefinition } from '@/index'
import { generateTypes } from '@/typegen'
import { findQueries } from '@/typegen/sources'
import { tempDir } from './helpers'

const root = join(import.meta.dirname, '..')
const types: NamedDefinition[] = [
  { name: 'post', type: 'document', fields: [
    { name: 'title', type: 'string', validation: (rule) => rule.required() }, { name: 'slug', type: 'slug' },
    { name: 'kind', type: 'string', options: { list: ['news', { title: 'An event', value: 'event' }] } }, { name: 'rating', type: 'number', options: { list: [1, 2] } },
    { name: 'labels', type: 'array', of: [{ type: 'string' }], options: { list: ['a', 'b'] } }, { name: 'tone', type: 'tone' },
    { name: 'cover', type: 'image', fields: [{ name: 'alt', type: 'string' }] }, { name: 'manual', type: 'file' }, { name: 'place', type: 'geopoint' },
    { name: 'author', type: 'reference', to: { type: 'author' } }, { name: 'related', type: 'array', of: [{ type: 'reference', to: [{ type: 'post' }, { type: 'author' }] }] },
    { name: 'body', type: 'richText' }, { name: 'menu', type: 'menuItem' },
    { name: 'parts', type: 'array', of: [{ type: 'menuItem' }, { name: 'quote', type: 'object', fields: [{ name: 'by', type: 'reference', to: { type: 'author' } }] }, { name: 'extra', type: 'menuItem' }] },
  ] },
  { name: 'author', type: 'document', fields: [{ name: 'name', type: 'string' }, { name: 'boss', type: 'reference', to: { type: 'author' } }] },
  { name: 'menuItem', type: 'object', fields: [{ name: 'label', type: 'string' }, { name: 'children', type: 'array', of: [{ type: 'menuItem' }] }] },
  { name: 'tone', type: 'string', options: { list: ['calm', 'loud'] } },
  { name: 'richText', type: 'array', of: [{ type: 'block', of: [{ name: 'icon', type: 'object', fields: [{ name: 'name', type: 'string' }] }] }, { type: 'image', fields: [{ name: 'caption', type: 'string' }] }] },
]
const config = defineConfig({ title: 'Test', types, translations: { languages: [{ id: 'nl', title: 'Nederlands' }, { id: 'en', title: 'English' }], types: ['post'] } })
const file = (text: string, path = 'a.ts') => ({ path, text })
const generate = (...texts: string[]) => generateTypes(config, texts.map((t, i) => file(t, `${i}.tsx`)))
/** The type of one query, on one line. */
const typeOf = (query: string) => {
  const { text, problems } = generate(`const q = defineQuery(${JSON.stringify(query)})`)
  expect(problems).toEqual([])
  return /export type QResult = ([^]*?)\n\n/.exec(text)![1].replace(/\s+/g, ' ')
}
const mistakes = (query: string) => generate(`defineQuery(\`${query}\`)`).problems.map((p) => `${p.line} ${p.message}`)

describe('finding queries', () => {
  const texts = (text: string, path = 'a.tsx') => findQueries([file(text, path)]).queries.map((q) => q.text)

  it('reads every way to write one', () => {
    const { queries, unreadable } = findQueries([file(`
      import { client, fetchContent } from './iku'
      export const one = defineQuery('a')
      const two = groq\`b \${"{"}\`, three = 1
      fetchContent("c \\u0064\\n"); client.fetch<X<Y>>(\`e\`, {}, { a: [1] })
      fetchContent({ type: 'post' }); other.fetch('no'); client.fetch('/api/no'); client.fetch('https://no.example')
      function fetchContent(query: string) {}
    `)])
    expect(queries.map((q) => [q.text, q.name, q.line, q.exact])).toEqual([['a', 'one', 3, true], ['b {', 'two', 4, false], ['c d\n', undefined, 5, true], ['e', undefined, 5, true]])
    expect(unreadable).toEqual([])
  })

  it('is not confused by comments, quotes, expressions and JSX', () => {
    expect(texts(`// fetchContent('1')
      /* fetchContent('2') */ const text = "fetchContent('3')", re = /['"\`/]\\//g, half = a / b / c
      const Generic = <T,>(x: T) => x, Other = <T extends string>(x: T) => x
      const page = <><p title="it's" {...props}>Don't \`do\` // this {/* it's */}{list.map((x) => <b key={x}>it's {await fetchContent('yes')}</b>)}</p><br/></>
      type F = <T>(x: T) => T
      fetchContent(\`also \${\`\${'y'}es\`}\`)`)).toEqual(['yes', 'also yes'])
    expect(texts(`const x = <any>y; fetchContent('yes')`, 'a.ts')).toEqual(['yes'])
  })

  it('fills in constants, also from other files', () => {
    const { queries, unreadable } = findQueries([
      file(`import { card as fields } from '@/queries/parts'\nconst start = '*[x]'\nexport const q = defineQuery(\`\${start}{ \${fields} }\`)\nconst sum = defineQuery(start + '[0]')`, 'src/a.ts'),
      file(`const a = 'a'\nexport const card = \`\${a}, b\``, 'src/queries/parts.ts'), file(`export const card = 'wrong'`, 'src/other.ts'),
    ])
    expect(queries.map((q) => [q.text, q.exact])).toEqual([['*[x]{ a, b }', false], ['*[x][0]', false]])
    expect(unreadable).toEqual([])
  })

  it('takes the constant before its use, and leaves parts to the query they end up in', () => {
    expect(texts(`const part = groq\`{ title }\`
      function a() { const query = '1'; return client.fetch(query) }
      function b() { const query = \`2\${part}\`; return client.fetch(query) }`)).toEqual(['1', '2{ title }'])
  })

  it('says what it cannot read', () => {
    const { queries, unreadable } = findQueries([file(`const options = { type: 'post' }
      fetchContent(options)
      const load = (query: string) => client.fetch(query)
      defineQuery(\`*[_type == "\${name()}"]\`)
      fetchContent(a ? 'x' : 'y'); fetchContent('x'.trim())`)])
    expect(queries).toEqual([])
    expect(unreadable.map((u) => `${u.line} ${u.what}`)).toEqual(['3 client.fetch(…)', '4 defineQuery(…)', '5 fetchContent(…)', '5 fetchContent(…)'])
  })
})

describe('result types', () => {
  it('has all your own fields optional', () => {
    const { text } = generate()
    expect(text).toContain('title?: string\n')
    expect(text).toContain('kind?: "news" | "event"\n  rating?: 1 | 2\n  labels?: ("a" | "b")[]\n  tone?: "calm" | "loud"\n')
    expect(text).toContain('author?: Reference<"author">\n  related?: (Reference<"author" | "post"> & { _key: string })[]\n')
    expect(text).toContain('language?: "nl" | "en"\n  translationGroup?: string\n')
    expect(text).toContain('children?: (MenuItem & { _type: "menuItem"; _key: string })[]')
  })

  it('follows references, which may lead nowhere', () => {
    expect(typeOf('*[_type == "post"]{ title, author, "name": author->name }')).toBe('{ title: string | null author: Reference<"author"> | null name: string | null }[]')
    expect(typeOf('*[_type == "post"][0]{ related[]->{ _type } }')).toBe('{ related: ({ _type: "author" } | { _type: "post" } | null)[] | null } | null')
    expect(typeOf('*[_type == "post"][0].cover{ alt, "url": asset->url, "width": asset->metadata.dimensions.width }')).toBe('{ alt: string | null url: string | null width: number | null } | null')
  })

  it('uses the names of types, and knows parameters in slices', () => {
    expect(typeOf('*[_type == "post"] | order(title)[$from...$to]')).toBe('Post[]')
    expect(typeOf('*[_type == "post"][$index].menu')).toBe('MenuItem | null')
    expect(typeOf('*[_type == "post" && language == "nl"][0].language')).toBe('"nl" | null')
  })

  it('always gives the same text, whatever the order of the files', () => {
    const a = 'const a = defineQuery(`*[_type == "post"]{\n  title }`)', b = `const a = defineQuery('*[_type == "author"]')`
    expect(generate(a, b).text).toBe(generate(b, a).text)
    expect(generate(a.replace('\n', '\r\n')).text).toBe(generate(a).text)
    expect(generate(a, b).text).toContain('export type AResult2 =')
    // Nor does one query change the result of another.
    const all = ['*[_type == "post"][0]{ ..., related[]->{ ... }, parts }', '*[_type == "post"]{ "x": parts[]{ ..., by->, ...select(_type == "quote" => { "y": 1 }) } }', '*[defined(title)]{ body, kind, parts, related }']
    const typesIn = (queries: string[]) => generate(queries.map((q) => `defineQuery('${q}')`).join('\n')).text.split('interface IkuQueries')[1]
    for (const query of all) expect(typesIn(all)).toContain(typesIn([query]).split('\n').slice(1, -3).join('\n'))
  })
})

describe('mistakes in queries', () => {
  it('points at fields that do not exist', () => {
    expect(mistakes('*[_type == "post" && titel == "x"] | order(raitng){\n  title,\n  author->{ nam }\n}')).toEqual([
      '1 The field "titel" does not exist in "post". Did you mean "title"?', '1 The field "raitng" does not exist in "post". Did you mean "rating"?', '3 The field "nam" does not exist in "author". Did you mean "name"?',
    ])
    expect(mistakes('*[_type == "post"]{ "url": cover.asset.url }')).toEqual(['1 The field "url" does not exist in "reference". Follow the reference first: ->url'])
    expect(mistakes('*[_type == "post"]{ autor->{ name, boss->{ x } } }')).toHaveLength(1)
    expect(mistakes('*[_type == "author"]{ "posts": *[_type == "post" && author._ref == ^._id && ^.nme == "x"]{ slgu } }').map((m) => m.slice(0, 15))).toEqual(['1 The field "nm', '1 The field "sl'])
  })

  it('points at types that do not exist', () => {
    expect(mistakes('*[_type == "pots"]{ anything }')).toEqual(['1 There is no document type "pots". Did you mean "post"?'])
    expect(mistakes('*[_type in ["post", "page"]].title')).toEqual(['1 There is no document type "page"'])
    expect(mistakes('*[_type == "post"]{ parts[]{ _type == "qoute" => { by }, _type == "quote" => { bye } } }')).toEqual(['1 Nothing here has the type "qoute". Did you mean "quote"?', '1 The field "bye" does not exist in "quote". Did you mean "by"?'])
  })

  it('accepts what is right, or not certain', () => {
    for (const query of [
      '*[_type == "post" && !defined(tone)]{ tone, "x": $x.y }', '*[_type == $type && title match $q + "*"]{ name }', '*[_type in ["post", "author"]]{ name, title, _rev, _publishedAt }',
      '*[_type == "post"]{ ..., "first": parts[_type == "quote"][0].by->boss->name, "n": count(*[references(^._id)]), ...select(kind == "news" => { title }) }', '*[_type == "post"]{ "text": pt::text(body), body[]{ ..., markDefs[]{ ..., href }, children[]{ name } } }',
      '*[_type == "sanity.imageAsset"]{ url, altText }', 'count(*)', '*[_type == "post"] | score(title match "x") | order(_score desc){ title, _score }', '{ "a": *[_type == "post"][0].title, "b": now() }',
    ]) expect([query, mistakes(query)]).toEqual([query, []])
  })

  it('reports queries that do not parse, on the right line', () => {
    const { problems, text } = generate('\nconst q = defineQuery(`*[_type == "post"]{\n  title,,\n}`)')
    expect(problems).toMatchObject([{ level: 'error', file: '0.tsx', line: 3, message: expect.stringContaining('not valid') }])
    expect(text).not.toContain('QResult')
  })
})

describe('the command', () => {
  const project = () => {
    const directory = tempDir()
    for (const [path, text] of Object.entries({
      'package.json': '{}', 'src/iku.config.ts': `import { defineConfig } from ${JSON.stringify(join(root, 'src/index.ts'))}\nexport default defineConfig({ title: 'x', types: [{ name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }] }] })`,
      'src/page.tsx': `fetchContent('*[_type == "post"]{ title }')`, 'src/page.test.ts': `fetchContent('*[')`, 'node_modules/x/index.js': `fetchContent('*[')`, '.next/a.js': `fetchContent('*[')`,
    })) { mkdirSync(dirname(join(directory, path)), { recursive: true }); writeFileSync(join(directory, path), text) }
    return directory
  }

  it('writes one file next to the config, and only when it changed', async () => {
    const directory = project()
    const given = { config: join(directory, 'src/iku.config.ts') }
    const codes: number[] = []
    for (const method of ['log', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {})
    codes.push(reportTypes(await writeTypes({ ...given, check: true }), true))
    expect(existsSync(join(directory, 'src/iku-types.ts'))).toBe(false)
    codes.push(reportTypes(await writeTypes(given)), reportTypes(await writeTypes({ ...given, check: true }), true))
    expect((await writeTypes(given)).changed).toBe(false)
    writeFileSync(join(directory, 'src/page.tsx'), `fetchContent('*[_type == "post"]{ titel }')`)
    codes.push(reportTypes(await writeTypes(given)))
    expect(codes).toEqual([2, 0, 0, 1])
    vi.restoreAllMocks()
    expect((await readSources(directory)).map((f) => f.path)).toEqual(['src/iku-types.ts', 'src/iku.config.ts', 'src/page.tsx'])
  })
})

describe('TypeScript', () => {
  // `@ts-expect-error` fails when the line below it is fine, so this checks both sides.
  const USE = `
import { PortableText } from '@portabletext/react'
import { defineQuery, groq } from 'iku-cms'
import type { SiteQuery } from 'iku-cms/next'
import { client, fetchContent } from './iku'
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const same = <A, B>(..._: Same<A, B> extends true ? [] : [never]) => {}
const postQuery = defineQuery(\`*[_type == "post"][0]{ title, body, author->{ name }, parts }\`)

export const typed = async () => {
  const post = await fetchContent(postQuery)
  same<NonNullable<typeof post>['title'], string | null>()
  // @ts-expect-error
  post?.titel
  // @ts-expect-error
  post!.author.name
  const titles = await client.fetch('*[_type == "post"].title')
  same<typeof titles, (string | null)[]>()

  const { items: [doc], total } = await fetchContent({ type: 'post', filter: { kind: 'news' }, expand: ['author.boss', 'author', 'related', 'parts.by'] })
  same<typeof total, number>()
  same<typeof doc.title, string | undefined>()
  doc.cover?.asset?.url.trim()
  doc.author?.boss?.name?.trim()
  // @ts-expect-error
  doc.author?.boss?.boss?.name
  for (const other of doc.related ?? []) if (other?._type === 'post') { other.kind; other._key }
  for (const part of doc.parts ?? []) if (part._type === 'quote') part.by?.name; else part.children?.[0].children?.[0].label
  // @ts-expect-error
  doc.titel
  // @ts-expect-error
  doc.kind === 'evnet'
  const { items: [plain] } = await fetchContent({ type: 'post' })
  plain.author?._ref.trim()
  // @ts-expect-error
  plain.author?.name
  const { items: [either] } = await fetchContent({ type: ['post', 'author'] })
  if (either._type === 'author') either.name
  // @ts-expect-error
  await fetchContent({ type: 'pots' })
  // @ts-expect-error
  await fetchContent({ typ: 'post' })
  return <><PortableText value={doc.body} /><PortableText value={post?.body ?? []} components={{ types: { image: ({ value }) => value.caption } }} /></>
}
`
  const LOOSE = `
import { defineQuery, groq } from 'iku-cms'
import type { SiteQuery } from 'iku-cms/next'
import { client, fetchContent } from './iku'
export const loose = async (options: SiteQuery, type: string, paths: string[]) => {
  ;(await fetchContent(groq\`*[_type == "post"]\`)).any.thing
  ;(await fetchContent(defineQuery('*[_type == "not generated"]'))).any.thing
  ;(await client.fetch(type)).any.thing
  ;(await fetchContent(options)).items[0].any.thing
  ;(await fetchContent({ type, expand: ['a'] })).items[0].any.thing
  ;(await fetchContent({ type: 'post', expand: paths })).items[0].any.thing
  ;(await fetchContent({ search: 'x' })).items[0].any.thing
}
`
  const SANITY = `declare module 'iku-cms' { interface SanityQueries { '*[_type == "old"]': { old: 1 }[] } }\nexport {}`
  const compile = (files: Record<string, string>) => {
    const directory = tempDir()
    const path = (p: string) => [join(root, p)]
    writeFileSync(join(directory, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        target: 'ES2023', lib: ['DOM', 'DOM.Iterable', 'ES2023'], module: 'esnext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noEmit: true, skipLibCheck: true, types: ['node'], typeRoots: path('node_modules/@types'),
        paths: { 'iku-cms': path('src/index.ts'), 'iku-cms/next': path('src/next/index.ts'), react: path('node_modules/@types/react'), 'react/jsx-runtime': path('node_modules/@types/react/jsx-runtime'), '@portabletext/react': path('../../apps/demo/node_modules/@portabletext/react') },
      },
      include: ['*.ts', '*.tsx'],
    }))
    for (const [name, text] of Object.entries({ 'iku.ts': `import { createIku } from 'iku-cms/next'\nexport const { client, fetchContent } = createIku({} as any)`, ...files })) writeFileSync(join(directory, name), text)
    try { execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', directory], { encoding: 'utf8' }); return '' } catch (error) { return (error as { stdout: string }).stdout }
  }

  it('checks results once types are made', () => {
    const { text, problems } = generate(USE)
    expect(problems).toEqual([])
    const old = `import { fetchContent } from './iku'\nexport const old = async () => {\n  const [first] = await fetchContent('*[_type == "old"]')\n  first.old\n  // @ts-expect-error\n  first.new\n}`
    expect(compile({ 'iku-types.ts': text, 'use.tsx': USE, 'loose.ts': LOOSE, 'sanity.types.ts': SANITY, 'old.ts': old })).toBe('')
  })

  it('changes nothing without them', () => {
    const any = `import { fetchContent } from './iku'\nexport const x = async () => { (await fetchContent('*[_type == "post"]')).any.thing; (await fetchContent({ type: 'pots', expand: ['a'] })).items[0].any.thing }`
    expect(compile({ 'loose.ts': LOOSE, 'any.ts': any })).toBe('')
  })
})
