'use client'
import { CalendarIcon } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import type { InputProps } from '../../core/schema/index.js'
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover.js'
import { Button, Icon } from '../ui.js'

// Only loaded when someone opens a calendar.
const Calendar = lazy(() => import('../../ui/calendar.js').then((m) => ({ default: m.Calendar })))

const two = (n: number) => String(n).padStart(2, '0')
const dayOf = (d: Date) => `${String(d.getFullYear()).padStart(4, '0')}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
/** The day and time on the clock of whoever is looking, or null when the text is not a date. */
function toLocal(day: string, time = '00:00') {
  const [, y, m, d] = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(day.trim())?.map(Number) ?? []
  if (!y) return null
  const date = new Date(y, m - 1, d, ...(time.split(':').map(Number) as [number, number]))
  return date.getMonth() === m - 1 && date.getDate() === d ? date : null
}

/** A day, or with `withTime` a moment: shown in local time, stored in UTC. */
export function DateInput({ id, value, readOnly, invalid, onChange, withTime }: InputProps<string> & { withTime?: boolean }) {
  const [open, setOpen] = useState(false)
  const parsed = value ? (withTime ? new Date(value) : toLocal(value)) : null
  const date = parsed && !Number.isNaN(parsed.valueOf()) ? parsed : null
  const [typed, setTyped] = useState<string>()
  const time = date ? `${two(date.getHours())}:${two(date.getMinutes())}` : '09:00'
  const pick = (day: string, at = time) => {
    const next = toLocal(day, at)
    if (next) onChange(withTime ? next.toISOString() : dayOf(next))
  }
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); setTyped(undefined) }}>
      <PopoverTrigger id={id} disabled={readOnly} aria-invalid={invalid} className="control flex! items-center gap-2 text-left">
        <Icon icon={CalendarIcon} className="-ml-1 size-4 text-muted-foreground" />
        <span className={`min-w-0 flex-1 truncate ${date ? '' : 'text-faint'}`}>{date ? date.toLocaleString(undefined, { dateStyle: 'medium', ...(withTime && { timeStyle: 'short' }) }) : value || 'Pick a date'}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        <div className="flex gap-2 border-b border-line p-3">
          <input
            aria-label="Date, as year-month-day" placeholder="2026-01-31" className="control control-small w-28" value={typed ?? (date ? dayOf(date) : '')}
            onChange={(e) => { setTyped(e.target.value); if (/-\d\d$/.test(e.target.value)) pick(e.target.value) }}
            onBlur={() => { if (typed) pick(typed); setTyped(undefined) }}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (typed) pick(typed); setOpen(false) } }}
          />
          {withTime && <input aria-label="Time" type="time" className="control control-small w-24 [&::-webkit-calendar-picker-indicator]:hidden" value={date ? time : ''} disabled={!date} onChange={(e) => { if (date && e.target.value) pick(dayOf(date), e.target.value) }} />}
        </div>
        <Suspense fallback={<div className="h-[264px] w-[212px]" />}>
          <Calendar
            key={date ? dayOf(date).slice(0, 7) : ''} mode="single" weekStartsOn={1} className="mx-auto" selected={date ?? undefined} defaultMonth={date ?? undefined}
            onSelect={(day) => { if (day) pick(dayOf(day)); if (!withTime) setOpen(false) }}
          />
        </Suspense>
        <div className="flex justify-between border-t border-line p-2">
          <Button mode="bleed" disabled={!value} onClick={() => { onChange(undefined); setOpen(false) }}>Clear</Button>
          <Button mode="bleed" onClick={() => { const now = new Date(); pick(dayOf(now), `${two(now.getHours())}:${two(now.getMinutes())}`); if (!withTime) setOpen(false) }}>{withTime ? 'Now' : 'Today'}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
