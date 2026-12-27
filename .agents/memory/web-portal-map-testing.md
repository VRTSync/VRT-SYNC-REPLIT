---
name: Map renderer 'ready' event semantics
description: Why page code must treat the shared map renderer's 'ready' event as late/replayable, never as "page just loaded".
---

## Rule
Any consumer of the shared map renderer's `ready` event must treat it as "data applied (possibly late or again)", not "page just loaded". Handlers must never unconditionally reset UI state (active tab, sub-layer selections, category) or refit the viewport; first-load behaviour must be single-shot, and later `ready` must restore the user's current selections without a refit. Listener/overlay registration belongs in the page-render path, never inside a `ready` handler (a re-emitted `ready` would attach duplicates).

**Why:** the leaflet iframe announces readiness on a retry schedule (up to several seconds), so `ready` can arrive after the user has already switched tabs, toggled sub-layers, or panned — an unconditional reset replays first-load behaviour and destroys their state. This caused the branch-detail "snaps back to Summary" defect.

**How to apply:** guard first-load behaviour with a single-shot flag scoped to the page render; on later `ready`, reapply the current tab/category/sub-layer state using the non-fitting restore options; register DOM listeners once in the render path.

## Related gotcha
`use.executablePath` at the top level of a Playwright test config is silently ignored — it must live under `use.launchOptions`.

Custom layers are not part of the renderer's fetched `_mapLayers`, so `fit()` cannot derive their bounds. Consumers that display only custom geometry must calculate its bounds and send `fitBounds` explicitly. Set `directTap: true` when custom features should select immediately rather than opening the standard detail popup.

## Development-preview CSP warnings
Distinguish application handlers from development-preview injected handlers before diagnosing map iframe CSP errors.

**Why:** the preview can inject a devtools script with an HTML `onerror` attribute into map/pin-picker iframes. This triggers the portal's strict `script-src-attr 'none'` even when the application sources and generated map documents contain no inline handlers. Browser violation events may have empty sourceFile/sample fields.

**How to apply:** inspect the affected frame's runtime DOM and capture securitypolicyviolation events. Attribute only warnings whose injected element was actually inspected; do not infer every role's warning has the same origin. Keep the CSP unchanged and separately verify published behavior after user publishing.

## Map lifecycle checks
Run browser specs against a local production-mode portal build, not the development workflow's assets.

**Why:** React development Strict Mode replays map setup and cleanup, doubling the creation counter even on an untouched map. Do not relax lifecycle assertions. For consecutive selections at equal zoom, wait for the camera to finish before checking its center.

On mobile, verify the first tap immediately after dragging, not just isolated taps. **Why:** In the managed Chromium touch environment the first tap after a captured drag delivered pointerdown, pointerup and touchend to the correct button but no click, even with touch-action manipulation.

## Map instance counts require the production build
The portal workflow rebuilds in development mode on restart. React StrictMode then mounts the map twice even in browser fixtures reading dist.

**Why:** The same map-count tests observed two instances with the development bundle and one with the production bundle, without source changes.

**How to apply:** After restarting the portal, build the web bundle with NODE_ENV=production before running the map browser suite. Do not weaken the one-instance assertions.
