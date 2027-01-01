import { expect, type Page, test } from '@playwright/test'

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('console', (m) => { if (m.type() === 'error') throw new Error(`console: ${m.text()}`) })
})

const cart = (page: Page) => page.getByRole('dialog', { name: 'Cart' })
const products = (page: Page) => page.getByRole('main').getByRole('listitem')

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

  expect((await page.request.post('/api/cms/auth/login', { data: { email: 'admin@example.com', password: 'correct-horse' } })).ok()).toBe(true)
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
