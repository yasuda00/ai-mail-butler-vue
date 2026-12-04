import { expect, test, type Page } from '@playwright/test'

const boxes = [{ id: 'a', email: 'alpha@example.test' }, { id: 'b', email: 'beta@example.test' }]
const match = { mailboxId: 'b', messageId: 'same', threadId: 'conversation' }
const encoded = (text: string) => Buffer.from(text).toString('base64url')
const message = (id: string, html?: string, plain?: string) => ({
  id, threadId: 'conversation', payload: { mimeType: 'multipart/alternative', parts: [
    ...(plain ? [{ mimeType: 'text/plain', body: { data: encoded(plain) } }] : []),
    ...(html ? [{ mimeType: 'text/html', body: { data: encoded(html) } }] : []),
  ] },
})
const search = { status: 'complete', matches: [match], mailboxes: boxes.map(({ id }) => ({ mailboxId: id, status: 'complete' })) }

async function openMatch(page: Page) {
  await page.goto('/')
  await searchAndOpenMatch(page)
}

async function searchAndOpenMatch(page: Page) {
  await page.getByLabel('Subject').fill('report')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('list', { name: 'Search matches' })).toBeVisible()
  const messageRead = page.waitForRequest('**/api/gmail/mailboxes/b/messages/same')
  await page.getByRole('button', { name: /Open message/i }).click()
  expect((await messageRead).method()).toBe('GET')
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }])
  await page.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes: boxes } }))
  await page.route('**/api/gmail/search', (route) => route.fulfill({ json: search }))
  const report = message('same', '<p>Body</p>')
  await page.route('**/api/gmail/mailboxes/*/messages/*', (route) => route.fulfill({ json: {
    mailboxId: 'b', message: { ...report, internalDate: '1767225600000', payload: {
      ...report.payload,
      headers: [{ name: 'Subject', value: 'Report' }, { name: 'From', value: 'Sender <sender@example.test>' }],
    } },
  } }))
})

test('opens a message and its complete thread using the originating mailbox', async ({ page }) => {
  const reads: string[] = []
  page.on('request', (request) => { if (request.url().includes('/api/gmail/mailboxes/')) reads.push(new URL(request.url()).pathname) })
  await page.route('**/api/gmail/mailboxes/b/threads/conversation', (route) => route.fulfill({ json: {
    mailboxId: 'b', thread: { id: 'conversation', messages: [message('same', '<h2>Hello</h2><ul><li>One</li></ul>'), message('second', '<table><tr><td rowspan="2" colspan="10">Two</td></tr><tr><td>Three</td></tr></table>')] },
  } }))
  await openMatch(page)
  await expect(page.getByRole('heading', { name: 'Report' })).toBeVisible()
  await page.getByRole('button', { name: 'Open thread' }).click()
  await expect(page.getByRole('heading', { name: 'Thread' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Hello' })).toBeVisible()
  await expect(page.locator('article li')).toContainText(['One'])
  const cell = page.getByRole('cell', { name: 'Two' })
  await expect(cell).toHaveAttribute('rowspan', '2')
  await expect(cell).toHaveAttribute('colspan', '10')
  expect(reads).toContain('/api/gmail/mailboxes/b/messages/same')
  expect(reads).toContain('/api/gmail/mailboxes/b/threads/conversation')
  expect(reads).not.toContain('/api/gmail/mailboxes/a/threads/conversation')
})

test('rejects truncated JSON without displaying a partial message', async ({ page }) => {
  await page.route('**/api/gmail/mailboxes/b/messages/same', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"mailboxId":"b","message":{"id":"same","payload":' }))
  await openMatch(page)
  await expect(page.getByRole('alert')).toContainText('Could not load message')
  await expect(page.getByRole('heading', { name: 'Report' })).toHaveCount(0)
})

test('sanitizes hostile message and thread bodies without fetching remote resources', async ({ page, context, baseURL }) => {
  const external: string[] = []
  context.on('request', (request) => { if (new URL(request.url()).origin !== baseURL) external.push(request.url()) })
  await context.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  const hostile = '<p>Safe <strong>bold</strong></p><img src="https://evil.test/pixel"><iframe src="https://evil.test/frame"></iframe><svg><image href="https://evil.test/svg"/></svg><a href="javascript:alert(1)">bad</a><a href="https://example.org/read?q=1" onclick="alert(1)">Read</a><script>alert(1)</script>'
  await page.route('**/api/gmail/mailboxes/b/messages/same', (route) => route.fulfill({ json: { mailboxId: 'b', message: message('same', hostile) } }))
  await page.route('**/api/gmail/mailboxes/b/threads/conversation', (route) => route.fulfill({ json: { mailboxId: 'b', thread: { id: 'conversation', messages: [message('same', hostile)] } } }))
  await openMatch(page)
  for (const view of ['message', 'thread']) {
    await expect(page.getByText('Safe')).toBeVisible()
    await expect(page.locator('article strong')).toHaveText('bold')
    await expect(page.getByText('https://example.org/read?q=1')).toBeVisible()
    const link = page.getByRole('link', { name: 'Read' })
    await expect(link).toHaveAttribute('rel', /noreferrer/)
    await expect(link).toHaveAttribute('target', '_blank')
    expect(await page.locator('article img, article iframe, article svg, article script').count()).toBe(0)
    expect(external).toEqual([])
    if (view === 'message') await page.getByRole('button', { name: 'Open thread' }).click()
  }
})

test('shows plain text when HTML is absent and swaps mobile results and reader with a mailbox drawer', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/api/gmail/mailboxes/b/messages/same', (route) => route.fulfill({ json: { mailboxId: 'b', message: message('same', undefined, 'First line\nSecond line') } }))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Connected Mailboxes' })).toBeHidden()
  await page.getByRole('button', { name: 'Mailboxes' }).click()
  await expect(page.getByRole('heading', { name: 'Connected Mailboxes' })).toBeVisible()
  await page.getByRole('button', { name: 'Close mailboxes' }).click()
  await searchAndOpenMatch(page)
  await expect(page.getByText('First line')).toBeVisible()
  await expect(page.getByRole('list', { name: 'Search matches' })).toBeHidden()
  await page.getByRole('button', { name: 'Back to results' }).click()
  await expect(page.getByRole('list', { name: 'Search matches' })).toBeVisible()
})

for (const action of ['scope change', 'sign-out'] as const) {
  test(`discards an in-flight thread on ${action}`, async ({ page }) => {
    let release!: () => void
    const blocked = new Promise<void>((resolve) => { release = resolve })
    await page.route('**/api/gmail/mailboxes/b/threads/conversation', async (route) => {
      await blocked
      await route.fulfill({ json: { mailboxId: 'b', thread: { id: 'conversation', messages: [message('same', undefined, 'Late body')] } } }).catch(() => {})
    })
    await openMatch(page)
    await expect(page.getByRole('heading', { name: 'Report' })).toBeVisible()
    const threadUrl = '**/api/gmail/mailboxes/b/threads/conversation'
    const requested = page.waitForRequest(threadUrl)
    await page.getByRole('button', { name: 'Open thread' }).click()
    await requested
    const aborted = page.waitForEvent('requestfailed', { predicate: (request) => request.url().endsWith('/threads/conversation') })
    try {
      if (action === 'scope change') {
        await page.getByRole('radio', { name: boxes[0]!.email }).check()
        await expect(page.getByLabel('Subject')).toHaveValue('report')
        await expect(page.getByRole('list', { name: 'Search matches' })).toBeHidden()
        await expect(page.getByRole('heading', { name: 'Reader' })).toBeVisible()
      } else {
        await page.getByRole('button', { name: 'Sign out' }).click()
        await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
      }
      await aborted
      await expect(page.getByText('Late body')).toHaveCount(0)
      await expect(page.getByRole('heading', { name: 'Thread' })).toHaveCount(0)
    } finally {
      release()
    }
  })
}

test('opens a displayed web destination only on click without a referrer', async ({ page, context }) => {
  const destination = 'https://example.test/document'
  const referrers: (string | undefined)[] = []
  await context.route(destination, async (route) => {
    referrers.push((await route.request().allHeaders()).referer)
    await route.fulfill({ body: 'Destination fixture' })
  })
  await page.route('**/api/gmail/mailboxes/b/messages/same', (route) => route.fulfill({ json: {
    mailboxId: 'b', message: message('same', `<a href="${destination}">Document</a>`),
  } }))
  await openMatch(page)
  await expect(page.getByText(destination)).toBeVisible()
  expect(referrers).toEqual([])
  const popup = page.waitForEvent('popup')
  await page.getByRole('link', { name: 'Document' }).click()
  await expect((await popup).getByText('Destination fixture')).toBeVisible()
  expect(referrers).toEqual([undefined])
})

test('uses the declared body charset and ignores HTML attachments', async ({ page }) => {
  const mail = message('same')
  await page.route('**/api/gmail/mailboxes/b/messages/same', (route) => route.fulfill({ json: {
    mailboxId: 'b', message: { ...mail, payload: { mimeType: 'multipart/mixed', parts: [
      { mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="iso-8859-1"' }], body: { data: Buffer.from('Café', 'latin1').toString('base64url') } },
      { mimeType: 'text/html', filename: 'attachment.html', body: { data: encoded('<p>Attachment only</p>') } },
    ] } },
  } }))
  await openMatch(page)
  await expect(page.getByText('Café', { exact: true })).toBeVisible()
  await expect(page.getByText('Attachment only')).toHaveCount(0)
})

test('never renders the first message of an incomplete thread response', async ({ page }) => {
  await openMatch(page)
  const threadResponse = page.waitForResponse('**/api/gmail/mailboxes/b/threads/conversation')
  await page.getByRole('button', { name: 'Open thread' }).click()
  expect((await threadResponse).status()).toBe(200)
  await expect(page.getByRole('alert')).toHaveText('Could not load thread. Try again.')
  await expect(page.getByText('Partial thread body')).toHaveCount(0)
})
