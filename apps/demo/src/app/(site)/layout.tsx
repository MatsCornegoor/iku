import Link from 'next/link'
import type { ReactNode } from 'react'
import { editable } from 'iku-cms'
import { VisualEditing } from 'iku-cms/next'
import { fetchContent, isPreviewing } from '@/iku'
import { Cart } from '@/site/cart'
import { CallToAction } from '@/site/content'
import { Mark } from '@/site/mark'
import { catalogue } from '@/site/shop'

export default async function SiteLayout({ children }: { children: ReactNode }) {
  const { items: [settings] } = await fetchContent({ type: 'siteSettings', limit: 1, expand: ['navigation.page'] })
  return (
    <>
      {(await isPreviewing()) && <VisualEditing />}
      <div className="mx-auto flex min-h-dvh max-w-7xl flex-col px-5 sm:px-8">
        <header className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 py-5 sm:py-7">
          <Link href="/" className="flex items-center gap-2.5 font-semibold tracking-tight"><Mark /><span {...editable(settings, 'title')}>{settings?.title ?? 'Iku Store'}</span></Link>
          <nav aria-label="Main" className="order-last flex basis-full flex-wrap gap-6 text-[15px] sm:order-none sm:ml-auto sm:basis-auto" {...editable(settings, 'navigation')}>
            {settings?.navigation?.map((item: any) => <CallToAction key={item._key} value={item} className="text-muted hover:text-ink" />)}
          </nav>
          <Cart items={await catalogue()} />
        </header>
        <main className="flex-1 pb-24 pt-6 sm:pb-32 sm:pt-12">{children}</main>
        <footer className="flex items-center gap-3 border-t border-line py-10 text-sm text-muted"><Mark /><p {...editable(settings, 'description')}>{settings?.description}</p></footer>
      </div>
    </>
  )
}
