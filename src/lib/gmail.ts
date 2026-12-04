export type ConnectedMailbox = { id: string; email: string }
export type SearchFilters = Partial<Record<'subject' | 'sender' | 'keyword' | 'after' | 'before', string>>
export type Match = { mailboxId: string; messageId: string; threadId: string }
export type DisplayHeaders = { subject: string; sender: string; date: string | null }
export type CoverageStatus = 'complete' | 'no-match' | 'capped' | 'failed' | 'reconnect'
export type SearchResult = {
  status: Exclude<CoverageStatus, 'reconnect'> | 'partial'
  matches: Match[]
  mailboxes: { mailboxId: string; status: CoverageStatus }[]
  mailboxLimitReached?: true
}

export class GmailRequestError extends Error {
  constructor(readonly status: number, readonly reconnect: boolean) {
    super('Gmail request failed')
  }

  get sessionExpired() {
    return this.status === 401 && !this.reconnect
  }
}

async function gmailJson(path: string, init: RequestInit) {
  const response = await fetch(`/api/gmail${path}`, { ...init, cache: 'no-store' })
  if (!response.ok) {
    const body = response.status === 401 ? await response.json().catch(() => null) : null
    throw new GmailRequestError(response.status, body?.error === 'Mailbox requires reconnection')
  }
  return response.json()
}

export async function searchGmail(filters: SearchFilters, scope: string | null, signal: AbortSignal): Promise<SearchResult> {
  const result = await gmailJson('/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ filters, ...(scope === null ? {} : { mailboxIds: [scope] }) }),
    signal,
  })
  if (!['complete', 'no-match', 'capped', 'failed', 'partial'].includes(result?.status) ||
      !Array.isArray(result.mailboxes) || !Array.isArray(result.matches)) throw new Error('Invalid Gmail search response')
  return result
}

export async function readDisplayHeaders(match: Match, signal: AbortSignal): Promise<DisplayHeaders> {
  const result = await gmailJson(`/mailboxes/${encodeURIComponent(match.mailboxId)}/messages/${encodeURIComponent(match.messageId)}`, { signal })
  const message = result?.message
  if (result?.mailboxId !== match.mailboxId || message?.id !== match.messageId) throw new Error('Invalid Gmail message response')
  const headers: unknown[] = Array.isArray(message.payload?.headers) ? message.payload.headers : []
  function header(name: string) {
    for (const item of headers) {
      const entry = item as { name?: unknown; value?: unknown } | null
      if (typeof entry?.name === 'string' && entry.name.toLowerCase() === name && typeof entry.value === 'string') {
        return entry.value.trim()
      }
    }
  }
  const timestamp = typeof message.internalDate === 'string' && /^\d+$/.test(message.internalDate)
    ? Number(message.internalDate) : Date.parse(header('date') ?? '')
  const date = new Date(timestamp)
  return {
    subject: header('subject') || '(No subject)',
    sender: header('from') || 'Unknown sender',
    date: Number.isNaN(date.getTime()) ? null : date.toISOString(),
  }
}
