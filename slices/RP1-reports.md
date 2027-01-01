# RP1: Reports

**Files with this slice:** `RP1-reports.patch` (the finished code), `reports-mockup.html` (the approved mockup) and this file.
**Area:** Web portal and API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** WT1 (Water) first. The patches were checked together, in that order, against `main` at `8cc8d0d`.

## 1. Objective
Rebuild Reports as one screen that shows a property at a glance, with the full lists in a printed board packet. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Two old pages, one for clients and one for staff | One new page at `/app/reports`. Old addresses lead to it |
| Three separate reports: Water Usage, Tree Inventory, Monthly Invoice | A Summary, and On the property for everything mapped |
| Nothing about work orders or contract services | Both are on the Summary and in the packet |
| Invoices that came with a work order are missing | They count, the same as on the Invoices page |
| One month at a time, for invoices only | The last 30 days, 3 months, the year, or any of the last 12 months |
| Nothing made for a board meeting | A board packet, to print or save as a PDF |

## 3. Apply it
1. Make sure WT1 is applied. `artifacts/web-portal/app/src/pages/Water.tsx` should exist. If it does not, stop and say so.
2. Save the patch as `/tmp/RP1-reports.patch`.
3. From the repo root run `git apply --check /tmp/RP1-reports.patch`, then `git apply /tmp/RP1-reports.patch`.
4. If the check fails, run `git apply --3way /tmp/RP1-reports.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
5. Add this file to `slices/` and the mockup to `docs/mockups/`.
6. There is no migration. Do not run `drizzle-kit push`.
7. Do not change the deployment type, `.replit` or any secret.

**This patch removes two old pages on purpose:** `public/portal/pages/reports.js` and `public/admin/pages/reports.js`.

## 4. How it is built
- `artifacts/api-server/src/propertyReport.ts` and `routes/propertyReport.ts`: one new address, `GET /api/app/reports/property?communityId&from&to`.
- `reportWork` in `synchub/storage.ts` and `reportServices` in `scheduleStorage.ts`: each part is read by the code that owns it, so the numbers agree with SyncHub, the Schedule and Invoices.
- `artifacts/web-portal/app/src/pages/Reports.tsx`, `app/src/reports/` and `styles/reports.css`: the page and the packet.
- The packet uses the same PDF maker as the printed maps. The part that loads the font and logo moved to `app/src/map/print/files.ts` so both can use it.
- The old `/api/reports/...` addresses stay. The phone app still uses one of them.

## 5. UI and UX
Match the mockup.
- **Summary:** four numbers, then Needs a decision (three at most), Contract services, Where the work was, and Water. It fits on one 1440 by 900 screen.
- It opens on the last 3 months.
- Late, coming up, open and needs a decision are always as of today. Work finished, services done and invoices follow the chosen dates. Water always shows the latest year with bills.
- **Board packet:** letter pages. The person picks which parts go in, and the choice is remembered in that browser.
- **On the property:** everything mapped, with the same names and counts as the Map, and a spreadsheet with one line per item.
- The packet is meant to be passed around, so it names the role a work order is waiting on and never says "you".
- States: loading, nothing recorded yet, could not load, and water could not load.

## 6. Data and backend
- No table or column changes. Nothing on this page saves anything to the database.
- Work finished means completed work and work handled outside VRTSync. Cancelled and declined work is left out.
- Contract services counts only services with set visits. Late follows the Schedule. Coming up means due in the next 30 days, including a new contract that has not started yet.
- A date range longer than 400 days is refused.

## 7. Roles and permissions

| Role | Reports |
|---|---|
| VRTSync Staff | Every property |
| Property Manager, HOA Admin, Board Member | Their own properties, prices included |
| Account Manager, Crew Supervisor | No access, and no Reports in the menu |

These are the same people as today. The API enforces it.

## 8. Acceptance criteria
1. A Property Manager opens Reports and sees the whole Summary without scrolling on a normal computer screen.
2. Open today matches the Open count in SyncHub for the same property.
3. Changing the dates changes work finished and services done. Open today stays the same.
4. Board packet opens the pages. Turning a part off removes it, and it is still off after a reload.
5. Download PDF saves a file named for the property and the date.
6. An invoice attached to a finished work order appears in the packet.
7. A property with no water bills says that VRTSync adds them.
8. An Account Manager who opens `/app/reports` is told it is not part of their account.
9. `/web/pm/reports`, `/web/hoa/reports` and `/web/admin/reports` open the new page.
10. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- Printed maps, which share the PDF maker.
- SyncHub reports for staff, which is a different page at `/app/synchub/reports`.
- The old staff pages that remain, and their menu.
- The phone app's water box.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/reports.spec.ts tests/water.spec.ts tests/portal-controls.spec.ts tests/dashboard.spec.ts`
3. In `artifacts/api-server`: the `propertyReport.test.ts`, `routeStructure.test.ts` and `policy.test.ts` tests

Results before handing this over:
- Web tests 189 of 189.
- Server tests 2,222 of 2,222, not counting the separate map test file, which was not run for this slice.
- Browser tests 375 of 377 in one full run. One miss is an old expectation in `static-caching.spec.ts` that this slice does not touch. The other was the new Reports screen test, which missed once in the full run. The likely cause is that it measured the page before it had settled. It now waits, and passed every repeat run since.
- On a real database, as every user type and at four screen sizes: the page, the packet and the PDF work, and the open and finished counts match SyncHub.
