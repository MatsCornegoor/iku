import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { editable } from 'iku-cms'
import { metadataFor } from '@/iku'
import { loadAddress, loadSettings } from '@/site/load'
import { Sections } from '@/site/sections'

type Props = { params: Promise<{ slug?: string[] }> }

/** Pages are built on their first visit, and kept until something is published. */
export const generateStaticParams = () => []

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { language, document } = await loadAddress((await params).slug)
  if (document) return metadataFor(document)
  const settings = await loadSettings(language)
  return { title: [settings?.notFound?.heading ?? '404', settings?.title].filter(Boolean).join(' | ') }
}

export default async function SitePage({ params }: Props) {
  const { document } = await loadAddress((await params).slug)
  if (!document) notFound()
  // The studio opens this document next to the page.
  return <div data-cms-main="" className="space-y-20 sm:space-y-28" {...editable(document)}><Sections page={document} /></div>
}
