import { PortableText } from '@portabletext/react'
import Link from 'next/link'
import { checkUrl, type ContentResult, editable, type Expanded, pathFor } from 'iku-cms'
import { CmsImage } from 'iku-cms/next'
import { fetchContent } from '@/iku'
import config from '@/iku.config'
import type * as Content from '@/iku-types'

/** A post as `fetchContent` gives it, with the author in place of the reference. */
type Post = ContentResult<'post', 'author'>

/** Content is checked on publish, but drafts and older documents are not: never render an unsafe link. */
const safeHref = (href: unknown) =>
  typeof href === 'string' && checkUrl(href, { allowRelative: true, schemes: ['http', 'https', 'mailto', 'tel'] }) === true ? href : undefined

export function RichText({ value, className = 'text-[17px] leading-relaxed' }: { value?: Expanded<Content.RichText>; className?: string }) {
  if (!value?.length) return null
  return (
    <div className={`rich-text ${className}`}>
      <PortableText
        value={value}
        components={{
          types: {
            image: ({ value: image }) => <figure><CmsImage image={image} sizes="(min-width: 720px) 42rem, 100vw" className="rounded-2xl" />{image.caption && <figcaption className="mt-2 text-sm text-muted">{image.caption}</figcaption>}</figure>,
          },
          marks: { link: ({ value: mark, children }) => { const href = safeHref(mark?.href); return href ? <a href={href}>{children}</a> : <>{children}</> } },
        }}
      />
    </div>
  )
}

export function CallToAction({ value, className }: { value?: Expanded<Content.CallToAction, 'page'>; className?: string }) {
  const href = value?.target === 'url' ? safeHref(value.url) : value?.page && pathFor(config, value.page)
  return value?.label && href ? <Link href={href} className={className}>{value.label}</Link> : null
}

export async function PostList({ count = 10, language }: { count?: number; language?: string }) {
  const { items } = await fetchContent({ type: 'post', language, order: [{ field: 'publishedAt', direction: 'desc' }], limit: count, expand: ['author'] })
  if (!items.length) return null
  return (
    <ul className="grid gap-x-6 gap-y-12 sm:grid-cols-2">
      {items.map((post) => (
        <li key={post._id}>
          <Link href={pathFor(config, post) ?? '#'} className="group block" {...editable(post, 'title')}>
            <div className="relative mb-5 aspect-video overflow-hidden rounded-3xl bg-tint"><CmsImage image={post.cover} fill sizes="(min-width: 1280px) 596px, (min-width: 640px) 50vw, 100vw" className="transition-transform duration-500 group-hover:scale-[1.03] motion-reduce:transition-none" /></div>
            <h3 className="text-balance text-xl font-semibold tracking-tight decoration-1 underline-offset-4 group-hover:underline">{post.title}</h3>
            {post.excerpt && <p className="mt-2 text-muted">{post.excerpt}</p>}
            <Byline post={post} />
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function Byline({ post }: { post: Post }) {
  const date = post.publishedAt && new Date(post.publishedAt)
  return (
    <p className="mt-3 text-sm text-muted">
      <span {...editable(post.author, 'name')}>{post.author?.name}</span>{post.author?.name && date && ', '}
      {date && <time dateTime={post.publishedAt} {...editable(post, 'publishedAt')}>{date.toLocaleDateString(post.language ?? 'en', { dateStyle: 'long', timeZone: 'UTC' })}</time>}
    </p>
  )
}

export function PostArticle({ post }: { post: Post }) {
  return (
    <article className="mx-auto max-w-2xl">
      <h1 className="text-balance text-4xl font-semibold leading-[1.1] tracking-tight sm:text-5xl" {...editable(post, 'title')}>{post.title}</h1>
      <Byline post={post} />
      {post.cover?.asset && <div className="relative mt-10 aspect-video overflow-hidden rounded-3xl" {...editable(post, 'cover')}><CmsImage image={post.cover} fill sizes="(min-width: 720px) 42rem, 100vw" loading="eager" /></div>}
      <div className="mt-10" {...editable(post, 'body')}><RichText value={post.body} /></div>
    </article>
  )
}
