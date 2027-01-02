# WT3: Water on the Dashboard

**Files with this slice:** `WT3-dashboard-water.patch` (the finished code), `dashboard-water-mockup.html` (the approved mockup) and this file.
**Area:** Web portal and API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** WT1, RP1 and WT2, which are merged. Checked against `main` at `5ebee18`.

## 1. Objective
Show water on the Dashboard, so an unusual month is noticed without opening the Water page. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Nothing about water on the Dashboard | With one property open, a Water card under Coming up: this year's gallons, last year's, and a small graph |
| An unusual month shows only on the Water page | The card names the meter and month |
| A Property Manager has to open each property to find unusual water | On All properties, a "Water worth a look" list shows only the properties that have some |

## 3. Apply it
1. Save the patch as `/tmp/WT3-dashboard-water.patch`.
2. From the repo root run `git apply --check /tmp/WT3-dashboard-water.patch`, then `git apply /tmp/WT3-dashboard-water.patch`.
3. If the check fails, run `git apply --3way /tmp/WT3-dashboard-water.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. There is no migration. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

## 4. How it is built
- `artifacts/web-portal/app/src/dashboard/WaterCard.tsx`: both cards. `pages/Dashboard.tsx` places them.
- `app/src/reports/water.ts`: `recent` picks the months to show. It uses the Water page's own rule for what is unusual.
- `GET /api/app/water/all` in `routes/water.ts` and `water.ts`: one request for all of a Property Manager's properties that have bills.

## 5. UI and UX
Match the mockup.
- Only the last three months with full bills count, even across New Year. Older months stay on the Water page.
- A month leaves the Dashboard when staff explain it, or as soon as a work order is checking it.
- With no bills, or if water cannot load, nothing shows. The rest of the Dashboard is not affected.
- The unusual month and "Open Water" both open the Water page. A property in the list opens Water for that property.

## 6. Data and backend
No table or column changes. Nothing here saves anything.

## 7. Roles and permissions

| Role | Dashboard water |
|---|---|
| Property Manager | The card for one property, and the list on All properties |
| HOA Admin, Board Member | The card for their property |
| Account Manager, Crew Supervisor | Nothing, and the API refuses them |
| VRTSync Staff | No change to their Home |

## 8. Acceptance criteria
1. A property with two years of bills shows the card to its Property Manager, HOA Admin and Board Members.
2. A property with no bills shows no card and no empty box.
3. A meter that used 60% more in the latest month, and at least 10,000 gallons more, is named on the card.
4. After "Have it checked" is sent for that month, it is gone from the Dashboard.
5. On All properties, a Property Manager sees only properties with unusual water. With none, the list does not show.
6. An Account Manager's Dashboard has nothing about water.
7. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- Needs you, Coming up, Open work, the map and the activity list.
- The Water page and the water summary on Reports.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The only errors should be the known ones in the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/dashboard.spec.ts tests/dashboard-water.spec.ts tests/water.spec.ts tests/reports.spec.ts`
3. In `artifacts/api-server`: the `water.test.ts`, `policy.test.ts` and `routeStructure.test.ts` tests

Results before handing this over: web tests 190 of 190, server tests 2,223 of 2,223 (not counting the separate map test file), and browser tests 86 of 86 for the Dashboard, Water, Reports, staff and the old portal. A click-through on a real database passes as every user type except VRTSync Staff, whose Home does not change, and the card was checked at four screen sizes.
