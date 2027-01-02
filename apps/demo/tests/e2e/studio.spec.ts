import { expect, type Page, test } from '@playwright/test'
import { strToU8, zipSync } from 'fflate'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC', 'base64')

const PORT = Number(process.env.E2E_PORT ?? 3111)
const codeField = (page: Page) => page.getByLabel('Code from the email')
/** Only the server in developer mode has a way to send email, so only that one asks for codes. */
const codeFromMail = async (page: Page) => {
  // The field appears once the email is on its way.
  await expect(codeField(page)).toBeVisible()
  return /code is (\d{6})/.exec((await (await page.request.get(`http://localhost:${PORT + 200}/`)).json()).at(-1).text)![1]
}
const login = async (page: Page) => {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('admin@example.com')
  await page.getByLabel('Password').fill('correct-horse')
  await page.getByRole('button', { name: 'Sign in' }).click()
  if (new URL(page.url()).port === String(PORT + 100)) {
    await codeField(page).fill(await codeFromMail(page))
    await page.getByRole('button', { name: 'Sign in' }).click()
  }
  await expect(page.getByRole('navigation', { name: 'Studio' })).toBeVisible()
}
const signOut = async (page: Page) => {
  await page.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
}
/** Adds a published document through the API. Call it after signing in. */
const create = async (page: Page, id: string, draft: Record<string, unknown>) => {
  const { rev } = await (await page.request.put(`/api/cms/documents/${id}`, { data: { draft, rev: null } })).json()
  expect((await page.request.post(`/api/cms/documents/${id}/publish`, { data: { rev } })).status()).toBe(200)
}
const examplePost = (title: string, slug: string) => ({ _type: 'post', title, slug: { _type: 'slug', current: slug }, publishedAt: '2020-01-01T09:00:00.000Z', author: { _type: 'reference', _ref: 'author-robin' } })
// Next.js adds an empty alert of its own to every page.
const alert = (page: Page) => page.locator('[role=alert]:not(#__next-route-announcer__)')
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: /^(Edited|Published) / })).toBeVisible()
const publish = async (page: Page) => {
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /^Published / })).toBeVisible()
}

const more = async (page: Page, option: string) => {
  await page.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: option }).click()
}
const choose = async (page: Page, label: string, option: string) => {
  await page.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}

// Any uncaught error or console error in any test is a failure.
test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => { throw error })
  page.on('console', (m) => { if (m.type() === 'error' && !/40[0-9]|422/.test(m.text())) throw new Error(`console: ${m.text()}`) })
})

test('keeps visitors out of the studio and its API', async ({ page, request }) => {
  await page.goto('/admin/structure/post')
  await expect(page).toHaveURL(/\/admin\/login\?to=%2Fadmin%2Fstructure%2Fpost$/)
  for (const path of ['/api/cms/documents?type=post', '/api/cms/documents/post-hello', '/api/cms/media', '/api/cms/users', '/api/cms/preview?path=/']) {
    expect((await request.get(path)).status(), path).toBe(401)
  }
  expect((await request.put('/api/cms/documents/x', { data: { draft: { _type: 'post' }, rev: null } })).status()).toBe(401)
  await page.getByLabel('Email').fill('admin@example.com')
  await page.getByLabel('Password').fill('wrong-password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(alert(page)).toContainText('incorrect')
})

test('blocks writes from other sites', async ({ page }) => {
  await login(page)
  const response = await page.request.put('/api/cms/documents/evil', { headers: { origin: 'https://evil.example' }, data: { draft: { _type: 'post' }, rev: null } })
  expect(response.status()).toBe(403)
})

test('writes, publishes, edits and unpublishes a post', async ({ page }) => {
  // Pages that do not exist are not kept: anyone can make up addresses.
  for (let i = 0; i < 3; i++) {
    const missing = await page.goto('/blog/my-first-post')
    expect(missing?.status()).toBe(404)
    expect(missing?.headers()['x-nextjs-cache']).not.toBe('HIT')
    expect(missing?.headers()['content-security-policy']).toContain("frame-ancestors 'self'")
  }

  await login(page)
  await page.getByRole('link', { name: 'Posts', exact: true }).click()
  await page.getByRole('region', { name: 'Posts' }).getByRole('button', { name: 'Create new post' }).click()
  await page.getByLabel('Title (required)').fill('My first post')
  await page.getByRole('button', { name: 'Generate' }).click()
  await expect(page.getByLabel('Slug (required)')).toHaveValue('my-first-post')

  const body = page.getByRole('textbox', { name: 'Body' })
  await body.click()
  await page.keyboard.type('Hello bold world')
  await page.keyboard.press('ControlOrMeta+A')
  await page.getByRole('button', { name: 'Bold' }).click()
  await page.getByRole('button', { name: 'Link' }).click()
  await page.getByRole('dialog').getByLabel('URL (required)').fill('https://example.com/a')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await saved(page)

  // The author is required, so publishing is blocked until there is one.
  await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled()
  await page.getByRole('tab', { name: /Details/ }).click()
  await page.getByRole('group', { name: /Author/ }).getByRole('combobox').fill('robin')
  await page.getByRole('option', { name: /Robin Vale/ }).click()
  await page.getByLabel('Add a tag').fill('fresh')
  await page.keyboard.press('Enter')
  await publish(page)

  await page.goto('/blog/my-first-post')
  await expect(page.getByRole('heading', { name: 'My first post' })).toBeVisible()
  await expect(page.locator('strong')).toHaveText('Hello bold world')
  await expect(page.getByRole('link', { name: 'Hello bold world' })).toHaveAttribute('href', 'https://example.com/a')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'My first post' })).toBeVisible()

  // A draft change stays private until it is published.
  await page.goto('/admin/structure/post')
  await page.getByRole('link', { name: /My first post/ }).click()
  await page.getByLabel('Title (required)').fill('A better title')
  await saved(page)
  await expect(page.getByRole('link', { name: /A better title.*Edited/ })).toBeVisible()
  await page.goto('/blog/my-first-post')
  await expect(page.getByRole('heading', { name: 'My first post' })).toBeVisible()
  await page.goto('/api/cms/preview?path=/blog/my-first-post')
  await expect(page.getByRole('heading', { name: 'A better title' })).toBeVisible()
  await page.getByRole('link', { name: 'Stop preview' }).click()
  await page.goto('/blog/my-first-post')
  await expect(page.getByRole('heading', { name: 'My first post' })).toBeVisible()

  await page.goto('/admin/structure/post')
  await page.getByRole('link', { name: /A better title/ }).click()
  await page.getByRole('button', { name: 'Document actions' }).click()
  await page.getByRole('menuitem', { name: 'Unpublish' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Unpublish' }).click()
  await expect(page.getByText('The document was unpublished')).toBeVisible()
  expect((await page.goto('/blog/my-first-post'))?.status()).toBe(404)
})

test('builds a page from sections with an uploaded image', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/page')
  await page.getByRole('link', { name: /About/ }).click()
  await page.getByRole('button', { name: 'Add item' }).click()
  await page.getByRole('menuitem', { name: 'Hero' }).click()
  await page.getByLabel('Heading (required)').fill('We are here')
  await page.locator('input[type=file]').first().setInputFiles({ name: 'Team Photo.png', mimeType: 'image/png', buffer: PNG })
  const item = page.getByRole('dialog', { name: 'Edit Hero' })
  await expect(item.getByRole('img', { name: 'Team Photo.png' })).toBeVisible()
  await item.getByRole('button', { name: 'Crop and focal point' }).click()
  await page.getByRole('button', { name: /^Focal point/ }).press('ArrowRight')
  await page.keyboard.press('Escape')
  await item.getByLabel('Alternative text').fill('The team')
  await item.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('button', { name: 'Actions for item 2' }).click()
  await page.getByRole('menuitem', { name: 'Move up' }).click()
  await expect(page.getByRole('group', { name: 'Sections' }).getByRole('listitem').first()).toContainText('We are here')
  await publish(page)

  await page.goto('/about')
  await expect(page.locator('main section').first()).toContainText('We are here')
  const image = page.getByRole('img', { name: 'The team' })
  await expect(image).toBeVisible()
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0)
  // The focal point that was moved in the studio.
  await expect(image).toHaveAttribute('style', /left:[^;]* \* 0\.55,/)

  await page.goto('/admin/media')
  await page.getByRole('button', { name: /^Team Photo\.png/ }).click()
  const details = page.getByRole('dialog', { name: 'Team Photo.png' })
  await expect(details.getByRole('region', { name: 'Used in' }).getByRole('link', { name: /About/ })).toBeVisible()
  await details.getByRole('button', { name: 'Delete file' }).click()
  const warning = page.getByRole('dialog', { name: 'This file cannot be deleted yet' })
  await expect(warning).toContainText('is used in 1 document.')
  await expect(warning.getByRole('button', { name: 'Delete' })).toHaveCount(0)
  await warning.getByRole('link', { name: /About/ }).click()
  await expect(page.getByLabel('Title (required)')).toHaveValue('About')
})

test('describes, tags, finds and deletes files in the media library', async ({ page }) => {
  await login(page)
  await page.goto('/admin/media')
  const files = page.getByRole('list', { name: 'Files' })
  const details = page.getByRole('dialog')
  await page.locator('input[type=file]').setInputFiles(['one', 'two', 'three'].map((n) => ({ name: `lib-${n}.png`, mimeType: 'image/png', buffer: PNG })))
  await expect(files.getByRole('button', { name: /^lib-three/ })).toBeVisible()

  await files.getByRole('button', { name: /^lib-one/ }).click()
  await details.getByLabel('Alternative text').fill('A red square')
  await details.getByLabel('Title', { exact: true }).fill('Library one')
  await details.getByLabel('Tags', { exact: true }).fill('lib-tag')
  await page.getByRole('option', { name: 'Create “lib-tag”' }).click()
  // The first Escape is for the list.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option')).toHaveCount(0)
  await expect(details.getByRole('button', { name: 'Remove lib-tag' })).toBeVisible()

  // Escape closes the window without losing what was typed, also when saving is slow.
  await page.route('**/api/cms/media/*', async (route) => { if (route.request().method() === 'PATCH') await new Promise((done) => setTimeout(done, 1500)); await route.continue() })
  await details.getByLabel('Credit').fill('Robin')
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await files.getByRole('button', { name: /^Library one/ }).click()
  await expect(details.getByLabel('Credit')).toHaveValue('Robin', { timeout: 1000 })
  await page.waitForResponse((r) => r.request().method() === 'PATCH')
  await page.unroute('**/api/cms/media/*')
  await details.getByLabel('Tags', { exact: true }).click()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await page.reload()
  await files.getByRole('button', { name: /^Library one/ }).click()
  await expect(details.getByRole('button', { name: 'Remove lib-tag' })).toBeVisible()
  await details.getByRole('button', { name: 'Previous file' }).click()
  await expect(page.getByRole('dialog', { name: 'lib-two.png' }).getByLabel('Credit')).toHaveValue('')
  await details.getByRole('button', { name: 'Close dialog' }).click()

  // Several at once: from here up to there.
  const selection = page.getByRole('group', { name: 'Selection' })
  await expect(selection).toHaveCount(0)
  await files.getByRole('checkbox', { name: /lib-three/ }).click()
  await expect(selection).toContainText('1 selected')
  await files.getByRole('checkbox', { name: /lib-two/ }).click({ modifiers: ['Shift'] })
  await expect(selection).toContainText('2 selected')
  await selection.getByText('Tags').click()
  await page.getByPlaceholder('Find or create a tag').fill('lib')
  await page.getByRole('option', { name: 'lib-tag' }).click()
  await page.keyboard.press('Escape')

  // Found by their text or tag.
  await page.getByLabel('Search files').fill('red square')
  await expect(files.getByRole('listitem')).toHaveCount(1)
  await page.getByLabel('Search files').fill('lib-tag')
  await expect(files.getByRole('listitem')).toHaveCount(3)
  await choose(page, 'Use', 'No alternative text')
  await expect(files.getByRole('listitem')).toHaveCount(2)
  await choose(page, 'Use', 'Used or not')
  await expect(files.getByRole('listitem')).toHaveCount(3)

  for (const name of [/lib-two/, /lib-three/]) await files.getByRole('checkbox', { name }).click()
  await selection.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog', { name: 'Delete 2 files?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(files.getByRole('listitem')).toHaveCount(1)
  await page.reload()
  await files.getByRole('button', { name: /^Library one/ }).click()
  await expect(details.getByLabel('Alternative text')).toHaveValue('A red square')
  await details.getByRole('button', { name: 'Delete file' }).click()
  await page.getByRole('dialog', { name: 'Delete this file?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(files.getByRole('button', { name: /^Library one/ })).toHaveCount(0)
})

test('puts an image inside rich text', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/post/post-hello')
  await page.getByRole('textbox', { name: 'Body' }).getByText('Documents are stored as JSON.').click()
  await page.getByRole('button', { name: 'Insert' }).click()
  await page.getByRole('menuitem', { name: 'Image' }).click()
  const dialog = page.getByRole('dialog', { name: 'Edit Image' })
  await dialog.locator('input[type=file]').setInputFiles({ name: 'inline.png', mimeType: 'image/png', buffer: PNG })
  await dialog.getByLabel('Alternative text').fill('Inline picture')
  await dialog.getByRole('button', { name: 'Done' }).click()
  await saved(page)
  await publish(page)
  await page.goto('/blog/one-table')
  await expect(page.getByRole('img', { name: 'Inline picture' })).toBeVisible()
})

test('warns when two people edit the same document', async ({ page, context }) => {
  await login(page)
  const other = await context.newPage()
  await page.goto('/admin/structure/category/category-guides')
  await other.goto('/admin/structure/category/category-guides')
  await other.getByLabel('Description').fill('From the other tab')
  await saved(other)
  await page.getByLabel('Description').fill('From this tab')
  await expect(alert(page)).toContainText('Someone else changed this document')
  await page.getByRole('button', { name: 'Overwrite with mine' }).click()
  await saved(page)
  await page.reload()
  await expect(page.getByLabel('Description')).toHaveValue('From this tab')
})

test('shows who else is editing, and picks up their changes', async ({ page, browser }) => {
  await login(page)
  expect((await page.request.post('/api/cms/users', { data: { email: 'robin@example.com', password: 'another-horse', name: 'Robin Vale', role: 'editor' } })).status()).toBe(200)
  await create(page, 'shared', { _type: 'category', title: 'Shared', description: 'Before' })
  await page.clock.install()
  const checks: string[] = []
  page.on('request', (r) => { if (r.url().endsWith('/presence') || r.postData()?.includes('/presence"')) checks.push(r.url()) })
  await page.goto('/admin/structure/category/shared')
  await expect(page.getByLabel('Description')).toHaveValue('Before')
  const here = page.getByRole('list', { name: 'Also here' })
  await expect(here).toHaveCount(0)

  const context = await browser.newContext()
  const robin = await context.newPage()
  await robin.goto(new URL('/admin/login', page.url()).href)
  await robin.getByLabel('Email').fill('robin@example.com')
  await robin.getByLabel('Password').fill('another-horse')
  await robin.getByRole('button', { name: 'Sign in' }).click()
  await expect(robin.getByRole('navigation', { name: 'Studio' })).toBeVisible()
  await robin.clock.install()
  await robin.goto(new URL('/admin/structure/category/shared', page.url()).href)
  // The one who arrives second knows at once.
  await expect(robin.getByRole('list', { name: 'Also here' }).getByRole('listitem')).toHaveCount(1)
  await robin.clock.runFor(15_000)
  await robin.getByLabel('Description').fill('By Robin')
  await robin.clock.runFor(2_000)
  await saved(robin)

  // The first one finds out within a minute, and sees the new text without reloading.
  const before = checks.length
  await page.clock.runFor(60_000)
  await expect(page.getByText('Robin Vale is editing this document.')).toBeVisible()
  await expect(page.getByLabel('Description')).toHaveValue('By Robin')
  expect(checks.length).toBe(before + 1)

  // Away from the keyboard for long: no more requests.
  await page.clock.runFor(10 * 60_000)
  const idle = checks.length
  await page.clock.runFor(10 * 60_000)
  expect(checks.length).toBe(idle)

  await context.close()
})

test('saves and refreshes the list in one call, and publishing is not taken for someone else', async ({ page }) => {
  await login(page)
  await create(page, 'one-call', { _type: 'category', title: 'One call', description: 'Before' })
  await page.goto('/admin/structure/category/one-call')
  await expect(page.getByLabel('Description')).toHaveValue('Before')
  await page.waitForLoadState('networkidle')
  const calls: string[] = []
  page.on('request', (r) => { if (r.url().includes('/api/cms/')) calls.push(new URL(r.url()).pathname) })
  await page.getByLabel('Title (required)').fill('One call, renamed')
  await saved(page)
  // The list shows the new title, without a call of its own.
  await expect(page.getByRole('link', { name: 'One call, renamed' })).toBeVisible()
  await page.waitForTimeout(500)
  expect(calls).toEqual(['/api/cms/batch'])
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByText(/^Published just now/)).toBeVisible()
  await page.waitForTimeout(500)
  expect(calls).toEqual(['/api/cms/batch', '/api/cms/batch'])
  await expect(page.getByText('Updated with changes made by someone else')).toHaveCount(0)
})

test('protects referenced documents and shows where they are used', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/author/author-robin')
  await page.getByRole('button', { name: 'Document actions' }).click()
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByRole('dialog', { name: 'Used by' }).getByRole('link', { name: 'One table for every content type' })).toBeVisible()
})

test('serves published content only through the public API', async ({ request }) => {
  const list = await (await request.get(`/api/cms/content/post?expand=author&order=-publishedAt&filter=${encodeURIComponent('{"featured":true}')}`)).json()
  expect(list.items[0]).toMatchObject({ _id: 'post-hello', author: { name: 'Robin Vale' } })
  expect((await request.get('/api/cms/content/post/my-first-post')).status()).toBe(404)
  expect((await request.get('/api/cms/content/nope')).status()).toBe(404)
  const bad = await request.get('/api/cms/content/post?filter=nope')
  expect(bad.status()).toBe(400)
  expect(bad.headers()['x-request-id']).toBe((await bad.json()).error.requestId)
})

test('lets admins manage users and limits editors', async ({ page, browser }) => {
  await login(page)
  await page.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Add user' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Ed')
  await dialog.getByLabel('Email').fill('ed@example.com')
  await dialog.getByLabel('Password').fill('editor-password')
  await dialog.getByRole('button', { name: 'Add user' }).click()
  await expect(page.getByText('ed@example.com')).toBeVisible()
  const editor = await browser.newContext()
  expect((await editor.request.post('/api/cms/auth/login', { data: { email: 'ed@example.com', password: 'editor-password' } })).ok()).toBe(true)
  expect((await editor.request.get('/api/cms/documents?type=post')).status()).toBe(200)
  expect((await editor.request.get('/api/cms/users')).status()).toBe(403)
  // Editors have settings of their own, without the users.
  const settings = await editor.newPage()
  await settings.goto(new URL('/admin/settings', page.url()).href)
  await expect(settings.getByRole('heading', { name: 'Appearance' })).toBeVisible()
  await expect(settings.getByRole('heading', { name: 'Users' })).toHaveCount(0)
  await expect(settings.locator('.studio')).toHaveAttribute('data-scheme', 'dark')
  await settings.getByText('Light', { exact: true }).click()
  await expect(settings.locator('.studio')).toHaveAttribute('data-scheme', 'light')
  await editor.close()
})

test('serves pages from the static cache until something is published', async ({ page, request }) => {
  await login(page)
  await create(page, 'post-isr', examplePost('Cached', 'isr-post'))
  const state = async () => (await request.get('/blog/isr-post')).headers()['x-nextjs-cache']
  await state()
  expect(await state()).toBe('HIT')
  await page.goto('/admin/structure/post/post-isr')
  await page.getByLabel('Title (required)').fill('Fresh after publishing')
  await saved(page)
  expect(await state()).toBe('HIT')
  await publish(page)
  expect(await (await request.get('/blog/isr-post')).text()).toContain('Fresh after publishing')
  expect(await state()).toBe('HIT')
})

test('opens references beside the document', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/post/post-hello')
  await page.getByRole('tab', { name: 'Details' }).click()
  await page.getByRole('group', { name: /Author/ }).getByRole('link', { name: /Robin Vale/ }).click()
  await expect(page).toHaveURL(/post-hello\/author-robin,type=author$/)
  await expect(page.getByLabel('Name (required)')).toHaveValue('Robin Vale')
  await page.goBack()
  await expect(page.getByLabel('Name (required)')).toHaveCount(0)
})

test('lists validation errors and jumps to the field', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/page/new-page,template=page')
  await page.getByLabel('Title (required)').fill('x')
  await page.getByRole('button', { name: 'Add item' }).click()
  await page.getByRole('menuitem', { name: 'Hero' }).click()
  await page.getByRole('button', { name: 'Close dialog' }).click()
  await page.getByRole('tab', { name: 'Search and sharing' }).click()
  await more(page, 'Validation')
  // A panel on the right of the document, as high as it is. The form beside it stays usable.
  const panel = page.getByRole('dialog', { name: 'Validation' })
  const pane = panel.locator('xpath=ancestor::section[1]')
  await expect.poll(async () => { const [a, b] = [(await panel.boundingBox())!, (await pane.boundingBox())!]; return [a.x + a.width - b.x - b.width, a.y - b.y, a.height - b.height] }).toEqual([0, 0, 0])
  await page.getByRole('tab', { name: 'All fields' }).click()
  await expect(panel).toBeVisible()
  await page.getByRole('button', { name: /Sections \/ Hero \/ Heading/ }).click()
  await expect(page.getByRole('dialog', { name: 'Validation' })).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Edit Hero' }).getByLabel('Heading (required)')).toBeFocused()
})

test('opens menus right after loading, before anything else happened', async ({ page }) => {
  await login(page)
  for (const [button, item] of [['User menu', 'Settings'], [/^Perspective/, 'Published']] as const) {
    await page.goto('/admin/structure')
    await page.getByRole('button', { name: button }).click()
    // In the studio itself, because its colours only apply there.
    await expect(page.locator('.studio').getByRole('menuitem', { name: item })).toBeVisible()
  }
})

test('switches between drafts and published content', async ({ page }) => {
  await login(page)
  await create(page, 'category-news', { _type: 'category', title: 'News' })
  await page.goto('/admin/structure/category/category-news')
  await page.getByLabel('Title (required)').fill('Newsroom')
  await saved(page)
  await page.getByRole('button', { name: /^Perspective/ }).click()
  await page.getByRole('menuitem', { name: 'Published' }).click()
  await expect(page.getByLabel('Title (required)')).toHaveValue('News')
  await expect(page.getByLabel('Title (required)')).toHaveAttribute('readonly')
  await expect(page.getByRole('region', { name: 'Categories' }).getByRole('link', { name: /^News\b/ })).toBeVisible()
})

test('translates a document, and shows each language on its own page', async ({ page, request }) => {
  await login(page)
  await create(page, 'offer', { _type: 'page', title: 'Offer', slug: { _type: 'slug', current: 'offer' }, sections: [{ _type: 'hero', _key: 'a', heading: 'Our offer' }] })
  await page.goto('/admin/structure/page/offer')
  const list = page.getByRole('region', { name: 'Pages' })
  await expect(list.getByRole('link', { name: /^Offer/ })).toBeVisible()
  await page.getByRole('button', { name: 'Language: English' }).click()
  await page.getByRole('menuitem', { name: /Nederlands/ }).click()
  // The copy opens in the same place, and the list moves along to that language.
  await expect(page).toHaveURL(/\/structure\/page\/offer-nl$/)
  await expect(page.getByRole('button', { name: 'Language: Nederlands' })).toBeVisible()
  await expect(list.getByRole('link')).toHaveCount(1)
  await page.getByLabel('Title (required)').fill('Aanbod')
  await saved(page)
  expect((await request.get('/nl/offer')).status()).toBe(404)
  await publish(page)
  await page.goto('/nl/offer')
  await expect(page).toHaveTitle('Aanbod | Iku Store')
  await page.getByRole('navigation', { name: 'Languages' }).getByRole('link', { name: 'English' }).click()
  await expect(page).toHaveURL(/\/offer$/)
  await expect(page).toHaveTitle('Offer | Iku Store')

  await page.goto('/admin/structure/page/offer-nl')
  await page.getByRole('button', { name: 'Language: Nederlands' }).click()
  await page.getByRole('menuitem', { name: 'English' }).click()
  await expect(page).toHaveURL(/\/structure\/page\/offer$/)
  await expect(page.getByLabel('Title (required)')).toHaveValue('Offer')
  await list.getByLabel('Language').click()
  await page.getByRole('option', { name: 'Nederlands' }).click()
  await page.getByRole('region', { name: 'Pages' }).getByRole('button', { name: 'Create new page' }).click()
  await expect(page.getByRole('button', { name: 'Language: Nederlands' })).toBeVisible()
})

test('loads the plugins of the project', async ({ page }) => {
  await login(page)
  await page.goto('/admin/structure/post/post-hello')
  await expect(page.getByText('1 min read')).toBeVisible()
})

test('keeps older versions of a document and restores one', async ({ page }) => {
  await login(page)
  await create(page, 'versions', { _type: 'category', title: 'First title', slug: { _type: 'slug', current: 'versions' } })
  await page.goto('/admin/structure/category/versions')
  const title = page.getByLabel('Title (required)')
  await title.fill('Second title')
  await saved(page)
  await publish(page)
  await more(page, 'History')
  const versions = page.getByRole('list', { name: 'Versions' }).getByRole('button')
  await expect(versions).toHaveCount(2)
  await expect(versions.first()).toContainText(/Published \(current\)You, /)
  await versions.nth(1).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('status').filter({ hasText: 'This is an older version.' })).toContainText('Different from the current draft: Title')
  await expect(title).toHaveValue('First title')
  await expect(title).not.toBeEditable()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect(title).toBeEditable()
  await expect(title).toHaveValue('First title')
  await more(page, 'History')
  await expect(versions).toHaveCount(3)
  // Only the draft went back.
  const { draft, published } = await (await page.request.get('/api/cms/documents/versions')).json()
  expect([draft.title, published.title]).toEqual(['First title', 'Second title'])
})

test('picks dates, switches and roles without the controls of the browser', async ({ page }) => {
  await login(page)
  await create(page, 'post-controls', examplePost('Controls', 'controls'))
  await page.goto('/admin/structure/post/post-controls')
  await page.getByRole('tab', { name: 'Details' }).click()
  const draft = async () => (await (await page.request.get('/api/cms/documents/post-controls')).json()).draft
  const at = (y: number, m: number, d: number, h: number, min: number) => page.evaluate((x) => new Date(x[0], x[1] - 1, x[2], x[3], x[4]).toISOString(), [y, m, d, h, min])

  await page.getByRole('switch', { name: 'Featured' }).check()
  const field = page.getByLabel(/^Publish date/)
  await field.click()
  const day = page.getByLabel('Date, as year-month-day')
  await day.fill('2026-02-31')
  await day.fill('2026-03-14')
  await expect(page.getByRole('grid', { name: /March 2026/ })).toBeVisible()
  await page.getByRole('button', { name: /March 20th, 2026/ }).click()
  await page.getByLabel('Time').fill('16:45')
  await page.keyboard.press('Escape')
  await expect(day).toBeHidden()
  await expect(field).toContainText('2026')
  await expect.poll(async () => (await draft())?.publishedAt).toBe(await at(2026, 3, 20, 16, 45))
  expect((await draft()).featured).toBe(true)

  // Inside a dialog, Escape closes the dropdown first and the dialog after that.
  await page.goto('/admin/settings')
  await page.getByRole('button', { name: 'Add user' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add user' })
  await dialog.getByRole('combobox', { name: /Role/ }).click()
  await expect(page.getByRole('option', { name: 'Admin' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('option', { name: 'Admin' })).toBeHidden()
  await expect(dialog).toBeVisible()
  await dialog.getByLabel('Name').fill('Grace')
  await dialog.getByLabel('Email').fill('grace@example.com')
  await dialog.getByLabel(/^Password/).fill('correct-horse')
  await dialog.getByRole('combobox', { name: /Role/ }).click()
  await page.getByRole('option', { name: 'Admin' }).click()
  await dialog.getByRole('button', { name: 'Add user' }).click()
  await expect(page.getByLabel('Role of Grace')).toContainText('Admin')
  await expect(page.locator('select:visible, input[type=date], input[type=datetime-local]')).toHaveCount(0)
})

test('shows only what can be used', async ({ page }) => {
  await login(page)
  await create(page, 'tidy', { _type: 'category', title: 'Tidy' })
  await page.goto('/admin/structure/category/tidy')
  // New documents start from a list, not from the bar at the top.
  await expect(page.getByRole('navigation', { name: 'Studio' }).getByRole('button', { name: 'Create new document' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Document actions' }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Unpublish', 'Duplicate', 'Delete'])
  await page.keyboard.press('Escape')
  await page.getByLabel('Title (required)').fill('Tidier')
  await saved(page)
  await page.getByRole('button', { name: 'Document actions' }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Unpublish', 'Discard changes', 'Duplicate', 'Delete'])
  await expect(page.getByRole('button', { name: /^Perspective/ })).toBeVisible()
  await page.goto('/admin/media')
  await expect(page.getByRole('main')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Perspective/ })).toHaveCount(0)
  await page.goto('/admin/structure/post/post-hello')
  await page.getByRole('button', { name: 'More options' }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Edit with the assistant', 'Open preview', 'View live page', 'Validation', 'Used by', 'History'])
  await page.getByRole('menuitem', { name: 'Edit with the assistant' }).click()
  await expect(page).toHaveURL(/\/admin\/presentation\/post-hello,type=post\?preview=%2Fblog%2Fone-table/)
  await expect(page.locator('iframe').contentFrame().getByRole('heading', { name: 'One table for every content type' })).toBeVisible()
})

test.describe('in developer mode', () => {
test.use({ baseURL: `http://localhost:${Number(process.env.E2E_PORT ?? 3111) + 100}` })
test('asks everyone for a code when email is set up', async ({ page }) => {
  await page.goto('/admin/login')
  await page.getByLabel('Email').fill('admin@example.com')
  await page.getByLabel('Password').fill('correct-horse')
  await page.getByRole('button', { name: 'Sign in' }).click()
  const right = await codeFromMail(page)
  await codeField(page).fill(right === '000000' ? '000001' : '000000')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(alert(page)).toContainText('incorrect or has expired')
  expect((await page.request.get('/api/cms/documents')).status()).toBe(401)
  await codeField(page).fill(right)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('navigation', { name: 'Studio' })).toBeVisible()
})
test('runs queries for editors and finds documents with search', async ({ page }) => {
  await login(page)
  const groq = (query: string) => page.request.post('/api/cms/groq', { data: { query, params: { slug: 'one-table' } } })
  const found = await (await groq('*[_type == "post" && slug.current == $slug][0]{ title, author->{ name } }')).json()
  expect(found.result.author).toEqual({ name: 'Robin Vale' })
  expect((await groq('*[oops')).status()).toBe(400)

  await page.keyboard.press('ControlOrMeta+K')
  // Without accents, in any order, and the title counts more than what was changed last.
  await create(page, 'search-title', examplePost('Crème brûlée', 'creme-brulee'))
  await create(page, 'search-text', { ...examplePost('Something sweet', 'something-sweet'), excerpt: 'About a creme brulee.' })
  await page.getByLabel('Search all documents').fill('brulee creme')
  const results = page.getByRole('dialog', { name: 'Search' }).getByRole('listitem')
  await expect(results).toHaveText([/Crème brûlée/, /Something sweet/])
  for (const id of ['search-title', 'search-text']) expect((await page.request.delete(`/api/cms/documents/${id}`)).ok()).toBe(true)
  await page.getByLabel('Search all documents').fill('Robin')
  await page.getByRole('dialog', { name: 'Search' }).getByRole('link', { name: /Robin Vale.*Author/ }).click()
  await expect(page.getByLabel('Name (required)')).toHaveValue('Robin Vale')
})
test('previews drafts live next to the form without a key for Claude, and opens the field that is clicked', async ({ page }) => {
  await login(page)
  await create(page, 'post-preview', examplePost('Preview me', 'preview-me'))
  await page.goto('/admin/presentation?preview=/blog/preview-me')
  const site = page.frameLocator('iframe[title=Website]')
  const editor = page.getByRole('region', { name: 'Editor' })
  // The page's own document opens by itself.
  await expect(editor.getByLabel('Title (required)')).toHaveValue('Preview me')
  await expect(site.getByRole('region', { name: 'Preview' })).toHaveCount(0)

  await editor.getByLabel('Title (required)').fill('Typed in the studio')
  await expect(site.getByRole('heading', { name: 'Typed in the studio' })).toBeVisible()

  // Clicking content focuses its field, also in another tab of the form or another document.
  await site.getByText('Robin Vale').click()
  await expect(editor.getByLabel('Name (required)')).toBeFocused()
  await site.locator('time').click()
  await expect(editor.getByLabel('Publish date (required)')).toBeFocused()

  // With editing off, links work and the form follows the page.
  await page.getByRole('switch', { name: 'Select' }).uncheck()
  await site.getByRole('link', { name: 'About' }).click()
  await expect(page.getByLabel('Page address')).toHaveValue('/about')
  await expect(editor.getByLabel('Title (required)')).toHaveValue('About')

  // Visitors still get the published page, without any editing marks.
  const visitor = await page.context().browser()!.newContext()
  const html = await (await visitor.request.get('/blog/preview-me')).text()
  expect(html).toContain('Preview me')
  expect(html).not.toContain('Typed in the studio')
  expect(html).not.toContain('data-cms-edit')
  await visitor.close()
  // The dashboard test on this server starts without unpublished changes.
  expect((await page.request.delete('/api/cms/documents/post-preview')).ok()).toBe(true)
})
})

test('looks the same on a site without any CSS of its own', async ({ page }) => {
  await login(page)
  // Leaves only the stylesheet of the package.
  await page.evaluate(() => {
    const own = (sheet: CSSStyleSheet) => [...sheet.cssRules].some((r) => r.cssText.includes('.studio')) || [...sheet.cssRules].every((r) => r instanceof CSSFontFaceRule)
    for (const sheet of [...document.styleSheets]) if (!own(sheet)) sheet.disabled = true
  })
  const look = await page.evaluate(() => {
    const probe = (className: string) => {
      const element = Object.assign(document.createElement('div'), { className })
      document.querySelector('.studio')!.append(element)
      const { backgroundColor, borderTopColor } = getComputedStyle(element)
      element.remove()
      return { backgroundColor, borderTopColor }
    }
    return { accent: probe('bg-brand').backgroundColor, line: probe('border-line border-t').borderTopColor, margin: getComputedStyle(document.body).margin }
  })
  expect(look).toEqual({ accent: 'rgb(240, 239, 235)', line: 'rgb(42, 42, 39)', margin: '0px' })
})

const ask = async (page: Page, text: string) => {
  await page.getByLabel('Message to the assistant').fill(text)
  await page.keyboard.press('Enter')
}

test('lets an app make a draft with a key, and opens its preview link after signing in', async ({ page, request, browser }) => {
  await login(page)
  await page.goto('/admin/settings')
  const section = page.getByRole('region', { name: 'Claude Code and other apps' })
  await expect(section).toContainText('You have no keys yet.')
  await section.getByRole('button', { name: 'New key' }).click()
  await page.getByLabel('Name').fill('Laptop')
  await page.getByRole('button', { name: 'Make key' }).click()
  const command = await page.getByLabel('Command for Claude Code', { exact: true }).innerText()
  const [, url, key] = /^claude mcp add --transport http iku-store (\S+) --header "Authorization: Bearer (iku_\S+)"$/.exec(command)!
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(section).toContainText('Not used yet')

  // Without the cookies of the studio.
  const call = (name: string, args: object) => request.post(url, { headers: { authorization: `Bearer ${key}` }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } } })
  const { result } = await (await call('create_draft', { type: 'post', fields: { title: 'From my editor', slug: { _type: 'slug', current: 'from-my-editor' } } })).json()
  const { preview } = JSON.parse(result.content[0].text)
  expect((await request.get('/blog/from-my-editor')).status()).toBe(404)

  const visitor = await (await browser.newContext()).newPage()
  await visitor.goto(preview)
  await visitor.getByLabel('Email').fill('admin@example.com')
  await visitor.getByLabel('Password').fill('correct-horse')
  await visitor.getByRole('button', { name: 'Sign in' }).click()
  // The website itself, without the studio around it.
  await expect(visitor).toHaveURL(/\/blog\/from-my-editor$/)
  await expect(visitor.getByRole('heading', { name: 'From my editor' })).toBeVisible()
  // The bar explains what is missing, and publishes once that is there.
  const bar = visitor.getByRole('region', { name: 'Preview' })
  await expect(bar.getByRole('status')).toHaveText('Draft')
  await bar.getByRole('button', { name: 'Publish' }).click()
  await expect(bar.getByRole('alert')).toContainText('Not published yet.')
  expect((await request.get('/blog/from-my-editor')).status()).toBe(404)
  const { id, rev } = JSON.parse(result.content[0].text)
  const { _type, ...fields } = examplePost('From my editor', 'from-my-editor')
  await call('update_draft', { id, rev, fields })
  await visitor.reload()
  await bar.getByRole('button', { name: 'Publish' }).click()
  await expect(bar.getByRole('status')).toHaveText('Published')
  await expect(bar.getByRole('button', { name: 'Publish' })).toHaveCount(0)
  expect((await request.get('/blog/from-my-editor')).status()).toBe(200)
  await bar.getByRole('link', { name: 'Edit' }).click()
  await expect(visitor.getByRole('region', { name: 'Assistant' }).getByLabel('Message to the assistant')).toBeVisible()
  await expect(visitor.frameLocator('iframe[title=Website]').getByRole('heading', { name: 'From my editor' })).toBeVisible()
  await visitor.context().close()

  await page.reload()
  await expect(section).toContainText('Last used')
  await section.getByRole('button', { name: 'Remove Laptop' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click()
  await expect(section).toContainText('You have no keys yet.')
  expect((await call('find_documents', {})).status()).toBe(401)
})

test('takes photos and a zip in the chat', async ({ page }) => {
  await login(page)
  await expect(page.getByLabel('Message to the assistant')).toBeVisible()
  const added = page.getByRole('group', { name: 'Added files' })
  const zip = Buffer.from(zipSync({ 'team/Ada.png': new Uint8Array(PNG), 'team/notes.exe': strToU8('no'), '__MACOSX/team/._Ada.png': strToU8('x') }))
  await page.getByLabel('Files for the message').setInputFiles({ name: 'photos.zip', mimeType: 'application/zip', buffer: zip })
  await expect(added.getByRole('img', { name: 'team/Ada.png' })).toBeVisible()
  await expect(added).toContainText('1 file ready.')
  await expect(added).toContainText('1 file in photos.zip left out.')
  // Dropped anywhere on the chat.
  const dropped = await page.evaluateHandle((data) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'dropped.png', { type: 'image/png' }))
    return transfer
  }, PNG.toString('base64'))
  const heading = page.getByRole('heading', { name: /what shall we work on/ })
  await heading.dispatchEvent('dragenter', { dataTransfer: dropped })
  await expect(page.getByText('Drop photos, a folder or a zip')).toBeVisible()
  await heading.dispatchEvent('drop', { dataTransfer: dropped })
  await expect(page.getByText('Drop photos, a folder or a zip')).toHaveCount(0)
  await expect(added).toContainText('2 files ready.')

  await ask(page, 'Use this for a new author')
  const log = page.getByRole('log')
  await expect(log).toContainText('Made an author with your picture.')
  await expect(log.getByRole('list', { name: 'Files' }).getByRole('img')).toHaveCount(2)
  await expect(added).toHaveCount(0)
  await log.getByRole('link', { name: /2 seen: team\/Ada.png, dropped.png/ }).click()
  await expect(page.getByRole('img', { name: 'Ada.png' }).first()).toBeVisible()
})

test('changes a draft from the chat, and only publishes with a button', async ({ page }) => {
  await login(page)
  await create(page, 'post-chat', examplePost('Chat about this', 'chat-about-this'))
  expect((await page.goto('/blog/chat-about-this'))?.status()).toBe(200)
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: 'Hi Ada, what shall we work on?' })).toBeVisible()
  const log = page.getByRole('log')
  await ask(page, 'Rename "Chat about this" to "Changed by chat"')
  await expect(log.getByRole('link', { name: /Changed by chat.*Changed the draft/ })).toBeVisible()
  await expect(log.locator('strong')).toHaveText('Changed by chat')
  const stored = async () => (await page.request.get('/api/cms/documents/post-chat')).json()
  expect([(await stored()).draft.title, (await stored()).published.title]).toEqual(['Changed by chat', 'Chat about this'])

  await ask(page, 'Publish post-chat')
  const question = log.getByRole('region', { name: 'Publish?' })
  await expect(question).toContainText('Changed by chat')
  await question.getByRole('button', { name: 'Not now' }).click()
  await expect(log).toContainText('I left it as a draft.')
  expect((await stored()).published.title).toBe('Chat about this')

  await ask(page, 'Publish post-chat')
  await question.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(log).toContainText('It is live.')
  expect((await stored()).published.title).toBe('Changed by chat')

  // The conversation is still there with the page of the document next to it, and after loading that again.
  await log.getByRole('link', { name: /Changed the draft/ }).click()
  await expect(page.frameLocator('iframe[title=Website]').getByRole('heading', { name: 'Changed by chat' })).toBeVisible()
  await expect(log).toContainText('It is live.')
  await page.reload()
  await page.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: 'Assistant' }).click()
  await expect(log).toContainText('It is live.')
  await page.getByRole('button', { name: 'New chat' }).click()
  await expect(page.getByRole('heading', { name: /what shall we work on/ })).toBeVisible()
  expect(await (await page.goto('/blog/chat-about-this'))!.text()).toContain('Changed by chat')
})

test('shows problems of the chat, and keeps pictures and unsafe links out of answers', async ({ page, request }) => {
  expect((await request.post('/api/cms/chat', { data: { messages: [] } })).status()).toBe(401)
  await login(page)
  await ask(page, 'fail with 401')
  await expect(alert(page)).toContainText('did not accept the API key')
  await page.getByRole('button', { name: 'New chat' }).click()
  await ask(page, 'unsafe answer')
  const log = page.getByRole('log')
  await expect(log).toContainText('The end')
  await expect(log.locator('img, script')).toHaveCount(0)
  await expect(log.locator('a')).toHaveCount(1)
  await expect(log.locator('a')).toHaveAttribute('href', 'https://example.com/')
})

test('says so when signing out does not work, and keeps the conversation until it does', async ({ page }) => {
  await login(page)
  await ask(page, 'Hi')
  const log = page.getByRole('log')
  await expect(log).toContainText('Hello!')
  // The browser reports the lost connection in the console too.
  page.removeAllListeners('console')
  await page.route('**/api/cms/auth/logout', (route) => route.abort('internetdisconnected'))
  await signOut(page)
  await expect(page.getByText('Cannot reach the server. Check your connection.')).toBeVisible()
  await expect(page).toHaveURL(/\/admin$/)
  await page.reload()
  await expect(log).toContainText('Hello!')

  await page.unroute('**/api/cms/auth/logout')
  await signOut(page)
  await expect(page).toHaveURL(/\/admin\/login$/)
  await login(page)
  await expect(page.getByRole('heading', { name: /what shall we work on/ })).toBeVisible()
  await expect(log).toHaveCount(0)
})

/** Opens a new post with its author next to it. */
const openTwo = async (page: Page, id: string) => {
  await login(page)
  await create(page, `${id}-author`, { _type: 'author', name: 'Before' })
  await create(page, id, { ...examplePost('Before', id), author: { _type: 'reference', _ref: `${id}-author` } })
  // Wide enough for both.
  await page.setViewportSize({ width: 1800, height: 900 })
  await page.goto(`/admin/structure/post/${id}/${id}-author,type=author`)
  const [title, name] = [page.getByLabel('Title (required)'), page.getByLabel('Name (required)')]
  await expect(title).toHaveValue('Before')
  await expect(name).toHaveValue('Before')
  return { title, name }
}
const draftOf = async (page: Page, id: string) => (await (await page.request.get(`/api/cms/documents/${id}`)).json()).draft

test('saves what was just typed before signing out, in every open document', async ({ page }) => {
  const { title, name } = await openTwo(page, 'leaving')
  await name.fill('Last name')
  await title.fill('Last title')
  await page.getByRole('textbox', { name: 'Body' }).pressSequentially('Last words')
  await signOut(page)
  await expect(page).toHaveURL(/\/admin\/login$/)
  await login(page)
  expect(await draftOf(page, 'leaving-author')).toMatchObject({ name: 'Last name' })
  expect(await draftOf(page, 'leaving')).toMatchObject({ title: 'Last title', body: [{ children: [{ text: 'Last words' }] }] })
})

test('stays signed in when the last changes cannot be saved', async ({ page }) => {
  const { title, name } = await openTwo(page, 'staying')
  const failed = page.getByText('Your latest changes could not be saved, so you are still signed in.')
  // The browser reports the lost connection in the console too.
  page.removeAllListeners('console')
  await page.route('**/api/cms/batch', (route) => route.abort('internetdisconnected'))
  await title.fill('Without a connection')
  await signOut(page)
  await expect(failed).toBeVisible()
  await expect(title).toHaveValue('Without a connection')
  await page.unroute('**/api/cms/batch')
  await page.getByRole('button', { name: 'Dismiss' }).click()

  // Someone else was first.
  const { rev } = await (await page.request.get('/api/cms/documents/staying-author')).json()
  expect((await page.request.put('/api/cms/documents/staying-author', { data: { draft: { _type: 'author', name: 'Someone else' }, rev } })).status()).toBe(200)
  await name.fill('Mine')
  await signOut(page)
  await expect(failed).toBeVisible()
  expect(await draftOf(page, 'staying-author')).toMatchObject({ name: 'Someone else' })
  // The other document had nothing in its way.
  expect(await draftOf(page, 'staying')).toMatchObject({ title: 'Without a connection' })
  await page.getByRole('button', { name: 'Overwrite with mine' }).click()
  await expect.poll(async () => (await draftOf(page, 'staying-author')).name).toBe('Mine')
  await signOut(page)
  await expect(page).toHaveURL(/\/admin\/login$/)
})

test('talks about the website next to the chat', async ({ page }) => {
  await login(page)
  await create(page, 'post-beside', examplePost('Beside the chat', 'beside'))
  await page.goto('/admin')
  await expect(page.getByRole('navigation', { name: 'Studio' }).getByRole('link', { name: /Website|Presentation/ })).toHaveCount(0)
  // The website opens by itself when Claude changes something that has a page, and the chat goes on.
  await ask(page, 'Rename "Beside the chat" to "Next to it"')
  const site = page.frameLocator('iframe[title=Website]')
  const log = page.getByRole('log')
  await expect(site.getByRole('heading', { name: 'Next to it' })).toBeVisible()
  await expect(page).toHaveURL(/preview=%2Fblog%2Fbeside/)
  await expect(log).toContainText('to check it.')

  // What is clicked goes along with the next question.
  await site.getByRole('heading', { name: 'Next to it' }).click()
  const selected = page.getByRole('group', { name: 'Selected in the page' })
  await expect(selected).toContainText('Title of Next to it')
  await ask(page, 'Change this to "Clicked and changed"')
  await expect(selected).toHaveCount(0)
  await expect(log).toContainText('Changed what you clicked.')
  await expect(site.getByRole('heading', { name: 'Clicked and changed' })).toBeVisible()

  // A document that is mentioned opens its page next to the chat, also when the website was closed.
  await expect(page.getByRole('tab')).toHaveCount(0)
  await page.getByRole('button', { name: 'Close website' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await log.getByRole('link', { name: /Clicked and changed/ }).last().click()
  await expect(site.getByRole('heading', { name: 'Clicked and changed' })).toBeVisible()
  await expect(log).toContainText('Changed what you clicked.')

  await page.getByLabel('Message to the assistant').fill('Not sent yet')
  await page.getByRole('button', { name: 'Close website' }).click()
  await expect(page.locator('iframe')).toHaveCount(0)
  await expect(page.getByLabel('Message to the assistant')).toHaveValue('Not sent yet')
})

test('calls fields and languages in the preview what editors call them', async ({ page }) => {
  await login(page)
  const ideas = page.getByRole('list', { name: 'Ideas' })
  // The site calls it "Nederlands", which does not fit in an English sentence.
  await expect(ideas).toContainText(/Translate my latest \w+ to Dutch/)
  await page.goto('/admin/presentation?preview=/shop/mug')
  await expect(ideas).toContainText('Translate this page to Dutch')

  const site = page.frameLocator('iframe[title=Website]')
  const label = (text: string) => site.locator('[aria-hidden]').getByText(text, { exact: true })
  await site.getByText('Looks awake').hover()
  await expect(label('Short description')).toBeVisible()
  await site.getByText('Looks awake').click()
  await expect(page.getByRole('group', { name: 'Selected in the page' })).toContainText('Short description of Morning Mug')
  await expect(label('Short description')).toBeVisible()
  // Next to the edge of the page, and wider than what it is about, it still is one line that can be read.
  await site.locator('html').evaluate((html) => {
    const element = html.ownerDocument.createElement('p')
    element.dataset.cmsEdit = JSON.stringify({ id: 'product-mug', type: 'product', path: ['summary'] })
    element.style.cssText = 'position: fixed; top: 100px; right: 0; width: 20px'
    element.textContent = 'x'
    html.ownerDocument.body.append(element)
  })
  await site.getByText('x', { exact: true }).hover()
  const inside = await label('Short description').evaluate((e) => ({ beyond: e.getBoundingClientRect().right - innerWidth, height: e.getBoundingClientRect().height }))
  expect(inside.beyond).toBeLessThanOrEqual(0)
  expect(inside.height).toBeLessThan(20)

  // In a tab of its own there is no studio around it, and nothing to click.
  await page.goto('/api/cms/preview?path=/shop/mug')
  await expect(page.getByRole('region', { name: 'Preview' })).toBeVisible()
  await page.getByText('Looks awake').hover()
  await expect(page.locator('[aria-hidden]').getByText('Short description', { exact: true })).toHaveCount(0)
})

test('shows a dashboard instead of the chat without a key for Claude', async ({ page }) => {
  await page.goto(`http://localhost:${PORT + 100}/admin/login`)
  await page.getByLabel('Email').fill('admin@example.com')
  await page.getByLabel('Password').fill('correct-horse')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await codeField(page).fill(await codeFromMail(page))
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('region', { name: 'Last edited' }).getByRole('link').first()).toBeVisible()
  const waiting = page.getByRole('region', { name: 'Not published yet' })
  await expect(waiting).toContainText('Everything is published')
  await page.getByRole('group', { name: 'Create' }).getByRole('button', { name: 'New post' }).click()
  await page.getByLabel('Title (required)').fill('From the dashboard')
  await saved(page)
  await page.getByRole('link', { name: 'Dashboard', exact: true }).click()
  await waiting.getByRole('link', { name: /From the dashboard/ }).click()
  await expect(page.getByLabel('Title (required)')).toHaveValue('From the dashboard')
  await page.goto(`http://localhost:${PORT + 100}/admin`)
  await expect(waiting).toBeVisible()
  await expect(page.getByLabel('Message to the assistant')).toHaveCount(0)
  // The website works without it, with only the fields.
  await page.goto(`http://localhost:${PORT + 100}/admin/presentation`)
  await expect(page.getByRole('region', { name: 'Editor' }).getByLabel('Title (required)')).toHaveValue('Home')
})

test('collapses the menu to icons, and remembers that', async ({ page }) => {
  await login(page)
  const menu = page.getByRole('navigation', { name: 'Studio' })
  await menu.getByRole('button', { name: 'Collapse menu' }).click()
  await expect(menu).toHaveCSS('width', '61px')
  await page.reload()
  await expect(menu).toHaveCSS('width', '61px')
  await menu.getByRole('link', { name: 'Authors' }).click()
  await expect(page.getByRole('region', { name: 'Authors' })).toBeVisible()
  // Everything stays in reach, with its icons in one line.
  await expect(menu.getByRole('button', { name: /^Perspective/ })).toBeVisible()
  const middles = await menu.locator('a:visible, button:visible').evaluateAll((all) => all.map((e) => { const { left, width } = e.getBoundingClientRect(); return Math.round(left + width / 2) }))
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(1)
  await menu.getByRole('button', { name: 'User menu' }).click()
  await page.getByRole('menuitem', { name: 'Settings' }).click()
  await menu.getByRole('button', { name: 'Expand menu' }).click()
  await expect(menu).toHaveCSS('width', '240px')
})

test('has everything in a menu on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  await login(page)
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('dialog').getByRole('link', { name: 'Authors' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('region', { name: 'Authors' }).getByRole('link', { name: /Robin Vale/ }).click()
  await expect(page.getByLabel('Name (required)')).toHaveValue('Robin Vale')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  // Everything above a document in several languages is in one row.
  await page.goto('/admin/structure/post/post-hello')
  const box = async (name: string | RegExp) => (await page.getByRole('button', { name }).first().boundingBox())!
  const [draft, language, more] = [await box('Draft'), await box(/^Language/), await box('More options')]
  expect(draft.x + draft.width).toBeLessThanOrEqual(language.x)
  expect(more.x + more.width).toBeLessThanOrEqual(390)
  for (const { y, height } of [language, more]) expect(Math.abs(y + height / 2 - (draft.y + draft.height / 2))).toBeLessThan(2)
})
