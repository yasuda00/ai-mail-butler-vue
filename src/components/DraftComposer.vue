<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import { GmailRequestError, mailboxUpgradeUrl, saveGmailDraft, type ConnectedMailbox, type DraftFields } from '@/lib/gmail'
import { reconnectInstructions } from '@/lib/mail-display'

const props = defineProps<{ mailboxes: ConnectedMailbox[] | null }>()
const emit = defineEmits<{ close: []; sessionExpired: [] }>()
const mailboxId = ref('')
const fields = ref<DraftFields>({ to: '', subject: '', body: '' })
const saving = ref(false)
const openingConsent = ref(false)
const permissionRequired = ref(false)
const savedIn = ref('')
const error = ref('')
const lifetime = new AbortController()
const mailbox = computed(() => props.mailboxes?.find(({ id }) => id === mailboxId.value))
const busy = computed(() => saving.value || openingConsent.value)
const canSave = computed(() => !busy.value && mailbox.value && Object.values(fields.value).every((field) => field.trim()))

function clearFields() {
  fields.value = { to: '', subject: '', body: '' }
}

watch(mailbox, (current) => {
  if (!current && mailboxId.value) {
    mailboxId.value = ''
    clearFields()
  }
})

watch(mailboxId, () => {
  permissionRequired.value = false
  savedIn.value = ''
  error.value = ''
})

async function save() {
  const target = mailbox.value
  if (!target || !canSave.value) return
  saving.value = true
  permissionRequired.value = false
  savedIn.value = ''
  error.value = ''
  try {
    await saveGmailDraft(target.id, fields.value, lifetime.signal)
    if (lifetime.signal.aborted || mailboxId.value !== target.id) return
    clearFields()
    savedIn.value = target.email
  } catch (failure) {
    if (lifetime.signal.aborted) return
    if (failure instanceof GmailRequestError) {
      if (failure.sessionExpired) {
        emit('sessionExpired')
        return
      }
      if (failure.permissionRequired || failure.reconnect) {
        if (mailboxId.value === target.id) {
          if (failure.permissionRequired) permissionRequired.value = true
          else error.value = `Could not save the draft. ${reconnectInstructions(target.email)}`
        }
        return
      }
    }
    error.value = `Could not confirm the draft save. Check Gmail Drafts in ${target.email} before trying again.`
  } finally {
    saving.value = false
  }
}

async function upgrade() {
  const target = mailbox.value
  if (!target || !permissionRequired.value || busy.value) return
  openingConsent.value = true
  error.value = ''
  try {
    const url = await mailboxUpgradeUrl(target.id, 'draft', lifetime.signal)
    if (!lifetime.signal.aborted && mailbox.value?.id === target.id) {
      window.location.assign(url)
      return
    }
  } catch (failure) {
    if (!lifetime.signal.aborted && failure instanceof GmailRequestError && failure.sessionExpired) emit('sessionExpired')
    else if (!lifetime.signal.aborted && mailbox.value?.id === target.id) error.value = 'Could not open Google draft consent. Try again.'
  }
  openingConsent.value = false
}

function returnFromConsent(event: PageTransitionEvent) {
  if (!event.persisted || !openingConsent.value) return
  openingConsent.value = false
  permissionRequired.value = false
}

onMounted(() => window.addEventListener('pageshow', returnFromConsent))
onUnmounted(() => {
  lifetime.abort()
  window.removeEventListener('pageshow', returnFromConsent)
})
</script>

<template>
  <section aria-labelledby="draft-heading" class="space-y-3 rounded-lg border border-border p-4">
    <h2 id="draft-heading" class="text-lg font-semibold">Draft composer</h2>
    <p class="text-sm text-muted-foreground">Save to Gmail Drafts without sending.</p>
    <form class="max-w-xl space-y-3" @submit.prevent="save">
      <fieldset :disabled="busy" class="space-y-3">
        <label class="block space-y-1 text-sm font-medium">
          <span>Draft mailbox</span>
          <select v-model="mailboxId" required class="block w-full rounded-md border border-input bg-background p-2">
            <option disabled value="">Choose a Connected Mailbox</option>
            <option v-for="box in mailboxes" :key="box.id" :value="box.id">{{ box.email }}</option>
          </select>
        </label>
        <label class="block space-y-1 text-sm font-medium">
          <span>Recipient</span>
          <input v-model="fields.to" required type="email" maxlength="2000" class="block w-full rounded-md border border-input bg-background p-2" />
        </label>
        <label class="block space-y-1 text-sm font-medium">
          <span>Subject</span>
          <input v-model="fields.subject" required maxlength="2000" class="block w-full rounded-md border border-input bg-background p-2" />
        </label>
        <label class="block space-y-1 text-sm font-medium">
          <span>Body</span>
          <textarea v-model="fields.body" required maxlength="12000" rows="5" class="block w-full rounded-md border border-input bg-background p-2" />
        </label>
      </fieldset>
      <p v-if="savedIn" role="status" class="wrap-anywhere">Draft saved in {{ savedIn }}. Nothing was sent.</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <div v-if="permissionRequired && mailbox" class="space-y-2 text-sm wrap-anywhere">
        <p id="draft-consent-info" role="status">Saving drafts in {{ mailbox.email }} needs additional Google permission. If you decline, read access stays available. After the consent result, use your browser’s Back button and refresh mailboxes. Consent never saves a draft; select Save draft explicitly to try again.</p>
        <Button type="button" variant="outline" :disabled="busy" aria-describedby="draft-consent-info" @click="upgrade">
          {{ openingConsent ? 'Opening Google…' : `Grant draft permission for ${mailbox.email}` }}
        </Button>
      </div>
      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="!canSave">{{ saving ? 'Saving draft…' : 'Save draft' }}</Button>
        <Button type="button" variant="outline" :disabled="busy" @click="emit('close')">Close draft composer</Button>
      </div>
    </form>
  </section>
</template>
