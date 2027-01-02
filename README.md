<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/logo/iku.svg">
    <source media="(prefers-color-scheme: dark)" srcset="docs/logo/iku-dark.gif">
    <img src="docs/logo/iku.gif" alt="Iku, a stack of three layers with a face, sways and blinks" width="200">
  </picture>
</p>

<h1 align="center">Iku</h1>

<p align="center">
  A small CMS for Next.js, made for portfolios and small sites.<br>
  JSON content on Turso and S3, with an easy migration from Sanity.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="packages/iku/README.md">Manual</a> ·
  <a href="#moving-from-sanity">Moving from Sanity</a>
</p>

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/assistant-dark.webp">
    <img src="docs/images/assistant-light.webp" alt="The studio: an editor asks the assistant to make the top of the page about gifts, and the shop next to the chat shows the draft">
  </picture>
</p>

Iku puts an editing studio inside your own Next.js site, on `/admin`. There is no separate CMS to host.

- **Easy to deploy:** content goes in [Turso](https://turso.tech), files in S3 or Cloudflare R2, and the studio goes live with your site. On your own computer, a SQLite file and a folder are enough.
- **Content is JSON:** every document is JSON in one database. Describe your content in TypeScript, and add a type or field without a database migration. Read it with GROQ, and export everything whenever you like.
- **Easy migration from Sanity:** two commands bring over your schemas, content and images, and your queries stay the same. [See how](#moving-from-sanity).

- **Chat with Claude** to find, write and translate content. It makes drafts, you publish. Optional, with your own API key. Claude Code can connect too, over MCP.
- **Live preview:** click something on the page to edit it, and publish from the page itself.
- **Media library, version history, translations** are built in.
- **Yours to extend** with your own logo, structure, inputs, plugins and dashboards. shadcn/ui is included.

> Iku is an early version. Things might change along the way.

## Quick start

You need Node.js 22 or newer. This makes a website with a studio and example content:

```sh
npm create iku-cms@latest my-site    # or: pnpm create iku-cms my-site
```

It asks for a template: `blank`, a small site to build on, or `store`, an example shop. AI agents and scripts choose with `-- --template store`, and get `blank` otherwise.

Every site comes with an `AGENTS.md`, so you can open the folder with an agent such as Claude Code and say what you want to make.

To add Iku to a Next.js site you already have, run `npm install iku-cms` and `npx iku-cms init`. The [manual](packages/iku/README.md) covers the rest: the studio, the assistant, previews, settings and deploying.

## A look inside

This is the example shop, the template `store`.

**Click something on the page,** and say what should change:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/click-dark.webp">
    <img src="docs/images/click-light.webp" alt="The page of a mug in the preview. Its short description is selected, and the chat asks what should change there">
  </picture>
</p>

**Or use the form.** Visitors see your changes once you publish:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/product-dark.webp">
    <img src="docs/images/product-light.webp" alt="The form of a product, with its price, description and images, next to the list of all products">
  </picture>
</p>

**All files in one place,** to search, describe and use again:

<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/media-dark.webp">
    <img src="docs/images/media-light.webp" alt="The media library, with product photos in a grid and filters above them">
  </picture>
</p>

## Moving from Sanity

Most of what you know and have in [Sanity](https://www.sanity.io) carries over. Your Sanity project is only read, never changed. Iku is an independent project, not made or endorsed by Sanity.

```sh
npx iku-cms schemas:sanity ../my-sanity-project       # copies your schemas and structure
npx sanity dataset export production backup.tar.gz
npx iku-cms import:sanity backup.tar.gz --dry-run     # only reports what does not fit
npx iku-cms import:sanity backup.tar.gz
```

Documents, drafts, ids, references, images and queries come along. Inputs made with `@sanity/ui` and image URLs need changes. Version history, comments, scheduled releases and Sanity plugins stay behind. See [the steps](packages/iku/README.md#moving-from-sanity).

## Working on Iku

This repository uses pnpm. The CMS is in [`packages/iku`](packages/iku), the starter in [`packages/create-iku-cms`](packages/create-iku-cms), the example shop in [`apps/demo`](apps/demo), the small site in [`apps/blank`](apps/blank), and the logos in [`docs`](docs). [AGENTS.md](AGENTS.md) explains how the code is organised and what to watch out for.


| Command                                 | What it does                                                                |
| --------------------------------------- | --------------------------------------------------------------------------- |
| `pnpm dev`                              | The demo, rebuilding the package while you edit it                          |
| `pnpm test`, `pnpm typecheck`           | Unit tests and types                                                        |
| `pnpm lint`                             | Finds mistakes and unused code                                              |
| `pnpm build && pnpm test:e2e`           | Browser tests on the production build                                       |
| `pnpm --filter create-iku-cms run test:real blank` | Makes, builds and visits a new site from a template: `blank` or `store`  |
| `pnpm cms doctor`                       | Checks the demo's settings, database and content                            |
| `pnpm --filter demo run seed --replace` | Puts the demo's example content back                                        |
| `docker compose up -d`                  | The demo with a libsql-server. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` first |


To test on a libsql-server: `TEST_LIBSQL_URL=http://127.0.0.1:8080 pnpm --filter iku-cms run test --no-file-parallelism`. **This drops all tables there first.**

Found a security problem? [Report it privately](SECURITY.md).

## Licence

[MIT](LICENSE). Iku builds on [shadcn/ui](https://ui.shadcn.com), [Lucide](https://lucide.dev), [`groq-js`](https://github.com/sanity-io/groq-js) and [`@portabletext/editor`](https://github.com/portabletext/editor), with thanks to the makers; see the [notices](packages/iku/THIRD-PARTY-NOTICES.md).