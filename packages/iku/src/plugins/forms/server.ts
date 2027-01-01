import { z } from 'zod'
import type { Json } from '../../core/content-store.js'
import { AppError, notFound } from '../../core/errors.js'
import { log } from '../../core/log.js'
import type { PluginContext, PluginRoute, PluginServer } from '../../core/plugins.js'
import { type FormsOptions, TYPE } from './index.js'
import { MAX_LENGTH, SPENT, TRAP } from './names.js'

const TEXTS = {
  required: 'Fill this in.',
  email: 'Enter an email address, such as name@example.com.',
  phone: 'Enter a phone number.',
  choice: 'Choose one of these.',
  tooLong: 'Use at most {max} characters.',
  check: 'Not sent yet. Some answers need another look.',
  tooFast: 'That was very quick. Wait a moment and send it again.',
  trap: 'Not sent, because this looks like spam. Load the page again, and only fill in the fields that you see.',
  tooMany: 'You sent a few messages already. Try again in ten minutes.',
  full: 'This form gets too many messages right now. Try again in an hour.',
  changed: 'This form was changed or taken offline. Load the page again.',
  /** Only without JavaScript, where the answer is a page of its own. */
  goBack: 'Back to the site',
  keep: 'Use the back button of your browser to change your answers.',
}
export type FormTexts = typeof TEXTS

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
export const LIMITS = { bytes: 50_000, fastest: 2000, visitor: 5, visitorMs: 10 * MINUTE, form: 60, mailsPerHour: 20, mailsPerDay: 60 }

export interface Answer { question: string; type: string; answer: string | boolean }
/** `mail`: what became of the email. `off` is without Resend, `none` without addresses in the form. */
export interface Message { form: string; title: string; answers: Answer[]; seen: boolean; mail: 'sent' | 'failed' | 'limit' | 'off' | 'none' }

/** Goes to the visitor, with a text per question that needs another look. */
const refuse = (status: number, message: string, fields: Record<string, string> = {}) => new AppError(status, 'not_sent', message, { fields })
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim()

/** What was sent, held against the published form. Only what the form asks for gets through. */
function read(form: Json, sent: URLSearchParams, texts: FormTexts): Answer[] {
  const questions = form.questions as Json[]
  const names = questions.map((q) => q._key)
  const keys = [...sent.keys()]
  if (keys.some((key, i) => keys.indexOf(key) !== i || ![...names, TRAP, SPENT].includes(key))) throw refuse(400, texts.changed)
  const wrong: Record<string, string> = {}
  const answers = questions.map(({ _key, label, type, required, choices }): Answer => {
    const raw = (sent.get(_key) ?? '').replace(/\r\n?/g, '\n').replace(/[\0-\x08\x0b-\x1f\x7f]/g, '')
    const answer = type === 'long' ? raw.trim() : oneLine(raw)
    const max = MAX_LENGTH[type] ?? MAX_LENGTH.text
    const problem = !answer ? required && texts.required
      : type === 'checkbox' ? false
      : type === 'choice' ? !choices?.includes(raw) && texts.choice
      : answer.length > max ? texts.tooLong.replace('{max}', String(max))
      : type === 'email' ? !z.email().safeParse(answer).success && texts.email
      : type === 'phone' && !/^[+(\d][\d\s().+/x-]{4,}$/.test(answer) && texts.phone
    if (problem) wrong[_key] = problem
    return { question: label, type, answer: type === 'checkbox' ? !!answer : type === 'choice' ? raw : answer }
  })
  if (Object.keys(wrong).length) throw refuse(422, texts.check, wrong)
  return answers
}

/** Only plain text, with the answers indented, so that an answer cannot pass for another question or for a text of the site. */
function mailOf({ config }: PluginContext, id: string, { title, answers }: Message) {
  const site = process.env.SITE_URL?.trim().replace(/\/+$/, '')
  const replyTo = answers.find((a) => a.type === 'email' && a.answer)?.answer as string | undefined
  const shown = ({ answer }: Answer) => (typeof answer === 'boolean' ? (answer ? 'Yes' : 'No') : answer || '-').split(/[\n\u2028\u2029]/).map((line) => `    ${line}`).join('\n')
  return {
    subject: oneLine(`New message: ${title} (${config.title})`), ...(replyTo && { replyTo }),
    text: [
      `Someone filled in the form "${oneLine(title)}" on ${oneLine(config.title)}.${replyTo ? ' Your answer to this email goes to the address they gave.' : ''}`,
      ...answers.map((a) => `${oneLine(a.question)}\n${shown(a)}`),
      ...(site ? [`In the studio: ${site}/admin/forms/messages/${id}`] : []),
    ].join('\n\n'),
  }
}

/** The message is stored already, so nothing that goes wrong here may reach the visitor. */
async function email(site: PluginContext, id: string, message: Message, to: string[]): Promise<Message['mail']> {
  try {
    const { store, sendMail } = site
    if (!await store.within('mails:hour', LIMITS.mailsPerHour, HOUR, to.length) || !await store.within('mails:day', LIMITS.mailsPerDay, DAY, to.length)) {
      log.warn('forms.mail_limit', { form: message.form, message: id })
      return 'limit'
    }
    await sendMail!({ to, ...mailOf(site, id, message) })
    return 'sent'
  } catch (error) {
    // The mailer logs why, without the text or an address.
    log.error('forms.mail_failed', { form: message.form, message: id, reason: error instanceof AppError ? error.code : (error as Error).name })
    return 'failed'
  }
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** For browsers without JavaScript. The site cannot be shown from here, so this is a small page of its own. */
function page(request: Request, status: number, language: string | undefined, title: string, lines: string[], back: string) {
  const from = URL.parse(request.headers.get('referer') ?? '')
  const href = from && from.host === request.headers.get('host') ? from.href : '/'
  return new Response(`<!doctype html><html${language ? ` lang="${escape(language)}"` : ''}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${escape(title)}</title>
<style>:root{color-scheme:light dark}body{font:1.0625rem/1.6 system-ui,sans-serif;max-width:34rem;margin:15vh auto;padding:0 1.25rem}h1{font-size:1.5rem;line-height:1.3;white-space:pre-line}a{color:inherit}</style></head>
<body><main><h1>${escape(title)}</h1>${lines.map((line) => `<p>${escape(line)}</p>`).join('')}<p><a href="${escape(href)}">${escape(back)}</a></p></main></body></html>`, {
    status, headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" },
  })
}

export function server({ texts: own }: FormsOptions): PluginServer {
  const textsFor = (language?: string): FormTexts => ({ ...TEXTS, ...(typeof own === 'function' ? own(language) : own) })

  /** Gives the text to show. */
  async function receive(site: PluginContext, id: string, form: Json, sent: URLSearchParams, texts: FormTexts, visitor?: string): Promise<string> {
    if (sent.get(TRAP)) throw refuse(422, texts.trap)
    // Without JavaScript nothing measures this.
    if (sent.has(SPENT) && !(Number(sent.get(SPENT)) >= LIMITS.fastest)) throw refuse(422, texts.tooFast)
    const answers = read(form, sent, texts)
    if (visitor && !await site.store.within(`visitor:${visitor}`, LIMITS.visitor, LIMITS.visitorMs)) throw refuse(429, texts.tooMany)
    if (!await site.store.within(`form:${id}`, LIMITS.form, HOUR)) {
      log.warn('forms.limit', { form: id })
      throw refuse(429, texts.full)
    }
    const to: string[] = form.recipients ?? []
    // Until it is sent it counts as failed, also when the server stops halfway.
    const message: Message = { form: id, title: form.title, answers, seen: false, mail: !to.length ? 'none' : site.sendMail ? 'failed' : 'off' }
    const stored = await site.store.add(message, { expiresAt: form.keepDays ? Date.now() + form.keepDays * DAY : undefined })
    if (message.mail === 'failed') {
      const mail = await email(site, stored, message, to)
      if (mail !== 'failed') await site.store.update(stored, { mail }).catch((error) => log.error('forms.update_failed', { message: stored, error }))
    }
    return form.success
  }

  const routes: PluginRoute[] = [
    { method: 'POST', path: 'send/*', access: 'public', maxBytes: LIMITS.bytes, handler: async ({ request, params: [id], visitor, user, clearCache, ...site }) => {
      const record = id.includes('.') ? null : await site.content.find(id)
      const form = record?.type === TYPE ? record.published : null
      const texts = textsFor(form?.language)
      const html = request.headers.get('accept')?.includes('text/html')
      try {
        if (!form) throw refuse(404, texts.changed)
        const message = await receive(site, id, form, new URLSearchParams(await request.text()), texts, visitor)
        return html ? page(request, 200, form.language, message, [], texts.goBack) : { message }
      } catch (error) {
        if (!html || !(error instanceof AppError)) throw error
        const fields = (error.details as { fields?: Record<string, string> })?.fields ?? {}
        const lines = ((form?.questions ?? []) as Json[]).flatMap((q) => (fields[q._key] ? [`${q.label}: ${fields[q._key]}`] : []))
        return page(request, error.status, form?.language, error.message, lines.length ? [...lines, texts.keep] : [], texts.goBack)
      }
    } },
    { method: 'GET', path: 'messages', access: 'editor', handler: async ({ request, store, sendMail }) => {
      const number = (name: string, most: number) => Math.min(most, Math.max(0, Math.trunc(Number(new URL(request.url).searchParams.get(name))) || 0))
      return { ...await store.list({ limit: number('limit', 100) || 30, offset: number('offset', 1e9) }), email: !!sendMail }
    } },
    { method: 'GET', path: 'messages/*', access: 'editor', handler: async ({ params: [id], store }) => {
      const message = await store.get(id)
      if (!message) throw notFound('Message')
      return message
    } },
    { method: 'POST', path: 'messages/*/seen', access: 'editor', handler: ({ params: [id], store }) => store.update(id, { seen: true }) },
    { method: 'DELETE', path: 'messages/*', access: 'editor', handler: async ({ params: [id], store }) => { if (!await store.remove(id)) throw notFound('Message') } },
  ]
  return { routes }
}
