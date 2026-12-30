import type { ReactNode } from 'react'

/** A simple scrolling page with a title, for tools that need no panes. */
export function ToolPage({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5"><h1 className="flex-1 font-semibold">{title}</h1>{actions}</header>
      <div className="min-h-0 flex-1 overflow-y-auto p-5">{children}</div>
    </main>
  )
}

/** A part of such a page, with its own title. */
export const PageSection = ({ title, description, action, children }: { title: string; description: string; action?: ReactNode; children: ReactNode }) => (
  <section aria-label={title}>
    <header className="mb-4 flex items-end gap-3">
      <div className="min-w-0 flex-1"><h2 className="text-lg font-semibold leading-7">{title}</h2><p className="text-muted-foreground">{description}</p></div>
      {action}
    </header>
    {children}
  </section>
)
