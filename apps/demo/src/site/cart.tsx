'use client'
import Link from 'next/link'
import { type FormEvent, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Mark } from './mark'
import { price } from './price'

/** A cart in the browser of the visitor. Nothing is sent anywhere: this shop has no checkout. */
type Line = { id: string; choice: string; quantity: number }
type Item = { id: string; title: string; price: number; soldOut: boolean; href: string; image?: string }

const KEY = 'cart'
const MOST = 99

const stored = () => { try { return localStorage.getItem(KEY) ?? '' } catch { return '' } }
const parse = (text: string): Line[] => {
  try { return JSON.parse(text).filter((l: Line) => typeof l.id === 'string' && typeof l.choice === 'string' && l.quantity >= 1 && l.quantity <= MOST) } catch { return [] }
}
function save(lines: Line[]) {
  try { localStorage.setItem(KEY, JSON.stringify(lines)) } catch { /* Storage is turned off, so there is no cart. */ }
  // Browsers only tell the other tabs.
  window.dispatchEvent(new StorageEvent('storage'))
}
const subscribe = (changed: () => void) => { window.addEventListener('storage', changed); return () => window.removeEventListener('storage', changed) }
const dialog = () => document.getElementById('cart') as HTMLDialogElement | null

/** The button in the header, and the panel it opens. */
export function Cart({ items }: { items: Item[] }) {
  const text = useSyncExternalStore(subscribe, stored, () => '')
  const lines = useMemo(() => parse(text), [text])
  const [tried, setTried] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)

  // What is no longer on the site is left out.
  const rows = lines.flatMap((line) => { const item = items.find((i) => i.id === line.id); return item ? [{ line, item }] : [] })
  const count = rows.reduce((sum, { line }) => sum + line.quantity, 0)
  const total = rows.reduce((sum, { line, item }) => sum + (item.soldOut ? 0 : line.quantity * item.price), 0)
  const change = (line: Line, quantity: number) => save(lines.flatMap((l) => (l !== line ? [l] : quantity ? [{ ...l, quantity }] : [])))
  // The button that was pressed is gone after this.
  const clear = (next: () => void) => { next(); heading.current?.focus() }

  return (
    <>
      <button type="button" onClick={() => dialog()?.showModal()} aria-haspopup="dialog" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`} className="flex h-10 items-center gap-2 rounded-full bg-tint px-4 text-[15px] font-medium hover:bg-line">
        Cart <span className="tabular-nums text-muted">{count}</span>
      </button>
      <dialog id="cart" aria-labelledby="cart-title" onClose={() => setTried(false)} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close() }} className="cart">
        <div className="flex h-full flex-col p-5 sm:p-7">
          <div className="flex items-center justify-between">
            <h2 id="cart-title" ref={heading} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">Cart</h2>
            <button type="button" onClick={() => dialog()?.close()} className="choice">Close</button>
          </div>
          {!rows.length ? (
            <div className="m-auto flex flex-col items-center text-center">
              <Mark asleep className="size-20" />
              <p className="mt-6 text-lg font-medium">Nothing in here yet</p>
              <p className="mt-1 text-muted">It is taking a nap until you add something.</p>
            </div>
          ) : (
            <ul className="-mx-2 mt-6 flex-1 space-y-6 overflow-y-auto px-2 py-1">
              {rows.map(({ line, item }) => (
                <li key={line.id + line.choice} className="flex gap-4">
                  <Link href={item.href} onClick={() => dialog()?.close()} tabIndex={-1} aria-hidden className="size-24 shrink-0 overflow-hidden rounded-2xl bg-tint">{item.image && <img src={item.image} alt="" className="size-full object-cover" />}</Link>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <div className="flex justify-between gap-3">
                      <Link href={item.href} onClick={() => dialog()?.close()} className="font-medium tracking-tight underline-offset-4 hover:underline">{item.title}</Link>
                      <p className="tabular-nums">{item.soldOut ? 'Sold out' : price(item.price * line.quantity)}</p>
                    </div>
                    {line.choice && <p className="text-sm text-muted">{line.choice}</p>}
                    <div className="mt-auto flex items-center justify-between pt-2">
                      <div role="group" aria-label={`Quantity of ${item.title}`} className="flex items-center rounded-full border border-line">
                        <button type="button" aria-label="One less" disabled={line.quantity <= 1} onClick={() => change(line, line.quantity - 1)} className="size-9 rounded-full hover:bg-tint disabled:opacity-35">−</button>
                        <span aria-live="polite" className="min-w-6 text-center text-sm tabular-nums">{line.quantity}</span>
                        <button type="button" aria-label="One more" disabled={line.quantity >= MOST} onClick={() => change(line, line.quantity + 1)} className="size-9 rounded-full hover:bg-tint disabled:opacity-35">+</button>
                      </div>
                      <button type="button" aria-label={`Remove ${item.title}`} onClick={() => clear(() => change(line, 0))} className="py-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline">Remove</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {rows.length > 0 && (
            <div className="mt-6 border-t border-line pt-5">
              <div className="flex justify-between text-lg font-medium"><p>Total</p><p className="tabular-nums" data-total="">{price(total)}</p></div>
              {/* A real shop would go to its payment page here. */}
              <div role="status">{tried && <div className="mt-5 rounded-2xl bg-tint p-5"><p className="font-medium">This is as far as it goes</p><p className="mt-1 text-[15px] text-muted">It is a demo shop. There is nothing to pay, and nothing will be sent.</p></div>}</div>
              {tried
                ? <button type="button" onClick={() => clear(() => { save([]); setTried(false) })} className="button mt-4 w-full">Empty the cart</button>
                : <button type="button" onClick={() => setTried(true)} className="button mt-5 w-full">Check out</button>}
              {!tried && <p className="mt-3 text-center text-sm text-muted">Only a demo: no payment, no order.</p>}
            </div>
          )}
        </div>
      </dialog>
    </>
  )
}

export function AddToCart({ id, options, soldOut }: { id: string; options: { name: string; values: string[] }[]; soldOut: boolean }) {
  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const choice = [...new FormData(event.currentTarget).values()].join(', ')
    const lines = parse(stored())
    const same = lines.find((l) => l.id === id && l.choice === choice)
    save(same ? lines.map((l) => (l === same ? { ...l, quantity: Math.min(MOST, l.quantity + 1) } : l)) : [...lines, { id, choice, quantity: 1 }])
    dialog()?.showModal()
  }
  return (
    <form onSubmit={add} className="mt-8 max-w-md space-y-6">
      {options.filter((o) => o.values.length).map(({ name, values }) => (
        <fieldset key={name}>
          <legend className="mb-2.5 text-sm text-muted">{name}</legend>
          <div className="flex flex-wrap gap-2">
            {values.map((value, i) => <label key={value} className="choice"><input type="radio" name={name} value={value} defaultChecked={!i} disabled={soldOut} className="sr-only" />{value}</label>)}
          </div>
        </fieldset>
      ))}
      <button disabled={soldOut} className="button w-full">{soldOut ? 'Sold out' : 'Add to cart'}</button>
    </form>
  )
}
