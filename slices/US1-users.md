# US1: Users for Property Managers and HOA Admins

**Files with this slice:** `US1-users.patch` (the finished code), `users-mockup.html` (the approved mockup) and this file.
**Area:** Web portal, API and one migration. No new package, no new secret. The phone app is not changed.
**Needs:** CN1, which is already merged. The patch was checked against `main` at `990e5a7`.

## 1. Objective
Rebuild the page where Property Managers and HOA Admins manage who can sign in to their property. VRTSync Staff keep their own Users page. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

It also fixes two problems:
- The limits of one HOA Admin and four Board Members were only enforced for VRTSync Staff. Now they are enforced everywhere.
- People whose access was off still used a place. Now they don't.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Users is an old page | New page at `/app/users`. Old addresses lead to it |
| One property at a time | All properties can be shown together, too |
| No sign of who actually uses VRTSync | Shows when each person was last active, or that they haven't signed in yet |
| Only HOA people are listed | "Also has access" lists the Property Managers and contractors on the property, to look at only |
| The person adding someone invents a username and password | They enter a name and an email. VRTSync makes a temporary password and a message to copy |
| A forgotten password has to go to VRTSync | The Property Manager or HOA Admin can make a new temporary one |
| Changing the HOA Admin takes several steps | A Property Manager hands it over in one step |
| "Remove from community" leaves an account only staff can fix | "Turn off access". It can be turned back on |
| The page says 2 Board Members, the staff rule says 4 | 4 per property. VRTSync Staff can change the number for one property |

## 3. Apply it
1. Save the patch as `/tmp/US1-users.patch`.
2. From the repo root run `git apply --check /tmp/US1-users.patch`, then `git apply /tmp/US1-users.patch`.
3. If the check fails, run `git apply --3way /tmp/US1-users.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. The migration `0041_board_member_limit.sql` runs by itself when the API starts, like the ones before it. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

The migration only adds a column. It deletes nothing. If the publish screen warns about any loss of data other than the seven sample contacts from CN1, stop and report it.

**This patch removes code on purpose:** the four `/api/portal/users` routes, `public/portal/pages/users.js`, and the tests for those routes. Nothing else in the repo used them, the phone app included.

## 4. How it is built
- `artifacts/api-server/src/people.ts` and `routes/people.ts`: all the rules, and the new API.
- `artifacts/web-portal/app/src/pages/People.tsx`, `app/src/people/` and `styles/people.css`: the page.
- `App.tsx` shows the staff page to VRTSync Staff and this page to everyone else.
- The staff setting is on a community's Settings tab: "Board Member places".

## 5. UI and UX
Match the mockup.
- The HOA Admin is first, then the board with how many places are used, then who else has access, then people whose access is off.
- The temporary password is shown once, inside the message. It is not saved anywhere readable.
- When every place is used, "Need more? Ask VRTSync" sends a support request.
- States: loading, could not load, nobody yet, and full.

## 6. Data and backend
- New column `communities.board_member_limit`, 4 unless staff change it.
- `GET /api/app/people`, with an optional `communityId`
- `POST /api/app/people`: name, email, role, property, and the temporary password the page made
- `PATCH /api/app/people/:id`: name, email, a new temporary password, `role: "hoa_admin"`, or access on and off
- `PATCH /api/staff/communities/:id` also accepts `boardMemberLimit`, from 1 to 50. Staff only.
- `PUT /api/users/:id/status` now checks the limits before turning someone back on.
- A new password, a role change, or turning access off signs the person out everywhere.
- Changes to one property's people happen one at a time, so two people can't take the last place.

## 7. Roles and permissions

| Role | Users |
|---|---|
| VRTSync Staff | Their own Users page, as today, and the Board Member places setting |
| Property Manager | On their own properties: add and manage the HOA Admin and Board Members, and hand over the HOA Admin |
| HOA Admin | On their own property: add and manage Board Members only |
| Board Member, Account Manager, Crew Supervisor, Commercial Clients | No page |

Nobody can change themselves here. The API enforces all of it.

## 8. Acceptance criteria
1. An HOA Admin adds a Board Member with a name and an email, and copies the message. The new person signs in with it and is asked to choose their own password.
2. A Property Manager makes a new temporary password for someone. That person is signed out and can sign in with the new one.
3. A Property Manager hands the HOA Admin role to a Board Member. The old HOA Admin becomes a Board Member. Both sign in again.
4. With four Board Members on, a fifth is refused, and "Ask VRTSync" creates a request on Support.
5. Staff change Board Member places to 5 on that community. A fifth can now be added.
6. Turning someone off frees their place and stops them signing in. Turning them on again needs a free place.
7. `/web/pm/users` and `/web/hoa/users` open the new page. VRTSync Staff still get their own page at `/app/users`.
8. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- The staff Users page: adding people, roles, properties, passwords, and turning access off.
- First sign-in and choosing a password.
- Onboarding's People step.
- The Approval limit on a community's Settings tab.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/people.spec.ts tests/staff.spec.ts tests/contacts.spec.ts tests/documents.spec.ts tests/portal-controls.spec.ts`
3. In `artifacts/api-server`: the `people.test.ts`, `u1aUsersAccountRules.test.ts`, `routeStructure.test.ts`, `livePermissions.test.ts`, `publicRegistration.test.ts` and `companies.test.ts` tests

Results before handing this over: all server tests pass, including 6 new ones for this page. Web tests 177 of 177. Browser tests for Users, Contacts, Documents, Invoices, staff, support and the old portal pass. An 8 step click-through on a real database passes, with real sign-ins.
