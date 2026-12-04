<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import ReplyComposer from '@/components/ReplyComposer.vue'
import { GmailRequestError, readMessage, readThread, type Match, type ReadMessage, type ReviewedReply } from '@/lib/gmail'
import { renderMailBody } from '@/lib/mail-content'
import { formatMailDate, reconnectInstructions } from '@/lib/mail-display'

const props = defineProps<{ match: Match; mailbox: string; email?: string; sending: boolean; replyBlocked: (match: Match) => boolean }>()
const emit = defineEmits<{ sessionExpired: []; close: []; sendReply: [ReviewedReply] }>()
const view = ref<'message' | 'thread'>('message')
const messages = ref<ReadMessage[]>([])
const pending = ref(false)
const error = ref('')
const replySource = ref<string | null>(null)

function target(message: ReadMessage): Match {
  return { ...props.match, messageId: message.id }
}

let active: AbortController | undefined

async function load(kind: typeof view.value) {
  active?.abort()
  const request = new AbortController()
  active = request
  view.value = kind
  pending.value = true
  error.value = ''
  messages.value = []
  replySource.value = null
  try {
    const loaded = kind === 'thread' ? await readThread(props.match, props.email, request.signal) : [await readMessage(props.match, props.email, request.signal)]
    if (!request.signal.aborted) messages.value = loaded
  } catch (failure) {
    if (request.signal.aborted) return
    if (failure instanceof GmailRequestError && failure.sessionExpired) emit('sessionExpired')
    else if (failure instanceof GmailRequestError && failure.reconnect) {
      error.value = `Could not load ${kind}. ${reconnectInstructions(props.email)}`
    } else error.value = `Could not load ${kind}. Try again.`
  } finally {
    if (!request.signal.aborted) pending.value = false
  }
}

const vMailBody = {
  mounted: (element: HTMLElement, { value }: { value: ReadMessage['body'] }) => renderMailBody(element, value.html, value.plain),
}

onBeforeUnmount(() => active?.abort())
void load('message')
</script>

<template>
  <section aria-labelledby="reader-heading" class="min-w-0 space-y-4 rounded-lg border border-border p-4">
    <div class="flex flex-wrap gap-2">
      <Button type="button" @click="emit('close')">Back to results</Button>
      <Button v-if="view === 'message'" type="button" @click="load('thread')">Open thread</Button>
      <Button v-else type="button" @click="load('message')">Open matched message</Button>
    </div>
    <h2 id="reader-heading" tabindex="-1" class="text-lg font-semibold">{{ view === 'thread' ? 'Thread' : 'Message' }}</h2>
    <p class="text-sm text-muted-foreground wrap-anywhere">{{ mailbox }}</p>
    <p v-if="pending" role="status">Loading {{ view }}…</p>
    <div v-if="error" class="space-y-2">
      <p role="alert">{{ error }}</p>
      <Button type="button" @click="load(view)">Retry {{ view }}</Button>
    </div>
    <article v-for="message in messages" :key="message.id" class="space-y-2 border-t border-border pt-3 wrap-anywhere">
      <h3 class="font-semibold">{{ message.subject }}</h3>
      <p class="text-sm">{{ message.sender }}</p>
      <time v-if="message.date" :datetime="message.date" class="text-sm">{{ formatMailDate(message.date) }}</time>
      <div v-mail-body="message.body" class="mail-body overflow-x-auto" />
      <template v-if="email && message.replyTo">
        <ReplyComposer v-if="replySource === message.id" :key="email" :match="target(message)" :email="email" :source="message"
          :recipient="message.replyTo" :pending="sending" :blocked="replyBlocked(target(message))" @close="replySource = null"
          @send="(reply) => emit('sendReply', reply)" />
        <Button v-else type="button" variant="outline" :disabled="sending || replyBlocked(target(message))"
          @click="replySource = message.id">Reply to this message</Button>
      </template>
      <p v-else class="text-sm text-muted-foreground">Reply unavailable: could not verify a single recipient for this message.</p>
    </article>
  </section>
</template>
