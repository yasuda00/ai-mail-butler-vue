<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import ConnectedMailboxes from '@/components/ConnectedMailboxes.vue'
import MailSearch from '@/components/MailSearch.vue'
import type { ConnectedMailbox } from '@/lib/gmail'

const email = ref<string | null>(null)
const mailboxScope = ref<string | null>(null)
const mailboxes = ref<ConnectedMailbox[] | null>(null)
const sessionCheck = ref<'pending' | 'failed' | 'complete'>('pending')
const signInStatus = ref<'idle' | 'pending' | 'failed'>('idle')
const signOutStatus = ref<'idle' | 'pending' | 'failed'>('idle')
const sessionCheckIntervalMs = 60_000
let sessionCheckTimer: number | undefined
let sessionRequest: AbortController | undefined

function clearSession() {
  sessionRequest?.abort()
  email.value = null
  mailboxScope.value = null
  mailboxes.value = null
  sessionCheck.value = 'complete'
}

async function restoreSession(background = false) {
  if (sessionRequest) return
  const request = new AbortController()
  sessionRequest = request
  if (!background) sessionCheck.value = 'pending'
  try {
    const response = await fetch('/api/me', { cache: 'no-store', signal: request.signal })
    if (response.status === 401) {
      clearSession()
      return
    }
    if (!response.ok) throw new Error('Session check failed')
    const { user } = await response.json()
    if (typeof user?.email !== 'string' || !user.email) throw new Error('Missing identity')
    if (request.signal.aborted) return
    email.value = user.email
    sessionCheck.value = 'complete'
  } catch {
    if (!request.signal.aborted) sessionCheck.value = 'failed'
  } finally {
    sessionRequest = undefined
  }
}

async function signIn() {
  signInStatus.value = 'pending'
  try {
    const response = await fetch('/api/auth/sign-in/social', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        provider: 'google',
        callbackURL: window.location.origin,
        errorCallbackURL: `${window.location.origin}/?sign-in=failed`,
        disableRedirect: true,
      }),
    })
    if (!response.ok) throw new Error('Sign-in request failed')
    const { url } = await response.json()
    const destination = new URL(url)
    if (destination.origin !== 'https://accounts.google.com') throw new Error('Unexpected sign-in destination')
    window.location.assign(destination.href)
  } catch {
    signInStatus.value = 'failed'
  }
}

async function signOut() {
  signOutStatus.value = 'pending'
  signInStatus.value = 'idle'
  clearSession()
  try {
    const response = await fetch('/api/auth/sign-out', { method: 'POST' })
    if (!response.ok && response.status !== 401) throw new Error('Sign-out request failed')
    signOutStatus.value = 'idle'
  } catch {
    signOutStatus.value = 'failed'
  }
}

function recheckSignedInSession() {
  if (email.value && sessionCheck.value === 'complete' && !document.hidden) void restoreSession(true)
}

onMounted(() => {
  const url = new URL(window.location.href)
  if (url.searchParams.get('sign-in') === 'failed') {
    signInStatus.value = 'failed'
    url.searchParams.delete('sign-in')
    url.searchParams.delete('error')
    url.searchParams.delete('error_description')
    window.history.replaceState(window.history.state, '', url)
  }
  void restoreSession()
  window.addEventListener('focus', recheckSignedInSession)
  window.addEventListener('pageshow', recheckSignedInSession)
  sessionCheckTimer = window.setInterval(recheckSignedInSession, sessionCheckIntervalMs)
})
onUnmounted(() => {
  sessionRequest?.abort()
  window.removeEventListener('focus', recheckSignedInSession)
  window.removeEventListener('pageshow', recheckSignedInSession)
  window.clearInterval(sessionCheckTimer)
})
</script>

<template>
  <main class="grid min-h-dvh place-items-center bg-background px-6 py-12 text-foreground">
    <section class="w-full space-y-4" :class="email ? 'max-w-5xl' : 'max-w-lg'" aria-labelledby="app-title">
      <h1 id="app-title" class="text-4xl font-semibold tracking-tight">Mail Butler</h1>
      <p v-if="sessionCheck === 'pending'" role="status" class="text-muted-foreground">Checking your session…</p>
      <template v-else-if="sessionCheck === 'failed'">
        <p role="alert">We couldn’t check your session.</p>
        <Button type="button" @click="restoreSession()">Try again</Button>
      </template>
      <p v-else-if="signOutStatus === 'pending'" role="status" class="text-muted-foreground">Signing out…</p>
      <template v-else-if="signOutStatus === 'failed'">
        <p role="alert">We couldn’t confirm sign-out. Try again to end your session.</p>
        <Button type="button" @click="signOut">Retry sign-out</Button>
      </template>
      <div v-else-if="email" :key="email" class="space-y-4">
        <div class="flex flex-wrap items-center gap-4">
          <dl>
            <dt class="text-sm font-medium text-muted-foreground">Sign-in Identity</dt>
            <dd class="wrap-anywhere">{{ email }}</dd>
          </dl>
          <p class="text-muted-foreground">Signing in does not grant access to Gmail.</p>
          <Button type="button" @click="signOut">Sign out</Button>
        </div>
        <div class="grid items-start gap-4 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)]">
          <ConnectedMailboxes v-model:scope="mailboxScope" @refreshed="mailboxes = $event" @session-expired="clearSession" />
          <MailSearch :scope="mailboxScope" :mailboxes="mailboxes" @session-expired="clearSession" />
        </div>
      </div>
      <template v-else>
        <p class="text-muted-foreground">Sign in to Mail Butler. This does not grant access to Gmail.</p>
        <p v-if="signInStatus === 'failed'" role="alert">Google sign-in did not complete. Try again.</p>
        <Button type="button" :disabled="signInStatus === 'pending'" @click="signIn">
          {{ signInStatus === 'pending' ? 'Opening Google…' : 'Sign in with Google' }}
        </Button>
      </template>
    </section>
  </main>
</template>
