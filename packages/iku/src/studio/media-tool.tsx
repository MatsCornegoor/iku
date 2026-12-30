'use client'
import { ImagesIcon } from 'lucide-react'
import { definePlugin } from './config.js'
import { MediaBrowser } from './media-browser.js'

export const mediaTool = definePlugin({ name: 'media', tools: [{ name: 'media', title: 'Media', icon: ImagesIcon, component: MediaPage, perspective: false }] })

function MediaPage() {
  return <main className="flex min-h-0 min-w-0 flex-1"><MediaBrowser title="Media" /></main>
}
