
const allowed = new Set(['p', 'div', 'span', 'br', 'strong', 'b', 'em', 'i', 'u', 'blockquote', 'pre', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'hr'])
const discard = new Set(['script', 'style', 'img', 'iframe', 'object', 'embed', 'svg', 'math', 'form', 'input', 'button', 'video', 'audio', 'picture', 'source', 'link', 'meta', 'base', 'template'])

function copySafe(source: Node, destination: Node) {
  if (source.nodeType === Node.TEXT_NODE) {
    destination.appendChild(document.createTextNode(source.textContent ?? ''))
    return
  }
  if (source.nodeType !== Node.ELEMENT_NODE) return
  const element = source as Element
  const tag = element.localName.toLowerCase()
  if (element.namespaceURI !== 'http://www.w3.org/1999/xhtml' || discard.has(tag)) return
  let target: Node = destination
  if (tag === 'a') {
    const href = element.getAttribute('href')
    let url: URL | undefined
    try { if (href) url = new URL(href) } catch { /* invalid or relative URL */ }
    if (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
      const link = document.createElement('a')
      link.href = url.href
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.className = 'underline'
      target = destination.appendChild(link)
      const label = document.createElement('span')
      label.textContent = ` (${url.href})`
      destination.appendChild(label)
    }
  } else if (allowed.has(tag)) {
    const safe = document.createElement(tag)
    if (tag === 'th' || tag === 'td') {
      for (const [name, min, max] of [['colspan', 1, 1000], ['rowspan', 0, 65534]] as const) {
        const value = element.getAttribute(name)?.trim()
        if (value && /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max) safe.setAttribute(name, value)
      }
    }
    target = destination.appendChild(safe)
  }
  for (const child of element.childNodes) copySafe(child, target)
}

export function renderMailBody(container: HTMLElement, html: string | null, plain: string | null) {
  const safe = document.createDocumentFragment()
  if (html) {
    // Template contents are inert: resource elements never enter the live DOM.
    const template = document.createElement('template')
    template.innerHTML = html
    for (const child of template.content.childNodes) copySafe(child, safe)
  }
  if (!safe.textContent?.trim() && plain) {
    safe.replaceChildren()
    const text = document.createElement('pre')
    text.className = 'whitespace-pre-wrap wrap-anywhere font-sans'
    text.textContent = plain
    safe.appendChild(text)
  }
  if (!safe.textContent?.trim()) safe.replaceChildren(document.createTextNode('No readable message body.'))
  container.replaceChildren(safe)
}
