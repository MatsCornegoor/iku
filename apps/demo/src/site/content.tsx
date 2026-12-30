import { PortableText } from '@portabletext/react'
import Link from 'next/link'
import { checkUrl, editable, pathFor } from 'iku-cms'
import { fetchContent } from '@/iku'
import config from '@/iku.config'

type Content = Record<string, any>

/** Content is checked on publish, but drafts and older documents are not: never render an unsafe link. */
const safeHref = (href: unknown) =>
  typeof href === 'string' && checkUrl(href, { allowRelative: true, schemes: ['http', 'https', 'mailto', 'tel'] }) === true ? href : undefined

export function ContentImage({ image, className = '', eager }: { image?: Content; className?: string; eager?: boolean }) {
  if (!image?.asset?.url) return null
  const { url, width, height } = image.asset
  return <img src={url} width={width} height={height} alt={image.alt ?? ''} loading={eager ? 'eager' : 'lazy'} className={className} style={image.hotspot && { objectPosition: `${image.hotspot.x * 100}% ${image.hotspot.y * 100}%` }} />
}

export function RichText({ value }: { value?: any[] }) {
  if (!value?.length) return null
  return (
    <div className="rich-text text-[17px] leading-relaxed">
      <PortableText
        value={value}
        components={{
          types: {
            image: ({ value: image }) => <figure><ContentImage image={image} className="w-full rounded-2xl" />{image.caption && <figcaption className="mt-2 text-sm text-muted">{image.caption}</figcaption>}</figure>,
          },
          marks: { link: ({ value: mark, children }) => { const href = safeHref(mark?.href); return href ? <a href={href}>{children}</a> : <>{children}</> } },
        }}
      />
    </div>
  )
}

export function CallToAction({ value, className }: { value?: Content; className?: string }) {
  const href = value?.target === 'url' ? safeHref(value.url) : value?.page && pathFor(config, value.page)
  return value?.label && href ? <Link href={href} className={className}>{value.label}</Link> : null
}

export async function PostList({ heading, count = 10, language }: { heading?: string; count?: number; language?: string }) {
  const { items } = await fetchContent({ type: 'post', language, order: [{ field: 'publishedAt', direction: 'desc' }], limit: count, expand: ['author'] })
  if (!items.length) return null
  return (
    <section>
      {heading && <h2 className="mb-7 text-2xl font-semibold tracking-tight">{heading}</h2>}
      <ul className="grid gap-x-7 gap-y-12 sm:grid-cols-2">
        {items.map((post) => (
          <li key={post._id}>
            <Link href={pathFor(config, post) ?? '#'} className="group block" {...editable(post, 'title')}>
              <div className="mb-5 aspect-video overflow-hidden rounded-2xl bg-tint"><ContentImage image={post.cover} className="size-full object-cover transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none" /></div>
              <h3 className="text-balance text-xl font-semibold tracking-tight decoration-1 underline-offset-4 group-hover:underline">{post.title}</h3>
              {post.excerpt && <p className="mt-2 text-muted">{post.excerpt}</p>}
              <Byline post={post} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Byline({ post }: { post: Content }) {
  const date = post.publishedAt && new Date(post.publishedAt)
  return (
    <p className="mt-3 text-sm text-muted">
      <span {...editable(post.author, 'name')}>{post.author?.name}</span>{post.author?.name && date && ', '}
      {date && <time dateTime={post.publishedAt} {...editable(post, 'publishedAt')}>{date.toLocaleDateString(post.language ?? 'en', { dateStyle: 'long', timeZone: 'UTC' })}</time>}
    </p>
  )
}

export function PostArticle({ post }: { post: Content }) {
  return (
    <article className="mx-auto max-w-2xl">
      <h1 className="text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl" {...editable(post, 'title')}>{post.title}</h1>
      <Byline post={post} />
      <div {...editable(post, 'cover')}><ContentImage image={post.cover} eager className="mt-10 aspect-video w-full rounded-2xl object-cover" /></div>
      <div className="mt-10" {...editable(post, 'body')}><RichText value={post.body} /></div>
    </article>
  )
}

/** One component per section type in the page builder. */
export function Sections({ page }: { page: Content }) {
  return (
    <div className="space-y-24">
      {page.sections?.map((section: Content) => {
        const edit = (...path: string[]) => editable(page, 'sections', { _key: section._key }, ...path)
        switch (section._type) {
          case 'hero': return (
            <section key={section._key} {...edit()}>
              <h1 className="max-w-3xl text-balance text-5xl font-semibold leading-[1.04] tracking-[-0.03em] sm:text-7xl" {...edit('heading')}>{section.heading}</h1>
              {section.intro && <p className="mt-6 max-w-xl text-pretty text-xl text-muted" {...edit('intro')}>{section.intro}</p>}
              <CallToAction value={section.button} className="mt-8 inline-block rounded-full bg-accent px-6 py-2.5 font-medium text-on-accent hover:opacity-90" />
              <ContentImage image={section.image} eager className="mt-14 aspect-[2/1] w-full rounded-3xl object-cover" />
            </section>
          )
          case 'textSection': return <div key={section._key} className="max-w-2xl" {...edit('body')}><RichText value={section.body} /></div>
          case 'latestPosts': return <div key={section._key} {...edit()}><PostList heading={section.heading} count={section.count} language={page.language} /></div>
          default: return null
        }
      })}
    </div>
  )
}
