/// <reference lib="dom" />
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../dist/app/", import.meta.url));
const center = [-105, 40];
const square = (x: number, r = 0.00008) => ({
  type: "Polygon",
  coordinates: [
    [
      [x - r, 40 - r],
      [x + r, 40 - r],
      [x + r, 40 + r],
      [x - r, 40 + r],
      [x - r, 40 - r],
    ],
  ],
});
const catalog = ["outline", "bluegrass_area", "landscape_bed", "tree", "zone", "controller"];
const roles = ["admin", "property_manager", "contractor", "contractor_manager", "hoa_admin", "hoa_member"];
const errors = new WeakMap<Page, string[]>();
test.afterEach(({ page }) => {
  expect(errors.get(page) || []).toEqual([]);
});
async function open(page: Page, mode = "full", role = "admin", params = "&view=overview") {
  const warnings: string[] = [];
  errors.set(page, warnings);
  page.on("pageerror", (e) => warnings.push(e.message));
  page.on("console", (msg) => {
    if (/content security policy|violates the following/i.test(msg.text())) warnings.push(msg.text());
  });
  const communities = [
    { id: "a", name: "Test Ranch", city: "Denver" },
    { id: "b", name: "Test West", city: "Denver" },
  ].slice(0, role.startsWith("hoa") ? 1 : 2);
  const types =
    mode === "empty"
      ? []
      : mode === "outline"
        ? catalog.slice(0, 1)
        : mode === "water"
          ? catalog.slice(4)
          : catalog;
  const layers = types.map((id) => ({
    id,
    layerKey:
      id === "outline"
        ? "outline"
        : id === "tree"
          ? "trees"
          : ["controller", "zone"].includes(id)
            ? "irrigation"
            : "community",
    subLayerKey: id,
    displayName: id,
    isEnabled: true,
    version: 1,
    color: "#338866",
  }));
  const items = layers
    .filter((l) => l.id !== "outline")
    .flatMap((l) =>
      Array.from({ length: l.id === "tree" ? 820 : 1 }, (_, index) => ({
        id: l.id + index,
        name: l.id + " " + index,
        layerKey: l.layerKey,
        subLayerKey: l.id,
        type: l.id,
        lat: index ? 40 + 0.0004 + (index % 30) * 0.00001 : 40,
        lng: index ? -105 + Math.floor(index / 30) * 0.00001 : -105 + catalog.indexOf(l.id) * 0.0002,
        feature: { layerId: l.id, index },
        props: { controllerKey: "A", zoneNumber: "2" },
        sqFt: l.id === "landscape_bed" ? 9001 : 9000,
      })),
    );
  let failed = mode === "failed" || mode === "partial";
  const writes: string[] = [];
  if (mode === "nogl")
    await page.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
        value: function (k: string, ...args: unknown[]) {
          return k.includes("webgl") ? null : Reflect.apply(orig, this, [k, ...args]);
        },
      });
    });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()),
      p = url.pathname;
    const json = (json: unknown, status = 200) => route.fulfill({ json, status });
    if (url.hostname === "api.mapbox.com" && mode === "pictures" && p.includes("satellite-streets"))
      return route.fulfill({ status: 503, body: "Unavailable" });
    if (url.hostname === "api.mapbox.com")
      return route.fulfill({
        contentType: "image/png",
        body: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        ),
      });
    if (p.startsWith("/app/assets/")) {
      const file = path.join(root, "assets", path.basename(p));
      if (p.endsWith(".js")) {
        const body = readFileSync(file, "utf8").replace(
          /(\w+)\.getCanvas\(\)\.dataset.testid="map-canvas"/,
          '($1.getCanvas().dataset.testid="map-canvas",window.testMap=$1,window.created=(window.created||0)+1,$1.on("remove",()=>window.removed=(window.removed||0)+1))',
        );
        return route.fulfill({ body, contentType: "text/javascript" });
      }
      return route.fulfill({ path: file });
    }
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill({ path: path.join(root, "index.html") });
    if (p === "/api/auth/me")
      return json({
        user: { role, id: "u", displayName: "Test", hoaCommunityId: role.startsWith("hoa") ? "a" : null },
        communities,
      });
    if (p === "/api/communities") return json(communities);
    if (p === "/app-config/map") return json({ mapboxToken: mode === "token" ? "" : "fake" });
    if (p.endsWith("dashboard/properties"))
      return json({
        properties: communities.map((c, i) => ({
          ...c,
          assetCount: items.length,
          center: [40, -105 + i * 0.35],
          schedule: { countedTotal: 0 },
        })),
      });
    if (p.endsWith("/map-items"))
      return json({
        community: communities[p.endsWith("b/map-items") ? 1 : 0],
        items,
        layers,
        can: { edit: role === "admin" },
      });
    if (p.endsWith("/geojson")) {
      const id = p.split("/").at(-2)!;
      if (failed && (mode === "failed" || id === "tree")) return json({}, 500);
      const shapes =
        id === "outline"
          ? [square(-105, 0.002)]
          : items
              .filter((i) => i.type === id)
              .map((i) =>
                i.layerKey === "community" ? square(i.lng) : { type: "Point", coordinates: center },
              );
      return json({
        type: "FeatureCollection",
        features: shapes.map((geometry) => ({ type: "Feature", geometry, properties: {} })),
      });
    }
    if (["PATCH", "PUT"].includes(route.request().method())) {
      writes.push(p);
      return mode === "conflict" ? json({}, 409) : json({ version: 2 });
    }
    if (p.endsWith("/map"))
      return json({
        open: [
          {
            id: "w",
            number: 12,
            lat: 40,
            lng: -105,
            title: "Safety work",
            safety: true,
            category: "tree",
            type: "service_request",
            status: { key: "submitted", label: "New" },
            waitingOn: { label: "Team" },
            needsMe: { needs: false },
            createdAt: new Date().toISOString(),
          },
        ],
        noSpot: 0,
      });
    return json({ count: 0, items: [], communities: [] });
  });
  await page.goto("/app/map?community=a" + params);
  return {
    retry() {
      failed = false;
    },
    writes,
  };
}
const state = (page: Page) =>
  page.evaluate(() => {
    const w = window as any,
      m = w.testMap;
    return {
      zoom: m.getZoom(),
      center: m.getCenter().toArray(),
      mask: m.getPaintProperty("mask", "fill-opacity"),
      created: w.created,
      removed: w.removed || 0,
      phase: m.getContainer().dataset.phase,
    };
  });
for (const width of [1440, 820, 390])
  for (const role of roles)
    test(`${role} at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 850 });
      await open(page, "full", role);
      await expect(page.getByTestId("map-canvas")).toBeVisible();
      if (width === 820) await page.getByTestId("show-card").click();
      await expect(page.getByTestId("map-logo")).toBeVisible();
      await expect(page.getByTestId("edit-map")).toHaveCount(role === "admin" ? 1 : 0);
      await page.getByTestId("tab-Find").click();
      const input = page.getByTestId("map-search");
      await input.fill("tree 7");
      await input.press("ArrowDown");
      await input.press("Enter");
      await expect(page.getByTestId("details")).toContainText("tree 7");
      await expect(page.locator(".mring i")).toHaveCount(2);
      await expect.poll(async () => (await state(page)).zoom).toBeCloseTo(18.5);
      await page.getByTestId("close-details").click();
      expect((await state(page)).created).toBe(1);
    });
test("ordered opening, mask, switches, selection, panel continuity and no repeated drop", async ({ page }) => {
  await open(page, "full", "admin", "");
  const host = page.locator(".mp-host");
  for (const phase of ["flight", "line", "growth", "ready"])
    await expect(host).toHaveAttribute("data-phase", phase, { timeout: 7000 });
  await expect(page.getByTestId("work-pin-w")).toBeVisible();
  expect((await state(page)).mask).toEqual(["interpolate", ["linear"], ["zoom"], 14, 0, 16, 0.62]);
  await page.getByTestId("tab-Layers").click();
  await page.getByTestId("toggle-border").uncheck();
  await page.getByTestId("basemap").click();
  await expect.poll(async () => (await state(page)).mask.at(-1)).toBe(0.3);
  await page.getByTestId("tab-Find").click();
  for (const [j, type] of catalog.entries()) {
    if (!j) continue;
    await page.getByTestId("map-search").fill(type + " 0");
    await page.getByTestId("find-" + type + "0").click();
    await expect(page.getByTestId("details")).toContainText(type);
    await expect.poll(async () => (await state(page)).zoom).toBeCloseTo([0, 18.2, 17.3, 18.5, 18.5, 18.4][j]);
    const [x, y] = (await state(page)).center;
    expect(x).toBeCloseTo(-105 + (j === 5 ? 4.5 : j) * 0.0002, 5);
    expect(y).toBeCloseTo(40, 5);
    if (j === 1) {
      const p = await page.evaluate(() => {
        const m = (window as any).testMap;
        const pt = m.project(m.getCenter()),
          box = m.getCanvas().getBoundingClientRect();
        return [box.x + pt.x, box.y + pt.y];
      });
      await page.mouse.move(p[0], p[1]);
      await expect
        .poll(() =>
          page.evaluate(() =>
            (window as any).testMap.getFeatureState({ source: "areas", id: "bluegrass_area0" }),
          ),
        )
        .toMatchObject({ selected: true, hover: true });
    }
  }
  await page.getByTestId("work-pin-w").click();
  await expect(page.getByTestId("details")).toContainText("Safety work");
  await expect(page.getByTestId("work-pin-w")).toHaveCount(1);
  await page.getByTestId("tab-Layers").click();
  await page.getByTestId("toggle-pins").uncheck();
  await page.getByTestId("toggle-pins").check();
  await expect(page.getByTestId("work-pin-w")).not.toHaveClass(/\bdr\b/);
});
for (const mode of ["water", "outline", "empty", "partial", "failed", "nogl", "token"])
  test(mode, async ({ page }) => {
    const s = await open(page, mode);
    if (mode === "water") {
      await page.getByTestId("tab-Layers").click();
      await expect(page.getByTestId("group-irrigation")).toBeChecked();
      await expect(page.getByTestId("toggle-border")).toHaveCount(0);
    } else if (mode === "outline") {
      await page.getByTestId("tab-Layers").click();
      await expect(page.getByTestId("toggle-border")).toBeChecked();
    } else if (mode === "partial" || mode === "failed") {
      s.retry();
      if (mode === "partial") {
        await page.getByTestId("failed-layers").click();
        await page.getByTestId("group-community").uncheck();
        await expect(page.getByTestId("group-trees")).toBeChecked();
      }
      await page.getByTestId(mode === "failed" ? "map-retry" : "retry-trees").click();
      await expect(page.getByText(/Couldn't load/)).toHaveCount(0);
      if (mode === "partial") {
        await expect
          .poll(() =>
            page.evaluate(() => {
              const map = (window as any).testMap;
              return map?.getLayer("trees:tree") && map.getPaintProperty("trees:tree", "circle-opacity");
            }),
          )
          .toBe(0.92);
        await expect(page.getByTestId("group-community")).not.toBeChecked();
      }
    } else
      await expect(
        page.getByText(
          mode === "empty"
            ? "Nothing is mapped yet"
            : mode === "nogl"
              ? "This browser can't draw the map"
              : "The satellite picture isn't loading.",
        ),
      ).toBeVisible();
  });
test("skip once, reload, switch from All properties and reduce motion", async ({ page }) => {
  await open(page, "full", "admin", "");
  await page.getByTestId("skip").click();
  await page.reload();
  await expect(page.getByTestId("tab-Layers")).toBeVisible();
  await expect(page.getByTestId("skip")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByTestId("all-properties").click();
  await page.getByTestId("property-b").click();
  await expect(page).toHaveURL(/community=b/);
  await expect(page.getByTestId("skip")).toHaveCount(0);
  expect((await state(page)).created).toBe(1);
});
for (const mode of ["full", "conflict"])
  test("versioned controller color " + mode, async ({ page }) => {
    const s = await open(page, mode);
    await page.getByTestId("tab-Layers").click();
    await page.getByTestId("expand-irrigation").click();
    const c = page.getByTestId("color-controller");
    await c.focus();
    await c.fill("#ff0000");
    await c.dispatchEvent("change");
    if (mode === "conflict") await expect(page.getByText(/layer was modified/)).toBeVisible();
    else await expect.poll(() => s.writes).toContain("/api/assets/controller0/properties");
  });
test("twenty return visits remove twenty maps", async ({ page }) => {
  test.setTimeout(120000);
  await open(page);
  for (let n = 1; n <= 20; n++) {
    await expect(page.getByTestId("work-pin-w")).toBeVisible();
    await page.evaluate(() => history.pushState(null, "", "/app/missing"));
    await expect(page.getByTestId("map-canvas")).toHaveCount(0);
    await page.evaluate(() => history.pushState(null, "", "/app/map?community=a&view=overview"));
    await expect(page.getByTestId("work-pin-w")).toBeVisible();
    expect(await state(page)).toMatchObject({ created: n + 1, removed: n });
  }
});
test("failed satellite requests keep real shapes, line and outside shadow rendered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "pictures");
  await expect(page.getByText("The satellite picture isn't loading.")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const map = (window as any).testMap;
        const layers = map.queryRenderedFeatures().map((f: any) => f.layer.id);
        const inside = map.project([-105, 40]);
        return {
          area: layers.includes("areas:bluegrass_area-fill"),
          line: layers.includes("outline"),
          shadow: layers.includes("mask"),
          inside: map.queryRenderedFeatures(inside, { layers: ["mask"] }).length,
          background: map.getLayoutProperty("pictures", "visibility"),
        };
      }),
    )
    .toEqual({ area: true, line: true, shadow: true, inside: 0, background: "none" });
  await page.getByTestId("tab-Find").click();
  await page.getByTestId("find-bluegrass_area0").click();
  await expect(page.getByTestId("details")).toBeVisible();
  await expect.poll(async () => (await state(page)).zoom).toBeCloseTo(18.2);
  await page.getByTestId("basemap").click();
  await expect(page.getByText("The satellite picture isn't loading.")).toHaveCount(0);
  expect((await state(page)).created).toBe(1);
});
