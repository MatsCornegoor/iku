import Link from 'next/link'
import { Mark } from '@/site/mark'

export default function NotFound() {
  return (
    <>
      <Mark asleep className="size-20" />
      <h1 className="mt-8 text-4xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 text-muted">There is nothing published at this address. <Link href="/" className="text-accent underline underline-offset-2">Go to the front page</Link></p>
    </>
  )
}
