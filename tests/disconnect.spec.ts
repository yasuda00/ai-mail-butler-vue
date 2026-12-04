import { expect, test, type Page } from '@playwright/test'

const boxes = [{ id: 'a', email: 'tester@example.test' }, { id: 'b', email: 'other@example.test' }]
const messagePath = (id: string) => `/api/gmail/mailboxes/${id}/messages/same`
const searchPath = '/api/gmail/search'
const disconnectPath = '/api/mailboxes/a'
const threadPath = '/api/gmail/mailboxes/a/threads/conversation'
const match = (id: string) => ({ mailboxId: id, messageId: 'same', threadId: 'conversation' })
const searchResult = (ids: string[]) => ({
  status: 'complete', matches: ids.map(match),
  mailboxes: ids.map((mailboxId) => ({ mailboxId, status: 'complete' })),
})
const message = (id: string) => ({
  id: 'same', threadId: 'conversation', payload: {
    headers: [{ name: 'Subject', value: `Report ${id.toUpperCase()}` }],
    mimeType: 'text/plain', body: { data: Buffer.from(`Body ${id.toUpperCase()}`).toString('base64url') },
  },
})

async function setupMailboxes(page: Page, baseURL: string, hold?: { path: string; wait: () => Promise<void> }) {
  const cookie = { name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL, httpOnly: true }
  await page.context().addCookies([cookie])
  let connected = [...boxes]
  const searches: unknown[] = []
  await page.context().route('**/*', async (route) => {
    const request = route.request()
    const { origin, pathname } = new URL(request.url())
    if (origin !== baseURL) return route.abort()
    const method = request.method()
    if (!pathname.startsWith('/api/') || `${method} ${pathname}` === 'GET /api/me' ||
      `${method} ${pathname}` === 'POST /api/auth/sign-out') return route.continue()
    // Use the fixture server's session state, including revocation of the original cookie.
    if ((await route.fetch({ url: `${baseURL}/api/me`, method: 'GET', postData: undefined })).status() === 401) {
      return route.fulfill({ status: 401, json: { error: 'Unauthorized' } })
    }
    if (method === 'GET' && pathname === '/api/mailboxes') return route.fulfill({ json: { mailboxes: connected } })
    if (method === 'DELETE' && pathname === disconnectPath) {
      if ((await request.allHeaders()).origin !== baseURL) return route.fulfill({ status: 403, json: { error: 'Invalid origin' } })
      if (pathname === hold?.path) {
        await hold.wait()
        return route.fulfill({ status: 500, json: { error: 'Could not disconnect mailbox' } })
      }
      if (!connected.some(({ id }) => id === 'a')) return route.fulfill({ status: 404, json: { error: 'Mailbox not found' } })
      connected = connected.filter(({ id }) => id !== 'a')
      return route.fulfill({ status: 204 })
    }
    if (method === 'POST' && pathname === searchPath) {
      const body = request.postDataJSON()
      searches.push(body)
      const result = searchResult(connected.map(({ id }) => id).filter((id) => !body.mailboxIds || body.mailboxIds.includes(id)))
      if (pathname === hold?.path && searches.length === 1) await hold.wait()
      return route.fulfill({ json: result })
    }
    const requested = boxes.find(({ id }) => pathname === messagePath(id))
    if (method === 'GET' && requested) {
      if (!connected.includes(requested)) return route.fulfill({ status: 404, json: { error: 'Not found' } })
      if (pathname === hold?.path) await hold.wait()
      return route.fulfill({ json: { mailboxId: requested.id, message: message(requested.id) } })
    }
    if (method === 'GET' && pathname === threadPath) {
      if (!connected.some(({ id }) => id === 'a')) return route.fulfill({ status: 404, json: { error: 'Not found' } })
      if (pathname === hold?.path) await hold.wait()
      return route.fulfill({ json: { mailboxId: 'a', thread: { id: 'conversation', messages: [message('a')] } } })
    }
    return route.abort()
  })
  await page.goto('/')
  return { cookie, searches }
}

test('disconnects only the chosen Connected Mailbox and preserves the Sign-in Identity until sign-out', async ({ page, baseURL }) => {
  const { cookie, searches } = await setupMailboxes(page, baseURL!)
  const identity = page.locator('dd')
  const subject = page.getByLabel('Subject')
  const search = page.getByRole('button', { name: 'Search', exact: true })
  const mailboxA = page.getByRole('radio', { name: boxes[0]!.email })
  const mailboxB = page.getByRole('radio', { name: boxes[1]!.email })
  const read = (id: string) => page.evaluate(async (path) => (await fetch(path)).status, messagePath(id))

  await expect(identity).toHaveText(boxes[0]!.email)
  await mailboxA.check()
  await subject.fill('report')
  await search.click()
  await page.getByRole('button', { name: /Open message: Report A/ }).click()
  await expect(page.getByText('Body A', { exact: true })).toBeVisible()

  await expect(page.getByText(/removes app access.*does not revoke.*Google/i)).toBeVisible({ timeout: 3000 })
  const deleted = page.waitForResponse((response) => response.url().endsWith(disconnectPath) && response.request().method() === 'DELETE')
  await page.getByRole('button', { name: `Disconnect ${boxes[0]!.email}` }).click()
  expect((await deleted).status()).toBe(204)
  await expect(mailboxA).toHaveCount(0)
  await expect(page.getByRole('radio', { name: 'All mailboxes' })).toBeChecked()
  await expect(mailboxB).toBeVisible()
  await expect(subject).toHaveValue('report')
  await expect(page.getByRole('list', { name: 'Search matches' })).toHaveCount(0)
  await expect(page.getByText('Body A', { exact: true })).toHaveCount(0)
  await expect(identity).toHaveText(boxes[0]!.email)
  expect(await read('a')).toBe(404)
  expect(searches).toEqual([{ filters: { subject: 'report' }, mailboxIds: ['a'] }])

  await mailboxB.check()
  await search.click()
  await page.getByRole('button', { name: /Open message: Report B/ }).click()
  await expect(page.getByText('Body B', { exact: true })).toBeVisible()
  expect(searches).toEqual([
    { filters: { subject: 'report' }, mailboxIds: ['a'] },
    { filters: { subject: 'report' }, mailboxIds: ['b'] },
  ])

  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(identity).toHaveCount(0)
  await expect(page.getByText('Body B', { exact: true })).toHaveCount(0)
  await expect(page.getByRole('list', { name: 'Search matches' })).toHaveCount(0)
  await page.context().addCookies([cookie])
  expect(await read('b')).toBe(401)
})

test('keeps the Connected Mailbox and its results when the disconnect fails', async ({ page, baseURL }) => {
  let release!: () => void
  const blocked = new Promise<void>((resolve) => { release = resolve })
  const { searches } = await setupMailboxes(page, baseURL!, { path: disconnectPath, wait: () => blocked })
  const a = page.getByRole('radio', { name: boxes[0]!.email })
  const disconnect = page.getByRole('button', { name: `Disconnect ${boxes[0]!.email}` })
  const results = page.getByRole('list', { name: 'Search matches' })
  try {
    await a.check()
    await page.getByLabel('Subject').fill('report')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(results).toContainText('Report A')
    await disconnect.click()
    await expect(disconnect).toBeDisabled()
    await expect(a).toBeChecked()
    await expect(results).toContainText('Report A')
    release()
    await expect(page.getByRole('alert')).toContainText(`Could not confirm disconnect for ${boxes[0]!.email}`)
    await expect(disconnect).toBeEnabled()
    await expect(a).toBeChecked()
    await expect(results).toContainText('Report A')
    expect(searches).toHaveLength(1)
  } finally {
    release()
  }
})

for (const [kind, path] of Object.entries({ search: searchPath, thread: threadPath, headers: messagePath('a') })) {
  test(`discards pending ${kind} data for a disconnected Connected Mailbox`, async ({ page, baseURL }) => {
    let release!: () => void
    let markRequestArrived!: () => void
    const allowResponse = new Promise<void>((resolve) => { release = resolve })
    const requestArrived = new Promise<void>((resolve) => { markRequestArrived = resolve })
    const { searches } = await setupMailboxes(page, baseURL!, { path, wait: () => { markRequestArrived(); return allowResponse } })
    const search = page.getByRole('button', { name: 'Search', exact: true })
    const matches = page.getByRole('list', { name: 'Search matches' })
    const subject = page.getByLabel('Subject')

    try {
      await subject.fill('report')
      await search.click()
      if (kind === 'thread') {
        await expect(matches).toContainText('Report B')
        await page.getByRole('button', { name: /Open message: Report A/ }).click()
        await expect(page.getByText('Body A', { exact: true })).toBeVisible()
        await page.getByRole('button', { name: 'Open thread' }).click()
      }
      await requestArrived
      const cancelled = kind === 'headers' ? undefined : page.waitForEvent('requestfailed', { predicate: (request) => request.url().endsWith(path), timeout: 5000 })
      await page.getByRole('button', { name: `Disconnect ${boxes[0]!.email}` }).click()
      await expect(page.getByRole('radio', { name: boxes[0]!.email })).toHaveCount(0)
      await expect(page.getByRole('radio', { name: 'All mailboxes' })).toBeChecked()
      await cancelled
      release()
      await expect(subject).toHaveValue('report')
      if (path === searchPath) {
        await expect(matches).toHaveCount(0)
      } else {
        await expect(matches).toContainText('Report B')
        await expect(matches).not.toContainText('Report A')
        await expect(page.getByRole('list', { name: 'Search coverage' })).not.toContainText(boxes[0]!.email)
      }
      await expect(page.getByRole('heading', { name: 'Thread', exact: true })).toHaveCount(0)
      expect(searches).toEqual([{ filters: { subject: 'report' } }])

      await search.click()
      await expect(matches).toContainText('Report B')
      await expect(matches).not.toContainText('Report A')
    } finally {
      release()
    }
  })
}
