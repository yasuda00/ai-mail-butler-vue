import { expect, test, type Page } from '@playwright/test'

const mailboxes = [{ id: 'a', email: 'alpha@example.test' }, { id: 'b', email: 'beta@example.test' }]
const searchPath = '/api/gmail/search'
const readPath = (box: string, id: string) => `/api/gmail/mailboxes/${box}/messages/${id}`
const empty = { status: 'no-match', matches: [], mailboxes: mailboxes.map(({ id }) => ({ mailboxId: id, status: 'no-match' })) }
const submit = (page: Page) => page.getByRole('button', { name: 'Search', exact: true }).click()

const allowed = new Set(['GET /api/me', 'GET /api/mailboxes', 'POST /api/auth/sign-out', `POST ${searchPath}`])
const unexpectedRequests = new WeakMap<Page, string[]>()

test.beforeEach(async ({ page, context, baseURL }) => {
  const unexpected: string[] = []
  unexpectedRequests.set(page, unexpected)
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL && (!url.pathname.startsWith('/api/') || url.pathname === '/api/me' && route.request().method() === 'GET')) return route.continue()
    return route.abort()
  })
  context.on('request', (request) => {
    const url = new URL(request.url())
    const method = request.method()
    if (url.origin !== baseURL || url.pathname.startsWith('/api/') && !allowed.has(`${method} ${url.pathname}`) &&
        !(method === 'GET' && /^\/api\/gmail\/mailboxes\/[ab]\/messages\/[^/]+$/.test(url.pathname))) {
      unexpected.push(`${method} ${url.pathname}`)
    }
  })
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }])
  await context.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes } }))
})

const match = (mailboxId: string, messageId: string) => ({ mailboxId, messageId, threadId: 'thread' })
const message = (mailboxId: string, id: string, subject: string) => ({
  mailboxId,
  message: {
    id, internalDate: '1767225600000',
    payload: { headers: [{ name: 'sUbJeCt', value: subject }, { name: 'From', value: 'Reports <reports@example.test>' }] },
  },
})

test.afterEach(({ page }) => expect(unexpectedRequests.get(page)).toEqual([]))

test('requires filters and sends the chosen mailbox only when explicitly searching', async ({ page }) => {
  const queries: unknown[] = []
  await page.route(`**${searchPath}`, (route) => {
    const query = route.request().postDataJSON()
    queries.push(query)
    return route.fulfill({ json: query.mailboxIds ? { ...empty, mailboxes: [empty.mailboxes[1]] } : empty })
  })
  await page.goto('/')
  await expect(page.getByLabel('Subject')).toBeVisible()
  await expect(page.getByLabel('Sender')).toBeVisible()
  await expect(page.getByLabel('Keyword')).toBeHidden()
  await submit(page)
  await expect(page.getByText('Enter at least one search filter.')).toBeVisible()
  expect(queries).toEqual([])
  await page.getByLabel('Subject').fill('  weekly report  ')
  await page.getByText('More filters', { exact: true }).click()
  await page.getByLabel('Keyword').fill('invoice')
  await page.getByLabel('After', { exact: true }).fill('2026-01-01')
  await page.getByLabel('Before', { exact: true }).fill('2026-12-01')
  await submit(page)
  await expect(page.getByText('No matches', { exact: true })).toBeVisible()
  await page.getByRole('radio', { name: 'beta@example.test' }).check()
  await expect(page.getByText('No matches', { exact: true })).toBeHidden()
  await expect(page.getByLabel('Subject')).toHaveValue('  weekly report  ')
  await expect(page.getByLabel('Keyword')).toHaveValue('invoice')
  expect(queries).toHaveLength(1)
  await submit(page)
  await expect(page.getByText('No matches', { exact: true })).toBeVisible()
  const filters = { subject: 'weekly report', keyword: 'invoice', after: '2026-01-01', before: '2026-12-01' }
  expect(queries).toEqual([{ filters }, { filters, mailboxIds: ['b'] }])
})

test('shows headers for overlapping IDs and loads only returned matches in batches', async ({ page }) => {
  const matches = [match('a', 'shared'), match('b', 'shared'), ...Array.from({ length: 9 }, (_, index) => match('a', `m${index}`))]
  const reads: string[] = []
  let searches = 0
  await page.route(`**${searchPath}`, (route) => {
    searches++
    return route.fulfill({ json: { ...empty, status: 'complete', matches, mailboxes: [
      { mailboxId: 'a', status: 'complete' }, { mailboxId: 'b', status: 'complete' },
    ] } })
  })
  for (const { mailboxId, messageId } of matches) {
    await page.route(`**${readPath(mailboxId, messageId)}`, (route) => {
      reads.push(`${mailboxId}/${messageId}`)
      return route.fulfill({ json: message(mailboxId, messageId, `${mailboxId} ${messageId} report`) })
    })
  }
  await page.goto('/')
  await page.getByLabel('Subject').fill('report')
  await submit(page)
  const results = page.getByRole('list', { name: 'Search matches' })
  await expect(results.getByRole('listitem').filter({ hasText: 'a shared report' })).toContainText('alpha@example.test')
  const second = results.getByRole('listitem').filter({ hasText: 'b shared report' })
  await expect(second).toContainText('beta@example.test')
  await expect(second).toContainText('Reports <reports@example.test>')
  await expect(second.locator('time')).toHaveAttribute('datetime', '2026-01-01T00:00:00.000Z')
  await expect(results.getByRole('listitem')).toHaveCount(10)
  expect(reads).toHaveLength(10)
  expect(reads).not.toContain('a/m8')
  await page.getByRole('button', { name: 'Show more' }).click()
  await expect(results.getByText('a m8 report')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0)
  expect(reads).toHaveLength(11)
  expect(searches).toBe(1)
})

for (const status of ['failed', 'reconnect', 'capped'] as const) {
  test(`keeps available matches alongside ${status} coverage and failed header reads`, async ({ page }) => {
    await page.route(`**${searchPath}`, (route) => route.fulfill({ json: {
      status: status === 'capped' ? 'capped' : 'partial',
      matches: [match('a', 'ok'), match('a', 'unavailable')],
      mailboxes: [{ mailboxId: 'a', status: 'complete' }, { mailboxId: 'b', status }],

    } }))
    await page.route(`**${readPath('a', 'ok')}`, (route) => route.fulfill({ json: message('a', 'ok', 'Available report') }))
    await page.route(`**${readPath('a', 'unavailable')}`, (route) => route.fulfill({ status: 502, json: { error: 'Gmail request failed' } }))
    await page.goto('/')
    await page.getByLabel('Sender').fill('sender@example.test')
    await submit(page)
    await expect(page.getByText('Available report')).toBeVisible()
    await expect(page.getByText('Could not load message headers.')).toBeVisible()
    const coverage = page.getByRole('list', { name: 'Search coverage' })
    await expect(coverage.getByRole('listitem').filter({ hasText: 'alpha@example.test' })).toContainText('Searched')
    const beta = coverage.getByRole('listitem').filter({ hasText: 'beta@example.test' })
    if (status === 'reconnect') await expect(beta).toContainText(/Reconnect.*Connect mailbox.*beta@example\.test.*return.*Refresh mailboxes.*rerun Search/i)
    if (status === 'failed') await expect(beta).toContainText('Search failed')
    if (status === 'capped') await expect(beta).toContainText('Result limit reached')
    await expect(page.getByText('No matches', { exact: true })).toHaveCount(0)
  })
}

test('an incomplete search with zero matches is not a complete empty search', async ({ page }) => {
  await page.route(`**${searchPath}`, (route) => route.fulfill({ json: {
    ...empty, status: 'partial', mailboxes: [{ mailboxId: 'a', status: 'no-match' }, { mailboxId: 'b', status: 'failed' }],
  } }))
  await page.goto('/')
  await page.getByLabel('Subject').fill('missing')
  await submit(page)
  await expect(page.getByText('No matches returned. Search coverage is incomplete.')).toBeVisible()
  await expect(page.getByText('No matches', { exact: true })).toHaveCount(0)
})

function gate() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

for (const stage of ['search', 'headers'] as const) {
  test(`ignores late ${stage} from the old scope`, async ({ page }) => {
    const held = gate()
    const release = gate()
    const finished = gate()
    const queries: unknown[] = []
    async function hold() {
      held.resolve()
      await release.promise
    }
    const found = (mailboxId: string) => ({
      status: 'complete', matches: [match(mailboxId, 'shared')],
      mailboxes: [{ mailboxId, status: 'complete' }],
    })
    await page.route(`**${searchPath}`, async (route) => {
      const query = route.request().postDataJSON()
      queries.push(query)
      if (query.mailboxIds) return route.fulfill({ json: found('b') })
      if (stage === 'headers') return route.fulfill({ json: found('a') })
      await hold()
      try { await route.fulfill({ json: found('a') }) } finally { finished.resolve() }
    })
    let oldHeaderRequested = false
    await page.route(`**${readPath('a', 'shared')}`, async (route) => {
      oldHeaderRequested = true
      if (stage === 'headers') await hold()
      try { await route.fulfill({ json: message('a', 'shared', 'Old scope report') }) } finally { finished.resolve() }
    })
    await page.route(`**${readPath('b', 'shared')}`, (route) => route.fulfill({ json: message('b', 'shared', 'Current scope report') }))
    await page.goto('/')
    await page.getByLabel('Subject').fill('report')
    await submit(page)
    try {
      await held.promise
      await page.getByRole('radio', { name: 'beta@example.test' }).check()
      await expect(page.getByRole('heading', { name: 'Search coverage' })).toBeHidden()
      await expect(page.getByLabel('Subject')).toHaveValue('report')
      expect(queries).toHaveLength(1)
      await submit(page)
      await expect(page.getByText('Current scope report')).toBeVisible()
    } finally { release.resolve() }
    await finished.promise
    await expect(page.getByRole('list', { name: 'Search matches' }).getByRole('listitem')).toHaveCount(1)
    await expect(page.getByText('Old scope report')).toHaveCount(0)
    expect(oldHeaderRequested).toBe(stage === 'headers')
  })
}

test('read reconnection names the mailbox without signing out', async ({ page }) => {
  await page.route(`**${searchPath}`, (route) => route.fulfill({ json: {
    ...empty, status: 'complete', matches: [match('a', 'expired')],
    mailboxes: [{ mailboxId: 'a', status: 'complete' }, { mailboxId: 'b', status: 'no-match' }],
  } }))
  await page.route(`**${readPath('a', 'expired')}`, (route) => route.fulfill({ status: 401, json: { error: 'Mailbox requires reconnection' } }))
  await page.goto('/')
  await page.getByLabel('Subject').fill('report')
  await submit(page)
  await expect(page.getByRole('list', { name: 'Search matches' })).toContainText(/Reconnect.*alpha@example\.test.*Refresh mailboxes.*rerun Search/i)
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible()
})

test('waits for the mailbox list before allowing a search', async ({ page }) => {
  let status = 500
  await page.route('**/api/mailboxes', (route) => route.fulfill({ status, json: { mailboxes } }))
  await page.goto('/')
  await expect(page.getByText(/Could not load Connected Mailboxes/)).toBeVisible()
  await page.getByLabel('Subject').fill('report')
  const search = page.getByRole('button', { name: 'Search', exact: true })
  await expect(search).toBeDisabled()
  status = 200
  await page.getByRole('button', { name: 'Refresh mailboxes' }).click()
  await expect(search).toBeEnabled()
  await expect(page.getByLabel('Subject')).toHaveValue('report')
})

test('reports the overall mailbox cap independently of per-mailbox limits', async ({ page }) => {
  const connected = [...mailboxes, ...Array.from({ length: 9 }, (_, i) => ({ id: `extra-${i}`, email: `extra-${i}@example.test` }))]
  await page.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes: connected } }))
  await page.route(`**${searchPath}`, (route) => route.fulfill({ json: {
    status: 'capped', matches: [], mailboxLimitReached: true,
    mailboxes: connected.slice(0, 10).map(({ id }) => ({ mailboxId: id, status: 'no-match' })),
  } }))
  await page.goto('/')
  await page.getByLabel('Subject').fill('missing')
  await submit(page)
  const coverage = page.getByRole('list', { name: 'Search coverage' })
  await expect(coverage.getByRole('listitem')).toHaveCount(10)
  await expect(coverage).not.toContainText('extra-8@example.test')
  await expect(page.getByText('Mailbox limit reached; some mailboxes were not searched.')).toBeVisible()
  await expect(page.getByText('No matches', { exact: true })).toHaveCount(0)
})

test('sign-out clears matches and discards an in-flight header batch', async ({ page }) => {
  const held = gate()
  const release = gate()
  const finished = gate()
  await page.route('**/api/auth/sign-out', (route) => route.fulfill({ json: { success: true } }))
  await page.route(`**${searchPath}`, (route) => route.fulfill({ json: {
    status: 'complete', matches: Array.from({ length: 11 }, (_, i) => match('a', `m${i}`)),
    mailboxes: [{ mailboxId: 'a', status: 'complete' }, { mailboxId: 'b', status: 'no-match' }],
  } }))
  await page.route('**/api/gmail/mailboxes/a/messages/*', async (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop()!
    if (id !== 'm10') return route.fulfill({ json: message('a', id, `Report ${id}`) })
    held.resolve()
    await release.promise
    try { await route.fulfill({ json: message('a', id, 'Late report') }) } finally { finished.resolve() }
  })
  await page.goto('/')
  await page.getByLabel('Subject').fill('report')
  await submit(page)
  await expect(page.getByText('Report m0')).toBeVisible()
  await page.getByRole('button', { name: 'Show more' }).click()
  try {
    await held.promise
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
    await expect(page.getByText('Report m0')).toHaveCount(0)
  } finally { release.resolve() }
  await finished.promise
  await expect(page.getByRole('list', { name: 'Search matches' })).toHaveCount(0)
})
