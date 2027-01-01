/** `iku-cms check`: one command that says whether a site is right, and how to fix what is not. It only reads. */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import type { ResolvedConfig } from '../../core/config.js'
import type { DocumentRecord, Json } from '../../core/content-store.js'
import { type Env, readEnv } from '../../core/env.js'
import { getAt, type Path } from '../../core/paths.js'
import { type ContentCms, describeTarget, openForReading, targetOf } from '../content/target.js'
import { brokenReferences, checkSettings, invalidDocuments, readDocuments } from '../doctor.js'
import { findConfig, loadConfig } from '../load-config.js'
import { projectRoot, writeTypes } from '../types.js'
import { checkPages, isLocal, type PagesResult } from './pages.js'
import { messageOf, plural, type Problem } from './problem.js'
import { checkFiles, checkTypeScript } from './project.js'
import { checkMedia, checkRoutes, placeOf, readablePath, type Routes, weakToDrafts } from './routes.js'
import { type RunningSite, StartError, startSite } from './run-site.js'

export interface CheckOptions { config?: string; /** Where `types` writes its file. */ out?: string; url?: string; skipPages?: boolean; max?: number; json?: boolean; env?: NodeJS.ProcessEnv }

const DATABASE_MS = 20_000
const SHOWN = 30
/** What only matters for what visitors see. Everything else that does not fit the content types is a warning. */
const SEEN = /no longer exists|is not published yet/

const refersTo = (document: Json, path: Path) => {
  const value = getAt(document, path) as { _ref?: string; asset?: { _ref?: string } } | undefined
  const id = value?._ref ?? value?.asset?._ref
  return id ? `: "${id}"` : ''
}

async function checkContent(cms: ContentCms & { env: Env }, root: string): Promise<{ problems: Problem[]; tips: string[]; documents: DocumentRecord[]; files: number; missing: string[]; skipped: string[] }> {
  const { config } = cms
  const problems: Problem[] = []
  const tips: string[] = []
  const documents: DocumentRecord[] = []
  const skipped: string[] = []
  let storage = true
  for await (const { level, message, fix } of checkSettings(cms, { root, readOnly: true })) {
    if (level === 'ok') continue
    if (message.startsWith('Storage')) storage = false
    // A person has to make the first account, with their own address.
    if (message.startsWith('Accounts')) { if (!cms.env.ADMIN_EMAIL) tips.push(`Nobody can sign in to the studio yet. Make an account: ${fix}`) } else problems.push({ level: level === 'fail' ? 'error' : 'warning', check: 'setup', message, fix })
  }
  for (const r of await brokenReferences(cms)) if (!r.published) problems.push({ level: 'warning', check: 'setup', where: `${r.source} (draft)  ${r.path}`, message: `This refers to "${r.target}", which does not exist`, fix: 'Choose another document, or remove the reference' })
  for await (const items of readDocuments(cms, 'draft')) {
    documents.push(...items)
    for (const { item, errors } of await invalidDocuments(cms, items.filter((d) => d.published))) {
      for (const { path, message } of errors) {
        // Reported with the routes.
        if (path[0] === 'slug' && path.length === 1 && message === 'Required' && config.routes[item.type] !== undefined) continue
        const seen = SEEN.test(message)
        problems.push({
          level: seen ? 'error' : 'warning', check: 'setup', where: placeOf(item, readablePath(item.published!, path)), message: seen ? `${message}${refersTo(item.published!, path)}` : `This published content does not fit the content types: ${message}`,
          fix: seen ? 'Publish what it refers to, or choose something else' : path.length ? 'Change the content in the studio, or the field in the schema' : `Add the type "${item.type}" to the schema, or delete the document`,
        })
      }
    }
  }
  const media = storage ? await checkMedia(cms) : { problems: [], files: 0, skipped: 0, missing: [] }
  if (media.skipped) skipped.push(`${media.skipped} files in the storage`)
  return { problems: [...problems, ...media.problems], tips, documents, files: media.files, missing: media.missing, skipped }
}

async function checkTypes(options: CheckOptions, root: string): Promise<{ problems: Problem[]; tips: string[]; summary: string }> {
  const problems: Problem[] = []
  const tips: string[] = []
  const shown = (file: string) => relative(process.cwd(), resolve(root, file))
  const [types, typescript] = await Promise.all([writeTypes({ config: options.config, out: options.out, check: true }), checkTypeScript(root)])
  for (const p of types.problems) problems.push({ level: p.level, check: 'types', where: `${shown(p.file)}:${p.line}`, message: p.message, fix: p.level === 'error' ? 'Correct the query. `npx iku-cms content:model` lists all types and fields' : undefined })
  const made = existsSync(types.file)
  if (made && types.changed) problems.push({ level: 'error', check: 'types', where: shown(types.file), message: 'This file is out of date', fix: 'Run `npx iku-cms types`' })
  if (!made) tips.push('With `npx iku-cms types`, TypeScript knows the fields of your content and finds mistakes in their names')
  for (const e of typescript.errors.slice(0, 10)) problems.push({ level: 'error', check: 'types', where: shown(e.where), message: e.message, fix: made && types.changed ? 'Run `npx iku-cms types` first: this may come from the old types' : 'Correct the code: `next build` stops at this' })
  if (typescript.errors.length > 10) problems.push({ level: 'error', check: 'types', message: `${typescript.errors.length - 10} more TypeScript errors`, fix: 'Run `npx tsc --noEmit` to see them all' })
  if (typescript.reason) problems.push({ level: 'warning', check: 'types', message: `TypeScript was not checked: ${typescript.reason}`, fix: 'Run `npx tsc --noEmit` to see why' })
  return { problems, tips, summary: [plural(types.queries, 'query', 'queries'), ...(made && !types.changed ? [`${shown(types.file)} is up to date`] : []), ...(typescript.ran ? [typescript.errors.length ? plural(typescript.errors.length, 'TypeScript error') : 'no TypeScript errors'] : [])].join(', ') }
}

/** Gives the exit code: 0 when nothing is wrong, warnings included, and 1 when there are errors. */
export async function check(options: CheckOptions): Promise<number> {
  const { json = false, skipPages = false, max = 100 } = options
  if (!Number.isInteger(max) || max < 1) throw new Error('--max has to be a number above 0')
  let url = options.url
  if (url !== undefined) {
    if (!/^https?:\/\//.test(url)) url = `http://${url}`
    if (!URL.canParse(url)) throw new Error(`"${options.url}" is not an address, such as http://localhost:3000`)
    url = new URL(url).origin
  }
  const started = Date.now()
  const say = (text = '') => { if (!json) console.log(text) }
  const problems: Problem[] = []
  const tips: string[] = []
  const skipped: string[] = []
  const checked: Record<string, number> = {}
  let target: ReturnType<typeof targetOf> | undefined
  let site: { url: string; started: boolean } | undefined
  const report = (name: string, found: Problem[], summary: string) => {
    problems.push(...found)
    const count = (level: Problem['level']) => found.filter((p) => p.level === level).length
    const counts = [...(count('error') ? [plural(count('error'), 'error')] : []), ...(count('warning') ? [plural(count('warning'), 'warning')] : [])].join(', ')
    say(`${count('error') ? '✗' : counts ? '!' : '✓'} ${name.padEnd(9)}${[summary, counts].filter(Boolean).join(': ')}`)
  }
  let close: (() => Promise<void>) | undefined
  let running: RunningSite | undefined
  let ending = false
  // With Ctrl+C, npx passes the signal on as well. A second one may not end this process before it has cleaned up.
  const interrupted = (signal: 'SIGINT' | 'SIGTERM' | 'SIGHUP') => {
    if (ending) return
    ending = true
    console.error('\nStopped')
    // `startSite` cleans up when this process ends.
    process.exit({ SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal])
  }
  for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(name, interrupted)

  try {
    let root = process.cwd()
    let config: ResolvedConfig | undefined
    const files: Problem[] = []
    try {
      root = projectRoot(findConfig(options.config))
      config = await loadConfig(options.config)
    } catch (error) {
      const none = error instanceof Error && /No iku\.config\.ts found/.test(error.message)
      files.push({ level: 'error', check: 'project', where: none ? undefined : relative(process.cwd(), findConfigOr(options.config)), message: none ? messageOf(error) : `The config does not load: ${messageOf(error)}`, fix: none ? 'Run this in the folder of your site, or `npx iku-cms init` to add Iku to it' : 'Correct this first: without it, nothing else can be checked' })
    }
    if (config) {
      const missing = checkFiles(root, config.plugins.map((p) => p.name))
      files.push(...missing)
    }

    let env: Env | undefined
    let content: Awaited<ReturnType<typeof checkContent>> | undefined
    let opened: Awaited<ReturnType<typeof openForReading>> | undefined
    const setup: Problem[] = []
    if (config) {
      try {
        env = readEnv()
        target = targetOf(env)
        say([...describeTarget(target), ''].join('\n'))
        if (config.plugins.some((p) => p.name === 'seo') && !/^https?:$/.test(URL.parse(env.SITE_URL ?? '')?.protocol ?? '')) {
          const message = env.SITE_URL ? `SITE_URL is "${env.SITE_URL}", which is not a full address, so there is no sitemap` : 'SITE_URL is not set, so there is no sitemap'
          // On your own computer that is normal.
          if (env.SITE_URL || target.database.remote) setup.push({ level: 'warning', check: 'setup', message, fix: 'Set it to the full address of the site, such as https://example.com' })
          else tips.push('Set SITE_URL where the site will run, such as https://example.com. Without it, search engines get no sitemap')
        }
        opened = await Promise.race([openForReading(config, env), new Promise<never>((_, fail) => setTimeout(() => fail(new Error(`no answer within ${DATABASE_MS / 1000} seconds`)), DATABASE_MS).unref())])
        close = opened.close
        if (opened.missing) setup.push({ level: 'warning', check: 'setup', where: target.database.place, message: 'There is no database here yet, so there is no content to check', fix: 'Fill the site with `npx iku-cms content:apply`, or start it once. Is there content somewhere else? Then correct LIBSQL_URL' })
        content = await checkContent({ ...opened.cms, env }, root)
        setup.push(...content.problems)
        tips.push(...content.tips)
        skipped.push(...content.skipped)
      } catch (error) {
        const message = messageOf(error)
        setup.push({ level: 'error', check: 'setup', where: target?.database.place, message: env ? `The ${opened ? 'content cannot be read' : 'database cannot be used'}: ${message}` : message, fix: /migrate/.test(message) ? undefined : env ? 'Check LIBSQL_URL and LIBSQL_AUTH_TOKEN, and that the database is running' : 'Correct these settings, in .env or where the site runs' })
      }
    }
    const published = content?.documents.filter((d) => d.published) ?? []
    if (config) report('Setup', setup, content ? `${plural(published.length, 'published document')}, ${plural(content.files, 'file')}` : '')
    report('Project', files, files.length ? '' : 'the config, the studio, the API route and withIku are there')
    Object.assign(checked, content && { documents: published.length, files: content.files })

    if (config) {
      const types = await checkTypes(options, root).catch((error): Awaited<ReturnType<typeof checkTypes>> => ({ problems: [{ level: 'error', check: 'types', message: `The types cannot be made: ${messageOf(error)}`, fix: 'Run `npx iku-cms types` to see more' }], tips: [], summary: '' }))
      tips.push(...types.tips)
      report('Types', types.problems, types.summary)
    }

    let routes: Routes | undefined
    if (config) {
      routes = await checkRoutes(config, content?.documents ?? [], env?.SITE_URL)
      const weak = content && opened ? await weakToDrafts(opened.cms) : []
      report('Routes', [...routes.problems, ...weak], content ? plural(routes.pages.length, 'address', 'addresses') : 'only those in the config, without the content')
      checked.addresses = routes.pages.length
    }

    if (skipPages) skipped.push(`The pages (--skip-pages)${routes?.links.length ? `, and ${plural(routes.links.length, 'link')} in the content to other pages than those of documents` : ''}`)
    else if (!config || !routes || !content || !opened || !env) skipped.push('The pages: first correct the errors above')
    else {
      const found: Problem[] = []
      let result: PagesResult | undefined
      try {
        if (!url) {
          say('… Starting the site with a copy of the content')
          running = await startSite({ root, config, env, given: options.env ?? process.env, db: opened.cms.db })
          if (!running.own) say(`… Using the dev server of this project that is already running on ${running.url}`)
        } else if (!isLocal(url)) say('… Requesting pages slowly, as others may be using this site')
        site = { url: running?.url ?? url!, started: !!running?.own }
        const has = (route: RegExp) => !files.some((p) => p.level === 'error' && route.test(p.message))
        result = await checkPages({ url: site.url, own: site.started, config, routes, max, errorFor: running?.errorFor, missing: content.missing, hasApi: has(/API route|\/api\/cms/), hasAdmin: has(/studio needs all addresses under \/admin|page of the studio/) })
        found.push(...result.problems)
        skipped.push(...result.skipped)
      } catch (error) {
        if (!(error instanceof StartError)) throw error
        found.push({ level: 'error', check: 'pages', message: error.message, fix: error.fix })
      }
      report('Pages', found, result ? `${plural(result.pages, 'page')}, ${plural(result.links, 'other link')} and ${plural(result.images, 'image')} on ${site!.url}` : '')
      if (found.length && site && !site.started) tips.push('A running site can show pages from its cache. Publish any document to refresh them')
      Object.assign(checked, result && { pages: result.pages, links: result.links, images: result.images })
    }
  } finally {
    await running?.stop()
    await close?.()
    for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.off(name, interrupted)
  }

  const errors = problems.filter((p) => p.level === 'error')
  const warnings = problems.filter((p) => p.level === 'warning')
  const seconds = Math.round((Date.now() - started) / 1000)
  if (json) {
    const plain = ({ level: _level, ...p }: Problem) => p
    console.log(JSON.stringify({ ok: !errors.length, target, site, errors: errors.map(plain), warnings: warnings.map(plain), skipped, tips, checked, seconds }, null, 2))
  } else {
    for (const [list, name] of [[errors, 'error'], [warnings, 'warning']] as const) {
      if (!list.length) continue
      say(`\n${plural(list.length, name)}:`)
      for (const { where, message, fix } of list.slice(0, SHOWN)) say([`  ${where ?? message}`, ...(where ? [`    ${message}`] : []), ...(fix ? [`    → ${fix}`] : [])].join('\n'))
      if (list.length > SHOWN) say(`  … and ${list.length - SHOWN} more: add --json to see them all`)
    }
    if (skipped.length) say(`\nNot checked:\n${skipped.map((s) => `  ${s}`).join('\n')}`)
    if (tips.length) say(`\nTips:\n${tips.map((t) => `  ${t}`).join('\n')}`)
    say(`\n${errors.length ? `${plural(errors.length, 'error')}${warnings.length ? ` and ${plural(warnings.length, 'warning')}` : ''}` : warnings.length ? `No errors, ${plural(warnings.length, 'warning')}` : 'All good'} (${seconds} s)`)
  }
  return errors.length ? 1 : 0
}

const findConfigOr = (given?: string) => { try { return findConfig(given) } catch { return resolve(given ?? 'iku.config.ts') } }
