import Link from 'next/link'

export default function NotFound() {
  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-4 text-muted">There is nothing at this address. <Link href="/" className="text-ink underline underline-offset-4">Go to the front page</Link></p>
    </div>
  )
}
