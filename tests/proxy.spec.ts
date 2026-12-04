import { expect, test } from '@playwright/test'

for (const path of ['/health', '/api/proxy-check']) {
  const method = path === '/health' ? 'GET' : 'POST'

  test(`forwards ${method} ${path} from the browser`, async ({ page, context, baseURL }) => {
    const sessionCookie = method === 'POST'
      ? { name: 'fixture_session', value: 'synthetic', url: baseURL!, httpOnly: true }
      : null
    if (sessionCookie) await context.addCookies([sessionCookie])

    await page.goto('/')
    const response = await page.evaluate(async ({ path, method }) => {
      const result = await fetch(path, { method })
      return { status: result.status, body: await result.text() }
    }, { path, method })

    expect(response.status).toBe(200)
    expect(JSON.parse(response.body)).toEqual({
      method,
      url: path,
      origin: method === 'POST' ? baseURL : null,
      cookie: sessionCookie ? 'fixture_session=synthetic' : null,
    })
  })
}

test('routes both callbacks and forwards their cookies', async ({ page, context, baseURL }) => {
  const signInPath = '/api/auth/callback/google?code=fixture-sign-in&state=fixture-state'
  const signIn = await page.goto(signInPath)
  expect(signIn?.status()).toBe(200)
  expect(signIn?.url()).toBe(`${baseURL}${signInPath}`)
  expect(await signIn?.json()).toMatchObject({ method: 'GET', url: signInPath, cookie: null })
  expect(await signIn?.headerValues('set-cookie')).toEqual([
    'fixture_session=synthetic; Path=/; HttpOnly; SameSite=Lax',
    'fixture_marker=present; Path=/api; SameSite=Lax',
  ])
  expect(await context.cookies(baseURL)).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'fixture_session', value: 'synthetic', httpOnly: true }),
  ]))

  const mailboxPath = '/api/mailboxes/callback?code=fixture-mailbox&state=fixture-state'
  const mailbox = await page.goto(mailboxPath)
  expect(mailbox?.status()).toBe(200)
  expect(mailbox?.url()).toBe(`${baseURL}${mailboxPath}`)
  const body = await mailbox?.json()
  expect(body).toMatchObject({ method: 'GET', url: mailboxPath })
  expect(body.cookie?.split('; ')).toEqual(expect.arrayContaining([
    'fixture_session=synthetic',
    'fixture_marker=present',
  ]))
})
