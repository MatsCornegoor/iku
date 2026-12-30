import { defineArrayMember, defineField, defineType, type NamedDefinition } from 'iku-cms'
import { FileIcon, FileTextIcon, ImageIcon, LinkIcon, ListIcon, SettingsIcon, SquarePenIcon, StarIcon, TagIcon, UserIcon } from 'lucide-react'
import { CharacterCount } from './inputs/CharacterCount'

const seo = defineType({
  name: 'seo', type: 'object', title: 'Search and sharing', options: { collapsible: true, collapsed: true },
  fields: [
    defineField({ name: 'title', type: 'string', description: 'Shown in search results. Falls back to the page title.', validation: (rule) => rule.max(70).warning('Titles over 70 characters are cut off in search results') }),
    defineField({ name: 'description', type: 'text', rows: 3, components: { input: CharacterCount } }),
    defineField({ name: 'image', type: 'image', title: 'Sharing image' }),
  ],
})

const richText = defineType({
  name: 'richText', type: 'array',
  of: [
    defineArrayMember({ type: 'block' }),
    defineArrayMember({
      type: 'image', icon: ImageIcon, options: { hotspot: true },
      fields: [
        defineField({ name: 'alt', type: 'string', title: 'Alternative text', validation: (rule) => rule.required().warning('Describe the image for people who cannot see it') }),
        defineField({ name: 'caption', type: 'string' }),
      ],
    }),
  ],
})

const link = defineType({
  name: 'callToAction', type: 'object', title: 'Button', icon: LinkIcon,
  fields: [
    defineField({ name: 'label', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'target', type: 'string', initialValue: 'page', options: { layout: 'radio', list: [{ title: 'A page', value: 'page' }, { title: 'A URL', value: 'url' }] } }),
    defineField({ name: 'page', type: 'reference', to: [{ type: 'page' }, { type: 'post' }], hidden: ({ parent }) => parent?.target !== 'page', validation: (rule) => rule.required() }),
    defineField({ name: 'url', type: 'url', title: 'URL', options: { allowRelative: true }, hidden: ({ parent }) => parent?.target !== 'url', validation: (rule) => rule.required() }),
  ],
})

const page = defineType({
  name: 'page', type: 'document', icon: FileIcon,
  groups: [{ name: 'content', default: true }, { name: 'seo', title: 'SEO' }],
  fields: [
    defineField({ name: 'title', type: 'string', group: 'content', validation: (rule) => rule.required() }),
    defineField({ name: 'slug', type: 'slug', group: 'content', description: 'Use "home" for the front page.', options: { source: 'title' }, validation: (rule) => rule.required() }),
    defineField({
      name: 'sections', type: 'array', group: 'content',
      of: [
        defineArrayMember({
          name: 'hero', type: 'object', icon: StarIcon,
          fields: [
            defineField({ name: 'heading', type: 'string', validation: (rule) => rule.required() }),
            defineField({ name: 'intro', type: 'text', rows: 3 }),
            defineField({ name: 'image', type: 'image', options: { hotspot: true }, fields: [defineField({ name: 'alt', type: 'string', title: 'Alternative text' })] }),
            defineField({ name: 'button', type: 'callToAction' }),
          ],
          preview: { select: { title: 'heading', media: 'image' }, prepare: ({ title, media }) => ({ title, subtitle: 'Hero', media }) },
        }),
        defineArrayMember({
          name: 'textSection', type: 'object', title: 'Text', icon: FileTextIcon,
          fields: [defineField({ name: 'body', type: 'richText' })],
          preview: { select: { body: 'body' }, prepare: ({ body }) => ({ title: body?.[0]?.children?.map((c: { text?: string }) => c.text).join('') || 'Empty text', subtitle: 'Text' }) },
        }),
        defineArrayMember({
          name: 'latestPosts', type: 'object', icon: ListIcon,
          fields: [
            defineField({ name: 'heading', type: 'string', initialValue: 'Latest posts' }),
            defineField({ name: 'count', type: 'number', initialValue: 3, validation: (rule) => rule.required().integer().min(1).max(12) }),
          ],
          preview: { select: { title: 'heading', count: 'count' }, prepare: ({ title, count }) => ({ title, subtitle: `Latest ${count ?? 0} posts` }) },
        }),
      ],
    }),
    defineField({ name: 'seo', type: 'seo', group: 'seo' }),
  ],
  preview: { select: { title: 'title', subtitle: 'slug.current' }, prepare: ({ title, subtitle }) => ({ title, subtitle: subtitle && `/${subtitle}` }) },
})

const post = defineType({
  name: 'post', type: 'document', icon: SquarePenIcon,
  groups: [{ name: 'content', default: true }, { name: 'details' }, { name: 'seo', title: 'SEO' }],
  fieldsets: [{ name: 'dates', title: 'Dates', options: { columns: 2 } }],
  fields: [
    defineField({ name: 'title', type: 'string', group: 'content', validation: (rule) => [rule.required(), rule.max(100).warning()] }),
    defineField({ name: 'slug', type: 'slug', group: 'content', options: { source: 'title' }, validation: (rule) => rule.required() }),
    defineField({ name: 'excerpt', type: 'text', rows: 3, group: 'content', components: { input: CharacterCount } }),
    defineField({ name: 'cover', type: 'image', group: 'content', options: { hotspot: true }, fields: [defineField({ name: 'alt', type: 'string', title: 'Alternative text' })] }),
    defineField({ name: 'body', type: 'richText', group: 'content' }),
    defineField({ name: 'author', type: 'reference', to: { type: 'author' }, group: 'details', validation: (rule) => rule.required() }),
    defineField({ name: 'categories', type: 'array', group: 'details', of: [defineArrayMember({ type: 'reference', to: { type: 'category' } })], validation: (rule) => rule.unique() }),
    defineField({ name: 'tags', type: 'array', group: 'details', of: [defineArrayMember({ type: 'string' })], options: { layout: 'tags' }, validation: (rule) => rule.unique() }),
    defineField({ name: 'featured', type: 'boolean', group: 'details', initialValue: false }),
    defineField({ name: 'publishedAt', type: 'datetime', title: 'Publish date', group: 'details', fieldset: 'dates', initialValue: () => new Date().toISOString(), validation: (rule) => rule.required() }),
    defineField({ name: 'revisedAt', type: 'datetime', title: 'Revised', group: 'details', fieldset: 'dates', validation: (rule) => rule.min(rule.valueOfField('publishedAt')).error('Must be after the publish date') }),
    defineField({ name: 'seo', type: 'seo', group: 'seo' }),
  ],
  orderings: [
    { name: 'newest', title: 'Newest first', by: [{ field: 'publishedAt', direction: 'desc' }] },
    { name: 'title', title: 'Title', by: [{ field: 'title', direction: 'asc' }] },
  ],
  preview: { select: { title: 'title', author: 'author.name', media: 'cover' }, prepare: ({ title, author, media }) => ({ title, subtitle: author && `By ${author}`, media }) },
})

const author = defineType({
  name: 'author', type: 'document', icon: UserIcon,
  fields: [
    defineField({ name: 'name', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'photo', type: 'image', options: { hotspot: true } }),
    defineField({ name: 'bio', type: 'text' }),
    defineField({ name: 'website', type: 'url' }),
  ],
  preview: { select: { title: 'name', media: 'photo' } },
})

const category = defineType({
  name: 'category', type: 'document', icon: TagIcon,
  fields: [
    defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'description', type: 'text', rows: 2 }),
  ],
})

const siteSettings = defineType({
  name: 'siteSettings', type: 'document', icon: SettingsIcon,
  fields: [
    defineField({ name: 'title', type: 'string', title: 'Site name', initialValue: 'Iku Journal', validation: (rule) => rule.required() }),
    defineField({ name: 'description', type: 'text', rows: 2 }),
    defineField({ name: 'navigation', type: 'array', of: [defineArrayMember({ type: 'callToAction', title: 'Link' })] }),
  ],
})

export const types: NamedDefinition[] = [page, post, author, category, siteSettings, seo, richText, link]
