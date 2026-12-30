import Link from 'next/link'

export default function NotFound() {
  return (
    <>
      <h1 className="text-4xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 text-muted">There is nothing published at this address. <Link href="/" className="text-accent underline underline-offset-2">Go to the front page</Link></p>
    </>
  )
}
