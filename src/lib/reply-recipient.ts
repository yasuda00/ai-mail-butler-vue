// Keep this fail-closed subset aligned with prepareWrite in backend faa7334.
// The direct endpoint re-reads metadata and still owns the actual recipient.
export function replyRecipient(email: string, headers: unknown, labels: unknown): string | null {
  if (!Array.isArray(headers) || (labels !== undefined &&
      (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string')))) return null

  const fields = new Map<string, string>()
  for (const entry of headers) {
    if (typeof entry?.name !== 'string') return null
    const name = entry.name.toLowerCase()
    if (!['from', 'reply-to', 'to', 'cc', 'bcc', 'subject', 'message-id', 'references'].includes(name)) continue
    if (fields.has(name) || typeof entry.value !== 'string') return null
    fields.set(name, entry.value)
  }

  const own = address(email)?.toLowerCase()
  const from = address(fields.get('from'))?.toLowerCase()
  if (!own || !from || (Array.isArray(labels) && labels.includes('SENT') && from !== own)) return null
  if (from === own && (fields.has('cc') || fields.has('bcc'))) return null
  const recipient = address(from === own ? fields.get('to') : fields.get('reply-to') ?? fields.get('from'))
  if (!recipient || recipient.toLowerCase() === own) return null

  const subject = fields.get('subject')
  if (subject && !safeHeader(subject)) return null
  if (!/^<[^<>\s]+>$/.test(safeHeader(fields.get('message-id')) ?? '')) return null
  const refs = fields.get('references')
  if (refs !== undefined && !/^<[^<>\s]+>(\s+<[^<>\s]+>)*$/.test(safeHeader(refs.replace(/\r\n[ \t]+/g, ' ')) ?? '')) return null
  return recipient
}

function safeHeader(value: string | undefined) {
  return value?.trim() && value.length <= 2000 && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null
}

function address(value: string | undefined) {
  const text = safeHeader(value)
  if (!text || text.includes('<') !== text.endsWith('>')) return null
  return /^(?:[^<>,;"()]+\s*<)?([A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?)(?:>)?$/.exec(text)?.[1] ?? null
}
