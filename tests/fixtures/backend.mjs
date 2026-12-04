import { createServer } from 'node:http'

const listenHost = '127.0.0.1'
const listenPort = 3000
const routes = new Set([
  'GET /health',
  'POST /api/proxy-check',
  'GET /api/auth/callback/google',
  'GET /api/mailboxes/callback',
])

createServer((request, response) => {
  const url = new URL(request.url, `http://${listenHost}:${listenPort}`)
  const route = `${request.method} ${url.pathname}`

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
