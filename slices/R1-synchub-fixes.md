# R1: SyncHub first fixes

**Files with this slice:** `R1-synchub-fixes.patch` (the finished code) and this file.
**Area:** `artifacts/web-portal`, `artifacts/api-server`, `lib/db` (input rules only). No migration. No phone app changes.
**Reference:** `docs/mockups/synchub/synchub-R1-fixes.html` (add the mockup sent with this slice under that name).

## 1. Objective
Fix the problems from the December 26 audit that can cause real mistakes, and put the approved plain wording back. The patch was written against `48de042` and tested. Apply it as it is. Do not rewrite or restyle it. It applies with or without MP7.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Opening a work order from an alert or link leaves the previous property selected | The property switches to the work order's own. The page names it above the title. Alerts start with the property name |
| The final invoice PDF and the "Handled outside" PDF are stored but no screen links to them | A link on the finished card, and the invoice in Details |
| With no active Property Manager on a property, a price at or under the limit has no approver | Every price there goes to the HOA Admin |
| Approve, decline and review need a typed note | One tap agrees to a full written statement. A note is optional. Asking for a new price still needs typing |
| Refresh, Back or being signed out loses typing | Typing in New work order, messages and action windows is kept in that browser tab |
| The step tracker lights the next step | It lights the current step |
| Route, Reroute, Screen it, Not ours, Plan a date, Needs routing | Send to a contractor, Change contractor, Review the price, Not our job, Set the date, Needs a contractor |

## 3. Apply it
1. Save the patch as `/tmp/R1-synchub-fixes.patch`.
2. From the repo root run `git apply --check /tmp/R1-synchub-fixes.patch`, then `git apply /tmp/R1-synchub-fixes.patch`.
3. If the check fails, run `git apply --3way /tmp/R1-synchub-fixes.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/`.

## 4. How the statement works
- `priceStatements()` in `api-server/src/synchub/history.ts` builds the words. The item response sends them in `price.statements`, so the window shows exactly what will be saved.
- On approve, decline and review, the server builds the words again and saves them. It ignores any statement sent by the browser.
- `hub_events.data` gets `statement`. Approve and decline also get `signer` (name and role on that day), and approve gets `round`. `hub_events` is insert-only, so the record cannot be changed later.
- Example: "I approve the price of $420 from High Plains for work order #1013, Repair broken drip line, at Miramonte Ranch." If a quote PDF is attached to that price, its file name is included.
- Staff overrides keep their own form and required reason.

## 5. How the missing Property Manager works
`decisionLimit()` in `api-server/src/policy/synchub.ts` returns the property's limit, or 0 when the property has no active Property Manager. It is used for deciding who approves, "Waiting on", "Needs me" and alerts. The saved limit in settings does not change. When a Property Manager is added, small prices go back to them at once.

## 6. Kept typing
`synchub/drafts.ts` uses `sessionStorage`. The key includes the user's id, so another person signing in on the same tab never sees it. Photos and PDFs are not kept. A form with files attached asks before the page closes. Sending, Discard and Cancel clear it. An action note is dropped if the price changed meanwhile.

## 7. Roles and permissions
- Property Manager: approves at or under the limit, reviews over it.
- HOA Admin: approves over the limit, and approves every price when the property has no Property Manager.
- Account Manager: sees approvals and invoices. Never sees the Property Manager's recommendation.
- Crew Supervisor: never sees prices, statements or invoices.
- Board Member and VRTSync Staff: no change in what they can do.

## 8. Checks to run
- `pnpm run typecheck` in `artifacts/web-portal` and `artifacts/api-server`
- `node --import tsx/esm --test src/synchub.test.ts src/appDashboard.test.ts` in `artifacts/api-server`, against a test database, never production
- `pnpm run test:server` in `artifacts/web-portal` (159 pass)
- `npx playwright test tests/synchub.spec.ts` (124 pass). If no browser is available, say so and do not mark it as passed.

## 9. Acceptance criteria
- [ ] With another property selected, opening an alert switches the property. Back and Create stay on it.
- [ ] Choosing a different property from a work order page goes to that property's list.
- [ ] Approving with no note works, and History shows the statement word for word.
- [ ] Asking for a new price with no note is refused.
- [ ] A Property Manager, HOA Admin, Account Manager and VRTSync Staff can open the final invoice. A Crew Supervisor cannot.
- [ ] On a property with no Property Manager, the HOA Admin can approve a price under the limit.
- [ ] A half-written work order survives a refresh, and Discard clears it.
- [ ] Set the date with no date chosen is refused.
- [ ] New Extra Work shows Send a price as the main button for the Account Manager.

## 10. Must keep working
Reviewing over the limit, staff overrides and their confirmation, reopen for 14 days, crew features on and off, follow-ups, new work orders started from the map, the dashboard, reports, unread counts and message bundling.

## 11. Not in this slice
Late labels and reminders (R2). The list, larger buttons, and a shorter form on phones (R4).
