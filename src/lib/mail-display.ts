import type { ConnectedMailbox } from '@/lib/gmail'

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function mailboxEmail(mailboxes: ConnectedMailbox[] | null, id: string) {
  return mailboxes?.find((mailbox) => mailbox.id === id)?.email
}

export function mailboxName(mailboxes: ConnectedMailbox[] | null, id: string) {
  return mailboxEmail(mailboxes, id) ?? `Mailbox ${id}`
}

export function formatMailDate(date: string) {
  return dateFormat.format(new Date(date))
}

export function reconnectInstructions(email?: string) {
  if (!email) return 'Reconnect required. Select Refresh mailboxes to look up this mailbox before reconnecting.'
  return `Reconnect: select Connect mailbox and choose ${email} in Google. Use your browser’s Back button to return, select Refresh mailboxes, then rerun Search to verify recovery.`
}
