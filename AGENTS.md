# Working on Iku

For people and AI agents who change Iku itself. Websites made with Iku get their own `AGENTS.md`, from `packages/iku/src/cli/agents.ts`.

| Where | What |
| --- | --- |
| `packages/iku` | The CMS, on npm as `iku-cms`. Its `README.md` is the manual for users |
| `packages/create-iku-cms` | Makes a new website. Its `template` folder is made from the two sites below: never edit it |
| `apps/demo` | The example shop: the template `store`, and the site of the browser tests |
| `apps/blank` | The small site: the template `blank` |

## Layers

In `packages/iku/src`, each layer only uses what is named here. `pnpm lint` checks it. Types may come from anywhere, as they are gone after the build.

| Layer | What | Uses |
| --- | --- | --- |
| `core` | Content, schema, database, GROQ, media, accounts. No Next.js and no React | nothing |
| `server` | One running CMS: the assistant, MCP, budgets, plugins. Also without Next.js | `core` |
| `studio` | The editor, in the browser. From the server it takes types only, and everything else through the API | `core`, `ui` |
| `ui` | shadcn/ui. Sites import these too, so files that Iku does not use itself are not unused. Keep them close to the original | nothing |
| `next` | Routes, the admin page, caching and previews in Next.js | `core`, `server`, `studio` |
| `typegen` | Types from the schema and the queries | `core` |
| `cli` | The command `iku-cms` | `core`, `server`, `typegen` |
| `plugins` | Features that a site turns on in its config | `core`, `studio` for their screens, and `next` in `site.ts`, which a site uses on its server |

- `src/index.ts` is for the browser, the server and config files. Some files in `core` need Node.js, such as `db.ts`: do not export values from those there.
- Put a feature in the lowest layer that can hold it. A rule about content belongs in `core`, so that the studio, the command line, the assistant and plugins all follow it.
- A new route goes in the list in `next/handlers.ts`, with who may use it. A new tool for the assistant goes in `server/tools.ts`, and MCP gets it from there.

**Make it a plugin** when many sites do not need it and it can do its work with types, events, routes and a place in the studio. `plugins/redirects` is the small example, `plugins/forms` the complete one, and `plugins/seo` shows how to add fields to types of a site:

- `index.ts` is read by every page, so it loads `server.ts` and `studio.tsx` with `import()`, behind `typeof window === 'undefined'`, written just like that. Next.js then leaves each out where it does not belong.
- What visitors load (`site.tsx`) imports nothing from the server or the studio.
- A new plugin needs a line in `exports` of `packages/iku/package.json`.

## Commands

You need Node.js 22 or newer and pnpm. Start with `pnpm install`.

| Command | What it does |
| --- | --- |
| `pnpm dev` | The demo, rebuilding the package while you edit it |
| `pnpm build` | The package, then the demo |
| `pnpm --filter iku-cms run build` | Only the package |
| `pnpm lint` | Mistakes, layers, semicolons, and unused files, exports and dependencies. Takes seconds |
| `pnpm typecheck` | The package and both sites. Also writes `apps/*/src/iku-types.ts`, which are in git |
| `pnpm test` | Unit tests |
| `pnpm --filter iku-cms exec vitest run tests/groq.test.ts -t 'part of a name'` | One file, or one test |
| `pnpm build && pnpm test:e2e` | Browser tests, on the production build. Once before: `pnpm --filter demo exec playwright install chromium` |
| `pnpm --filter demo exec playwright test store.spec.ts` | One file of those |
| `pnpm --filter create-iku-cms run test:real blank` | Makes, builds and visits a new site. Also with `store` |

- **Build the package first.** The sites use `packages/iku/dist`, so without a new build `pnpm typecheck` and the browser tests look at old code. The unit tests use the sources.
- **Run `test:real` for `blank` and `store` after each other,** not at the same time: both build the same `dist`.

The linter is set up in `.oxlintrc.json`, and the search for unused code in `knip.jsonc`. Is a rule mostly wrong here? Turn it off there, with the reason, instead of silencing it in many places.

## Style

- There is no formatter. Write like the code around it, and leave lines alone that you do not have to change.
- Compact TypeScript: no semicolons, single quotes, two spaces, short functions, and long lines where they read well. `ui` keeps the quotes of shadcn/ui.
- Comments are short and plain, and say why, not what. Most code needs none.
- Add a dependency only when writing it yourself would clearly be worse. Everyone who installs Iku gets it. Tools for this repository are dev dependencies.
- Plain English in everything that people read: the studio, errors, the manual and the command line. Short sentences, no jargon. An error says what to do next.

## Rules that must hold

- **Private stays private.** A field with `private: true` never reaches the public API, `fetchContent`, GROQ, search, the assistant or MCP, also not through an error or by filtering on it. A type with `publicApi: false` stays out of the public API, and one with `ai: false` away from the assistant and MCP. Documents with a dot in their id are not public. Use `withoutPrivate` and `publicOnly`, and add a case to `tests/private.test.ts` for each new way to read content.
- **What visitors send is not content.** It goes in the store of a plugin, which no query can reach.
- **Anything that visitors can call has limits:** on the size of a request, the number of requests and the work that one takes. See `countRequest`, `SMALL` and the budgets in `next/handlers.ts`, and `store.within` for plugins. GROQ that someone sends goes through `groqFor`.
- **Never trust what comes in.** Check a body with zod, and an address before you redirect to it.
- **The CSS of the studio stays in the studio.** `scripts/build.mjs` limits every selector to `.studio`, so that it cannot change the site around it.
- **The database changes only in `core/migrate.ts`, and only by adding.** It runs at every cold start, also on sites with years of content, and an older version of Iku may still be running next to it. So: `IF NOT EXISTS`, no renaming and no removing. Content types and fields never need a migration.
- **What `package.json` exports is public.** Changing or removing something there breaks sites.

## What a change often also needs

- `packages/iku/README.md`, when users notice it.
- `packages/iku/src/cli/agents.ts`, when it changes how you build a site. Keep it short: agents read all of it each time.
- `typegen`, for a new kind of field or anything that changes the result of a query.
- `apps/demo` and `apps/blank`, as these are the templates. New files outside `src` are listed in `packages/create-iku-cms/scripts/template.mjs`.
- `core/env.ts`, `apps/demo/.env.example` and "Settings" in the manual, for a new setting.
- Tests: unit tests in `packages/iku/tests`, and a browser test for what only shows in a browser.

## Safety

- Never use a live database, live storage or real email in a test. Unit tests use `testDb()` and `tempDir()` from `tests/helpers.ts`, and replace `fetch`. The browser tests have stand-ins for Claude and for email.
- Do not read or change `.env` files. Know that `pnpm cms`, `pnpm dev` and the seed script do use `apps/demo/.env`. The browser tests use the values in `apps/demo/.env.example` instead, so put each new setting there. For a new outside service, also add a check to `apps/demo/tests/e2e/safe.ts`, which stops the tests when something is still live.
- `TEST_LIBSQL_URL` runs the unit tests on a libsql-server, and **drops all tables there first**.

## Commits and pull requests

- A short title in small letters that says what it does, without a prefix such as `feat:`. For example: `limit heavy GROQ queries`.
- One subject for each pull request. Before you open it: `pnpm lint`, `pnpm build`, `pnpm typecheck` and `pnpm test`.
- This repository is public. Leave out secrets, names of clients and anything about your own computer.
