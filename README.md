# Mail Butler Vue

A minimal Vue and shadcn-vue starter screen. It runs without a backend or credentials; sign-in and mailbox features are not implemented in this scaffold.

## Install and run

Use Node.js **24.22.1** (`.nvmrc`) and npm **11.19.1** (`package.json`). Check with `node --version` and `npm --version`; if needed, run `npm install --global npm@11.19.1` after selecting Node.

```sh
npm ci          # install exactly what package-lock.json specifies
npm run build   # type-check and build static assets into dist/
npm run dev     # open http://localhost:5173
```

The shadcn-vue Badge source lives in `src/components/ui/badge/`. The CLI is not needed to build or run it. `components.json` configures future component generation; the initial Badge was generated with `shadcn-vue@2.9.0` and adapted to use the local `cn` helper.

## Credential-free browser tests

```sh
npx playwright install chromium
npm test
```

On Linux, use `npx playwright install --with-deps chromium` if system browser dependencies are missing. Stop any existing frontend or backend on ports **5173** and **3000** before running the suite. Playwright starts and stops Vite and a controlled local HTTP backend. The tests render the starter screen, check that relative API and health requests reach the fixture, and exercise callback paths and synthetic cookies. A pass does **not** verify live Google OAuth or Gmail access. The suite uses no live credentials, provider calls, or mail.

## Local backend and Google callback settings

Open the app at `http://localhost:5173`, not `127.0.0.1:5173`. Use relative `/api/...` and `/health` URLs in the browser. Vite forwards them unchanged to the local backend at `http://127.0.0.1:3000` without rewriting the browser's `Origin`. Request cookies and response `Set-Cookie` headers pass through.

For a separately authorized live setup, set **`BETTER_AUTH_URL=http://localhost:5173`** on the backend and register these exact Google OAuth redirect URIs:

- Google sign-in: `http://localhost:5173/api/auth/callback/google`
- Gmail mailbox consent: `http://localhost:5173/api/mailboxes/callback`

OAuth credentials belong on the backend, not in the Vue app. The Vite proxy is for local development; this scaffold does not configure production hosting.
