'use client'
import { getToolName, isToolUIPart, type ToolUIPart, type UITools } from 'ai'
import { ArrowRightIcon, CheckIcon, CircleAlertIcon, LanguagesIcon, LoaderCircleIcon, MousePointerClickIcon, SquarePenIcon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { DocumentRecord } from '../core/content-store.js'
import { announceChange, api, change } from './api.js'
import { ASKS_EDITOR, type ChatMessage, replyForPublishing } from './chat.js'
import { SentFiles } from './chat-files.js'
import { useStudio } from './context.js'
import { Markdown } from './markdown.js'
import { DocumentLink } from './open-document.js'
import { Button, Icon, type IconType } from './ui.js'
import { useSummary } from './use-data.js'

export type AnyToolPart = ToolUIPart<UITools> & { input?: any; output?: any }
/** Gives the result of a tool that waits for a button. */
type Answer = (tool: string, toolCallId: string, output: unknown) => void

/** One message of the editor, or an answer of Claude with everything it did for it. */
export function Message({ message, active, answer }: { message: ChatMessage; active: boolean; answer: Answer }) {
  if (message.role === 'user') return <Question message={message} />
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
        return ASKS_EDITOR.includes(part.type)
          ? <AskToPublish key={part.toolCallId} part={part as AnyToolPart} answer={answer} />
          : <Step key={part.toolCallId} part={part as AnyToolPart} active={active} />
      })}
      {active && quiet && <Working label="Thinking…" />}
    </div>
  )
}

function Question({ message: { metadata, parts } }: { message: ChatMessage }) {
  return (
    <div>
      {!!metadata?.files?.length && <SentFiles files={metadata.files} />}
      <div className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap rounded-2xl bg-pressed px-4 py-2.5 text-base leading-6 [overflow-wrap:anywhere]">
        <span className="sr-only">You: </span>
        {metadata?.about && (
          <span className="mb-1 flex items-center gap-1.5 text-sm text-muted-foreground">
            <Icon icon={MousePointerClickIcon} className="size-3.5" /><span className="truncate">{metadata.about}</span>
          </span>
        )}
        {parts.map((p) => (p.type === 'text' ? p.text : '')).join('')}
      </div>
    </div>
  )
}

export const Working = ({ label }: { label: string }) => (
  <p className="flex items-center gap-2 text-muted-foreground">
    <Icon icon={LoaderCircleIcon} className="size-4 animate-spin motion-reduce:animate-none" />{label}
  </p>
)

/** One line about something that is over. */
const Outcome = ({ icon, children }: { icon: IconType; children: ReactNode }) => (
  <p className="flex items-center gap-2 text-muted-foreground"><Icon icon={icon} />{children}</p>
)

const STEPS: Record<string, [doing: string, done: string]> = {
  find_files: ['Looking for files', 'Looked for files'],
  find_documents: ['Looking for documents', 'Looked for documents'],
  query_content: ['Searching the content', 'Searched the content'],
  get_document: ['Reading', 'Read'],
  create_draft: ['Writing a new draft', 'Made a draft'],
  update_draft: ['Changing the draft', 'Changed the draft'],
  start_translation: ['Starting a translation', 'Started a translation'],
}

/** One thing Claude did. Changes stand out, because someone may want to look at them. */
function Step({ part, active }: { part: AnyToolPart; active: boolean }) {
  const { documentHref } = useStudio()
  const name = getToolName(part)
  const [doing, done] = STEPS[name] ?? [name, name]
  const output = part.state === 'output-available' ? part.output : undefined
  if (part.state === 'output-error' || output?.error) {
    return <Outcome icon={CircleAlertIcon}>{doing}: this did not work{output?.error ? `. ${output.error}` : ''}</Outcome>
  }
  if (!output) return active ? <Working label={`${doing}…`} /> : <p className="text-muted-foreground">{doing}: stopped</p>
  const { id, type, title, problems } = output
  const href = id && documentHref(type, id)
  if (!href || name === 'get_document') {
    return (
      <Outcome icon={CheckIcon}>
        {done}
        {name === 'get_document' && href && <DocumentLink type={type} id={id} className="truncate underline-offset-3 hover:underline">{title}</DocumentLink>}
      </Outcome>
    )
  }
  const toFix = problems?.length ? `, ${problems.length} ${problems.length === 1 ? 'thing' : 'things'} to fix before publishing` : ''
  return (
    <DocumentLink type={type} id={id} className="flex items-center gap-3 rounded-xl border border-line bg-raised px-4 py-3 hover:bg-hover">
      <Icon icon={name === 'start_translation' ? LanguagesIcon : SquarePenIcon} className="size-4 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block text-muted-foreground">{done}{toFix}</span>
      </span>
      <span className="flex items-center gap-1 text-soft">Open<Icon icon={ArrowRightIcon} /></span>
    </DocumentLink>
  )
}

/** What the question about publishing says, for publishing and for taking offline. */
const PUBLISH = {
  label: 'Publish?', question: 'Publish this on the website?', button: 'Publish', tone: 'default',
  done: 'Published', failed: 'Not published', refused: 'You chose not to publish',
} as const
const UNPUBLISH = {
  label: 'Take offline?', question: 'Take this off the website?', button: 'Take offline', tone: 'critical',
  done: 'Taken offline', failed: 'Not taken offline', refused: 'You chose to keep it online',
} as const

/** The only way from a chat to the website: someone presses this button, and their browser asks for it. */
function AskToPublish({ part, answer }: { part: AnyToolPart; answer: Answer }) {
  const publishing = getToolName(part) === 'publish_document'
  const words = publishing ? PUBLISH : UNPUBLISH
  const { id, type } = part.input ?? {}
  const waiting = part.state === 'input-available'
  const summary = useSummary(waiting || part.output?.done ? id : undefined)
  const { schema } = useStudio()
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState<string>()
  const reply = (output: unknown) => answer(getToolName(part), part.toolCallId, output)
  const go = async () => {
    const path = `/documents/${encodeURIComponent(id)}`
    setBusy(true)
    try {
      const { rev } = await api<DocumentRecord>(path)
      await change(`${path}/${publishing ? 'publish' : 'unpublish'}`, { method: 'POST', body: { rev } })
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
    if (done) return <Outcome icon={CheckIcon}>{`${words.done}: ${summary?.preview.title ?? '…'}`}</Outcome>
    return <Outcome icon={CircleAlertIcon}>{error ? `${words.failed}. ${reason ?? error}` : words.refused}</Outcome>
  }
  const title = summary === null ? 'This document no longer exists' : summary?.preview.title ?? '…'
  return (
    <section aria-label={words.label} className="rounded-xl border border-line bg-raised p-4">
      <p className="text-muted-foreground">{words.question}</p>
      <p className="mb-4 text-base font-medium">
        {summary ? <DocumentLink type={type} id={id} className="underline-offset-3 hover:underline">{title}</DocumentLink> : title}
      </p>
      <div className="flex gap-2">
        <Button mode="default" tone={words.tone} disabled={busy || !summary} onClick={() => void go()}>{words.button}</Button>
        <Button mode="bleed" disabled={busy} onClick={() => reply({ done: false, reason: 'The editor chose not to do this now.' })}>Not now</Button>
      </div>
    </section>
  )
}
