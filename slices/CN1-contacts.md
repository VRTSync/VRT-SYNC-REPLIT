# CN1: Contacts

**Files with this slice:** `CN1-contacts.patch` (the finished code), `contacts-mockup.html` (the approved mockup) and this file.
**Area:** Web portal, API and one small migration. No new package, no new secret. The phone app is not changed.
**Needs:** DC1, which is already merged. The patch was checked against `main` at `d9a817c`.

## 1. Objective
Rebuild Contacts in the new design: a simple phone book for each property. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

It also removes sample data, so no client sees or calls a made-up number.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Two old pages, one for clients and one for staff | One new page at `/app/contacts`. Old addresses lead to it |
| One A to Z table | Grouped by who they are, with Emergency always first. With All properties chosen, grouped by property |
| A filter by type | Search by name, company, role, type, note or phone number |
| Phone and email are small links in a table | Call and Email buttons on every card |
| A contact can be saved with no way to reach them | It needs a phone number or an email |
| Edit and delete buttons on every row | Inside the contact, away from the call button |
| The API adds sample contacts and invoices when either table is empty | It does not |
| Seven sample contacts at Miramonte Ranch | Removed |

## 3. Apply it
1. Save the patch as `/tmp/CN1-contacts.patch`.
2. From the repo root run `git apply --check /tmp/CN1-contacts.patch`, then `git apply /tmp/CN1-contacts.patch`.
3. If the check fails, run `git apply --3way /tmp/CN1-contacts.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. The migration `0040_remove_sample_contacts.sql` runs by itself when the API starts, like the ones before it. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

**This migration deletes data on purpose.** It removes seven sample contacts at Miramonte Ranch, approved by Randy on December 29, 2026. Each is matched by id and name, so one that somebody has renamed is kept. It deletes nothing else. If the publish screen warns about any other loss of data, stop and report it.

**This patch also removes code on purpose:** `seedInvoices` and `seedContacts` in `artifacts/api-server/src/index.ts`, and the two old pages, `public/portal/pages/contacts.js` and `public/admin/pages/contacts.js`.

## 4. How it is built
- `artifacts/web-portal/app/src/pages/Contacts.tsx`, `app/src/contacts/` and `styles/contacts.css`: the page.
- The side panel is the one Invoices uses.
- The existing `/api/contacts` routes are kept. They already have the right rules for each user type.

## 5. UI and UX
Match the mockup.
- The groups, in order: Emergency, HOA Board, Property management, Contractors, Vendors, City and utilities, Other. Empty groups are hidden.
- Ten digit phone numbers are shown as (303) 555-0100. An extension is kept and dialed.
- The seven saved types do not change. Only some of their labels on the page do.
- The form says that everyone who can open the property's contacts can read the notes.
- States: loading, empty, nothing found, could not load, and look only.

## 6. Data and backend
- No table or column changes.
- `insertContactSchema` and `updateContactSchema` now trim text, refuse a blank name and limit lengths.
- An edit that does not mention the type leaves it as it was.

## 7. Roles and permissions

| Role | Contacts |
|---|---|
| VRTSync Staff | Every property: see, add, edit, remove |
| Property Manager, HOA Admin | The same, on their own properties |
| Board Member | Look, call and email only |
| Account Manager, Crew Supervisor | No access |

These are the same people as today. The API enforces all of it.

## 8. Acceptance criteria
1. A Property Manager adds an emergency contact and a vendor. Emergency shows first.
2. Saving with no name, no type, or neither a phone number nor an email is refused with a clear message.
3. Searching part of a phone number finds the contact.
4. A Board Member can open a contact and read the notes, and has no way to add, edit or remove.
5. VRTSync Staff choose All properties and see contacts under each property. Adding one asks which property.
6. `/web/pm/contacts`, `/web/hoa/contacts` and `/web/admin/contacts` open the new page.
7. The seven sample contacts at Miramonte Ranch are gone and do not come back after a restart.
8. The 138 imported invoices are still there.
9. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- Main contacts on a community and in Onboarding. Those are user accounts, not this list.
- The old portal menus for Reports and Users.
- Invoices and Documents, which share the side panel and menu.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/contacts.spec.ts tests/documents.spec.ts tests/invoices.spec.ts tests/staff.spec.ts tests/portal-controls.spec.ts`
3. In `artifacts/api-server`: the `routeStructure.test.ts`, `livePermissions.test.ts` and `policy.test.ts` tests

Results before handing this over: server tests pass, 2,206 of 2,206, not counting the map test file, which this slice does not touch. Web tests 177 of 177. Browser tests 68 of 68, for Contacts, Documents, Invoices, staff, support and the old portal. Click-throughs on a real database pass: Contacts (7 steps) and Documents (8 steps). The migration was tested on copies of the sample rows: it removed the matching ones and kept a renamed one and a real one.
