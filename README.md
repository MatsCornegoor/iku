<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/logo/iku.svg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/iku-dark.gif">
    <img src="docs/logo/iku.gif" alt="Iku, a stack of three layers with a face, sways and blinks" width="200">
  </picture>
</p>

<h1 align="center">Iku</h1>

<p align="center">
  A small, self-hosted CMS for Next.js, made for portfolios and small sites.<br>
  Inspired by Sanity's content model, and easy to migrate from it.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="packages/iku/README.md">Manual</a> ·
  <a href="#moving-from-sanity">Moving from Sanity</a>
</p>

![The studio: the content on the left, the chat in the middle and the website on the right](docs/images/studio.png)

Iku puts an editing studio inside your own Next.js site, on `/admin`. Content lives in one SQLite or [Turso](https://turso.tech) database, so there is no separate service to host or pay for.

- **Chat with Claude** to find, write and translate content, next to your website. It makes drafts, you publish. Optional, with your own API key; without one, the studio opens with a dashboard.
- **Works from Claude Code** over MCP. It makes drafts and sends back a preview link.
- **Schemas in TypeScript** and **GROQ** queries, cached by Next.js until you publish. A new field never needs a migration.
- **Live preview:** click something on the page to edit it, and publish from the page itself.
- **Media library** with search, tags, alternative texts, and where each file is used.
- **Version history, translations, and accounts** with sign-in codes by email if you want them.
- **Yours to extend** with your own logo, structure, inputs, plugins and dashboards. shadcn/ui is included.

> Iku is an early version. It has not run in production on Turso, Vercel or Netlify yet, and the API can still change. Keep backups.

## Quick start

You need Node.js 22 or newer. This makes a website with a studio and example content:

```sh
npm create iku@latest my-site    # or: pnpm create iku my-site
```

To add Iku to a Next.js site you already have, run `npm install iku-cms` and `npx iku-cms init` there. Or try the example site from this repository:

```sh
git clone https://github.com/MatsCornegoor/iku.git && cd iku
corepack enable                                 # once, for pnpm
pnpm install
pnpm --filter iku-cms run build
pnpm --filter demo run seed                     # example content
pnpm cms user:create --email you@example.com    # prints a password
pnpm dev                                        # site on /, studio on /admin
```

Define your content, and read it:

```ts
import { defineConfig, defineField, defineType } from 'iku-cms'

const project = defineType({
  name: 'project', type: 'document',
  fields: [
    defineField({ name: 'title', type: 'string', validation: (rule) => rule.required() }),
    defineField({ name: 'slug', type: 'slug', options: { source: 'title' } }),
    defineField({ name: 'cover', type: 'image', options: { hotspot: true } }),
    defineField({ name: 'body', type: 'array', of: [{ type: 'block' }, { type: 'image' }] }),
  ],
})

export default defineConfig({ title: 'My portfolio', types: [project], routes: { project: 'work' } })
```

```tsx
const project = await fetchContent(`*[_type == "project" && slug.current == $slug][0]{
  title, body, "cover": cover.asset->url
}`, { slug })
```

The [manual](packages/iku/README.md) covers the rest: the studio, the assistant, previews, settings and deploying.

## Moving from Sanity

Iku is inspired by the content model of [Sanity](https://www.sanity.io), so most of what you know and have carries over. Your Sanity project is only read, never changed.

```sh
npx iku-cms schemas:sanity ../my-sanity-project       # copies your schemas and structure
npx sanity dataset export production backup.tar.gz
npx iku-cms import:sanity backup.tar.gz --dry-run     # only reports what does not fit
npx iku-cms import:sanity backup.tar.gz
```

Documents, drafts, ids, references, images and queries come along. Inputs made with `@sanity/ui` and image URLs need changes. Version history, comments, scheduled releases and Sanity plugins stay behind. See [the steps](packages/iku/README.md#moving-from-sanity).

## Working on Iku

This repository uses pnpm. The CMS is in [`packages/iku`](packages/iku), the starter in [`packages/create-iku`](packages/create-iku), the example site in [`apps/demo`](apps/demo), and the logos in [`docs`](docs).

| Command | What it does |
| --- | --- |
| `pnpm dev` | The demo, rebuilding the package while you edit it |
| `pnpm test`, `pnpm typecheck` | Unit tests and types |
| `pnpm build && pnpm test:e2e` | Browser tests on the production build |
| `pnpm cms doctor` | Checks the demo's settings, database and content |
| `pnpm --filter demo run seed --replace` | Puts the demo's example content back |
| `docker compose up -d` | The demo with a libsql-server. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` first |

To test on a libsql-server: `TEST_LIBSQL_URL=http://127.0.0.1:8080 pnpm --filter iku-cms run test --no-file-parallelism`. **This drops all tables there first.**

GitHub runs the types, unit tests and browser tests on every push to `main` and on pull requests. Found a security problem? [Report it privately](SECURITY.md).

## Licence

[MIT](LICENSE). Iku is an independent project, not made or endorsed by Sanity. It builds on [shadcn/ui](https://ui.shadcn.com), [Lucide](https://lucide.dev), [`groq-js`](https://github.com/sanity-io/groq-js) and [`@portabletext/editor`](https://github.com/portabletext/editor), with thanks to the makers; see the [notices](packages/iku/THIRD-PARTY-NOTICES.md).

The name comes from Iku-Turso, the sea monster of Finnish mythology that Turso is named after too.
