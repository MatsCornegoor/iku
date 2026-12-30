'use client'
import { AppWindowIcon } from 'lucide-react'
import type { Json } from '../core/content-store.js'
import { definePlugin } from './config.js'
import type { DocumentLocation } from './locations.js'
import { Workspace } from './workspace.js'

export interface PresentationOptions {
  name?: string
  /** Its name in the sidebar, for studios without the assistant. */
  title?: string
  /** The page shown first. */
  initial?: string
  /** Where documents of a type can be seen. Types with an entry in `routes` need none. */
  locations?: Record<string, (document: Json) => DocumentLocation[]>
}

/** The website next to the chat and the forms. Drafts appear while you type, and content can be clicked. */
export const presentationTool = definePlugin((options: PresentationOptions | void) => ({
  name: 'presentation',
  tools: [{ name: options?.name ?? 'presentation', title: options?.title ?? 'Website', icon: AppWindowIcon, component: Workspace, options: { ...options, presentation: true, workspace: true } }],
}))
