<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import ConnectedMailboxes from '@/components/ConnectedMailboxes.vue'
import DraftComposer from '@/components/DraftComposer.vue'
import MailSearch from '@/components/MailSearch.vue'
import MailReader from '@/components/MailReader.vue'
import { GmailRequestError, mailboxUpgradeUrl, sendGmailReply, type ConnectedMailbox, type Match, type ReviewedReply } from '@/lib/gmail'
import { mailboxEmail, mailboxName, reconnectInstructions } from '@/lib/mail-display'
import { useMessageTrash } from '@/lib/message-trash'

const emit = defineEmits<{ sessionExpired: [] }>()
const scope = ref<string | null>(null)
const mailboxes = ref<ConnectedMailbox[] | null>(null)
const selection = ref<Match | null>(null)
const composing = ref(false)
const drawerOpen = ref(false)
const closeDrawerButton = ref<InstanceType<typeof Button> | null>(null)
const drawerTrigger = ref<InstanceType<typeof Button> | null>(null)
let resultTrigger: HTMLElement | null = null
const lifetime = new AbortController()
const {
  pending: trashPending, notice: trashNotice, permission: trashPermission, openingConsent: openingTrashConsent,
  navigating: navigatingToTrashConsent, isBlocked: trashBlocked, move: moveToTrash, upgrade: upgradeTrash,
  resetConsent: resetTrashConsent, updateMailboxes: updateTrashMailboxes,
} = useMessageTrash(lifetime.signal,
  ({ match, email }) => selection.value?.mailboxId === match.mailboxId && selection.value.threadId === match.threadId &&
    mailboxEmail(mailboxes.value, match.mailboxId) === email,
  () => emit('sessionExpired'))
const sending = ref(false)
let sendingMailbox: string | null = null
const openingReplyConsent = ref(false)
const consentNavigationStarted = ref(false)
const replyPermission = ref<ConnectedMailbox | null>(null)
const replyNotice = ref<{ text: string; error?: true; mailboxId?: string } | null>(null)
const blockedReplies = ref(new Set<string>())

function replyKey(match: Match) {
  return JSON.stringify([match.mailboxId, match.messageId])
}

function replyBlocked(match: Match) {
  return openingReplyConsent.value || blockedReplies.value.has(replyKey(match))
}

async function sendReply(reply: ReviewedReply) {
  const { match, email } = reply
  if (sending.value || replyBlocked(match) || selection.value?.mailboxId !== match.mailboxId ||
      selection.value.threadId !== match.threadId || mailboxEmail(mailboxes.value, match.mailboxId) !== email) return
  sending.value = true
  sendingMailbox = match.mailboxId
  replyPermission.value = null
  replyNotice.value = null
  try {
    await sendGmailReply(reply, lifetime.signal)
    if (lifetime.signal.aborted) return
    if (sendingMailbox === match.mailboxId) {
      replyNotice.value = { text: 'Reply sent in the original thread.', mailboxId: match.mailboxId }
    }
  } catch (failure) {
    if (lifetime.signal.aborted) return
    if (failure instanceof GmailRequestError) {
      if (failure.sessionExpired) return emit('sessionExpired')
      if (sendingMailbox !== match.mailboxId) return
      if (failure.permissionRequired) {
        if (mailboxEmail(mailboxes.value, match.mailboxId) === email) replyPermission.value = { id: match.mailboxId, email }
        return
      }
      if (failure.reconnect) {
        replyNotice.value = { text: `Could not send the reply. ${reconnectInstructions(email)}`, error: true, mailboxId: match.mailboxId }
        return
      }
      if (failure.status === 404) {
        replyNotice.value = { text: 'The source message or Connected Mailbox is no longer available.', error: true, mailboxId: match.mailboxId }
        return
      }
    }
    blockedReplies.value.add(replyKey(match))
    if (sendingMailbox === match.mailboxId) {
      replyNotice.value = { text: `Could not confirm the reply was sent. Check Gmail Sent and the original thread in ${email} before trying again.`, error: true, mailboxId: match.mailboxId }
    }
  } finally {
    sending.value = false
    sendingMailbox = null
  }
}

async function upgradeReply() {
  const box = replyPermission.value
  if (!box || sending.value || openingReplyConsent.value) return
  openingReplyConsent.value = true
  replyNotice.value = null
  try {
    const url = await mailboxUpgradeUrl(box.id, 'reply', lifetime.signal)
    if (!lifetime.signal.aborted && replyPermission.value === box) {
      consentNavigationStarted.value = true
      window.location.assign(url)
      return
    }
  } catch (failure) {
    if (!lifetime.signal.aborted && failure instanceof GmailRequestError && failure.sessionExpired) emit('sessionExpired')
    else if (!lifetime.signal.aborted && replyPermission.value === box) {
      replyNotice.value = { text: 'Could not open Google reply consent. Try again.', error: true, mailboxId: box.id }
    }
  }
  resetReplyConsent()
}

function resetReplyConsent() {
  openingReplyConsent.value = false
  consentNavigationStarted.value = false
}

function returnFromReplyConsent(event: PageTransitionEvent) {
  if (!event.persisted || !openingReplyConsent.value) return
  resetReplyConsent()
  replyPermission.value = null
}

onMounted(() => window.addEventListener('pageshow', returnFromReplyConsent))
onBeforeUnmount(() => {
  lifetime.abort()
  window.removeEventListener('pageshow', returnFromReplyConsent)
})

async function showDrawer() {
  drawerOpen.value = true
  await nextTick()
  closeDrawerButton.value?.$el.focus()
}

async function closeDrawer() {
  if (!drawerOpen.value) return
  drawerOpen.value = false
  await nextTick()
  drawerTrigger.value?.$el.focus()
}

async function openMessage({ mailboxId, messageId, threadId }: Match) {
  resultTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
  selection.value = { mailboxId, messageId, threadId }
  await nextTick()
  document.getElementById('reader-heading')?.focus()
}

function clearReader() {
  selection.value = null
  resultTrigger = null
}

async function backToResults() {
  const trigger = resultTrigger
  clearReader()
  await nextTick()
  trigger?.focus()
}

watch(scope, () => {
  clearReader()
  void closeDrawer()
}, { flush: 'sync' })

function updateMailboxes(updated: ConnectedMailbox[]) {
  mailboxes.value = updated
  updateTrashMailboxes(updated)
  if (replyNotice.value?.mailboxId && !updated.some(({ id }) => id === replyNotice.value?.mailboxId)) replyNotice.value = null
  if (sendingMailbox && !updated.some(({ id }) => id === sendingMailbox)) {
    sendingMailbox = null
    replyNotice.value = { text: 'A reply was pending when its mailbox was disconnected. Check Gmail Sent before trying again.', error: true }
  }
  if (replyPermission.value && !updated.some(({ id, email }) => id === replyPermission.value?.id && email === replyPermission.value.email)) {
    replyPermission.value = null
    if (consentNavigationStarted.value) resetReplyConsent()
  }
  if (selection.value && !updated.some((mailbox) => mailbox.id === selection.value?.mailboxId)) clearReader()
}
</script>

<template>
  <div class="space-y-3" @keydown.esc="closeDrawer">
    <Button ref="drawerTrigger" type="button" class="md:hidden" aria-controls="mailbox-drawer" :aria-expanded="drawerOpen" @click="showDrawer">Mailboxes</Button>
    <Button v-if="!composing && mailboxes?.length" type="button" @click="composing = true">New draft</Button>
    <DraftComposer v-if="composing" :mailboxes="mailboxes" @close="composing = false" @session-expired="emit('sessionExpired')" />
    <p v-if="trashPending" role="status">Moving message to Trash…</p>
    <p v-if="trashNotice" :role="trashNotice.error ? 'alert' : 'status'" class="wrap-anywhere">{{ trashNotice.text }}</p>
    <div v-if="trashPermission" class="space-y-2 rounded-lg border border-border p-3 text-sm wrap-anywhere">
      <p id="trash-consent-info" role="status">Moving a message to Trash in {{ trashPermission.email }} needs additional Google permission. After the consent result, use your browser’s Back button and refresh mailboxes. Consent does not move any messages. Open the message and confirm again to move it to Trash.</p>
      <Button type="button" variant="outline" class="h-auto min-h-9 whitespace-normal" :disabled="openingTrashConsent" aria-describedby="trash-consent-info" @click="upgradeTrash">
        {{ openingTrashConsent ? 'Opening Google…' : `Grant Trash permission for ${trashPermission.email}` }}
      </Button>
      <Button v-if="navigatingToTrashConsent" type="button" variant="outline" class="h-auto min-h-9 whitespace-normal" @click="resetTrashConsent">Stay here if Google did not open</Button>
    </div>
    <p v-if="sending" role="status">Sending reply…</p>
    <p v-if="replyNotice" :role="replyNotice.error ? 'alert' : 'status'" class="wrap-anywhere">{{ replyNotice.text }}</p>
    <div v-if="replyPermission" class="space-y-2 rounded-lg border border-border p-3 text-sm wrap-anywhere">
      <p id="reply-consent-info" role="status">Sending replies from {{ replyPermission.email }} needs additional Google permission. After the consent result, use your browser’s Back button and refresh mailboxes. Consent never sends a reply; review it and select Send reply explicitly.</p>
      <Button type="button" variant="outline" :disabled="sending || openingReplyConsent" aria-describedby="reply-consent-info" @click="upgradeReply">
        {{ openingReplyConsent ? 'Opening Google…' : `Grant reply permission for ${replyPermission.email}` }}
      </Button>
      <Button v-if="consentNavigationStarted" type="button" variant="outline" @click="resetReplyConsent">Stay here if Google did not open</Button>
    </div>
    <div class="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,2fr)]">
      <div v-if="drawerOpen" class="fixed inset-0 z-10 bg-black/50 md:hidden" aria-hidden="true" @click="closeDrawer" />
      <div id="mailbox-drawer" :class="drawerOpen ? 'fixed inset-y-0 left-0 z-20 w-[min(20rem,90vw)] overflow-y-auto bg-background p-3 md:static md:w-auto md:p-0' : 'hidden md:block'">
        <Button ref="closeDrawerButton" type="button" class="mb-3 md:hidden" @click="closeDrawer">Close mailboxes</Button>
        <ConnectedMailboxes v-model:scope="scope" @mailboxes-changed="updateMailboxes" @session-expired="emit('sessionExpired')" />
      </div>
      <MailSearch :class="selection ? 'hidden md:block' : ''" :scope="scope" :mailboxes="mailboxes" @open-message="openMessage" @search-started="clearReader" @session-expired="emit('sessionExpired')" />
      <MailReader v-if="selection" :key="JSON.stringify([selection.mailboxId, selection.messageId, selection.threadId, mailboxEmail(mailboxes, selection.mailboxId)])" :match="selection"
        :mailbox="mailboxName(mailboxes, selection.mailboxId)" :email="mailboxEmail(mailboxes, selection.mailboxId)"
        :sending="sending" :reply-blocked="replyBlocked" @send-reply="sendReply"
        :trash-blocked="trashBlocked" @trash-message="moveToTrash"
        @close="backToResults" @session-expired="emit('sessionExpired')" />
      <section v-else aria-labelledby="reader-heading" class="hidden space-y-2 rounded-lg border border-border p-4 md:block">
        <h2 id="reader-heading" class="text-lg font-semibold">Reader</h2>
        <p class="text-sm text-muted-foreground">Open a search match to read it here.</p>
      </section>
    </div>
  </div>
</template>
