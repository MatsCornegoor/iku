'use client'
import { ArrowUpIcon, MousePointerClickIcon, PaperclipIcon, SquareIcon, XIcon } from 'lucide-react'
import { type ClipboardEvent, type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import type { Attachments } from './attachments.js'
import { AttachmentTiles } from './chat-files.js'
import { Icon, IconButton } from './ui.js'

interface ComposerProps {
  send: (text: string) => void
  busy?: boolean
  stop?: () => void
  autoFocus?: boolean
  /** What someone clicked in the website, in words. */
  selected?: string
  onDeselect?: () => void
  attachments: Attachments
}

/** Where someone writes a message, with what goes along with it. */
export function Composer({ send, busy, stop, autoFocus, selected, onDeselect, attachments }: ComposerProps) {
  const [text, setText] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const wasBusy = useRef(busy)
  useEffect(() => {
    if (autoFocus || (wasBusy.current && !busy)) field.current?.focus({ preventScroll: true })
    wasBusy.current = busy
  }, [autoFocus, busy])
  useEffect(() => { if (selected) field.current?.focus({ preventScroll: true }) }, [selected])
  const picker = useRef<HTMLInputElement>(null)
  const add = (files: Iterable<File>) => void attachments.add([...files].map((file) => ({ path: file.name, file })))

  const sendable = !attachments.busy && (!!text.trim() || attachments.ready)
  const submit = (e: FormEvent | KeyboardEvent) => {
    e.preventDefault()
    if (busy || !sendable) return
    send(text.trim())
    setText('')
  }
  const press = (e: KeyboardEvent) => {
    // Enter also confirms a character in Japanese and other languages.
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) submit(e)
  }
  const paste = (e: ClipboardEvent) => {
    if (!e.clipboardData.files.length) return
    e.preventDefault()
    add(e.clipboardData.files)
  }
  return (
    <form onSubmit={submit} className="rounded-2xl border border-field-line bg-raised p-2 transition-colors focus-within:border-field-line-hover">
      {selected && (
        <div role="group" aria-label="Selected in the page" className="mb-2 flex min-w-0 items-center gap-1.5 rounded-xl bg-pressed py-1 pl-3 pr-1">
          <Icon icon={MousePointerClickIcon} className="size-4 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate font-medium">{selected}</span>
          <IconButton label="Clear selection" icon={XIcon} onClick={onDeselect} />
        </div>
      )}
      <AttachmentTiles attachments={attachments} />
      <div className="flex items-end gap-1.5">
        <input
          ref={picker} type="file" multiple hidden aria-label="Files for the message"
          onChange={(e) => { add(e.target.files ?? []); e.target.value = '' }}
        />
        <IconButton
          large mode="bleed" label="Add photos, files or a zip" icon={PaperclipIcon}
          onClick={() => picker.current?.click()} className="rounded-xl"
        />
        <textarea
          ref={field} rows={1} aria-label="Message to the assistant" value={text}
          placeholder={selected ? 'What should change here?' : 'Ask, write or change something'}
          onChange={(e) => setText(e.target.value)} onKeyDown={press} onPaste={paste}
          className="field-sizing-content max-h-60 min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 outline-none placeholder:text-faint"
        />
        {busy ? <IconButton large mode="default" label="Stop" icon={SquareIcon} onClick={stop} className="rounded-xl" />
          : <IconButton large mode="default" type="submit" label="Send" icon={ArrowUpIcon} disabled={!sendable} className="rounded-xl" />}
      </div>
    </form>
  )
}
