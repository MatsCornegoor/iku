'use client'
import { useChat } from '@ai-sdk/react'
import { isToolUIPart } from 'ai'
import { CheckIcon, LanguagesIcon, MessageCirclePlusIcon, SearchIcon, SquarePenIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { EditTarget } from '../core/editing.js'
import { languageName } from '../core/translations.js'
import type { SentWith } from '../server/assistant.js'
import type { DocumentSummary } from '../server/summaries.js'
import { announceChange } from './api.js'
import { type Attachments, useAttachments } from './attachments.js'
import { ASKS_EDITOR, chatOf, type ChatMessage, forgetChat, remember } from './chat.js'
import { Composer } from './chat-composer.js'
import { DropZone } from './chat-files.js'
import { type AnyToolPart, Message, Working } from './chat-message.js'
import { Link, useStudio, useUser } from './context.js'
import { SummaryRow } from './summary-row.js'
import { Button, Icon, IconButton, type IconType, Notice } from './ui.js'
import { useApi } from './use-data.js'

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
    const metadata = {
      sentAt: new Date().toString(), ...beside, ...(files.length && { files }),
      ...(selected && { selected: selected.target, about: selected.label }),
    }
    void sendMessage({ text: text || 'I added these files.', files: pictures, metadata })
    onDeselect?.()
    remember(user.id)
  }
  const answer = (tool: string, toolCallId: string, output: unknown) => {
    void addToolOutput({ tool: tool as never, toolCallId, output: output as never })
    remember(user.id)
  }

  // Follows the answer, unless someone scrolled up to read.
  const scroller = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => { if (follow.current && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight }, [messages, status])
  const scrolled = () => {
    const { scrollHeight, scrollTop, clientHeight } = scroller.current!
    follow.current = scrollHeight - scrollTop - clientHeight < 80
  }

  const last = messages.at(-1)
  useNewDrafts(last, (document) => {
    announceChange()
    onChanged?.(document)
  })

  const composer = { selected: selected?.label, onDeselect, attachments }
  if (!last) return <DropZone attachments={attachments}><Start send={send} page={beside?.page} composer={composer} /></DropZone>
  return (
    <DropZone attachments={attachments}>
      <h1 className="sr-only">Assistant</h1>
      {bar && createPortal(<IconButton label="New chat" icon={MessageCirclePlusIcon} onClick={() => { void stop(); restart() }} />, bar)}
      <div ref={scroller} onScroll={scrolled} className="min-h-0 flex-1 overflow-y-auto">
        <div role="log" aria-label="Conversation" aria-busy={busy} className="mx-auto max-w-[720px] space-y-7 px-4 pb-10 pt-3 @lg:px-6">
          {messages.map((m) => <Message key={m.id} message={m} active={busy && m === last} answer={answer} />)}
          {status === 'submitted' && last.role === 'user' && <Working label="Thinking…" />}
          {error && <Notice><span className="min-w-48 flex-1">{messageOf(error)}</span><Button onClick={() => void regenerate()}>Try again</Button></Notice>}
          {!busy && !error && <Ending message={last} goOn={() => send('Go on')} />}
        </div>
      </div>
      <div className="mx-auto w-full max-w-[720px] shrink-0 px-4 pb-4 @lg:px-6 @lg:pb-6">
        <Composer {...composer} send={(text) => { follow.current = true; send(text) }} busy={busy} stop={() => void stop()} />
      </div>
    </DropZone>
  )
}

/** The website follows the work right away. Not what was done before this was on screen. */
function useNewDrafts(last: ChatMessage | undefined, onDraft: (document: { id: string; type: string }) => void) {
  const isDraft = (p: ChatMessage['parts'][number]): p is AnyToolPart =>
    isToolUIPart(p) && p.state === 'output-available' && /_(draft|translation)$/.test(p.type) && !!(p as AnyToolPart).output?.id
  const drafts = last?.role === 'assistant' ? last.parts.filter(isDraft) : []
  const seen = useRef<Set<string>>(undefined)
  useEffect(() => {
    const before = seen.current
    seen.current = new Set(drafts.map((p) => p.toolCallId))
    const fresh = drafts.filter((p) => before && !before.has(p.toolCallId)).at(-1)
    if (fresh) onDraft({ id: fresh.output.id, type: fresh.output.type })
  }, [drafts.map((p) => p.toolCallId).join()])
}

/** Why an answer stopped, when that was not because Claude was done. */
function Ending({ message, goOn }: { message: ChatMessage; goOn: () => void }) {
  const reason = message.role === 'assistant' ? message.metadata?.finishReason : undefined
  if (reason === 'content-filter') return <Notice tone="warn">Claude cannot help with this request.</Notice>
  if (reason === 'length') return <Notice tone="warn">This answer was too long and stops here.</Notice>
  // It used all its steps: the last thing it did was use a tool.
  if (reason !== 'tool-calls' || message.parts.some((p) => ASKS_EDITOR.includes(p.type))) return null
  return <Notice tone="plain"><span className="flex-1">This is taking many steps.</span><Button onClick={goOn}>Go on</Button></Notice>
}

/** Errors from before the answer started come as the JSON of the API. */
function messageOf(error: Error): string {
  try { return JSON.parse(error.message).error.message } catch {
    return /fetch|network/i.test(error.message) ? 'Cannot reach the server. Check your connection.' : error.message
  }
}

interface StartProps {
  send: (text: string) => void
  page?: string
  composer: { selected?: string; onDeselect?: () => void; attachments: Attachments }
}
/** An empty chat, with ideas for a first question. */
function Start({ send, page, composer }: StartProps) {
  const { schema, documentHref } = useStudio()
  const { name } = useUser()
  const query = new URLSearchParams({ limit: '5', type: schema.documentTypes.map((t) => t.name).join() })
  const { data } = useApi<{ items: DocumentSummary[] }>(`/documents?${query}`, { live: true })
  const ideas = useIdeas(!!page)
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full max-w-[720px] flex-col justify-center px-4 py-10 @lg:px-6 @lg:py-14">
        <h1 className="mb-7 text-balance text-2xl font-semibold tracking-tight @lg:text-[32px] @lg:leading-10">
          {page ? 'What shall we change on this page?' : `Hi ${name.split(' ')[0]}, what shall we work on?`}
        </h1>
        <Composer {...composer} send={send} autoFocus={!page} />
        <ul aria-label="Ideas" className="mt-4 flex flex-wrap gap-2">
          {ideas.map(([icon, text]) => (
            <li key={text}>
              <button
                type="button" onClick={() => send(text)}
                className="flex items-center gap-2 rounded-full border border-line px-3.5 py-1.5 text-soft hover:bg-hover hover:text-ink"
              ><Icon icon={icon} />{text}</button>
            </li>
          ))}
        </ul>
        {!page && !!data?.items.length && (
          <section aria-label="Last edited" className="mt-14">
            <h2 className="mb-2 font-medium text-muted-foreground">Last edited</h2>
            <ul className="-mx-2.5">
              {data.items.map((item) => {
                const href = documentHref(item.type, item.id)
                return href && (
                  <li key={item.id}>
                    <Link href={href} className="flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 hover:bg-hover">
                      <SummaryRow item={item} showType showLanguage />
                    </Link>
                  </li>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  )
}

function useIdeas(onPage: boolean): [IconType, string][] {
  const { schema, translations } = useStudio()
  const other = translations?.languages.find((l) => l.id !== translations.defaultLanguage)
  if (onPage) {
    return [
      [CheckIcon, 'Check this page for mistakes'],
      [SquarePenIcon, 'Make the texts on this page shorter'],
      ...(other ? [[LanguagesIcon, `Translate this page to ${languageName(other)}`] as [IconType, string]] : []),
    ]
  }
  // The type people write most, as far as the names tell.
  const main = schema.documentTypes.find((t) => /post|article|news|blog/i.test(t.name)) ?? schema.documentTypes[0]
  const latest = `my latest ${main.title.toLowerCase()}`
  return [
    [SquarePenIcon, `Help me write a new ${main.title.toLowerCase()}`],
    [SearchIcon, 'What has not been published yet?'],
    other && translations!.types.includes(main.name) ? [LanguagesIcon, `Translate ${latest} to ${languageName(other)}`] : [CheckIcon, `Check ${latest} for mistakes`],
  ]
}
