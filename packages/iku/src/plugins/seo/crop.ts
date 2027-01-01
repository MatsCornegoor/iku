import { createElement } from 'react'
import { getImageProps } from 'next/image'
import { ImageResponse } from 'next/og'
import { imageCrop, imageSize, type ImageValue } from '../../core/image.js'
import { log } from '../../core/log.js'
import { SHARED } from './rules.js'

/** The part of an image that `imageCrop` chooses, as a file. Without the means to make it, the whole image. */
export async function cropped(image: ImageValue, origin: string): Promise<Response> {
  const whole = new URL(image.asset.url, origin).href
  const size = imageSize(image)
  const part = imageCrop(image, SHARED.width / SHARED.height)
  try {
    if (!size || !part) throw new Error('The size of this image is not known')
    // Through Next.js, which turns the image upright and makes a JPG or PNG of any other kind. The library below cannot read those.
    const { props: { src } } = getImageProps({ src: image.asset.url, alt: '', width: 960, height: Math.round((960 * size.height) / size.width) })
    const file = await fetch(new URL(src, origin), { headers: { accept: 'image/jpeg' }, signal: AbortSignal.timeout(15_000) })
    const kind = file.headers.get('content-type') ?? ''
    if (!file.ok || !/^image\/(jpeg|png)/.test(kind)) throw new Error(`${src} gives ${file.status} ${kind}`)
    const scale = SHARED.width / part.width
    const style = { position: 'absolute', left: -part.left * scale, top: -part.top * scale, width: size.width * scale, height: size.height * scale } as const
    const picture = createElement('img', { src: `data:${kind};base64,${Buffer.from(await file.arrayBuffer()).toString('base64')}`, style })
    const made = new ImageResponse(createElement('div', { style: { display: 'flex', width: '100%', height: '100%' } }, picture), SHARED)
    // Read here, so that a mistake while making it ends up below.
    return new Response(await made.arrayBuffer(), { headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=31536000, immutable' } })
  } catch (error) {
    log.warn('seo.image_not_cropped', { image: image.asset.url, error })
    // `Response.redirect` gives one that cannot get more headers.
    return new Response(null, { status: 302, headers: { location: whole } })
  }
}
