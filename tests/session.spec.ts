import { expect, test } from '@playwright/test'

test('starts Google sign-in and restores the Sign-in Identity in the same tab', async ({ page, context, baseURL }) => {
  const apiRequests: string[] = []
  context.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === baseURL && url.pathname.startsWith('/api/')) {
      apiRequests.push(`${request.method()} ${url.pathname}`)
    }
  })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL) return route.continue()
    if (url.href === 'https://accounts.google.com/o/oauth2/v2/auth?state=fixture-google-state') {
      return route.fulfill({ status: 302, headers: {
        location: `${baseURL}/api/auth/callback/google?code=fixture-auth&state=fixture-google-state`,
      } })
    }
    await route.abort()
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in with Google' }).click()
  await expect(page.getByText('Sign-in Identity', { exact: true })).toBeVisible()
  await expect(page.getByText('tester@example.test', { exact: true })).toBeVisible()
  await expect(page.getByText('No Connected Mailboxes')).toBeVisible()
  expect(context.pages()).toEqual([page])
  expect(apiRequests).toEqual([
    'GET /api/me',
    'POST /api/auth/sign-in/social',
    'GET /api/auth/callback/google',
    'GET /api/me',
    'GET /api/mailboxes',
  ])
})

test('cancelled Google sign-in returns to Vue with a retry', async ({ page, context, baseURL }) => {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin === baseURL) return route.continue()
    if (url.origin === 'https://accounts.google.com') {
      return route.fulfill({ status: 302, headers: {
        location: `${baseURL}/api/auth/callback/google?error=access_denied&state=fixture-google-state`,
      } })
    }
    await route.abort()
  })
  await page.goto('/')
  const signIn = page.getByRole('button', { name: 'Sign in with Google' })
  await signIn.click()
  await expect(page.getByRole('alert')).toContainText('Google sign-in did not complete')
  await expect(page).toHaveURL(`${baseURL}/`)
  await expect(signIn).toBeEnabled()
})

test('sign-out ends the backend session and removes the Sign-in Identity', async ({ page, context, baseURL }) => {
  const cookie = { name: 'fixture_auth_session', value: `active-${crypto.randomUUID()}`, url: baseURL!, httpOnly: true }
  await context.addCookies([cookie])
  await page.goto('/')
  const identity = page.getByText('tester@example.test', { exact: true })
  await expect(identity).toBeVisible()

  const signOutResponse = page.waitForResponse('**/api/auth/sign-out')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click({ timeout: 5000 })
  expect((await signOutResponse).status()).toBe(200)
  await expect(identity).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()

  expect((await context.cookies(baseURL)).some(({ name }) => name === 'fixture_auth_session')).toBe(false)

  // The original session cookie must no longer authorize /api/me either.
  await context.addCookies([cookie])
  const meResponse = page.waitForResponse('**/api/me')
  await page.reload()
  expect((await meResponse).status()).toBe(401)
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(identity).toHaveCount(0)
})

test('a session that expires while the shell is open returns to sign-in on focus', async ({ page, context, baseURL }) => {
  const cookie = { name: 'fixture_auth_session', url: baseURL!, httpOnly: true }
  await context.addCookies([{ ...cookie, value: 'active-seeded' }])
  await page.goto('/')
  const identity = page.getByText('tester@example.test', { exact: true })
  await expect(identity).toBeVisible()
  await context.addCookies([{ ...cookie, value: 'expired' }])

  const [meResponse] = await Promise.all([
    page.waitForResponse('**/api/me', { timeout: 5000 }),
    page.evaluate(() => window.dispatchEvent(new Event('focus'))),
  ])
  expect(meResponse.status()).toBe(401)
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
  await expect(identity).toHaveCount(0)
  await expect(page.getByText(/reconnect/i)).toHaveCount(0)
})

test('a session that expires in a focused tab returns to sign-in', async ({ page, context, baseURL }) => {
  const cookie = { name: 'fixture_auth_session', url: baseURL!, httpOnly: true }
  await page.clock.install()
  await context.addCookies([{ ...cookie, value: 'active-seeded' }])
  await page.goto('/')
  await expect(page.getByText('tester@example.test')).toBeVisible()
  await context.addCookies([{ ...cookie, value: 'expired' }])
  const [response] = await Promise.all([
    page.waitForResponse('**/api/me', { timeout: 5000 }),
    page.clock.fastForward(60_000),
  ])
  expect(response.status()).toBe(401)
  await expect(page.getByRole('button', { name: 'Sign in with Google' })).toBeVisible()
})

test('the signed-out and signed-in shells follow the system color scheme', async ({ page, context, baseURL }) => {
  const shell = page.getByRole('main')
  const signIn = page.getByRole('button', { name: 'Sign in with Google' })
  const signOut = page.getByRole('button', { name: 'Sign out' })

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await expect(signIn).toBeVisible()
  await expect(shell).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(shell).toHaveCSS('color', 'rgb(23, 23, 23)')

  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(shell).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await expect(shell).toHaveCSS('color', 'rgb(250, 250, 250)')

  await context.addCookies([{ name: 'fixture_auth_session', value: 'active-seeded', url: baseURL!, httpOnly: true }])
  await page.reload()
  await expect(signOut).toBeVisible()
  await expect(shell).toHaveCSS('background-color', 'rgb(23, 23, 23)')
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(shell).toHaveCSS('background-color', 'rgb(255, 255, 255)')
})
