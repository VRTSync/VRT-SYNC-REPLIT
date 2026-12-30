# HF1: Hot fix. Clicking anything on the map blanks the page

**Files with this slice:** `HF1-map-click-crash.patch` (the finished code) and this file.
**Area:** Web portal only. No API change, no migration, no new package, no new secret.
**Needs:** Nothing. It applies before or after MV1 (Map names) and PF1 (Portal fixes).

## 1. Objective
Clicking a mapped item can turn the whole portal into a blank page. This was reproduced on the live site at Miramonte Ranch as VRTSync Staff. Fix it for every user type, and make sure one broken page can never blank the whole portal again. The patch is finished and tested. Apply it as it is.

## 2. What was wrong
Shapes from Google Earth carry three numbers for every point: longitude, latitude and height. The map code read them as pairs. The numbers fell out of step, the map was told to go to a place that does not exist, and the page stopped.

15 of the 26 live properties have shapes like this. The code is shared, so every user type was affected, not only staff. The earlier tests used shapes without heights, which is why they passed.

## 3. Apply it
1. Save the patch as `/tmp/HF1-map-click-crash.patch`.
2. From the repo root run `git apply --check /tmp/HF1-map-click-crash.patch`, then `git apply /tmp/HF1-map-click-crash.patch`.
3. If the check fails, run `git apply --3way /tmp/HF1-map-click-crash.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/`.
5. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

## 4. What changes
- `app/src/map/data.ts`: heights are dropped when a layer's shapes load, and `coords()` reads each point as one point, whatever its length.
- `app/src/map/engine.ts`: the camera ignores a point that is not a real number.
- `app/src/ui/PageGuard.tsx` (new) and `app/src/App.tsx`: if a page breaks, the menu and top bar stay, with a "Load it again" button in place of a blank window. Going to another page clears it.
- `tests/map.test.mjs`: a test with heights on points, lines and areas.

## 5. UI and UX
Nothing looks different unless a page breaks.

## 6. Data and backend
Nothing stored changes. The shapes keep their heights in the database.

## 7. Roles and permissions
No change.

## 8. Acceptance criteria
1. As VRTSync Staff at Miramonte Ranch, clicking a lawn, a bed, a snow area, a tree, a zone and a controller opens its panel, and the map moves to it.
2. The same works as a Property Manager, HOA Admin, Board Member, Account Manager and Crew Supervisor.
3. Starting a work order from a lawn or a bed puts its pin on that spot.

## 9. Regression protection
- The map opening, the view buttons, Present and Print.
- Moving between pages keeps each page's own state.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build` and `node --test tests/*.test.mjs`

Results before handing this over: map, SyncHub, staff and invoice browser tests all pass, and web tests 178 of 178. On a test copy with shapes like the live ones, the old code broke on the first few clicks. With the fix, 224 clicks and links as all six user types, at computer, tablet and phone size, gave no errors.
