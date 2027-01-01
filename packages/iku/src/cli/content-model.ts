import type { ResolvedConfig } from '../core/config.js'
import { describeDocument } from '../server/assistant.js'

/**
 * The content model for whoever writes a folder for `content:apply`. The same list of types and fields as the assistant
 * gets, with how to write values in a file. Types with `ai: false` are in it: that option protects their content,
 * and this only shows the schema, which is in the project anyway.
 */
export function folderModel({ schema, translations, routes }: ResolvedConfig): string {
  const types = schema.documentTypes
  const translated = types.filter((t) => translations?.types.includes(t.name)).map((t) => t.name)
  const pages = Object.entries(routes).map(([type, prefix]) => `${type}: /${prefix ? `${prefix}/` : ''}<slug>`)
  const first = translations?.defaultLanguage
  const second = translations?.languages.find((l) => l.id !== first)?.id
  return `# A folder with content
Write one JSON file per document, in a folder of your choice, with images and other files next to them. Then run:
  npx iku-cms content:apply <folder> --dry-run   reports every problem, and writes nothing
  npx iku-cms content:apply <folder>             saves drafts
  npx iku-cms content:apply <folder> --publish   also puts them online
Add --json for output that a program can read. Running it again only changes what is different.

{
  "_id": "page-home",
  "_type": "page",
  "title": "Home"
}
- _id: choose it yourself and keep it, such as "page-home". Letters, digits, "-" and "_". A type with one document, such as the settings of the site, mostly has its type as _id.
- A file can also hold a list of documents: [{ … }, { … }].
- Only the fields below are allowed. "?" means optional; the others are needed before publishing, unless another field makes them irrelevant, such as "url" when the target is a page. What you leave out stays empty: nothing is filled in from initial values.
- Leave out _key, _rev and dates such as _createdAt.

# Values
- text and string: "text". number and boolean: without quotes. date: "2026-01-31"; datetime: "2026-01-31T09:00:00.000Z"
- slug: { "_type": "slug", "current": "lower-case-words" }
- reference: { "_type": "reference", "_ref": "author-robin" }, with the _id of a document in the folder or in the database
- image: { "_type": "image", "asset": "./images/bread.jpg", "alt": "What you see in the picture" }. file: { "_type": "file", "asset": "./files/menu.pdf" }. The path starts at the folder that you apply, also in a file in a subfolder. "alt" is always possible on an image; without a field for it, it is kept in the media library.
- geopoint: { "_type": "geopoint", "lat": 52.37, "lng": 4.9 }
- Objects in a list need "_type" with their name.
- Rich text, a list with "block" in it, can be Markdown: { "_markdown": "## Our bread\\n\\nBaked with **flour** and [time](/about).\\n\\n- Rye\\n- Spelt" }. It can have paragraphs, headings, lists, quotes, bold, italic, code and links, as far as the styles, lists, marks and annotations of the field allow. Links to your own site start with "/".
- To put something else in rich text, write a list: [{ "_markdown": "Before" }, { "_type": "image", "asset": "./images/bread.jpg" }, { "_markdown": "After" }]
${translated.length ? `
# Languages
These types have a document per language: ${translated.join(', ')}. Languages: ${translations!.languages.map((l) => `${l.id} (${l.title})`).join(', ')}.
- Without "language", a document is in ${first}.
- A translation is a document of its own, with "language" and, in "translationGroup", the _id of the first one: { "_id": "page-home-${second ?? 'xx'}", "_type": "${translated[0]}", "language": "${second ?? 'xx'}", "translationGroup": "page-home", … }
- It can have the same slug. Let it refer to documents in its own language.
` : ''}${pages.length ? `
# Addresses
${pages.join('\n')}${Object.values(routes).includes('') ? '\nThe slug "home" is the front page.' : ''}
` : ''}
# Document types
${types.map((t) => `${describeDocument(t)}${t.ai ? '' : '\n(Private: this type is for personal data, such as form submissions. Do not make up documents for it.)'}`).join('\n\n')}`
}
