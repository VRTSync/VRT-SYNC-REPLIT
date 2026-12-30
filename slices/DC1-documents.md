# DC1: Documents

**Files with this slice:** `DC1-documents.patch` (the finished code), `documents-mockup.html` (the approved mockup) and this file.
**Area:** Web portal and API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** IN1, which is already merged. The patch was checked against `main` at `e3312dd`.

## 1. Objective
Rebuild Documents in the new design: a simple file cabinet for each property. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

It also fixes two problems:
- **Security.** The old API let a signed-in user add any stored file to Documents by its internal address, then open or delete it.
- **Invoice PDFs.** The PDF route added in IN1 sometimes hangs instead of opening. **Publish IN1 and DC1 together if IN1 is not live yet.**

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Documents is an old page | New page at `/app/documents`. Old addresses lead to it |
| VRTSync Staff have no Documents page | It is in their menu, with a list of properties and file counts |
| Every file has to be downloaded | PDFs and photos open in a new tab. Other files download |
| No search | One search covers every folder on the property |
| One upload at a time | Several at once, or dropped anywhere on the page |
| Files and folders cannot be moved | They can |
| A new property starts blank | One click adds six starter folders |
| Any stored file could be added by its address | Only a file that person just uploaded and has not used elsewhere |
| No size limit on the server | 50 MB per file, checked against the stored file |

## 3. Apply it
1. Save the patch as `/tmp/DC1-documents.patch`.
2. From the repo root run `git apply --check /tmp/DC1-documents.patch`, then `git apply /tmp/DC1-documents.patch`.
3. If the check fails, run `git apply --3way /tmp/DC1-documents.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. There is no migration in this slice. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

**This patch removes code on purpose:** `routes/drive.ts`, its functions in `storage.ts`, its input schemas in `schema.ts`, `public/portal/pages/documents.js`, and the tests for that old API. The two tables, `drive_folders` and `drive_files`, stay exactly as they are. No data is deleted. If the publish screen warns about any loss of data that is not the five sample invoices from IN1, stop and report it.

## 4. How it is built
- `artifacts/api-server/src/documents.ts` and `routes/documents.ts`: all the rules, and the new API.
- `artifacts/web-portal/app/src/pages/Documents.tsx`, `app/src/documents/` and `styles/documents.css`: the page.
- The Documents tab on a community and the Documents step in Onboarding now use the same new API.
- `routes/invoicePage.ts`: one line. The route no longer sends an empty answer before the PDF starts.

## 5. UI and UX
Match the mockup.
- Folders are cards with a count of every file inside. Files are rows, newest first.
- The browser's Back button works between folders.
- Renaming a file keeps its ending, such as `.pdf`.
- A failed upload stays on the page with "Try again". The others carry on.
- States: loading, empty, nothing found, could not load, and look only.

## 6. Data and backend
- `GET /api/app/documents?communityId=` returns all folders and files for one property, and `canEdit`.
- `GET /api/app/documents/counts`
- `POST`, `PATCH` and `DELETE` for `/api/app/documents/folders` and `/api/app/documents/files`
- `GET /api/app/documents/files/:id`. Add `?download=1` to always download.
- `/api/drive` is gone. Nothing else in the repo used it, the phone app included.
- A folder must be empty before it can be deleted, cannot go inside itself, and cannot share a name with another folder in the same place.

## 7. Roles and permissions

| Role | Documents |
|---|---|
| VRTSync Staff | Every property: open, upload, rename, move, delete |
| Property Manager, HOA Admin | The same, on their own properties |
| Board Member | Open and download only, on their own property |
| Account Manager, Crew Supervisor, Commercial Clients | No access |

These are the same people as today. The API enforces all of it.

## 8. Acceptance criteria
1. A Property Manager opens Documents on an empty property and adds the six starter folders in one click.
2. They upload several files into a folder at once, and all of them appear.
3. A Board Member opens a PDF in a new tab and has no way to upload, rename, move or delete.
4. An HOA Admin renames a file, moves it to another folder and deletes it. The old link no longer opens.
5. Search finds a file inside a folder from the top page.
6. VRTSync Staff choose All properties and see each property with its file count.
7. `/web/pm/documents` and `/web/hoa/documents` open the new page.
8. The empty "Roofing" folder at Miramonte Ranch is still there.
9. Invoice PDFs open every time.
10. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- The Documents tab on a community, and the Documents step in Onboarding.
- Opening files in SyncHub, on the map and in Invoices.
- The old portal menus for Reports, Contacts and Users.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/documents.spec.ts tests/invoices.spec.ts tests/staff.spec.ts tests/portal-controls.spec.ts`
3. In `artifacts/api-server`: the `documents.test.ts`, `invoicePage.test.ts`, `routeStructure.test.ts`, `fileAccess.test.ts` and `communityAccess.test.ts` tests

Results before handing this over: all server tests pass, including 8 new ones for Documents. Web tests 177 of 177. Browser tests for Documents, Invoices, SyncHub, support, staff and the old portal pass. One SyncHub browser test failed once in the full run, then passed on both reruns. Four tests in `dashboard.spec.ts` fail, the same four as before this slice. Click-throughs on a real database pass: Documents (8 steps), Invoices (9 steps), SyncHub (51 steps). Before the fix, about 1 file in 4 hung when opened; after it, 260 out of 260 opened.
