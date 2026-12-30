'use client'
import { GlobeOffIcon, GlobeIcon, CopyIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import type { ActionDialog, DocumentActionComponent } from './config.js'

/** The built-in actions. Each has an `action` name, so a config can replace or remove it. They are left out while there is nothing to do. */
const named = (action: string, component: DocumentActionComponent): DocumentActionComponent => Object.assign(component, { action })

export const PublishAction = named('publish', ({ record, errors, busy, saveState, operations }) => {
  const live = !!record?.published && !record.hasChanges && saveState === 'saved'
  return {
    label: busy ? 'Publishing…' : live ? 'Published' : 'Publish',
    icon: GlobeIcon, shortcut: 'Ctrl+Alt+P',
    disabled: busy || live || errors.length > 0 || saveState === 'conflict',
    title: errors.length ? 'There are validation errors that need to be fixed before this document can be published' : live ? 'There are no unpublished changes' : undefined,
    onHandle: operations.publish,
  }
})

/** Asks before doing something that is hard to undo. */
export function useConfirm(dialog: Omit<Extract<ActionDialog, { type: 'confirm' }>, 'type' | 'onCancel' | 'onConfirm'>, onConfirm: () => void) {
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)
  return { ask: () => setOpen(true), dialog: open && ({ type: 'confirm', ...dialog, onCancel: close, onConfirm: () => { close(); onConfirm() } } as const) }
}

export const UnpublishAction = named('unpublish', ({ record, busy, operations }) => {
  const { ask, dialog } = useConfirm({ title: 'Unpublish this document?', message: 'It disappears from the site. The draft stays here.', confirmLabel: 'Unpublish', tone: 'critical' }, operations.unpublish)
  return record?.status !== 'published' ? null : { label: 'Unpublish', icon: GlobeOffIcon, tone: 'critical', disabled: busy, onHandle: ask, dialog }
})

export const DiscardAction = named('discardChanges', ({ record, busy, operations }) => {
  const { ask, dialog } = useConfirm({ title: 'Discard changes?', message: 'The draft goes back to the published version. This cannot be undone.', confirmLabel: 'Discard', tone: 'critical' }, operations.discardChanges)
  return !record?.published || !record.hasChanges ? null : { label: 'Discard changes', icon: RotateCcwIcon, disabled: busy, onHandle: ask, dialog }
})

export const DuplicateAction = named('duplicate', ({ record, busy, singleton, operations }) =>
  singleton || !record ? null : { label: 'Duplicate', icon: CopyIcon, disabled: busy, onHandle: operations.duplicate })

export const DeleteAction = named('delete', ({ record, busy, operations }) => {
  const { ask, dialog } = useConfirm({ title: 'Delete this document?', message: 'The draft and the published version are both removed. This cannot be undone.', confirmLabel: 'Delete', tone: 'critical' }, operations.remove)
  return !record ? null : { label: 'Delete', icon: Trash2Icon, tone: 'critical', disabled: busy, onHandle: ask, dialog }
})
