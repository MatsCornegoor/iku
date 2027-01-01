'use client'
import { useChat } from '@ai-sdk/react'
import { getToolName, isToolUIPart, type ToolUIPart, type UITools } from 'ai'
import { ArrowRightIcon, ArrowUpIcon, CheckIcon, CircleAlertIcon, ImagesIcon, LanguagesIcon, LoaderCircleIcon, MessageCirclePlusIcon, MousePointerClickIcon, PaperclipIcon, SearchIcon, SquareIcon, SquarePenIcon, XIcon } from 'lucide-react'
import { type DragEvent, type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { DocumentRecord } from '../core/content-store.js'
import type { EditTarget } from '../core/editing.js'
import type { SentWith } from '../server/assistant.js'
import type { DocumentSummary } from '../server/summaries.js'
import { announceChange, api, change } from './api.js'
import { type Attached, type Attachments, droppedFiles, MAX_SEEN, useAttachments } from './attachments.js'
import { ASKS_EDITOR, chatOf, type ChatMessage, forgetChat, remember, replyForPublishing } from './chat.js'
import { Link, useStudio, useUser } from './context.js'
import { Markdown } from './markdown.js'
import { DocumentLink } from './open-document.js'
import { SummaryRow } from './summary-row.js'
import { Button, Icon, IconButton, type IconType, Notice } from './ui.js'
import { useApi, useSummary } from './use-data.js'

export interface AssistantProps {
  /** What is open next to the chat, sent along with every question. */
  beside?: Pick<SentWith, 'page' | 'document'>
  /** What someone clicked in the website, for the next question only. */
  selected?: { target: EditTarget; label: string } | null
  onDeselect?: () => void
  /** The bar above the chat, for its button. */
  bar?: HTMLElement | null
  /** Claude made or changed a document. */
  onChanged?: (document: { id: string; type: string }) => void
}

/** A conversation with Claude about the content. */
export function Assistant(props: AssistantProps) {
  const { id } = useUser()
  const [round, setRound] = useState(0)
  // The conversation is kept in the browser, so the server cannot show it.
  const inBrowser = useSyncExternalStore(() => () => {}, () => true, () => false)
  if (!inBrowser) return <div className="flex-1" />
  return <Conversation {...props} key={`${id}:${round}`} restart={() => { forgetChat(id); setRound(round + 1) }} />
}

function Conversation({ restart, beside, selected, onDeselect, bar, onChanged }: AssistantProps & { restart: () => void }) {
  const user = useUser()
  const [chat] = useState(() => chatOf(user.id))
  const { messages, sendMessage, status, stop, error, regenerate, addToolOutput } = useChat<ChatMessage>({ chat, experimental_throttle: 50 })
  const busy = status === 'submitted' || status === 'streaming'
  const attachments = useAttachments()
  const send = (text: string) => {
    const { files, pictures } = attachments.take()
    void sendMessage({ text: text || 'I added these files.', files: pictures, metadata: { sentAt: new Date().toString(), ...beside, ...(files.length && { files }), ...(selected && { selected: selected.target, about: selected.label }) } })
    onDeselect?.()
    remember(user.id)
  }

  // Follows the answer, unless someone scrolled up to read.
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight }, [messages, status])

  // The website follows the work right away. Not what was done before this was on screen.
  const last = messages.at(-1)
  const seen = useRef<Set<string>>(undefined)
  const changes = last?.role === 'assistant' ? last.parts.filter((p): p is AnyToolPart => isToolUIPart(p) && p.state === 'output-available' && /_(draft|translation)$/.test(p.type) && !!(p as AnyToolPart).output?.id) : []
  useEffect(() => {
    const before = seen.current
    seen.current = new Set(changes.map((p) => p.toolCallId))
    const fresh = changes.filter((p) => before && !before.has(p.toolCallId)).at(-1)
    if (!fresh) return
    announceChange()
    onChanged?.({ id: fresh.output.id, type: fresh.output.type })
  }, [changes.map((p) => p.toolCallId).join()])

  const composer = { selected: selected?.label, onDeselect, attachments }
  if (!last) return <DropZone attachments={attachments}><Start send={send} page={beside?.page} composer={composer} /></DropZone>
  const reason = last.role === 'assistant' ? last.metadata?.finishReason : undefined
  return (
    <DropZone attachments={attachments}>
      <h1 className="sr-only">Assistant</h1>
      {bar && createPortal(<IconButton label="New chat" icon={MessageCirclePlusIcon} onClick={() => { void stop(); restart() }} />, bar)}
      <div ref={scroller} onScroll={(e) => { const s = e.currentTarget; follow.current = s.scrollHeight - s.scrollTop - s.clientHeight < 80 }} className="min-h-0 flex-1 overflow-y-auto">
        <div role="log" aria-label="Conversation" aria-busy={busy} className="mx-auto max-w-[720px] space-y-7 px-4 pb-10 pt-3 @lg:px-6">
          {messages.map((m) => (
            <Message
              key={m.id} message={m} active={busy && m === last}
              answer={(tool, toolCallId, output) => { void addToolOutput({ tool: tool as never, toolCallId, output: output as never }); remember(user.id) }}
            />
          ))}
          {status === 'submitted' && last.role === 'user' && <Working label="Thinking…" />}
          {error && <Notice><span className="min-w-48 flex-1">{messageOf(error)}</span><Button onClick={() => void regenerate()}>Try again</Button></Notice>}
          {!busy && !error && reason === 'content-filter' && <Notice tone="warn">Claude cannot help with this request.</Notice>}
          {!busy && !error && reason === 'length' && <Notice tone="warn">This answer was too long and stops here.</Notice>}
          {/* It used all its steps: the last thing it did was use a tool. */}
          {!busy && !error && reason === 'tool-calls' && !last.parts.some((p) => ASKS_EDITOR.includes(p.type)) && <Notice tone="plain"><span className="flex-1">This is taking many steps.</span><Button onClick={() => send('Go on')}>Go on</Button></Notice>}
        </div>
      </div>
      <div className="mx-auto w-full max-w-[720px] shrink-0 px-4 pb-4 @lg:px-6 @lg:pb-6"><Composer {...composer} send={(text) => { follow.current = true; send(text) }} busy={busy} stop={() => void stop()} /></div>
    </DropZone>
  )
}

/** Errors from before the answer started come as the JSON of the API. */
function messageOf(error: Error): string {
  try { return JSON.parse(error.message).error.message } catch { return /fetch|network/i.test(error.message) ? 'Cannot reach the server. Check your connection.' : error.message }
}

type Selection = Pick<ComposerProps, 'selected' | 'onDeselect' | 'attachments'>
function Start({ send, page, composer }: { send: (text: string) => void; page?: string; composer: Selection }) {
  const { schema, documentHref, translations } = useStudio()
  const { name } = useUser()
  const { data } = useApi<{ items: DocumentSummary[] }>(`/documents?${new URLSearchParams({ limit: '5', type: schema.documentTypes.map((t) => t.name).join() })}`, { live: true })
  // The type people write most, as far as the names tell.
  const main = schema.documentTypes.find((t) => /post|article|news|blog/i.test(t.name)) ?? schema.documentTypes[0]
  const other = translations?.languages.find((l) => l.id !== translations.defaultLanguage)
  const ideas: [IconType, string][] = page ? [
    [CheckIcon, 'Check this page for mistakes'], [SquarePenIcon, 'Make the texts on this page shorter'], ...(other ? [[LanguagesIcon, `Translate this page to ${other.title}`] as [IconType, string]] : []),
  ] : [
    [SquarePenIcon, `Help me write a new ${main.title.toLowerCase()}`], [SearchIcon, 'What has not been published yet?'],
    other && translations!.types.includes(main.name) ? [LanguagesIcon, `Translate my latest ${main.title.toLowerCase()} to ${other.title}`] : [CheckIcon, `Check my latest ${main.title.toLowerCase()} for mistakes`],
  ]
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[720px] flex-col justify-center px-4 py-10 @lg:px-6 @lg:py-14">
        <h1 className="mb-7 text-balance text-2xl font-semibold tracking-tight @lg:text-[32px] @lg:leading-10">{page ? 'What shall we change on this page?' : `Hi ${name.split(' ')[0]}, what shall we work on?`}</h1>
        <Composer {...composer} send={send} autoFocus={!page} />
        <ul aria-label="Ideas" className="mt-4 flex flex-wrap gap-2">
          {ideas.map(([icon, text]) => <li key={text}><button type="button" onClick={() => send(text)} className="flex items-center gap-2 rounded-full border border-line px-3.5 py-1.5 text-soft hover:bg-hover hover:text-ink"><Icon icon={icon} />{text}</button></li>)}
        </ul>
        {!page && !!data?.items.length && (
          <section aria-label="Last edited" className="mt-14">
            <h2 className="mb-2 font-medium text-muted-foreground">Last edited</h2>
            <ul className="-mx-2.5">
              {data.items.map((item) => {
                const href = documentHref(item.type, item.id)
                return href && <li key={item.id}><Link href={href} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-hover"><SummaryRow item={item} showType showLanguage /></Link></li>
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

interface ComposerProps {
  send: (text: string) => void; busy?: boolean; stop?: () => void; autoFocus?: boolean
  selected?: string; onDeselect?: () => void; attachments: Attachments
}
function Composer({ send, busy, stop, autoFocus, selected, onDeselect, attachments }: ComposerProps) {
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const wasBusy = useRef(busy)
  useEffect(() => { if (autoFocus || (wasBusy.current && !busy)) field.current?.focus({ preventScroll: true }); wasBusy.current = busy }, [autoFocus, busy])
  useEffect(() => { if (selected) field.current?.focus({ preventScroll: true }) }, [selected])
  const picker = useRef<HTMLInputElement>(null)
  const sendable = !attachments.busy && (!!text.trim() || attachments.ready)
  const submit = () => { if (busy || !sendable) return; send(text.trim()); setText('') }
  const press = (e: KeyboardEvent) => {
    // Enter also confirms a character in Japanese and other languages.
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    submit()
  }
  return (
    <form onSubmit={(e) => { e.preventDefault(); submit() }} className="rounded-2xl border border-field-line bg-raised p-2 transition-colors focus-within:border-field-line-hover">
      {selected && (
        <div role="group" aria-label="Selected in the page" className="mb-2 flex min-w-0 items-center gap-1.5 rounded-xl bg-pressed py-1 pl-3 pr-1">
          <Icon icon={MousePointerClickIcon} className="size-4 text-muted-foreground" /><span className="min-w-0 flex-1 truncate font-medium">{selected}</span>
          <IconButton label="Clear selection" icon={XIcon} onClick={onDeselect} />
        </div>
      )}
      <AttachmentTiles attachments={attachments} />
      <div className="flex items-end gap-1.5">
        <input ref={picker} type="file" multiple hidden aria-label="Files for the message" onChange={(e) => { void attachments.add([...e.target.files ?? []].map((file) => ({ path: file.name, file }))); e.target.value = '' }} />
        <IconButton large mode="bleed" label="Add photos, files or a zip" icon={PaperclipIcon} onClick={() => picker.current?.click()} className="rounded-xl" />
      <textarea
        ref={field} rows={1} aria-label="Message to the assistant" placeholder={selected ? 'What should change here?' : 'Ask, write or change something'} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={press}
        onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); void attachments.add([...e.clipboardData.files].map((file) => ({ path: file.name, file }))) } }}
        className="field-sizing-content max-h-60 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 outline-none placeholder:text-faint"
      />
      {busy ? <IconButton large mode="default" label="Stop" icon={SquareIcon} onClick={stop} className="rounded-xl" />
        : <IconButton large mode="default" type="submit" label="Send" icon={ArrowUpIcon} disabled={!sendable} className="rounded-xl" />}
      </div>
    </form>
  )
}

/** Files can be dropped anywhere on the chat, also in folders. */
function DropZone({ attachments, children }: { attachments: Attachments; children: ReactNode }) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragEnter={(e) => { if (hasFiles(e)) { depth.current++; setOver(true) } }}
      onDragLeave={(e) => { if (hasFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false) } }}
      onDragOver={(e) => { if (hasFiles(e)) e.preventDefault() }}
      onDrop={(e) => { if (!hasFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); void attachments.add(droppedFiles(e.dataTransfer)) }}
    >
      {children}
      {over && <div className="pointer-events-none absolute inset-3 z-10 grid place-items-center rounded-2xl border-2 border-dashed border-field-line-hover bg-bg/90 text-base font-medium"><span className="flex items-center gap-2.5"><Icon icon={ImagesIcon} className="size-5" />Drop photos, a folder or a zip</span></div>}
    </div>
  )
}

const tile = 'relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-hover text-xs font-medium uppercase text-muted-foreground'
const extension = (name: string) => name.split('.').pop()

function AttachmentTiles({ attachments: { items, notice, busy, remove } }: { attachments: Attachments }) {
  if (!items.length && !notice && !busy) return null
  const done = items.filter((a) => a.state === 'done').length
  const failed = items.filter((a) => a.state === 'failed')
  return (
    <div role="group" aria-label="Added files" className="mb-2 space-y-2 px-1 pt-1">
      {items.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {items.map((a) => (
            <li key={a.key} title={a.error ? `${a.name}: ${a.error}` : a.name} className={`${tile} group ${a.state === 'failed' ? 'border-danger-line! bg-danger-tint!' : ''}`}>
              {a.preview ? <img src={a.preview} alt={a.name} className={`size-full object-cover ${a.state === 'done' ? '' : 'opacity-40'}`} /> : <span>{extension(a.name)}</span>}
              {(a.state === 'uploading' || a.state === 'waiting') && <Icon icon={LoaderCircleIcon} className="absolute size-4 animate-spin text-ink motion-reduce:animate-none" />}
              {a.state === 'failed' && <Icon icon={CircleAlertIcon} className="absolute size-4 text-danger" />}
              <button type="button" aria-label={`Leave out ${a.name}`} onClick={() => remove(a.key)} className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-solid text-on-solid opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"><Icon icon={XIcon} className="size-3" /></button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="text-sm text-muted-foreground">
        {busy ? (items.length ? `Uploading ${done} of ${items.length}…` : 'Opening…') : [done > 0 && `${done} ${done === 1 ? 'file' : 'files'} ready.`, done > MAX_SEEN && `Claude sees the first ${MAX_SEEN} pictures and the names of the rest.`].filter(Boolean).join(' ')}
      </p>
      {failed.length > 0 && <p className="text-sm text-danger">{failed.length === 1 ? `${failed[0].name}: ${failed[0].error}` : `${failed.length} files could not be uploaded. ${failed[0].error}`}</p>}
      {notice && <p className="text-sm text-muted-foreground">{notice}</p>}
    </div>
  )
}

/** The files in a message that was sent. */
function SentFiles({ files }: { files: Attached[] }) {
  const shown = files.slice(0, files.length > 8 ? 7 : 8)
  return (
    <ul aria-label="Files" className="mb-2 ml-auto flex max-w-[85%] flex-wrap justify-end gap-2">
      {shown.map((f) => <li key={f.id} title={f.name}><a href={f.url} target="_blank" rel="noreferrer" className={tile}>{f.type.startsWith('image/') ? <img src={f.url} alt={f.name} loading="lazy" className="size-full object-cover" /> : extension(f.name)}</a></li>)}
      {files.length > shown.length && <li className={tile}>+{files.length - shown.length}</li>}
    </ul>
  )
}

const Working = ({ label }: { label: string }) => <p className="flex items-center gap-2 text-muted-foreground"><Icon icon={LoaderCircleIcon} className="size-4 animate-spin motion-reduce:animate-none" />{label}</p>

type Answer = (tool: string, toolCallId: string, output: unknown) => void
function Message({ message, active, answer }: { message: ChatMessage; active: boolean; answer: Answer }) {
  if (message.role === 'user') {
    return <div>{!!message.metadata?.files?.length && <SentFiles files={message.metadata.files} />}<div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-pressed px-4 py-2.5 text-base leading-6 [overflow-wrap:anywhere]"><span className="sr-only">You: </span>{message.metadata?.about && <span className="mb-1 flex items-center gap-1.5 text-sm text-muted-foreground"><Icon icon={MousePointerClickIcon} className="size-3.5" /><span className="truncate">{message.metadata.about}</span></span>}{message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('')}</div></div>
  }
  const last = message.parts.at(-1)
  const quiet = !last || last.type === 'step-start' || (last.type === 'reasoning' && !last.text) || (isToolUIPart(last) && last.state === 'output-available')
  return (
    <div className="space-y-3">
      <span className="sr-only">Assistant: </span>
      {message.parts.map((part, i) => {
        if (part.type === 'text') return part.text.trim() && <Markdown key={i} text={part.text} />
        // What Claude tells about its progress between two steps.
        if (part.type === 'reasoning') return part.text.trim() && <p key={i} className="text-muted-foreground">{part.text}</p>
        if (!isToolUIPart(part)) return null
        return ASKS_EDITOR.includes(part.type) ? <AskToPublish key={part.toolCallId} part={part as AnyToolPart} answer={answer} /> : <Step key={part.toolCallId} part={part as AnyToolPart} active={active} />
      })}
      {active && quiet && <Working label="Thinking…" />}
    </div>
  )
}

type AnyToolPart = ToolUIPart<UITools> & { input?: any; output?: any }
const STEPS: Record<string, [doing: string, done: string]> = {
  find_files: ['Looking for files', 'Looked for files'], find_documents: ['Looking for documents', 'Looked for documents'], query_content: ['Searching the content', 'Searched the content'], get_document: ['Reading', 'Read'],
  create_draft: ['Writing a new draft', 'Made a draft'], update_draft: ['Changing the draft', 'Changed the draft'], start_translation: ['Starting a translation', 'Started a translation'],
}

/** One thing Claude did. Changes stand out, because someone may want to look at them. */
function Step({ part, active }: { part: AnyToolPart; active: boolean }) {
  const { documentHref } = useStudio()
  const name = getToolName(part)
  const [doing, done] = STEPS[name] ?? [name, name]
  const output = part.state === 'output-available' ? part.output : undefined
  if (part.state === 'output-error' || output?.error) return <p className="flex items-center gap-2 text-muted-foreground"><Icon icon={CircleAlertIcon} />{doing}: this did not work{output?.error ? `. ${output.error}` : ''}</p>
  if (!output) return active ? <Working label={`${doing}…`} /> : <p className="text-muted-foreground">{doing}: stopped</p>
  const href = output.id && documentHref(output.type, output.id)
  if (!href || name === 'get_document') return <p className="flex items-center gap-2 text-muted-foreground"><Icon icon={CheckIcon} />{done}{name === 'get_document' && href && <DocumentLink type={output.type} id={output.id} className="truncate underline-offset-3 hover:underline">{output.title}</DocumentLink>}</p>
  return (
    <DocumentLink type={output.type} id={output.id} className="flex items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 hover:bg-hover">
      <Icon icon={name === 'start_translation' ? LanguagesIcon : SquarePenIcon} className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{output.title}</span><span className="block text-muted-foreground">{done}{output.problems?.length ? `, ${output.problems.length} ${output.problems.length === 1 ? 'thing' : 'things'} to fix before publishing` : ''}</span></span>
      <span className="flex items-center gap-1 text-soft">Open<Icon icon={ArrowRightIcon} /></span>
    </DocumentLink>
  )
}

/** The only way from a chat to the website: someone presses this button, and their browser asks for it. */
function AskToPublish({ part, answer }: { part: AnyToolPart; answer: Answer }) {
  const publishing = getToolName(part) === 'publish_document'
  const { id, type } = part.input ?? {}
  const waiting = part.state === 'input-available'
  const summary = useSummary(waiting || part.output?.done ? id : undefined)
  const { schema } = useStudio()
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState<string>()
  const reply = (output: unknown) => answer(getToolName(part), part.toolCallId, output)
  const go = async () => {
    setBusy(true)
    try {
      const { rev } = await api<DocumentRecord>(`/documents/${encodeURIComponent(id)}`)
      await change(`/documents/${encodeURIComponent(id)}/${publishing ? 'publish' : 'unpublish'}`, { method: 'POST', body: { rev } })
      announceChange()
      // Without the title, which can come from a private field.
      reply({ done: true })
    } catch (error) {
      setReason((error as Error).message)
      reply(replyForPublishing(schema.getDocument(type), error as Error))
    } finally { setBusy(false) }
  }
  if (part.state === 'input-streaming') return <Working label="Preparing…" />
  if (!waiting) {
    const { done, error } = part.output ?? {}
    return <p className="flex items-center gap-2 text-muted-foreground"><Icon icon={done ? CheckIcon : CircleAlertIcon} />{done ? `${publishing ? 'Published' : 'Taken offline'}: ${summary?.preview.title ?? '…'}` : error ? `Not ${publishing ? 'published' : 'taken offline'}. ${reason ?? error}` : publishing ? 'You chose not to publish' : 'You chose to keep it online'}</p>
  }
  const title = summary === null ? 'This document no longer exists' : summary?.preview.title ?? '…'
  return (
    <section aria-label={publishing ? 'Publish?' : 'Take offline?'} className="rounded-xl border border-line bg-raised p-4">
      <p className="text-muted-foreground">{publishing ? 'Publish this on the website?' : 'Take this off the website?'}</p>
      <p className="mb-4 text-base font-medium">{summary ? <DocumentLink type={type} id={id} className="underline-offset-3 hover:underline">{title}</DocumentLink> : title}</p>
      <div className="flex gap-2">
        <Button mode="default" tone={publishing ? 'default' : 'critical'} disabled={busy || !summary} onClick={() => void go()}>{publishing ? 'Publish' : 'Take offline'}</Button>
        <Button mode="bleed" disabled={busy} onClick={() => reply({ done: false, reason: 'The editor chose not to do this now.' })}>Not now</Button>
      </div>
    </section>
  )
}
