import { expect, test, type Page, type Request } from '@playwright/test'

const mailboxes = [{ id: 'a', email: 'alpha@example.test' }, { id: 'b', email: 'beta@example.test' }]
const message = (id: string, subject: string) => ({ id, threadId: 'conversation', internalDate: '1700000000000', payload: { headers: [
  { name: 'Subject', value: subject }, { name: 'From', value: 'Author <author@example.test>' },
] } })
const matched = message('shared', 'Matched message')
const siblingSubject = 'Second message'
const sibling = message('second', siblingSubject)
const readPath = '/api/gmail/mailboxes/b/messages/shared'
const trashPath = '/api/gmail/mailboxes/b/messages/second/trash'
const result = { operation: 'trash', mailboxId: 'b', messageId: 'second' }
const review = (page: Page) => page.getByRole('region', { name: 'Confirm move to Trash' })
const confirm = (page: Page) => review(page).getByRole('button', { name: 'Move to Trash', exact: true })

function gmailWrites(page: Page) {
  const writes: Request[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/gmail/mailboxes/') && request.method() !== 'GET') writes.push(request)
  })
  return writes
}

async function openThread(page: Page) {
  await page.getByRole('region', { name: 'Search Gmail' }).getByLabel('Subject').fill('fixture')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: /Open.*Matched message/ }).click()
  await page.getByRole('button', { name: 'Open thread' }).click()
  await expect(page.getByRole('heading', { name: siblingSubject })).toBeVisible()
}

const trashButton = (page: Page) => page.getByRole('article').filter({ has: page.getByRole('heading', { name: siblingSubject }) })
  .getByRole('button', { name: 'Move this message to Trash' })

test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL && (!url.pathname.startsWith('/api/') || url.pathname === '/api/me' && route.request().method() === 'GET')) return route.continue()
    return route.abort()
  })
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }])
  await context.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes } }))
  await context.route('**/api/gmail/search', (route) => route.fulfill({ json: {
    status: 'complete', mailboxes: mailboxes.map(({ id }) => ({ mailboxId: id, status: 'complete' })),
    matches: [{ mailboxId: 'b', messageId: 'shared', threadId: 'conversation' }],
  } }))
  await context.route(`**${readPath}`, (route) => route.fulfill({ json: { mailboxId: 'b', message: matched } }))
  await context.route('**/api/gmail/mailboxes/b/threads/conversation', (route) => route.fulfill({ json: {
    mailboxId: 'b', thread: { id: 'conversation', messages: [matched, sibling] },
  } }))
})

test('cancels without a write and moves only the confirmed message from its Connected Mailbox', async ({ page }) => {
  const writes = gmailWrites(page)
  await page.route(`**${trashPath}`, (route) => route.fulfill({ json: result }))
  await page.goto('/')
  await openThread(page)
  await trashButton(page).click()
  await expect(review(page)).toContainText('Connected Mailbox: beta@example.test')
  await expect(review(page)).toContainText('Source message: Second message · Author <author@example.test>')
  await expect(review(page)).toContainText('Message ID: second')
  expect(writes).toHaveLength(0)
  await review(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(review(page)).toHaveCount(0)
  await expect(trashButton(page)).toBeFocused()
  expect(writes).toHaveLength(0)
  await trashButton(page).click()
  await confirm(page).click()
  await expect(page.getByRole('status').filter({ hasText: 'Moved to Trash' })).toContainText('Moved to Trash in beta@example.test: Second message (message ID: second).')
  await expect(page.getByRole('heading', { name: 'Matched message' })).toBeVisible()
  await expect(trashButton(page)).toBeDisabled()
  expect(writes.map((request) => [request.method(), new URL(request.url()).pathname, request.postDataJSON()])).toEqual([
    ['POST', trashPath, {}],
  ])
})

for (const outcome of ['granted', 'refused', 'retained'] as const) {
  test(`Trash consent (${outcome}) never replays the move`, async ({ page, context, baseURL }) => {
    const writes = gmailWrites(page)
    const upgrades: Request[] = []
    const state = 't'.repeat(43)
    const consent = `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`
    let granted = false
    await page.route(`**${trashPath}`, (route) => granted ? route.fulfill({ json: result })
      : route.fulfill({ status: 403, json: { error: 'Mailbox permission required' } }))
    await context.route((url) => url.pathname === '/api/mailboxes/b/upgrade', (route) => {
      upgrades.push(route.request())
      return route.fulfill({ json: { url: consent } })
    })
    await context.route(consent, (route) => {
      if (outcome === 'retained') return route.abort('aborted')
      const decision = outcome === 'granted' ? 'code=fixture-code' : 'error=access_denied'
      const callback = `${baseURL}/api/mailboxes/callback?state=${state}&${decision}`
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(callback)})</script>` })
    })
    await context.route((url) => url.pathname === '/api/mailboxes/callback', (route) => {
      const params = new URL(route.request().url()).searchParams
      expect(params.get('state')).toBe(state)
      granted = params.has('code')
      return granted ? route.fulfill({ json: { connected: true } }) : route.fulfill({ status: 400, json: { error: 'Invalid consent' } })
    })
    await page.goto('/')
    await openThread(page)
    await trashButton(page).click()
    await confirm(page).click()
    const upgrade = page.getByRole('button', { name: 'Grant Trash permission for beta@example.test' })
    await expect(upgrade).toBeVisible()
    expect(upgrades).toHaveLength(0)
    const failedNavigation = outcome === 'retained' ? page.waitForEvent('requestfailed', (request) => request.url() === consent) : null
    await upgrade.click()
    if (failedNavigation) {
      await failedNavigation
      await expect(trashButton(page)).toBeDisabled()
      // Routing can prevent a real cache hit. Exercise retained-document behavior explicitly.
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      await expect(trashButton(page)).toBeEnabled()
      await expect(upgrade).toHaveCount(0)
    } else {
      await expect(page).toHaveURL(/\/api\/mailboxes\/callback/)
      await expect(page.getByText(granted ? '"connected":true' : 'Invalid consent')).toBeVisible()
      await page.goBack()
      await page.getByRole('button', { name: 'Refresh mailboxes' }).click()
      await openThread(page)
    }
    expect(upgrades.map((request) => [request.method(), new URL(request.url()).search, request.postData()])).toEqual([
      ['POST', '?action=trash', null],
    ])
    expect(writes).toHaveLength(1)
    await expect(confirm(page)).toHaveCount(0)
    if (granted) {
      await trashButton(page).click()
      await confirm(page).click()
      await expect(page.getByText(/Moved to Trash in beta/)).toBeVisible()
      expect(writes).toHaveLength(2)
    }
  })
}

for (const failure of ['connection lost', 'wrong target', 'missing result ID'] as const) {
  test(`does not retry or confirm a move after ${failure}`, async ({ page }) => {
    const writes = gmailWrites(page)
    await page.route(`**${trashPath}`, (route) => failure === 'connection lost' ? route.abort('connectionreset') :
      route.fulfill({ json: { ...result, messageId: failure === 'wrong target' ? 'shared' : undefined } }))
    await page.goto('/')
    await openThread(page)
    await trashButton(page).click()
    await confirm(page).click()
    await expect(page.getByRole('alert')).toContainText('Check Gmail Trash in beta@example.test before trying again.')
    await expect(page.getByText(/Moved to Trash in/)).toHaveCount(0)
    await expect(trashButton(page)).toBeDisabled()
    expect(writes).toHaveLength(1)
  })
}

test('blocks repeat submission even after reopening the reader while the move is pending', async ({ page }) => {
  const writes = gmailWrites(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**${trashPath}`, async (route) => {
    await held
    await route.fulfill({ json: result })
  })
  try {
    await page.goto('/')
    await openThread(page)
    await trashButton(page).click()
    const requested = page.waitForRequest(`**${trashPath}`)
    await confirm(page).dblclick()
    await requested
    await expect(page.getByText('Moving message to Trash…')).toBeVisible()
    await page.getByRole('button', { name: 'Back to results' }).click()
    await page.getByRole('button', { name: /Open.*Matched message/ }).click()
    await page.getByRole('button', { name: 'Open thread' }).click()
    await expect(trashButton(page)).toBeDisabled()
    expect(writes).toHaveLength(1)
  } finally {
    release()
  }
  await expect(page.getByText(/Moved to Trash in beta/)).toBeVisible()
  expect(writes).toHaveLength(1)
})

test('reports a confirmed move after disconnect without restoring the message or mailbox details', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/mailboxes/b', (route) => route.fulfill({ status: 204 }))
  await page.route(`**${trashPath}`, async (route) => {
    await held
    await route.fulfill({ json: result })
  })
  try {
    await page.goto('/')
    await openThread(page)
    await trashButton(page).click()
    const requested = page.waitForRequest(`**${trashPath}`)
    await confirm(page).click()
    await requested
    await page.getByRole('button', { name: 'Disconnect beta@example.test' }).click()
    await expect(page.getByRole('alert')).toContainText('its Connected Mailbox became unavailable')
  } finally {
    release()
  }
  await expect(page.getByRole('status').filter({ hasText: 'Gmail confirmed' })).toHaveText('Gmail confirmed the message moved to Trash.')
  await expect(page.getByText(/beta@example\.test|Second message/)).toHaveCount(0)
})
