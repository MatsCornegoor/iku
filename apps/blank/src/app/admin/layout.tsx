import type { ReactNode } from 'react'
import '../globals.css'

/** The studio has a layout of its own, because the one of the site follows the language of the page. */
export default function AdminLayout({ children }: { children: ReactNode }) {
  return <html lang="en"><body>{children}</body></html>
}
