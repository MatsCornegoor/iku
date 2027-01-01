'use client'
import { type ReactNode, useState } from 'react'

/** Shows one category at a time. The cards are made on the server. */
export function ProductFilter({ items, className }: { items: { id: string; category?: string; card: ReactNode }[]; className: string }) {
  const [chosen, choose] = useState<string>()
  const categories = [...new Set(items.flatMap((item) => item.category ?? []))].sort()
  return (
    <>
      {categories.length > 1 && (
        <div role="group" aria-label="Category" className="mb-8 flex flex-wrap gap-2 sm:mb-10">
          {[undefined, ...categories].map((category) => <button key={category ?? ''} type="button" aria-pressed={chosen === category} onClick={() => choose(category)} className="choice">{category ?? 'All'}</button>)}
        </div>
      )}
      <ul className={className}>{items.map((item) => <li key={item.id} hidden={!!chosen && item.category !== chosen}>{item.card}</li>)}</ul>
    </>
  )
}
