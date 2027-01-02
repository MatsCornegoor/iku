import Link from 'next/link'
import type { ReactNode } from 'react'
import { editable } from 'iku-cms'
import { VisualEditing } from 'iku-cms/next'
import { fetchContent, isPreviewing } from '@/iku'
import { Cart } from '@/site/cart'
import { CallToAction } from '@/site/content'
import { Mark, Wordmark } from '@/site/mark'
import { catalogue } from '@/site/shop'

/** As wide as the page, with the same space at the sides. */
const width = 'mx-auto w-full max-w-7xl px-5 sm:px-8'

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const { items: [settings] } = await fetchContent({ type: 'siteSettings', limit: 1, expand: ['navigation.page', 'footerLinks.page'] })
  return (
    <>
      {(await isPreviewing()) && <VisualEditing />}
      <div className="flex min-h-dvh flex-col overflow-x-clip">
        <header className={`${width} flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-5 sm:py-7`}>
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><Mark /><span {...editable(settings, 'title')}>{settings?.title ?? 'Iku Store'}</span></Link>
          <nav aria-label="Main" className="order-last flex basis-full flex-wrap gap-6 text-[15px] sm:order-none sm:ml-auto sm:basis-auto" {...editable(settings, 'navigation')}>
            {settings?.navigation?.map((item) => <CallToAction key={item._key} value={item} className="text-muted hover:text-ink" />)}
          </nav>
          <Cart items={await catalogue()} />
        </header>
        <main className={`${width} flex-1 pb-24 pt-6 sm:pb-32 sm:pt-12`}>{children}</main>
        <footer className="footer rounded-t-[2.5rem] sm:rounded-t-[3.5rem]">
          <div className={`${width} pt-14 sm:pt-20`}>
            <div className="grid gap-x-12 gap-y-12 sm:grid-cols-3 lg:grid-cols-[1fr_auto_auto_auto] lg:gap-x-20">
              {settings?.description && <p className="max-w-md text-balance text-2xl font-semibold leading-tight tracking-tight sm:col-span-full sm:text-3xl lg:col-span-1" {...editable(settings, 'description')}>{settings.description}</p>}
              <div className="grid grid-cols-2 gap-x-12 sm:contents">
                {(['navigation', 'footerLinks'] as const).map((field) => !!settings?.[field]?.length && (
                  <nav key={field} aria-label={field === 'navigation' ? 'Footer' : 'More links'} className="flex flex-col items-start" {...editable(settings, field)}>
                    {settings[field].map((item) => <CallToAction key={item._key} value={item} className="py-1.5 underline-offset-4 hover:underline" />)}
                  </nav>
                ))}
              </div>
              {(settings?.address || settings?.email) && (
                <address className="space-y-1.5 py-1.5 not-italic text-muted">
                  {settings.address && <p className="whitespace-pre-line leading-relaxed" {...editable(settings, 'address')}>{settings.address}</p>}
                  {settings.email && <p><a href={`mailto:${settings.email}`} className="text-ink underline-offset-4 hover:underline" {...editable(settings, 'email')}>{settings.email}</a></p>}
                </address>
              )}
            </div>
            <Wordmark className="mt-16 w-full sm:mt-24" />
          </div>
        </footer>
      </div>
    </>
  )
}
