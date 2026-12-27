# Map Motion and Look: Build It Exactly Like the Mockup

Written Dec 25, 2026. **Paste this with MP2, MP3, MP4 and MP5.**

Randy, Dec 25: the way the mockup animates, zooms by itself, and highlights outlines and selected items is **very important and must be built that way**.

**Tell Replit:** these numbers are copied from the approved mockup, `docs/mockups/D4-map.html`. They are requirements, not suggestions. For motion, camera, outlines, highlights and markers, **this document wins over the slices and the mockup's look wins over your own taste**. Don't swap in MapLibre's default markers, popups, easing or colors. If something can't be done as written, stop and report it.

## 1. Camera

Every move uses one function, `flyTo` with `curve: 1.3`, `essential: true`, no pitch and no bearing. MapLibre: `minZoom 10`, `maxZoom 21`.

**Every move leaves room for the open panels**, so what you picked is centered in the part of the map you can see:

| Size | top | bottom | left | right |
| --- | --- | --- | --- | --- |
| Desktop | 60 | 112 (176 in Work, for the slider) | 330 with the left card open, 30 closed | 400 with the right panel open, 40 closed |
| Phone | 26 | Sheet open: 62% of the map height, at most 440, plus 16. Item card: 300, at most 45%. Otherwise 112 | 12 | 12 |
| Present | 30 | 130 | 20 | 20 |

| What happens | Where the camera goes | Time |
| --- | --- | --- |
| Show the whole property | Fits the outline with 6% extra width and 4% extra height | 1100 ms |
| Change view | Whole property | 1100 ms |
| Click a tree or a point | Centered on it, zoom 18.5 | 1300 ms |
| Click an area up to 9,000 sq ft | Center of it, zoom 18.2 | 1300 ms |
| Click an area over 9,000 sq ft | Center of it, zoom 17.3 | 1300 ms |
| Click a controller | Fits the controller and all its zones, never closer than 18.4 | 1300 ms |
| Click a work order | Its pin, zoom 18.5 | 1300 ms |
| Open a suggestion | Its spot, zoom 18.7 | 1300 ms |
| Something starts playing | Whole property | 900 ms |
| Leave or enter full screen | Whole property | 900 ms |
| Skip the opening | Whole property | 500 ms |
| All properties | Fits all pins | 1500 ms |

If an area wouldn't fit at its zoom, fit it to the space instead. Clicking in the left panel, in Find, in the right panel or on the map all move the camera the same way. Closing the panel does **not** move the camera. A drag or scroll by the person stops a move at once.

## 2. The opening

| Step | What happens | Time |
| --- | --- | --- |
| 0 | Panels are off screen: left card 340 px to the left, bottom bar 130 px down, tools invisible. The property's name fades in, centered: 44 px bold white, city under it at 16 px, soft dark glow behind. Skip at bottom right | 0 |
| 1 | Camera starts to the southeast (0.012 degrees east, 0.008 south) at zoom 11.6 | hold 350 ms |
| 2 | Flies in to the whole property | 3400 ms (2600 when coming from All properties) |
| 3 | At 2800 ms into the flight (2100 from All properties) the property line starts drawing itself, at an even speed from one corner all the way around | 1500 ms |
| 4 | Everything outside fades dark while trees grow from nothing to full size, fast then slow (`1 - (1 - t)^3`) | dark 1200 ms, trees 900 ms |
| 5 | Name disappears. Panels slide in and work order pins drop in one after another. Numbers count up from zero with the same easing | panels 600 ms, numbers 900 ms |

**Real satellite pictures load over the internet; the mockup's were built in.** Between steps 2 and 3, wait for the pictures in view to finish, up to 1.5 seconds more, so the line never draws over a blurry photo.

**With no property line:** steps 0 and 1, then fly to what is mapped in 1800 ms, then trees, pins, panels and numbers.

## 3. Property line and the dark outside

- Line: white, 3 px, rounded. Under it a teal `#25C1AC` glow: 13 px wide, blur 11, opacity 0.8.
- **The shadow outside the property is a must (Randy, Dec 25).** It is what makes the property stand out as "mine".
  - One shape covering everything around the property, with the property cut out of it. Color `#07131f`. The photo inside the line keeps its full brightness.
  - `fill-opacity`: `["interpolate", ["linear"], ["zoom"], 14, 0, 16, 0.62]` on satellite, `0.3` instead of `0.62` on street. Changes fade over 1200 ms.
  - It fades in right after the line finishes drawing, together with the trees.
  - It stays on in **all six views**, with an item selected, while something plays, with the tools, and in Present. Turning off the "Property line" switch hides the line but **not** the shadow.
  - It sits above the photo and below every mapped item, so nothing mapped is dimmed, even past the line.
  - It reaches far enough that no edge of it ever shows, at any zoom or screen size.
  - It is off only in All properties, and where no property line is mapped.

## 4. Highlighting and selection

- **Areas** always have a 2 px edge in their own color. **Hover: 4 px. Selected: 4.5 px and white.** Use feature state, so it is instant.
- **Selected tree:** turns white.
- **Selected item, any kind:** two white rings, 70 px, 3 px thick, growing from 0.8 to 2.1 times and fading out over 2 seconds, on repeat. The second ring starts 1 second after the first. Centered on the item.
- Hover label: dark navy `rgba(9,24,41,.94)`, 11 px corners, name in bold, one detail under it, 14 px down and right of the pointer, fades in 120 ms. The pointer becomes a hand.
- A 6 px square around the pointer counts as a hit, so small items are easy to click.
- Clicking empty map clears the selection.
- Selecting an item whose layer is off turns that layer on. Selecting a tree hidden by the kind filter clears the filter.
- The right panel slides in from 40 px to the right over 320 ms, `cubic-bezier(.2,.9,.3,1)`. On a phone it rises 60 px instead. **Moving from one item to another changes the content without closing the panel.**

### How strong each area is filled

| View | Fill |
| --- | --- |
| Overview and Work | Beds 0.5, lawns and everything else 0.3 |
| Snow | Shovel 0.8, plow 0.5 (0.28 while the route plays) |
| Any other view | 0.55 |

Turning a layer on or off fades over 500 ms. Nothing pops.

## 5. Water

- Zones: round white badge, 42 of 64 px, with a filled circle in the controller's color and the zone number in heavy white. Drawn at `pixelRatio` 2.2.
- Controllers: a rounded white square with the controller's color and its letter, larger (`pixelRatio` 1.35), always above the zones.
- Other points: the round badge at `pixelRatio` 1.9.
- All of them grow with zoom: 0.62 at zoom 15.5 to full at 18.
- **Picking a controller or zone fades every other controller's badges to 0.16 over 350 ms.** In the mockup this is what makes one clock stand out.
- Stepping through: 1500 ms on each.

## 6. Trees

- Circles, 0.92 opacity, white edge. Size: `["interpolate", ["exponential", 2], ["zoom"], 15, 2.5 * k, 18, 6.6 * k]`, with `k` 0.72 normally and **1.1 in the Trees view**. Edge 0.6 px normally, 1.5 px in the Trees view.
- Green `#7cc242` everywhere except the Trees view, where each kind has its color.
- Kind colors: Ponderosa pine `#22a06b`, Spruce `#5aa9d6`, Crabapple `#f472b6`, Honeylocust `#c5e03a`, Linden `#f2b632`, Black walnut `#a47148`, Maple `#ef5b3a`, Elm `#8b9cf5`, Purple leaf plum `#b14fd8`, Oak `#e8dcc0`, Other kinds `#cbd5e1`.

## 7. Work order pins

- Navy `#0C1D31` teardrop, 38 px, white 2.5 px edge, SyncHub's category icon. Safety is red `#dc2626` with a red ring pulsing every 1.7 seconds.
- They drop from 60 px above with a small bounce, 550 ms each, 80 ms apart, the first time they appear. **They don't drop again** on every small change.
- Hover or selected: teal `#149483` and 16% bigger. The label "#1053 Title" shows above.
- These may be HTML markers up to 60 pins. Above that, group them.

## 8. Playing the snow route

- The road being cleared fills in white, 2 px at zoom 15 to 11 px at zoom 18, with an amber `#f59e0b` round truck, 42 px, at the front of the line.
- **A step drawn as a line:** the truck drives along it at an even speed, 900 ms for every 300 ft, at least 2 and at most 11 seconds.
- **A step that is an area:** the camera goes to it (zoom 18, 1200 ms), the area lights up, the truck sits in the middle, then 900 ms later the next one. **Don't draw a line between areas**: nobody recorded that path.
- The matching line in the panel is lit while it plays and gets a check when done. It ends on the whole property in 1200 ms.
- The mockup's driving path at Miramonte was a sample. That property has plow areas, not a driving line, so it plays area by area until a line is drawn.

## 9. The year

- 1150 ms a month. This month's jobs pop in from nothing over 500 ms with a small bounce, showing icon and name. Earlier months stay as small icons.
- Colors by category: landscape `#eef7e4` on `#3f7315`, irrigation `#e6f1fd` on `#1559a8`, tree `#e5f3e8` on `#256b2a`, snow `#eef1f5` on `#44536a`, white 2.5 px edge.

## 10. Services

The covered items get a 4 px edge and a 0.5 fill in the state's color: Done `#22c55e`, Open now `#f5a524`, Coming up `#60a5fa`, Overdue `#ef4444`. Points get a 20 px circle at 0.35 with a 3 px edge.

## 11. All properties

Teardrop pins, 50 px, in the property's badge color with its initials, name below in a dark pill, open work count in teal. They drop in 600 ms each, 70 ms apart. Hover: 12% bigger. Picking one starts the opening from there.

## 12. Tools and Present

- Circle: violet `#7c3aed` fill 0.26, white dashed 3 px edge (`[2, 1.4]`). It follows the pointer with no delay.
- Measure: yellow `#fde047` line, 4 px, white dots with a `#ca8a04` edge.
- Suggestion pins: violet teardrop, 34 px. Where it is now, or what to remove: red `#dc2626`.
- Present: the whole property slide takes 2600 ms, a close-up 2800 to 3000 ms. The text rises 18 px and fades in over 600 ms. Title 34 px, text 17 px, over a dark fade at the bottom.

## 13. Less motion

Only when the person's device asks for less motion, or in simple mode: `jumpTo` instead of `flyTo`, no pulsing, no drops, numbers appear at once. **Everyone else gets all of the above.** Simple mode turns on by itself only when the device really can't keep up (MP2 section 7).

## 14. The mockup's own styles

Start from these. Rename classes to fit the app, but keep every value.

```css
.mtip{position:absolute;left:0;top:0;z-index:9;opacity:0;pointer-events:none;background:rgba(9,24,41,.94);color:#fff;border-radius:11px;padding:8px 12px;font:600 13px Inter,sans-serif;white-space:nowrap;transition:opacity .12s}
.vrt-app #mdockw>*{pointer-events:auto}
.vrt-app .mdock{display:flex;gap:4px;background:rgba(9,24,41,.9);backdrop-filter:blur(14px);border-radius:19px;padding:6px;box-shadow:0 14px 40px rgba(4,14,26,.5)}
.vrt-app .mdock button{display:flex;flex-direction:column;align-items:center;gap:4px;border:0;border-radius:14px;background:none;color:#aac0d4;padding:9px 15px 8px;min-width:76px;font:600 12px Inter,sans-serif;cursor:pointer;transition:.18s}
.vrt-app .mdock button:not([aria-pressed=true]):hover{color:#fff;background:rgba(255,255,255,.08)}
.vrt-app .mdock [aria-pressed=true]{background:linear-gradient(160deg,#2fd3bd,#149483);color:#fff;box-shadow:0 6px 18px rgba(37,193,172,.45)}
.vrt-app .md-p.in{animation:mslide .32s cubic-bezier(.2,.9,.3,1)}
@keyframes mslide{from{transform:translateX(40px);opacity:0}}
@keyframes msp{to{transform:rotate(360deg)}}
.vrt-app .mtipb button{border:0;border-radius:99px;background:rgba(255,255,255,.18);color:#fff;font:700 12.5px Inter,sans-serif;padding:6px 12px;cursor:pointer;margin-right:-8px}
.vrt-app .mttl{position:absolute;inset:0;z-index:14;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;text-align:center;pointer-events:none;background:radial-gradient(ellipse at center,rgba(5,16,28,.42),rgba(5,16,28,0) 62%);animation:mfade .9s}
.vrt-app .mttl b{font-size:44px;font-weight:800;letter-spacing:-.8px;line-height:1.1;text-shadow:0 3px 26px rgba(0,0,0,.65)}
.vrt-app .mttl span{font-size:16px;margin-top:8px;text-shadow:0 2px 12px rgba(0,0,0,.8)}
.vrt-app .mttl button{pointer-events:auto;position:absolute;right:18px;bottom:18px;border:0;border-radius:99px;background:rgba(9,24,41,.8);color:#fff;font:700 13px Inter,sans-serif;padding:11px 19px;cursor:pointer}
@keyframes mfade{from{opacity:0}}
.vrt-app .mpg #mleft,.vrt-app .mpg #mtools,.vrt-app .mpg #mdockw{transition:transform .6s cubic-bezier(.2,.9,.3,1),opacity .5s}
.vrt-app .intro #mleft{transform:translateX(-340px);opacity:0}
.vrt-app .intro #mdockw{transform:translateY(130px);opacity:0}
.vrt-app .intro #mtools{opacity:0;pointer-events:none}
.vrt-app .intro #mover{display:none}
.vrt-app .mpres{width:100%;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px 24px;align-items:end;padding:90px 40px 30px;background:linear-gradient(0deg,rgba(4,14,26,.94),rgba(4,14,26,0));color:#fff}
.vrt-app .mpn{grid-column:1/-1;display:flex;gap:6px}
.vrt-app .mpn i{height:4px;flex:1;border-radius:9px;background:rgba(255,255,255,.25)}
.vrt-app .mpn .on{background:#25C1AC}
.vrt-app .mpt{animation:mup .6s}
.vrt-app .mpt h2{margin:0;font-size:34px;line-height:1.15;color:#fff;letter-spacing:-.4px}
.vrt-app .mpt p{margin:8px 0 0;font-size:17px;line-height:1.45;color:#d3e1ed;max-width:62ch}
@keyframes mup{from{transform:translateY(18px);opacity:0}}
.mtip b{display:block}
.mtip small{color:#b9cbdc;font-weight:500;font-size:12px}
.mwp{border:0;background:none;padding:0;cursor:pointer;display:flex;align-items:center;position:relative;padding-bottom:9px}
.mwp i{width:38px;height:38px;border-radius:50% 50% 50% 8px;transform:rotate(-45deg);background:#0C1D31;border:2.5px solid #fff;display:grid;place-items:center;color:#fff;box-shadow:0 6px 16px rgba(0,0,0,.5);transition:.18s}
.mwp i svg{transform:rotate(45deg)}
.mwp.sf i{background:#dc2626}
.mwp:hover i,.mwp.on i{transform:rotate(-45deg) scale(1.16);background:#149483}
.mwp.sf:hover i{background:#dc2626}
.mwp span{position:absolute;left:50%;bottom:58px;transform:translateX(-50%);background:rgba(9,24,41,.95);color:#fff;border-radius:10px;padding:7px 11px;font:600 12.5px Inter,sans-serif;white-space:nowrap;opacity:0;pointer-events:none;transition:.15s}
.mwp:hover span,.mwp:focus-visible span{opacity:1}
.mw0:hover{z-index:8}
.mwp.sf::after{content:"";position:absolute;left:-3px;top:-3px;width:44px;height:44px;border-radius:50%;border:3px solid #ef4444;animation:mpulse 1.7s ease-out infinite;pointer-events:none}
@keyframes mpulse{from{transform:scale(.8);opacity:.9}to{transform:scale(2.1);opacity:0}}
.mwp.dr{animation:mdrop .55s var(--d) cubic-bezier(.3,1.5,.5,1) backwards}
@keyframes mdrop{from{transform:translateY(-60px);opacity:0}}
.mring{pointer-events:none;width:70px;height:70px}
.mring i{position:absolute;inset:0;border-radius:50%;border:3px solid #fff;animation:mpulse 2s ease-out infinite;box-shadow:0 0 12px rgba(0,0,0,.4)}
.mring i+i{animation-delay:1s}
.mdn{display:flex;gap:6px;align-items:center;border-radius:99px;border:2.5px solid #fff;padding:5px;box-shadow:0 4px 12px rgba(0,0,0,.45);font-family:Inter,sans-serif}
.mdn b{font-size:12px;padding-right:5px;white-space:nowrap}
.mdn.cat-landscape{background:#eef7e4;color:#3f7315}
.mdn.cat-irrigation{background:#e6f1fd;color:#1559a8}
.mdn.cat-tree{background:#e5f3e8;color:#256b2a}
.mdn.cat-snow{background:#eef1f5;color:#44536a}
.mdn.pop{animation:mpop .5s cubic-bezier(.3,1.7,.5,1)}
@keyframes mpop{from{transform:scale(0)}}
.msp{width:34px;height:34px;border-radius:50% 50% 50% 7px;transform:rotate(-45deg);background:#7c3aed;border:2.5px solid #fff;color:#fff;display:grid;place-items:center;box-shadow:0 5px 14px rgba(0,0,0,.5);margin-bottom:7px}
.msp svg{transform:rotate(45deg)}
.msp.r{background:#dc2626}
.mtruck{width:42px;height:42px;border-radius:50%;background:#f59e0b;border:3px solid #fff;color:#fff;display:grid;place-items:center;box-shadow:0 6px 18px rgba(0,0,0,.5);z-index:7}
.mprop button{border:0;background:none;cursor:pointer;display:flex;flex-direction:column;align-items:center;animation:mdrop .6s var(--d) cubic-bezier(.3,1.4,.5,1) backwards}
.mprop i{width:50px;height:50px;border-radius:50% 50% 50% 10px;transform:rotate(-45deg);background:var(--pc);border:3px solid #fff;color:#fff;font:800 0/1 Inter,sans-serif;display:grid;place-items:center;box-shadow:0 8px 22px rgba(0,0,0,.5);transition:.2s}
.mprop button:hover i{transform:rotate(-45deg) scale(1.12)}
.mprop i b{transform:rotate(45deg);font:800 15px Inter,sans-serif}
.mprop span{margin-top:13px;background:rgba(9,24,41,.92);color:#fff;border-radius:99px;padding:6px 12px;font:700 13px Inter,sans-serif;white-space:nowrap}
.mprop em{font-style:normal;background:#25C1AC;color:#06231f;border-radius:99px;padding:1px 7px;margin-left:7px}
@keyframes mshup{from{transform:translateY(60px);opacity:0}}
```

## 15. How Randy will check it

Open the mockup and the real page side by side at Miramonte, and record both. These must match, one by one:

1. The opening from start to end, and Skip.
2. The shadow outside the line: same darkness, same fade, bright inside, in all six views and on the street map.
3. Click a lawn, a bed, a tree, a zone, a controller and a work order. Same zoom, same centering beside the panel, same white outline, same rings.
4. Click from one item straight to another.
5. Change through all six views.
6. Pick a controller, then step through all ten.
7. Pick a tree kind, then clear it.
8. Play the year.
9. Draw a circle.
10. Run Present to the end.

**Tests:** `map/motion.ts` holds every number above in one place, with a unit test that checks them against this document. `tests/map.spec.ts` checks, with a real map, the zoom and center after each kind of click, feature state on hover and selection, that the shadow is on in every view with the values above and leaves the property clear, that rings and pins appear, that pins don't drop twice, and that the opening's steps happen in order.
