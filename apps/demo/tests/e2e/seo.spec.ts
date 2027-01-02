import { expect, type Page, test } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 3111)
const SITE = `http://localhost:${PORT}`
const login = async (page: Page) => expect((await page.request.post('/api/cms/auth/login', { data: { email: 'admin@example.com', password: 'correct-horse' } })).ok()).toBe(true)
const publish = async (page: Page, id: string, change: object, rev: string | null = null) => {
  const saved = await (await page.request.put(`/api/cms/documents/${id}`, { data: { draft: change, rev } })).json()
  const answer = await page.request.post(`/api/cms/documents/${id}/publish`, { data: { rev: saved.rev } })
  expect(answer.status()).toBe(200)
  return (await answer.json()).rev as string
}
const preview = (page: Page) => page.getByRole('region', { name: 'Preview', exact: true })

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('console', (m) => { if (m.type() === 'error') throw new Error(`console: ${m.text()}`) })
})

test('the sitemap follows what is published', async ({ page, request }) => {
  const sitemap = async () => (await request.get('/sitemap.xml')).text()
  const robots = await (await request.get('/robots.txt')).text()
  expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`)
  // Visitors choose this header, so nothing may come of it.
  expect(await (await request.get('/robots.txt', { headers: { 'x-forwarded-host': 'evil.example' } })).text()).toBe(robots)
  const before = await sitemap()
  for (const path of ['/', '/shop', '/shop/mug', '/blog/one-table']) expect(before).toContain(`<loc>${SITE}${path}</loc>`)
  expect(before).not.toMatch(/author|category|settings|form-contact/)

  await login(page)
  const hidden = { _type: 'page', title: 'Offer', slug: { _type: 'slug', current: 'seo-offer' } }
  const rev = await publish(page, 'seo-offer', hidden)
  expect(await sitemap()).toContain(`<loc>${SITE}/seo-offer</loc>`)
  const tags = async () => (await request.get('/seo-offer')).text()
  expect(await tags()).toContain(`<link rel="canonical" href="${SITE}/seo-offer"/>`)
  await publish(page, 'seo-offer', { ...hidden, seo: { _type: 'seo', noIndex: true } }, rev)
  expect(await sitemap()).not.toContain('seo-offer')
  expect(await tags()).toMatch(/<meta name="robots" content="noindex[^"]*"\/>/)
  expect((await request.get('/sitemap.xml')).headers()['content-type']).toContain('xml')
  // Other tests look for a page with this title.
  expect((await page.request.delete('/api/cms/documents/seo-offer')).ok()).toBe(true)
})

test('there is no sitemap without SITE_URL', async ({ request }) => {
  const other = `http://localhost:${PORT + 100}`
  expect((await request.get(`${other}/sitemap.xml`)).status()).toBe(404)
  const robots = await request.get(`${other}/robots.txt`)
  expect([robots.status(), await robots.text()]).toEqual([200, 'User-Agent: *\nAllow: /\n\n'])
  expect(await (await request.get(`${other}/shop`)).text()).not.toMatch(/canonical|og:image|localhost/)
})

test('a shared page has the image that an editor cropped', async ({ page, request }) => {
  const image = async (path: string) => {
    const html = await (await request.get(path)).text()
    const url = /<meta property="og:image" content="([^"]+)"/.exec(html)![1].replaceAll('&amp;', '&')
    const file = await request.get(url, { headers: { accept: '*/*' }, maxRedirects: 0 })
    expect([file.status(), file.headers()['content-type']], url).toEqual([200, expect.stringMatching(/^image\/(png|jpeg)/)])
    return { url, file }
  }
  expect((await image('/shop/mug')).url).toContain('media%2Ffile')
  const { url, file } = await image('/')
  expect(url).toContain('plugins%2Fseo%2Fimage%2Fpage-home')
  await page.goto('/robots.txt')
  const size = await page.evaluate(async (data) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
    return [bitmap.width, bitmap.height]
  }, (await file.body()).toString('base64')).catch((e) => String(e))
  expect(size).toEqual([1200, 630])
})

test('shows what search engines and other sites will, while typing', async ({ page, request }) => {
  await login(page)
  await page.goto('/admin/structure/post/post-sanity')
  const title = page.getByLabel('Title (required)')
  await expect(title).toBeVisible()
  // Only behind its own tab.
  await expect(preview(page)).toHaveCount(0)
  await page.getByRole('tab', { name: 'Search and sharing' }).click()
  const [search, shared] = [preview(page).getByRole('figure', { name: 'In search results' }), preview(page).getByRole('figure', { name: 'When shared' })]
  await expect(search).toContainText(`localhost:${PORT} › blog › bring-your-content-along`)
  // The same as on the site.
  const html = await (await request.get('/blog/bring-your-content-along')).text()
  const live = /<title>([^<]+)/.exec(html)![1]
  expect(live).toBe('Bring your content along | Iku Store')
  await expect(search).toContainText(live)
  await expect(shared).toContainText('Coming from Sanity?')
  expect(html).toContain('Coming from Sanity?')
  await expect(shared.locator('img')).toHaveAttribute('src', /media\/file/)
  await expect(preview(page).getByRole('list', { name: 'Tips' })).toHaveCount(0)

  await page.getByLabel('Title for search engines').fill('Move from Sanity')
  await expect(search).not.toContainText('Iku Store')
  await expect(shared).toContainText('Move from Sanity')
  const field = page.locator('[data-field="seo.description"]').getByRole('textbox')
  await field.fill('long '.repeat(40))
  await expect(preview(page).getByRole('list', { name: 'Tips' })).toContainText('The description has 199 characters')
  await field.fill('')
  await expect(search).toContainText('Coming from Sanity?')
  await page.getByText('Keep out of search engines').click()
  await expect(search).toHaveText(/Search engines leave this page out/)
})
