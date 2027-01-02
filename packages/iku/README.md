# Iku

A small CMS for Next.js, for portfolios and small sites. The studio runs inside your own app.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/MatsCornegoor/iku/main/docs/images/assistant-dark.webp">
    <img src="https://raw.githubusercontent.com/MatsCornegoor/iku/main/docs/images/assistant-light.webp" alt="The studio: an editor asks the assistant to make the top of the page about gifts, and the shop next to the chat shows the draft">
  </picture>
</p>

- **[Easy to deploy](#deploying):** content in Turso, files in S3 or Cloudflare R2. Locally, a SQLite file and a folder are enough.
- **Content is JSON:** content types are TypeScript, so a new type or field never needs a database migration.
- **[Easy migration from Sanity](#moving-from-sanity):** schemas, content and images come along, and queries stay the same.

> Early version. The API can still change between minor releases.

## Start

Needs Next.js 16 with the App Router, React 19 and Node.js 22 or newer.

A new website, with example content. Choose `blank`, a small site to build on, or `store`, an example shop:

```sh
npm create iku-cms@latest my-site -- --template blank
```

pnpm, yarn and bun work too: start with `pnpm create iku-cms my-site`, and use `pnpm` where it says `npm` or `npx` below.

Or in a Next.js site you already have:

```sh
npm install iku-cms
npx iku-cms init                                   # adds a few small files, and `withIku` to next.config.ts
npx iku-cms user:create --email you@example.com    # prints a password
npm run dev                                         # the studio is on /admin
```

This uses a SQLite file and a media folder in `./data`; add that folder to `.gitignore`. [Settings](#settings) lists what else you can use.

| File | What it does |
| --- | --- |
| `iku.config.ts` | The content model, and [plugins](#plugins) that add a feature |
| `iku.ts` | Connects it to Next.js: `fetchContent`, `isPreviewing`, `currentUser` |
| `studio.tsx`, `plugins/index.ts` | How the studio looks and works, and your own plugins |
| `app/admin/[[...path]]/page.tsx`, `app/api/cms/[...path]/route.ts` | The studio and its API. These two addresses are fixed for now |
| `AGENTS.md`, `CLAUDE.md` | How AI agents work on the site. `CLAUDE.md` only points Claude Code to the other |

**With an AI agent,** such as Claude Code or Codex: open the folder and say what you want, for example "Make a website for my bakery, with our bread and opening hours". `AGENTS.md` tells it where things live, how to add sections and content, and how to check its work. Your own rules can go in there too. `init` adds its part to an `AGENTS.md` that you already have, and leaves your text alone.

## Content types

`iku.config.ts` lists the types, with the routes and indexed fields.

```ts
defineType({
  name: 'event', type: 'document', icon: CalendarIcon, // from lucide-react or another set, or an emoji
  fields: [
    defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'slug', type: 'slug', options: { source: 'title' } }),
    defineField({ name: 'online', type: 'boolean', initialValue: false }),
    defineField({ name: 'venue', type: 'string', hidden: ({ document }) => document.online }),
  ],
})
```

- **Field types:** string, text, number, boolean, date, datetime, url, email, slug, geopoint, image, file, reference, object, array, block (rich text), and your own named types.
- **Per field:** `validation`, `initialValue`, `hidden`, `readOnly`, `group`, `fieldset`, and `components` to replace or wrap its `input`, `field`, `item` or `preview`.
- **Who may change what:** `readOnly: ({ currentUser }) => currentUser?.role !== 'admin'` keeps editors from changing a field, or a whole type. The API checks this too, also for the assistant and MCP. Publishing counts as changing: what an admin changed in such a field waits in the draft until an admin publishes it. With `hidden`, such a rule also keeps editors from changing the field.
- **`hidden` does not keep anything secret.** It only leaves a field out of the form. Editors can read its value through the API, and once published **anyone can**, through the [public API](#the-public-api), unless the type has `publicApi: false`.
- **`private: true`** keeps a field of a document away from the site: it is not in `fetchContent`, GROQ, the public API or search, and queries cannot filter on it or find what it refers to. Editors see it in the studio. The assistant and apps over MCP cannot read, change or clear it, only know that it exists.
- **Validation** runs while typing and again on the server before publishing. Drafts may be incomplete.
- **`indexedFields`** in the config adds a virtual column and index for fields you filter or sort on.
- **`routes`** says where documents live on the site: `{ page: '', post: 'blog' }`.
- **Slugs** are unique per type once published. `options: { unique: 'language' }` allows the same slug in another language, `unique: false` allows any.

## Translations

Add the languages and the document types that need them, and each language becomes a document of its own:

```ts
defineConfig({
  // …
  translations: {
    languages: [{ id: 'nl', title: 'Nederlands' }, { id: 'en', title: 'English' }],
    types: ['page', 'post'],
  },
})
```

- **In the studio** a document gets a language menu that opens its other versions or starts a missing one as a copy. Lists show one language at a time. Reference fields only offer documents in the same language, and references in a new translation move along to versions that already exist.
- **Storage:** `language` holds the language, and `translationGroup` the id of the document that the others were made from. Each version is published by itself, and may use the same slug.
- **Existing content** gets the default language, which is the first one unless you set `defaultLanguage`. This happens once, when the site starts.
- **Addresses:** pass the whole config to `pathFor(config, document)`. The default language has no prefix, others do: `/en/blog/x`. For another scheme, set `document.productionUrl` in the studio as well.

```ts
const { items } = await fetchContent({ type: 'post', language: 'en' })
const post = await fetchContent(`*[_type == "post" && language == $language && slug.current == $slug][0]`, { language, slug })
const versions = await fetchTranslations(post) // [{ language, languageTitle, title, path }], for a menu or hreflang
```

The query for `fetchTranslations` needs `_id` in its result.

## The studio

```tsx
export default createStudio(config, {
  plugins: [
    structureTool({
      structure: (S, { currentUser }) => S.list().title('Content').items([
        S.documentTypeListItem('post').title('Posts'),
        S.listItem().title('By author').child(
          S.documentTypeList('author').child((id) => S.documentTypeList('post').references(id)),
        ),
        S.divider(),
        S.listItem().title('Statistics').child(S.component(Statistics).title('Statistics')),
        S.singleton('siteSettings'),
      ]),
      // Tabs above the form.
      defaultDocumentNode: (S, { schemaType }) =>
        schemaType === 'post' ? S.document().views([S.view.form(), S.view.component(Seo).title('SEO')]) : undefined,
    }),
    presentationTool(), mediaTool(),
  ],
  document: {
    actions: (previous, { schemaType }) => (schemaType === 'page' ? previous.filter((a) => a.action !== 'delete') : [...previous, ShareAction]),
  },
})
```

### Your own logo

Put one file in `public` and name it in `iku.config.ts`:

```ts
export default defineConfig({ title: 'My client', logo: '/logo.svg', types })
```

It replaces Iku in the sidebar, on the login page and in the browser tab, and `title` is the name in emails with a code. Any image works. An SVG is best: with `@media (prefers-color-scheme: dark)` inside it, one file can suit both light and dark mode. A wide logo with text is fine too, but a square one is easier to recognise in the browser tab.

The login page can have a background of your own, with any component:

```tsx
// app/admin/[[...path]]/page.tsx
export default adminPage(Studio, { loginBackground: <LoginBackground /> })
```

The demo has an animated one in `src/login-background.tsx`, with its colours, sizes and speed at the top of the file.

### Your own plugins

These change how the studio looks and works. For a feature with its own content or code on the server, see [Plugins](#plugins).

Keep small, project-specific plugins in a `plugins` folder next to `studio.tsx`, one file each, and list them in its `index.ts`. `npx iku-cms init` makes the folder.

```ts
// plugins/reading-time.ts
export const readingTime = definePlugin(({ field }: { field: string }) => ({
  name: 'reading-time',
  document: { badges: [({ draft }) => ({ label: `${minutes(draft[field])} min read` })] },
}))

// plugins/index.ts
export const plugins = [readingTime({ field: 'body' })]
```

`studio.tsx` adds them with `plugins: [structureTool(), …, ...plugins]`. A plugin can hold everything in this table:

`S.singleton(type, id)` is a document that exists once. The id is the same as the type unless you give another, such as `S.singleton('siteSettings', 'siteSettings-nl')` for a second language.

| Option | What it does |
| --- | --- |
| `plugins` | Bundles of everything below. Make one with `definePlugin`. |
| `tools` | Full pages in the sidebar, at `/admin/<name>`. |
| `templates` | Starting points for new documents, with or without `parameters`. |
| `document.actions` | The publish button and the menu next to it. An action is a React hook returning `{ label, onHandle, dialog, … }`. |
| `document.badges`, `document.inspectors` | Labels in the footer, and panels opened from the menu above the form. |
| `document.newDocumentOptions`, `document.productionUrl` | What can be created where, and where a document is public. |
| `form.components`, `form.fieldActions` | Wrap every `input`, `field`, `item` or `preview`, and add to the menu of each field. |
| `studio.components` | Replace or wrap `layout`, `navbar`, `toolMenu` or `logo`. |

Each list accepts an array to add to it, or a function `(previous, context) => next` to change it. Lists can be filtered with GROQ, `.filter('kind == $kind').params({ kind: 'event' })`, or as JSON, `.filter({ kind: 'event' })`.

**Settings.** Colors and, for admins, users are together on one page, `/admin/settings`, in the menu under your avatar. It needs no configuration.

**Developer mode.** "Inspect" and "Copy document ID" only appear under `next dev`. Set `IKU_DEV=1` on the server to show them in production too, for example on a staging site. Your own tools can use it: `tools: (previous, { dev }) => …`. This only hides things; what someone may do is always decided by their role.

**Studio look.** The studio uses neutral greys. To make it your own, override its CSS variables, such as `.studio { --brand: … }`. A theme for shadcn/ui works too, if you put its variables on `.studio`. The studio's CSS never affects the rest of your site.

### Your own dashboards

All components of [shadcn/ui](https://ui.shadcn.com/docs/components) are included, in the colours of the studio. Import each from its own path: `iku-cms/ui/card`, `iku-cms/ui/chart`, `iku-cms/ui/dialog` and so on. Make a page with a tool:

```tsx
'use client'
import { definePlugin, useGroq } from 'iku-cms/studio'
import { Card, CardContent, CardHeader, CardTitle } from 'iku-cms/ui/card'

function Overview() {
  const { data } = useGroq<number>('count(*[_type == "post"])')
  return <main className="p-6"><Card><CardHeader><CardTitle>Posts</CardTitle></CardHeader><CardContent>{data}</CardContent></Card></main>
}
export const overview = definePlugin({ name: 'overview', tools: [{ name: 'overview', title: 'Overview', component: Overview }] })
```

Two packages are large, so you install them only when you need them: `npm install recharts` for `iku-cms/ui/chart`, and `npm install shiki` for the colours in code, from `iku-cms/ui/highlighter` and `iku-cms/ui/use-highlighted-code`. All other components work without them, also `code-block`.

For Tailwind classes of your own, add `plugins/plugins.css` and import it in the admin page, after `iku-cms/studio.css`:

```css
@layer theme;
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" source(none);
@import "iku-cms/theme.css";
@source "./";
```

## Plugins

A plugin adds a feature to the site. One line in `iku.config.ts` turns it on, and without that line nothing of it is there:

```ts
import { redirects } from 'iku-cms/plugins/redirects'

export default defineConfig({ title: 'My site', types, routes: { page: '', post: 'blog' }, plugins: [redirects()] })
```

### Redirects

Keeps old addresses working. Let your page end with the `notFound` of your `iku.ts`, in place of the one of Next.js:

```tsx
// iku.ts: export const { fetchContent, notFound, … } = createIku(config)
if (!post) return notFound(`/blog/${slug}`) // the address of this page, decoded
```

- **By itself:** when a published page gets another slug or language and you publish it, its old address leads to the new one. That stays right when it moves again, or back.
- **By hand:** under **Redirects** in the studio, from an old path to a page or to another address, permanent (308) or temporary (307). Like all content, it counts once it is published.
- **A real page always wins.** Redirects are only looked up when there is no page, so other pages do not get slower. The answer is kept like a page, until something is published.
- **A page that is not online** gives a 404, also at its old addresses.
- **What comes after a `?`** does not count and is not passed on: `/old?a=1` goes where `/old` goes. Leave out the slash at the end of an old address; Next.js already sends `/old/` to `/old`.
- **Moving back** needs `withIku`, or a host such as Vercel. It tells browsers to ask again each time, where they would otherwise remember a permanent redirect for good.
- **Not noticed:** a page that was offline when its slug changed, and a change of `routes` in the config. Add those by hand.

### Forms

Editors build a form in the studio, and read what visitors send there. A new form is a working contact form.

```ts
import { forms } from 'iku-cms/plugins/forms'

plugins: [forms()] // in iku.config.ts
```

Give a page or a section a reference to a form, `{ name: 'form', type: 'reference', to: { type: 'form' } }`, and show it:

```tsx
import { CmsForm } from 'iku-cms/plugins/forms/site'

const { items: [page] } = await fetchContent({ type: 'page', filter: { slug }, limit: 1, expand: ['form'] }) // or form-> in GROQ
<CmsForm form={page.form} className="grid gap-6" classNames={{ input: 'border rounded p-3', error: 'text-red-700', button: 'button' }} />
```

- **Looks:** it has no styles of its own. `classNames` takes `field`, `label`, `help`, `input`, `checkbox`, `error`, `button`, `problem` and `success`, and each question has a `data-type`. It also works without JavaScript; the answer is then a plain page.
- **Kinds of answers:** short text, long text, name, email address, phone number, choice and checkbox.
- **Messages** are under **Forms → Messages**, newest first, with a dot until someone opens them. They keep the questions as they were. Nobody can change them, and deleting one is final.
- **Email is an extra.** Forms work without Resend: messages are then only in the studio. With [Resend](#accounts-and-signing-in) set up, each message also goes to the addresses in the form, and your answer goes to the visitor. Those settings turn on sign-in codes too, unless you set `twoFactor: false`. When an email fails, the message is still there and says so.
- **Privacy:** messages are not content. Queries, previews, the public API, the assistant and MCP cannot reach them, and they are not in the log. The addresses in a form are [`private`](#content-types): only editors see and change them. The assistant can make and edit forms, and then tells you to fill in **Email messages to** yourself. An `export` has the messages in it, and so do backups of your database.
- **Deleting by itself:** a form can keep messages for a number of days. After that nobody sees them, and they are deleted when the next message arrives or someone opens the list.
- **Languages:** add `form` to `translations.types` for a form per language. The texts for mistakes are in English; change them with `forms({ texts: { required: 'Vul dit in.' } })`, or a function that gets the language: `texts: (language) => (language === 'nl' ? { … } : {})`.

**Against spam:** a hidden field that only programs fill in, and at least 2 seconds between opening the page and sending. One visitor can send 5 messages per 10 minutes, and a form takes 60 per hour. The whole site emails at most 20 messages per hour and 60 per day, counted per address; the rest are only in the studio. A request can have 50 kB. The limit per visitor needs `CLIENT_IP_HEADER`, except on Vercel: see [Accounts and signing in](#accounts-and-signing-in).

**What this does not stop:** people who type spam, and programs written for your site. Those can leave out the hidden field and the time, just like a browser without JavaScript. Someone with many addresses can fill up the limit of a form, and then real visitors have to wait as well. Nothing checks whether an email address belongs to the sender.

### Search engines

A sitemap of every published page, search fields for editors with a preview, and the right tags in each page. Both templates have it on.

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/MatsCornegoor/iku/main/docs/images/search-dark.webp">
    <img src="https://raw.githubusercontent.com/MatsCornegoor/iku/main/docs/images/search-light.webp" alt="The search fields of a product, with a preview of the page in search results and when it is shared">
  </picture>
</p>

```ts
// iku.config.ts
import { seo } from 'iku-cms/plugins/seo'

plugins: [seo({ types: ['page', 'post'], settings: 'siteSettings' })]
```

```ts
// iku.ts
import { createSeo } from 'iku-cms/plugins/seo/site'

const iku = createIku(config)
export const { fetchContent, … } = iku
export const { metadataFor, sitemap, robots } = createSeo(iku)

// app/sitemap.ts
export { sitemap as default } from '@/iku'

// app/robots.ts
export { robots as default } from '@/iku'

// In each page
export const generateMetadata = async ({ params }) => metadataFor(await load(params)) // your own function that finds the document
```

**Set `SITE_URL` where the site runs,** such as `https://example.com`. Set it for the build too if that makes pages, as these keep the address they were made with. Without it, `/sitemap.xml` is a 404 and pages have no canonical address, no links to their translations and no image for sharing. The log says so, and the rest works. Iku does not guess the address from a request, because visitors can make that up. Only `next dev` uses `http://localhost`.

- **`types`** get a field `seo` with a title, a description, an image and **Keep out of search engines**, under **Search and sharing**. All are optional. In GROQ and types they are `seo.title`, `seo.description`, `seo.image` and `seo.noIndex`.
- **While they are empty,** a page uses its own `title` (or `name`, `heading`) with the name of the site behind it, its `description` (or `excerpt`, `summary`, `intro`, `subtitle`) and its first image field. Choose others with `types: [{ name: 'event', description: 'teaser', image: 'photo' }]`. A [`private`](#content-types) field is never used.
- **`settings`** is the type of the document with the name of the site, in `title`, and a `description` for pages without one. Otherwise the name is the `title` of the config.
- **The preview** above the fields shows the page in search results and when it is shared, while you type. It follows the same rules as the site.
- **The image** is 1200 × 630, with the crop and focal point of the editor. Next.js makes it, so `SITE_URL` has to be reachable from the server itself; otherwise the whole image is used.
- **In the sitemap:** published documents of all types in [`routes`](#content-types), also those that are not in `types`, with their last change and [translations](#translations). Not in it: drafts, pages that are kept out, types with `publicApi: false`, and documents with a dot in their id. It changes as soon as something is published.
- **Pages without a document,** such as `/search`: `export default async () => [...await sitemap(), { url: 'https://example.com/search' }]`. `metadataFor` gives an object that you can change in the same way.
- **Large sites:** `/sitemap.xml` has the first 10,000 pages. `robots.txt` lists the next parts by itself, so keep `app/robots.ts`.
- **Addresses** come from `pathFor`. If your site has another scheme, make these yourself.

### Making one

`definePlugin` from `iku-cms` makes a plugin for `iku.config.ts`. Each part is optional, except the name:

```ts
// plugins/votes/index.ts
import { definePlugin } from 'iku-cms'

export const votes = definePlugin(({ max }: { max: number }) => ({
  name: 'votes',
  types: [{ name: 'poll', type: 'document', fields: [{ name: 'question', type: 'string' }] }],
  adjust: { page: (type) => ({ ...type, fields: [...type.fields, { name: 'poll', type: 'reference', to: { type: 'poll' } }] }) },
  server: async () => (typeof window === 'undefined' ? (await import('./server')).server(max) : {}),
  studio: () => (typeof window === 'undefined' ? {} : import('./studio')),
}))

// plugins/votes/server.ts
import type { PluginServer } from 'iku-cms'

export const server = (max: number): PluginServer => ({
  events: { beforePublish: ({ type, document }) => { if (type === 'poll' && !document.question?.endsWith('?')) return 'End with a question mark' } },
  routes: [{ method: 'POST', path: 'vote/*', access: 'public', handler: async ({ request, params: [poll], visitor = 'all', store }) => {
    if (!await store.within(visitor, max, 60_000)) return new Response('Try again in a minute', { status: 429 })
    await store.add({ poll, yes: (await request.json()).yes === true })
  } }],
})
```

| Part | What it does |
| --- | --- |
| `types` | Document types and others. A function gets `{ types, routes }` of the site. |
| `adjust` | Changes a type that exists, such as a field more. |
| `server`: `events` | `beforePublish` can return a text, which stops it and is shown to the editor. `afterPublish` runs when it is online; an error there is only logged. `notFound` can send visitors elsewhere. The first two run for the studio, the command line and imports alike. |
| `server`: `routes` | At `/api/cms/plugins/<name>/<path>`. `access` is `public`, `editor` or `admin`. Public ones take 10 kB, unless `maxBytes` says otherwise. Call `clearCache()` after changing something public. |
| `store`, `sendMail` | Events and routes get these too. `store` is for what is not content, such as votes or messages: only the plugin can read it. It can also count, for a limit. `sendMail` is `null` without Resend. |
| `studio` | The default export of that file: everything in [the table above](#your-own-plugins), made with `definePlugin` from `iku-cms/studio` and called, as in `studio.tsx`. |

- **Two files, two conditions.** The server, your pages and the studio all read `iku.config.ts`. With `typeof window`, written just like this, Next.js leaves the screens out of your pages and the server code out of the browser.
- **Mistakes** have the name of the plugin. Two with one name, or with the same type, are refused.
- **A plugin can do everything that your own code can.** Only use those you trust.

## The assistant

The first screen of the studio, **Assistant**, is a chat with [Claude](https://claude.com), built with the [AI SDK](https://ai-sdk.dev), and can have the [website next to it](#previewing-drafts). Set `ANTHROPIC_API_KEY` to connect it. Without a key it is a **Dashboard**, with what is not published yet and what was edited last. The assistant knows your content types, and can find, write, improve and translate documents.

- **It only makes drafts.** To publish, it shows a button that an editor presses. It cannot delete anything or manage users.
- **Files:** editors can drop photos, folders and zips on the chat. They go to the media library, and Claude gets a small version of the first 24 pictures.
- **Keep personal data away from it** with `ai: false` on a document type, for example for customers. The assistant then cannot find, read or change those documents, also not through a reference. One exception: a `preview` that shows a field of such a document still shows it.
- **Fields with [`private: true`](#content-types)** it cannot read or change, in any way. A translation that it starts has the same value in them, without showing it.
- **Earlier versions stay.** Each of its changes starts a new version in the history. With `history: false` it can make documents, but not change them.
- **What leaves your site:** the conversation, a description of your content types, the page that is open next to it, and the documents it reads to answer, drafts included, go to Anthropic. Editors decide what they ask, so do not connect it if drafts may not leave your own servers.
- **Costs** go to the Anthropic account of the key. Every editor can use the chat and there is no limit in Iku, so set a spending limit there. The log has the number of tokens of each answer.
- **The model** is Claude Opus 5.6, and `IKU_AI_MODEL` sets another one. Opus 5.6 needs an Anthropic account that keeps data for 30 days; use `claude-opus-5-5` if yours keeps nothing. If a safety check declines a question, another Claude model may answer it.
- **The conversation** is kept in the browser tab, and is gone after signing out.
- **Long answers** need a host that lets a function run long enough: see `maxDuration` in the `route.ts` of the API.

To do without this screen, filter it out: `tools: (tools) => tools.filter((tool) => tool.name !== 'assistant')`.

## Working from Claude Code

Apps that speak [MCP](https://modelcontextprotocol.io) can work on the content too, with the same tools as the assistant. This needs no `ANTHROPIC_API_KEY`. Make a key under **Settings → Claude Code and other apps**. The studio then shows the command to run:

```sh
claude mcp add --transport http my-site https://example.com/api/cms/mcp --header "Authorization: Bearer iku_…"
```

- **Drafts only.** It can make documents and change them, but not publish, delete, or upload files. Each result comes with a preview link. It opens the page on your website with the draft in it, for people who can sign in to the studio.
- **A key is personal.** Changes are in the history under your name. A key does not open anything but MCP, and stops working when you remove it, or when your password is changed or your account removed.
- **Types with `ai: false`** do not exist here either, and `private` fields cannot be read or changed.
- Apps that can only sign in with OAuth, such as Claude on the web, cannot connect yet.

## Filling a site from a folder

For a new site, write the content as files and let one command save it. It is made for AI agents: it needs no key and no running site, and every error says how to fix it.

```sh
npx iku-cms content:model                     # the document types and fields, and how to write them
npx iku-cms content:apply content --dry-run   # only reports
npx iku-cms content:apply content             # saves drafts; add --publish to put them online
```

```json
{
  "_id": "page-home",
  "_type": "page",
  "title": "Bakery Zon",
  "slug": { "_type": "slug", "current": "home" },
  "cover": { "_type": "image", "asset": "./images/bread.jpg", "alt": "A loaf of sourdough bread" },
  "body": { "_markdown": "## Our bread\n\nBaked with **flour** and [time](/about)." }
}
```

- **One `.json` file per document,** or a list of them, in any folder structure. Paths of images and files start at the folder that you apply, and cannot leave it.
- **Rich text** can be Markdown. To mix it with images, write a list: `[{ "_markdown": "…" }, { "_type": "image", … }]`.
- **Languages** are documents of their own, with `"language": "nl"` and the `_id` of the first one in `translationGroup`.
- **All or nothing:** everything is checked first, and one error stops it. With `--publish`, documents that refer to each other go online together.
- **Run it again** to save only what is different. A document that someone changed in the studio since is left alone and reported; `--replace` overwrites it, and the history keeps the earlier version. What you remove from the folder stays on the site, until you delete it in the studio or with `npx iku-cms content:delete <id>`.
- **It writes to the database in `LIBSQL_URL`,** and says so first. Like other imports, it also fills in `readOnly` fields. `--json` gives output for programs.

Scripts can do the same with `applyContent(cms, folder, { publish, replace, dryRun })` from `iku-cms/server`.

## Checking the site

One command says whether the site is right, and how to fix what is not. It is made for AI agents as well: run it after every change.

```sh
npx iku-cms check                               # starts the site itself, and stops it afterwards
npx iku-cms check --url http://localhost:3000   # uses a site that is running
npx iku-cms check --skip-pages                  # without the pages: takes a second
```

- **What it checks:** settings, database, storage and content; the files that Iku needs; queries, `iku-types.ts` and TypeScript; whether every published document has an address of its own, and links in the content lead somewhere. Then it opens the page of every published document, and tries the links and images on it.
- **It only reads.** The database, the files and your code stay as they are. The site that it starts gets a temporary copy of the content, without accounts, and only `.next` changes. If `next dev` is already running in the project, it uses that one.
- **Only the site itself** gets requests, and only `GET` and `HEAD`. A site that is not on this computer gets two at a time, with pauses. `--max 100` is how many pages it opens; what was skipped is in the output.
- **It ends with 1** when there are errors, and with 0 when all is well or there are only warnings. `--json` gives output for programs.
- **What it cannot see:** how pages look, what only goes wrong in the browser, links to other sites, and whether `next build` works.

## Version history

**History** in the menu above a document (•••) shows its versions: who changed or published it, and when. Click a version to see it in the form, with the fields that differ from now, and restore it. Restoring changes the draft, so what is live stays until you publish.

What one person changes within ten minutes is one version. The last 50 versions of each document are kept; change that with `history: { versions: 200 }` in `defineConfig`, or turn it off with `history: false`. Deleting a document deletes its history too.

## Accounts and signing in

Admins manage users under Settings. Editors can change and publish all content.

**Sign-in codes.** Set `RESEND_API_KEY` and `EMAIL_FROM` from [Resend](https://resend.com), and everyone who signs in also enters a code that is sent to their email address. It applies to all accounts, and there is nothing to set up in the studio. To decide for yourself, put `twoFactor: true` or `twoFactor: false` in `defineConfig`; use `false` if you have those settings for something else.

If email stops working, nobody can sign in: a password alone is never enough. Set `twoFactor: false` until it works again. People who are already signed in stay so, for up to 14 days.

**Too many attempts:** after 10 wrong passwords an account is blocked for 15 minutes, except in browsers that signed in to it before. Set `CLIENT_IP_HEADER` to the header in which your host puts the visitor's address, and only the one who guesses is blocked. It also limits how much one visitor can ask of the public API. On Vercel this works by itself. Elsewhere, only set it if your host always sends that header, because otherwise visitors can make one up.

## Editing with several people

Everyone who has a document open is shown at the top, with a line above the form when someone is editing. Changes by others appear by themselves while you have nothing unsaved. When two people do change the same version, the second to save chooses which one to keep.

An open document checks this **once a minute**, and right away when you open it, start editing or return to its tab. Hidden tabs, and tabs not touched for five minutes, do not check. Each check is one function call on a serverless host: at most about 60 per hour for each person who is editing. Change it with `createStudio(config, { presence: { seconds: 30 } })`, or turn it off with `presence: false`.

The studio combines calls where it can. A save, the refreshed lists and the check for other editors travel together, so a pause in typing costs one call, and no separate checks are needed while someone types.

## The media library

`mediaTool()` gives the library its own place in the sidebar. The same library opens when you press **Select** in an image or file field.

- **Find** files by name, text or tag. Filter by type, shape, whether they are in use, and images without alternative text.
- **Describe** a file with an alternative text, title, tags, description and credit. An image field with an `alt` field starts with the alternative text of the library.
- **Several at once:** select files with the checkbox in their corner, and hold Shift to select everything in between. Then tag or delete them together.
- **Nothing breaks by accident.** You see which documents use a file, and a file that is in use cannot be deleted.

In GROQ: `image.asset->{ url, altText, title, description, creditLine, tags }`.

## Images

With `options: { hotspot: true }`, an image field has a button to **crop** it and to choose its **focal point**: the part that stays visible in every shape. Both are stored with the document, the way Sanity does it, so the same file can look different elsewhere. The file itself never changes.

`CmsImage` shows the result on your site. It builds on `next/image`, which makes a version that fits the screen:

```tsx
import { CmsImage } from 'iku-cms/next'

const post = await fetchContent(`*[_type == "post" && slug.current == $slug][0]{ title, cover { ..., asset-> } }`, { slug })

// In its own shape, as wide as its container
<CmsImage image={post.cover} sizes="(min-width: 800px) 50vw, 100vw" />
// Or filling a frame of any shape, around the focal point
<div className="relative aspect-video"><CmsImage image={post.cover} fill sizes="100vw" loading="eager" /></div>
```

- **`sizes`** is how wide the image is on the page. When a crop enlarges the image, more pixels are asked for by themselves.
- **Loading:** images load when they come near the screen. Use `loading="eager"` for one at the top of the page, and add `preload` for the most important one. Other props go to `next/image`.
- **Alternative text** comes from the `alt` field of the image, or else from the library. `alt` replaces it.
- **SVG, GIF, ICO, HEIC and TIFF** files are not resized, but are cropped. Older files without a known width and height are shown whole.
- **Cropping hides nothing.** The browser gets the whole image and shows a part of it. An address that you use elsewhere, such as in an Open Graph image, is not cropped either.

For your own markup or an image service, `imageCrop` does the calculation. It gives the rectangle in pixels of the original, and the focal point within it from 0 to 1, or nothing when the size is not known:

```ts
import { imageCrop } from 'iku-cms'

imageCrop(post.cover)         // { left: 750, top: 200, width: 1500, height: 1400, focus: { x: 0.5, y: 0.3 } }
imageCrop(post.cover, 16 / 9) // the largest part in that shape, as close around the focal point as the crop allows
```

**Which images Next.js may resize.** `withIku` allows the address in `S3_PUBLIC_URL`, and nothing else from outside. That setting has to be there **during the build**. `CmsImage` shows the original when it was not, or when the address is private, such as `localhost`. For Docker, give it as `--build-arg S3_PUBLIC_URL=…`; Docker Compose does that with the value in `.env`.

On your own server, resized images are kept in `.next/cache/images`. Next.js removes the ones that were not used for the longest time when they take up half of the disk space that was free at the start. Set `images: { maximumDiskCacheSize: 500_000_000 }` in your Next.js config for a lower limit, in bytes.

## Previewing drafts

With `presentationTool()` in `studio.tsx`, the site opens next to the chat, with drafts in it, when the assistant changes something that has a page. You can also open it from a document's "⋯" menu, with **Edit with the assistant**.

- Click something in the page and say what should change. The assistant knows which page is open and what you clicked.
- Click a document that the assistant mentions to see its page. One without a page, such as an author, opens its form. The conversation is still there when you come back.
- Hold Alt to follow a link instead, or turn **Select** off.

"Open preview" in a document's menu shows the page by itself, in a separate tab. A small bar at the bottom says whether it is online, and has **Edit** and **Publish**. It is about the document that the page marks with `data-cms-main`, or else the one the preview was opened for. `<VisualEditing bar={false} />` leaves it out.

**Without the assistant,** the form of the document is next to the page. Drafts appear about a second after typing, and clicking content opens its field. If you leave out its tool, the website gets its own place in the sidebar.

Render `<VisualEditing />` from `iku-cms/next` in your layout when `await isPreviewing()` is true. To make an element clickable, spread `editable` on it. It adds nothing to published pages:

```tsx
<h1 {...editable(post, 'title')}>{post.title}</h1>
<section {...editable(page, 'sections', { _key: section._key })}>
```

For documents without a page of their own, tell the tool where they appear: `presentationTool({ locations: { author: (doc) => [{ title: 'Blog', href: '/blog' }] } })`. The website then opens on that page.

## How pages are generated

Pages use Next.js incremental static regeneration (ISR). A page is built on its first visit and then served from the static cache (`x-nextjs-cache: HIT`). Publishing, unpublishing or deleting clears that cache at once, so the next visitor gets the new page, without a new build or deploy. Changing the texts of a file does so too. Saving a draft does not. Editors in preview skip the cache and always see live drafts.

This needs `generateStaticParams` in the page, also when it returns an empty list. `next dev` caches nothing: it always shows what is in the database. Commands that import content cannot clear the cache of a site in production: publish something in the studio afterwards, or build the site again.

With more than one app instance, each keeps its own page cache; set up a shared Next.js `cacheHandler` in that case.

## Reading content

In server components, use `fetchContent` from your `iku.ts`. It takes a GROQ query, and shows live drafts to editors who are previewing:

```ts
const post = await fetchContent(`*[_type == "post" && slug.current == $slug][0]{
  title, author->{ name }, "cover": cover.asset->url
}`, { slug })
```

`client.fetch(query, params)` does the same but always gives published content. Both are cached until something is published.

- GROQ runs on `groq-js`, an open-source evaluator. The database first selects documents by `_type`, `_id` and `slug.current`; the rest happens in memory. **Always filter on `_type`**: a bare `*[…]` loads all content.
- `now()` in a cached query keeps the time at which it was cached.
- For large collections, the JSON form runs entirely in the database: `fetchContent({ type, filter, order, limit, offset, expand })`. `order` is a list, such as `[{ field: 'publishedAt', direction: 'desc' }]`. It gives 50 documents, and 200 at most with `limit`; `total` says how many there are. The type of a result is `ContentResult<'post', 'author'>` from `iku-cms`, with the paths in `expand`.

### Types

```sh
npx iku-cms types    # writes iku-types.ts next to iku.config.ts
```

Results then have the right type, without anything else to import: `post.titel` is an error in your editor and in `tsc`. The command also checks the queries themselves, and gives the file and line of fields and types that do not exist. Run it again after changing content types or queries. Without the file, every result is `any`.

- **Which queries:** those in `defineQuery('…')`, and texts written directly in `fetchContent(…)` or `client.fetch(…)`. They may contain `${constants}`, also from other files. Queries in `` groq`…` `` are checked too, but their results stay `any`, because TypeScript does not see the exact text. Use `defineQuery` instead.
- **`fetchContent({ type, expand })`** is typed by `type`, with documents in the places that `expand` names. When either is not written out, such as `type: someVariable`, the result has any fields. Field names in `filter`, `order` and `expand` are not checked.
- **Your own fields can always be missing,** also with `required()`: previews show unfinished drafts, and older documents may be from before a rule. So write `post.title ?? ''`. In GROQ results they are `null`, in the JSON form `undefined`.
- **A followed reference can be `null`,** and so can each item of a list of them. `list` options become a choice of those values.
- **Types by name:** `import type { Post, PostQueryResult } from './iku-types'`, the second for `const postQuery = defineQuery(…)`.
- **Commit the file,** so that a fresh copy of the project and your editor have the types at once. Let CI run `npx iku-cms types --check`. It writes nothing, and ends with 2 when the file is out of date, or 1 when a query has a mistake. To never forget it: `"typecheck": "iku-cms types && tsc --noEmit"`.

### The public API

From elsewhere, use the public read-only API:

```
GET /api/cms/content/post?filter={"featured":true}&order=-publishedAt&limit=10&expand=author
GET /api/cms/content/post/my-slug
GET /api/cms/content/post?search=small+sites
```

`search` finds documents with all the words, or parts of them, in any field. Capitals and accents make no difference. Matches in the title come first, unless you give an `order`. It also works in `fetchContent({ type, search })`.

Filter operators: `eq ne gt gte lt lte in contains match defined`.

`expand` puts referenced documents in place of references. Here, a path can have 6 parts, such as `sections.button.page`, and one answer can follow 5,000 references and add 5 million characters. Asking for more gives a `400`. `fetchContent` has no such limits, so do not pass it an `expand` from the address of a page.

Every document type is readable here once published, with all its fields, `hidden` ones too; set `publicApi: false` on a type to keep it out. **Do this for anything personal, such as customers.** Messages from [forms](#forms) are never in it. Documents with a dot in their id are never public: not here, and not through `fetchContent`, unless you pass `publicOnly: false` to its JSON form.

## Moving from Sanity

Your Sanity project is only read, never changed. `studio.tsx`, the schemas and the queries have a familiar shape, so most knowledge and many snippets carry over. Iku is an independent project, not made or endorsed by Sanity.

```sh
npx iku-cms schemas:sanity ../my-sanity-project      # in your Next.js project
npx sanity dataset export production backup.tar.gz
npx iku-cms import:sanity backup.tar.gz --dry-run   # only reports
npx iku-cms import:sanity backup.tar.gz
```

Or read a dataset directly with `--project <id> --dataset production`. Set `SANITY_TOKEN` to include drafts, private documents and original images; without it, Sanity only gives compressed copies of images.

1. **Schemas:** the first command copies them to `schemas`, changes the imports, swaps `@sanity/icons` for Lucide, and adds a config and the studio. Files that already exist are left alone. It lists the file and line of everything without a counterpart here, such as inputs made with `@sanity/ui`. The definitions and most validation rules stay the same.
2. **Structure:** the builder is the same, GROQ filters included.
3. **Content:** run the import. Ids, dates, drafts, references and files are kept. The report lists types and fields missing from your schema, and content that fails validation.
4. **Website queries:** import `defineQuery` or `groq` from `iku-cms`, and `client` from your `iku.ts`. The queries stay the same. Instead of `@sanity/image-url`, use [`CmsImage`](#images), which follows the crop and focal point you already have. There are no addresses that resize or crop an image, such as `?w=800`.

Running it again adds what is new and leaves existing documents alone, so your edits are safe. Use `--replace` to overwrite them, and `--types` or `--skip-types` to choose.

- **Translations:** if you used the document internationalization plugin, set `translations` before importing: the links between versions are kept.
- **Images:** alternative texts, titles, descriptions and credits come along, but not the tags and folders of `sanity-plugin-media`.
- **Types:** run `npx iku-cms types` instead of `sanity typegen`; see [Types](#types). A file that `sanity typegen` made also keeps working, with `declare module "@sanity/client"` changed to `declare module "iku-cms"`. A query in both gets its type from Iku.

Not carried over: version history, comments, scheduled releases, Sanity plugins, and inputs built with `@sanity/ui`.

## Command line

`npx iku-cms` lists all commands. The most used:

| Command | What it does |
| --- | --- |
| `doctor` | Checks settings, database, storage, broken references, and published content against the schema |
| `check` | Everything that `doctor` does, and [project files, types, queries, routes and every public page](#checking-the-site) |
| `types` | Makes [TypeScript types](#types) for content and queries, and reports mistakes in queries |
| `user:create`, `export`, `import` | Accounts, and moving everything to another database |
| `content:model`, `content:apply`, `content:delete` | [Filling a site from a folder](#filling-a-site-from-a-folder) |
| `schemas:sanity`, `import:sanity` | See above |

In production, published pages stay cached until something is published in the studio. The command line cannot clear that cache: publish any document, or build the site again. `next dev` always shows what is in the database.

## Settings

```sh
# --- Database ---
# Turso: libsql://<db>-<org>.turso.io    libsql-server: http://libsql-server:8080    File: file:./data/cms.db
LIBSQL_URL=file:./data/cms.db
LIBSQL_AUTH_TOKEN=

# --- File storage: Cloudflare R2, AWS S3 or any S3-compatible server ---
# Leave empty to keep files in MEDIA_DIR and serve them from the app. Serverless hosts need S3.
S3_ENDPOINT=
S3_REGION=auto
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
# Public address of the bucket, for example https://media.example.com
S3_PUBLIC_URL=
# Only if browsers reach the S3 server at another address than the app does
S3_PUBLIC_ENDPOINT=
S3_FORCE_PATH_STYLE=false
MEDIA_DIR=./data/media

# --- App ---
# Public address of the site, such as https://example.com. Used for the sitemap, the upload CORS rule and the same-origin check behind a proxy.
# Without it, that check believes the X-Forwarded-Host header.
SITE_URL=
# Header with the visitor's address, for example x-forwarded-for. See "Accounts and signing in".
CLIENT_IP_HEADER=
# With both of these, everyone needs a code from an email to sign in, and forms can send email. The sender's domain must be verified at Resend.
RESEND_API_KEY=
EMAIL_FROM="My site <studio@example.com>"
# Connects the assistant in the studio to Claude. Make a key at https://platform.claude.com/settings/keys
ANTHROPIC_API_KEY=
IKU_AI_MODEL=claude-opus-5-6
# Creates the first admin when there are no accounts yet
ADMIN_EMAIL=
ADMIN_PASSWORD=
# debug logs every SQL statement with its duration
LOG_LEVEL=info
```

- `LOG_LEVEL=debug` never logs text values, only their length.
- Every API response has an `x-request-id`; the same id is in the error message and the log line.

## Deploying

**Vercel or Netlify:** set `LIBSQL_URL`, `LIBSQL_AUTH_TOKEN`, `SITE_URL` and the `S3_*` settings. Local media storage does not work on serverless hosts.

**A server or Docker:** keep the database file and media folder on a disk that survives restarts, and put a proxy with HTTPS in front.

**S3 or R2:** after setting `S3_*` and `SITE_URL`, run `npx iku-cms storage:setup` so browsers may upload. The bucket must be publicly readable: connect a domain on R2, or pass `--public` elsewhere.

**`withIku`** in `next.config.ts` keeps other sites from showing yours in a frame, keeps "not found" pages from filling the disk, and lets `next/image` [resize your files](#images). `init` adds it. Your own headers, `images` settings and `cacheHandler` stay.

```ts
import { withIku } from 'iku-cms/config'

export default withIku({ /* your Next.js config */ })
```

## Client handover

1. **Start:** create a Turso organization and R2 bucket for the client, then run
   `TURSO_API_TOKEN=… TURSO_ORG=client-acme npx iku-cms provision acme`. It prints the two `LIBSQL_*` settings.
2. **Transfer:** invite the client to both accounts, make them owner, and attach their billing. Nothing changes in the app.
3. **Leaving the cloud:** run `npx iku-cms export my-export --with-media`, point `LIBSQL_URL` at the new empty database, run `npx iku-cms import my-export`, copy the files to the new storage, and run `npx iku-cms media:rebase`. Import before the app first starts, since the app creates its own tables.

An export contains password hashes, and messages from forms. Keep it private.

## Licence

MIT. The studio includes components from [shadcn/ui](https://github.com/shadcn-ui/ui), MIT too; see `THIRD-PARTY-NOTICES.md`.
