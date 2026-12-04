import { expect, test, type Page, type Request } from '@playwright/test'

const mailboxes = [{ id: 'a', email: 'alpha@example.test' }, { id: 'b', email: 'beta@example.test' }]
const draftPath = '/api/gmail/mailboxes/b/drafts'
const draft = { to: 'recipient@example.test', subject: 'Draft subject', body: '\n  First line\nSecond line  \n' }
const saved = { operation: 'draft', mailboxId: 'b', draftId: 'draft-1', messageId: 'message-1' }
const composer = (page: Page) => page.getByRole('region', { name: 'Draft composer' })
const save = (page: Page) => composer(page).getByRole('button', { name: 'Save draft', exact: true })

async function fillNewDraft(page: Page) {
  await page.getByRole('button', { name: 'New draft' }).click()
  const form = composer(page)
  await form.getByLabel('Recipient').fill(draft.to)
  await form.getByLabel('Subject').fill(draft.subject)
  await form.getByLabel('Body').fill(draft.body)
  await expect(save(page)).toBeDisabled()
  await form.getByLabel('Draft mailbox').selectOption('b')
}

async function enterDraft(page: Page) {
  await page.goto('/')
  await fillNewDraft(page)
}

function gmailWrites(page: Page) {
  const writes: Request[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/gmail/') && request.method() !== 'GET') writes.push(request)
  })
  return writes
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL && (!url.pathname.startsWith('/api/') || url.pathname === '/api/me' && route.request().method() === 'GET')) return route.continue()
    return route.abort()
  })
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }])
  await context.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes } }))
})

test('explicitly saves to the chosen Connected Mailbox without sending', async ({ page }) => {
  const writes = gmailWrites(page)
  await page.route(`**${draftPath}`, (route) => route.fulfill({ status: 200, json: saved }))
  await enterDraft(page)
  await expect(composer(page).getByLabel('Draft mailbox').locator('option:checked')).toHaveText('beta@example.test')
  expect(writes).toHaveLength(0)
  await save(page).click()
  await expect(composer(page).getByRole('status')).toContainText('Draft saved in beta@example.test. Nothing was sent.')
  expect(writes.map((request) => [request.method(), new URL(request.url()).pathname, request.postDataJSON()])).toEqual([
    ['POST', draftPath, draft],
  ])
})

test('blocks repeated submission while a draft save is pending', async ({ page }) => {
  const writes = gmailWrites(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**${draftPath}`, async (route) => {
    await held
    await route.fulfill({ json: saved })
  })
  try {
    await enterDraft(page)
    const request = page.waitForRequest(`**${draftPath}`)
    await save(page).click()
    await request
    await expect(composer(page).getByRole('button', { name: 'Saving draft…' })).toBeDisabled()
    await expect(composer(page).getByLabel('Draft mailbox')).toBeDisabled()
    // Exercise the submit handler's guard as well as the disabled button.
    await composer(page).locator('form').dispatchEvent('submit')
  } finally {
    release()
  }
  await expect(composer(page).getByRole('status')).toContainText('Draft saved in beta@example.test')
  expect(writes).toHaveLength(1)
})

for (const failure of ['connection lost', 'upstream failure', 'wrong mailbox', 'missing message ID'] as const) {
  test(`asks the tester to check Gmail Drafts after ${failure} without retrying`, async ({ page }) => {
    const writes = gmailWrites(page)
    await page.route(`**${draftPath}`, (route) => {
      if (failure === 'connection lost') return route.abort('connectionreset')
      if (failure === 'upstream failure') return route.fulfill({ status: 502, json: { error: 'Gmail request failed' } })
      if (failure === 'wrong mailbox') return route.fulfill({ json: { ...saved, mailboxId: 'a' } })
      return route.fulfill({ json: { ...saved, messageId: undefined } })
    })
    await enterDraft(page)
    await save(page).click()
    const form = composer(page)
    await expect(form.getByRole('alert')).toContainText(/Check Gmail Drafts in beta@example\.test before trying again/)
    await expect(form.getByText(/Draft saved in/)).toHaveCount(0)
    await expect(form.getByLabel('Body')).toHaveValue(draft.body)
    await expect(save(page)).toBeEnabled()
    expect(writes).toHaveLength(1)
  })
}

test('explains mailbox reconnection without expiring the app session', async ({ page }) => {
  await page.route(`**${draftPath}`, (route) => route.fulfill({ status: 401, json: { error: 'Mailbox requires reconnection' } }))
  await enterDraft(page)
  await save(page).click()
  await expect(composer(page).getByRole('alert')).toContainText(/select Connect mailbox and choose beta@example\.test.*Refresh mailboxes.*rerun Search/)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
  await expect(composer(page).getByLabel('Body')).toHaveValue(draft.body)
})

test('clears the composer when a draft request finds the app session expired', async ({ page }) => {
  await page.route(`**${draftPath}`, (route) => route.fulfill({ status: 401, json: { error: 'Unauthorized' } }))
  await enterDraft(page)
  await save(page).click()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(composer(page)).toHaveCount(0)
})

test('warns about an uncertain save even if its mailbox was disconnected while pending', async ({ page }) => {
  const writes = gmailWrites(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/mailboxes/b', (route) => route.fulfill({ status: 204 }))
  await page.route(`**${draftPath}`, async (route) => {
    await held
    await route.abort('connectionreset')
  })
  try {
    await enterDraft(page)
    const request = page.waitForRequest(`**${draftPath}`)
    await save(page).click()
    await request
    await page.getByRole('button', { name: 'Disconnect beta@example.test' }).click()
    await expect(composer(page).getByLabel('Draft mailbox')).toHaveValue('')
    await expect(composer(page).getByLabel('Body')).toHaveValue('')
  } finally {
    release()
  }
  await expect(composer(page).getByRole('alert')).toContainText('Check Gmail Drafts in beta@example.test before trying again')
  expect(writes).toHaveLength(1)
})

test('unlocks a restored composer without resubmitting the draft', async ({ page, context }) => {
  const writes = gmailWrites(page)
  await page.route(`**${draftPath}`, (route) => route.fulfill({ status: 403, json: { error: 'Mailbox permission required' } }))
  await context.route('**/api/mailboxes/b/upgrade?action=draft', (route) => route.fulfill({ json: { url: 'https://accounts.google.com/o/oauth2/v2/auth' } }))
  await context.route('https://accounts.google.com/**', (route) => route.abort('aborted'))
  await enterDraft(page)
  await save(page).click()
  const navigation = page.waitForEvent('requestfailed', (request) => new URL(request.url()).origin === 'https://accounts.google.com')
  await composer(page).getByRole('button', { name: 'Grant draft permission for beta@example.test' }).click()
  await navigation
  await expect(composer(page).getByLabel('Body')).toBeDisabled()
  // Routing can prevent a real cache hit. Simulate the lifecycle event on the retained document.
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
  await expect(save(page)).toBeEnabled()
  await expect(composer(page).getByLabel('Body')).toHaveValue(draft.body)
  expect(writes).toHaveLength(1)
})

for (const outcome of ['refused', 'granted'] as const) {
  test(`draft consent ${outcome} does not replay Save or disrupt reading`, async ({ page, context, baseURL }) => {
    const upgradePath = '/api/mailboxes/b/upgrade'
    const upgrades: string[] = []
    const writes = gmailWrites(page)
    let granted = false
    const consent = new URL('https://accounts.google.com/o/oauth2/v2/auth')
    consent.search = new URLSearchParams({ login_hint: 'beta@example.test', state: 'fixture-draft-state', scope: 'openid email https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose' }).toString()
    await page.route(`**${draftPath}`, (route) => granted ? route.fulfill({ json: saved }) : route.fulfill({ status: 403, json: { error: 'Mailbox permission required' } }))
    await context.route((url) => url.pathname === upgradePath, (route) => {
      upgrades.push(`${route.request().method()} ${new URL(route.request().url()).search}`)
      expect(route.request().postData()).toBeNull()
      return route.fulfill({ json: { url: consent.href } })
    })
    await context.route('https://accounts.google.com/**', (route) => {
      expect(route.request().url()).toBe(consent.href)
      const result = outcome === 'granted' ? 'code=fixture-code' : 'error=access_denied'
      const state = new URL(route.request().url()).searchParams.get('state')!
      const callback = `${baseURL}/api/mailboxes/callback?state=${encodeURIComponent(state)}&${result}`
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(callback)})</script>` })
    })
    await context.route((url) => url.pathname === '/api/mailboxes/callback', (route) => {
      granted = new URL(route.request().url()).searchParams.has('code')
      return granted ? route.fulfill({ json: { connected: true } }) : route.fulfill({ status: 400, json: { error: 'Invalid consent' } })
    })
    const readPath = '/api/gmail/mailboxes/b/messages/shared'
    await page.route('**/api/gmail/search', (route) => {
      expect(route.request().postDataJSON()).toEqual({ filters: { subject: 'fixture' }, mailboxIds: ['b'] })
      return route.fulfill({ json: { status: 'complete', mailboxes: [{ mailboxId: 'b', status: 'complete' }], matches: [{ mailboxId: 'b', messageId: 'shared', threadId: 'thread' }] } })
    })
    await page.route(`**${readPath}`, (route) => route.fulfill({ json: { mailboxId: 'b', message: { id: 'shared', threadId: 'thread', payload: {
      headers: [{ name: 'Subject', value: 'Existing fixture mail' }], mimeType: 'text/plain', body: { data: 'U3RpbGwgcmVhZGFibGU' },
    } } } }))

    await enterDraft(page)
    await save(page).click()
    const upgrade = composer(page).getByRole('button', { name: 'Grant draft permission for beta@example.test' })
    await expect(upgrade).toBeVisible()
    expect(upgrades).toEqual([])
    await upgrade.click()
    await expect(page).toHaveURL(/\/api\/mailboxes\/callback/)
    await expect(page.getByText(outcome === 'granted' ? '"connected":true' : 'Invalid consent')).toBeVisible()
    await page.goBack()
    await page.getByRole('button', { name: 'Refresh mailboxes' }).click()
    await page.getByRole('radio', { name: 'beta@example.test' }).check()
    const search = page.getByRole('region', { name: 'Search Gmail' })
    await search.getByLabel('Subject').fill('fixture')
    await search.getByRole('button', { name: 'Search', exact: true }).click()
    const open = page.getByRole('button', { name: /Open.*Existing fixture mail/ })
    await expect(open).toBeVisible()
    const read = page.waitForResponse(`**${readPath}`)
    await open.click()
    expect((await read).ok()).toBe(true)
    await expect(page.getByText('Still readable')).toBeVisible()
    expect(granted).toBe(outcome === 'granted')
    expect(upgrades).toEqual(['POST ?action=draft'])
    expect(writes.map((request) => new URL(request.url()).pathname)).toEqual([draftPath, '/api/gmail/search'])
    if (granted) {
      await fillNewDraft(page)
      await save(page).click()
      await expect(composer(page).getByRole('status')).toContainText('Draft saved in beta@example.test')
      expect(writes.map((request) => new URL(request.url()).pathname)).toEqual([draftPath, '/api/gmail/search', draftPath])
    }
  })
}
