import { onBeforeUnmount, onMounted, ref } from 'vue'
import { GmailRequestError, mailboxUpgradeUrl, trashGmailMessage, type ConnectedMailbox, type Match } from '@/lib/gmail'
import { reconnectInstructions } from '@/lib/mail-display'

export type TrashTarget = { match: Match; email: string; subject: string }

function messageKey({ mailboxId, messageId }: Match) {
  return JSON.stringify([mailboxId, messageId])
}

// Keep writes and their outcomes in the workspace, not the remountable reader.
export function useMessageTrash(signal: AbortSignal, isCurrent: (target: TrashTarget) => boolean, sessionExpired: () => void) {
  const pending = ref(false)
  const notice = ref<{ text: string; error?: true; mailbox?: ConnectedMailbox } | null>(null)
  const permission = ref<ConnectedMailbox | null>(null)
  const openingConsent = ref(false)
  const navigating = ref(false)
  const blocked = ref(new Set<string>())
  let pendingMailbox: ConnectedMailbox | null = null
  const isBlocked = (match: Match) => pending.value || openingConsent.value || blocked.value.has(messageKey(match))

  async function move(target: TrashTarget) {
    const { match, email, subject } = target
    if (signal.aborted || isBlocked(match) || !isCurrent(target)) return
    pending.value = true
    pendingMailbox = { id: match.mailboxId, email }
    permission.value = null
    notice.value = null
    try {
      await trashGmailMessage(match, signal)
      if (signal.aborted) return
      if (pendingMailbox) {
        blocked.value.add(messageKey(match))
        notice.value = { text: `Moved to Trash in ${email}: ${subject} (message ID: ${match.messageId}).`, mailbox: pendingMailbox }
      } else {
        notice.value = { text: 'Gmail confirmed the message moved to Trash.' }
      }
    } catch (failure) {
      if (signal.aborted) return
      if (failure instanceof GmailRequestError && failure.sessionExpired) return sessionExpired()
      if (!pendingMailbox) return
      if (failure instanceof GmailRequestError) {
        if (failure.permissionRequired) {
          permission.value = pendingMailbox
          return
        }
        if (failure.reconnect || failure.status === 404 || failure.status === 400) {
          const text = failure.reconnect ? `Could not move the message to Trash. ${reconnectInstructions(email)}`
            : failure.status === 404 ? 'The source message or Connected Mailbox is no longer available.'
            : 'Gmail rejected the request to move this message to Trash.'
          notice.value = { text, error: true, mailbox: pendingMailbox }
          return
        }
      }
      blocked.value.add(messageKey(match))
      notice.value = {
        text: `Could not confirm the move. Check Gmail Trash in ${email} before trying again. This message cannot be submitted again from the current workspace.`,
        error: true, mailbox: pendingMailbox,
      }
    } finally {
      pending.value = false
      pendingMailbox = null
    }
  }

  function resetConsent() {
    openingConsent.value = false
    navigating.value = false
  }

  async function upgrade() {
    const box = permission.value
    if (!box || signal.aborted || pending.value || openingConsent.value) return
    openingConsent.value = true
    notice.value = null
    try {
      const url = await mailboxUpgradeUrl(box.id, 'trash', signal)
      if (!signal.aborted && permission.value === box) {
        window.location.assign(url)
        navigating.value = true
        return
      }
    } catch (failure) {
      if (!signal.aborted && failure instanceof GmailRequestError && failure.sessionExpired) sessionExpired()
      else if (!signal.aborted && permission.value === box) {
        notice.value = { text: 'Could not open Google Trash consent. Try again.', error: true, mailbox: box }
      }
    }
    resetConsent()
  }

  function returnFromConsent(event: PageTransitionEvent) {
    if (!event.persisted || !navigating.value) return
    permission.value = null
    resetConsent()
  }

  function updateMailboxes(mailboxes: ConnectedMailbox[]) {
    const hasMailbox = (box: ConnectedMailbox) => mailboxes.some(({ id, email }) => id === box.id && email === box.email)
    if (notice.value?.mailbox && !hasMailbox(notice.value.mailbox)) notice.value = null
    if (pendingMailbox && !hasMailbox(pendingMailbox)) {
      pendingMailbox = null
      notice.value = { text: 'A move to Trash was pending when its Connected Mailbox became unavailable. Check Gmail Trash for the outcome.', error: true }
    }
    if (permission.value && !hasMailbox(permission.value)) {
      permission.value = null
      if (navigating.value) resetConsent()
    }
  }

  onMounted(() => window.addEventListener('pageshow', returnFromConsent))
  onBeforeUnmount(() => window.removeEventListener('pageshow', returnFromConsent))

  return { pending, notice, permission, openingConsent, navigating, isBlocked, move, upgrade, resetConsent, updateMailboxes }
}
