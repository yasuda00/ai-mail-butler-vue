export type MailPart = {
  mimeType?: string
  filename?: string
  headers?: unknown[]
  body?: { data?: string }
  parts?: MailPart[]
}

export function mailHeader(headers: unknown[] | undefined, name: string) {
  for (const item of Array.isArray(headers) ? headers : []) {
    const entry = item as { name?: unknown; value?: unknown } | null
    if (typeof entry?.name === 'string' && entry.name.toLowerCase() === name && typeof entry.value === 'string') {
      return entry.value.trim()
    }
  }
}

function decode(data: string, contentType: string | undefined): string | null {
  const charset = /;\s*charset\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(contentType ?? '')
  try {
    const bytes = Uint8Array.from(atob(data.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0))
    return new TextDecoder(charset?.[1] ?? charset?.[2] ?? 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

export function mailBody(payload: MailPart | undefined) {
  let html: string | null = null
  let plain: string | null = null
  function visit(part: MailPart | undefined) {
    if (!part || part.filename || /^attachment(?:\s*;|$)/i.test(mailHeader(part.headers, 'content-disposition') ?? '')) return
    if (typeof part.body?.data === 'string') {
      if (part.mimeType === 'text/html' && html === null) html = decode(part.body.data, mailHeader(part.headers, 'content-type'))
      if (part.mimeType === 'text/plain' && plain === null) plain = decode(part.body.data, mailHeader(part.headers, 'content-type'))
    }
    if (part.mimeType?.startsWith('multipart/') && Array.isArray(part.parts)) {
      for (const child of part.parts) visit(child)
    }
  }
  visit(payload)
  return { html, plain }
}
