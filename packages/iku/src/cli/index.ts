/** Command-line tools. Run `npx iku-cms` for the list. */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createClient } from '@tursodatabase/api'
import { openDb } from '../core/db.js'
import { readEnv } from '../core/env.js'
import { createStorage } from '../core/media-store.js'
import { migrate } from '../core/migrate.js'
import { loadConfig } from './load-config.js'
import { exportBundle, importBundle, rebaseMedia } from './export-bundle.js'
import { provisionDatabase } from './provision-org.js'
import { createCms } from '../server/cms.js'

process.env.LOG_LEVEL ??= 'warn'
const given = { ...process.env }
// Values that are already set win, so .env.local goes first, as in Next.js.
for (const file of ['.env.local', '.env']) if (existsSync(file)) process.loadEnvFile(file)

const { positionals: [command, ...rest], values } = parseArgs({
  allowPositionals: true,
  options: {
    email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', default: 'admin' },
    config: { type: 'string' }, project: { type: 'string' }, dataset: { type: 'string', default: 'production' }, 'dry-run': { type: 'boolean', default: false }, replace: { type: 'boolean', default: false },
    types: { type: 'string' }, 'skip-types': { type: 'string' },
    group: { type: 'string', default: 'default' }, location: { type: 'string', default: 'ams' }, 'with-media': { type: 'boolean', default: false }, public: { type: 'boolean', default: false },
    check: { type: 'boolean', default: false }, out: { type: 'string' },
    publish: { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
    url: { type: 'string' }, 'skip-pages': { type: 'boolean', default: false }, max: { type: 'string', default: '100' },
  },
})

const open = async () => createCms(await loadConfig(values.config))
const names = (list?: string) => list?.split(',').map((n) => n.trim()).filter(Boolean)

const commands: Record<string, { help: string; run: () => Promise<void> }> = {
  init: {
    help: 'Add Iku to the Next.js app in this folder. Existing files are left alone',
    async run() {
      const { init } = await import('./init.js')
      const { written, kept, changed, advice } = await init()
      for (const f of written) console.log(`Added ${f}`)
      for (const f of kept) console.log(`Kept  ${f}`)
      for (const f of changed) console.log(`Added Iku to ${f}`)
      for (const line of advice) console.log(`\n${line}`)
      console.log('\nNext: npx iku-cms user:create --email you@example.com, start your app, and open /admin')
    },
  },
  migrate: {
    help: 'Create or update tables and indexes (the app also does this on start)',
    async run() {
      const cms = await open()
      cms.db.close()
      console.log('Database is up to date')
    },
  },
  'user:create': {
    help: '--email a@b.c [--name "Ann"] [--role admin|editor]   Create an account; prints a generated password unless USER_PASSWORD is set',
    async run() {
      if (!values.email) throw new Error('--email is required')
      const cms = await open()
      const generated = process.env.USER_PASSWORD ? undefined : randomBytes(12).toString('base64url')
      const user = await cms.auth.createUser({ email: values.email, name: values.name ?? values.email.split('@')[0], role: values.role, password: process.env.USER_PASSWORD ?? generated })
      cms.db.close()
      console.log(`Created ${user.role} ${user.email}${generated ? `\nPassword: ${generated}` : ''}`)
    },
  },
  doctor: {
    help: 'Check configuration, database, storage and content integrity',
    async run() {
      const { doctor } = await import('./doctor.js')
      if (!(await doctor(await loadConfig(values.config)))) process.exitCode = 1
    },
  },
  check: {
    help: `[--url http://localhost:3000] [--skip-pages]   Check everything: setup, content, project files, types, queries, routes, and every public page. Only reads
                Starts the site itself, or uses a running one with --url   [--max 100] pages to request   [--json] output for programs`,
    async run() {
      const { check } = await import('./check/index.js')
      const code = await check({ config: values.config, out: values.out, url: values.url, skipPages: values['skip-pages'], max: Number(values.max), json: values.json, env: given })
      // A database that does not answer would keep this process waiting.
      process.stdout.write('', () => process.exit(code))
    },
  },
  types: {
    help: `[--check] [--out src/iku-types.ts]   Write TypeScript types for your content types and GROQ queries next to the config, and report mistakes in queries
                Ends with 1 when a query has a mistake. --check writes nothing, and ends with 2 when the file is out of date`,
    async run() {
      const { reportTypes, writeTypes } = await import('./types.js')
      process.exitCode = reportTypes(await writeTypes({ config: values.config, out: values.out, check: values.check }), values.check)
    },
  },
  'storage:setup': {
    help: '[--public]   Create the S3 bucket if needed and allow uploads from SITE_URL. --public also makes files readable by everyone (on R2, connect a domain instead)',
    async run() {
      const { setupStorage } = await import('./storage-setup.js')
      for (const line of await setupStorage(readEnv(), values.public)) console.log(line)
    },
  },
  provision: {
    help: '<database> [--group default] [--location ams]   Create a Turso database for a client (needs TURSO_API_TOKEN and TURSO_ORG)',
    async run() {
      const { TURSO_API_TOKEN: token, TURSO_ORG: org } = process.env
      if (!token || !org) throw new Error('Set TURSO_API_TOKEN and TURSO_ORG')
      if (!rest[0]) throw new Error('Give a database name, for example: npx iku-cms provision acme')
      const result = await provisionDatabase(createClient({ token, org }), { name: rest[0], group: values.group, location: values.location })
      const db = openDb(result.url, result.authToken)
      const config = await loadConfig(values.config)
      // A new database can take a moment to accept connections.
      for (let attempt = 1; ; attempt++) {
        try { await migrate(db, config.indexedFields); break } catch (error) {
          if (attempt === 5) throw error
          await new Promise((done) => setTimeout(done, attempt * 1000))
        }
      }
      db.close()
      console.error(result.created ? 'Database created. Put these in the environment:' : 'Database already existed; a new token was made. Put these in the environment:')
      console.log(`LIBSQL_URL=${result.url}\nLIBSQL_AUTH_TOKEN=${result.authToken}`)
    },
  },
  export: {
    help: '[folder] [--with-media]   Write backup.sql and media.json (contains password hashes: keep it private)',
    async run() {
      const env = readEnv()
      const db = openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
      const directory = resolve(rest[0] ?? `exports/${new Date().toISOString().replace(/[:.]/g, '-')}`)
      if (existsSync(resolve(directory, 'backup.sql'))) throw new Error(`${directory} already contains an export`)
      const result = await exportBundle({ db, storage: createStorage(env), directory, withMedia: values['with-media'] })
      db.close()
      console.log(`Exported ${result.documents} documents and ${result.media} media records to ${directory}${values['with-media'] ? `, with ${result.downloaded} files` : ''}`)
      if (result.missing.length) throw new Error(`Could not download: ${result.missing.join(', ')}`)
    },
  },
  import: {
    help: '<folder>   Load an export into the empty database at LIBSQL_URL',
    async run() {
      if (!rest[0]) throw new Error('Give the folder of an export')
      const env = readEnv()
      const db = openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
      console.log(`Ran ${await importBundle(db, resolve(rest[0]))} statements`)
      db.close()
    },
  },
  'schemas:sanity': {
    help: '<folder of a Sanity project>   Copy its schemas to ./schemas with the imports changed. The project is only read, and nothing here is overwritten',
    async run() {
      if (!rest[0]) throw new Error('Give the folder of the Sanity project')
      const { copySchemas } = await import('./from-sanity.js')
      const { init } = await import('./init.js')
      const copy = await copySchemas(rest[0])
      const added = await init()
      console.log(`Copied ${copy.written.length} files from ${copy.from} to ${copy.to}${copy.kept.length ? `, and left ${copy.kept.length} that were already here alone` : ''}`)
      if (copy.config) console.log(`Added ${copy.config}, which uses them`)
      else console.log('Your iku.config.ts was left alone: add the types in ./schemas to it yourself')
      for (const f of added.written) console.log(`Added ${f}`)
      for (const f of added.changed) console.log(`Added Iku to ${f}`)
      for (const line of added.advice) console.log(line)
      if (copy.todo.length) console.log(`\nTo change by hand:\n${copy.todo.map((t) => `  ${t.file}:${t.line}  ${t.what}: ${t.advice}`).join('\n')}`)
      if (copy.outside.length) console.log(`\nThese files import something outside the schemas folder, which was not copied:\n${copy.outside.map((o) => `  ${o}`).join('\n')}`)
      console.log(`\nNext:${copy.lucide ? '\n  npm install lucide-react                          the icons' : ''}
  set \`routes\` in the config                         where documents live on the site
  npx sanity dataset export production backup.tar.gz   in the Sanity project
  npx iku-cms import:sanity backup.tar.gz --dry-run    reports what does not fit`)
    },
  },
  'import:sanity': {
    help: `<export.tar.gz>, or --project <id> [--dataset production]   Copy content from Sanity, which is only read. Drafts need an export, or SANITY_TOKEN
                [--dry-run] only report   [--replace] overwrite documents that already exist   [--types a,b] [--skip-types a,b]`,
    async run() {
      const { checkSanity, describeSanity, readSanity, writeSanity } = await import('./sanity.js')
      if (!rest[0] === !values.project) throw new Error('Give either an export file or --project <id>')
      const config = await loadConfig(values.config)
      const source = values.project ? { project: values.project, dataset: values.dataset, token: process.env.SANITY_TOKEN } : { file: rest[0] }
      const data = await readSanity(source, { types: names(values.types), skipTypes: names(values['skip-types']), linkTranslations: !!config.translations })
      try {
        for (const line of describeSanity(data, await checkSanity(data, config))) console.log(line)
        if (values.project && !process.env.SANITY_TOKEN) console.log('\nRead without SANITY_TOKEN, so drafts and private documents are not included')
        if (values['dry-run']) return console.log('\nNothing was written (--dry-run)')
        const cms = await createCms(config)
        try {
          const result = await writeSanity(cms, data, { replace: values.replace, token: process.env.SANITY_TOKEN, progress: console.log })
          console.log(`\nImported ${result.created} new documents${result.replaced ? `, replaced ${result.replaced}` : ''}${result.kept ? `, left ${result.kept} existing ones alone (use --replace to overwrite)` : ''}, and ${result.files} files${result.existingFiles ? ` (${result.existingFiles} were already here)` : ''}`)
          if (result.compressed) console.log(`${result.compressed} files are compressed copies: Sanity only gives the originals with SANITY_TOKEN, or in an export. Import again with either to replace them`)
          if (result.failed.length) throw new Error(`${result.failed.length} files could not be copied. Run the command again to retry:\n  ${result.failed.slice(0, 20).join('\n  ')}`)
          console.log('If the site is already running, publish any document to refresh its cached pages')
        } finally { cms.db.close() }
      } finally { await data.cleanup() }
    },
  },
  'content:model': {
    help: 'Explain the document types and fields of this project, and how to write a folder for content:apply. Needs no database',
    async run() {
      const { folderModel } = await import('./content-model.js')
      console.log(folderModel(await loadConfig(values.config)))
    },
  },
  'content:apply': {
    help: `<folder>   Fill the site with the documents (.json) and images in a folder, as drafts. Running it again only changes what is different
                [--dry-run] only report   [--publish] also put them online   [--replace] overwrite what was changed in the studio   [--json] output for programs`,
    async run() {
      const { contentApply } = await import('./content/commands.js')
      if (!(await contentApply(rest[0], () => loadConfig(values.config), { json: values.json, dryRun: values['dry-run'], publish: values.publish, replace: values.replace }))) process.exitCode = 1
    },
  },
  'content:delete': {
    help: '<id> [<id>…]   Delete documents with their history, such as example content. Refuses when another document refers to them',
    async run() {
      const { contentDelete } = await import('./content/commands.js')
      await contentDelete(rest, () => loadConfig(values.config))
    },
  },
  'media:rebase': {
    help: 'Rewrite stored media URLs after changing S3_PUBLIC_URL or moving storage',
    async run() {
      const env = readEnv()
      const db = openDb(env.LIBSQL_URL, env.LIBSQL_AUTH_TOKEN)
      console.log(`Updated ${await rebaseMedia(db, createStorage(env))} media URLs`)
      db.close()
    },
  },
}

const selected = commands[command]
if (!selected || values.help) {
  console.log(`Usage: npx iku-cms <command> [--config iku.config.ts]\n\n${Object.entries(commands).map(([name, c]) => `  ${name.padEnd(16)}${c.help}`).join('\n')}`)
  process.exitCode = command && !values.help ? 1 : 0
} else {
  try { await selected.run() } catch (error) {
    console.error(process.env.LOG_LEVEL === 'debug' ? error : `Error: ${error instanceof Error ? error.message : error}`)
    process.exitCode = 1
  }
}
