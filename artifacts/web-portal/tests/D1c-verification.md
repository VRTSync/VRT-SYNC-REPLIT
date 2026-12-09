# D1c — Dashboard page and sign-in to `/app`

## Scope

- Replaced the `/app` placeholder (`Home.tsx`) with the role-aware `Dashboard` page (`app/src/pages/Dashboard.tsx`) using D1a UI primitives (`PageBand`, `Tag`, `Section`, `PageLabel`, `StatStrip`, `AttentionItem`) and D1b endpoints (`/api/app/dashboard`, `/api/app/dashboard/properties`).
- Added lazy-loaded MapLibre map (`app/src/dashboard/DashboardMap.tsx`) with Mapbox raster tiles (`mapbox/light-v11` and `mapbox/satellite-streets-v12`), overview clustering and urgency-colored pins, property GeoJSON layer switching (Community / Irrigation / Trees / Snow), cooperative touch gestures, remembered layer and basemap preferences, and graceful fallbacks when `MAPBOX_TOKEN` or WebGL is unavailable.
- Updated `artifacts/web-portal/src/server.ts`:
  - Extended CSP with `worker-src 'self' blob:`, `blob:` in `img-src`, and `https://api.mapbox.com` + `https://events.mapbox.com` in `connect-src`.
  - Added `GET /app-config/map` returning `{ mapboxToken }` with `Cache-Control: no-store` for the six signed-in app roles only (`401` otherwise).
  - Switched login `roleMap` and `roleDashboard` for the six app roles to `/app`; kept `client_admin` on `/web/portfolio/dashboard` and `map_creator` on its mobile-app notice; preserved all `/web/*/dashboard` routes.
- Renamed `ROLE_DASHBOARD` to `CLASSIC_DASHBOARD` in `app/src/session.ts` and added the "Looking for the previous dashboard? Open it here" footer link.
- Added idempotent review-login script `scripts/src/create-review-logins.ts` (with `bcryptjs` in `scripts/package.json`); not run against production.
- No API-server changes, no database migrations, and no mobile app changes.

## Automated verification

| Check | Actual result |
| --- | --- |
| `pnpm --filter @workspace/web-portal run typecheck` | Passed |
| `pnpm --filter @workspace/web-portal run build` | Passed |
| `pnpm --filter @workspace/web-portal run test:server` | 38 passed, 0 failed, 0 skipped |
| `FRESH_DB_ADMIN_URL="$DATABASE_URL" bash scripts/test-fresh-db.sh` | 1,881 passed, 0 failed, 0 skipped (isolated DB created and removed) |

### Bundle sizes

- Main `/app` JS (production build): 369.51 kB raw / **110.87 kB gzipped**.
- Main `/app` JS (dev workflow build, `NODE_ENV=development`): 677.65 kB raw / **172.12 kB gzipped** (up from 158.74 kB pre-D1c dev build; **+13.38 kB gzipped**, within the 15 kB gzipped growth budget).
- Lazy map chunk (`dist/app/assets/DashboardMap-*.js`): 1,066.75 kB raw / **287.95 kB gzipped** (prod) / 1,068.01 kB raw / **288.10 kB gzipped** (dev).
- Lazy map CSS (`dist/app/assets/DashboardMap-*.css`): 69.92 kB raw / **10.10 kB gzipped**.

## Known gap (Section 7)

- Legacy `/web` map pages do not read a layer parameter from the URL. Clicking "Open full map · {Layer}" persists the active community via `persistFor(communityId)` and opens the role's `/web` map page on that property, without preselecting the layer.

## Manual verification checklist

- [ ] Sign in as each of the six app roles (`admin`, `property_manager`, `hoa_admin`, `hoa_member`, `contractor_manager`, `contractor`) and confirm landing on `/app` Dashboard.
- [ ] Sign in as `client_admin` (lands on `/web/portfolio/dashboard`) and `map_creator` (sees "no portal access" message).
- [ ] Verify header band copy for staff overview, PM overview, AM overview, HOA Admin property scope, Crew Supervisor property scope ("Here is your day at ..."), and Board Member ("Read-only access" pill, no action buttons).
- [ ] Verify overview map pins: urgency colors for non-staff, navy for staff, cluster zoom, popup "Open property" switching to property scope and updating the top-bar switcher + recent properties list.
- [ ] Verify property map: layer tabs hide empty layers, GeoJSON overlays render on Mapbox tiles, `StatStrip` updates per layer, Map/Satellite toggle and selected layer persist across reload, and "← All properties" returns multi-property users to overview.
- [ ] Verify HOA Admin and Board Member never see the word "Overdue" anywhere on `/app`.
- [ ] Verify Crew Supervisor sees no prices or invoice amounts anywhere on `/app`.
- [ ] Verify tablet (600–1099 px) and phone (< 600 px) layout order: Needs you, Map, Coming up, Your properties, Tile grid ("Everything in VRTSync"), Recent activity; confirm touch scrolling is not trapped by the map.
- [ ] Confirm zero CSP console errors on `/app` and on legacy `/web` map, pin picker, and Xeriscape planner pages.
- [ ] Confirm `/app` loads cleanly with `MAPBOX_TOKEN` unset and shows "The map is unavailable right now."
- [ ] Confirm "Looking for the previous dashboard? Open it here" reaches each role's `/web/*/dashboard`.
- [ ] Confirm Randy's post-merge run of `create-review-logins` against the target database creates/updates `review.pm@vrtsync.test` and `review.am@vrtsync.test` idempotently.
