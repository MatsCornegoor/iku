import { writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyContent } from '@/cli/content/apply'
import { folderModel } from '@/cli/content-model'
import { exportBundle, importBundle } from '@/cli/export-bundle'
import type { Session } from '@/core/auth'
import { defineConfig } from '@/core/config'
import { openDb } from '@/core/db'
import { readEnv } from '@/core/env'
import { migrate } from '@/core/migrate'
import { createPluginStore } from '@/core/plugin-store'
import type { Mail } from '@/core/mailer'
import { initialValueOf } from '@/core/schema'
import { createHandlers } from '@/next/handlers'
import { SESSION_COOKIE } from '@/next/http'
import { createSite } from '@/next/site'
import { forms, type FormsOptions } from '@/plugins/forms'
import { LIMITS } from '@/plugins/forms/server'
import { CmsForm } from '@/plugins/forms/site'
import { assistantTools, instructions } from '@/server/assistant'
import { type Cms, createCms } from '@/server/cms'
import { generateTypes } from '@/typegen'
import { tempDir, testDb } from './helpers'

let preview = false
vi.mock('next/cache', () => ({ revalidateTag: () => {}, unstable_cache: (read: unknown) => read }))
let token = ''
vi.mock('next/headers', () => ({ draftMode: async () => ({ isEnabled: preview }), cookies: async () => ({ get: () => ({ value: token }) }) }))

const SECRET = 'xyzzy-secret', BOSS = 'boss@example.com'
const page = { name: 'page', type: 'document' as const, fields: [{ name: 'title', type: 'string' as const }, { name: 'form', type: 'reference' as const, to: { type: 'form' } }] }
const configWith = (options?: FormsOptions) => defineConfig({ title: 'Site', types: [page], plugins: [forms(options)], translations: { languages: [{ id: 'en', title: 'English' }, { id: 'nl', title: 'Nederlands' }], types: ['form'] }, twoFactor: false })
const config = configWith()
const fresh = () => ({ ...initialValueOf(config.schema.getDocument('form')!), _type: 'form' }) as Record<string, any>
const question = (type: string, more: object = {}) => ({ _type: 'question', _key: type, label: `The ${type}`, type, ...more })
const valid = { name: 'Ann', email: 'ann@example.com', message: SECRET }

let cms: Cms
let mails: Record<string, any>[]
let mailWorks: boolean
const MAIL = { RESEND_API_KEY: 'key', EMAIL_FROM: 'Site <site@example.com>' }
const open = async (env: Record<string, string> = MAIL, options?: FormsOptions) => {
  cms = await createCms(configWith(options), { db: await testDb(), env: readEnv({ CLIENT_IP_HEADER: 'x-forwarded-for', ...env }) })
  await cms.auth.createUser({ email: 'editor@example.com', password: 'correct-horse', name: 'Ed', role: 'editor' })
  token = (await cms.auth.login('editor@example.com', 'correct-horse') as Session).token
}
const save = async (id: string, more: object = {}) => cms.content.publish(id, (await cms.content.save(id, { ...fresh(), ...more }, (await cms.content.find(id))?.rev ?? null)).rev)
const request = async (method: 'GET' | 'POST' | 'DELETE', path: string, { headers = {}, body, editor = false }: { headers?: Record<string, string>; body?: string; editor?: boolean } = {}) => {
  const asked = new NextRequest(`http://localhost/api/cms/${path}`, { method, body, headers: { host: 'localhost', ...(editor && { cookie: `${SESSION_COOKIE}=${token}` }), ...headers } })
  const response = await createHandlers(async () => cms)[method](asked, { params: Promise.resolve({ path: path.split('?')[0].split('/') }) })
  const text = await response.text()
  return { status: response.status, type: response.headers.get('content-type'), text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : undefined }
}
let visitors = 0
/** From another visitor each time, unless it says who. */
const send = (answers: Record<string, string>, { id = 'contact', from = `10.0.${visitors >> 8}.${visitors++ & 255}`, headers = {} as Record<string, string> } = {}) =>
  request('POST', `plugins/forms/send/${id}`, { body: new URLSearchParams(answers).toString(), headers: { 'x-forwarded-for': from, 'content-type': 'application/x-www-form-urlencoded', ...headers } })
const messages = async () => (await request('GET', 'plugins/forms/messages', { editor: true })).json
const wrong = async (answers: Record<string, string>) => (await send(answers)).json.error?.details.fields

beforeEach(async () => {
  preview = false
  mails = []
  mailWorks = true
  vi.stubGlobal('fetch', async (_url: string, { body }: { body: string }) => { mails.push(JSON.parse(body)); return Response.json(mailWorks ? { id: '1' } : { name: 'oops' }, { status: mailWorks ? 200 : 500 }) })
  await open()
  await save('contact', { recipients: [BOSS] })
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('receiving', () => {
  it('works with a form that nobody changed', async () => {
    await save('new')
    expect((await send({ ...valid, _spent: '9000' }, { id: 'new' })).json).toEqual({ message: 'Thank you. Your message has been sent.' })
    expect(await messages()).toMatchObject({ total: 1, items: [{ value: { title: 'Contact', seen: false, mail: 'none', answers: [{ question: 'Name', answer: 'Ann' }, {}, { question: 'Message', answer: SECRET }] } }] })
  })
  it('checks every answer against the published form', async () => {
    await save('contact', { questions: [question('text', { required: true }), question('long'), question('email'), question('phone'), question('choice', { choices: ['A', ' B'] }), question('checkbox', { required: true })] })
    expect(await wrong({})).toEqual({ text: 'Fill this in.', checkbox: 'Fill this in.' })
    expect(await wrong({ text: ' \n ', checkbox: 'yes' })).toEqual({ text: 'Fill this in.' })
    expect(await wrong({ text: 'a'.repeat(201), long: 'a'.repeat(5001), email: 'nope', phone: 'call me', choice: 'C', checkbox: 'yes' })).toEqual({
      text: 'Use at most 200 characters.', long: 'Use at most 5000 characters.', email: 'Enter an email address, such as name@example.com.', phone: 'Enter a phone number.', choice: 'Choose one of these.',
    })
    expect((await messages()).total).toBe(0)
    expect((await send({ text: 'x\0\r\ny', long: 'a\r\nb', email: 'a@example.com', phone: '+31 (0)20 123 45 67', choice: ' B', checkbox: 'yes' })).status).toBe(200)
    expect((await messages()).items[0].value.answers.map((a: any) => a.answer)).toEqual(['x y', 'a\nb', 'a@example.com', '+31 (0)20 123 45 67', ' B', true])
  })
  it('refuses what the form does not ask for, such as recipients', async () => {
    for (const more of [{ recipients: 'x@example.com' }, { subject: 'x' }, { to: 'x@example.com' }]) expect((await send({ ...valid, ...more } as any)).status).toBe(400)
    expect((await request('POST', 'plugins/forms/send/contact', { body: 'name=a&name=b' })).status).toBe(400)
    expect((await request('POST', 'plugins/forms/send/contact', { body: '{"name":"a"}' })).status).toBe(400)
    expect(mails).toEqual([])
  })
  it('only knows published forms', async () => {
    await cms.content.save('draft', fresh(), null)
    await save('hidden.form')
    await cms.content.save('p', { _type: 'page', title: 'x' }, null).then((r) => cms.content.publish('p', r.rev))
    for (const id of ['draft', 'hidden.form', 'p', 'nope']) expect((await send(valid, { id })).status, id).toBe(404)
  })
  it('answers with a page when there is no JavaScript, and escapes it', async () => {
    await save('contact', { success: 'Thanks <b>you</b>', questions: [question('text', { label: '<i>Name</i>', required: true })], language: 'nl' })
    const html = { accept: 'text/html,*/*', referer: 'http://localhost/contact?a="b"' }
    const sent = await send({ text: 'x' }, { headers: html })
    expect(sent).toMatchObject({ status: 200, type: 'text/html; charset=utf-8' })
    expect(sent.text).toContain('lang="nl"')
    expect(sent.text).toContain('Thanks &#60;b&#62;you&#60;/b&#62;')
    expect(sent.text).toContain('href="http://localhost/contact?a=%22b%22"')
    const refused = await send({}, { headers: { ...html, referer: 'https://evil.example/' } })
    expect(refused.status).toBe(422)
    expect(refused.text).toContain('&#60;i&#62;Name&#60;/i&#62;: Fill this in.')
    expect(refused.text).toContain('href="/"')
  })
  it('has texts in the language of the form', async () => {
    await open(MAIL, { texts: (language) => (language === 'nl' ? { required: 'Vul dit in.' } : {}) })
    for (const [id, language] of [['nl', 'nl'], ['en', 'en']]) await save(id, { language })
    expect((await send({}, { id: 'nl' })).json.error.details.fields.name).toBe('Vul dit in.')
    expect((await send({}, { id: 'en' })).json.error.details.fields.name).toBe('Fill this in.')
  })
})

describe('limits', () => {
  it('has a trap and a minimum time', async () => {
    expect((await send({ ...valid, _website: 'https://spam.example' })).json.error.message).toMatch('looks like spam')
    for (const _spent of ['1999', '-1', 'x', '']) expect((await send({ ...valid, _spent })).json.error.message).toMatch('very quick')
    expect((await messages()).total).toBe(0)
    for (const extra of [{ _website: '', _spent: '2000' }, {}]) expect((await send({ ...valid, ...extra } as any)).status).toBe(200)
  })
  it('stops one visitor, and not the others', async () => {
    const from = '1.2.3.4'
    // Mistakes do not count.
    for (let i = 0; i < 10; i++) expect((await send({}, { from })).status).toBe(422)
    for (let i = 0; i < LIMITS.visitor; i++) expect((await send(valid, { from })).status).toBe(200)
    expect(await send(valid, { from })).toMatchObject({ status: 429, json: { error: { message: 'You sent a few messages already. Try again in ten minutes.' } } })
    expect((await send(valid)).status).toBe(200)
    // The address is not in the database as it is.
    expect(JSON.stringify((await cms.db.execute('SELECT * FROM login_attempts')).rows)).not.toContain(from)
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + LIMITS.visitorMs + 1000 })
    expect((await send(valid, { from })).status).toBe(200)
  })
  it('stops a flood from many visitors, per form, and a flood of emails for the whole site', async () => {
    await save('other', { recipients: [BOSS, 'two@example.com'] })
    for (let i = 0; i < 9; i++) expect((await send(valid, { id: 'other' })).status).toBe(200)
    expect(mails).toHaveLength(9)
    for (let i = 0; i < LIMITS.form; i++) expect((await send(valid)).status).toBe(200)
    expect(await send(valid)).toMatchObject({ status: 429, json: { error: { message: expect.stringContaining('too many messages') } } })
    // Two addresses nine times, and then two more.
    expect(mails).toHaveLength(11)
    const { total, items } = await messages()
    expect([total, items[0].value.mail]).toEqual([69, 'limit'])
    expect((await send(valid, { id: 'other' })).status).toBe(200)
    // Three hours later the limit of the day counts.
    const start = Date.now()
    for (let hour = 1; hour <= 4; hour++) {
      vi.useFakeTimers({ toFake: ['Date'], now: start + hour * 3_700_000 })
      for (let i = 0; i < 25; i++) await send(valid)
    }
    expect(mails.flatMap((m) => m.to)).toHaveLength(LIMITS.mailsPerDay)
  }, 60_000)
  it('has a maximum size, and refuses other sites', async () => {
    expect((await send({ ...valid, message: 'a'.repeat(LIMITS.bytes) })).status).toBe(413)
    expect((await send(valid, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await send(valid, { headers: { origin: 'http://localhost' } })).status).toBe(200)
  })
})

describe('email', () => {
  it('goes to the addresses in the form, and answers go to the visitor', async () => {
    await send({ name: 'Ann\r\nBcc: x@example.com', email: 'ann@example.com', message: 'Hi\n\nEmail address\n<b>x</b>\u2028y' })
    expect(mails).toEqual([{ from: 'Site <site@example.com>', to: [BOSS], reply_to: 'ann@example.com', subject: 'New message: Contact (Site)', text: expect.any(String) }])
    // Plain text, where no line of a visitor looks like one of ours.
    expect(mails[0].text).toContain('Name\n    Ann Bcc: x@example.com\n\nEmail address\n    ann@example.com\n\nMessage\n    Hi\n    \n    Email address\n    <b>x</b>\n    y')
    expect((await messages()).items[0].value.mail).toBe('sent')
  })
  it('takes no second line in the address or the subject', async () => {
    for (const email of ['a@example.com\r\nBcc: b@example.com', 'a@example.com, b@example.com', 'A <a@example.com>']) expect(await wrong({ ...valid, email })).toHaveProperty('email')
    await save('contact', { title: 'One\nBcc: x@example.com', recipients: [BOSS], questions: [question('text')] })
    await send({ text: 'x' })
    expect(mails[0].subject).toBe('New message: One Bcc: x@example.com (Site)')
    expect(mails[0]).not.toHaveProperty('reply_to')
  })
  it('never loses a message when it fails, and does not bother the visitor', async () => {
    mailWorks = false
    expect((await send(valid)).status).toBe(200)
    expect(await messages()).toMatchObject({ total: 1, email: true, items: [{ value: { mail: 'failed' } }] })
  })
  it('is not needed', async () => {
    await open({})
    await save('contact', { recipients: [BOSS] })
    expect((await send(valid)).status).toBe(200)
    expect(await messages()).toMatchObject({ total: 1, email: false, items: [{ value: { mail: 'off' } }] })
    expect(mails).toEqual([])
  })
})

describe('messages', () => {
  it('are for people who signed in, and can only be marked and deleted', async () => {
    await send(valid)
    const { items: [{ id }] } = await messages()
    for (const [method, path] of [['GET', 'messages'], ['GET', `messages/${id}`], ['POST', `messages/${id}/seen`], ['DELETE', `messages/${id}`]] as const) expect((await request(method, `plugins/forms/${path}`)).status).toBe(401)
    expect((await request('POST', `plugins/forms/messages/${id}`, { editor: true, body: '{}' })).status).toBe(405)
    // In one call with the list, as the studio does it.
    const [, list] = (await request('POST', 'batch', { editor: true, body: JSON.stringify([{ method: 'POST', path: `/plugins/forms/messages/${id}/seen` }, { method: 'GET', path: '/plugins/forms/messages' }]) })).json
    expect(list.body.items[0].value).toMatchObject({ seen: true, mail: 'sent', answers: [{ answer: 'Ann' }, {}, {}] })
    expect((await request('DELETE', `plugins/forms/messages/${id}`, { editor: true })).status).toBe(200)
    expect((await request('GET', `plugins/forms/messages/${id}`, { editor: true })).status).toBe(404)
  })
  it('keep the questions as they were, also when the form is gone', async () => {
    await send(valid)
    await save('contact', { title: 'Other', questions: [question('text')] })
    await send({ text: 'x' })
    await cms.content.remove('contact')
    const { items } = await messages()
    expect(items.map((m: any) => [m.value.title, m.value.answers[0].question])).toEqual([['Other', 'The text'], ['Contact', 'Name']])
  })
  it('come in pages', async () => {
    for (const name of ['a', 'b', 'c']) await send({ ...valid, name })
    const { json } = await request('GET', 'plugins/forms/messages?limit=1&offset=1', { editor: true })
    expect([json.total, json.items.map((m: any) => m.value.answers[0].answer)]).toEqual([3, ['b']])
  })
  it('are gone after the days of the form', async () => {
    await save('contact', { keepDays: 7 })
    await send(valid)
    const { items: [{ id }] } = await messages()
    await save('forever')
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 7 * 86_400_000 + 1000 })
    expect(await cms.plugins.context('forms').store.get(id)).toBeNull()
    await send(valid, { id: 'forever' })
    expect((await cms.db.execute('SELECT id FROM plugin_data')).rows.map((r) => r.id)).not.toContain(id)
  })
  it('travel along in an export', async () => {
    await send(valid)
    const directory = tempDir()
    await exportBundle({ db: cms.db, storage: cms.media.storage, directory, withMedia: false })
    const db = openDb(`file:${join(tempDir(), 'new.db')}`)
    await importBundle(db, directory)
    expect(JSON.stringify((await db.execute('SELECT value_json FROM plugin_data')).rows)).toContain(SECRET)
    db.close()
  })
})

describe('privacy', () => {
  it('keeps messages out of everything that reads content', async () => {
    const lines: string[] = []
    vi.stubEnv('LOG_LEVEL', 'debug')
    vi.spyOn(console, 'error').mockImplementation((line) => { lines.push(String(line)) })
    mailWorks = false
    await send(valid)
    await send({ ...valid, email: SECRET })
    vi.stubEnv('LOG_LEVEL', 'silent')
    expect(lines.join()).toContain('mail.failed')
    for (const text of [SECRET, 'ann@example.com', 'Ann', BOSS]) expect(lines.join()).not.toContain(text)

    const { items: [{ id }] } = await messages()
    const groq = '*[]{..., "all": @}'
    const { fetchContent, client } = createSite(async () => cms, cms.config)
    const tools = assistantTools(cms, { id: 'u', email: 'e@example.com', name: 'E', role: 'admin' }) as Record<string, any>
    const use = (name: string, input: object) => tools[name].execute(input, { toolCallId: '1', messages: [] })
    const key = (await cms.auth.createKey((await cms.auth.listUsers())[0].id, { name: 'k' })).key
    const mcp = (name: string, args: object) => request('POST', 'mcp', { headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
    const site = async () => [await fetchContent(groq), await fetchContent({}), await fetchContent({ search: SECRET }), await fetchContent({ filter: { _id: id } }), await client.fetch(groq)]
    const all = [
      await site(), (preview = true, await site()),
      await use('query_content', { query: groq }), await use('find_documents', { search: SECRET }), await use('get_document', { id }), instructions(cms),
      await mcp('query_content', { query: groq }), await mcp('find_documents', { search: SECRET }), await mcp('get_document', { id }), await mcp('get_content_model', {}),
      await request('GET', 'content/form'), await request('GET', `content/form?search=${SECRET}`), await request('GET', 'content/form?expand=messages,questions'), await request('GET', 'content/message'), await request('GET', 'content/plugin_data'), await request('GET', 'plugins/forms/messages'),
      await request('GET', `documents/${id}`, { editor: true }), await request('GET', `documents/${id}/versions`, { editor: true }), await request('GET', `documents?search=${SECRET}`, { editor: true }), await request('POST', 'groq', { editor: true, body: JSON.stringify({ query: groq }) }),
    ]
    expect(JSON.stringify(all)).toContain('Email address')
    expect(JSON.stringify(all).replaceAll(`search=${SECRET}`, '')).not.toContain(SECRET)
  })
  it('deletes for good', async () => {
    await send(valid)
    const { items: [{ id }] } = await messages()
    await request('DELETE', `plugins/forms/messages/${id}`, { editor: true })
    const { rows } = await cms.db.execute(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    for (const { name } of rows) expect(JSON.stringify((await cms.db.execute(`SELECT * FROM "${name}"`)).rows), String(name)).not.toContain(SECRET)
  })
  it('leaves nothing of a deleted message in the file of the database', async () => {
    const file = join(tempDir(), 'cms.db')
    const db = openDb(`file:${file}`)
    await migrate(db)
    const store = createPluginStore(db, 'forms')
    const id = await store.add({ text: SECRET.repeat(500), seen: false })
    await store.update(id, { seen: true })
    expect(await readFile(file, 'latin1')).toContain(SECRET)
    // Takes the connection that was used so far, so that another one deletes.
    const busy = await db.client.transaction('read')
    await busy.execute('SELECT 1')
    await store.remove(id)
    busy.close()
    expect(await readFile(file, 'latin1')).not.toContain(SECRET)
    db.close()
  })
  it('does not tell visitors who gets the emails', async () => {
    await cms.content.save('p', { _type: 'page', title: 'x', form: { _type: 'reference', _ref: 'contact' } }, null).then((r) => cms.content.publish('p', r.rev))
    const { fetchContent, client } = createSite(async () => cms, cms.config)
    const site = async () => [await fetchContent('*[_type == "form"]{..., "r": recipients}'), await fetchContent('*[_type == "page"]{ form-> }'), await fetchContent({ type: 'page', expand: ['form'] }), await fetchContent({ type: 'form' }), await client.fetch('*[recipients[0] match "boss*"]')]
    const seen = [await site(), (preview = true, await site()), await request('GET', 'content/form'), await request('GET', 'content/form?expand=recipients'), await request('GET', 'content/page?expand=form'), await send({}), await send(valid)]
    expect(JSON.stringify(seen)).not.toContain(BOSS)
    expect(JSON.stringify(seen)).toMatch(/Your message has been sent/)
    // Nor by asking whether it is a certain address.
    const ask = (query: string) => request('GET', `content/form?${query}`)
    for (const query of [`filter={"recipients":{"contains":"${BOSS}"}}`, 'filter={"recipients[0]":{"match":"b"}}', 'order=recipients', 'order=-recipients[0]']) expect(await ask(query)).toMatchObject({ status: 400, text: expect.stringContaining('is private') })
    expect((await ask(`search=${BOSS}`)).json.total).toBe(0)
    await expect(cms.content.query({ filter: { recipients: 'x' } })).rejects.toThrow('is private')
    // Also when the whole document is given to the component.
    const whole = { ...(await cms.content.get('contact')).published!, _id: 'contact' } as any
    expect(JSON.stringify(CmsForm({ form: whole }))).not.toContain(BOSS)
    expect(generateTypes(cms.config, []).text).not.toContain('recipients')
    // Editors do see it.
    expect((await request('GET', 'documents/contact', { editor: true })).text).toContain(BOSS)
  })
})

describe('the form on the site', () => {
  const render = (form: any, props = {}) => renderToStaticMarkup(createElement(CmsForm, { form, ...props }))
  it('has labels, and works without JavaScript', () => {
    const html = render({ _id: 'contact', ...fresh(), questions: [question('email', { required: true, help: 'Why' }), question('long'), question('choice', { choices: ['A'] }), question('checkbox')] }, { className: 'mine', classNames: { input: 'box' } })
    expect(html).toMatch(/<form class="mine" action="\/api\/cms\/plugins\/forms\/send\/contact" method="post">/)
    const ids = [...html.matchAll(/<(?:input|textarea|select)[^>]* id="([^"]+)"/g)].map((m) => m[1])
    expect(ids).toHaveLength(4)
    for (const id of ids) expect(html).toContain(`for="${id}"`)
    const [input] = /<input type="email"[^>]*>/.exec(html)!
    expect(input).toContain('name="email"')
    expect(input).toContain('required')
    expect(html).toContain(`<p id="${/aria-describedby="([^"]+)"/.exec(input)![1]}">Why</p>`)
    expect(html).toContain('<button type="submit"')
  })
  it('shows nothing without a whole form, and explains it to the developer', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect([render(null), render(undefined)]).toEqual(['', ''])
    expect(warn).not.toHaveBeenCalled()
    expect(render({ _type: 'reference', _ref: 'contact' })).toBe('')
    expect(warn.mock.calls[0][0]).toContain('expand')
  })
  it('brings no code of the studio or the server', async () => {
    for (const file of ['site.tsx', 'site-form.tsx', 'names.ts']) {
      const imports = [...(await readFile(join(import.meta.dirname, '../src/plugins/forms', file), 'utf8')).matchAll(/from '([^']+)'/g)].map((m) => m[1])
      expect(imports.filter((i) => !['react', './site-form.js', './names.js', '../../core/editing.js'].includes(i)), file).toEqual([])
    }
  })
})

describe('for agents and the command line', () => {
  it('explains the form, and makes one from a file', async () => {
    expect(folderModel(cms.config)).toMatch(/## form \(Form\)[^]*questions \(required\): list of \(question \{ label: string; type: one of "text"[^]*recipients/)
    const folder = tempDir()
    const write = (more: object) => writeFileSync(join(folder, 'form.json'), JSON.stringify({ _id: 'rsvp', _type: 'form', title: 'RSVP', button: 'Send', success: 'See you there!', recipients: [BOSS], questions: [{ _type: 'question', label: 'Name', type: 'name', required: true }, { _type: 'question', label: 'Food', type: 'choice', choices: ['Meat', 'Plants'] }], ...more }))
    write({ questions: [{ _type: 'question', label: 'Food', type: 'choice' }, { _type: 'question', label: 'x', type: 'colour' }], recipients: ['nope'] })
    expect((await applyContent(cms, folder, { publish: true })).errors.map((e) => e.path)).toEqual(expect.arrayContaining([expect.stringContaining('choices'), expect.stringContaining('type'), expect.stringContaining('recipients')]))
    write({})
    expect((await applyContent(cms, folder, { publish: true })).errors).toEqual([])
    const names = (await cms.content.get('rsvp')).published!.questions.map((q: any) => q._key)
    expect((await send({ [names[0]]: 'Ann', [names[1]]: 'Plants' }, { id: 'rsvp' })).json).toEqual({ message: 'See you there!' })
  })
  it('only takes private fields at the top of a document', () => {
    const field = { name: 'a', type: 'string' as const, private: true }
    expect(() => defineConfig({ title: 'T', types: [{ name: 'x', type: 'object', fields: [field] }] })).toThrow('"private" only works on the fields of a document itself')
  })
  it('adds nothing when it is left out', () => {
    expect(defineConfig({ title: 'T', types: [{ name: 'a', type: 'document', fields: [{ name: 'b', type: 'string' }] }] }).schema.names).toEqual(['a'])
  })
})
