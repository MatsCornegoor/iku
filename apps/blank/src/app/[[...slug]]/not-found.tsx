import { slug } from 'next/root-params'
import { editable } from 'iku-cms'
import { loadAddress, loadSettings } from '@/site/load'

/** Its texts are in the site settings. Next.js gives this file no `params`. */
export default async function NotFound() {
  const { language } = await loadAddress(await slug())
  const settings = await loadSettings(language)
  return (
    <div {...editable(settings, 'notFound')}>
      <h1 className="text-4xl font-semibold tracking-tight">{settings?.notFound?.heading ?? '404'}</h1>
      <p className="mt-4 text-muted">{settings?.notFound?.text}</p>
    </div>
  )
}
