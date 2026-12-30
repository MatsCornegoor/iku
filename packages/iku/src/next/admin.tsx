import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import type { ComponentType, ReactNode } from 'react'
import type { ResolvedConfig } from '../core/config.js'
import type { CurrentUser } from '../core/schema/index.js'
import { LoginForm } from '../studio/login-form.js'
import { tabIcon } from '../studio/logo.js'
import { Mascot } from '../studio/mascot.js'
import { hasAssistant } from '../server/assistant.js'
import { currentUser, type GetCms } from './http.js'

export const createAdminMetadata = ({ logo }: Pick<ResolvedConfig, 'logo'>): Metadata => ({ title: 'Studio', robots: { index: false }, icons: { icon: logo ?? tabIcon } })

export type StudioComponent = ComponentType<{ user: CurrentUser; dev?: boolean; assistant?: boolean }>

export interface AdminPageOptions {
  /** Fills the login page, behind the form. */
  loginBackground?: ReactNode
}

/** The page behind `/admin`: the studio for people who are signed in, the login form for others. */
export function createAdminPage(getCms: GetCms, Studio: StudioComponent, { loginBackground }: AdminPageOptions = {}) {
  return async function AdminPage({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
    const { path = [] } = await params
    const signingIn = path.join('/') === 'login'
    const user = await currentUser(getCms)
    if (user && signingIn) redirect('/admin')
    if (user) return <Studio user={user} dev={process.env.NODE_ENV === 'development' || process.env.IKU_DEV === '1'} assistant={hasAssistant(await getCms())} />
    if (!signingIn) {
      // A link into the studio still works after signing in.
      const search = new URLSearchParams(Object.entries(await searchParams ?? {}).flatMap(([key, value]) => [value ?? []].flat().map((v) => [key, v])))
      redirect(path.length ? `/admin/login?${new URLSearchParams({ to: `/admin/${path.join('/')}${search.size ? `?${search}` : ''}` })}` : '/admin/login')
    }
    const { auth, config } = await getCms()
    return (
      <main data-scheme="dark" className="studio relative grid min-h-dvh place-items-center overflow-hidden bg-backdrop! p-4">
        {loginBackground && <div aria-hidden="true" className="absolute inset-0">{loginBackground}</div>}
        <div className="relative w-full max-w-[360px] rounded-xl bg-bg p-8 text-center shadow-pop">
          {config.logo ? <img src={config.logo} alt="" className="mx-auto mb-7 h-16 max-w-full object-contain" /> : <Mascot className="mx-auto mb-7 size-16" />}
          <h1 className="sr-only">Sign in to {config.title}</h1>
          {(await auth.countUsers()) === 0
            ? <p>There are no accounts yet. Create the first one on the command line:<code className="mt-2 block overflow-x-auto rounded-md bg-hover p-2">npx iku-cms user:create --email you@example.com</code></p>
            : <LoginForm />}
        </div>
      </main>
    )
  }
}
