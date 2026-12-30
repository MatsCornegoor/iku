'use client'
import { type FormEvent, useState } from 'react'
import { api } from './api.js'
import { Button, Notice } from './ui.js'

/** The page someone wanted to open. Only in the studio, whatever the address says. */
function destination(): string {
  const to = URL.parse(new URLSearchParams(window.location.search).get('to') ?? '', window.location.origin)
  return to?.origin === window.location.origin && to.pathname.startsWith('/admin/') ? to.pathname + to.search : '/admin'
}

export function LoginForm() {
  const [challenge, setChallenge] = useState<string>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const input = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError(undefined)
    try {
      const result = await api<{ challenge?: string }>(challenge ? '/auth/code' : '/auth/login', { method: 'POST', body: { ...input, ...(challenge && { challenge }) } })
      // When the site asks for a code, a correct password only leads to the second step.
      if (result.challenge) { setChallenge(result.challenge); setBusy(false) }
      // A full load, so nothing rendered for a signed-out visitor is reused.
      else window.location.assign(destination())
    } catch (err) { setError((err as Error).message); setBusy(false) }
  }
  return (
    <form key={challenge ? 'code' : 'password'} method="post" onSubmit={submit} className="space-y-3">
      {challenge ? <>
        <p>We sent a code to your email address. It works for 10 minutes.</p>
        <input aria-label="Code from the email" placeholder="Code from the email" name="code" required autoFocus inputMode="numeric" autoComplete="one-time-code" pattern="\s*(\d\s*){6}" title="6 digits" maxLength={12} className="control" />
      </> : <>
        <input aria-label="Email" placeholder="Email" name="email" type="email" required autoComplete="username" autoFocus className="control" />
        <input aria-label="Password" placeholder="Password" name="password" type="password" required autoComplete="current-password" className="control" />
      </>}
      {error && <Notice>{error}</Notice>}
      <Button large mode="default" type="submit" disabled={busy} className="w-full">{busy ? 'Signing in…' : 'Sign in'}</Button>
      {challenge && <Button className="w-full" onClick={() => { setChallenge(undefined); setError(undefined) }}>Start again</Button>}
    </form>
  )
}
