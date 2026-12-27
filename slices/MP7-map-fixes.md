# MP7: Fix the Map page: moving, clicking, and the look of the approved mockup

**Files with this slice:** `MP7-map-fixes.patch` (the finished code) and this file.
**Area:** web portal only (`artifacts/web-portal`). No API, database, permission or phone app changes.
**Reference:** `docs/mockups/D4-map.html` and `slices/MAP-motion.md`.

## 1. Objective
The Map works, but four things are wrong on the live site. The attached patch fixes them. It was written against `3f3c2d0` and has been tested, so apply it as it is. Do not rewrite it or restyle it.

## 2. What is wrong today and why

| Problem | Cause | Fix |
|---|---|---|
| Dragging and scrolling the map barely works. A 300 px drag moves it 9 px | `useEngine.ts` calls `map.stop()` on every `dragstart` and `wheel`. That resets MapLibre's own gesture, so it cancels the drag it is reacting to | Those listeners are removed. MapLibre already ends a flight when a person grabs the map |
| Hovering or clicking items on the map sometimes does nothing | After the badge layers are redrawn, MapLibre 5.24 can throw "Out of bounds" from `queryRenderedFeatures`, and the whole lookup is lost | `hit()` in `engine.ts` finds badges by distance and asks MapLibre only about shapes and trees |
| Buttons on the right are cut off, bottom bar icons are different sizes, the card looks plain | The panels were not built from the mockup's markup and styles | The mockup's own markup and CSS: `styles/map-look.css`, `map/icons.tsx`, `map/panels/Rows.tsx` |
| The bottom of the property sits behind the bottom bar, and plow areas are invisible in Snow | Bottom room was 90 px. The default plow color is a gray that matches asphalt | Bottom room is 112 px (176 in Work). Snow draws plow areas in `#7fb0f5`. The saved layer color is not changed |

## 3. Apply it
1. Save the patch as `/tmp/MP7-map-fixes.patch`.
2. From the repo root run `git apply --check /tmp/MP7-map-fixes.patch`, then `git apply /tmp/MP7-map-fixes.patch`.
3. If the check fails, run `git apply --3way /tmp/MP7-map-fixes.patch`. If there are still conflicts, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/`, and update the "Desktop" row in `slices/MAP-motion.md`: bottom is 112, and 176 in Work.

## 4. What changes on screen
- **Top right:** Suggestions, Edit map and Present in one row for VRTSync Staff. Everyone else gets Suggest a change and Present. The Crew Supervisor still has no Present.
- **Right edge:** one white group of icons: map style, circle, measure, full screen. Zoom in, zoom out and whole property sit in a second group at the bottom right. Every icon has a label for hover and screen readers.
- **Bottom bar:** all icons 19 px.
- **Left card:** heading and tabs stay put while the list scrolls. Number tiles have icons. Layers use switches in cards. Find, Water, Trees, Snow, Services and Work use the mockup's rows.
- **Water:** question marks typed into zone types are left out, so "pop ups???" counts as "pop ups". The saved record is not changed.
- **Item card:** zones are listed with their type. Directions and Copy link are icons.
- **Staff only:** "Suggest a change" is no longer in the top row, because staff have Suggestions and Edit map there. It is still on every item card and in Find.

## 5. Phone browsers
This slice only keeps the current phone layout tidy. A smaller phone layout is being approved separately. Do not start it here.

## 6. Roles and permissions
No change. Buttons still follow the same `can` values from the API.

## 7. Checks to run
From `artifacts/web-portal`:
- `pnpm run typecheck`
- `pnpm run build`
- `pnpm run test:server` (159 pass)
- `npx playwright test tests/map.spec.ts` if a browser with WebGL is available. If it is not, say so in the report and do not mark it as passed.

## 8. Acceptance criteria
- [ ] A slow 300 px drag moves the map 300 px, and the map stays where it is let go.
- [ ] Scrolling zooms steadily toward the pointer and never jumps back.
- [ ] Grabbing the map while it is flying takes over at once.
- [ ] Clicking a tree, a bed, a zone and a controller on the map opens its card, every time, after switching views several times.
- [ ] At 1920, 1440, 1280 and 1024 wide, nothing is cut off and nothing overlaps.
- [ ] All of Miramonte Ranch shows above the bottom bar.
- [ ] Snow shows plow areas in blue and shovel areas in pink.
- [ ] The opening, the line, the shadow outside it, the zooming and the highlight ring look the same as before.

## 9. Must keep working
The once a day opening and Skip, all six views, circle, measure, Present, suggestions, notes and photos, New work order from an item or a circle, map links from SyncHub, All properties, and the dashboard map.