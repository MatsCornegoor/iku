'use client'
import { type ComponentProps, type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { SPENT, TRAP } from './names.js'

/** Your own classes, per part of the form. */
export type FormClasses = Partial<Record<'field' | 'label' | 'help' | 'input' | 'checkbox' | 'error' | 'button' | 'problem' | 'success', string>>
interface Question { key: string; label: string; type: string; required: boolean; choices: string[]; help?: string | null; edit: object }
export interface SiteFormProps extends Omit<ComponentProps<'form'>, 'action' | 'method' | 'children' | 'onSubmit'> {
  form: { id: string; button: string; edit: object; questions: Question[] }
  classNames?: FormClasses
  /** Shown when the site cannot be reached. */
  offline?: string
}

/** What browsers fill in by themselves, and which keyboard phones show. */
const INPUT: Record<string, ComponentProps<'input'>> = { name: { autoComplete: 'name' }, email: { type: 'email', autoComplete: 'email' }, phone: { type: 'tel', autoComplete: 'tel' } }
const HIDDEN = { position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' } as const

/** The server checks everything, so that its rules are in one place. Until this runs, the browser sends the form itself. */
export function SiteForm({ form, classNames: c = {}, offline = 'This could not be sent. Check your connection and try again.', ...props }: SiteFormProps) {
  const id = useId()
  const address = `/api/cms/plugins/forms/send/${encodeURIComponent(form.id)}`
  const root = useRef<HTMLFormElement>(null)
  const done = useRef<HTMLParagraphElement>(null)
  const opened = useRef(0)
  const [ready, setReady] = useState(false)
  const [sending, setSending] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [result, setResult] = useState<{ sent: boolean; message: string }>()
  useEffect(() => { opened.current = performance.now(); setReady(true) }, [])
  // To the message, or to the first answer that needs another look. Screen readers then read it.
  useEffect(() => { if (result) (result.sent ? done.current : root.current?.querySelector<HTMLElement>('[aria-invalid=true]'))?.focus() }, [result])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending) return
    const body = new URLSearchParams([...new FormData(event.currentTarget)].map(([name, value]) => [name, String(value)]))
    body.set(SPENT, String(Math.round(performance.now() - opened.current)))
    setSending(true)
    setResult(undefined)
    try {
      const response = await fetch(address, { method: 'POST', body, headers: { accept: 'application/json' } })
      const { message, error } = await response.json()
      setErrors(error?.details?.fields ?? {})
      setResult({ sent: response.ok, message: response.ok ? message : error.message })
    } catch { setResult({ sent: false, message: offline }) }
    setSending(false)
  }

  if (result?.sent) return <p ref={done} role="status" tabIndex={-1} className={c.success} style={{ whiteSpace: 'pre-line' }}>{result.message}</p>
  return (
    <form
      {...props} ref={root} action={address} method="post" noValidate={ready} onSubmit={send}
      onInput={({ target }) => { const { name } = target as HTMLInputElement; if (errors[name]) setErrors(({ [name]: _solved, ...others }) => others) }}
    >
      {form.questions.map(({ key, label, type, required, choices, help, edit }) => {
        const at = `${id}-${key}`
        const error = errors[key]
        const shared = { id: at, name: key, required, 'aria-invalid': error ? true : undefined, 'aria-describedby': [help && `${at}-help`, error && `${at}-error`].filter(Boolean).join(' ') || undefined }
        const text = <label htmlFor={at} className={c.label}>{label}{required && <span aria-hidden> *</span>}</label>
        return (
          <div key={key} className={c.field} data-type={type} {...edit}>
            {type === 'checkbox' ? <div className={c.checkbox}><input {...shared} type="checkbox" value="yes" />{text}</div> : text}
            {help && <p id={`${at}-help`} className={c.help}>{help}</p>}
            {type === 'long' ? <textarea {...shared} rows={6} className={c.input} />
              : type === 'choice' ? <select {...shared} defaultValue="" className={c.input}><option value="">…</option>{choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}</select>
              : type !== 'checkbox' && <input type="text" {...INPUT[type]} {...shared} className={c.input} />}
            {error && <p id={`${at}-error`} className={c.error}>{error}</p>}
          </div>
        )
      })}
      <div aria-hidden style={HIDDEN}><label>Leave this empty <input name={TRAP} tabIndex={-1} autoComplete="off" /></label></div>
      {result && <p role="alert" className={c.problem}>{result.message}</p>}
      <button type="submit" aria-disabled={sending} className={c.button} {...form.edit}>{form.button}</button>
    </form>
  )
}
