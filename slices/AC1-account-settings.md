# AC1: Account settings

**Files with this slice:** `AC1-account-settings.patch` (the finished code), `account-mockup.html` (the approved mockup) and this file.
**Area:** Web portal and API. No migration, no new package, no new secret. The phone app is not changed.
**Needs:** US1, which is already merged. The patch was checked against `main` at `60c638d`.

## 1. Objective
One Account settings page for everyone, at `/app/account`, in place of the old client and staff versions. It also gives people two phone alerts they can turn off. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Two old pages, one for clients and contractors, one for staff | One page at `/app/account`. Old addresses lead to it |
| Changing your name needs your password | It doesn't |
| You can upload a photo, but the new app never shows it | It shows in the top bar |
| The page says 6 characters for a password, the server needs 12 | The page shows the real rules as you type |
| One alert switch, which only controls the old requests | Two switches for SyncHub: New messages and Morning reminder |
| Nothing says which alerts can't be turned off | They are listed with an "Always on" badge |

## 3. Apply it
1. Save the patch as `/tmp/AC1-account-settings.patch`.
2. From the repo root run `git apply --check /tmp/AC1-account-settings.patch`, then `git apply /tmp/AC1-account-settings.patch`.
3. If the check fails, run `git apply --3way /tmp/AC1-account-settings.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

This slice has no database change. If the publish screen warns about any loss of data other than the seven sample contacts from CN1, stop and report it.

**This patch removes code on purpose:** `public/portal/pages/account.js` and `public/admin/pages/account.js`. The Commercial Clients version, `public/portfolio/pages/account.js`, stays.

## 4. How it is built
- `artifacts/web-portal/app/src/pages/Account.tsx` and `styles/account.css`: the page.
- `app/src/shell/TopBar.tsx`: the photo, and the menu link.
- `artifacts/web-portal/src/server.ts`: the old addresses.
- `artifacts/api-server/src/routes/notifications.ts` and `storage.ts`: the alert choices.
- `artifacts/api-server/src/synchub/alerts.ts` and `reminders.ts`: skip the phone alert for people who turned it off.
- `artifacts/api-server/src/auth.ts`: a name change no longer asks for the password.

## 5. UI and UX
Match the mockup. Four cards: You, Password, Phone alerts, Your access.
- The sign-in is shown but can't be changed here. The page says who can change it.
- After a password change the person stays signed in here. Every other device is signed out.
- If the alert choices can't load, the page offers "Try again".

## 6. Data and backend
- The choices are saved in the existing `users.notification_preferences` column as `hubMessages` and `hubReminders`. Both are on until the person turns them off.
- New: `PATCH /api/notification-preferences` changes only the choices sent. It accepts only those two.
- `PUT /api/notification-preferences`, which the phone app uses, no longer overwrites choices it doesn't send.
- Turning an alert off stops only the phone alert. The bell always gets it.
- Mentions by name, prices, approvals, new work orders and crew instructions ignore these choices.
- `PATCH /api/auth/me`: a name alone needs no password and can be up to 120 characters. A new password still needs the current one.

## 7. Roles and permissions

| Role | Always on | Can turn off |
|---|---|---|
| Property Manager, HOA Admin, Account Manager | New items that need you | New messages, Morning reminder |
| Board Member | When someone mentions you | New messages |
| Crew Supervisor | New jobs and instructions | Nothing |
| VRTSync Staff | A note about the bell | Nothing |
| Commercial Clients | They keep their old page | |

People can only change their own account here.

## 8. Acceptance criteria
1. "Account settings" in the top right menu opens `/app/account` for every role in the table except Commercial Clients.
2. Changing the name works without a password. The top bar shows the new name.
3. A photo shows in the top bar after it is added, and goes away when it is removed.
4. A wrong current password is refused. The right one changes it, and other devices are signed out.
5. With New messages off, a message on a work order reaches the bell but not the phone. A message that mentions that person still reaches the phone.
6. With Morning reminder off, the reminder reaches the bell but not the phone.
7. `/web/pm/account`, `/web/hoa/account`, `/web/contractor/account` and `/web/admin/account` open the new page.
8. At 390px wide nothing scrolls sideways.

## 9. Regression protection
- All other SyncHub alerts, and message bundling.
- First sign-in and choosing a password.
- The phone app's own alert settings.
- Reports, which is still an old page, with its menus and top bar.
- The Commercial Clients account page.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/account.spec.ts tests/people.spec.ts tests/portal-controls.spec.ts tests/support.spec.ts tests/staff.spec.ts`
3. In `artifacts/api-server`: the `synchub.test.ts`, `u1aUsersAccountRules.test.ts`, `serviceNotificationsPush.test.ts`, `routeStructure.test.ts`, `fileAccess.test.ts` and `livePermissions.test.ts` tests

Results before handing this over: all 2,208 server tests pass, including 3 new ones. Web tests 177 of 177. Browser tests for Account settings, Users, Contacts, staff, support and the old portal pass. Up to four tests in `dashboard.spec.ts` fail. They fail the same way on `main` without this slice. An 8 step click-through on a real database passes, with real photo uploads and password changes.
