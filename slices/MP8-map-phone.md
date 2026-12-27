# MP8: The Map in a phone browser

**Files with this slice:** `MP8-map-phone.patch` (the finished code) and this file.
**Area:** web portal only (`artifacts/web-portal`). No API, database, permission or phone app changes.
**Needs:** MP7, which is already in the repo. It applies before or after R1.
**Reference:** the approved phone Map mockup, `D5-map-phone.html`.

## 1. Objective
On a screen under 600 px wide, the map fills the page with one bar at the bottom. Everything else opens only when asked for. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today on a phone | After this slice |
|---|---|
| The computer's card, bar and tool buttons squeezed onto a small screen | One bar: the view and one line about it, the list, Find, and More |
| Six small view buttons | Tap the view name for large tiles |
| The list is always open and covers the property | It opens as a sheet, and the property moves up so all of it still shows |
| A large item panel covers the map | A small card with New work order here and Details |
| Zoom buttons and a row of tools | One round button brings back the whole property |

It also fixes one tablet bug from MP7: tapping the word "Present" did nothing.

## 3. Apply it
1. Save the patch as `/tmp/MP8-map-phone.patch`.
2. From the repo root run `git apply --check /tmp/MP8-map-phone.patch`, then `git apply /tmp/MP8-map-phone.patch`.
3. If the check fails, run `git apply --3way /tmp/MP8-map-phone.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/`.

## 4. How it is built
- `map/Phone.tsx` holds the bar, the sheets, the view tiles and the More menu. `usePhone()` follows the 599 px width that the styles already use.
- `Property.tsx` builds the list once and shows it in the computer's card or the phone's sheet. There is no second copy of any view.
- `padding()` in `motion.ts` has new phone values, already written into `slices/MAP-motion.md`.
- While a sheet is open, the Mapbox and OpenStreetMap credit moves to the top of the map so it can still be read. Do not hide it.

## 5. Only on the computer and tablet
Present, circle, measure, Edit map, the Suggestions button, setting the snow order, full screen, zoom buttons and the year slider. A staff alert about a suggestion still opens it on a phone.

## 6. Roles and permissions
No change. Buttons follow the same `can` values from the API. The Crew Supervisor has no New work order button.

## 7. Checks to run
From `artifacts/web-portal`:
- `pnpm run typecheck`
- `pnpm run build`
- `pnpm run test:server` (159 pass)
- `npx playwright test tests/map.spec.ts` (66 pass) if a browser with WebGL is available. If it is not, say so and do not mark it as passed.

## 8. Acceptance criteria
- [ ] At 390 and 360 wide, the map opens with one bar and one round button, and nothing is cut off.
- [ ] Every view opens from the tiles, and the sheet closes by itself.
- [ ] Opening the list keeps the whole property in sight above it.
- [ ] Find flies to an item and shows the small card. Details shows the rest, and it scrolls.
- [ ] New work order here opens the form with the item and spot filled in.
- [ ] Tapping the X, pulling the sheet down, or tapping the map closes a sheet.
- [ ] Turning a phone sideways shows the wider layout, and turning it back returns the bar.
- [ ] The opening flight, the line drawing itself, the shadow outside it, the zooming and the highlight ring look the same as before.

## 9. Must keep working
The whole computer and tablet Map, map links from SyncHub, suggestions, notes and photos, and the dashboard map.
