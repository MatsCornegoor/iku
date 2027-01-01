import { defineArrayMember, defineField, defineType, type NamedDefinition } from 'iku-cms'

/** Every image on the site has these options, so editors can crop it and describe it. */
const image = {
  type: 'image', options: { hotspot: true },
  fields: [defineField({ name: 'alt', type: 'string', title: 'Alternative text', validation: (rule) => rule.required().warning('Describe the image for people who cannot see it') })],
} as const

const callToAction = defineType({
  name: 'callToAction', title: 'Link', type: 'object',
  fields: [
    defineField({ name: 'label', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'page', type: 'reference', to: { type: 'page' }, validation: (rule) => rule.custom((page, { parent }) => !!page || !!(parent as { url?: string }).url || 'Choose a page, or fill in a URL') }),
    defineField({ name: 'url', type: 'url', title: 'URL', description: 'For a link to another website.', hidden: ({ parent }) => !!parent?.page }),
  ],
})

const richText = defineType({
  name: 'richText', type: 'array',
  of: [defineArrayMember({ type: 'block' }), defineArrayMember(image)],
})

// The sections of a page. To add one: describe it here, list it in `page`, and show it in `site/sections.tsx`.
const hero = defineArrayMember({
  name: 'hero', type: 'object',
  fields: [
    defineField({ name: 'heading', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'intro', type: 'text', rows: 3 }),
    defineField({ name: 'button', type: 'callToAction' }),
    defineField({ name: 'image', ...image }),
  ],
  preview: { select: { title: 'heading', media: 'image' }, prepare: ({ title, media }) => ({ title, subtitle: 'Hero', media }) },
})
const text = defineArrayMember({
  name: 'text', type: 'object',
  fields: [defineField({ name: 'body', type: 'richText' })],
  preview: { select: { title: 'body.0.children.0.text' }, prepare: ({ title }) => ({ title: title || 'Empty text', subtitle: 'Text' }) },
})
const columns = defineArrayMember({
  name: 'columns', type: 'object',
  fields: [
    defineField({ name: 'heading', type: 'string' }),
    defineField({
      name: 'items', type: 'array', validation: (rule) => rule.required().min(1),
      of: [defineArrayMember({
        name: 'column', type: 'object',
        fields: [
          defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() }),
          defineField({ name: 'text', type: 'text', rows: 3 }),
        ],
      })],
    }),
  ],
  preview: { select: { title: 'heading' }, prepare: ({ title }) => ({ title: title || 'Columns', subtitle: 'Columns' }) },
})

const page = defineType({
  name: 'page', type: 'document',
  groups: [{ name: 'content', default: true }, { name: 'seo', title: 'Search and sharing' }],
  fields: [
    defineField({ name: 'title', type: 'string', group: 'content', validation: (rule) => rule.required() }),
    defineField({ name: 'slug', type: 'slug', group: 'content', description: 'Use "home" for the front page.', options: { source: 'title' }, validation: (rule) => rule.required() }),
    defineField({ name: 'sections', type: 'array', group: 'content', of: [hero, text, columns] }),
    defineField({ name: 'description', type: 'text', rows: 3, group: 'seo', description: 'One or two sentences for search results.', validation: (rule) => rule.max(160).warning('Search results cut off long descriptions') }),
    defineField({ name: 'shareImage', type: 'image', group: 'seo', description: 'Shown when someone shares the page. 1200 × 630 works best.' }),
  ],
  preview: { select: { title: 'title', slug: 'slug.current' }, prepare: ({ title, slug }) => ({ title, subtitle: slug === 'home' ? '/' : slug && `/${slug}` }) },
})

const siteSettings = defineType({
  name: 'siteSettings', type: 'document',
  fields: [
    defineField({ name: 'title', type: 'string', title: 'Site name', validation: (rule) => rule.required() }),
    defineField({ name: 'description', type: 'text', rows: 2, description: 'For search results of pages without a description of their own.' }),
    defineField({ name: 'navigation', type: 'array', of: [defineArrayMember({ type: 'callToAction' })] }),
    defineField({ name: 'footer', type: 'string' }),
    defineField({
      name: 'notFound', type: 'object', title: 'Page not found', description: 'Shown at an address that does not exist.',
      fields: [defineField({ name: 'heading', type: 'string' }), defineField({ name: 'text', type: 'text', rows: 2 })],
    }),
  ],
})

export const types: NamedDefinition[] = [page, siteSettings, callToAction, richText]
