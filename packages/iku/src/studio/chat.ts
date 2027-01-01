import { Chat } from '@ai-sdk/react'
import { DefaultChatTransport, isToolUIPart, lastAssistantMessageIsCompleteWithToolCalls, type UIMessage } from 'ai'
import type { SentWith } from '../server/assistant.js'
import type { Attached } from './attachments.js'
import type { SchemaType } from '../core/schema/types.js'
import { announceChange, type ApiError } from './api.js'

export type ChatMessage = UIMessage<Omit<SentWith, 'files'> & { files?: Attached[]; finishReason?: string; about?: string }>
/** The tools that wait for a button in the browser. The server has the same list. */
export const ASKS_EDITOR = ['tool-publish_document', 'tool-unpublish_document']

/** What Claude hears when publishing or taking offline did not work. The editor sees the real reason next to the button. */
export function replyForPublishing(type: SchemaType | undefined, { code, message, details }: Pick<ApiError, 'message'> & Partial<ApiError>) {
  if (code === 'referenced') return { done: false, error: 'Other documents use this one' }
  // The reasons can have the value of a private field in them.
  if (type?.fields.some((f) => f.private)) return { done: false, error: 'Open it in the studio to see what is wrong' }
  const markers = details?.markers as { path: unknown[]; message: string }[] | undefined
  return { done: false, error: message, problems: markers?.map((m) => `${m.path.filter((p) => typeof p === 'string').join('.')}: ${m.message}`) }
}

/** The parts since the last time Claude was asked. */
const lastStep = (message: ChatMessage) => message.parts.slice(message.parts.findLastIndex((p) => p.type === 'step-start') + 1)

/** Hosts take requests of a few megabytes, and a browser stores about as much. */
const MAX_PICTURES = 3_000_000
/** The conversation without its oldest pictures, when there are too many. Claude is told that it no longer sees those. */
export function withRecentPictures(messages: ChatMessage[], max = MAX_PICTURES): ChatMessage[] {
  let left = max
  return messages.toReversed().map((m) => {
    const size = m.parts.reduce((sum, p) => sum + (p.type === 'file' ? p.url.length : 0), 0)
    if (!size) return m
    left -= size
    if (left >= 0) return m
    left = 0
    return { ...m, parts: m.parts.filter((p) => p.type !== 'file'), metadata: { ...m.metadata, files: m.metadata?.files?.map((f) => ({ ...f, seen: false })) } }
  }).reverse()
}

const key = (userId: string) => `iku.chat.${userId}`
let current: { userId: string; chat: Chat<ChatMessage> } | undefined

/** One conversation per tab. It stays while someone works in a document, and when the page is loaded again. */
export function chatOf(userId: string): Chat<ChatMessage> {
  if (current?.userId === userId) return current.chat
  let messages: ChatMessage[] = []
  try { messages = JSON.parse(sessionStorage.getItem(key(userId)) ?? '[]') } catch { /* Starts empty. */ }
  const chat: Chat<ChatMessage> = new Chat<ChatMessage>({
    messages,
    transport: new DefaultChatTransport<ChatMessage>({ api: '/api/cms/chat', prepareSendMessagesRequest: ({ messages }) => ({ body: { messages: withRecentPictures(messages) } }) }),
    // Goes on after an answer to a button. Not after other tools, or a stopped answer would start again by itself.
    sendAutomaticallyWhen: (options) => {
      const last = options.messages.at(-1)
      return last?.role === 'assistant' && lastStep(last).some((p) => ASKS_EDITOR.includes(p.type)) && lastAssistantMessageIsCompleteWithToolCalls(options)
    },
    onFinish: ({ message }) => {
      remember(userId)
      // Open previews show the new drafts.
      if (message.parts.some((p) => isToolUIPart(p) && /_(draft|translation)$/.test(p.type))) announceChange()
    },
  })
  current = { userId, chat }
  return chat
}

export function remember(userId: string) {
  if (current?.userId !== userId) return
  // A very long conversation may not fit. It then only lasts until the page is loaded again.
  try { sessionStorage.setItem(key(userId), JSON.stringify(withRecentPictures(current.chat.messages))) } catch { sessionStorage.removeItem(key(userId)) }
}

export function forgetChat(userId: string) {
  sessionStorage.removeItem(key(userId))
  current = undefined
}
