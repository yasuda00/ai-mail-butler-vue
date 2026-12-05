# Live direct Gmail action verification (#12)

**Status: passed (tester-reported).** The tester confirmed all three live Gmail checks on the approved test setup for [#12](https://github.com/yasuda00/ai-mail-butler-vue/issues/12). The agent did not perform or independently observe the Gmail writes. Credential-free browser tests are separate from this evidence.

## Before the run

1. Get explicit approval for this live write run, the dedicated test database, the exact allowlisted Sign-in Identity and dedicated Gmail mailboxes, the intended recipients, the fresh reply source, and the separate disposable Trash target. The tester confirms these privately; use aliases in shared notes.
2. Start the real backend on port `3000` using the approved, already-migrated test database. Follow the [backend setup](https://github.com/yasuda00/ai-mail-butler-backend/blob/faa7334f863fe8b25b7683b460dbe97eba2a8bae/README.md) and the [Vue callback settings](../../README.md#local-backend-and-google-callback-settings). Stop if the database is not ready; do not migrate or deploy as part of this run. With the simulated test servers stopped, run `npm run dev` in Vue and open `http://localhost:5173`. Check `/health` through Vue to confirm the proxy reaches the real backend; this is not proof of OAuth or Gmail access.
3. In Gmail, use unique, non-sensitive subjects to distinguish the standalone draft, fresh reply conversation, and unrelated Trash conversation. Use existing approved test messages or get separate approval to seed them. Prefer a Trash target in a conversation with a second message that must remain. Verify the baseline in Gmail before any Vue write: no matching draft or sent mail for the draft marker, no existing reply to the fresh source, and the Trash target and any siblings outside Trash.
4. The tester signs in and connects the approved mailboxes in Vue. Only the tester completes Google consent, reviews the targets and text, and clicks the write buttons. If Vue explicitly rejects a submission because it needs more permission, verify the named mailbox before granting the requested permission. Use Back from the consent result and **Refresh mailboxes**. Verify the action did not happen during consent, then reopen, review, and submit explicitly. If any write outcome is uncertain, stop the run and check Gmail; do not retry. No model calls are needed.

## Perform one action at a time

1. **Draft:** In Vue, select **New draft**, choose the approved Connected Mailbox, and check the approved recipient, unique subject, and body. Click **Save draft** once. In that mailbox's Gmail, check that exactly one standalone draft matches the reviewed fields, and search Sent for the unique subject to confirm there was no matching send. Leave the draft unsent; do not click Send in Gmail.
2. **Reply:** In Vue, find and open the fresh source in the approved Connected Mailbox. Select **Reply to this message**, enter the agreed text, and select **Review reply**. Verify the mailbox, source, exact text, and the single approved recipient before clicking **Send reply** once. In Gmail, verify the sender's original conversation contains exactly one new sent reply and no separate matching sent conversation exists. Check on the recipient side that the reply arrived in the original conversation, not as a new conversation. Expand conversation messages to count individual replies, not conversation rows.
3. **Trash:** Before clicking, privately note the individual messages already in the approved mailbox’s Gmail Trash. In Vue, open the unrelated conversation and locate the exact approved disposable message, not a sibling or any message in the reply conversation. Select **Move this message to Trash**, check the Connected Mailbox and source in the confirmation, then click **Move to Trash** once. Compare Gmail Trash before and after at the message level: only the approved target should have been added. Confirm any siblings are still outside Trash and that the reply conversation and its reply remain untouched. Do not permanently delete anything.

## Record sanitized results

The tester confirmed the results below in Gmail. The running Vue and backend revisions were not independently verified; account and message details are omitted.

| Action | Result | Tester-reported Gmail observation |
| --- | --- | --- |
| Save draft | Pass | Exactly one standalone draft was saved; there was no matching message in Sent. |
| Send reply | Pass | The approved recipient received exactly one reply in the original conversation. |
| Move message to Trash | Pass | Only the approved message moved to Trash; the reply conversation was untouched. |
