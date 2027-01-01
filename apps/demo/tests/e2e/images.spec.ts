import { type Browser, expect, type Page, test } from '@playwright/test'

test.beforeEach(({ page }) => { page.on('pageerror', (error) => { throw error }) })

/** Signs in, and makes a draft with a photo of 1200 by 800. */
async function start(page: Page, id: string, more: Record<string, unknown> = {}): Promise<string> {
  expect((await page.request.post('/api/cms/auth/login', { data: { email: 'admin@example.com', password: 'correct-horse' } })).ok()).toBe(true)
  await page.goto('/admin/media')
  const photo = Buffer.from(await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 })
    const draw = canvas.getContext('2d')!
    for (let x = 0; x < 1200; x += 10) for (let y = 0; y < 800; y += 10) { draw.fillStyle = `hsl(${x / 4} ${40 + (y % 60)}% ${30 + y / 20}%)`; draw.fillRect(x, y, 10, 10) }
    return canvas.toDataURL('image/jpeg', 0.95).split(',')[1]
  }), 'base64')
  const ticket = await (await page.request.post('/api/cms/media/presign', { data: { filename: `${id}.jpg`, mimeType: 'image/jpeg', size: photo.length } })).json()
  expect((await page.request.put(ticket.url, { headers: ticket.headers, data: photo })).ok()).toBe(true)
  const asset = await (await page.request.post('/api/cms/media/complete', { data: { key: ticket.key, meta: { filename: `${id}.jpg`, width: 1200, height: 800 } } })).json()
  const cover = { _type: 'image', asset: { _type: 'reference', _ref: asset.id }, alt: 'Photo', ...more }
  expect((await page.request.put(`/api/cms/documents/${id}`, { data: { draft: { _type: 'post', title: id, cover }, rev: null } })).ok()).toBe(true)
  return asset.url
}
const cover = async (page: Page, id: string) => (await (await page.request.get(`/api/cms/documents/${id}`)).json()).draft.cover
const openEditor = async (page: Page, id: string) => {
  await page.goto(`/admin/structure/post/${id}`)
  await page.getByRole('button', { name: 'Crop and focal point' }).click()
  const dialog = page.getByRole('dialog', { name: 'Crop and focal point' })
  await expect(dialog.getByText('×')).toBeVisible()
  // It grows a little while it opens, which would move the places to click.
  await dialog.evaluate((element) => Promise.all(element.getAnimations().map((a) => a.finished)))
  return dialog
}
/** Where the picture is in the dialog. */
const stageOf = async (page: Page) => (await page.locator('[data-part=area]').locator('xpath=../..').boundingBox())!

test('crops with the mouse, and shows it in the field and the list', async ({ page }) => {
  await start(page, 'crop-mouse')
  const dialog = await openEditor(page, 'crop-mouse')
  const { x, y, width, height } = await stageOf(page)
  const drag = async (from: [number, number], to: [number, number]) => {
    await page.mouse.move(x + from[0] * width, y + from[1] * height)
    await page.mouse.down()
    await page.mouse.move(x + to[0] * width, y + to[1] * height, { steps: 4 })
    await page.mouse.up()
  }
  await expect(dialog.getByText('1200 × 800')).toBeVisible()
  await drag([0, 0.3], [0.5, 0.3])
  await drag([1, 1], [0.9, 0.5])
  await expect.poll(() => cover(page, 'crop-mouse')).toMatchObject({ crop: { _type: 'sanity.imageCrop', top: 0 } })
  const { crop } = await cover(page, 'crop-mouse')
  for (const [side, value] of [['left', 0.5], ['right', 0.1], ['bottom', 0.5]] as const) expect(crop[side]).toBeCloseTo(value, 1)

  // A click chooses the focal point. Moving the edge past it takes it along.
  await page.mouse.click(x + 0.6 * width, y + 0.2 * height)
  await expect.poll(async () => (await cover(page, 'crop-mouse')).hotspot?.x).toBeCloseTo(0.6, 1)
  await drag([0.5, 0.4], [0.7, 0.4])
  await expect.poll(async () => (await cover(page, 'crop-mouse')).hotspot?.x).toBeCloseTo(0.7, 1)
  // The middle moves the whole area.
  await drag([0.8, 0.4], [0.8, 0.8])
  await expect.poll(async () => (await cover(page, 'crop-mouse')).crop.top).toBeGreaterThan(0.3)

  await page.keyboard.press('Escape')
  // Both show only the cropped part: the image is much wider than its frame.
  const wider = (image: Element) => image.getBoundingClientRect().width / image.parentElement!.getBoundingClientRect().width
  await expect.poll(() => page.getByRole('img', { name: 'Photo' }).evaluate(wider)).toBeGreaterThan(4)
  await expect.poll(() => page.getByRole('link', { name: /^crop-mouse/ }).locator('img').evaluate(wider)).toBeGreaterThan(4)
})

test('crops with the keyboard in a fixed shape, and resets', async ({ page }) => {
  await start(page, 'crop-keys')
  const dialog = await openEditor(page, 'crop-keys')
  await dialog.getByRole('button', { name: '1:1' }).click()
  await expect(dialog.getByText('800 × 800')).toBeVisible()
  await dialog.getByRole('button', { name: /^Left edge/ }).press('ArrowRight')
  await expect(dialog.getByText('740 × 740')).toBeVisible()
  await dialog.getByRole('button', { name: /^Cropped area/ }).press('Shift+ArrowLeft')
  await dialog.getByRole('button', { name: /^Focal point/ }).press('ArrowUp')
  await expect.poll(() => cover(page, 'crop-keys')).toMatchObject({ hotspot: { _type: 'sanity.imageHotspot', width: 1, height: 1 } })
  await dialog.getByRole('button', { name: 'Reset' }).click()
  await expect.poll(async () => Object.keys(await cover(page, 'crop-keys')).sort()).toEqual(['_type', 'alt', 'asset'])
  await expect(dialog.getByRole('button', { name: 'Reset' })).toBeDisabled()
})

test('crops with a finger on a phone', async ({ browser }: { browser: Browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: test.info().project.use.baseURL })
  const page = await context.newPage()
  await start(page, 'crop-touch')
  await openEditor(page, 'crop-touch')
  const { x, y, width, height } = await stageOf(page)
  const client = await context.newCDPSession(page)
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: [number, number]) => client.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: x + at[0] * width, y: y + at[1] * height }] : [] })
  await touch('touchStart', [0.3, 0])
  for (const part of [0.1, 0.2, 0.25]) await touch('touchMove', [0.3, part])
  await touch('touchEnd')
  await expect.poll(async () => (await cover(page, 'crop-touch')).crop?.top).toBeCloseTo(0.25, 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await context.close()
})

test('keeps what Sanity stored, and hides the button from who may only read', async ({ page }) => {
  const crop = { _type: 'sanity.imageCrop', top: 0.123456, bottom: 0.2, left: 0.1, right: 0.3 }
  const hotspot = { _type: 'sanity.imageHotspot', x: 0.4, y: 0.5, width: 0.25, height: 0.3 }
  await start(page, 'crop-sanity', { crop, hotspot })
  const dialog = await openEditor(page, 'crop-sanity')
  await expect(dialog.getByText('720 × 541')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()
  expect(await cover(page, 'crop-sanity')).toMatchObject({ crop, hotspot })
  await openEditor(page, 'crop-sanity')
  await page.getByRole('button', { name: /^Focal point/ }).press('ArrowRight')
  await expect.poll(async () => (await cover(page, 'crop-sanity')).hotspot).toEqual({ ...hotspot, x: 0.45 })
  expect((await cover(page, 'crop-sanity')).crop).toEqual(crop)

  // What is published is only shown, not edited.
  const { rev } = await (await page.request.put('/api/cms/documents/crop-author', { data: { draft: { _type: 'author', name: 'Kim', photo: await cover(page, 'crop-sanity') }, rev: null } })).json()
  expect((await page.request.post('/api/cms/documents/crop-author/publish', { data: { rev } })).ok()).toBe(true)
  await page.goto('/admin/structure/author/crop-author')
  await expect(page.getByRole('button', { name: 'Crop and focal point' })).toBeVisible()
  await page.getByRole('button', { name: /^Perspective/ }).click()
  await page.getByRole('menuitem', { name: 'Published' }).click()
  await expect(page.getByLabel('Name (required)')).toHaveAttribute('readonly')
  await expect(page.getByRole('button', { name: 'Crop and focal point' })).toHaveCount(0)
})

test('resizes files of the library, and nothing from elsewhere', async ({ page, request }) => {
  const url = await start(page, 'resize')
  const original = (await (await request.get(url)).body()).length
  const resized = (url: string, width: number) => request.get(`/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=75`, { headers: { accept: 'image/webp' } })
  const small = await resized(url, 384)
  expect(small.status()).toBe(200)
  expect(small.headers()['content-type']).toBe('image/webp')
  expect((await small.body()).length).toBeLessThan(original / 4)
  expect((await resized(url, 384)).headers()['x-nextjs-cache']).toBe('HIT')
  for (const other of ['https://example.com/a.jpg', `${url}?v=1`]) expect((await resized(other, 384)).status(), other).toBe(400)
})
