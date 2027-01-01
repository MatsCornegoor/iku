'use client'
import { InboxIcon, Trash2Icon } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { StoredItem } from '../../core/plugin-store.js'
import { change, relativeTime } from '../../studio/api.js'
import { type DocumentBadgeComponent, definePlugin } from '../../studio/config.js'
import { Link, navigate } from '../../studio/context.js'
import { type PaneRouter, rowClass, structureTool } from '../../studio/structure-tool.js'
import { Badge, Button, Dialog, Loading, Notice, TextLink, type Tone, useToast } from '../../studio/ui.js'
import { useApi } from '../../studio/use-data.js'
import { TYPE } from './index.js'
import type { Answer, Message } from './server.js'

type Item = Omit<StoredItem, 'value'> & { value: Message }
const API = '/plugins/forms/messages'
const MAIL: Record<Message['mail'], [label: string, tone: Tone, title: string] | null> = {
  sent: ['Emailed', 'positive', 'Sent to the addresses in the form'],
  failed: ['Email failed', 'critical', 'It could not be emailed. The log of the server says why.'],
  limit: ['Not emailed', 'caution', 'There were too many emails at that moment, so this one is only here.'],
  // Without Resend, or without addresses. Both are fine.
  off: null,
  none: null,
}
/** Who sent it, as far as the form asked. */
const senderOf = ({ answers }: Message) => ['name', 'email', 'phone', 'text', 'long'].flatMap((type) => answers.filter((a) => a.type === type && a.answer))[0]?.answer || 'Message'
const PAGE = 30

function Messages({ router }: { router: PaneRouter }) {
  const [page, setPage] = useState(0)
  const { data, error, reload } = useApi<{ items: Item[]; total: number }>(`${API}?limit=${PAGE}&offset=${page * PAGE}`, { live: true })
  return (
    <section aria-label="Messages" className="space-y-2 p-2">
      {error && <Notice><span className="flex-1">{error.message}</span><Button onClick={reload}>Try again</Button></Notice>}
      {!data && !error && <Loading />}
      {data && !data.total && <p className="px-4 py-8 text-center text-muted-foreground">No messages yet</p>}
      <ul className="space-y-px">
        {data?.items.map(({ id, createdAt, value }) => {
          const open = router.child?.id === id
          return (
            <li key={id}>
              <Link href={router.childHref({ id, params: {} })} aria-current={open ? 'page' : undefined} className={rowClass(open && 'active')}>
                <span className={`size-2 shrink-0 rounded-full ${value.seen ? '' : 'bg-brand'}`} />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate ${value.seen ? '' : 'font-semibold text-ink'}`}>{!value.seen && <span className="sr-only">New: </span>}{senderOf(value)}</span>
                  <span className="block truncate text-muted-foreground">{value.title}</span>
                </span>
                <time dateTime={new Date(createdAt).toISOString()} className="shrink-0 text-muted-foreground">{relativeTime(createdAt)}</time>
              </Link>
            </li>
          )
        })}
      </ul>
      {data && data.total > PAGE && (
        <div className="flex items-center justify-center gap-2 pt-2">
          <Button disabled={!page} onClick={() => setPage(page - 1)}>Newer</Button>
          <span className="text-muted-foreground">{page * PAGE + 1}–{page * PAGE + data.items.length} of {data.total}</span>
          <Button disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Older</Button>
        </div>
      )}
    </section>
  )
}

function OneMessage({ options: { id }, router }: { options: { id: string }; router: PaneRouter }) {
  const path = `${API}/${encodeURIComponent(id)}`
  const { data, error } = useApi<Item>(path)
  const [asking, setAsking] = useState(false)
  const [problem, setProblem] = useState<string>()
  const toast = useToast()
  const unseen = data?.value.seen === false
  // The list is refreshed along with it. Not being able to do this is no reason to bother anyone.
  useEffect(() => { if (unseen) change(`${path}/seen`, { method: 'POST' }).catch(() => {}) }, [unseen, path])
  if (error) return <div className="p-5"><Notice>{error.message}</Notice></div>
  if (!data) return <Loading />
  const { value, createdAt } = data
  const mail = MAIL[value.mail]
  const remove = async () => {
    try { await change(path, { method: 'DELETE' }); navigate(router.backHref); toast('Message deleted') } catch (e) { setProblem((e as Error).message) }
  }
  return (
    <article aria-label="Message" className="p-5">
      <header className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 basis-48 text-muted-foreground"><span className="block font-medium text-ink">{value.title}</span><time dateTime={new Date(createdAt).toISOString()}>{new Date(createdAt).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' })}</time></p>
        {mail && <Badge tone={mail[1]} title={mail[2]}>{mail[0]}</Badge>}
        <Button tone="critical" icon={Trash2Icon} onClick={() => setAsking(true)}>Delete</Button>
      </header>
      <dl className="max-w-2xl space-y-5">{value.answers.map((a, i) => <div key={i}><dt className="text-muted-foreground">{a.question}</dt><dd className="whitespace-pre-wrap text-[15px]/6 wrap-anywhere"><Shown {...a} /></dd></div>)}</dl>
      {asking && (
        <Dialog title="Delete this message?" onClose={() => setAsking(false)} footer={<><Button mode="bleed" onClick={() => setAsking(false)}>Cancel</Button><Button mode="default" tone="critical" onClick={() => void remove()}>Delete</Button></>}>
          <p>It is gone for good. An email with it stays in the inbox.</p>
          {problem && <div className="mt-3"><Notice>{problem}</Notice></div>}
        </Dialog>
      )}
    </article>
  )
}

const Shown = ({ type, answer }: Answer) => typeof answer === 'boolean' ? (answer ? 'Yes' : 'No') : !answer ? <span className="text-muted-foreground">Not filled in</span>
  : type === 'email' ? <TextLink href={`mailto:${encodeURIComponent(answer)}`}>{answer}</TextLink> : type === 'phone' ? <TextLink href={`tel:${answer.replace(/[^+\d]/g, '')}`}>{answer}</TextLink> : answer

/** In a form that has addresses, when nothing can be sent to them. */
const noEmail = (dev: boolean): DocumentBadgeComponent => function NoEmail({ draft }) {
  const { data } = useApi<{ email: boolean }>(draft.recipients?.length ? `${API}?limit=1` : null)
  return data?.email === false ? { label: 'No email', tone: 'caution', title: `These messages are not emailed yet. ${dev ? 'Set RESEND_API_KEY and EMAIL_FROM.' : 'Ask whoever manages this site.'}` } : null
}
const BADGE = { dev: noEmail(true), plain: noEmail(false) }

export default definePlugin({
  name: 'forms',
  plugins: [structureTool({
    name: 'forms', title: 'Forms', ownTypes: [TYPE],
    structure: (S) => S.list().title('Forms').items([
      S.listItem().title('Messages').icon(InboxIcon).child(S.component(Messages).title('Messages').child((id) => S.component(OneMessage).id(id).title('Message').options({ id }))),
      S.documentTypeListItem(TYPE).title('All forms'),
    ]),
  })],
  document: { badges: (previous, { schemaType, dev }) => (schemaType === TYPE ? [...previous, dev ? BADGE.dev : BADGE.plain] : previous) },
})()
