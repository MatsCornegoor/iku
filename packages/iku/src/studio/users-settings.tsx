'use client'
import { UserPlusIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import type { CurrentUser } from '../core/schema/index.js'
import { api } from './api.js'
import { useUser } from './context.js'
import { PageSection } from './tool-page.js'
import { Avatar, Button, Dialog, Notice, Select, useToast } from './ui.js'
import { useApi } from './use-data.js'

const ROLES: { value: CurrentUser['role']; label: string }[] = [{ value: 'editor', label: 'Editor' }, { value: 'admin', label: 'Admin' }]

export function UsersSettings() {
  const me = useUser()
  const toast = useToast()
  const { data, error, reload } = useApi<{ items: CurrentUser[] }>('/users')
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'password' | 'remove'; user: CurrentUser } | null>(null)
  const [formError, setFormError] = useState<string>()

  const run = async (work: Promise<unknown>, done: string) => {
    try { await work; toast(done); setDialog(null); setFormError(undefined); reload() } catch (e) {
      if (dialog) setFormError((e as Error).message)
      else toast((e as Error).message, 'danger')
    }
  }
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const input = Object.fromEntries(new FormData(e.currentTarget))
    if (dialog?.kind === 'password') void run(api(`/users/${dialog.user.id}`, { method: 'PATCH', body: input }), 'Password changed')
    else void run(api('/users', { method: 'POST', body: input }), 'User added')
  }
  const close = () => { setDialog(null); setFormError(undefined) }

  return (
    <PageSection title="Users" description="Editors can change and publish all content. Admins can also manage users." action={<Button mode="default" icon={UserPlusIcon} onClick={() => setDialog({ kind: 'add' })}>Add user</Button>}>
      <div className="space-y-4">
        {error && <Notice>{error.message}</Notice>}
        <ul className="divide-y divide-line rounded-md border border-line">
          {data?.items.map((user) => (
            <li key={user.id} className="flex flex-wrap items-center gap-3 p-3">
              <Avatar name={user.name} />
              <span className="min-w-40 flex-1"><span className="block font-medium">{user.name}{user.id === me.id && <span className="font-normal text-muted-foreground"> (you)</span>}</span><span className="block text-muted-foreground">{user.email}</span></span>
              <Select small aria-label={`Role of ${user.name}`} className="w-28" options={ROLES} value={user.role} disabled={user.id === me.id} onChange={(role) => void run(api(`/users/${user.id}`, { method: 'PATCH', body: { role } }), 'Role changed')} />
              <Button onClick={() => setDialog({ kind: 'password', user })}>Set password</Button>
              <Button tone="critical" disabled={user.id === me.id} onClick={() => setDialog({ kind: 'remove', user })}>Remove</Button>
            </li>
          ))}
        </ul>
      </div>

      {dialog?.kind === 'remove' && (
        <Dialog title={`Remove ${dialog.user.name}?`} onClose={close} footer={<><Button mode="bleed" onClick={close}>Cancel</Button><Button mode="default" tone="critical" onClick={() => void run(api(`/users/${dialog.user.id}`, { method: 'DELETE' }), 'User removed')}>Remove</Button></>}>
          <p>They are signed out immediately and can no longer sign in. Their content stays.</p>
          {formError && <div className="mt-3"><Notice>{formError}</Notice></div>}
        </Dialog>
      )}
      {(dialog?.kind === 'add' || dialog?.kind === 'password') && (
        <Dialog title={dialog.kind === 'add' ? 'Add user' : `Set password for ${dialog.user.name}`} onClose={close} footer={<><Button mode="bleed" onClick={close}>Cancel</Button><Button mode="default" type="submit" form="user-form">{dialog.kind === 'add' ? 'Add user' : 'Set password'}</Button></>}>
          <form id="user-form" onSubmit={submit} className="space-y-5 font-medium">
            {dialog.kind === 'add' && <>
              <label className="block">Name<input name="name" required className="control mt-1 font-normal" /></label>
              <label className="block">Email<input name="email" type="email" required className="control mt-1 font-normal" /></label>
              <label className="block">Role<Select name="role" className="mt-1 font-normal" options={ROLES} defaultValue="editor" /></label>
            </>}
            <label className="block">Password<input name="password" type="password" required minLength={10} autoComplete="new-password" className="control mt-1 font-normal" /><span className="mt-1 block font-normal text-muted-foreground">At least 10 characters. {dialog.kind === 'password' && 'This signs them out everywhere and removes their keys.'}</span></label>
            {formError && <Notice>{formError}</Notice>}
          </form>
        </Dialog>
      )}
    </PageSection>
  )
}
