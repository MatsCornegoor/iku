import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { editable, pathFor } from 'iku-cms'
import { fetchTranslations } from '@/iku'
import config from '@/iku.config'
import { frontPage, languages, loadAddress, loadSettings } from '@/site/load'
import { Sections } from '@/site/sections'

type Props = { params: Promise<{ slug?: string[] }> }

/** Pages are built on their first visit, and kept until something is published. */
export const generateStaticParams = () => []

/** Set SITE_URL, so that shared images get a full address. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { language, document } = await loadAddress((await params).slug)
  const settings = await loadSettings(language)
  const title = document ? document.title : settings?.notFound?.heading ?? '404'
  const isFront = document && pathFor(config, document) === frontPage(language)
  const image = document?.shareImage?.asset?.url
  // For search engines, which only accept full addresses.
  const versions = document && languages.length > 1 && process.env.SITE_URL ? await fetchTranslations(document) : []
  return {
    metadataBase: process.env.SITE_URL ? new URL(process.env.SITE_URL) : undefined,
    // The front page only has the name of the site.
    title: [!isFront && title, settings?.title].filter(Boolean).join(' | '),
    description: document?.description ?? settings?.description,
    alternates: { languages: Object.fromEntries(versions.map((v) => [v.language, v.path ?? undefined])) },
    openGraph: image ? { images: [image] } : undefined,
  }
}

export default async function SitePage({ params }: Props) {
  const { document } = await loadAddress((await params).slug)
  if (!document) notFound()
  // The studio opens this document next to the page.
  return <div data-cms-main="" className="space-y-20 sm:space-y-28" {...editable(document)}><Sections page={document} /></div>
}
