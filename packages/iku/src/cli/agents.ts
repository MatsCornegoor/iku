/**
 * The instructions for AI agents, `AGENTS.md`, that `init` and create-iku-cms put in a project. Agents read all of it in
 * every session, so keep it short, and only name what is in that kind of project: the tests check files and commands.
 * create-iku-cms loads this file without a build, so it imports nothing.
 */
export type ProjectKind = 'blank' | 'store' | 'init'

/** `src` is where the files of Iku are: `src/` or nothing. Both templates have it. */
export function agentGuide(kind: ProjectKind, src = 'src/'): string {
  const made = kind !== 'init'
  const pick = <T>(options: Record<ProjectKind, T>) => options[kind]
  const check = made ? 'npm run typecheck' : 'npx iku-cms types && npx tsc --noEmit'
  const pages = kind === 'store' ? 'src/app/(site)/[[...slug]]' : 'src/app/[[...slug]]'
  const layout = kind === 'store' ? 'src/app/(site)/layout.tsx' : `${pages}/layout.tsx`

  return `# Working on this website

${pick({
  blank: 'A Next.js website with Iku, a CMS inside the site. The studio for editors is on `/admin`.',
  store: 'A Next.js example shop with Iku, a CMS inside the site. The studio for editors is on `/admin`. There is a cart, but no checkout.',
  init: 'This Next.js site has Iku, a CMS inside the site. The studio for editors is on `/admin`.',
})} Everything that visitors read belongs in the CMS, so that editors can change it. Code decides how it looks.

## Where things live

| Where | What |
| --- | --- |
${pick({
  blank: `| \`src/schemas.ts\` | The content types and their fields. A page is a list of sections |
| \`src/iku.config.ts\` | The name, the addresses (\`routes\`) and the languages |
| \`src/site/load.ts\` | Which document and language belong to an address |
| \`src/site/sections.tsx\`, \`src/site/content.tsx\` | How each section, rich text and a link look |
| \`${pages}\` | The header and footer (\`layout.tsx\`), every page (\`page.tsx\`) and the 404 page |
| \`src/app/globals.css\` | Colours and the look of rich text |
| \`src/studio.tsx\` | The list of content in the studio |
| \`content\` | The content, as JSON files and images. What is there now is an example |`,
  store: `| \`src/schemas/index.ts\` | The content types and their fields. A page is a list of sections |
| \`src/iku.config.ts\` | The name, the addresses (\`routes\`) and the languages |
| \`src/site/sections.tsx\`, \`src/site/content.tsx\`, \`src/site/shop.tsx\` | How sections, rich text, posts and products look |
| \`${layout}\` | The header and footer |
| \`${pages}/page.tsx\` | Which document belongs to an address, and its page |
| \`src/app/globals.css\` | Colours and the look of rich text |
| \`src/studio.tsx\`, \`src/plugins\` | The list of content in the studio, and additions to it |
| \`scripts/seed.ts\` | The example content. Only for an empty database |`,
  init: `| \`${src}iku.config.ts\` | The content types, and their addresses on the site (\`routes\`) |
| \`${src}iku.ts\` | \`fetchContent\` and \`isPreviewing\`, for server components |
| \`${src}studio.tsx\`, \`${src}plugins\` | The list of content in the studio, and additions to it |
| \`${src}app/admin\`, \`${src}app/api/cms\` | The studio and its API. Leave these where they are |`,
})}
| \`${src}iku-types.ts\` | Made from the content types${made ? '' : ' by `npx iku-cms types`'}. Never edit it |
| \`data\` | The local database and uploaded files. ${made ? 'Not in git' : 'Keep it in `.gitignore`'} |

## Way of working

1. Change the content types, then run \`${check}\`. It updates the types, and the errors show what else has to change.
2. Run \`npx iku-cms content:model\`. It lists every type and field, and explains how to write content as files.
3. Write one JSON file per document in ${kind === 'blank' ? '`content`' : 'a folder `content`'}, with its images in \`content/images\`.
4. \`npx iku-cms content:apply content --dry-run\` reports every mistake. Then use \`--publish\` instead of \`--dry-run\`.
5. \`npx iku-cms check\` tries types, links, images and every page. Fix all errors and warnings.
6. Look at every page yourself with \`npm run dev\`, wide and narrow, light and dark: \`check\` cannot see how they look.

## Recipes

${pick({
  blank: `**Add a section:** describe it in \`src/schemas.ts\` like \`columns\`, with a \`preview\`, and list it in \`sections\` of \`page\`. Add a \`case\` to \`src/site/sections.tsx\`. Does it refer to other documents? Add their path, such as \`sections.products\`, to \`expand\` in \`src/site/load.ts\`.

**Add a page type with its own address,** such as a blog: add the type \`post\` to \`src/schemas.ts\` and to \`types\` at the bottom, with a \`title\` and a \`slug\`, and \`post: 'blog'\` to \`routes\` in \`src/iku.config.ts\`. Let \`find\` in \`src/site/load.ts\` look for a \`post\` when the path starts with \`blog/\`, and show \`document._type === 'post'\` in \`${pages}/page.tsx\`. Add \`S.documentTypeListItem('post')\` to \`src/studio.tsx\`, and \`post\` to \`translations.types\` if there are languages. The overview on \`/blog\` is a normal page with a section that lists them: \`fetchContent({ type: 'post', language, order: [{ field: 'date', direction: 'desc' }], limit: 200 })\`.`,
  store: `**Add a section:** describe it in \`src/schemas/index.ts\` like \`latestPosts\`, with a \`preview\`, in \`sections\` of \`page\`. Add a \`case\` to \`src/site/sections.tsx\`. Does it refer to other documents? Add their path to \`expand\` in \`${pages}/page.tsx\`, and to the type at the top of \`src/site/sections.tsx\`.

**Add a page type with its own address:** add the type to \`src/schemas/index.ts\` and to \`types\` at the bottom, like \`post\`. Add it to \`routes\` and \`translations.types\` in \`src/iku.config.ts\`, to \`load\` and the page in \`${pages}/page.tsx\`, and to the list in \`src/studio.tsx\`.`,
  init: `**Show content on the site:** in a server component, \`const { items } = await fetchContent({ type: 'page', filter: { slug }, limit: 1 })\`, with \`fetchContent\` from \`${src}iku.ts\`. Rich text needs \`@portabletext/react\`. Export \`generateStaticParams = () => []\` from a page with a slug in its address, so that it is cached until something is published.

**Add a page type with its own address:** add the type to \`types\` in \`${src}iku.config.ts\`, with a \`title\` and a \`slug\`, and \`post: 'blog'\` to \`routes\`. Make the page at that address in the \`app\` folder. \`pathFor(config, document)\` from \`iku-cms\` gives the address of a document, for links.`,
})}

**Things without a page,** such as products with a price or people: a document type without a route, and a section with references to them or a list of all. **Facts that are in several places,** such as opening hours or a phone number: one document that those places read, with \`business\` as its type and its \`_id\`, and \`S.singleton('business')\` in \`${src}studio.tsx\`. For both, tell the studio on which page they are: \`presentationTool({ locations: { product: () => [{ title: 'Our bread', href: '/bread' }] } })\`.

**Add a field:** add it to the type, show it on the site, and put \`{...editable(document, 'field')}\` on the element, so that editors can click it in the preview. Every field can be empty: write \`{post.intro && <p>…</p>}\`.

${pick({
  blank: `**Change the look:** colours in \`src/app/globals.css\`, each with a light and a dark value. The rest is Tailwind, in \`src/site\` and \`${layout}\`. Load a font with \`next/font\` in that layout. The icon is \`src/app/icon.svg\`.

**Menu, footer, site name and 404 text:** the document \`siteSettings\`, in \`content/settings.json\`.

`,
  store: `**Change the look:** colours in \`src/app/globals.css\`. The rest is Tailwind, in \`src/site\` and \`${layout}\`. The logo is \`src/site/mark.tsx\`.

**Menu, footer and site name:** the document \`siteSettings\`.

`,
  init: '',
})}**Images:** \`{ "_type": "image", "asset": "./images/bread.jpg", "alt": "…" }\` in the content, and \`CmsImage\` from \`iku-cms/next\` on the site, with \`sizes\` for how wide it is.

${pick({
  blank: `**A second language:** add \`translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page', 'siteSettings'] }\` to \`defineConfig\`, with the language of the texts that are already there first. That one keeps its addresses, others get \`/nl/…\`, and the language menu appears by itself. Write each translation as a document of its own, settings included: \`content:model\` explains how. In \`src/studio.tsx\`, add \`S.singleton('siteSettings', 'siteSettings-nl')\`. Give \`language\` to every \`fetchContent\` that makes a list, and to dates and prices.`,
  store: `**Languages:** the list is in \`src/iku.config.ts\`. Each translation is a document of its own: \`content:model\` explains how to write one. Give \`language\` to every \`fetchContent\` that makes a list.`,
  init: `**A second language:** add \`translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['page'] }\` to \`defineConfig\`. Each translation is a document of its own: \`content:model\` explains how to write one. The first language has no prefix in \`pathFor\`, others get \`/nl/…\`: make pages for those addresses, and give \`language\` to every \`fetchContent\`. \`fetchTranslations(document)\` in \`${src}iku.ts\` helps to make a language menu.`,
})}

**Forms:** ${kind === 'store' ? 'the section \`contactForm\` shows one. To make another,' : 'add \`plugins: [forms()]\` to \`defineConfig\`, with \`forms\` from \`iku-cms/plugins/forms\`. Give a page or section a \`reference\` to the type \`form\`, add its path, such as \`sections.form\`, to \`expand\`, and show it with \`<CmsForm form={section.form} />\` from \`iku-cms/plugins/forms/site\`. Style it with \`className\` and \`classNames\`. Then'} write a document of type \`form\`, with a label and a type for each question. Ask who gets the emails (\`recipients\`), and do not invent an address. Messages are in the studio, and never in the content.

**Search engines:** ${kind === 'init' ? 'add the plugin \`seo({ types: [\'page\'] })\` from \`iku-cms/plugins/seo\` to \`plugins\`, and the few lines for \`iku.ts\`, \`generateMetadata\`, the sitemap and \`robots.txt\` from "Search engines" in the manual.' : '\`seo()\` in \`src/iku.config.ts\` is on. Add each new type with an address to its \`types\`, and let \`generateMetadata\` of its page give \`metadataFor(document)\`.'} Write a \`seo.description\` of one or two sentences for every page, and look at \`/sitemap.xml\`. Ask for the address of the site: where it runs, \`SITE_URL\` has to be set.

**Old addresses:** ${kind === 'store' ? '\`redirects()\` is on, and' : 'the plugin \`redirects()\` from \`iku-cms/plugins/redirects\`'} sends visitors on when a page moves. A page that finds nothing ends with \`return notFound(path)\`, from \`createIku\` in \`${src}iku.ts\`.

## Good to know

- Removing a file does not remove its document: also run \`npx iku-cms content:delete <id>\`. ${kind === 'init' ? 'Only do this with what you made yourself.' : 'Do this with examples that the site does not need.'}
- \`fetchContent\` gives 50 documents, or 200 at most with \`limit\`. Use \`offset\` for more.
- The type of a fetched document is \`ContentResult<'post', 'author'>\` from \`iku-cms\`, with the paths in \`expand\`, and not \`Post\` from \`${src}iku-types.ts\`.

## Ask first

- Anything that writes to a database on a server. \`content:apply\` and \`content:delete\` start with the database they use: \`file:\` is local, and \`REMOTE\` may be the live site.
- \`content:apply --replace\`: it overwrites what editors changed in the studio.
- Deleting \`data\`. Never commit \`data\` or \`.env\`.

## More

The manual is \`node_modules/iku-cms/README.md\`. Look up its sections "Content types", "Translations", "The studio", "Images", "Plugins", "Previewing drafts", "Reading content", "Settings" and "Deploying" when you need them.
`
}
