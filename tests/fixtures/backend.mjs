import { createServer } from 'node:http'

const listenHost = '127.0.0.1'
const listenPort = 3000
const browserOrigin = 'http://localhost:5173'
const authState = 'fixture-google-state'
const sessionCookie = 'fixture_auth_session=active-callback; Path=/; HttpOnly; SameSite=Lax'
const revokedSessions = new Set()
const routes = new Set([
  'GET /health',
  'POST /api/proxy-check',
  'GET /api/auth/callback/google',
  'GET /api/mailboxes/callback',
])

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(body))
}

createServer(async (request, response) => {
  const url = new URL(request.url, `http://${listenHost}:${listenPort}`)
  const route = `${request.method} ${url.pathname}`

  const cookies = request.headers.cookie?.split('; ') ?? []
  const session = cookies.find((cookie) => cookie.startsWith('fixture_auth_session='))?.split('=')[1]
  const hasSession = session?.startsWith('active-') && !revokedSessions.has(session)

  if (route === 'GET /api/me') {
    return hasSession
      ? json(response, 200, { user: { email: 'tester@example.test' } })
      : json(response, 401, { error: 'Unauthorized' })
  }

  if (route === 'POST /api/auth/sign-out') {
    if (request.headers.origin !== browserOrigin) return json(response, 403, { error: 'Invalid origin' })
    if (!hasSession) return json(response, 401, { error: 'Unauthorized' })
    revokedSessions.add(session)
    response.setHeader('Set-Cookie', 'fixture_auth_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
    return json(response, 200, { success: true })
  }

  if (route === 'POST /api/auth/sign-in/social') {
    try {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks))
      if (request.headers.origin !== browserOrigin || body.provider !== 'google' ||
          body.callbackURL !== browserOrigin || Object.hasOwn(body, 'scopes')) {
        return json(response, 400, { error: 'Unexpected sign-in request' })
      }
      response.setHeader('Set-Cookie', [
        `fixture_auth_state=${authState}; Path=/api/auth; HttpOnly; SameSite=Lax`,
        `fixture_auth_error_return=${body.errorCallbackURL === `${browserOrigin}/?sign-in=failed` ? 'vue' : 'default'}; Path=/api/auth; HttpOnly; SameSite=Lax`,
      ])
      return json(response, 200, {
        url: `https://accounts.google.com/o/oauth2/v2/auth?state=${authState}`,
        redirect: false,
      })
    } catch {
      return json(response, 400, { error: 'Invalid sign-in request' })
    }
  }

  if (route === 'GET /api/auth/callback/google' && url.searchParams.get('error') === 'access_denied') {
    const location = cookies.includes('fixture_auth_error_return=vue')
      ? '/?sign-in=failed&error=access_denied'
      : '/api/auth/error?error=access_denied'
    response.writeHead(302, { Location: location }).end()
    return
  }

  if (route === 'GET /api/auth/callback/google' && url.searchParams.get('code') === 'fixture-auth') {
    if (url.searchParams.get('state') !== authState || !cookies.includes(`fixture_auth_state=${authState}`)) {
      return json(response, 400, { error: 'Invalid state' })
    }
    response.writeHead(302, { Location: browserOrigin, 'Set-Cookie': sessionCookie }).end()
    return
  }

  if (!routes.has(route)) {
    response.writeHead(404).end()
    return
  }

  if (route === 'GET /api/auth/callback/google') {
    response.setHeader('Set-Cookie', [
      'fixture_session=synthetic; Path=/; HttpOnly; SameSite=Lax',
      'fixture_marker=present; Path=/api; SameSite=Lax',
    ])
  }

  response.setHeader('Content-Type', 'application/json')
  response.end(JSON.stringify({
    method: request.method,
    url: request.url,
    origin: request.headers.origin ?? null,
    cookie: request.headers.cookie ?? null,
  }))
}).listen(listenPort, listenHost)
