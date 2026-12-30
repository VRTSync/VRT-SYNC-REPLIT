# PF1: Portal fixes from the audit

**Files with this slice:** `PF1-portal-fixes.patch` (the finished code), `portal-fixes-before-after.jpg` and this file.
**Area:** Web portal, and wording and one count in the API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** MV1 (Map names). **Merge MV1 first.** This patch does not apply without it.

## 1. Objective
Fix three problems found while preparing a presentation, and everything like them found by an audit of every page as every kind of user, at computer, tablet and phone size. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What was wrong and what changes

| Where | Before | After |
|---|---|---|
| Schedule, Year | The chart always drew 12 months, so jobs sat under the wrong month on any contract longer or shorter than a year | The months come from the contract. A contract of several years shows one year at a time, starting with the current one |
| Dashboard map card, staff community page | Landscape, Site items and so on | Community, Irrigation, Trees, Snow, the same as the Map |
| Dashboard map card | "5 of 5 done" counted only the chosen layer, with nothing to say so | A line above it says "Contract services: Community" |
| Dashboard map | Zoom buttons too small for a finger | 40px |
| Staff community page, Support requests | Squeezed, so "New" broke onto two lines | Readable rows |
| Staff community page, Invoices | Raw codes such as `landscape_service`, a "Not linked" line on every row, and no work order invoices. An invoice with no amount could break the page | The same list as the Invoices page |
| Staff Communities | The List and Cards buttons split onto two lines | They stay together |
| Staff Home | "Open ›" split onto two lines | One line |
| Schedule with no property chosen, contract editor | No navy header | The standard header |
| Schedule, service panel and Mark done window | Plain white header | The same navy header as every other panel |
| Contract editor on a phone | "Schedule" broke in the middle of the word | One line |
| Contract sheet on a phone | An empty "Included" label | Hidden when there is nothing to show |
| Map on a phone | Oversized icon for some views | One size |
| Users, Roles and access | Old words: tasks and requests. It said crews mark contract services done, which the API does not allow | Work orders, and only what each role can really do |
| Users | A real bank's name used as an example | A general example |
| Dates and empty values everywhere | Dashes | "Apr 1 to 30", "None", "Nobody" |

## 3. Apply it
1. Check that MV1 is merged.
2. Save the patch as `/tmp/PF1-portal-fixes.patch`.
3. From the repo root run `git apply --check /tmp/PF1-portal-fixes.patch`, then `git apply /tmp/PF1-portal-fixes.patch`.
4. If the check fails, run `git apply --3way /tmp/PF1-portal-fixes.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
5. Add this file to `slices/`.
6. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

This slice has no database change.

## 4. How it is built
- `app/src/schedule/model.ts` and `YearView.tsx`: the year chart.
- `app/src/dashboard/layers.ts`: the four layer names, used by the Dashboard and the staff community page.
- `api-server/src/routes/appDashboard.ts`: the Community count adds up landscape, buildings, pavement, amenities and site items.
- `app/src/staff/community/Records.tsx`: the Invoices tab reads `/api/app/invoices`.
- `api-server/src/scheduleDates.ts` and `scheduleStorage.ts`: wording of messages only.

## 5. UI and UX
Match the before and after picture. No page moves and no button changes place.

## 6. Data and backend
Nothing stored changes. Work orders and contracts keep their eight categories.

## 7. Roles and permissions
No change to what anyone can do. Only the text on Roles and access was corrected.

## 8. Acceptance criteria
1. On a two year contract the Schedule shows a button for each year, and each job sits under its own month.
2. On a snow contract from October to April the chart shows only those months.
3. The Dashboard map card reads Community, Irrigation, Trees, Snow.
4. The staff community page shows the same four names, and support requests read cleanly.
5. A community's Invoices tab shows what each invoice was for, including ones from finished work orders.
6. The contract editor and the Schedule property picker have the navy header.
7. At 390px wide no word breaks in the middle on these pages.

## 9. Regression protection
- Marking a contract service done, and undoing it.
- Saving a contract in the editor.
- The Dashboard remembering the last layer.
- The Month and Contract sheet views.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/dashboard.spec.ts tests/staff.spec.ts tests/synchub.spec.ts tests/support.spec.ts`
3. In `artifacts/api-server`: the `schedule.test.ts` and `appDashboard.test.ts` tests

Results before handing this over: server tests pass, 2,208 of 2,208, not counting the map test file, which this slice does not touch. Web tests 178 of 178. Browser tests pass except two that also fail without this slice: "Property picker and schedule link keep the chosen property" in `dashboard.spec.ts`, and "HTML stays no-store" in `static-caching.spec.ts`, which expects an older security header. Three Dashboard tests that used to fail now pass.
