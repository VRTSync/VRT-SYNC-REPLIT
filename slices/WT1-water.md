# WT1: Water

**Files with this slice:** `WT1-water.patch` (the finished code), `water-mockup.html` (the approved mockup, updated with dollars) and this file.
**Area:** Web portal, API and one migration that adds three tables. No new package, no new secret. The phone app's code is not changed.
**Needs:** Nothing first. The patch was checked against `main` at `8cc8d0d`.

## 1. Objective
Add a Water page for each property. It compares water use with last year so a leak or a stuck valve gets noticed and fixed. VRTSync Staff enter the bills, so Property Managers have no extra work. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| No Water page | Water in the menu, right after Map |
| A `water_usage` table with one number a month, and no way to fill it | Bills by meter, with their real dates and cost. The old table is left alone |
| The phone app's HOA home has a water box that is always empty | It fills in from the new bills. No phone app change |
| Nothing points out unusual water use | "Worth a look" lists it and can start a work order |
| The credit in the Map's Present view is hard to read on dark | It is white. This was left out of the PF1 copy that was merged |
| The Map's view bar is cut off in narrow windows | It shows icons only when there is no room for words |

## 3. Apply it
1. Save the patch as `/tmp/WT1-water.patch`.
2. From the repo root run `git apply --check /tmp/WT1-water.patch`, then `git apply /tmp/WT1-water.patch`.
3. If the check fails, run `git apply --3way /tmp/WT1-water.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. The migration `0042_water.sql` runs by itself when the API starts, like the ones before it. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

The migration only adds the tables `water_meters`, `water_bills` and `water_notes`. It changes and deletes nothing that exists. If the publish screen warns about any loss of data, stop and report it.

## 4. How it is built
- `artifacts/api-server/src/water.ts`, `routes/water.ts` and `policy/water.ts`: the data, the addresses and who may do what.
- `artifacts/web-portal/app/src/pages/Water.tsx`, `app/src/water/` and `styles/water.css`: the page.
- `app/src/synchub/create/CreatePanel.tsx`: a new work order can start from an unusual month. It uses the browser's history, the same way a circle drawn on the Map does.
- `GET /api/reports/water-usage` returns the new bills when a property has any, and the old table when it does not.

## 5. UI and UX
Match the mockup.
- Two graphs: month by month against last year, and year by year. For the whole property or one meter.
- **Gallons or Dollars.** Dollars also shows the price of 1,000 gallons against last year, because a higher bill can come from the price and not the water.
- Each bill is spread evenly over the days it covers. Only months that both years have in full are compared.
- **Worth a look** lists a month when a meter used at least 20% more, and at least 10,000 gallons more, than the same month last year. It shows about what the extra water cost.
- **Have it checked** opens a new work order that is already filled in. After it is sent, the month shows that work order so nobody sends a second one. If the work order is called off, the month can be checked again.
- Staff can explain a month with a note that everyone on the property can read.
- Staff add bills by pasting lines (meter, from, to, amount, cost) or typing them. "Copy the instructions" gives them text to use with any AI tool, for bills that are PDFs or photos. Nothing is sent to an AI service from VRTSync.
- Every line is checked before saving. If one line is wrong, none are saved.
- A meter that has not been seen before is added by itself. Staff can rename it.
- States: loading, empty (one wording for staff, one for everyone else), could not load, and no last year to compare with.

## 6. Data and backend
- `water_meters`: property, number, name and the unit its bills use.
- `water_bills`: meter, first and last day, gallons, cost in cents (can be empty), how it was entered and by whom.
- `water_notes`: meter and month, with a note, a work order, or both.
- Amounts can be entered in gallons, 1,000 gallons or CCF. They are saved in gallons.
- Two bills for one meter can share a single day, where one ends and the next begins. Any other overlap is refused.
- Deleting a meter's last bill also removes the meter.

## 7. Roles and permissions

| Role | Water |
|---|---|
| VRTSync Staff | Every property: see everything, add and delete bills, rename meters, write notes, start a work order |
| Property Manager, HOA Admin | Their own properties: gallons and dollars, start a work order |
| Board Member | Gallons and dollars. Look only |
| Account Manager | Gallons only, start a work order. Dollars never reach them, not even in the API answer |
| Crew Supervisor | No access, and no Water in the menu |

The API enforces all of it.

## 8. Acceptance criteria
1. VRTSync Staff paste two years of bills for two or more meters and save them all at once. The graph appears.
2. Saving the same bill twice is refused with a clear message, and nothing is saved.
3. A meter with 30% more gallons in July than last July shows under Worth a look, with the extra gallons and about what they cost.
4. A Property Manager presses Have it checked, sends the work order, and the month then shows its number.
5. An Account Manager sees no dollar sign anywhere on the page.
6. A Board Member sees the page and has no way to add, delete or start anything.
7. A Crew Supervisor has no Water in the menu. Opening `/app/water` says it is not part of their account.
8. A property with no bills tells clients that VRTSync adds them.
9. The HOA home in the phone app shows the months entered.
10. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- New work orders started from SyncHub, the Map and the Create button still open the way they did.
- A saved, unsent work order is not overwritten by one started from Water.
- The Map, its view bar and Present.
- The old Reports page.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/water.spec.ts tests/synchub.spec.ts tests/map.spec.ts`
3. In `artifacts/api-server`: the `water.test.ts`, `routeStructure.test.ts` and `policy.test.ts` tests

Results before handing this over:
- Web tests 185 of 185.
- Browser tests 371 of 373. The first miss is an old expectation in `static-caching.spec.ts` that this slice does not touch. The second, in `map.spec.ts`, ran into its 30 second limit on a slow test machine. Run alone, it passed 2 of 3 times.
- Server tests 2,216 of 2,216, after two test files were updated for the new page. The separate map test file has 3 failures, and the same 3 happen without this slice.
- A click-through on a real database passes in 7 steps: paste, refuse a repeat, type, rename, explain, delete, start a work order, and what each user type sees. The page was also checked at four screen sizes.
