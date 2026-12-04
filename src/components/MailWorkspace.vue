<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import ConnectedMailboxes from '@/components/ConnectedMailboxes.vue'
import DraftComposer from '@/components/DraftComposer.vue'
import MailSearch from '@/components/MailSearch.vue'
import MailReader from '@/components/MailReader.vue'
import type { ConnectedMailbox, Match } from '@/lib/gmail'
import { mailboxEmail, mailboxName } from '@/lib/mail-display'

const emit = defineEmits<{ sessionExpired: [] }>()
const scope = ref<string | null>(null)
const mailboxes = ref<ConnectedMailbox[] | null>(null)
const selection = ref<Match | null>(null)
const composing = ref(false)
const drawerOpen = ref(false)
const closeDrawerButton = ref<InstanceType<typeof Button> | null>(null)
const drawerTrigger = ref<InstanceType<typeof Button> | null>(null)
let resultTrigger: HTMLElement | null = null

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
  if (selection.value && !updated.some((mailbox) => mailbox.id === selection.value?.mailboxId)) clearReader()
}
</script>

<template>
  <div class="space-y-3" @keydown.esc="closeDrawer">
    <Button ref="drawerTrigger" type="button" class="md:hidden" aria-controls="mailbox-drawer" :aria-expanded="drawerOpen" @click="showDrawer">Mailboxes</Button>
    <Button v-if="!composing && mailboxes?.length" type="button" @click="composing = true">New draft</Button>
    <DraftComposer v-if="composing" :mailboxes="mailboxes" @close="composing = false" @session-expired="emit('sessionExpired')" />
    <div class="grid items-start gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)_minmax(0,2fr)]">
      <div v-if="drawerOpen" class="fixed inset-0 z-10 bg-black/50 md:hidden" aria-hidden="true" @click="closeDrawer" />
      <div id="mailbox-drawer" :class="drawerOpen ? 'fixed inset-y-0 left-0 z-20 w-[min(20rem,90vw)] overflow-y-auto bg-background p-3 md:static md:w-auto md:p-0' : 'hidden md:block'">
        <Button ref="closeDrawerButton" type="button" class="mb-3 md:hidden" @click="closeDrawer">Close mailboxes</Button>
        <ConnectedMailboxes v-model:scope="scope" @mailboxes-changed="updateMailboxes" @session-expired="emit('sessionExpired')" />
      </div>
      <MailSearch :class="selection ? 'hidden md:block' : ''" :scope="scope" :mailboxes="mailboxes" @open-message="openMessage" @search-started="clearReader" @session-expired="emit('sessionExpired')" />
      <MailReader v-if="selection" :key="JSON.stringify([selection.mailboxId, selection.messageId, selection.threadId])" :match="selection"
        :mailbox="mailboxName(mailboxes, selection.mailboxId)" :email="mailboxEmail(mailboxes, selection.mailboxId)"
        @close="backToResults" @session-expired="emit('sessionExpired')" />
      <section v-else aria-labelledby="reader-heading" class="hidden space-y-2 rounded-lg border border-border p-4 md:block">
        <h2 id="reader-heading" class="text-lg font-semibold">Reader</h2>
        <p class="text-sm text-muted-foreground">Open a search match to read it here.</p>
      </section>
    </div>
  </div>
</template>
