<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from 'vue'
import Button from '@/components/ui/button/Button.vue'
import { formatMailDate, mailboxEmail, mailboxName, reconnectInstructions } from '@/lib/mail-display'
import { GmailRequestError, readDisplayHeaders, searchGmail, type ConnectedMailbox, type DisplayHeaders, type Match, type SearchFilters, type SearchResult } from '@/lib/gmail'

const props = defineProps<{ scope: string | null; mailboxes: ConnectedMailbox[] | null }>()
const emit = defineEmits<{ sessionExpired: []; openMessage: [Match]; searchStarted: [] }>()
const fields = reactive({ subject: '', sender: '', keyword: '', after: '', before: '' })
const error = ref('')
const pending = ref(false)
const result = ref<SearchResult | null>(null)
type SearchRow = Match & ({ headers: DisplayHeaders } | { headers: null; reconnect: boolean })
const rows = ref<SearchRow[]>([])
const loadingHeaders = ref(false)
const headerBatchSize = 10

let active: AbortController | undefined

function reset() {
  active?.abort()
  active = undefined
  pending.value = false
  error.value = ''
  result.value = null
  rows.value = []
  loadingHeaders.value = false
}

watch(() => props.scope, reset, { flush: 'sync' })
watch(() => props.mailboxes, (current, previous) => {
  if (props.scope !== null || !previous || !current) return
  const remainingIds = new Set(current.map(({ id }) => id))
  const removedIds = new Set(previous.map(({ id }) => id).filter((id) => !remainingIds.has(id)))
  if (!removedIds.size) return

  if (!result.value) {
    // A pending All mailboxes search can still return data for a removed mailbox.
    reset()
    return
  }
  const keep = ({ mailboxId }: { mailboxId: string }) => !removedIds.has(mailboxId)
  const { matches, mailboxes, mailboxLimitReached } = result.value
  const remainingMatches = matches.filter(keep)
  const coverage = mailboxes.filter(keep)
  result.value = {
    ...result.value,
    matches: remainingMatches,
    mailboxes: coverage,
    status: !remainingMatches.length && !mailboxLimitReached && coverage.every(({ status }) => status === 'no-match')
      ? 'no-match' : result.value.status,
  }
  rows.value = rows.value.filter(keep)
}, { flush: 'sync' })
onBeforeUnmount(reset)

const nameFor = (id: string) => mailboxName(props.mailboxes, id)
const reconnectFor = (id: string) => reconnectInstructions(mailboxEmail(props.mailboxes, id))

async function showMore() {
  const request = active
  if (!request || !result.value || loadingHeaders.value) return
  const offset = rows.value.length
  const batch = result.value.matches.slice(offset, offset + headerBatchSize)
  if (!batch.length) return
  loadingHeaders.value = true
  const loaded = await Promise.all(batch.map(async (match): Promise<SearchRow> => {
    try {
      return { ...match, headers: await readDisplayHeaders(match, request.signal) }
    } catch (failure) {
      if (active === request && failure instanceof GmailRequestError && failure.sessionExpired) emit('sessionExpired')
      return { ...match, headers: null, reconnect: failure instanceof GmailRequestError && failure.reconnect }
    }
  }))
  if (active !== request || !result.value) return
  // Disconnect can prune the result while this batch is loading.
  const remaining = new Set(result.value.matches)
  rows.value.push(...loaded.filter((_, index) => remaining.has(batch[index]!)))
  loadingHeaders.value = false
}

async function search() {
  if (!props.mailboxes) return
  emit('searchStarted')
  reset()
  const filters: SearchFilters = Object.fromEntries(Object.entries(fields)
    .map(([name, value]) => [name, value.trim()]).filter(([, value]) => value))
  if (!Object.keys(filters).length) {
    error.value = 'Enter at least one search filter.'
    return
  }
  if (filters.after && filters.before && filters.after >= filters.before) {
    error.value = 'The After date must be earlier than the Before date.'
    return
  }
  const request = new AbortController()
  active = request
  pending.value = true
  try {
    const found = await searchGmail(filters, props.scope, request.signal)
    if (active === request) {
      result.value = found
      void showMore()
    }
  } catch (failure) {
    if (active !== request) return
    if (failure instanceof GmailRequestError && failure.sessionExpired) emit('sessionExpired')
    else if (failure instanceof GmailRequestError && failure.status === 400) error.value = 'Some search filters are invalid. Check the dates and remove quotation marks or backslashes.'
    else error.value = 'Could not search Gmail. Try again.'
  } finally {
    if (active === request) pending.value = false
  }
}
</script>

<template>
  <section aria-labelledby="search-heading" class="min-w-0 space-y-4 rounded-lg border border-border p-4">
    <h2 id="search-heading" class="text-lg font-semibold">Search Gmail</h2>
    <form class="space-y-3" @submit.prevent="search">
      <div class="grid gap-3 sm:grid-cols-2">
        <label v-for="field in (['subject', 'sender'] as const)" :key="field" class="space-y-1 text-sm font-medium">
          <span class="capitalize">{{ field === 'subject' ? 'Subject' : 'Sender' }}</span>
          <input v-model="fields[field]" type="text" maxlength="200" class="block w-full rounded-md border border-border p-2" />
        </label>
      </div>
      <details class="space-y-2">
        <summary class="cursor-pointer text-sm font-medium">More filters</summary>
        <label class="block space-y-1 text-sm font-medium">
          <span>Keyword</span>
          <input v-model="fields.keyword" type="text" maxlength="200" class="block w-full rounded-md border border-border p-2" />
        </label>
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-sm font-medium">
            <span>After</span>
            <input v-model="fields.after" type="date" class="block w-full rounded-md border border-border p-2" />
          </label>
          <label class="space-y-1 text-sm font-medium">
            <span>Before</span>
            <input v-model="fields.before" type="date" class="block w-full rounded-md border border-border p-2" />
          </label>
        </div>
      </details>
      <Button type="submit" :disabled="pending || !mailboxes">Search</Button>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-if="pending" role="status">Searching Gmail…</p>
    <div v-if="result" class="space-y-2" role="status">
      <h3 class="font-medium">Search coverage</h3>
      <ul v-if="result.mailboxes.length" aria-label="Search coverage" class="space-y-1 text-sm wrap-anywhere">
        <li v-for="box in result.mailboxes" :key="box.mailboxId">
          <strong>{{ nameFor(box.mailboxId) }}:</strong>
          <span v-if="box.status === 'complete'"> Searched</span>
          <span v-else-if="box.status === 'no-match'"> Searched, no results</span>
          <span v-else-if="box.status === 'capped'"> Result limit reached; more matches may exist.</span>
          <span v-else-if="box.status === 'failed'"> Search failed.</span>
          <span v-else-if="box.status === 'reconnect'"> {{ reconnectFor(box.mailboxId) }}</span>
        </li>
      </ul>
      <p v-if="result.mailboxLimitReached">Mailbox limit reached; some mailboxes were not searched.</p>
      <p v-if="!result.matches.length">
        {{ result.status === 'no-match' && !result.mailboxLimitReached && result.mailboxes.every(({ status }) => status === 'no-match')
          ? 'No matches' : 'No matches returned. Search coverage is incomplete.' }}
      </p>
    </div>
    <ul v-if="rows.length" aria-label="Search matches" class="space-y-2">
      <li v-for="row in rows" :key="JSON.stringify([row.mailboxId, row.messageId])" class="space-y-1 rounded-md border border-border p-3 wrap-anywhere">
        <p class="text-sm text-muted-foreground">{{ nameFor(row.mailboxId) }}</p>
        <template v-if="row.headers">
          <p class="font-medium">{{ row.headers.subject }}</p>
          <p class="text-sm">{{ row.headers.sender }}</p>
          <time v-if="row.headers.date" :datetime="row.headers.date" class="text-sm">{{ formatMailDate(row.headers.date) }}</time>
          <p v-else class="text-sm">Unknown date</p>
        </template>
        <p v-else>Could not load message headers.{{ row.reconnect ? ` ${reconnectFor(row.mailboxId)}` : '' }}</p>
        <Button type="button" :aria-label="row.headers ? `Open message: ${row.headers.subject} in ${nameFor(row.mailboxId)}` : `Open message in ${nameFor(row.mailboxId)}`" @click="emit('openMessage', row)">Open message</Button>
      </li>
    </ul>
    <p v-if="loadingHeaders" role="status">Loading message headers…</p>
    <Button v-if="result && rows.length < result.matches.length && (rows.length || !loadingHeaders)" type="button" :disabled="loadingHeaders" @click="showMore">Show more</Button>
  </section>
</template>
