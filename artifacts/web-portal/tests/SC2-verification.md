# SC2 — Schedule and photo safeguards

## Scope

- Added `/app/schedule` to the existing React app for its six allowed roles.
- Implemented Year, Month and Contract sheet views, community/contract selection,
  API-owned summaries and permissions, service details, completion/undo, and
  sequential completion-photo uploads with retained per-file retry identities.
- Kept `/web`, mobile, the existing shell top bar, dependencies, database schema
  and production environment variables unchanged. No publishing or production fixture writes.
- With explicit user approval, added `/objects` to the API artifact's route
  mappings so completion-photo URLs reach the existing protected handler.
- With separate explicit user approval, allowed exactly
  `https://storage.googleapis.com` in `connect-src` for `/app` documents.
  This is required for direct signed PUTs even when Schedule is reached from
  Dashboard within the same single-page document. `/web` retains its original
  CSP; no script, authentication, ACL or other CSP directive was loosened.
- SC2b contract editing and the excluded mockup actions are not included.

## Automated verification

| Check | Actual result |
| --- | --- |
| `pnpm --filter @workspace/web-portal run typecheck` | Passed |
| `pnpm --filter @workspace/web-portal run build` | Passed |
| `pnpm --filter @workspace/web-portal run test:server` after build | 20 passed, 0 failed, 0 skipped |
| `TZ=UTC pnpm --filter @workspace/api-server test` | 1,862 passed, 0 failed, 0 skipped |
| `node --test scripts/test-fresh-db.test.mjs` | 14 passed, 0 failed, 0 skipped |
| `scripts/test-fresh-db.sh`, parent `TZ=Pacific/Honolulu`, `PRIVATE_OBJECT_DIR` absent | Migrations and all 1,862 API tests passed; isolated database removed |

The fresh runner was given the development server's connection through its
explicit `FRESH_DB_ADMIN_URL` input without printing credentials. Both the
created and removed database names matched. The runner continues to reject
production mode, strip alternative credentials, redact child output, and
clean up only the disposable database it created.

New API regressions prove that attaching after undo returns
`409 "This done mark was undone; photos can't be added."`, including a replay
of an existing idempotency key and an invalid upload URL. No extra photo row
or storage claim is made. A photo-free undone completion stays photo-free.
Archived windows and services return 404 before URL validation, claims or
inserts.

New web tests cover UTC formatting/arithmetic across time zones, DST and leap
days; Sunday-first grids; clamped year positions; query preservation;
API-state filtering; structured completion-conflict payloads; sequential
upload/attachment; stable retry keys; failed PUTs; and terminal attachment
refusals. Two header regressions verify the exact app-only connection exception,
byte-for-byte preservation of every other directive and the legacy policy,
and explicit refusal to replace an unexpected policy. Existing navigation assertions were updated only for the requested
Schedule placement and removal of the app-only legacy crew link.

## Interface reconciliation

- All named merged interfaces and the SC1 fixture were present.
- The documentation-path mockup was absent, as noted in the assignment.
  The uploaded `attached_assets/SC-schedule-mockup_1795798979876.html` was used.
- `summary.nextWindow` contains a service name and start date, not an id.
  The page locates the counted service's upcoming window by those two
  API-supplied values; no API contract was changed.
- The fixture has 15 services and 18 counted windows. Some repeating/as-needed
  services have no window; their Year rows retain their labels without
  inventing seasonal dates or bands.
- Undo returns a window rather than a complete schedule; the client refreshes
  the original community schedule and completion photo queries.
- Browser verification exposed an existing artifact-route mismatch: `/objects`
  was falling through to the mobile app and returning HTML. The user approved
  the narrowly scoped mapping fix. An unauthenticated development probe now
  receives the API's 401 JSON response instead of 200 HTML; authentication
  and object ACLs were not changed.
- Browser uploads initially exposed the existing portal's self-only
  `connect-src` policy, which prevented the required signed PUT. The user
  separately approved the exact host allowance scoped to `/app` documents.
  This approved exception supersedes the brief's original no-CSP-change rule;
  it does not change `/web` or allow wildcard connection hosts or scripts.

## Development browser evidence

The canonical Ute Creek schedule fixture was saved through
`PUT /api/contracts/:id/schedule` in a uniquely named development community,
with a separate development-only contractor company and six role accounts.
No named live community or production account was used.

One authenticated browser acceptance pass was run, with a focused continuation
of the blocked upload path after the approved policy fix (same tester, not a
new full pass).

Verified in the browser:

- Staff and crew desktop Year, Month and Contract sheet screenshots, using the
  canonical 15-service / 18-counted-window fixture. Server summaries and
  `today` drive the display.
- All six real role accounts; Schedule placement; crew rates absent; manager,
  PM and HOA rates present; no PM/HOA mutation controls; board read-only text.
- Successful crew completion moved to a Year pin, Month completion day and
  sheet state without a reload. Early date validation and readable server 400
  errors kept the modal open. Notes, file removal and the ten-photo cap worked.
- A competing staff completion produced the exact author/date 409 notice and
  refreshed the schedule; crew saw no Undo for that staff completion.
- A real browser signed-upload/PUT succeeded, then an intentionally injected
  attachment 500 left the done mark intact and displayed the exact
  partial-failure notice. Reopening the drawer retained the file. Retry reused
  the original file idempotency key, uploaded/attached successfully, loaded the
  thumbnail and linked to the full protected image.
- The same upload worked after navigating from Dashboard to Schedule within
  the single-page app. No CSP violations occurred after the approved fix.
  The only console error in the final upload journey was the intentionally
  injected HTTP 500; no application JavaScript errors were reported.
- Undo/Keep confirmation, real undo, refreshed counts and window state, and
  removal of the completion pin. Escape also closed the drawer when focus was
  on BODY after a mutation removed its focused button. Removing an excess file
  cleared the photo-cap validation message.
- Month/category query parameters survived reload. Summary state filtering,
  Clear filter and Next window opened the expected service.
- At 390 × 844 the sheet was the default, Year was hidden, and both page
  `scrollWidth` and `clientWidth` were 390.
- Dashboard, legacy Contracts and protected object handling were smoke-checked.

Browser coverage limits: on-request presentation and multi-contract/archived
states were checked in implementation/API coverage rather than a dedicated
browser fixture. The no-contract response was confirmed through the API; its
rendered state was not separately exercised. This was not an exhaustive
regression of every unchanged legacy page.

Development fixture cleanup completed: six accounts, two communities, their
memberships/contracts/history and sessions, and the isolated contractor company
were removed. A verification query found zero remaining scoped users,
communities, contracts, companies or sessions. Two claimed photo objects and
the one unclaimed object from the injected attachment failure were removed.
The temporary fixture login manifest was also deleted.

### Requested screenshots

All paths below are relative to `generated-artifacts/sc2/screenshots/` and are
embedded in the delivered self-contained report:

| Role / viewport | Year | Month | Contract sheet |
| --- | --- | --- | --- |
| Staff, desktop | `01-staff-desktop-1440-year.png` | `02-staff-desktop-1440-month.png` | `03-staff-desktop-1440-contract-sheet.png` |
| Crew, desktop | `04-crew-desktop-1440-year.png` | `05-crew-desktop-1440-month.png` | `06-crew-desktop-1440-contract-sheet.png` |
| Crew, 390 px phone | Year tab hidden | — | `10-crew-phone-390-contract-sheet.png` |

Additional evidence: `00-mockup-reference-desktop.png`,
`07-crew-markdone-early-date-server-400.png`,
`08-crew-desktop-1440-month-after-done-nov20.png`,
`09-crew-desktop-1440-contract-sheet-after-done-nov20.png`,
`11-crew-desktop-1440-month-irrigation-refresh.png`,
`12-crew-partial-failure-toast.png`,
`13-crew-retry-success-thumbnail.png`, and
`14-crew-after-undo-sheet.png`.

## Evidence files

Detailed command output and browser screenshots are under ignored
`generated-artifacts/sc2/`. Large screenshots and test logs are intentionally
excluded from Git and deployment. The delivered self-contained evidence
report embeds the selected screenshots.
