import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { editable } from 'iku-cms'
import { fetchContent } from '@/iku'
import { Sections } from '@/site/sections'

type Props = { params: Promise<{ slug?: string[] }> }

/** Pages are built on their first visit, and kept until something is published. */
export const generateStaticParams = () => []

async function loadPage({ params }: Props) {
  const path = ((await params).slug ?? []).map(decodeURIComponent).join('/')
  // The front page has the slug "home", and is only at /.
  if (path === 'home') return undefined
  const { items } = await fetchContent({ type: 'page', filter: { slug: path || 'home' }, limit: 1, expand: ['sections.button.page'] })
  return items[0]
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const page = await loadPage(props)
  if (!page) return { title: 'Page not found' }
  const image = page.shareImage?.asset?.url
  return {
    // The front page has the name of the site as its title.
    title: page.slug?.current === 'home' ? undefined : page.title,
    description: page.description,
    openGraph: image ? { images: [image] } : undefined,
  }
}

export default async function SitePage(props: Props) {
  const page = await loadPage(props)
  if (!page) notFound()
  // The studio opens this document next to the page.
  return <div data-cms-main="" className="space-y-20 sm:space-y-28" {...editable(page)}><Sections page={page} /></div>
}
