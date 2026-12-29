# R4: Clearer SyncHub list and phone browser

**Files with this slice:** `R4-synchub-list-and-phone.patch` (the finished code), `synchub-list-phone-mockup.html` (the approved mockup) and this file.
**Area:** API server and web portal. No database change, no new package. The phone app is not changed.
**Needs:** R2, which is already merged (`main` at `1537d20`).

## 1. Objective
Make the SyncHub list easy to read and easy to use, above all on a phone browser and across many properties. This finishes the SyncHub audit list (tasks 8, 16 to 20, 23, 25 and 26). The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| All properties makes you pick a property first | All properties lists work orders under a bold heading for each property, up to three each |
| "Waiting on: You" | Says what to do: "Approve $420", "Send to a contractor" |
| On a phone, tall rows with everything stacked | One clean row: job in bold, location thin, then the next step |
| New work order is one long form on a phone | Three short steps: What, Details, Where |
| Two buttons create a work order at the top of SyncHub | One: Create in the top bar. An empty list keeps its own button |
| Work orders show "Not set" lines and empty boxes | Only what is filled in |
| The bell pulses until it is opened | It pulses for 6 seconds when something new arrives |
| Open safety issues can sit under late work | Safety comes first |
| Schedule opens with plain text | Schedule has the same navy header as the other pages |

## 3. Apply it
1. Save the patch as `/tmp/R4-synchub-list-and-phone.patch`.
2. From the repo root run `git apply --check /tmp/R4-synchub-list-and-phone.patch`, then `git apply /tmp/R4-synchub-list-and-phone.patch`.
3. If the check fails, run `git apply --3way /tmp/R4-synchub-list-and-phone.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/synchub/`.
5. Do not change the deployment type, `.replit` or any secret.

## 4. How it is built
- `GET /api/synchub/items` is new: the list across every property the person has. It takes the same filters as the one property list. It must stay registered before `/api/synchub/items/:id`.
- Its answer has `properties`: id, name, `total`, `needsMe`, `late` and up to three `items`. The cap is `PER_PROPERTY` in `api-server/src/synchub/storage.ts`.
- Properties are ordered by how many work orders need this person, then how many are late, then name. With another sort chosen, the property holding the first work order comes first.
- Each row now carries `needsMe.todo` (the words for the next step), `photoId` (the first photo this person may see), `communityId` and `communityName`.
- `Row.tsx` draws the phone row in `Mini`. The styles are at the end of `synchub.css`, under "Phone browser". The dashboard uses the same rows.
- `pages/SyncHub.tsx` remembers that a property was opened from All properties, so the way back shows only then.

## 5. UI and UX
Match the mockup. It has a Computer and Phone switch.
- **All properties, every screen size:** property heading with "2 need you · 2 late". Up to three work orders, most urgent first. With more than three, the last line reads "See all 8 at Miramonte Ranch", and adds how many hidden ones need you. That line and the heading open the property. "‹ All properties" goes back. Search and filters stay on both ways.
- **The cap applies to every filter and to search.**
- **Phone rows:** a teal label means it is your turn. Red means late or safety. The photo replaces the category icon when there is one. A phone shows one list, without the "Waiting on you" and "Everything else" headings. Computers and tablets keep those headings inside a single property.
- **Phone header:** the standard navy header. Its last line shows "8 open · 2 late", or "You're all caught up".
- **Phone filters:** category, type and sort sit behind a Filters button.
- **New work order:** the two kinds are cards with a one line explanation, and Safety is a red box. On a phone, Next checks the step before moving on, and Back keeps what was typed.
- **Small text:** nothing in SyncHub is under 12px.

## 6. Data and backend
No migration. The new list reads only properties that have work orders.

## 7. Roles and permissions
- Access rules do not change. The list across properties runs the same check for each work order as the one property list.
- VRTSync staff see all properties. Property Managers and Account Managers see the ones they are on. HOA Admins and Board Members see only their own, and have no All properties.
- Contractors never see board only details, and crews never see prices, in the new rows or labels.
- Board Members and VRTSync staff have nothing waiting on them, so they see no teal labels.

## 8. Acceptance criteria
1. As a Property Manager on All properties, each property shows no more than three work orders, and its heading shows the right counts.
2. "See all" opens that property with every work order, and "‹ All properties" goes back with the same filter.
3. A price waiting on the person reads "Approve $420", with the real amount.
4. At 390px wide nothing scrolls sideways, and every work order uses the same row.
5. At 768px and 1024px the rows line up with the status on the right.
6. On a phone, a work order can be sent through the three steps, and Next stops when something is missing.
7. The SyncHub header has no New work order button. Create in the top bar works.
8. An open safety issue sits above late work in its section.
9. Schedule shows the navy header with the property name, the contractor, the contract and its dates, and still has Contract PDF and Edit schedule for people who can use them.

## 9. Regression protection
- The one property list, its paging, search, filters, sort and the work order panel.
- Sending, pricing, approving, scheduling and finishing work orders.
- Late work and reminders from R2.
- The dashboard's work order rows, and printing a work order.

## 10. Checks
Run from the repo root and report the results:
1. `pnpm run typecheck`
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/synchub.spec.ts`
3. In `artifacts/api-server`: the `synchub.test.ts` tests

Results before handing this over: SyncHub browser tests 125 of 125, web tests 166 of 166, SyncHub server tests 78 of 78, and a 51 step click-through as six kinds of user. Four tests in `dashboard.spec.ts` fail before and after this slice. Do not change them here.

The patch also corrects one reminder test from R2 that failed when run after 5 in the evening, Denver time. The feature itself was fine.
