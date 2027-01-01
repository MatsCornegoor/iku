import Link from 'next/link'
import type { ReactNode } from 'react'
import { editable } from 'iku-cms'
import { VisualEditing } from 'iku-cms/next'
import { fetchTranslations, isPreviewing } from '@/iku'
import { CallToAction } from '@/site/content'
import { frontPage, languages, loadAddress, loadSettings } from '@/site/load'
import '../globals.css'

/** Links to the same page in the other languages, or to their front page. Nothing while the site has one language. */
async function LanguageMenu({ language, document }: { language: string; document?: { _id: string } }) {
  const versions = document && languages.length > 1 ? await fetchTranslations(document) : []
  return languages.filter((l) => l.id !== language).map(({ id, title }) => (
    <Link key={id} href={versions.find((v) => v.language === id)?.path ?? frontPage(id)} lang={id} hrefLang={id} className="text-muted hover:text-ink">{title}</Link>
  ))
}

export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ slug?: string[] }> }) {
  const { language, document } = await loadAddress((await params).slug)
  const settings = await loadSettings(language)
  return (
    <html lang={language}>
      <body>
        <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 sm:px-8">
          {(await isPreviewing()) && <VisualEditing />}
          <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6">
            <Link href={frontPage(language)} className="font-semibold" {...editable(settings, 'title')}>{settings?.title ?? 'My site'}</Link>
            <nav className="flex flex-wrap gap-x-6 gap-y-2" {...editable(settings, 'navigation')}>
              {settings?.navigation?.map((link) => <CallToAction key={link._key} value={link} className="text-muted hover:text-ink" />)}
              <LanguageMenu language={language} document={document} />
            </nav>
          </header>
          <main className="flex-1 py-12 sm:py-20">{children}</main>
          <footer className="border-t border-line py-8 text-sm text-muted" {...editable(settings, 'footer')}>{settings?.footer}</footer>
        </div>
      </body>
    </html>
  )
}
