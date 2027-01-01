# WT2: No contractor view of Water

**Files with this slice:** `WT2-water-no-contractors.patch`, `water-mockup.html` (updated) and this file.
**Area:** Web portal and API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** WT1 (merged in `4aa3a75`) and RP1 (Reports). Both change the menu file, so the order matters. Checked on `main` at `4aa3a75` with RP1 applied.

## 1. Objective
Water is for the community and its Property Manager. No contractor sees it. This replaces the Account Manager row in section 7 and acceptance test 5 of WT1.

## 2. What exists today and what changes

| Today (WT1) | After this slice |
|---|---|
| Account Managers see Water, in gallons only | They have no Water in the menu, and the page says it is not part of their account |
| The API answers them without the dollars | The API refuses them |
| A work order started from Water tells the contractor the gallons | It tells them the meter, the month and the percent. No gallons, no dollars |

Crew Supervisors already had no access. That stays.

## 3. Apply it
1. If `artifacts/web-portal/app/src/pages/Reports.tsx` does not exist, apply RP1 first, as its own file says.
2. Save the patch as `/tmp/WT2-water-no-contractors.patch`.
3. From the repo root run `git apply --check /tmp/WT2-water-no-contractors.patch`, then `git apply /tmp/WT2-water-no-contractors.patch`.
4. If the check fails, stop and report the file names. Do not rebuild the change by hand.
5. Add this file to `slices/` and replace `docs/mockups/water-mockup.html` with the new one.
6. There is no migration. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

## 4. How it is built
- `artifacts/api-server/src/policy/water.ts`: who can open Water. The gallons only rule for Account Managers is gone, because nobody needs it now.
- `artifacts/api-server/src/water.ts`, `artifacts/web-portal/app/src/nav.ts`, `pages/Water.tsx` and `water/model.ts` follow from that.

## 5. UI and UX
Nothing changes for VRTSync Staff, Property Managers, HOA Admins or Board Members.

## 6. Data and backend
No table or column changes. The page's answer no longer has `can.cost`.

## 7. Roles and permissions

| Role | Water |
|---|---|
| VRTSync Staff | Everything, including adding bills |
| Property Manager, HOA Admin | Gallons and dollars, start a work order |
| Board Member | Gallons and dollars. Look only |
| Account Manager, Crew Supervisor | No access |

## 8. Acceptance criteria
1. An Account Manager has no Water in the menu.
2. An Account Manager who opens `/app/water` is told it is not part of their account.
3. `GET /api/app/water` answers 403 for an Account Manager and a Crew Supervisor.
4. A Property Manager still sees gallons and dollars, and Have it checked still starts a work order.
5. That work order's description has a percent and no gallons or dollars.

## 9. Regression protection
- Account Managers keep Dashboard, Schedule, SyncHub, Map and Invoices.
- Reports and its water summary.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The only errors should be the known ones in the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/water.spec.ts tests/reports.spec.ts`
3. In `artifacts/api-server`: the `water.test.ts`, `policy.test.ts` and `routeStructure.test.ts` tests

Results before handing this over: web tests 189 of 189, browser tests 8 of 8 for Water and Reports, and the water, reports, policy and route tests on the server all pass. A click-through on a real database passes as every user type.
