import Link from 'next/link'
import type { ReactNode } from 'react'
import { editable } from 'iku-cms'
import { VisualEditing } from 'iku-cms/next'
import { fetchContent, isPreviewing } from '@/iku'
import { CallToAction } from '@/site/content'

/** The logo, as in `src/app/icon.svg`. */
const Mark = () => <svg viewBox="3 4 58 58" aria-hidden className="size-7 shrink-0 fill-current"><path fillRule="evenodd" d="M14.00 8.00C18.56 7.06 25.16 7.20 32.00 7.20C38.84 7.20 45.44 7.06 50.00 8.00C54.56 8.94 54.86 9.91 56.00 12.16C57.14 14.41 56.80 17.59 56.00 19.84C55.20 22.09 51.52 22.37 51.80 24.00C52.08 25.63 56.42 26.03 57.50 28.42C58.58 30.81 58.49 34.19 57.50 36.58C56.51 38.97 52.49 39.37 52.30 41.00C52.11 42.63 55.70 42.91 56.50 45.16C57.30 47.41 57.64 50.59 56.50 52.84C55.36 55.09 55.16 56.10 50.50 57.00C45.84 57.90 39.03 57.60 32.00 57.60C24.97 57.60 18.16 57.90 13.50 57.00C8.84 56.10 8.64 55.09 7.50 52.84C6.36 50.59 6.70 47.41 7.50 45.16C8.30 42.91 11.89 42.63 11.70 41.00C11.51 39.37 7.49 38.97 6.50 36.58C5.51 34.19 5.42 30.81 6.50 28.42C7.58 26.03 11.91 25.63 12.20 24.00C12.48 22.37 8.80 22.09 8.00 19.84C7.20 17.59 6.86 14.41 8.00 12.16C9.14 9.91 9.44 8.94 14.00 8.00ZM23.21 26.17L23.21 26.17A3.38 3.38 0 0 1 27.12 28.90L28.65 37.55A3.38 3.38 0 0 1 25.91 41.46L25.91 41.46A3.38 3.38 0 0 1 22.00 38.72L20.48 30.08A3.38 3.38 0 0 1 23.21 26.17ZM38.09 23.54L38.09 23.54A3.38 3.38 0 0 1 42.00 26.28L43.52 34.92A3.38 3.38 0 0 1 40.79 38.83L40.79 38.83A3.38 3.38 0 0 1 36.88 36.10L35.35 27.45A3.38 3.38 0 0 1 38.09 23.54Z" /></svg>

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const { items: [settings] } = await fetchContent({ type: 'siteSettings', limit: 1, expand: ['navigation.page'] })
  return (
    <>
      {(await isPreviewing()) && <VisualEditing />}
      <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-5 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-7">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><Mark /><span {...editable(settings, 'title')}>{settings?.title ?? 'Iku Journal'}</span></Link>
          <nav aria-label="Main" className="flex flex-wrap gap-6 text-[15px]" {...editable(settings, 'navigation')}>
            {settings?.navigation?.map((item: any) => <CallToAction key={item._key} value={item} className="text-muted hover:text-ink" />)}
          </nav>
        </header>
        <main className="flex-1 pb-24 pt-10 sm:pt-16">{children}</main>
        <footer className="flex items-center gap-3 border-t border-line py-10 text-sm text-muted"><Mark /><p {...editable(settings, 'description')}>{settings?.description}</p></footer>
      </div>
    </>
  )
}
