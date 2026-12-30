'use client'
import { CheckIcon, CopyIcon, KeyRoundIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import type { AccessKey } from '../core/auth.js'
import { api } from './api.js'
import { useStudio } from './context.js'
import { PageSection } from './tool-page.js'
import { Button, Dialog, IconButton, Notice, useToast } from './ui.js'
import { useApi } from './use-data.js'

const day = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

/** Personal keys, for apps that work on the content through MCP. */
export function KeysSettings() {
  const { title } = useStudio()
  const toast = useToast()
  const { data, error, reload } = useApi<{ items: AccessKey[] }>('/keys')
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'made'; key: string } | { kind: 'remove'; item: AccessKey } | null>(null)
  const [problem, setProblem] = useState<string>()
  const close = () => { setDialog(null); setProblem(undefined) }
  const attempt = async (work: () => Promise<void>) => { setProblem(undefined); try { await work(); reload() } catch (e) { setProblem((e as Error).message) } }
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const body = Object.fromEntries(new FormData(e.currentTarget))
    void attempt(async () => setDialog({ kind: 'made', key: (await api<{ key: string }>('/keys', { method: 'POST', body })).key }))
  }
  const name = title.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'website'
  const command = (key: string) => `claude mcp add --transport http ${name} ${window.location.origin}/api/cms/mcp --header "Authorization: Bearer ${key}"`

  return (
    <PageSection title="Claude Code and other apps" description="Let an app work on the content in your name, over MCP. It can only make and change drafts. Publishing stays here." action={<Button mode="default" icon={KeyRoundIcon} onClick={() => setDialog({ kind: 'add' })}>New key</Button>}>
      {error && <Notice>{error.message}</Notice>}
      {data && (data.items.length ? (
        <ul className="divide-y divide-line rounded-md border border-line">
          {data.items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 p-3">
              <span className="min-w-40 flex-1"><span className="block font-medium">{item.name}</span><span className="block text-muted-foreground">{item.start}… · Made {day(item.createdAt)} · {item.usedAt ? `Last used ${day(item.usedAt)}` : 'Not used yet'}</span></span>
              <Button tone="critical" aria-label={`Remove ${item.name}`} onClick={() => setDialog({ kind: 'remove', item })}>Remove</Button>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-md border border-line p-3 text-muted-foreground">You have no keys yet.</p>)}

      {dialog?.kind === 'add' && (
        <Dialog title="New key" onClose={close} footer={<><Button mode="bleed" onClick={close}>Cancel</Button><Button mode="default" type="submit" form="key-form">Make key</Button></>}>
          <form id="key-form" onSubmit={add} className="space-y-4 font-medium">
            <label className="block">Name<input name="name" required maxLength={60} autoFocus placeholder="Claude Code on my laptop" className="control mt-1 font-normal" /></label>
            {problem && <Notice>{problem}</Notice>}
          </form>
        </Dialog>
      )}
      {dialog?.kind === 'made' && (
        <Dialog title="Your key" onClose={close} footer={<Button mode="default" onClick={close}>Done</Button>}>
          <div className="space-y-4">
            <p>Copy it now: it is shown only once. Whoever has this key can read all drafts and change them in your name.</p>
            <Copyable label="Key" text={dialog.key} />
            <p>For Claude Code, run this in the folder where you want to use it:</p>
            <Copyable label="Command for Claude Code" text={command(dialog.key)} />
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'remove' && (
        <Dialog title={`Remove ${dialog.item.name}?`} onClose={close} footer={<><Button mode="bleed" onClick={close}>Cancel</Button><Button mode="default" tone="critical" onClick={() => void attempt(async () => { await api(`/keys/${dialog.item.id}`, { method: 'DELETE' }); close(); toast('Key removed') })}>Remove</Button></>}>
          <p>Apps that use this key can no longer reach the content. What they made stays.</p>
          {problem && <div className="mt-3"><Notice>{problem}</Notice></div>}
        </Dialog>
      )}
    </PageSection>
  )
}

function Copyable({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false)
  const toast = useToast()
  const copy = () => navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) }, () => toast('Copying did not work. Select the text instead.', 'danger'))
  return (
    <div className="flex items-start gap-1 rounded-md border border-line bg-hover p-1 pl-3">
      <code aria-label={label} className="min-w-0 flex-1 select-all break-all py-1.5 text-sm">{text}</code>
      <IconButton mode="bleed" label={copied ? 'Copied' : `Copy ${label.toLowerCase()}`} icon={copied ? CheckIcon : CopyIcon} onClick={() => void copy()} />
    </div>
  )
}
