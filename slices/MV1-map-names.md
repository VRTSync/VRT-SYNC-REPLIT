# MV1: Map names

**Files with this slice:** `MV1-map-names.patch` (the finished code), `map-views-mockup.html` (the approved mockup) and this file.
**Area:** Web portal only. No API change, no migration, no new package, no new secret. The phone app is not changed.
**Needs:** AC1, which is already merged. The patch was checked against `main` at `55ded6d`.

## 1. Objective
Give the Map one set of names: Overview, Community, Irrigation, Trees, Snow, Work. Add the Community view and remove the Services view. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| The bar says Overview, Water, Trees, Snow, Work, Services | Overview, Community, Irrigation, Trees, Snow, Work |
| Water | Irrigation. It works the same |
| No view for lawn, beds and site items | Community shows them. Click a line to show only that on the map |
| Services view, and a Services tile on Overview | Both removed. Services stay on the Schedule page |
| Lawn and Beds tiles filter the Overview | They open Community with only that showing |
| Layers tab says Landscape, Trees, Irrigation, Snow, Site items and so on | Community, Irrigation, Trees, Snow. Landscape, Site items and the rest are headings inside Community |

## 3. Apply it
1. Save the patch as `/tmp/MV1-map-names.patch`.
2. From the repo root run `git apply --check /tmp/MV1-map-names.patch`, then `git apply /tmp/MV1-map-names.patch`.
3. If the check fails, run `git apply --3way /tmp/MV1-map-names.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
4. Add this file to `slices/` and the mockup to `docs/mockups/`.
5. Do not run `drizzle-kit push`. Do not change the deployment type, `.replit` or any secret.

This slice has no database change.

**This patch removes code on purpose:** `artifacts/web-portal/app/src/map/views/Services.tsx` and its test.

## 4. How it is built
All in `artifacts/web-portal`:
- `app/src/map/views/Community.tsx`: the new view.
- `app/src/map/kinds.ts`: which layers belong to each view.
- `app/src/map/useViews.ts`, `Property.tsx`, `Dock.tsx`, `Phone.tsx`, `Present.tsx`, `tour.ts`, `engine.ts`, `motion.ts`, `print/maps.ts`: the new names.
- `app/src/map/panels/Layers.tsx` and `Overview.tsx`: the Layers tab and the tiles.
- `app/src/dashboard/layers.ts` and `public/portal/portal-router.js`: links into the Map.

## 5. UI and UX
Match the mockup.
- Community holds everything that isn't irrigation, trees or snow. New types such as pool, asphalt and buildings appear there by themselves once they are mapped.
- Headings show inside Community only when more than one kind of thing is mapped.
- A view with nothing mapped stays hidden, as today.
- The animations, automatic zoom, property outline and the shadow outside it do not change.

## 6. Data and backend
None. Layer records keep their stored keys. The eight work order and contract categories do not change.

## 7. Roles and permissions
No change. Everyone who can open the Map gets the same names. Each person still sees only the layers and work orders they could see before.

## 8. Acceptance criteria
1. On Miramonte Ranch the bar reads Overview, Community, Irrigation, Trees, Snow, Work.
2. Community lists Lawn, Beds and Pet stations. Clicking Lawn shows only lawn. Clicking it again shows everything.
3. The Lawn and Beds tiles on Overview open Community with only that showing.
4. There is no Services button or tile on the Map.
5. The Layers tab shows Community, Irrigation, Trees and Snow.
6. An old link with `view=water` opens Irrigation.
7. The Dashboard's Community and Irrigation layers open the matching view on the Map.
8. On a phone, "What do you want to see?" shows the same six names.

## 9. Regression protection
- The opening animation, Present and Print.
- Step through zones, the snow route, and the year slider under Work.
- Suggest a change, item details and work orders from the Map.
- The Schedule page.

## 10. Checks
Run and report the results:
1. `pnpm run typecheck`. The phone app has known errors in `PinDropSheet.tsx`, `useColors.ts` and `packStorage.ts` from before this slice. There should be no others outside the phone app.
2. In `artifacts/web-portal`: `pnpm run build`, `node --test tests/*.test.mjs` and `npx playwright test tests/map.spec.ts tests/dashboard-map-preview.spec.ts tests/portal-controls.spec.ts`

Results before handing this over: web tests 178 of 178. The browser tests for the Map, the dashboard map and the old portal pass. Up to four tests in `dashboard.spec.ts` fail. They are the same ones that failed before this slice. A 34 step click-through of the Map on a real database passes, as every kind of user. The API is not touched, so its tests were not run again.
