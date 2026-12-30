'use client'
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'
import { useStored, useUser } from './context.js'
import { KeysSettings } from './keys-settings.js'
import { PageSection, ToolPage } from './tool-page.js'
import { Icon, type IconType } from './ui.js'
import { UsersSettings } from './users-settings.js'

/** The address `/admin/settings`. No tool can have this name. */
export const SETTINGS = 'settings'

export type Scheme = 'system' | 'light' | 'dark'
export const useScheme = () => useStored<Scheme>('scheme', 'dark')

/** Everything that is about the studio and not about content, on one page. */
export function Settings() {
  const { role } = useUser()
  return (
    <ToolPage title="Settings">
      <div className="mx-auto max-w-3xl space-y-10 py-3">
        <Appearance />
        <KeysSettings />
        {/* The API checks this again. */}
        {role === 'admin' && <UsersSettings />}
      </div>
    </ToolPage>
  )
}

const SCHEMES: [Scheme, string, IconType][] = [['dark', 'Dark', MoonIcon], ['light', 'Light', SunIcon], ['system', 'System', MonitorIcon]]
function Appearance() {
  const [scheme, setScheme] = useScheme()
  return (
    <PageSection title="Appearance" description="Only for you, in this browser. System follows your computer.">
      <div role="radiogroup" aria-label="Appearance" className="grid grid-cols-3 gap-2">
        {SCHEMES.map(([value, label, icon]) => (
          <label key={value} className={`flex cursor-pointer items-center justify-center gap-1 rounded-md border p-3 font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand ${value === scheme ? 'border-brand bg-tint text-on-tint' : 'border-line text-soft hover:bg-hover'}`}>
            <input type="radio" name="scheme" className="sr-only" checked={value === scheme} onChange={() => setScheme(value)} /><Icon icon={icon} className="size-4" />{label}
          </label>
        ))}
      </div>
    </PageSection>
  )
}
