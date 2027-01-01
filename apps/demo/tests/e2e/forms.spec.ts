import { expect, type Page, test } from '@playwright/test'

const PORT = Number(process.env.E2E_PORT ?? 3111)
const form = (page: Page) => page.getByRole('main').locator('form')
const send = (page: Page) => page.getByRole('button', { name: 'Send' }).click()
const fill = async (page: Page, name: string) => {
  await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Email address').fill('ann@example.com')
  await page.getByLabel('What is it about?').selectOption('The journal')
  await page.getByLabel('Message').fill('Hello!\nIs Iku awake?')
}
const messages = (page: Page) => page.getByRole('region', { name: 'Messages' })

test.beforeEach(({ page }) => {
  page.on('pageerror', (error) => { throw error })
  // Browsers report every refused request as an error.
  page.on('console', (m) => { if (m.type() === 'error' && !/422/.test(m.text())) throw new Error(`console: ${m.text()}`) })
})

test('sends a message, which an editor reads and deletes', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Contact' }).first().click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Say something')
  await page.waitForTimeout(2100)
  await send(page)
  const name = page.getByLabel('Your name')
  await expect(name).toBeFocused()
  await expect(name).toHaveAccessibleDescription('Fill this in.')
  await expect(form(page).getByRole('alert')).toHaveText('Not sent yet. Some answers need another look.')
  await fill(page, 'Ann')
  await expect(name).not.toHaveAttribute('aria-invalid')
  await page.getByLabel('Email address').fill('ann')
  await send(page)
  await expect(page.getByLabel('Email address')).toBeFocused()
  // What was typed is still there.
  await expect(page.getByLabel('Message')).toHaveValue('Hello!\nIs Iku awake?')
  await page.getByLabel('Email address').fill('ann@example.com')
  await send(page)
  await expect(page.getByRole('status').filter({ hasText: 'Thank you!' })).toBeFocused()
  await expect(form(page)).toHaveCount(0)

  expect((await page.request.post('/api/cms/auth/login', { data: { email: 'admin@example.com', password: 'correct-horse' } })).ok()).toBe(true)
  await page.goto('/admin/forms/messages')
  await messages(page).getByRole('link', { name: 'New: Ann' }).click()
  const message = page.getByRole('article', { name: 'Message' })
  await expect(message).toContainText('What is it about?The journal')
  await expect(message).toContainText('Is Iku awake?')
  await expect(message.getByRole('textbox')).toHaveCount(0)
  // Working without email is normal, so nothing is said about it.
  await expect(page.getByRole('main')).not.toContainText(/email(ed)? (yet|failed)|not emailed|RESEND/i)
  await expect(messages(page).getByRole('link', { name: 'Ann' })).not.toContainText('New:')
  await message.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(page.getByText('Message deleted')).toBeVisible()
  await expect(messages(page).getByRole('link', { name: 'Ann' })).toHaveCount(0)

  // Only a form with addresses says that nothing goes there.
  const at = '/api/cms/documents/form-contact'
  const { draft, rev } = await (await page.request.get(at)).json()
  await page.goto('/admin/forms/form/form-contact')
  await expect(page.getByLabel('Title (required)')).toBeVisible()
  await expect(page.getByText('No email', { exact: true })).toHaveCount(0)
  expect((await page.request.put(at, { data: { draft: { ...draft, recipients: ['boss@example.com'] }, rev } })).ok()).toBe(true)
  await page.reload()
  await expect(page.getByText('No email', { exact: true })).toHaveAttribute('title', 'These messages are not emailed yet. Ask whoever manages this site.')
})

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })
  test('sends a message too', async ({ page }) => {
    await page.goto('/contact')
    await fill(page, 'Bob')
    await send(page)
    await expect(page.getByRole('heading')).toHaveText('Thank you! Iku is looking at your message right now.')
    await page.getByRole('link', { name: 'Back to the site' }).click()
    await expect(page).toHaveURL(/\/contact$/)
  })
})

test('makes a new form that works, and emails its messages', async ({ page }) => {
  const site = `http://localhost:${PORT + 100}`, outbox = `http://localhost:${PORT + 200}/`
  const mails = async () => (await page.request.get(outbox)).json()
  const { challenge } = await (await page.request.post(`${site}/api/cms/auth/login`, { data: { email: 'admin@example.com', password: 'correct-horse' } })).json()
  const code = /code is (\d{6})/.exec((await mails()).at(-1).text)![1]
  expect((await page.request.post(`${site}/api/cms/auth/code`, { data: { challenge, code } })).ok()).toBe(true)

  await page.goto(`${site}/admin/forms/form`)
  await page.getByRole('link', { name: 'New Form' }).or(page.getByRole('button', { name: 'New Form' })).first().click()
  await page.getByLabel('Title (required)').fill('Questions')
  const to = page.getByRole('group', { name: 'Email messages to' })
  await to.getByRole('button', { name: /Add/ }).click()
  await to.getByRole('textbox').fill('boss@example.com')
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: /^Published / })).toBeVisible()

  const { items } = await (await page.request.get(`${site}/api/cms/content/form`)).json()
  expect(JSON.stringify(items)).not.toContain('boss@example.com')
  const made = items.find((f: { title: string }) => f.title === 'Questions')
  const response = await page.request.post(`${site}/api/cms/plugins/forms/send/${made._id}`, { form: { name: 'Cleo', email: 'cleo@example.com', message: 'Hi' } })
  expect(await response.json()).toEqual({ message: 'Thank you. Your message has been sent.' })
  expect((await mails()).at(-1)).toMatchObject({ to: ['boss@example.com'], reply_to: 'cleo@example.com', subject: 'New message: Questions (Iku Store)' })
  await page.goto(`${site}/admin/forms/messages`)
  await messages(page).getByRole('link', { name: 'New: Cleo' }).click()
  await expect(page.getByRole('article', { name: 'Message' })).toContainText('Emailed')
})
