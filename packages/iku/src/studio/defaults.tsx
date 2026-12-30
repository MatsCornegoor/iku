'use client'
import { ClipboardIcon, CopyIcon } from 'lucide-react'
import { definePlugin } from './config.js'
import { DeleteAction, DiscardAction, DuplicateAction, PublishAction, UnpublishAction } from './document-actions.js'
import { withNewKeys } from './keys.js'
import { historyInspector } from './history.js'
import { usedByInspector, validationInspector } from './inspectors.js'
import { assistantTool } from './workspace.js'

const CLIPBOARD = 'iku.clipboard'

/** What the studio can do before any configuration. Everything here can be removed or replaced in `createStudio`. */
export const defaults = definePlugin({
  name: 'defaults',
  tools: [assistantTool],
  document: {
    actions: [PublishAction, UnpublishAction, DiscardAction, DuplicateAction, DeleteAction],
    inspectors: [validationInspector, usedByInspector, historyInspector],
  },
  form: {
    fieldActions: [
      {
        name: 'copy', title: 'Copy field', icon: CopyIcon, hidden: ({ value }) => value === undefined,
        onAction: ({ type, value }) => localStorage.setItem(CLIPBOARD, JSON.stringify({ kind: type.kind, name: type.name, value })),
      },
      {
        name: 'paste', title: 'Paste field', icon: ClipboardIcon, hidden: ({ readOnly }) => readOnly,
        onAction: ({ type, onChange }) => {
          const copied = JSON.parse(localStorage.getItem(CLIPBOARD) ?? 'null')
          if (!copied) throw new Error('Copy a field first')
          if (copied.kind !== type.kind) throw new Error(`The copied field is of another type (${copied.kind})`)
          onChange(withNewKeys(copied.value))
        },
      },
    ],
  },
})
