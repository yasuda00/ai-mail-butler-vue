# Live read-only browser verification (#8)

**Live read-only checklist: passed.** The tester explicitly approved the dedicated test database, allowlisted Sign-in Identity A, dedicated Gmail test mailboxes A and B, and the read-only run. Tested Vue `60a13ae` through the local Vue proxy with backend baseline `faa7334`.

| Check | Result | Evidence |
| --- | --- | --- |
| Sign-in and separate read-only consent | Pass | Sign-in initiation requested identity-only access and used the Vue callback. The tester confirmed sign-in as A and both read-only mailbox callbacks on the Vue origin. Vue showed both Connected Mailboxes and Sign-in Identity A. |
| All-mailbox and B-only search | Pass | Using the shared synthetic subject marker seeded in Gmail, Vue showed matches attributed to A and B in All mailboxes, and only B-attributed matches with B selected. |
| Missing-marker search | Pass | Vue showed `No matches` with coverage entries for both mailboxes, not an incomplete-coverage warning. A live provider failure was not induced; incomplete coverage is exercised by the fixture suite. |
| Message and thread reader | Pass | A matching message and its thread opened from A in Vue. |
| Disconnect A | Pass | The tester reported `Not found` when retrying the prior A message read and confirmed B remained searchable. |
| Disconnect B and sign out | Pass | The tester confirmed disconnect and sign-out, then reported `Unauthorized` from `/api/me` in the same browser. |

The two rejection checks record the tester-reported response labels, not independently observed HTTP status codes. No Gmail writes, model calls, hosted migrations, or deployment were performed. Vue typecheck, build, and all 80 credential-free Playwright tests passed separately.
