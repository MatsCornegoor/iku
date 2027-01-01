import type { Metadata } from 'next'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { editable } from 'iku-cms'
import { VisualEditing } from 'iku-cms/next'
import { fetchContent, isPreviewing } from '@/iku'
import { CallToAction } from '@/site/content'

const loadSettings = async () => (await fetchContent({ type: 'siteSettings', limit: 1, expand: ['navigation.page'] })).items[0]

/** What a page does not say itself. Set SITE_URL, so that shared images get a full address. */
export async function generateMetadata(): Promise<Metadata> {
  const settings = await loadSettings()
  const title = settings?.title ?? 'My site'
  return { metadataBase: process.env.SITE_URL ? new URL(process.env.SITE_URL) : undefined, title: { default: title, template: `%s | ${title}` }, description: settings?.description }
}

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const settings = await loadSettings()
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 sm:px-8">
      {(await isPreviewing()) && <VisualEditing />}
      <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6">
        <Link href="/" className="font-semibold" {...editable(settings, 'title')}>{settings?.title ?? 'My site'}</Link>
        <nav aria-label="Main" className="flex flex-wrap gap-x-6 gap-y-2" {...editable(settings, 'navigation')}>
          {settings?.navigation?.map((link) => <CallToAction key={link._key} value={link} className="text-muted hover:text-ink" />)}
        </nav>
      </header>
      <main className="flex-1 py-12 sm:py-20">{children}</main>
      <footer className="border-t border-line py-8 text-sm text-muted" {...editable(settings, 'footer')}>{settings?.footer}</footer>
    </div>
  )
}
