# IN1: Invoices, tied to the map

**Files with this slice:** `IN1-invoices.patch` (the finished code), `invoices-mockup.html` (the approved mockup) and this file.
**Area:** Web portal, API and one migration. No new package. The phone app is not changed.
**Needs:** PM1, which is already merged. The patch was checked against `main` at `b6aae60`.

## 1. Objective
A simple list of the invoices saved in VRTSync, each connected to its work and its place on the map. It is a record, not accounting: no paid or unpaid, due dates, drafts or totals. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Invoices is an old page | New page at `/app/invoices`. Old addresses lead to it |
| An invoice attached to a finished work order never reaches the Invoices page | It shows up there by itself |
| A work order is linked to a map item only if it was started from that item | Whoever finishes the job is asked where it was. It is optional |
| Nobody is told when finished work has no place on the map | VRTSync staff get a "To place on the map" list on Support |
| A map item shows its work orders | It shows its invoices too |
| The API sends a contractor's draft invoices to clients | It does not |

## 3. Apply it
1. Save the patch as `/tmp/IN1-invoices.patch`.
2. From the repo root run `git apply --check /tmp/IN1-invoices.patch`, then `git apply /tmp/IN1-invoices.patch`.
3. If the check fails, run `git apply --3way /tmp/IN1-invoices.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. The migration `0039_invoice_places.sql` runs by itself when the API starts, like the ones before it. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

**This migration deletes data on purpose.** It removes five sample invoices at Miramonte Ranch, approved by Randy on December 29, 2026. It names them by id and only removes them if they have no PDF, no company and no import source. It deletes nothing else. If the publish screen warns about any other loss of data, stop and report it.

## 4. How it is built
- `artifacts/api-server/src/invoicePage.ts`: the list, adding, editing, removing and opening PDFs. Work order invoices are read from SyncHub, never copied, so the two cannot disagree. If a work order is reopened, its old invoice leaves the list.
- `artifacts/api-server/src/places.ts`: where work happened, and the staff list.
- `artifacts/web-portal/app/src/place/`: the "Where was this work?" step. One component, used when finishing a job, adding an invoice and by staff.
- `artifacts/web-portal/app/src/invoices/` and `pages/Invoices.tsx`: the page.

## 5. UI and UX
Match the mockup.
- The list is newest first, by month. Each line has the date, what it was for, who it is from, where, and the amount.
- A note at the bottom says there may be other invoices that were never added here.
- The place step suggests the three closest items of the same kind within 250 feet of the pin. People can pick up to 20, search, use the map, or choose Whole property.
- **The place step never stops anyone from finishing.** Left empty, it goes to VRTSync staff. An item that has left the map since is skipped, not refused.
- Clients see "VRTSync is adding this to the map" until staff place it.
- Two additions to the mockup: staff type who an added invoice is from, and staff can use "Change" on a finished work order to correct its place.

## 6. Data and backend
- New tables `hub_item_assets` and `invoice_assets`: the map items for each work order and invoice.
- New columns: `whole_property` on `hub_items` and `invoices`; `title`, `category`, `pdf_name` and `created_by` on `invoices`. `invoices.cost` may now be empty.
- `GET` and `POST /api/app/invoices`, `PUT` and `DELETE /api/app/invoices/:id`, `GET /api/app/invoices/:id/pdf`.
- `GET /api/staff/places`, `GET` and `PUT /api/staff/places/:id`.
- The complete and crew done calls accept an optional `place`. Calls without it work as before, so the current phone app is not affected.
- The old `/api/invoices` routes stay, for Reports and Commercial Clients.

## 7. Roles and permissions

| Role | Invoices |
|---|---|
| VRTSync Staff | See all, add, edit, remove, and place work on the map |
| Account Manager | See their own company's. Add, edit and remove the ones their company added |
| Property Manager, HOA Admin, Board Member | Look only, on their own properties |
| Crew Supervisor | No access. Can say where work was when marking it done |

The API enforces all of this, including who can open a PDF.

## 8. Acceptance criteria
1. An Account Manager finishes an extra work order, picks a zone and attaches the invoice. The Property Manager sees it in Invoices with that zone.
2. The same job finished without a place still completes, and appears in "To place on the map" on Support.
3. Staff place it, and it leaves the list. The Support badge goes down by one.
4. Opening that zone on the map shows the work order and the invoice under Work.
5. An Account Manager adds an invoice with a PDF and chooses Whole property. Clients can open the PDF.
6. A Property Manager has no way to add, edit or remove.
7. `/web/pm/invoices` and `/web/admin/invoices` open the new page.
8. Miramonte Ranch no longer lists the five sample invoices. The 138 imported invoices are still there.
9. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- Finishing, reopening and adding an invoice to a work order in SyncHub.
- Starting a work order from a map item, and the map's Work tab.
- Support requests and their badge.
- Reports and the master bill import, which still use the old invoice routes and table.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/invoices.spec.ts tests/synchub.spec.ts tests/support.spec.ts tests/staff.spec.ts`
3. In `artifacts/api-server`: the `invoicePage.test.ts`, `mapPage.test.ts`, `synchub.test.ts` and `routeStructure.test.ts` tests

Results before handing this over: all server tests pass, including 10 new ones. Web tests 177 of 177. Browser tests for invoices, SyncHub, support, staff, the map and the old portal pass. Four tests in `dashboard.spec.ts` fail, the same four as before this slice. Click-throughs of invoices (9 steps), SyncHub (51 steps) and the map (34 steps) pass.
