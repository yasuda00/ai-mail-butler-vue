<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import { formatMailDate } from '@/lib/mail-display'
import type { Match, ReadMessage, ReviewedReply } from '@/lib/gmail'

const props = defineProps<{
  match: Match; email: string; source: ReadMessage; recipient: string
  pending: boolean; blocked: boolean
}>()
const emit = defineEmits<{ close: []; send: [ReviewedReply] }>()
const body = ref('')
const reviewed = ref<string | null>(null)
const reviewHeading = ref<HTMLElement | null>(null)
const textInput = ref<HTMLTextAreaElement | null>(null)
const ready = computed(() => Boolean(body.value.trim()) && body.value.length <= 12000)

async function review() {
  if (!ready.value || props.pending || props.blocked) return
  reviewed.value = body.value
  await nextTick()
  reviewHeading.value?.focus()
}

async function edit() {
  reviewed.value = null
  await nextTick()
  textInput.value?.focus()
}

function send() {
  if (reviewed.value === null || props.pending || props.blocked) return
  const text = reviewed.value
  reviewed.value = null
  emit('send', { match: props.match, email: props.email, recipient: props.recipient, body: text })
}
</script>

<template>
  <section aria-labelledby="reply-heading" class="space-y-3 rounded-lg border border-border p-3">
    <h4 id="reply-heading" class="font-semibold">Threaded reply</h4>
    <div v-if="reviewed === null" class="space-y-2">
      <label class="block space-y-1 text-sm font-medium">
        <span>Reply text</span>
        <textarea ref="textInput" v-model="body" :disabled="pending || blocked" maxlength="12000" rows="5" class="block w-full rounded-md border border-input bg-background p-2" />
      </label>
      <Button type="button" :disabled="!ready || pending || blocked" @click="review">Review reply</Button>
    </div>
    <div v-else class="space-y-2">
      <h5 ref="reviewHeading" tabindex="-1" class="font-semibold">Review before sending</h5>
      <p><strong>Sending mailbox:</strong> {{ email }}</p>
      <p><strong>Source message:</strong> {{ source.subject }} · {{ source.sender }}<template v-if="source.date"> · {{ formatMailDate(source.date) }}</template></p>
      <p><strong>Recipient:</strong> <bdi dir="ltr">{{ recipient }}</bdi></p>
      <div>
        <p class="font-semibold">Reply text</p>
        <p data-testid="reviewed-reply-text" class="whitespace-pre-wrap wrap-anywhere">{{ reviewed }}</p>
      </div>
      <p class="text-sm text-muted-foreground">This review is local to Mail Butler. Send reply sends immediately in the original thread; the server determines the recipient from the source message.</p>
      <div class="flex flex-wrap gap-2">
        <Button type="button" :disabled="pending || blocked" @click="send">Send reply</Button>
        <Button type="button" variant="outline" @click="edit">Edit reply</Button>
      </div>
    </div>
    <Button type="button" variant="outline" @click="emit('close')">Close reply</Button>
  </section>
</template>