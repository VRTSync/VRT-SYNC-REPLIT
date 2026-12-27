# ML1: Map layers and work categories

**Files with this slice:** `ML1-map-layers.patch` (the finished code) and this file.
**Area:** web portal, API server, database (migration `0037_layer_groups.sql`) and `lib/layer-colors`. The phone app is not changed.
**Needs:** R1 and MP8 merged first. The patch does not apply without them.
**Reference:** the approved map layers mockup, `D6-map-layers.html`.

## 1. Objective
Give the Map room for pools, asphalt, buildings, garages, dumpsters and whatever comes next. Layers sit in eight groups, in the same order everywhere, and work orders and contracts use the same eight names. The patch is finished and tested. Apply it as it is. Do not rewrite or restyle it.

## 2. What exists today and what changes

| Today | After this slice |
|---|---|
| Four groups: Community, Irrigation, Trees, Snow | Eight: Landscape, Trees, Irrigation, Snow, Buildings, Pavement, Amenities, Site items |
| Layers show the name of the uploaded file | Every property shows the same standard names |
| Landscape holds lawn, native grass and beds | It also holds **Annual beds / planters**, drawn as an area or a point |
| Pet stations sit in Community | They sit in Site items |
| No way to find a unit | Typing "Unit 204" in Find opens its building and marks the unit |
| Four work categories | Eight, with icons, already chosen from the item tapped on the Map |
| The upload page has its own fixed list of types | It reads the shared list |
| A new type needs code in several places | VRTSync Staff add it once under Layers, Layer types |

## 3. Apply it
1. Confirm R1 and MP8 are merged. If either is missing, stop and say so.
2. Save the patch as `/tmp/ML1-map-layers.patch`.
3. From the repo root run `git apply --check /tmp/ML1-map-layers.patch`, then `git apply /tmp/ML1-map-layers.patch`.
4. If the check fails, run `git apply --3way /tmp/ML1-map-layers.patch`. If conflicts remain, stop and report the file names. Do not rebuild the change by hand.
5. If another migration already uses number 0037, stop and report it. Do not renumber it yourself.
6. Run `pnpm run typecheck:libs` so the shared libraries rebuild, then run the migration the usual way.
7. Add this file to `slices/`.

## 4. How it is built
- `lib/layer-colors` holds `LAYER_GROUPS`, the one list of groups, labels, colors and work categories. Do not add another copy.
- `asset_types` is the list of types. It gains a `color` column. The map gets names and colors with `GET /api/communities/:id/map-items`, in a new `types` field.
- Pet stations keep `layer_key = 'community'` in the database because the phone app looks for them there. `groupOf()` shows them under Site items. Do not move the stored rows.
- A building is one shape. Its units are one detail called `units`, such as `201-208, 301`. An uploaded file can carry `units` in its properties. Numbers typed in the app are never replaced by a later upload.
- Flat shapes are drawn from the ground up: pavement, lawn, native grass, beds, garages, buildings, clubhouse, pool, then snow areas.
- The new groups start switched off. Empty groups and types are hidden from the Layers list.

## 5. UI and UX
- **Layers:** eight group cards, then "Also on the map" with Work orders, Property line and Animations.
- **Building details:** unit numbers in a grid. VRTSync Staff also get a **Unit numbers** box with Save on buildings, garages and mailboxes. This box is the one thing not in the mockup. It is there because units need somewhere to be typed.
- **New work order:** eight icon cards, four across on a computer and two across on a phone.
- **Layer types window** (VRTSync Staff): every group and type, and Add a type with Name, Group, Drawn as and Color.
- **Dashboard map:** a tab for each group that has something mapped. The Open work counts keep the first four and add a new one only when it has open work.
- The work order pin icon is now one size for every category.

## 6. Data and API
- Migration `0037` adds four values to `service_category` (`buildings`, `pavement`, `amenities`, `site`), the `color` column and 14 new types. It is safe to run twice. It changes no existing rows.
- `POST` and `PATCH /api/asset-types` accept `color` and refuse a group outside the eight.
- Checking an uploaded file no longer warns that every polygon is the wrong shape.

## 7. Roles and permissions
- Layer types, Unit numbers and layer colors: VRTSync Staff only. The API already refuses everyone else.
- Everyone who can see the Map sees the new groups. Who can send a work order does not change.
- Routing is the same rule as before: the order goes to the contractor with that category in their contract. If nobody has it, it waits for someone to choose.

## 8. Checks to run
- From the repo root: `pnpm run typecheck:libs`
- `artifacts/web-portal`: `pnpm run typecheck`, `pnpm run build`, `pnpm run test:server` (165 pass)
- `artifacts/api-server`: `pnpm run typecheck`, `pnpm run build`, and `src/layerTypes.test.ts`, `src/appDashboard.test.ts`, `src/synchub.test.ts`, `src/mapPage.test.ts` against a test database, never the live one.
- `npx playwright test tests/map.spec.ts tests/synchub.spec.ts` if a browser with WebGL is available. If it is not, say so and do not mark it as passed.

## 9. Acceptance criteria
- [ ] The Layers list says Landscape, not Community, and shows no file names.
- [ ] The upload page offers all eight groups, and Landscape includes Native Grass and Annual Bed.
- [ ] An uploaded pool, building, dumpster or annual bed appears in the right group with its own color, and only on that property.
- [ ] After typing `201-208` in Unit numbers on a building, "Unit 204" in Find opens that building with 204 marked.
- [ ] Tapping a pool, then New work order here, has Amenities chosen.
- [ ] The contract editor offers all eight categories, and an order goes to the contractor who has its category.
- [ ] VRTSync Staff can add a type once and use it on any property. Nobody else sees the Layer types button.
- [ ] The opening flight, the line drawing itself, the shadow outside it, the zooming and the highlight ring look the same as before.

## 10. Must keep working
Every existing layer, color and item, the Water, Trees, Snow, Work and Services views, contracts and work orders already saved, the Schedule, the dashboard, staff community pages, irrigation uploads and the phone app's map. The phone app won't show the new groups until its own overhaul. A service in a new category shows there with a leaf icon.