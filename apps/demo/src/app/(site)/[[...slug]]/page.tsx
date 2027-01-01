import type { Metadata } from 'next'
import Link from 'next/link'
import { cache } from 'react'
import { editable } from 'iku-cms'
import { fetchContent, fetchTranslations, metadataFor, notFound } from '@/iku'
import config from '@/iku.config'
import { PostArticle } from '@/site/content'
import { Sections } from '@/site/sections'
import { ProductPage } from '@/site/shop'

type Props = { params: Promise<{ slug?: string[] }> }

// Pages are built on their first visit and kept until something is published. The build itself
// needs no database, so one Docker image works for every client.
export const generateStaticParams = () => []

const { languages, defaultLanguage } = config.translations!

const load = cache(async (address: string) => {
  // Other languages than the default one come first in the address: /nl/blog/x.
  const [first, ...rest] = address.split('/')
  const translated = first !== defaultLanguage && languages.some((l) => l.id === first)
  const language = translated ? first : defaultLanguage
  const path = translated ? rest.join('/') : address

  // Pages come last, so /blog/x is a post before it can be a page called "blog/x".
  for (const type of ['product', 'post', 'page'] as const) {
    const prefix = config.routes[type]
    if (prefix && !path.startsWith(`${prefix}/`)) continue
    const slug = (prefix ? path.slice(prefix.length + 1) : path) || 'home'
    const { items } = await fetchContent({ type, filter: { slug, language }, limit: 1, expand: ['author', 'sections.button.page', 'sections.products', 'sections.form'] })
    if (items[0]) return items[0]
  }
  return null
})
const pathOf = async ({ params }: Props) => ((await params).slug ?? []).map(decodeURIComponent).join('/')

export const generateMetadata = async (props: Props): Promise<Metadata> => metadataFor(await load(await pathOf(props)))

export default async function SitePage(props: Props) {
  const path = await pathOf(props)
  // "home" is served at / only.
  const doc = path.split('/').at(-1) === 'home' ? null : await load(path)
  // Or to where the page went, which the redirects know.
  if (!doc) return notFound(path)
  const others = (await fetchTranslations(doc)).filter((v) => v.language !== doc.language && v.path)
  return (
    <div lang={doc.language}>
      {others.length > 0 && <nav aria-label="Languages" className="mb-8 flex gap-4 text-sm text-muted">{others.map((v) => <Link key={v._id} href={v.path!} hrefLang={v.language} lang={v.language} className="hover:text-ink">{v.languageTitle}</Link>)}</nav>}
      {/* The studio opens this document next to the page. */}
      <div data-cms-main="" {...editable(doc)}>{doc._type === 'product' ? <ProductPage product={doc} /> : doc._type === 'post' ? <PostArticle post={doc} /> : <Sections page={doc} />}</div>
    </div>
  )
}
