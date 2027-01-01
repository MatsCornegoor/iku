import { PortableText } from '@portabletext/react'
import Link from 'next/link'
import { type Expanded, pathFor } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import config from '@/iku.config'
import type * as Content from '@/iku-types'

/** A link to a page of this site or to another website. Nothing when it leads nowhere. */
export function CallToAction({ value, className }: { value?: Expanded<Content.CallToAction, 'page'>; className?: string }) {
  const href = value?.page ? pathFor(config, value.page) : value?.url
  return value?.label && href ? <Link href={href} className={className}>{value.label}</Link> : null
}

/** Its styles are in `globals.css`. */
export function RichText({ value }: { value?: Expanded<Content.RichText> }) {
  if (!value?.length) return null
  return (
    <div className="rich-text">
      <PortableText value={value} components={{ types: { image: ({ value: image }) => <CmsImage image={image} sizes="(min-width: 720px) 42rem, 100vw" className="rounded-xl" /> } }} />
    </div>
  )
}
