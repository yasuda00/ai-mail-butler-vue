<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import type { ConnectedMailbox } from '@/lib/gmail'

const emit = defineEmits<{ sessionExpired: []; mailboxesChanged: [ConnectedMailbox[]] }>()
const scope = defineModel<string | null>('scope', { required: true })
const mailboxes = ref<ConnectedMailbox[] | null>(null)
const loading = ref(false)
const listFailed = ref(false)
const connecting = ref(false)
const connectFailed = ref(false)
const disconnecting = ref<string | null>(null)
const disconnectError = ref('')
const lifetime = new AbortController()
const canRefresh = computed(() => !loading.value && disconnecting.value === null)
const canConnect = computed(() => !connecting.value && disconnecting.value === null)
const canDisconnect = computed(() => canRefresh.value && canConnect.value)

async function fetchMailbox(path: string, method = 'GET') {
  const response = await fetch(path, { method, cache: 'no-store', signal: lifetime.signal })
  if (response.status === 401 && !lifetime.signal.aborted) emit('sessionExpired')
  if (!response.ok) throw new Error('Mailbox request failed')
  return response
}

function updateMailboxes(updated: ConnectedMailbox[]) {
  mailboxes.value = updated
  if (scope.value !== null && !updated.some(({ id }) => id === scope.value)) scope.value = null
  emit('mailboxesChanged', updated)
}

async function refreshMailboxes() {
  if (!canRefresh.value) return
  loading.value = true
  listFailed.value = false
  try {
    const result = await (await fetchMailbox('/api/mailboxes')).json()
    if (!Array.isArray(result.mailboxes)) throw new Error('Missing mailbox list')
    const refreshed: ConnectedMailbox[] = result.mailboxes.map(({ id, email }: Partial<ConnectedMailbox>) => {
      if (typeof id !== 'string' || typeof email !== 'string') throw new Error('Invalid mailbox')
      return { id, email }
    })
    if (lifetime.signal.aborted) return
    updateMailboxes(refreshed)
    disconnectError.value = ''
  } catch {
    listFailed.value = true
  } finally {
    loading.value = false
  }
}

async function connectMailbox() {
  if (!canConnect.value) return
  connecting.value = true
  connectFailed.value = false
  try {
    const { url } = await (await fetchMailbox('/api/mailboxes/connect', 'POST')).json()
    const destination = new URL(url)
    if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth') {
      throw new Error('Unexpected mailbox consent destination')
    }
    if (!lifetime.signal.aborted) window.location.assign(destination.href)
  } catch {
    connectFailed.value = true
    connecting.value = false
  }
}

async function disconnectMailbox({ id, email }: ConnectedMailbox) {
  if (!mailboxes.value || !canDisconnect.value) return
  disconnecting.value = id
  disconnectError.value = ''
  try {
    const response = await fetchMailbox(`/api/mailboxes/${encodeURIComponent(id)}`, 'DELETE')
    if (response.status !== 204) throw new Error('Unexpected disconnect response')
    if (!lifetime.signal.aborted) updateMailboxes(mailboxes.value.filter((mailbox) => mailbox.id !== id))
  } catch {
    if (!lifetime.signal.aborted) disconnectError.value = `Could not confirm disconnect for ${email}. Refresh mailboxes to check the connection.`
  } finally {
    disconnecting.value = null
  }
}

function resetAfterBackNavigation(event: PageTransitionEvent) {
  if (event.persisted) connecting.value = false
}

onMounted(() => {
  void refreshMailboxes()
  window.addEventListener('pageshow', resetAfterBackNavigation)
})
onUnmounted(() => {
  lifetime.abort()
  window.removeEventListener('pageshow', resetAfterBackNavigation)
})
</script>

<template>
  <aside aria-labelledby="mailbox-heading" class="space-y-3 rounded-lg border border-border p-4">
    <h2 id="mailbox-heading" class="text-lg font-semibold">Connected Mailboxes</h2>
    <p v-if="loading" role="status" class="text-sm text-muted-foreground">Loading mailboxes…</p>
    <p v-if="listFailed" role="alert" class="text-sm">Could not load Connected Mailboxes. Try refreshing.</p>
    <fieldset class="space-y-1">
      <legend class="text-sm font-medium">Search scope</legend>
      <label class="flex items-baseline gap-2">
        <input v-model="scope" type="radio" name="mailbox-scope" :value="null" />
        All mailboxes
      </label>
      <ul v-if="mailboxes?.length" class="space-y-1">
        <li v-for="mailbox in mailboxes" :key="mailbox.id">
          <label class="flex items-baseline gap-2 wrap-anywhere">
            <input v-model="scope" type="radio" name="mailbox-scope" :value="mailbox.id" />
            {{ mailbox.email }}
          </label>
          <Button type="button" :aria-label="`Disconnect ${mailbox.email}`" aria-describedby="mailbox-disconnect-info"
            :disabled="!canDisconnect" @click="disconnectMailbox(mailbox)">
            {{ disconnecting === mailbox.id ? 'Disconnecting…' : 'Disconnect' }}
          </Button>
        </li>
      </ul>
      <p v-else-if="mailboxes && !loading && !listFailed" class="text-sm text-muted-foreground">No Connected Mailboxes</p>
    </fieldset>
    <p v-if="mailboxes?.length" id="mailbox-disconnect-info" class="text-sm text-muted-foreground">
      Disconnect removes app access to that mailbox. It does not revoke the Google-side grant.
    </p>
    <p v-if="disconnectError" role="alert" class="text-sm wrap-anywhere">{{ disconnectError }}</p>
    <p class="text-sm text-muted-foreground">
      Choose the Gmail mailbox for your Sign-in Identity or a different Gmail mailbox in Google. Each new connection requests read-only Gmail access.
    </p>
    <p id="mailbox-return" class="text-sm text-muted-foreground">
      When you see the backend’s JSON result, use your browser’s Back button to return here, then select Refresh mailboxes. This also works if you cancel consent. If you were reconnecting a mailbox, rerun Search to verify recovery.
    </p>
    <p v-if="connectFailed" role="alert" class="text-sm">Could not start mailbox consent. Try again.</p>
    <div class="flex flex-wrap gap-2">
      <Button type="button" :disabled="!canConnect" aria-describedby="mailbox-return" @click="connectMailbox">
        {{ connecting ? 'Opening Google…' : 'Connect mailbox' }}
      </Button>
      <Button type="button" :disabled="!canRefresh" @click="refreshMailboxes">Refresh mailboxes</Button>
    </div>
  </aside>
</template>
