import { expect, test, type BrowserContext } from '@playwright/test'

async function simulateGoogle(context: BrowserContext, baseURL: string, choices: ('tester' | 'other' | 'cancel')[]) {
  const states = new Set<string>()
  await context.route('https://accounts.google.com/**', async (route) => {
    const url = new URL(route.request().url())
    expect(url.searchParams.get('scope')).toBe('openid email https://www.googleapis.com/auth/gmail.readonly')
    expect(url.searchParams.get('prompt')).toBe('consent select_account')
    const state = url.searchParams.get('state') ?? ''
    expect(state).not.toBe('')
    expect(states.has(state)).toBe(false)
    states.add(state)
    const choice = choices.shift()
    if (!choice) throw new Error('Unexpected Google consent request')
    const query = new URLSearchParams({ state })
    if (choice === 'cancel') query.set('error', 'access_denied')
    else query.set('code', choice)
    await route.fulfill({ status: 302, headers: { location: `${baseURL}/api/mailboxes/callback?${query}` } })
  })
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true, sameSite: 'Lax' }])
})

test('connects two read-only mailboxes without changing the Sign-in Identity', async ({ page, context, baseURL }) => {
  const requests: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/mailboxes/connect') {
      requests.push(request.method())
      expect(request.postData()).toBeNull()
    }
  })
  await simulateGoogle(context, baseURL!, ['tester', 'other'])

  await page.goto('/')
  const sidebar = page.getByRole('complementary', { name: 'Connected Mailboxes' })
  await expect(sidebar.getByText('No Connected Mailboxes')).toBeVisible()
  await expect(sidebar.getByText(/JSON.*browser’s Back.*Refresh mailboxes/)).toBeVisible()
  const expectedMailboxes: string[] = []
  for (const address of ['tester@example.test', 'other@example.test']) {
    await sidebar.getByRole('button', { name: 'Connect mailbox' }).click()
    await expect(page).toHaveURL(/\/api\/mailboxes\/callback/)
    await expect(page.getByText('"connected":true')).toBeVisible()
    expect(context.pages()).toEqual([page])
    await page.goBack()
    await expect(sidebar.getByRole('button', { name: 'Refresh mailboxes' })).toBeEnabled()
    const refreshResponse = page.waitForResponse('**/api/mailboxes')
    await sidebar.getByRole('button', { name: 'Refresh mailboxes' }).click()
    expect((await refreshResponse).ok()).toBe(true)
    expectedMailboxes.push(address)
    await expect(sidebar.getByRole('listitem')).toHaveCount(expectedMailboxes.length)
    for (const email of expectedMailboxes) await expect(sidebar.getByRole('radio', { name: email, exact: true })).toBeVisible()
    await expect(page.locator('dd')).toHaveText('tester@example.test')
  }
  expect(requests).toEqual(['POST', 'POST'])
})

test('canceled consent preserves the session and existing mailbox list', async ({ page, context, baseURL }) => {
  await simulateGoogle(context, baseURL!, ['other', 'cancel'])
  await page.goto('/')
  await page.getByRole('button', { name: 'Connect mailbox' }).click()
  await expect(page.getByText('"connected":true')).toBeVisible()
  await page.goBack()
  const sidebar = page.getByRole('complementary', { name: 'Connected Mailboxes' })
  await expect(sidebar.getByRole('listitem')).toHaveCount(1)
  await expect(sidebar.getByRole('radio', { name: 'other@example.test', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Connect mailbox' }).click()
  await expect(page).toHaveURL(/\/api\/mailboxes\/callback/)
  await expect(page.getByText('Invalid consent')).toBeVisible()
  await page.goBack()
  const refresh = sidebar.getByRole('button', { name: 'Refresh mailboxes' })
  await expect(refresh).toBeEnabled()
  const refreshed = page.waitForResponse('**/api/mailboxes')
  await refresh.click()
  expect((await refreshed).ok()).toBe(true)
  await expect(refresh).toBeEnabled()
  await expect(sidebar.getByRole('alert')).toHaveCount(0)
  await expect(sidebar.getByRole('listitem')).toHaveCount(1)
  await expect(sidebar.getByRole('radio', { name: 'other@example.test', exact: true })).toBeVisible()
  await expect(page.getByText('tester@example.test')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
})

test('a successful session recheck does not interrupt mailbox consent', async ({ page, context, baseURL }) => {
  await simulateGoogle(context, baseURL!, ['other'])
  let releaseConsent!: () => void
  const consentCanContinue = new Promise<void>((resolve) => { releaseConsent = resolve })
  await context.route('**/api/mailboxes/connect', async (route) => {
    await consentCanContinue
    await route.continue()
  })
  await page.goto('/')
  await expect(page.getByText('No Connected Mailboxes')).toBeVisible()
  const consentRequest = page.waitForRequest('**/api/mailboxes/connect')
  await page.getByRole('button', { name: 'Connect mailbox' }).click()
  await consentRequest
  try {
    const [response] = await Promise.all([
      page.waitForResponse('**/api/me'),
      page.evaluate(() => window.dispatchEvent(new Event('focus'))),
    ])
    expect(response.ok()).toBe(true)
    await expect(page.getByRole('button', { name: 'Opening Google…' })).toBeDisabled({ timeout: 1500 })
  } finally {
    releaseConsent()
  }
  await expect(page.getByText('"connected":true')).toBeVisible()
})

test('mailbox list failure offers retry; expired session returns to sign-in', async ({ page, context }) => {
  let status = 500
  await context.route('**/api/mailboxes', (route) => route.fulfill({ status, json: status === 401 ? { error: 'Unauthorized' } : { error: 'Unavailable' } }))
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('Could not load Connected Mailboxes')
  status = 401
  await page.getByRole('button', { name: 'Refresh mailboxes' }).click()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(page.getByText(/reconnect/i)).toHaveCount(0)
})
