import { expect, test, type Page, type Request } from '@playwright/test'

const mailboxes = [{ id: 'a', email: 'alpha@example.test' }, { id: 'b', email: 'beta@example.test' }]
const match = { mailboxId: 'b', messageId: 'shared', threadId: 'conversation' }
const readPath = '/api/gmail/mailboxes/b/messages/shared'
const replyPath = `${readPath}/reply`
const replyText = '  Thanks for the report.\nSee you tomorrow!  '
const sourceHeaders = [
  { name: 'Subject', value: 'Fixture report' },
  { name: 'From', value: 'Author <author@example.test>' },
  { name: 'Reply-To', value: 'Desk <desk@example.test>' },
  { name: 'Message-ID', value: '<shared@example.test>' },
]
const sent = { operation: 'reply', mailboxId: 'b', sourceMessageId: 'shared', messageId: 'sent-1', threadId: 'conversation', recipient: 'desk@example.test' }
const composer = (page: Page) => page.getByRole('region', { name: 'Threaded reply' })
const send = (page: Page) => composer(page).getByRole('button', { name: 'Send reply', exact: true })

function serveMessage(page: Page, headers = sourceHeaders, labelIds = ['INBOX']) {
  return page.route(`**${readPath}`, (route) => route.fulfill({ json: { mailboxId: 'b', message: {
    id: 'shared', threadId: 'conversation', labelIds, payload: {
      headers, mimeType: 'text/plain', body: { data: Buffer.from('Original report body').toString('base64url') },
    },
  } } }))
}

async function openMessage(page: Page) {
  await page.getByRole('region', { name: 'Search Gmail' }).getByLabel('Subject').fill('fixture')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  const open = page.getByRole('button', { name: /Open.*Fixture report/ })
  await expect(open).toBeVisible()
  const read = page.waitForResponse(`**${readPath}`)
  await open.click()
  expect((await read).ok()).toBe(true)
  await expect(page.getByText('Original report body')).toBeVisible()
}

async function compose(page: Page) {
  await page.getByRole('button', { name: 'Reply to this message' }).click()
  await composer(page).getByLabel('Reply text').fill(replyText)
}

function gmailWrites(page: Page) {
  const writes: Request[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/gmail/mailboxes/') && request.method() !== 'GET') writes.push(request)
  })
  return writes
}

test.beforeEach(async ({ page, context, baseURL }) => {
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL && (!url.pathname.startsWith('/api/') || url.pathname === '/api/me' && route.request().method() === 'GET')) return route.continue()
    return route.abort()
  })
  await context.addCookies([{ name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }])
  await context.route('**/api/mailboxes', (route) => route.fulfill({ json: { mailboxes } }))
  await page.route('**/api/gmail/search', (route) => route.fulfill({ json: {
    status: 'complete', mailboxes: mailboxes.map(({ id }) => ({ mailboxId: id, status: 'complete' })), matches: [match],
  } }))
  await serveMessage(page)
})

test('reviews the sending Connected Mailbox, source, recipient and exact text before one explicit send', async ({ page }) => {
  const writes = gmailWrites(page)
  await page.route(`**${replyPath}`, (route) => route.fulfill({ json: sent }))
  await page.goto('/')
  await openMessage(page)
  await expect(send(page)).toHaveCount(0)
  await compose(page)
  await expect(composer(page).getByRole('button', { name: 'Review reply' })).toBeEnabled()
  await expect(send(page)).toHaveCount(0)
  await composer(page).getByRole('button', { name: 'Review reply' }).click()
  await expect(composer(page)).toContainText('Sending mailbox: beta@example.test')
  await expect(composer(page)).toContainText('Source message: Fixture report')
  await expect(composer(page)).toContainText('Recipient: desk@example.test')
  expect(await composer(page).getByTestId('reviewed-reply-text').textContent()).toBe(replyText)
  expect(writes).toHaveLength(0)
  await send(page).click()
  await expect(page.getByText('Reply sent in the original thread.')).toBeVisible()
  expect(writes.map((request) => [request.method(), new URL(request.url()).pathname, request.postDataJSON()])).toEqual([
    ['POST', replyPath, { body: replyText }],
  ])
})

for (const [reason, headers, labels] of [
  ['more than one Reply-To address', sourceHeaders.map((header) => header.name === 'Reply-To' ? { ...header, value: 'one@example.test, two@example.test' } : header), ['INBOX']],
  ['duplicate Reply-To headers', [...sourceHeaders, { name: 'reply-to', value: 'other@example.test' }], ['INBOX']],
  ['an alias on a sent message', sourceHeaders, ['SENT']],
  ['missing threading metadata', sourceHeaders.filter(({ name }) => name !== 'Message-ID'), ['INBOX']],
  ['an outbound message with a blind copy', [...sourceHeaders.filter(({ name }) => name !== 'From'), { name: 'From', value: 'beta@example.test' }, { name: 'To', value: 'to@example.test' }, { name: 'Bcc', value: 'blind@example.test' }], ['SENT']],
] as const) {
  test(`withholds Send for ${reason}`, async ({ page }) => {
    const writes = gmailWrites(page)
    await serveMessage(page, [...headers], [...labels])
    await page.goto('/')
    await openMessage(page)
    await expect(page.getByText(/Reply unavailable/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Reply to this message' })).toHaveCount(0)
    await expect(send(page)).toHaveCount(0)
    expect(writes).toHaveLength(0)
  })
}

async function reviewReply(page: Page) {
  await compose(page)
  await composer(page).getByRole('button', { name: 'Review reply' }).click()
}

test('reviews the chosen message in a thread and requires a new review after editing', async ({ page }) => {
  const writes = gmailWrites(page)
  const secondPath = '/api/gmail/mailboxes/b/messages/second/reply'
  await page.route('**/api/gmail/mailboxes/b/threads/conversation', (route) => route.fulfill({ json: {
    mailboxId: 'b', thread: { id: 'conversation', messages: [
      { id: 'shared', threadId: 'conversation', payload: { headers: sourceHeaders } },
      { id: 'second', threadId: 'conversation', labelIds: ['SENT'], payload: { headers: [
        { name: 'From', value: 'Beta <beta@example.test>' },
        { name: 'To', value: 'Client <client@example.test>' },
        { name: 'Reply-To', value: 'ignored@example.test' },
        { name: 'Subject', value: 'Second message' },
        { name: 'Message-ID', value: '<second@example.test>' },
        { name: 'References', value: '<first@example.test>\r\n\t<shared@example.test>' },
      ] } },
    ] },
  } }))
  await page.route(`**${secondPath}`, (route) => route.fulfill({ json: {
    ...sent, sourceMessageId: 'second', recipient: 'client@example.test',
  } }))
  await page.goto('/')
  await openMessage(page)
  await page.getByRole('button', { name: 'Open thread' }).click()
  await page.getByRole('article').filter({ hasText: 'Second message' }).getByRole('button', { name: 'Reply to this message' }).click()
  await composer(page).getByLabel('Reply text').fill(replyText)
  await composer(page).getByRole('button', { name: 'Review reply' }).click()
  await expect(composer(page)).toContainText('Source message: Second message')
  await expect(composer(page)).toContainText('Recipient: client@example.test')
  await composer(page).getByRole('button', { name: 'Edit reply' }).click()
  await expect(send(page)).toHaveCount(0)
  await composer(page).getByLabel('Reply text').fill('Revised text')
  await composer(page).getByRole('button', { name: 'Review reply' }).click()
  await expect(composer(page).getByTestId('reviewed-reply-text')).toHaveText('Revised text')
  expect(writes).toHaveLength(0)
  await send(page).click()
  await expect(page.getByText('Reply sent in the original thread.')).toBeVisible()
  expect(writes.map((request) => [request.method(), new URL(request.url()).pathname, request.postDataJSON()])).toEqual([
    ['POST', secondPath, { body: 'Revised text' }],
  ])
})

test('cannot submit again while a send is pending, even after reopening the reader', async ({ page }) => {
  const writes = gmailWrites(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route(`**${replyPath}`, async (route) => {
    await held
    await route.fulfill({ json: sent })
  })
  try {
    await page.goto('/')
    await openMessage(page)
    await reviewReply(page)
    const request = page.waitForRequest(`**${replyPath}`)
    await send(page).dblclick()
    await request
    await expect(page.getByText('Sending reply…')).toBeVisible()
    await expect(composer(page).getByLabel('Reply text')).toBeDisabled()
    await page.getByRole('button', { name: 'Back to results' }).click()
    await page.getByRole('button', { name: /Open.*Fixture report/ }).click()
    await expect(page.getByRole('button', { name: 'Reply to this message' })).toBeDisabled()
    expect(writes).toHaveLength(1)
  } finally {
    release()
  }
  await expect(page.getByText('Reply sent in the original thread.')).toBeVisible()
  expect(writes).toHaveLength(1)
})

for (const failure of ['connection lost', 'uncertain response', 'wrong thread', 'wrong recipient', 'missing sent ID']) {
  test(`requires checking Gmail after ${failure}`, async ({ page }) => {
    const writes = gmailWrites(page)
    await page.route(`**${replyPath}`, (route) => {
      if (failure === 'connection lost') return route.abort('connectionreset')
      if (failure === 'uncertain response') return route.fulfill({ status: 502, json: { error: 'Send outcome uncertain; do not retry automatically' } })
      if (failure === 'wrong thread') return route.fulfill({ json: { ...sent, threadId: 'other' } })
      if (failure === 'wrong recipient') return route.fulfill({ json: { ...sent, recipient: 'other@example.test' } })
      return route.fulfill({ json: { ...sent, messageId: undefined } })
    })
    await page.goto('/')
    await openMessage(page)
    await reviewReply(page)
    await send(page).click()
    await expect(page.getByRole('alert')).toContainText('Check Gmail Sent and the original thread in beta@example.test before trying again.')
    await expect(page.getByText('Reply sent in the original thread.')).toHaveCount(0)
    await expect(composer(page).getByRole('button', { name: 'Review reply' })).toBeDisabled()
    expect(writes).toHaveLength(1)
  })
}

test('distinguishes a missing source from an uncertain send', async ({ page }) => {
  await page.route(`**${replyPath}`, (route) => route.fulfill({ status: 404, json: { error: 'Not found' } }))
  await page.goto('/')
  await openMessage(page)
  await reviewReply(page)
  await send(page).click()
  await expect(page.getByRole('alert')).toContainText('The source message or Connected Mailbox is no longer available.')
  await expect(page.getByText(/Check Gmail Sent/)).toHaveCount(0)
})

test('does not restore a disconnected mailbox notice after its pending reply settles', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/api/mailboxes/b', (route) => route.fulfill({ status: 204 }))
  await page.route(`**${replyPath}`, async (route) => {
    await held
    await route.abort('connectionreset')
  })
  try {
    await page.goto('/')
    await openMessage(page)
    await reviewReply(page)
    const request = page.waitForRequest(`**${replyPath}`)
    await send(page).click()
    await request
    await page.getByRole('button', { name: 'Disconnect beta@example.test' }).click()
    await expect(composer(page)).toHaveCount(0)
  } finally {
    release()
  }
  await expect(page.getByText('Sending reply…')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText('A reply was pending when its mailbox was disconnected. Check Gmail Sent before trying again.')
})

for (const outcome of ['granted', 'refused', 'retained', 'navigation blocked'] as const) {
  test(`reply consent (${outcome}) never replays Send`, async ({ page, context, baseURL }) => {
    const writes = gmailWrites(page)
    const upgrades: string[] = []
    const consent = 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture-reply-state'
    let granted = false
    await page.route(`**${replyPath}`, (route) => granted
      ? route.fulfill({ json: sent })
      : route.fulfill({ status: 403, json: { error: 'Mailbox permission required' } }))
    await context.route((url) => url.pathname === '/api/mailboxes/b/upgrade', (route) => {
      upgrades.push(`${route.request().method()} ${new URL(route.request().url()).search}`)
      expect(route.request().postData()).toBeNull()
      return route.fulfill({ json: { url: consent } })
    })
    await context.route(consent, (route) => {
      if (outcome === 'retained' || outcome === 'navigation blocked') return route.abort('aborted')
      const result = outcome === 'granted' ? 'code=fixture-code' : 'error=access_denied'
      const callback = `${baseURL}/api/mailboxes/callback?state=fixture-reply-state&${result}`
      return route.fulfill({ contentType: 'text/html', body: `<script>location.replace(${JSON.stringify(callback)})</script>` })
    })
    await context.route((url) => url.pathname === '/api/mailboxes/callback', (route) => {
      expect(new URL(route.request().url()).searchParams.get('state')).toBe('fixture-reply-state')
      granted = new URL(route.request().url()).searchParams.has('code')
      return granted ? route.fulfill({ json: { connected: true } }) : route.fulfill({ status: 400, json: { error: 'Invalid consent' } })
    })
    await page.goto('/')
    await openMessage(page)
    await reviewReply(page)
    await send(page).click()
    const upgrade = page.getByRole('button', { name: 'Grant reply permission for beta@example.test' })
    await expect(upgrade).toBeVisible()
    expect(upgrades).toEqual([])
    const failedNavigation = outcome === 'retained' || outcome === 'navigation blocked'
      ? page.waitForEvent('requestfailed', (request) => request.url() === consent) : null
    await upgrade.click()
    if (failedNavigation) {
      await failedNavigation
      await expect(composer(page).getByLabel('Reply text')).toBeDisabled()
      if (outcome === 'retained') {
        // Routing may prevent a cache hit; simulate the retained-document event.
        await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
      } else {
        await page.getByRole('button', { name: 'Stay here if Google did not open' }).click()
        await expect(upgrade).toBeEnabled()
      }
      await expect(composer(page).getByRole('button', { name: 'Review reply' })).toBeEnabled()
    } else {
      await expect(page).toHaveURL(/\/api\/mailboxes\/callback/)
      await expect(page.getByText(outcome === 'granted' ? '"connected":true' : 'Invalid consent')).toBeVisible()
      await page.goBack()
      await page.getByRole('button', { name: 'Refresh mailboxes' }).click()
      await openMessage(page)
    }
    expect(upgrades).toEqual(['POST ?action=reply'])
    expect(writes).toHaveLength(1)
    if (outcome === 'granted') {
      await reviewReply(page)
      await send(page).click()
      await expect(page.getByText('Reply sent in the original thread.')).toBeVisible()
      expect(writes).toHaveLength(2)
    }
  })
}
