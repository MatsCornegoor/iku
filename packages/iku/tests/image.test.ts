import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { croppedPart } from '@/core/image'
import { previewOf } from '@/core/preview'
import { defineConfig, imageCrop } from '@/index'
import { withIku } from '@/next/config'
import { CmsImage, type CmsImageProps, scaleSizes } from '@/next/image'
import { type Box, fitBox, type Handle, moveBox, resizeBox, toCrop } from '@/studio/crop-box'

// Node.js puts the component of this older kind of module one level deeper than a bundler does.
vi.mock('next/image', async (original) => { const module = await original<any>(); return { default: module.default.default ?? module.default } })

const asset = { url: '/api/cms/media/file/2026/01/x/photo.jpg', width: 3000, height: 2000 }
const crop = { top: 0.1, bottom: 0.2, left: 0.25, right: 0.25 }

describe('imageCrop', () => {
  it('gives the rectangle in pixels, and the focal point within it', () => {
    expect(imageCrop({ asset, crop, hotspot: { x: 0.5, y: 0.1 } })).toEqual({ left: 750, top: 200, width: 1500, height: 1400, focus: { x: 0.5, y: 0 } })
    expect(imageCrop({ asset })).toEqual({ left: 0, top: 0, width: 3000, height: 2000, focus: { x: 0.5, y: 0.5 } })
    // The way GROQ gives the size.
    expect(imageCrop({ asset: { metadata: { dimensions: { width: 100, height: 50 } } }, crop: { left: 0.5 } })).toMatchObject({ left: 50, width: 50, height: 50 })
  })
  it('takes a shape around the focal point, inside the crop', () => {
    expect(imageCrop({ asset, hotspot: { x: 0.5, y: 0.5 } }, 1)).toMatchObject({ left: 500, top: 0, width: 2000, height: 2000, focus: { x: 0.5, y: 0.5 } })
    expect(imageCrop({ asset, hotspot: { x: 1, y: 0.5 } }, 1)).toMatchObject({ left: 1000, width: 2000, focus: { x: 1 } })
    expect(imageCrop({ asset, crop, hotspot: { x: 0, y: 0 } }, 1)).toMatchObject({ left: 750, top: 200, width: 1400, height: 1400, focus: { x: 0, y: 0 } })
    expect(imageCrop({ asset, crop }, 3)).toMatchObject({ left: 750, width: 1500, height: 500 })
    for (const ratio of [0, -1, NaN, Infinity]) expect(imageCrop({ asset }, ratio)).toMatchObject({ width: 3000, height: 2000 })
  })
  it('gives nothing without a size', () => {
    for (const image of [null, undefined, {}, { asset: null }, { asset: { _ref: 'x' } }, { asset: { width: 0, height: 10 } }, { asset: { width: '10', height: 10 } }, { asset: { width: NaN, height: 10 } }]) expect(imageCrop(image as any)).toBeUndefined()
  })
  it('survives values that make no sense', () => {
    const whole = { left: 0, top: 0, width: 3000, height: 2000 }
    for (const bad of [null, {}, { left: NaN }, { left: '0.5' }, { left: -1, right: -0.2 }, { left: 0.6, right: 0.5 }, { left: 1 }, { top: 5 }, { left: Infinity }]) expect(imageCrop({ asset, crop: bad as any }), JSON.stringify(bad)).toMatchObject(whole)
    for (const hotspot of [null, {}, { x: NaN, y: 'a' }]) expect(imageCrop({ asset, crop, hotspot: hotspot as any })!.focus).toEqual({ x: 0.5, y: 0.5 })
    expect(imageCrop({ asset, crop, hotspot: { x: 9, y: -9 } })!.focus).toEqual({ x: 1, y: 0 })
  })
  it('never leaves the image and always keeps a pixel', () => {
    for (const [width, height] of [[1, 1], [3, 2], [10, 7], [4000, 3]]) for (const left of [0, 0.333, 0.5, 0.99]) for (const right of [0, 0.005]) for (const ratio of [undefined, 1, 0.01, 100]) {
      const part = imageCrop({ asset: { width, height }, crop: { left, right, top: right, bottom: left }, hotspot: { x: 1, y: 1 } }, ratio)!
      for (const n of [part.left, part.top, part.width, part.height]) expect(Number.isInteger(n)).toBe(true)
      expect(Math.min(part.left, part.top)).toBeGreaterThanOrEqual(0)
      expect(Math.min(part.width, part.height)).toBeGreaterThanOrEqual(1)
      expect(part.left + part.width).toBeLessThanOrEqual(width)
      expect(part.top + part.height).toBeLessThanOrEqual(height)
    }
  })
})

describe('the crop editor', () => {
  const full: Box = { left: 0, top: 0, width: 1, height: 1 }
  const box: Box = { left: 0.2, top: 0.2, width: 0.6, height: 0.4 }
  it('stores what Sanity stores, and nothing when nothing is cut off', () => {
    expect(toCrop(full)).toBeUndefined()
    expect(toCrop({ left: 0.00001, top: 0, width: 0.99999, height: 1 })).toBeUndefined()
    expect(toCrop(box)).toEqual({ _type: 'sanity.imageCrop', left: 0.2, top: 0.2, right: 0.2, bottom: 0.4 })
    const { focus: _, ...back } = croppedPart({ crop: toCrop(box) })
    for (const side of ['left', 'top', 'width', 'height'] as const) expect(back[side]).toBeCloseTo(box[side], 4)
  })
  it('moves within the image', () => {
    expect(moveBox(box, 1, -1)).toEqual({ ...box, left: 0.4, top: 0 })
    expect(moveBox(full, 0.5, 0.5)).toEqual(full)
  })
  it('moves one edge, or two at a corner', () => {
    expect(resizeBox(full, 'w', 0.25, 0.5)).toEqual({ left: 0.25, top: 0, width: 0.75, height: 1 })
    expect(resizeBox(full, 'se', -0.25, -0.5)).toEqual({ left: 0, top: 0, width: 0.75, height: 0.5 })
  })
  it('stays inside the image, not too small, and in shape', () => {
    for (const handle of ['n', 'e', 's', 'w', 'nw', 'ne', 'se', 'sw'] as Handle[]) for (const shape of [undefined, 1, 0.3, 2.5]) for (const dx of [-2, -0.1, 0.1, 2]) for (const dy of [-2, 0.1, 2]) {
      const start = shape ? fitBox(shape, { x: 0.3, y: 0.9 }) : box
      const next = resizeBox(start, handle, dx, dy, shape)
      expect(Math.min(next.left, next.top)).toBeGreaterThanOrEqual(-1e-9)
      expect(Math.max(next.left + next.width, next.top + next.height)).toBeLessThanOrEqual(1 + 1e-9)
      expect(Math.min(next.width, next.height)).toBeGreaterThanOrEqual(0.05 - 1e-9)
      if (shape) expect(next.width / next.height).toBeCloseTo(shape)
      // The other side does not move.
      if (handle.includes('e')) expect(next.left).toBeCloseTo(start.left)
      if (handle.includes('n')) expect(next.top + next.height).toBeCloseTo(start.top + start.height)
    }
  })
  it('makes the largest box of a shape around a point', () => {
    expect(fitBox(0.5, { x: 0.5, y: 0.1 })).toEqual({ left: 0.25, top: 0, width: 0.5, height: 1 })
    expect(fitBox(2, { x: 0.5, y: 0.9 })).toEqual({ left: 0, top: 0.5, width: 1, height: 0.5 })
  })
  it('gives previews the crop', () => {
    const { schema } = defineConfig({ title: 'T', types: [{ name: 'post', type: 'document', fields: [{ name: 'title', type: 'string' }, { name: 'cover', type: 'image' }] }] })
    expect(previewOf(schema.getDocument('post')!, { title: 'A', cover: { asset: { _ref: 'a' }, crop } }).media).toEqual({ assetId: 'a', crop, hotspot: undefined })
  })
})

describe('CmsImage', () => {
  const render = (props: CmsImageProps) => renderToStaticMarkup(createElement(CmsImage, props))
  beforeEach(() => vi.stubEnv('IKU_IMAGE_SOURCES', 'https://media.example.com/files/'))
  afterEach(() => vi.unstubAllEnvs())

  it('shows nothing without a file', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const image of [null, undefined, {}, { asset: null }]) expect(render({ image })).toBe('')
    expect(warn).not.toHaveBeenCalled()
    expect(render({ image: { asset: { _ref: 'x' } } })).toBe('')
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })
  it('reserves the cropped shape and asks for more pixels', () => {
    const html = render({ image: { asset, crop, alt: 'A lake' }, sizes: '(min-width: 800px) 50vw, 100vw' })
    expect(html).toContain('aspect-ratio:1500 / 1400')
    expect(html).toContain('sizes="auto, (min-width: 800px) calc(50vw * 2), calc(100vw * 2)"')
    expect(html).toContain('alt="A lake"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('/_next/image?url=')
  })
  it('loads at once when asked, and fills a frame', () => {
    const html = render({ image: { asset }, fill: true, loading: 'eager', className: 'x', ...{ 'data-cms': '1' } })
    expect(html).toContain('<div data-cms="1" class="x" style="position:absolute')
    expect(html).toContain('sizes="100vw"')
    expect(html).not.toContain('auto,')
  })
  it('uses the text of the library, unless there is a better one', () => {
    expect(render({ image: { asset: { ...asset, altText: 'Library' } } })).toContain('alt="Library"')
    expect(render({ image: { asset: { ...asset, alt: 'Library' }, alt: '' } })).toContain('alt=""')
    expect(render({ image: { asset, alt: 'Field' }, alt: 'Own' })).toContain('alt="Own"')
  })
  it('gives the original where Next.js would refuse or not help', () => {
    const resized = (url: string, more = {}) => render({ image: { asset: { ...asset, url, ...more } } }).includes('/_next/image')
    expect(resized('https://media.example.com/files/a.jpg')).toBe(true)
    for (const url of ['https://media.example.com/other/a.jpg', 'https://media.example.com.evil.test/files/a.jpg', '//evil.test/a.jpg', 'nonsense', '/a.svg', '/a.gif']) expect(resized(url), url).toBe(false)
    expect(resized('/a.jpg', { size: 60_000_000 })).toBe(false)
    vi.stubEnv('IKU_IMAGE_SOURCES', undefined)
    expect(resized('https://media.example.com/files/a.jpg')).toBe(false)
    expect(resized('/api/cms/media/file/a.jpg')).toBe(true)
  })
  it('shows all of a file without a size', () => {
    const html = render({ image: { asset: { url: asset.url }, crop, hotspot: { x: 0.3, y: 0.4 } }, fill: true })
    expect(html).toContain('object-position:30% 40%')
    expect(render({ image: { asset: { url: asset.url } } })).toContain('height:auto')
  })
  it('scales every kind of sizes', () => {
    expect(scaleSizes('auto, (min-width: 10em) and (max-width: 20em) min(50vw, 30rem), calc(100vw - 2rem)', 1.5)).toBe('auto, (min-width: 10em) and (max-width: 20em) calc(min(50vw, 30rem) * 1.5), calc(calc(100vw - 2rem) * 1.5)')
  })
})

describe('withIku for images', () => {
  const own = { protocol: 'https' as const, hostname: 'cdn.example.com', pathname: '/a/**' }
  afterEach(() => vi.unstubAllEnvs())
  const images = (url: string | undefined, settings?: Parameters<typeof withIku>[0]) => { vi.stubEnv('S3_PUBLIC_URL', url); const { images, env } = withIku(settings); return { ...images, sources: env!.IKU_IMAGE_SOURCES } }

  it('allows only the media folder, next to what the site allows', () => {
    expect(images('https://media.example.com/files/', { images: { remotePatterns: [own], qualities: [50] } })).toEqual({
      qualities: [50], sources: 'https://cdn.example.com/a/ https://media.example.com/files/',
      remotePatterns: [own, { protocol: 'https', hostname: 'media.example.com', port: '', pathname: '/files/**', search: '' }],
    })
    expect(images('http://media.example.com:8080').remotePatterns).toEqual([{ protocol: 'http', hostname: 'media.example.com', port: '8080', pathname: '/**', search: '' }])
    expect(images('https://media.example.com', { images: { localPatterns: [{ pathname: '/img/**' }] } }).localPatterns).toEqual([{ pathname: '/img/**' }, { pathname: '/api/cms/media/file/**', search: '' }, { pathname: '/api/cms/plugins/seo/image/**', search: '' }])
  })
  it('allows no other site when the address is not known or not public', () => {
    for (const url of [undefined, '', 'media.example.com', 'ftp://x.test', 'http://localhost:7070/b', 'http://192.168.1.4', 'http://[::1]/b']) expect(images(url), url).toEqual({ remotePatterns: [], sources: '' })
    expect(images('http://localhost:7070/b', { images: { dangerouslyAllowLocalIP: true } }).sources).toBe('http://localhost:7070/b/')
  })
  it('leaves patterns with wildcards to the site, and everything to its own loader', () => {
    expect(images(undefined, { images: { remotePatterns: [{ hostname: '**.example.com' }, new URL('https://x.test/b/**'), new URL('https://x.test/one.jpg')] }, env: { A: '1' } }).sources).toBe('https://x.test/b/')
    expect(images(undefined, { images: { loader: 'custom', loaderFile: './loader.js' } }).sources).toBe('*')
  })
})
