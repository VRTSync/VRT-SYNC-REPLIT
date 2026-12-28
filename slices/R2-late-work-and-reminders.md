# R2: Late work and reminders

**Files with this slice:** `R2-late-work-and-reminders.patch` (the finished code), `synchub-reminders-mockup.html` (the approved mockup) and this file.
**Area:** API server and web portal. No database change. The phone app is not changed.
**Needs:** R1, MP8 and ML1, which are already merged (`main` at `6eb74fa`).

## 1. Objective
A work order that is late or stuck should say so, and the person holding it up should be reminded without anyone having to chase. This is task 4 in the SyncHub audit. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| A job planned for last week still says "Scheduled" | It says "Late" in red, with the date that was missed |
| Nothing shows how long something has waited | From day 2, the list and the work order show how many days |
| SyncHub sends no reminders | One alert each morning per person and property, with a phone alert |
| A job with a date still ahead sits in the Account Manager's "Needs me" | It leaves, and comes back on the day |
| A new date on a late job tells nobody | The Property Manager and HOA Admin are told, with the reason |

## 3. Apply it
1. Save the patch as `/tmp/R2-late-work-and-reminders.patch`.
2. From the repo root run `git apply --check /tmp/R2-late-work-and-reminders.patch`, then `git apply /tmp/R2-late-work-and-reminders.patch`.
3. If the check fails, run `git apply --3way /tmp/R2-late-work-and-reminders.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/synchub/`.
5. Do not change the deployment type, `.replit` or any secret.

## 4. How it is built
- `api-server/src/synchub/reminders.ts` holds the rules (`remindersFor`), the sending (`sendReminders`) and the timing (`remindIfDue`).
- Each reminder is saved in the work order's history as a `reminded` event. That record is what stops a second one, so the check is safe to run at any time and on more than one server.
- The live app runs on Autoscale and sleeps when nobody uses it. Timers alone would miss mornings. So the check runs when the server starts, every 10 minutes while it is awake, and on incoming requests, at most once every 10 minutes. Do not remove the request check in `index.ts`.
- Nothing is sent before 8 in the morning or after 8 at night, Denver time. A morning the server slept through is made up the next time it is awake in those hours.
- `synchub/steps.ts` finds when a work order last changed hands. Messages and reminders do not restart the count.

## 5. When reminders go out

| What is happening | Who | When |
|---|---|---|
| Needs a contractor | Property Manager | After 2 days, then every 3 |
| Not acknowledged, needs a price, or needs a date | Account Manager | After 2 days, then every 3 |
| Price at or under the limit | Property Manager | After 2 days, then every 3 |
| Price over the limit | Property Manager until reviewed, then the HOA Admin | After 2 days, then every 3 |
| Work is done, invoice missing | Account Manager | After 2 days, then every 3 |
| Planned date has passed | Account Manager | The next morning, then every 3 days |
| Still not done after the planned date | Property Manager | Day 3, then every 3 days |

- **Weekends:** weekend days do not count and nothing goes out. A job missed on Friday gets its first reminder on Monday.
- **Snow:** same waits, but weekends count.
- **Safety issues:** the next morning, then every day, weekends included. When a safety job is late, both sides hear the next morning.
- **No Property Manager on the property:** those reminders go to the HOA Admin.

## 6. UI and UX
Match the mockup.
- **List:** a Late filter that appears only when something is late, red Late status, and days next to "Waiting on". Late work sorts above other open work.
- **Work order:** the next step card says how late it is or how long it has waited, and when VRTSync last sent a reminder.
- **Change the date:** on a late job it names the missed date and asks "What happened?" (optional).
- **Dashboard:** Needs you says how late a job is.
- **Alerts:** an alert for one work order opens it. An alert for several opens the list for that property.

## 7. Roles and permissions
- Reminders go only to active Property Managers, HOA Admins and Account Managers on that property. Account Managers must belong to the contractor who has the job.
- Crews, Board Members and VRTSync Staff get none.
- A contractor never sees that the Property Manager or HOA Admin was reminded. Crews see no reminder history.

## 8. Checks to run
- `artifacts/api-server`: `pnpm run typecheck`, `pnpm run build`, and `src/synchubReminders.test.ts`, `src/synchub.test.ts` and `src/appDashboard.test.ts` against a test database, never the live one.
- `artifacts/web-portal`: `pnpm run typecheck`, `pnpm run build`, `pnpm run test:server` (166 pass).
- `npx playwright test tests/synchub.spec.ts` if a browser is available. If it is not, say so and do not mark it as passed.

## 9. Acceptance criteria
- [ ] A work order whose planned date was yesterday says Late in the list and on its page.
- [ ] The Late filter appears with it and disappears when nothing is late.
- [ ] A work order waiting 2 days or more shows the number of days.
- [ ] Two stuck work orders on one property make one alert, not two.
- [ ] Restarting the server the same day sends nothing again.
- [ ] Setting a new date clears Late, removes the job from "Needs me", and sends the Property Manager and HOA Admin one alert each.
- [ ] Reminders appear in the work order's history.

## 10. Must keep working
Every SyncHub action, price privacy, crew views, existing alerts and their 15 minute grouping, unread counts (reminders do not mark anything unread), the 14 day automatic close, contract Schedule lateness, the dashboard and the Map.
