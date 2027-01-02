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
const keyed = <T extends object>(items: T[]) => items.map((item) => ({ ...item, _key: randomKey() }))

/** The pictures in `scripts/images`, with what is on them. */
const square = [1200, 1200], wide = [1600, 900]
const images: Record<string, { size: number[]; alt: string }> = {
  hero: { size: [2000, 1000], alt: 'A black Iku figure between a knitted hat on two notebooks, a cap, a white mug and a framed print' },
  'figure-ink': { size: square, alt: 'A black figure of three soft layers, with two slanted white eyes' },
  'figure-chalk': { size: square, alt: 'The same figure in white, with black eyes' },
  'mug-ink': { size: square, alt: 'A black mug shaped like three soft layers, with two white eyes' },
  'mug-chalk': { size: square, alt: 'The mug in white, with black eyes' },
  'notebook-cover': { size: square, alt: 'A black notebook with a white Iku on the cover and an orange elastic band' },
  'notebook-stack': { size: square, alt: 'Three notebooks on top of each other, the black one on top' },
  'tote-front': { size: square, alt: 'A white cotton bag with a large black Iku, hanging from a peg' },
  'cap-side': { size: square, alt: 'A black cap with two white eyes above the brim' },
  'beanie-front': { size: square, alt: 'A white knitted hat with two black eyes on its folded edge' },
  'poster-wall': { size: square, alt: 'A black frame against a wall, with an Iku so large that it does not fit' },
  'stickers-all': { size: square, alt: 'Five stickers: Iku in black and in grey, an orange circle with eyes, a black pill with eyes, and three small ones in a row' },
  'journal-1': { size: wide, alt: 'A pile of black, white and grey notebooks' },
  'journal-2': { size: wide, alt: 'A black and a white Iku figure, side by side' },
  'journal-3': { size: wide, alt: 'One orange Iku figure in a crowd of black ones' },
  'journal-4': { size: wide, alt: 'A black and a white mug' },
  robin: { size: [800, 800], alt: 'A white Iku figure' },
}
const image = (name: keyof typeof images) => ({ _type: 'image', asset: ref(`example-${name}`), alt: images[name].alt })

type Example = [id: string, draft: { _type: string; [field: string]: unknown }]
const product = (name: string, title: string, price: number, category: string, pictures: string[], summary: string, details: string[], more: object = {}): Example => [`product-${name}`, {
  _type: 'product', title, slug: slug(name), price, soldOut: false, summary, images: keyed(pictures.map(image)), category, details: details.map((line) => text(line)), ...more,
}]
const options = (...list: [string, string[]][]) => ({ options: keyed(list.map(([name, values]) => ({ _type: 'option', name, values }))) })

const documents: Example[] = [
  product('figure', 'Little Iku', 32, 'Desk', ['figure-ink', 'figure-chalk'], 'Three soft layers and a steady look. Stands on your desk and keeps an eye on things.', ['About as tall as a coffee cup, and heavier than it looks.', 'Does not talk, connect or update.'], { label: 'Favourite', ...options(['Colour', ['Ink', 'Chalk']]) }),
  product('mug', 'Morning Mug', 18, 'Desk', ['mug-ink', 'mug-chalk'], 'Looks awake, so you do not have to.', ['Glazed stoneware with three ridges that fit your fingers. Holds 300 ml.', 'The eyes face whoever sits across from you. Turn it around if you would rather be watched yourself.'], options(['Colour', ['Ink', 'Chalk']])),
  product('notebook', 'Plain Notebook', 14, 'Paper', ['notebook-cover', 'notebook-stack'], 'Empty pages between two firm covers. What goes in is up to you.', ['A5, 160 pages, and it opens flat.', 'The elastic band keeps loose ideas from falling out.'], options(['Pages', ['Blank', 'Dots', 'Lines']])),
  product('tote', 'Big Tote', 22, 'Wear', ['tote-front'], 'Room for a laptop, a loaf of bread and one more thing.', ['Heavy cotton, with handles that are long enough for your shoulder.', 'It folds down to almost nothing, but the face stays.']),
  product('cap', 'Lookout Cap', 26, 'Wear', ['cap-side'], 'A second pair of eyes, a little above your own.', ['Cotton, six panels, with a strap at the back. One size.', 'The eyes are embroidered, so they never close.'], { label: 'New' }),
  product('beanie', 'Nap Beanie', 24, 'Wear', ['beanie-front'], 'Warm, ribbed, and wide enough to pull over both pairs of eyes.', ['Knitted in one piece, with an edge that folds up.'], { soldOut: true }),
  product('print', 'Too Close Print', 38, 'Paper', ['poster-wall'], 'Iku came to have a look and did not stop in time.', ['Black ink on thick uncoated paper.', 'The frame in the picture is not included. The staring is.'], { label: 'Limited', ...options(['Size', ['30 × 40 cm', '50 × 70 cm']]) }),
  product('stickers', 'Sticker Set', 6.5, 'Paper', ['stickers-all'], 'Five faces for laptops, lunch boxes and other flat things.', ['One of each. They come off in one piece.']),
  ['author-robin', { _type: 'author', name: 'Robin Vale', photo: { _type: 'image', asset: ref('example-robin') }, bio: 'Writes about software that stays small.' }],
  ['category-guides', { _type: 'category', title: 'Guides', description: 'How to do something, step by step.' }],
  ['category-notes', { _type: 'category', title: 'Notes', description: 'How Iku works, and why.' }],
  ['post-hello', {
    _type: 'post', title: 'One table for every content type', slug: slug('one-table'), excerpt: 'Why a new field never needs a migration here.', featured: true, cover: image('journal-1'),
    publishedAt: '2026-12-01T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['sqlite', 'json'], seo: { _type: 'seo', title: 'JSON in SQLite, without migrations | Iku Store' },
    body: [text('Documents are stored as JSON.'), text('What gets indexed', 'h2'), text('Only the fields you query on become virtual columns.')],
  }],
  ['post-claude', {
    _type: 'post', title: 'Ask for a draft, then make it yours', slug: slug('ask-for-a-draft'), excerpt: 'Describe the page you need in the chat. You read it, change it and publish it.', featured: false, cover: image('journal-2'),
    publishedAt: '2026-11-24T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['claude'],
    body: [text('Tell the chat what you want to write about, or drop in a few photos. It makes a draft and shows it next to the conversation.'), text('You publish', 'h2'), text('Nothing goes live by itself. A draft stays a draft until someone presses Publish.')],
  }],
  ['post-pictures', {
    _type: 'post', title: 'Describe a picture once', slug: slug('describe-a-picture-once'), excerpt: 'Add the alternative text in the media library, and find the picture back by its tags.', featured: false, cover: image('journal-3'),
    publishedAt: '2026-11-12T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-notes')]), tags: ['media'],
    body: [text('Every file has a title, an alternative text, a credit and tags of its own.'), text('Where is it used?', 'h2'), text('Open a file to see every page and post it is on. A file that is still in use cannot be deleted.')],
  }],
  ['post-sanity', {
    _type: 'post', title: 'Bring your content along', slug: slug('bring-your-content-along'), excerpt: 'Coming from Sanity? Import your documents and files with one command.', featured: false, cover: image('journal-4'),
    publishedAt: '2026-10-30T09:00:00.000Z', author: ref('author-robin'), categories: keyed([ref('category-guides')]), tags: ['sanity', 'import'],
    body: [text('Iku reads an export of your dataset, with the documents and the files.'), text('Your schemas', 'h2'), text('Content types are written in much the same way, so most of them need only small changes.')],
  }],
  ['page-home', {
    _type: 'page', title: 'Home', slug: slug('home'),
    sections: [
      { _type: 'hero', _key: randomKey(), heading: 'Small things that look back', intro: 'Mugs, hats and paper, all made of three layers and two eyes. This is the example shop of Iku: look around, but nothing is for sale.', image: { ...image('hero'), hotspot: { x: 0.435, y: 0.5 } }, button: { label: 'Visit the shop', target: 'page', page: ref('page-shop') } },
      { _type: 'textStrip', _key: randomKey(), texts: ['Three layers, two eyes', 'Nothing is for sale', 'Ships to nowhere', 'No batteries, no updates', 'Free returns, obviously'] },
      { _type: 'featuredProducts', _key: randomKey(), heading: 'Good company', products: keyed(['figure', 'mug', 'cap', 'notebook', 'stickers'].map((name) => ref(`product-${name}`))), button: { label: 'See everything', target: 'page', page: ref('page-shop') } },
      { _type: 'imageWithText', _key: randomKey(), image: { ...image('journal-3'), hotspot: { x: 0.47, y: 0.45 } }, side: 'left', label: 'How we make them', text: 'All the same, one after the other. Then one came out orange. We kept it, and it has not stopped staring since.', button: { label: 'About this shop', target: 'page', page: ref('page-about') } },
      { _type: 'latestPosts', _key: randomKey(), heading: 'From the journal', count: 2 },
    ],
    seo: { _type: 'seo', title: 'Iku Store | Small things that look back', description: 'Mugs, hats and paper, all made of three layers and two eyes. Come in and have a look: they are already looking at you.', image: { ...image('hero'), hotspot: { x: 0.435, y: 0.5 } } },
  }],
  ['page-shop', { _type: 'page', title: 'Shop', slug: slug('shop'), sections: [{ _type: 'productList', _key: randomKey(), heading: 'The whole shelf' }], seo: { _type: 'seo', description: 'Eight things with a face: a little figure, a mug, notebooks, a bag, hats, a print and stickers.', image: image('figure-ink') } }],
  ['page-journal', { _type: 'page', title: 'Journal', slug: slug('blog'), sections: [{ _type: 'latestPosts', _key: randomKey(), heading: 'Journal', count: 12 }], seo: { _type: 'seo', description: 'Notes and guides about small websites, and about the CMS behind this one.', image: image('journal-3') } }],
  ['page-about', { _type: 'page', title: 'About', slug: slug('about'), sections: [{ _type: 'textSection', _key: randomKey(), body: [text('About this shop', 'h1'), text('Iku Store is the example site of Iku, a small CMS for Next.js. The products do not exist, and you cannot order them.'), { ...image('journal-2'), _key: randomKey() }, text('Everything you see is content. Change a price, add a product or move a section in the studio, and it is on the site as soon as you publish.')] }, { _type: 'imageWithText', _key: randomKey(), image: image('mug-chalk'), side: 'right', label: 'Behind the counter', text: 'There is no counter. A mug looks after the place, and it has been awake since we opened.', button: { label: 'Say something', target: 'page', page: ref('page-contact') } }] }],
  ['form-contact', {
    _type: 'form', title: 'Contact', button: 'Send', success: 'Thank you! Iku is looking at your message right now.', recipients: [],
    questions: [
      { _type: 'question', _key: 'name', label: 'Your name', type: 'name', required: true },
      { _type: 'question', _key: 'email', label: 'Email address', type: 'email', required: true, help: 'Only used to answer you.' },
      { _type: 'question', _key: 'subject', label: 'What is it about?', type: 'choice', choices: ['A product', 'The journal', 'Something else'] },
      { _type: 'question', _key: 'message', label: 'Message', type: 'long', required: true },
    ],
  }],
  ['page-contact', { _type: 'page', title: 'Contact', slug: slug('contact'), sections: [{ _type: 'contactForm', _key: randomKey(), heading: 'Say something', intro: 'Questions, ideas, or just a hello. This is an example, so nobody will answer, but you can read your message in the studio.', form: ref('form-contact') }], seo: { _type: 'seo', description: 'A question, an idea, or just a hello? Send a message and see how a form works in Iku.' } }],
  ['siteSettings', {
    _type: 'siteSettings', title: 'Iku Store', description: 'The example shop of Iku, a small CMS for Next.js. Nothing here is for sale.',
    navigation: [['Shop', 'page-shop'], ['Journal', 'page-journal'], ['About', 'page-about'], ['Contact', 'page-contact']].map(([label, id]) => ({ _type: 'callToAction', _key: randomKey(), label, target: 'page', page: ref(id) })),
    footerLinks: [['Iku on GitHub', 'https://github.com/MatsCornegoor/iku'], ['Iku on npm', 'https://www.npmjs.com/package/iku-cms']].map(([label, url]) => ({ _type: 'callToAction', _key: randomKey(), label, target: 'url', url })),
    address: 'Third shelf from the left\nOpen for as long as you look', email: 'hello@example.com',
  }],
]

async function seed({ content, media }: Cms, replace: boolean): Promise<string> {
  if (!replace && (await content.list({ perspective: 'draft', limit: 1 })).total) return 'The database already has content; nothing was added'
  for (const [name, { size: [width, height], alt }] of Object.entries(images)) {
    const file = new URL(`images/${name}.webp`, import.meta.url)
    await media.importAsset({ id: `example-${name}`, filename: `${name}.webp`, mimeType: 'image/webp', size: (await stat(file)).size, meta: { width, height , alt }, open: async () => createReadStream(file) })
  }
  const now = Date.now()
  await content.importMany(documents.map(([id, draft]) => ({ id, draft, published: draft, createdAt: now, updatedAt: now })), { replace })
  return `Added ${documents.length} example documents and ${Object.keys(images).length} images`
}

if (existsSync('.env')) process.loadEnvFile('.env')
process.env.LOG_LEVEL ??= 'warn'
const cms = await createCms(config)
console.log(await seed(cms, process.argv.includes('--replace')))
cms.db.close()
