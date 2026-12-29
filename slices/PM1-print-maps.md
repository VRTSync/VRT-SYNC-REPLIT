# PM1: Print a map

**Files with this slice:** `PM1-print-maps.patch` (the finished code), `map-print-mockup.html` (the approved mockup) and this file.
**Area:** Web portal map page, two API routes and one new table. No new package. The phone app is not changed.
**Needs:** R4, which is already merged. The patch was checked against `main` at `79fb5f8`.

## 1. Objective
Let people put a property's map on paper: a PDF to email or a page from the printer, with a legend, notes, a north arrow and a scale bar. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it, and do not add a PDF package.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| The map cannot be printed | A Print button beside Present, and Print map in the phone's More menu |
| Snow maps for crews are made by hand outside VRTSync | A snow map with sizes, notes and an orange "Important" box in a minute |
| Zones can only be read on a screen | An irrigation map with close-ups and a zone checklist to write on |

## 3. Apply it
1. Save the patch as `/tmp/PM1-print-maps.patch`.
2. From the repo root run `git apply --check /tmp/PM1-print-maps.patch`, then `git apply /tmp/PM1-print-maps.patch`. It includes three small font files, so use `git apply`, not `patch`.
3. If the check fails, run `git apply --3way /tmp/PM1-print-maps.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. The migration `0038_map_print_notes.sql` runs by itself when the API starts, like the ones before it. Do not run `drizzle-kit push`.
6. Do not change the deployment type, `.replit` or any secret.

## 4. How it is built
Everything is in `artifacts/web-portal/app/src/map/print/` and loads only when someone prints.
- `content.ts` picks what each map shows, from the same data as the map on screen.
- `layout.ts` turns that into pages: positions in points, with no browser needed. The same pages are drawn by `Paper.tsx` (preview and browser printing) and by `pdf.ts` (the PDF), so they always match.
- `photo.ts` draws the satellite picture off screen with MapLibre, at 190 dots per inch. Pictures come from the same Mapbox source as the map (`basemap.ts`).
- `pdf.ts` writes the PDF itself. It needs only shapes, text and pictures, so a package was not worth adding. Text stays real text.
- `inter-400.ttf`, `inter-700.ttf` and `inter-800.ttf` are the app's own Inter font cut down to 17 KB each (SIL Open Font License). `fonts.ts` holds their letter widths. Change both together or neither.

## 5. UI and UX
Match the mockup.

| Map | Shows |
|---|---|
| Whole property | Everything mapped except irrigation and snow, with sizes and counts |
| Irrigation | Clocks in their own colors, zones, valves and backflows. Never pipes. Zone numbers show on close-ups |
| Trees | Colored by kind, with counts |
| Snow | Plow and shovel areas with sizes, and the clearing order when one is set |
| Open work | Numbered work orders with a matching list, safety first. Ones with no spot are listed as "Not on the map" |

- Opens on the view the person was looking at. Maps with nothing on them can't be picked.
- Paper: Letter or 11 × 17, sideways or upright. Background: photo, light photo or no photo. Close-ups: none, 2, 4 or 6. Checklists for irrigation, snow and open work.
- On paper the area outside the property fades to white, not dark, to save ink. Anything mapped outside the line still prints in full color.
- Letter is the starting choice. Each person's choices are remembered in their browser.
- Every page has the property, the map, the date, the page number, who prepared it and the picture credit. The Mapbox logo and credit must stay on every page with a photo.
- Phone: maps in a row to swipe, the preview, and settings under "Paper and details". The button opens the phone's share menu when it has one.
- The Print button appears once every layer has loaded, so a page never goes out with a layer missing.

## 6. Data and backend
- New table `map_print_notes`: one row for each property and map, with `callout` (up to 120 letters), `notes` (up to 600), who changed it and when.
- `GET /api/communities/:id/map-print` returns `{ canSave, maps }`. A map nobody has changed is left out, and the page uses the starting words in `maps.ts`.
- `PUT /api/communities/:id/map-print/:map` saves one map's words.

## 7. Roles and permissions
- Everyone who can open the map can print it. The paper holds only what that person can already see. A Crew Supervisor's open work map has only their own jobs.
- VRTSync staff, Property Managers and Account Managers on the property can change the saved words. For everyone else, changes stay on that one print. The API enforces this.
- Prices, messages, notes on items and suggestions are never printed.

## 8. Acceptance criteria
1. As a Property Manager at Miramonte Ranch, Print opens from the map, and each of the five maps shows a preview with the satellite picture.
2. Download PDF saves "Miramonte Ranch Snow removal map.pdf". It opens at the right paper size with sharp text.
3. On an 11 × 17 or Letter page printed at 100%, the scale bar measures right against the map.
4. Words typed by a Property Manager are there when an Account Manager prints the same map. Words typed by an HOA Admin are not saved.
5. Close-ups on the irrigation map show zone numbers, and the zone checklist has every zone.
6. With no satellite picture, the window says so and No photo still prints.
7. At 390px wide nothing scrolls sideways except the row of maps.
8. Escape or the close button goes back to the map as it was.

## 9. Regression protection
- The map: opening, views, layers, tools, Present, suggestions and the phone sheets.
- Printing a work order from SyncHub.
- The snow clearing order.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/map.spec.ts`
3. In `artifacts/api-server`: the `mapPage.test.ts` and `routeStructure.test.ts` tests

Results before handing this over: server tests 2,196 of 2,196 plus 14 of 14 for the map page, web tests 177 of 177, map browser tests 71 of 71, and click-throughs of the map (34 steps) and SyncHub (51 steps).
