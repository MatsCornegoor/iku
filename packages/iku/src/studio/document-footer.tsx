'use client'
import { EllipsisIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { relativeTime } from './api.js'
import type { ActionDialog, DocumentActionComponent, DocumentActionProps, DocumentBadgeComponent, DocumentInspector } from './config.js'
import { historyInspector } from './history.js'
import { Badge, Button, Dialog, IconButton, Menu, Tooltip } from './ui.js'

/** Below a document: whether it is saved, and what can be done with it. */
export function StatusBar({ info, actions, badges }: { info: DocumentActionProps; actions: DocumentActionComponent[]; badges: DocumentBadgeComponent[] }) {
  const { record, saveState } = info
  return (
    <>
      <SaveStatus state={saveState} updatedAt={record?.updatedAt} published={!!record?.published && !record.hasChanges} />
      <Badges badges={badges} info={info} />
      <span className="flex-1" />
      <Actions actions={actions} info={info} />
    </>
  )
}

/** Below an older version. */
export function RestoreBar({ inspectors, disabled, setParams, restore }: {
  inspectors: DocumentInspector[]; disabled: boolean; setParams: (patch: Record<string, string | undefined>) => void; restore: () => void
}) {
  return (
    <>
      <p className="min-w-0 flex-1 truncate pl-2 text-muted-foreground">Restoring changes the draft, not what is live</p>
      {inspectors.includes(historyInspector) && (
        <IconButton label="Other versions" icon={historyInspector.icon} onClick={() => setParams({ inspect: historyInspector.name })} />
      )}
      <Button onClick={() => setParams({ version: undefined })}>Back to current</Button>
      <Button mode="default" disabled={disabled} onClick={restore}>Restore this version</Button>
    </>
  )
}

function SaveStatus({ state, updatedAt, published }: { state: string; updatedAt?: number; published: boolean }) {
  // "5 minutes ago" has to move on by itself.
  const [, tick] = useState(0)
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(timer) }, [])
  const saved = updatedAt ? `${published ? 'Published' : 'Edited'} ${relativeTime(updatedAt)}` : 'Not saved yet'
  const text = state === 'dirty' || state === 'saving' ? 'Saving…' : state !== 'saved' ? 'Not saved' : saved
  return <p role="status" className={`truncate pl-2 ${state === 'error' || state === 'conflict' ? 'text-danger' : 'text-muted-foreground'}`}>{text}</p>
}

function Badges({ badges, info }: { badges: DocumentBadgeComponent[]; info: DocumentActionProps }) {
  return badges.map((badge) => badge(info)).map((b, i) => b && <Badge key={i} tone={b.tone} title={b.title}>{b.label}</Badge>)
}

/** The first action is the button, the others are in the menu next to it. */
function Actions({ actions, info }: { actions: DocumentActionComponent[]; info: DocumentActionProps }) {
  // Actions are hooks. The list never changes while this is mounted, so their order is stable.
  const [main, ...rest] = actions.flatMap((action) => action(info) ?? [])
  const latest = [main, ...rest].filter(Boolean)
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const hit = latest.find((a) => a.shortcut && !a.disabled && matches(a.shortcut, e))
      if (hit) { e.preventDefault(); hit.onHandle() }
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  })
  const keys = main?.shortcut && <kbd className="font-sans text-muted-foreground">{main.shortcut}</kbd>
  return (
    <>
      {main && (
        <Tooltip text={(main.title || keys) && <>{main.title} {keys}</>}>
          <Button mode="default" tone={main.tone} icon={main.icon} disabled={main.disabled} onClick={main.onHandle}>{main.label}</Button>
        </Tooltip>
      )}
      {rest.length > 0 && (
        <Menu
          side="top-end" trigger={(p) => <IconButton label="Document actions" icon={EllipsisIcon} {...p} />}
          items={rest.map((a) => ({
            label: a.label, icon: a.icon, danger: a.tone === 'critical', disabled: a.disabled, hint: a.shortcut, onSelect: a.onHandle,
          }))}
        />
      )}
      {latest.map(({ dialog, label }) => dialog && <ActionWindow key={label} dialog={dialog} />)}
    </>
  )
}

function ActionWindow({ dialog }: { dialog: ActionDialog }) {
  if (dialog.type !== 'confirm') return <Dialog title={dialog.title} onClose={dialog.onClose} footer={dialog.footer}>{dialog.content}</Dialog>
  const { title, message, tone, confirmLabel, onConfirm, onCancel } = dialog
  const buttons = <><Button mode="bleed" onClick={onCancel}>Cancel</Button><Button mode="default" tone={tone} onClick={onConfirm}>{confirmLabel}</Button></>
  return <Dialog title={title} onClose={onCancel} footer={buttons}>{message}</Dialog>
}

/** Compares physical keys, as Alt changes the character on many keyboards. */
function matches(shortcut: string, e: KeyboardEvent) {
  const keys = shortcut.toLowerCase().split('+')
  const key = keys.at(-1)!
  const held = e.ctrlKey === keys.includes('ctrl') && e.altKey === keys.includes('alt')
    && e.shiftKey === keys.includes('shift') && e.metaKey === keys.includes('cmd')
  return held && (e.key.toLowerCase() === key || e.code === `Key${key.toUpperCase()}`)
}
