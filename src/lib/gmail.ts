import { mailBody, mailHeader, type MailPart } from '@/lib/mail-payload'

export type ConnectedMailbox = { id: string; email: string }
export type DraftFields = { to: string; subject: string; body: string }
export type SearchFilters = Partial<Record<'subject' | 'sender' | 'keyword' | 'after' | 'before', string>>
export type Match = { mailboxId: string; messageId: string; threadId: string }
export type DisplayHeaders = { subject: string; sender: string; date: string | null }
export type ReadMessage = DisplayHeaders & { id: string; body: ReturnType<typeof mailBody> }
export type CoverageStatus = 'complete' | 'no-match' | 'capped' | 'failed' | 'reconnect'
export type SearchResult = {
  status: Exclude<CoverageStatus, 'reconnect'> | 'partial'
  matches: Match[]
  mailboxes: { mailboxId: string; status: CoverageStatus }[]
  mailboxLimitReached?: true
}

export class GmailRequestError extends Error {
  constructor(readonly status: number, private readonly reason: unknown) {
    super('Gmail request failed')
  }

  get reconnect() {
    return this.status === 401 && this.reason === 'Mailbox requires reconnection'
  }

  get permissionRequired() {
    return this.status === 403 && this.reason === 'Mailbox permission required'
  }

  get sessionExpired() {
    return this.status === 401 && !this.reconnect
  }
}

async function gmailJson(path: string, init: RequestInit) {
  const response = await fetch(`/api/gmail${path}`, { ...init, cache: 'no-store' })
  if (!response.ok) {
    const body = [401, 403].includes(response.status) ? await response.json().catch(() => null) : null
    throw new GmailRequestError(response.status, body?.error)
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

export async function saveGmailDraft(mailboxId: string, draft: DraftFields, signal: AbortSignal) {
  const result = await gmailJson(`/mailboxes/${encodeURIComponent(mailboxId)}/drafts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(draft),
    signal,
  })
  const validId = (id: unknown) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id)
  if (result?.operation !== 'draft' || result.mailboxId !== mailboxId || !validId(result.draftId) || !validId(result.messageId)) {
    throw new Error('Invalid Gmail draft response')
  }
}

export async function draftConsentUrl(mailboxId: string, signal: AbortSignal) {
  const response = await fetch(`/api/mailboxes/${encodeURIComponent(mailboxId)}/upgrade?action=draft`, {
    method: 'POST', cache: 'no-store', signal,
  })
  if (!response.ok) throw new GmailRequestError(response.status, null)
  const { url } = await response.json()
  return mailboxConsentUrl(url)
}

export function mailboxConsentUrl(url: unknown) {
  if (typeof url !== 'string') throw new Error('Missing mailbox consent URL')
  const destination = new URL(url)
  if (destination.origin !== 'https://accounts.google.com' || destination.pathname !== '/o/oauth2/v2/auth') {
    throw new Error('Unexpected mailbox consent destination')
  }
  return destination.href
}

export async function readDisplayHeaders(match: Match, signal: AbortSignal): Promise<DisplayHeaders> {
  return displayHeaders(await fetchMessage(match, signal))
}

type GmailMessage = { id: string; threadId?: string; internalDate?: string; payload?: MailPart }

function readPath(mailboxId: string, kind: 'messages' | 'threads', id: string) {
  return `/mailboxes/${encodeURIComponent(mailboxId)}/${kind}/${encodeURIComponent(id)}`
}

async function fetchMessage(match: Match, signal: AbortSignal): Promise<GmailMessage> {
  const result = await gmailJson(readPath(match.mailboxId, 'messages', match.messageId), { signal })
  const message = result?.message
  if (result?.mailboxId !== match.mailboxId || message?.id !== match.messageId) throw new Error('Invalid Gmail message response')
  return message
}

function readerMessage(message: GmailMessage): ReadMessage {
  return { id: message.id, ...displayHeaders(message), body: mailBody(message.payload) }
}

export async function readMessage(match: Match, signal: AbortSignal): Promise<ReadMessage> {
  const message = await fetchMessage(match, signal)
  if (message.threadId !== match.threadId) throw new Error('Invalid Gmail message thread')
  return readerMessage(message)
}

export async function readThread(match: Match, signal: AbortSignal): Promise<ReadMessage[]> {
  const result = await gmailJson(readPath(match.mailboxId, 'threads', match.threadId), { signal })
  const thread = result?.thread
  if (result?.mailboxId !== match.mailboxId || thread?.id !== match.threadId ||
      !Array.isArray(thread.messages) || !thread.messages.length ||
      thread.messages.some((message: GmailMessage | null) => typeof message?.id !== 'string' || message.threadId !== match.threadId)) {
    throw new Error('Invalid Gmail thread response')
  }
  return thread.messages.map(readerMessage)
}

function displayHeaders(message: GmailMessage): DisplayHeaders {
  const header = (name: string) => mailHeader(message.payload?.headers, name)
  const timestamp = typeof message.internalDate === 'string' && /^\d+$/.test(message.internalDate)
    ? Number(message.internalDate) : Date.parse(header('date') ?? '')
  const date = new Date(timestamp)
  return {
    subject: header('subject') || '(No subject)',
    sender: header('from') || 'Unknown sender',
    date: Number.isNaN(date.getTime()) ? null : date.toISOString(),
  }
}
