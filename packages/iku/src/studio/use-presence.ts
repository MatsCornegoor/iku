'use client'
import { useEffect, useRef, useState } from 'react'
import { randomKey } from '../core/paths.js'
import type { Editor } from '../core/presence.js'
import { api, load, ride } from './api.js'
import { useStudio } from './context.js'

/** Someone who has not touched anything for this long no longer needs updates. */
const AWAY_MS = 5 * 60_000
/** Checks caused by an action, such as returning to the tab, are at least this far apart. */
const PAUSE_MS = 10_000
/** This browser tab. */
const client = `${randomKey()}${randomKey()}`

interface Options {
  id: string
  /** True from the first change until it is saved. */
  dirty: boolean
  currentRev: () => string | null
  catchUp: (serverRev: string | null, from: string | null) => Promise<boolean>
  onCatchUp: () => void
}

/**
 * Reports that this document is open and returns who else has it open. Each check is one request,
 * and so one function call on serverless hosts. To keep those few, a tab only checks while it is
 * visible and in use.
 */
export function usePresence(options: Options): Editor[] {
  const { id, dirty } = options
  const { presenceSeconds: seconds } = useStudio()
  const [others, setOthers] = useState<Editor[]>([])
  const latest = useRef(options)
  latest.current = options
  const edited = useRef(-Infinity)
  const check = useRef<(pause?: number) => void>(() => {})

  useEffect(() => {
    if (seconds === null) return
    let last = -Infinity
    let active = Date.now()
    let open = true
    let timer: ReturnType<typeof setTimeout>
    const path = `/documents/${encodeURIComponent(id)}/presence`
    const away = () => document.hidden || Date.now() - active > AWAY_MS

    /** One report. Counts as sent, so the next one is a full interval later. */
    const report = () => {
      last = Date.now()
      clearTimeout(timer)
      timer = setTimeout(beat, seconds * 1000)
      const from = latest.current.currentRev()
      return {
        request: { method: 'POST', path, body: { client, seconds, editing: Date.now() - edited.current < AWAY_MS } },
        async done({ others, rev }: { others: Editor[]; rev: string | null }) {
          if (!open) return
          setOthers(others)
          if (await latest.current.catchUp(rev, from).catch(() => false)) latest.current.onCatchUp()
        },
      }
    }
    // Without a new report the timer stops, until the next click, key or return to the tab.
    function beat(pause = 0) {
      if (away() || Date.now() - last < pause) return
      const { request, done } = report()
      // Offline or signed out: saving reports that. The next check tries again.
      load<Parameters<typeof done>[0]>(path, request).then(done, () => {})
    }
    check.current = beat
    // Saves carry a report along, so while someone types no separate checks are needed. The new
    // revision in the answer is this tab's own, so only the editors are used.
    const stop = ride({ request: () => report().request, done: (result) => setOthers(result.others) })
    const act = () => {
      const returned = away()
      active = Date.now()
      if (returned) beat(PAUSE_MS)
    }
    const show = () => { if (!document.hidden) { active = Date.now(); beat(PAUSE_MS) } }
    const farewell = { method: 'POST', body: { client, leave: true } }
    const hide = () => { void api(path, { ...farewell, keepalive: true }).catch(() => {}) }

    beat()
    window.addEventListener('pointerdown', act)
    window.addEventListener('keydown', act)
    document.addEventListener('visibilitychange', show)
    window.addEventListener('pagehide', hide)
    return () => {
      open = false
      stop()
      clearTimeout(timer)
      window.removeEventListener('pointerdown', act)
      window.removeEventListener('keydown', act)
      document.removeEventListener('visibilitychange', show)
      window.removeEventListener('pagehide', hide)
      // Shares a call with whatever opens next.
      load(path, farewell).catch(() => {})
    }
  }, [id, seconds])

  useEffect(() => {
    if (!dirty) return
    const first = Date.now() - edited.current >= AWAY_MS
    edited.current = Date.now()
    // Others should see "editing" at their next check, not one round later.
    if (first) check.current(PAUSE_MS)
  }, [dirty])

  return others
}
