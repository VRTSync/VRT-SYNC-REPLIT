# SC2b — Staff contract schedule editor

## Scope and compatibility

- Added staff-only contract creation and schedule editing in the existing `/app`
  portal. Kept `/web`, mobile, legacy contract endpoints, dependencies, and the
  physical database schema unchanged.
- Schedule lists all community contracts for staff, including when there is no
  currently selected/current contract. Header edit/PDF actions use the selected
  schedule contract's `canEdit` flag; the community contracts card uses the staff
  role visibility rule.
- The schedule PUT accepts optional contract details. Details, company/legacy
  holder reconciliation, services, windows, and rates share its existing
  transaction and contract lock. Failed validation rolls everything back.
- Live completion date/kind/removal locks apply even without the optional details
  object. History-free removals still delete; undone-history removals still
  archive.
- Copy drafts validate the source community, preserve service order and rates,
  shift calendar years with leap-day clamping, and never submit copied IDs or
  completion marks. The source URL parameter is removed after successful loading.
- PDF uploads use the existing upload/PUT/confirm flow without `communityId`.
  No object ACL, production, deployment, or CSP policy changes were made.
- All new editor selectors are scoped in the requested stylesheet, imported once.
  No packages or browser alert/confirm/prompt calls were added.

## Reference reconciliation

The named existing schema, storage helpers, routes, SC2 date helpers, portal
components, legacy PDF upload reference, and fresh-database scripts were present.
The documentation-path mockup was absent as stated in the assignment. Used the
explicitly approved uploaded `SC2b-contract-editor-mockup_1795985026968.html`;
the written brief took precedence.

The canonical synthetic Ute Creek fixture represents **15 services, 18 counted
windows, 19 total windows, and 14 rates**. Verification used it only in a uniquely
named temporary development community, never in the real Ute Creek community.

## Automated checks

| Check | Result |
| --- | --- |
| `pnpm run typecheck:libs` | Passed |
| `pnpm --filter @workspace/api-server run typecheck` | Passed |
| Focused `src/schedule.test.ts` | 31 passed, 0 failed |
| `pnpm --filter @workspace/api-server test` | 1,870 passed, 0 failed, 0 skipped |
| `scripts/test-fresh-db.sh` | Migrations plus 1,870 API tests passed; disposable database removed |
| `node --test scripts/test-fresh-db.test.mjs` | 14 passed, 0 failed |
| `pnpm --filter @workspace/web-portal run typecheck` | Passed |
| `pnpm --filter @workspace/web-portal run build` | Passed |
| `pnpm --filter @workspace/web-portal run test:server` | 30 passed, 0 failed, 0 skipped |

Eight added API tests cover atomic details/PDF/company updates, rollback when
dates exclude windows, completed-window date/kind locks, locked-window contract
date messages, invalid companies and date ranges, compatible/incompatible legacy
holders, and non-staff denial. Existing removal/archival and concurrent mutation
tests remain passing.

Ten added portal unit tests cover ID/completion-free copying, leap days and the
minimum year shift, exact early-start boundaries, locked date validation and
reducer safeguards, type transitions, order/remove/undo, dollar/cents conversion,
rate validation, unsaved copies, and editor counts.

Both application workflows were restarted successfully after the code batch.
Startup logs showed both services listening without startup errors.

## Development browser verification

One acceptance pass, continued in the same browser tester, exercised:

- Empty-community New contract, focus trapping and Escape; blank creation opens
  the editor and synchronizes the shell's community.
- The 92-day error under Backflow testing and in Check; correction clears it.
- Adding/saving/removing/undoing a service, persisted service reordering, and
  completion-locked rows/type/removal controls.
- Real PDF upload, save, and opening the saved PDF with HTTP 200 and PDF MIME type.
- In-app return to Schedule without a document reload; saved data and all three
  Current/Upcoming/Ended contract statuses.
- New contract defaults and copy counts; copied services/rates remain absent on
  the server until Save. Saved copy has new IDs, correctly shifted windows, zero
  completions, and leaves the source completion intact.
- Simulated server 400/409 saves retain the draft; marked-done conflict offers
  Reload, which restores server state.
- Unsaved in-app navigation Keep editing retains the draft. Browser Back opens
  the in-page decision; Discard navigates to Schedule without saving the draft.
  Native `beforeunload` cancellation retains edits and acceptance reloads saved
  state.
- Phone at 390×844 has no horizontal overflow, Check above Contract, and a visible
  sticky save bar.
- A separate account-manager browser context sees the staff-only denial before
  editor contract requests; crafted PUT returns 403 without changing data.

The tester estimated approximately **160 assertions**, not an audited assertion
count. Console/CSP listeners were not installed throughout that original pass;
the final evidence capture separately checks those signals, rather than claiming
retroactive coverage.

The focused evidence capture installed console/page-error/CSP listeners before
navigation through Schedule, New contract, and the phone editor. It recorded zero
console errors or warnings, zero page errors, and zero CSP violations. An earlier
pre-login attempt exposed an existing login-page password/form warning and an
unauthorized response; these were not emitted by the editor. No CSP policy was
weakened.

## Screenshots

Saved under the ignored `generated-artifacts/sc2b/` directory:

- `01-editor-desktop.png` — 1440×1000 editor.
- `02-editor-phone.png` — 390×844 editor, Check first, sticky save bar.
- `03-leave-dialog.png` — unsaved-change decision.
- `04-schedule-saved.png` — Schedule after persistence.
- `05-new-contract-dialog.png` — New contract dialog.
- `06-editor-phone-check.png` — additional phone Check-panel evidence.

## Cleanup

The real uploaded private PDF was deleted through the existing object deletion
API. Temporary completion photos/completions/windows/rates/services/contracts,
memberships, user sessions, users, community, and company were removed in
foreign-key-safe order. Database checks confirmed no fixture rows remained.
Temporary credential and manifest files were removed. Screenshots contain only
synthetic development data. No production data was written and nothing was
published.
