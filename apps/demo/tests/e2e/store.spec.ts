import { expect, type Page, test } from '@playwright/test'

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('console', (m) => { if (m.type() === 'error') throw new Error(`console: ${m.text()}`) })
})

const cart = (page: Page) => page.getByRole('dialog', { name: 'Cart' })
const products = (page: Page) => page.getByRole('main').getByRole('listitem')
const signIn = async (page: Page) => expect((await page.request.post('/api/cms/auth/login', { data: { email: 'admin@example.com', password: 'correct-horse' } })).ok()).toBe(true)

test('lists the products and filters them by category', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Small things that look back')
  await page.getByRole('link', { name: 'Visit the shop' }).click()
  await expect(page).toHaveURL(/\/shop$/)
  await expect(products(page)).toHaveCount(8)
  await expect(products(page).filter({ hasText: 'Nap Beanie' })).toContainText('Sold out')
  await page.getByRole('button', { name: 'Paper' }).click()
  await expect(products(page)).toHaveCount(3)
  await page.getByRole('button', { name: 'All', exact: true }).click()
  await expect(products(page)).toHaveCount(8)
  await page.getByRole('link', { name: 'Nap Beanie' }).click()
  await expect(page).toHaveTitle('Nap Beanie | Iku Store')
  await expect(page.getByRole('button', { name: 'Sold out' })).toBeDisabled()
})

test('keeps a cart in the browser, and has no checkout', async ({ page }) => {
  await page.goto('/shop/notebook')
  const open = page.getByRole('button', { name: /^Cart, / })
  await expect(open).toHaveAccessibleName('Cart, 0 items')
  await page.getByText('Dots', { exact: true }).click()
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(cart(page).getByRole('listitem')).toContainText('Dots')
  await page.keyboard.press('Escape')
  await expect(cart(page)).toBeHidden()

  // The same choice adds up, another one is a line of its own.
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(cart(page).getByRole('listitem')).toHaveCount(1)
  await cart(page).getByRole('button', { name: 'Close' }).click()
  await page.goto('/shop/stickers')
  await page.getByRole('button', { name: 'Add to cart' }).click()
  await expect(cart(page).getByText('Total').locator('..')).toContainText('€34.50')

  await page.reload()
  await expect(open).toHaveAccessibleName('Cart, 3 items')
  await open.click()
  const notebook = cart(page).getByRole('listitem').filter({ hasText: 'Plain Notebook' })
  await notebook.getByRole('button', { name: 'One more' }).click()
  await expect(notebook).toContainText('€42')
  await notebook.getByRole('button', { name: 'One less' }).click()
  await cart(page).getByRole('button', { name: 'Remove Sticker Set' }).click()
  await expect(cart(page).getByText('Total').locator('..')).toContainText('€28')

  await cart(page).getByRole('button', { name: 'Check out' }).click()
  await expect(cart(page).getByRole('status')).toContainText('There is nothing to pay')
  await expect(cart(page).getByRole('textbox')).toHaveCount(0)
  await cart(page).getByRole('button', { name: 'Empty the cart' }).click()
  await expect(cart(page)).toContainText('Nothing in here yet')
})

test('shows a product that was changed in the studio, also in a cart', async ({ page, request }) => {
  await page.goto('/shop/mug')
  await page.getByRole('button', { name: 'Add to cart' }).click()
  const state = async () => (await request.get('/shop/mug')).headers()['x-nextjs-cache']
  await state()
  expect(await state()).toBe('HIT')

  await signIn(page)
  await page.goto('/admin/structure/product/product-mug')
  await page.getByLabel('Title (required)').fill('Evening Mug')
  await page.getByLabel('Price (required)').fill('20')
  await expect(page.getByRole('status').filter({ hasText: /^Edited / })).toBeVisible()
  expect(await (await request.get('/shop/mug')).text()).not.toContain('Evening Mug')
  await page.goto('/api/cms/preview?path=/shop/mug')
  await expect(page.getByRole('heading', { name: 'Evening Mug' })).toHaveAttribute('data-cms-edit', /"path":\["title"\]/)
  await page.getByRole('region', { name: 'Preview' }).getByRole('button', { name: 'Publish' }).click()
  await expect(page.getByRole('region', { name: 'Preview' }).getByRole('status')).toHaveText('Published')

  const html = await (await request.get('/shop/mug')).text()
  expect(html).toContain('Evening Mug')
  expect(html).not.toContain('data-cms-edit')
  await page.goto('/shop')
  await expect(products(page).filter({ hasText: 'Evening Mug' })).toContainText('€20')
  await page.getByRole('button', { name: /^Cart, / }).click()
  await expect(cart(page).getByRole('listitem')).toContainText('Evening Mug')
  await expect(cart(page).getByText('Total').locator('..')).toContainText('€20')
})

test('moves a strip of texts, which can be paused and stands still for people who prefer that', async ({ page }) => {
  await page.goto('/')
  const text = page.getByRole('listitem').filter({ hasText: 'Ships to nowhere' })
  const pause = page.getByRole('checkbox', { name: 'Pause the moving text' })
  const left = async () => (await text.boundingBox())!.x
  const moved = async () => { const before = await left(); await page.waitForTimeout(300); return Math.abs(await left() - before) }
  // The copies that fill the screen are not there for screen readers.
  await expect(text).toHaveCount(1)
  await expect.poll(moved).toBeGreaterThan(1)
  await pause.focus()
  await page.keyboard.press('Space')
  await expect(pause).toBeChecked()
  await expect.poll(moved).toBe(0)
  await pause.press('Space')
  await expect.poll(moved).toBeGreaterThan(1)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(pause).toBeHidden()
  await expect.poll(moved).toBe(0)
  await expect(text).toBeInViewport()
  for (const reducedMotion of ['reduce', 'no-preference'] as const) {
    await page.emulateMedia({ reducedMotion })
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      expect(await page.evaluate(() => { scrollTo(500, 0); return scrollX }), `${width} ${reducedMotion}`).toBe(0)
    }
  }
})

test('shows the label of a product, unless it is sold out', async ({ page }) => {
  await page.goto('/')
  await expect(products(page).filter({ hasText: 'Lookout Cap' })).toContainText('New')
  await page.goto('/shop')
  await expect(products(page).filter({ hasText: 'Lookout Cap' })).toContainText('New')
  await page.goto('/shop/cap')
  await expect(page.getByRole('article').getByText('New', { exact: true })).toBeVisible()

  await signIn(page)
  const { draft, rev } = await (await page.request.get('/api/cms/documents/product-tote')).json()
  const saved = await (await page.request.put('/api/cms/documents/product-tote', { data: { draft: { ...draft, label: 'Last one', soldOut: true }, rev } })).json()
  expect((await page.request.post('/api/cms/documents/product-tote/publish', { data: { rev: saved.rev } })).ok()).toBe(true)
  await page.goto('/shop')
  await expect(products(page).filter({ hasText: 'Big Tote' })).toContainText('Sold out')
  await expect(page.getByText('Last one')).toHaveCount(0)
  await page.goto('/shop/tote')
  await expect(page.getByRole('button', { name: 'Sold out' })).toBeDisabled()
  await expect(page.getByText('Last one')).toHaveCount(0)
})

test('selects the texts of the footer when they are clicked in the preview', async ({ page }) => {
  await signIn(page)
  await page.goto('/admin/presentation?preview=/about')
  const footer = page.frameLocator('iframe[title=Website]').getByRole('contentinfo')
  const selected = page.getByRole('group', { name: 'Selected in the page' })
  await footer.getByText('Nothing here is for sale.').click()
  await expect(selected).toContainText('Description of Iku Store')
  await footer.getByRole('link', { name: 'hello@example.com' }).click()
  await expect(selected).toContainText('Email address of Iku Store')
  await footer.getByRole('link', { name: 'Iku on GitHub' }).click()
  await expect(selected).toContainText('More links in the footer of Iku Store')
})
