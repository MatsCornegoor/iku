/** Adds example content to an empty database. With `--replace` it also puts the examples back in a database that has content; your own documents stay. */
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { randomKey } from 'iku-cms'
import { type Cms, createCms } from 'iku-cms/server'
import config from '../src/iku.config'

const text = (content: string, style = 'normal') => ({
  _type: 'block', _key: randomKey(), style, markDefs: [], children: [{ _type: 'span', _key: randomKey(), text: content, marks: [] }],
})
const ref = (id: string) => ({ _type: 'reference', _ref: id })
const slug = (current: string) => ({ _type: 'slug', current })
const image = (name: string) => ({ _type: 'image', asset: ref(`example-${name}`) })
const keyed = <T extends object>(items: T[]) => items.map((item) => ({ ...item, _key: randomKey() }))

const images = [['gray-1', 1600, 900], ['gray-2', 1600, 900], ['gray-3', 1600, 900], ['gray-4', 1600, 900], ['portrait', 800, 800]] as const

const documents: [string, { _type: string; [field: string]: unknown }][] = [
  ['author-robin', { _type: 'author', name: 'Robin Vale', photo: image('portrait'), bio: 'Writes about software that stays small.' }],
  ['category-guides', { _type: 'category', title: 'Guides', description: 'How to do something, step by step.' }],
  ['category-notes', { _type: 'category', title: 'Notes', description: 'How Iku works, and why.' }],
  ['post-hello', {
    _type: 'post', title: 'One table for every content type', slug: slug('one-table'), excerpt: 'Why a new field never needs a migration here.', featured: true, cover: image('gray-2'),
    publishedAt: '2026-12-01T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['sqlite', 'json'],
    body: [text('Documents are stored as JSON.'), text('What gets indexed', 'h2'), text('Only the fields you query on become virtual columns.')],
  }],
  ['post-claude', {
    _type: 'post', title: 'Ask for a draft, then make it yours', slug: slug('ask-for-a-draft'), excerpt: 'Describe the page you need in the chat. You read it, change it and publish it.', featured: false, cover: image('gray-3'),
    publishedAt: '2026-11-24T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['claude'],
    body: [text('Tell the chat what you want to write about, or drop in a few photos. It makes a draft and shows it next to the conversation.'), text('You publish', 'h2'), text('Nothing goes live by itself. A draft stays a draft until someone presses Publish.')],
  }],
  ['post-pictures', {
    _type: 'post', title: 'Describe a picture once', slug: slug('describe-a-picture-once'), excerpt: 'Add the alternative text in the media library, and find the picture back by its tags.', featured: false, cover: image('gray-4'),
    publishedAt: '2026-11-12T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-notes')]), tags: ['media'],
    body: [text('Every file has a title, an alternative text, a credit and tags of its own.'), text('Where is it used?', 'h2'), text('Open a file to see every page and post it is on. A file that is still in use cannot be deleted.')],
  }],
  ['post-sanity', {
    _type: 'post', title: 'Bring your content along', slug: slug('bring-your-content-along'), excerpt: 'Coming from Sanity? Import your documents and files with one command.', featured: false, cover: image('gray-1'),
    publishedAt: '2026-10-30T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['sanity', 'import'],
    body: [text('Iku reads an export of your dataset, with the documents and the files.'), text('Your schemas', 'h2'), text('Content types are written in much the same way, so most of them need only small changes.')],
  }],
  ['page-home', {
    _type: 'page', title: 'Home', slug: slug('home'),
    sections: [
      { _type: 'hero', _key: randomKey(), heading: 'Content that travels light', intro: 'Notes and guides about small websites, and the example site of Iku. Everything you see here can be changed in the studio.', image: image('gray-1'), button: { label: 'Read the first post', target: 'page', page: ref('post-hello') } },
      { _type: 'latestPosts', _key: randomKey(), heading: 'Latest posts', count: 4 },
    ],
  }],
  ['page-about', { _type: 'page', title: 'About', slug: slug('about'), sections: [{ _type: 'textSection', _key: randomKey(), body: [text('About this site', 'h2'), text('Iku Journal is the example site of Iku, a small CMS for Next.js.'), text('Every section on this page is a block in an array.')] }] }],
  ['siteSettings', {
    _type: 'siteSettings', title: 'Iku Journal', description: 'The example site of Iku, a small CMS on SQLite.',
    navigation: [{ _type: 'callToAction', _key: randomKey(), label: 'About', target: 'page', page: ref('page-about') }],
  }],
]

async function seed({ content, media }: Cms, replace: boolean): Promise<string> {
  if (!replace && (await content.list({ perspective: 'draft', limit: 1 })).total) return 'The database already has content; nothing was added'
  for (const [name, width, height] of images) {
    const file = new URL(`images/${name}.webp`, import.meta.url)
    await media.importAsset({ id: `example-${name}`, filename: `${name}.webp`, mimeType: 'image/webp', size: (await stat(file)).size, meta: { width, height }, open: async () => createReadStream(file) })
  }
  const now = Date.now()
  await content.importMany(documents.map(([id, draft]) => ({ id, draft, published: draft, createdAt: now, updatedAt: now })), { replace })
  return `Added ${documents.length} example documents and ${images.length} images`
}

if (existsSync('.env')) process.loadEnvFile('.env')
process.env.LOG_LEVEL ??= 'warn'
const cms = await createCms(config)
console.log(await seed(cms, process.argv.includes('--replace')))
cms.db.close()
