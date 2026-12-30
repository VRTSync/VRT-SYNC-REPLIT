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
  const rich = mode === "tour" || mode === "views" || mode === "order";
  const year = Number(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Denver", year: "numeric" }).format(new Date()),
  );
  const service = {
    id: "s",
    name: "Trim trees",
    kind: "counted",
    category: "tree",
    covers: ["tree", "native_area"],
    windows: [
      {
        id: "visit",
        startDate: `${year}-01-01`,
        endDate: `${year}-01-28`,
        state: "done",
        completion: { id: "done", completedOn: `${year}-01-02` },
      },
    ],
  };
  const contract = {
    id: "test",
    company: { id: "company", name: "Company" },
    title: "Contract",
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
    summary: { countedTotal: 1, done: 1 },
    canEdit: role === "admin",
    services: [
      service,
      { ...service, id: "empty", name: "Unmapped", covers: [], kind: "on_request", windows: [] },
    ],
    rates: [{ label: "Secret rate", amountCents: 4567 }],
  };
  const types = rich
    ? [...catalog, "plow"]
    : mode === "empty"
      ? []
      : mode === "outline"
        ? catalog.slice(0, 1)
        : mode === "water"
          ? catalog.slice(4)
          : catalog;
  const layers = types.map((id) => ({
    id,
    layerKey:
      id === "plow"
        ? "snow"
        : id === "outline"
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
      Array.from(
        { length: l.id === "tree" ? (rich ? 318 : 820) : rich && l.id === "controller" ? 10 : 1 },
        (_, index) => ({
          id: l.id + index,
          name: l.id + " " + index,
          layerKey: l.layerKey,
          subLayerKey: l.id,
          type: l.id,
          lat: index ? 40 + 0.0004 + (index % 30) * 0.00001 : 40,
          lng: index ? -105 + Math.floor(index / 30) * 0.00001 : -105 + catalog.indexOf(l.id) * 0.0002,
          feature: { layerId: l.id, index },
          missing: ["brand"],
          props: {
            valveBoxRef: "hidden-ref",
            price: "99999",
            controllerKey: String.fromCharCode(65 + index),
            zoneNumber: "2",
            ...(l.id === "zone" ? { controllerFeatureRef: "auto_0" } : {}),
            ...(rich && l.id === "tree" ? { species: index % 2 ? "crab apple" : "ash" } : {}),
            ...(mode === "order" && l.id === "plow" ? { clearOrder: "1" } : {}),
          },
          sqFt: l.id === "landscape_bed" ? 9001 : 9000,
        }),
      ),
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
  const printed: Record<string, unknown> = {};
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
    if (rich && p.endsWith("/schedule")) {
      if (route.request().method() === "PUT")
        service.covers = route.request().postDataJSON().services[0].covers;
      return json({ contracts: [contract] });
    }
    if (rich && p === "/api/contracts/test")
      return json({
        ...contract,
        communityId: "a",
        contractType: "Contract",
        contractorCompanyId: "company",
      });
    if (rich && p === "/api/contracts") return json([]);
    if (rich && p === "/api/admin/companies") return json([contract.company]);
    if (rich && p.endsWith("/shared-categories")) return json([]);
    if (rich && p.endsWith("/snow-order")) {
      for (const i of items)
        if (i.type === "plow")
          Object.assign(i.props, {
            clearOrder: "1",
            clearWhen: route.request().postDataJSON().steps[0].when,
          });
      return json({});
    }
    if (p.includes("/map-print")) {
      const canSave = ["admin", "property_manager", "contractor_manager"].includes(role);
      if (route.request().method() !== "PUT") return json({ canSave, maps: printed });
      if (!canSave || printed.refuse) return json({}, 500);
      return json((printed[p.split("/").at(-1)!] = route.request().postDataJSON()));
    }
    if (p.endsWith("/map-items"))
      return json({
        community: communities[p.endsWith("b/map-items") ? 1 : 0],
        items,
        layers,
        can: {
          createWork: !["contractor", "hoa_member"].includes(role),
          present: role !== "contractor",
          suggest: true,
          review: role === "admin",
          edit: role === "admin",
          seeSchedule: rich && role !== "contractor",
        },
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
                i.layerKey === "community" || i.type === "plow"
                  ? square(i.lng)
                  : { type: "Point", coordinates: center },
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
    if (p.endsWith("/map") && mode === "tour") {
      const job = {
        number: 77,
        createdAt: new Date().toISOString(),
        category: "tree",
        title: "Secret $99999",
        safety: false,
        type: "extra_work",
        status: { key: "price_sent", label: "Sent" },
        lat: 40,
        lng: -105,
        waitingOn: { label: "Team" },
        needsMe: { needs: false },
      };
      return json({
        open: [
          { ...job, id: "approval" },
          { ...job, id: "unsafe", number: 88, safety: true },
        ],
        done: [1, 2, 3].map((number) => ({
          ...job,
          id: "job" + number,
          number,
          finishedOn: year + "-01-01",
        })),
        noSpot: 0,
      });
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
        done: rich
          ? [
              {
                id: "f",
                finishedOn: `${url.searchParams.get("year") || year}-01-01`,
                title: "Finished tree",
                number: 13,
                status: { key: "completed", label: "Done" },
                waitingOn: { label: "Nobody" },
                category: "tree",
                lat: 40,
                lng: -105,
              },
            ]
          : [],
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
      await expect(page.getByTestId("edit-map")).toHaveCount(role === "admin" && width !== 390 ? 1 : 0);
      await page.getByTestId(width === 390 ? "phone-find" : "tab-Find").click();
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
test("ordered opening, mask, switches, selection, panel continuity and no repeated drop", async ({
  page,
}) => {
  // Keep the work pin in the exposed map after the last controller flight.
  await page.setViewportSize({ width: 1920, height: 950 });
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
  let panel;
  for (const [j, type] of catalog.entries()) {
    if (!j) continue;
    await page.getByTestId("map-search").fill(type + " 0");
    await page.getByTestId("find-" + type + "0").click();
    await expect(page.getByTestId("details")).toContainText(type);
    if (!panel) {
      panel = await page.getByTestId("details").elementHandle();
      await expect(page.getByTestId("details")).toHaveCSS("animation-duration", "0.32s");
    } else expect(await panel!.evaluate((node) => node.isConnected)).toBe(true);
    await expect.poll(async () => (await state(page)).zoom).toBeCloseTo([0, 18.2, 17.3, 18.5, 18.5, 18.4][j]);
    // Two consecutive picks can have identical zoom but different centers.
    await expect.poll(() => page.evaluate(() => (window as any).testMap.isMoving())).toBe(false);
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
      await expect(page.getByTestId(mode === "failed" ? "map-retry" : "failed-layers")).toBeVisible();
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
for (const width of [1440, 820])
  test(`specialist views and persistent shadow at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await open(page, "views");
    const el = (k: string) => page.getByTestId(k);
    await expect(page.locator(".mdock button")).toHaveText(["Overview", "Community", "Irrigation", "Trees", "Snow", "Work"]);
    await expect(el("tile-services")).toHaveCount(0);
    if (width === 820) await el("show-card").click();
    await el("tile-irrigation").click();
    await expect(page.locator('[data-testid^="clock-"]')).toHaveCount(10);
    await el("clock-controller0").click();
    await expect(el("details")).toBeVisible();
    await el("close-details").click();
    await el("play-water").click();
    await expect(el("play-water")).toHaveText("Stop");
    for (const view of ["Trees", "Snow", "Work", "Community", "Overview", "Irrigation"]) {
      await el("view-" + view).click();
      await expect(el("view-" + view)).toHaveAttribute("aria-pressed", "true");
      await expect.poll(async () => (await state(page)).mask.at(-1)).toBe(0.62);
      expect((await state(page)).created).toBe(1);
      if (view === "Trees") {
        await expect(el("tree-by-Condition")).toHaveCount(0);
        const ash = el("tree-filter-Ash");
        await expect(ash).toContainText("159");
        await ash.click();
        await expect(ash).toHaveAttribute("aria-pressed", "true");
        await ash.click();
        await expect(ash).toHaveAttribute("aria-pressed", "false");
      }
      if (view === "Snow") {
        await expect(el("play-route")).toHaveCount(0);
        await el("set-order").click();
        await el("add-step").selectOption("plow0");
        await el("when-0-1").click();
        await el("save-order").click();
        await expect(el("step-plow0")).toContainText("2 in or more");
        await el("play-route").click();
        await expect(page.locator(".mtruck")).toHaveCount(1);
        await el("play-route").click();
        await expect(page.locator(".mtruck")).toHaveCount(0);
      }
      if (view === "Work") {
        await el("play-year").click();
        await expect(el("month")).toHaveValue("0");
        await expect(page.locator(".mdn")).toContainText("Finished tree");
        await el("play-year").click();
        await expect(el("month")).toHaveValue("12");
        await el("month").press("Home");
        await el("finished-f").click();
        await expect(el("details")).toContainText("Finished tree");
        await expect(el("month")).toHaveValue("0");
        await expect(page.locator(".mdn")).toContainText("Finished tree");
        await expect(el("work-pin-w")).toHaveCount(0);
        await el("close-details").click();
        await expect(el("month")).toHaveValue("0");
        await el("month").press("End");
        await expect(el("month")).toHaveValue("12");
        await expect(el("work-pin-w")).not.toHaveClass(/\bdr\b/);
      }
      if (view === "Community") {
        const row = page.locator('[data-testid^="community-"]').first();
        await row.click();
        await expect(row).toHaveAttribute("aria-pressed", "true");
        await row.click();
        await expect(row).toHaveAttribute("aria-pressed", "false");
      }
    }
    await expect(el("play-water")).toContainText("Step through");
  });
test("crew can play staff snow order but cannot edit, see services, prices or history", async ({ page }) => {
  await open(page, "order", "contractor");
  await page.getByTestId("view-Snow").click();
  await expect(page.getByTestId("play-route")).toBeVisible();
  await expect(page.getByTestId("set-order")).toHaveCount(0);
  await page.getByTestId("view-Work").click();
  for (const k of ["view-Services", "month"]) await expect(page.getByTestId(k)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("Secret rate");
});
test("thin water has no unrelated views or year controls", async ({ page }) => {
  await open(page, "water");
  await page.getByTestId("view-Irrigation").click();
  await expect(page.getByTestId("play-water")).toContainText("zones");
  await page.getByTestId("view-Work").click();
  for (const k of ["view-Trees", "view-Snow", "view-Services", "month"])
    await expect(page.getByTestId(k)).toHaveCount(0);
});
test("editor saves coverage and retains a type no longer mapped", async ({ page }) => {
  await open(page, "views");
  await page.goto("/app/schedule/contract/test/edit");
  const toggle = page.getByTestId("button-toggle-service-0");
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  await expect(page.getByTestId("covers-0-native_area")).toBeChecked();
  await page.getByTestId("covers-0-zone").check();
  const request = page.waitForRequest(
    (r) => r.method() === "PUT" && r.url().endsWith("/contracts/test/schedule"),
  );
  await page.getByTestId("button-save").click();
  expect((await request).postDataJSON().services[0].covers).toEqual(["native_area", "tree", "zone"]);
  await expect(page.getByTestId("toast-editor")).toContainText("Schedule saved");
  await expect(page.getByTestId("covers-0-zone")).toBeChecked();
});

test("MP4 independent tabs, retry a refused note without duplication, and delete", async ({ page }) => {
  await open(page, "views", "admin", "&item=tree0");
  const el = (id: string) => page.getByTestId(id);
  let posted: any,
    saved = false;
  await page.route("**/api/assets/tree0/**", async (route) => {
    const req = route.request(),
      key = req.url().split("/").at(-1);
    if (req.method() === "POST") {
      const body = req.postDataJSON();
      if (!posted) {
        posted = body;
        return route.fulfill({ status: 403, json: { error: "Access denied" } });
      }
      expect(body.idempotencyKey).toBe(posted.idempotencyKey);
      saved = true;
      return route.fulfill({ json: {} });
    }
    if (req.method() === "DELETE") {
      saved = false;
      return route.fulfill({ json: {} });
    }
    const json =
      key === "work"
        ? { items: [{ id: "w", number: 1, title: "Trim", status: { label: "New" } }] }
        : key === "history"
          ? [{ id: "old", task: { title: "Earlier visit" }, completedAt: new Date() }]
          : key === "attachments"
            ? [{ url: "/objects/one", createdAt: new Date() }]
            : saved
              ? [
                  {
                    id: "n",
                    creatorName: "Sam",
                    createdBy: "u",
                    createdAt: new Date(),
                    noteText: posted.noteText,
                  },
                ]
              : [];
    return route.fulfill({ json });
  });
  await page.route("**/api/synchub/items/w", (r) =>
    r.fulfill({ json: { photos: [{ fileId: "file", at: "2020-01-01" }] } }),
  );
  await expect(el("add-detail")).toBeVisible();
  await expect(el("details")).not.toContainText(/hidden-ref|99999/);
  await el("item-Work").click();
  await expect(el("details")).toContainText("Trim trees");
  await expect(el("details")).toContainText("Before SyncHub");
  await el("item-Photos").click();
  await expect(el("item-photo-1")).toHaveAttribute("href", "/api/synchub/files/file");
  await expect(el("item-file")).toBeVisible();
  await el("item-Notes").click();
  await expect(el("details")).toContainText("No notes yet");
  await el("item-note").fill("Check next week");
  await el("post-note").click();
  await expect(el("details")).toContainText("Access denied");
  await expect(el("item-note")).toHaveValue("Check next week");
  await el("post-note").click();
  await expect(el("delete-note-n")).toBeVisible();
  page.once("dialog", (d) => d.accept());
  await el("delete-note-n").click();
  await expect(el("details")).toContainText("No notes yet");
});
test("MP4 crew sheet: no legacy or schedule calls, prices, uploads or create", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  const calls: string[] = [];
  page.on("request", (r) => calls.push(r.url()));
  await open(page, "views", "contractor", "&item=zone0");
  const el = (id: string) => page.getByTestId(id);
  await page.route("**/api/assets/zone0/**", (r) =>
    r.fulfill({ json: r.request().url().endsWith("/work") ? { items: [] } : [] }),
  );
  await expect(el("details")).toBeVisible();
  await expect(el("item-new")).toHaveCount(0);
  await expect(el("details")).not.toContainText(/99999|Missing:|hidden-ref/);
  await el("phone-details").click();
  await el("item-Work").click();
  await expect(el("details")).toContainText("No work yet");
  await el("item-Photos").click();
  await expect(el("details")).toContainText("No photos yet");
  await expect(el("item-file")).toHaveCount(0);
  expect(calls.filter((u) => /\/(schedule|history)$/.test(u))).toEqual([]);
});
test("MP4 each tab handles failure independently", async ({ page }) => {
  await open(page, "full", "contractor_manager");
  await page.route("**/api/assets/**", (r) => r.fulfill({ status: 503, json: {} }));
  const el = (id: string) => page.getByTestId(id);
  await el("tab-Find").click();
  await el("map-search").fill("tree 0");
  await el("map-search").press("Enter");
  for (const tab of ["Details", "Notes", "Photos", "Work"]) {
    await el("item-" + tab).click();
    await expect(el("panel-retry")).toBeVisible();
  }
  await page.unroute("**/api/assets/**");
  await el("item-Details").click();
  await el("panel-retry").click();
  await expect(el("suggest-detail")).toBeVisible();
});
for (const kind of ["missing", "moved", "gone", "details"])
  test("MP4 keyboard suggestion " + kind, async ({ page }) => {
    await open(page, "full", "hoa_admin", "&item=tree0");
    const el = (id: string) => page.getByTestId(id);
    let sent: any;
    await page.route("**/api/asset-types", (r) => r.fulfill({ json: [{ key: "tree", label: "Tree" }] }));
    await page.route("**/map-suggestions/mine", (r) =>
      r.fulfill({ json: sent ? [{ ...sent, id: "mine", status: "open", createdAt: new Date() }] : [] }),
    );
    await page.route("**/map-suggestions", (r) => {
      sent = r.request().postDataJSON();
      return r.fulfill({ json: sent });
    });
    await el("item-suggest").press("Enter");
    await el("suggest-" + kind).press("Enter");
    if (kind === "missing") await el("suggest-type").selectOption("other");
    if (["moved", "missing"].includes(kind)) {
      await expect(el("use-center")).toBeEnabled();
      await el("use-center").press("Enter");
    }
    if (["details", "missing"].includes(kind)) await expect(el("send-suggestion")).toBeDisabled();
    await el("suggest-note").pressSequentially("Change here");
    page.once("dialog", (d) => d.dismiss());
    await page.keyboard.press("Escape");
    await expect(el("suggest-note")).toHaveValue("Change here");
    await el("send-suggestion").press("Enter");
    await expect(el("details")).toContainText("Thanks.");
    await expect(el("details")).toContainText("Waiting");
    expect(sent.kind).toBe(kind);
    expect(sent.assetId).toBe(kind === "missing" ? undefined : "tree0");
  });
test("MP4 staff conflict reload, decline validation and fix", async ({ page }) => {
  await open(page, "full", "admin");
  const el = (id: string) => page.getByTestId(id);
  let status = "open";
  const row = {
    kind: "moved",
    id: "s",
    itemName: "Spruce",
    assetId: "tree0",
    sender: { name: "Example", role: "hoa_admin" },
    latitude: 40,
    longitude: -105,
    createdAt: new Date(),
  };
  await page.route("**/map-suggestions?status=open", (r) =>
    r.fulfill({ json: status === "open" ? [row] : [] }),
  );
  await page.route("**/map-suggestions", (r) => r.fulfill({ json: [{ ...row, decidedBy: "other" }] }));
  await page.route("**/api/users?role=admin", (r) =>
    r.fulfill({ json: [{ id: "other", displayName: "Another reviewer" }] }),
  );
  await page.route("**/s/decide", (r) => {
    status = r.request().postDataJSON().status;
    return r.fulfill({ status: status === "declined" ? 409 : 200, json: {} });
  });
  await el("map-review").click();
  await el("review-s").click();
  await expect(page.locator(".msp")).toHaveCount(2);
  await expect.poll(async () => (await state(page)).zoom).toBeCloseTo(18.7);
  await el("decline").click();
  await expect(el("confirm-decline")).toBeDisabled();
  await el("decline-reason").fill("Duplicate");
  await el("confirm-decline").click();
  await expect(el("details")).toContainText("Another reviewer already decided");
  await expect(el("review-s")).toHaveCount(0);
  status = "open";
  await el("close-details").click();
  await el("map-review").click();
  await el("review-s").click();
  await el("mark-fixed").click();
  await expect(el("details")).toContainText("Decision sent");
  expect(status).toBe("fixed");
});

for (const type of ["map.suggestion", "map.suggestion_fixed", "map.suggestion_declined"])
  test("MP4 bell " + type, async ({ page }) => {
    const staff = type === "map.suggestion";
    await open(page, "full", staff ? "admin" : "hoa_admin");
    const el = (id: string) => page.getByTestId(id);
    await page.route("**/api/notifications?limit=20", (r) =>
      r.fulfill({
        json: [
          {
            id: "notification",
            communityId: "a",
            type,
            title: "Change",
            body: "Check",
            createdAt: new Date(),
            readAt: new Date(),
          },
        ],
      }),
    );
    await page.route("**/map-suggestions*", (r) => r.fulfill({ json: [] }));
    await page.route("**/map-suggestions/mine", (r) => r.fulfill({ json: [] }));
    await expect(el("tab-Find")).toBeVisible();
    await el("button-notifications").click();
    await el("button-notification-notification").click();
    await expect(el("details")).toContainText(staff ? "No suggestions waiting" : "Your suggestions");
  });

test("MP4 customer notes and photos respect ownership, browser Back protects draft", async ({ page }) => {
  await open(page, "full", "hoa_admin", "&item=tree0");
  const el = (id: string) => page.getByTestId(id);
  await page.route("**/api/assets/tree0/**", (r) =>
    r.fulfill({
      json: r.request().url().endsWith("/work")
        ? { items: [] }
        : r.request().url().endsWith("/notes")
          ? [
              {
                createdBy: "other",
                creatorName: "Pat",
                id: "n",
                noteText: "Check sprinkler",
                createdAt: new Date(),
              },
            ]
          : [{ url: "/objects/photo", createdAt: new Date() }],
    }),
  );
  await page.route("**/members", (r) => r.fulfill({ json: [{ userId: "other", role: "admin" }] }));
  await page.route("**/map-suggestions/mine", (r) => r.fulfill({ json: [] }));
  await el("item-Notes").click();
  await expect(el("details")).toContainText("Check sprinkler");
  await expect(el("delete-note-n")).toHaveCount(0);
  await el("item-Photos").click();
  await expect(el("item-photo-0")).toBeVisible();
  await expect(el("item-file")).toHaveCount(0);
  await el("item-suggest").click();
  await el("suggest-details").click();
  await el("suggest-note").fill("Keep");
  page.once("dialog", (d) => d.dismiss());
  await page.goBack();
  await expect(el("suggest-note")).toHaveValue("Keep");
});

test("MP4 staff claim photo and suggestion photo use existing upload URLs", async ({ page }) => {
  await open(page, "full", "admin", "&item=tree0");
  const el = (id: string) => page.getByTestId(id);
  let attached = false,
    sent = false,
    puts = 0;
  await page.route("**/api/objects/upload", (r) =>
    r.fulfill({ json: { uploadURL: new URL("/put", r.request().url()).href } }),
  );
  await page.route("**/put", (r) => {
    puts++;
    return r.fulfill({ status: 200 });
  });
  await page.route("**/tree0/attachments", (r) => {
    if (r.request().method() === "POST") {
      const body = r.request().postDataJSON();
      attached = !!body.idempotencyKey && body.uploadURL.endsWith("/put");
    }
    return r.fulfill({ json: attached ? [{ url: "/objects/new", createdAt: new Date() }] : [] });
  });
  await page.route("**/tree0/work", (r) => r.fulfill({ json: { items: [] } }));
  await page.route("**/map-suggestions/mine", (r) => r.fulfill({ json: [] }));
  await page.route("**/map-suggestions", (r) => {
    sent = r.request().postDataJSON().uploadURL.endsWith("/put");
    return r.fulfill({ json: {} });
  });
  const photo = { name: "upload.png", mimeType: "image/png", buffer: Buffer.from("image") };
  await el("item-Photos").click();
  await el("item-file").setInputFiles(photo);
  await el("upload-item").click();
  await expect(el("item-photo-0")).toHaveAttribute("href", "/objects/new");
  await el("item-suggest").click();
  await el("suggest-gone").click();
  await el("suggest-photo").setInputFiles(photo);
  await el("send-suggestion").click();
  await expect(el("details")).toContainText("Thanks.");
  expect(sent && attached).toBe(true);
  expect(puts).toBe(2);
});
test("MP5 mouse circle, switch, close polygon, undo and restore gestures", async ({ page }) => {
  await open(page);
  const t = (s: string) => page.getByTestId(s);
  await t("circle").click();
  const box = (await t("circle-surface").boundingBox())!;
  const x = box.x + box.width / 2,
    y = box.y + box.height / 3;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y);
  await page.mouse.up();
  await expect(t("circle-result")).toContainText("ft across");
  await t("measure").click();
  await expect(t("circle-result")).toHaveCount(0);
  for (const [a, b] of [
    [0, 0],
    [80, 0],
    [80, 90],
    [0, 0],
  ])
    await page.mouse.click(x + a, y + b);
  await expect(t("measure-result")).toContainText("sq ft");
  await t("measure-undo").click();
  await expect(t("measure-result")).not.toContainText("sq ft");
  await t("measure-reset").click();
  await page.mouse.click(x, y);
  await page.mouse.dblclick(x + 50, y);
  await expect(t("measure-done")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(t("measure-surface")).toHaveCount(0);
  const before = await state(page);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await state(page)).center).not.toEqual(before.center);
  await t("zoom-in").click();
  await expect.poll(async () => (await state(page)).zoom).toBeGreaterThan(before.zoom);
});
test("MP5 keyboard tools, editable history prefill and reload", async ({ page }) => {
  await open(page, "full", "property_manager");
  await page.route("**/api/synchub/communities/a/items**", (r) =>
    r.fulfill({
      json: {
        community: { id: "a", name: "Test Ranch" },
        viewer: { canCreate: true, kind: "pm" },
        counts: { open: 0, done: 0, needs_me: 0, unread: 0 },
        items: [],
        nextCursor: null,
      },
    }),
  );
  const t = (s: string) => page.getByTestId(s);
  await t("measure").press("Enter");
  for (const k of ["Space", "Shift+ArrowRight", "Space", "Enter"]) await page.keyboard.press(k);
  await expect(t("measure-done")).toBeDisabled();
  await expect(t("measure-result").locator("strong")).not.toHaveText("0 ft");
  await t("circle").press("Enter");
  await t("circle-500").press("Enter");
  await t("area-order").click();
  await expect(t("order-description")).toHaveValue(/500 ft across/);
  await expect(t("remove-pin")).toBeVisible();
  await t("order-description").fill("Edited");
  expect(page.url()).not.toMatch(/500|lat=|lng=/);
  await page.reload();
  await expect(t("order-description")).toHaveValue("");
  await expect(t("remove-pin")).toHaveCount(0);
});
test.describe("MP8 phone", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("one bar, sheets that open when asked, and a small card", async ({ page }) => {
    await open(page, "views", "admin");
    const t = (s: string) => page.getByTestId(s);
    await expect(t("phone-views")).toContainText("Overview");
    for (const id of ["phone-sheet", "circle", "measure", "present", "edit-map", "zoom-in", "full", "map-review"])
      await expect(t(id)).toHaveCount(0);
    await t("phone-views").tap();
    await t("view-Irrigation").tap();
    await expect(t("phone-sheet")).toHaveCount(0);
    await expect(t("phone-views")).toContainText("1 zone");
    const whole = (await state(page)).zoom;
    await t("phone-list").tap();
    await expect(page.locator('[data-testid^="clock-"]')).toHaveCount(10);
    await expect.poll(async () => (await state(page)).zoom).toBeLessThan(whole);
    await t("clock-controller0").tap();
    await expect(t("phone-sheet")).toHaveCount(0);
    await expect(t("details")).toHaveClass(/pc/);
    await expect(t("item-new")).toBeVisible();
    await t("phone-details").tap();
    await expect(t("item-Notes")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(t("details")).toHaveCount(0);
    await t("phone-views").tap();
    await t("view-Snow").tap();
    await t("phone-list").tap();
    await expect(t("set-order")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(t("phone-list")).toBeVisible();
    await t("phone-more").tap();
    await t("phone-layers").tap();
    await expect(t("phone-sheet")).toContainText("Show or hide");
    await t("phone-close").tap();
    expect((await state(page)).created).toBe(1);
  });
});
test.describe("MP5 tablet", () => {
  test.use({ hasTouch: true, viewport: { width: 820, height: 1100 } });
  test("touch drawing and both orientations", async ({ page }) => {
    await open(page, "water");
    const t = (s: string) => page.getByTestId(s);
    await t("circle").tap();
    const b = (await t("circle-surface").boundingBox())!;
    const y = b.y + 180;
    await page.touchscreen.tap(120, y);
    const h = (await t("circle-handle").boundingBox())!;
    const before = await state(page);
    const session = await page.context().newCDPSession(page);
    for (const [type, x] of [
      ["touchStart", h.x + h.width / 2],
      ["touchMove", 240],
      ["touchEnd", 0],
    ] as const)
      await session.send("Input.dispatchTouchEvent", { type, touchPoints: x ? [{ x, y }] : [] });
    expect((await state(page)).center).toEqual(before.center);
    await expect.poll(async () => (await t("circle-handle").boundingBox())!.x).toBeGreaterThan(210);
    await session.detach();
    await t("measure").tap();
    await expect(t("measure-surface")).toBeVisible();
    await page.touchscreen.tap(130, y);
    await page.touchscreen.tap(220, y);
    await t("measure-done").tap();
    await t("tool-close").tap();
    await t("present").tap();
    await expect(t("tour")).toContainText("This is your property");
    await page.setViewportSize({ width: 1100, height: 820 });
    await t("tour-next").tap();
    await expect(t("tour")).toContainText("How it's watered");
    await expect(t("tour-next")).toHaveText("Finish");
    await t("tour-next").tap();
    await expect(t("tour")).toHaveCount(0);
  });
});
test("MP5 tour hides unsafe text and restores selection and full screen", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, "tour", "admin", "&item=tree0");
  const t = (s: string) => page.getByTestId(s);
  await expect(t("details")).toBeVisible();
  await t("full").click();
  await t("present").click();
  for (const title of [
    "This is your property",
    "How it's watered",
    "The trees",
    "Ready for snow",
    "What got done this year",
    "What needs a decision",
  ]) {
    await expect(t("tour")).toContainText(title);
    await expect(t("tour")).not.toContainText(/Safety|\$|99999|Secret/);
    await page.keyboard.press("ArrowRight");
  }
  await expect(t("tour")).toContainText("Trees #77");
  await expect(t("tour-next")).toHaveText("Finish");
  await page.keyboard.press("ArrowLeft");
  await expect(t("tour")).toContainText("What got done this year");
  await page.keyboard.press("Escape");
  await expect(t("details")).toBeVisible();
  await expect(t("property-map")).toHaveClass(/expanded/);
});
for (const [mode, role] of [
  ["empty", "admin"],
  ["outline", "admin"],
  ["views", "contractor"],
])
  test("MP5 no Present " + mode, async ({ page }) => {
    await open(page, mode, role);
    await expect(page.getByTestId("circle")).toBeVisible();
    await expect(page.getByTestId("present")).toHaveCount(0);
  });

test("Dashboard water link, item search and work order open their map destinations", async ({ page }) => {
  await open(page, "views", "property_manager", "&view=water");
  await expect(page.getByTestId("view-Irrigation")).toHaveAttribute("aria-pressed", "true");
  await page.route("**/api/search?**", (route) =>
    route.fulfill({ json: [{ id: "tree0", label: "tree 0", type: "asset", communityId: "a" }] }),
  );
  await page.getByLabel("Search work orders and mapped items").fill("tree");
  await page.getByTestId("option-search-asset-tree0").click();
  await expect(page.getByTestId("details")).toContainText("tree 0");
  await page.goto("/app/map?community=a&wo=w");
  await expect(page.getByTestId("details")).toContainText("Safety work");
});

test.describe("moving the map", () => {
  const spot = (page: Page) =>
    page.evaluate(() => {
      const p = (window as any).testMap.project([-105, 40]);
      return [p.x, p.y];
    });
  const still = (page: Page) =>
    expect.poll(() => page.evaluate(() => (window as any).testMap.isMoving())).toBe(false);
  async function drag(page: Page, by: number) {
    await page.mouse.move(900, 600);
    await page.mouse.down();
    for (let i = 1; i <= 20; i++) {
      await page.mouse.move(900 - (i * by) / 20, 600);
      await page.waitForTimeout(12);
    }
    await page.waitForTimeout(300);
    await page.mouse.up();
  }
  test("a drag follows the pointer and a scroll never jumps back", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await page.waitForFunction(() => (window as any).testMap?.getZoom() > 14);
    await still(page);
    const before = await spot(page);
    await drag(page, 300);
    await still(page);
    const after = await spot(page);
    expect(Math.abs(before[0] - after[0] - 300)).toBeLessThan(12);
    expect(Math.abs(before[1] - after[1])).toBeLessThan(6);
    let last = (await state(page)).zoom;
    const first = last;
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -50);
      await page.waitForTimeout(35);
      const zoom = (await state(page)).zoom;
      expect(zoom).toBeGreaterThanOrEqual(last - 0.001);
      last = zoom;
    }
    await still(page);
    expect((await state(page)).zoom).toBeGreaterThan(first + 0.5);
  });
  test("grabbing the map during a flight takes over", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page);
    await page.waitForFunction(() => (window as any).testMap?.getZoom() > 14);
    await page.getByTestId("zoom-out").click();
    await page.waitForTimeout(150);
    await drag(page, 120);
    const zoom = (await state(page)).zoom;
    await page.waitForTimeout(600);
    expect((await state(page)).zoom).toBeCloseTo(zoom, 1);
  });
});
for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1024, 768],
])
  test(`nothing is cut off or covered at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, "views");
    await expect(page.getByTestId("present")).toBeVisible();
    await expect(page.getByTestId("view-Snow")).toBeVisible();
    const problems = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll("#mleft, .mact > *, .mrail, .mdock")].map((e) => ({
        name: e.className || e.id,
        r: e.getBoundingClientRect(),
      }));
      const out: string[] = [];
      boxes.forEach(({ name, r }, i) => {
        if (r.left < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) out.push("cut " + name);
        for (const other of boxes.slice(i + 1))
          if (
            r.left < other.r.right &&
            other.r.left < r.right &&
            r.top < other.r.bottom &&
            other.r.top < r.bottom
          )
            out.push(name + " over " + other.name);
      });
      const icons = [...document.querySelectorAll(".mdock svg")].map((e) => e.getBoundingClientRect().width);
      if (new Set(icons).size !== 1) out.push("bottom bar icons differ");
      return out;
    });
    expect(problems).toEqual([]);
  });
test("Snow draws plow areas in a color that shows on asphalt", async ({ page }) => {
  await open(page, "views", "admin", "&view=snow");
  await page.waitForFunction(
    () => {
      const map = (window as any).testMap;
      return (
        map?.getLayer("areas:plow-fill") &&
        map.getPaintProperty("areas:plow-fill", "fill-color") === "#7fb0f5"
      );
    },
    null,
    { timeout: 15000 },
  );
});
test("badges and shapes can be clicked on the map itself", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "full", "admin", "&view=water");
  await page.waitForFunction(() => (window as any).testMap?.getZoom() > 14);
  await expect.poll(() => page.evaluate(() => (window as any).testMap.isMoving())).toBe(false);
  for (const type of ["controller", "zone"]) {
    const point = await page.evaluate((n) => {
      const map = (window as any).testMap,
        p = map.project([-105 + n * 0.0002, 40]),
        box = map.getCanvas().getBoundingClientRect();
      return [box.x + p.x, box.y + p.y];
    }, catalog.indexOf(type));
    await page.mouse.click(point[0], point[1]);
    await expect(page.getByTestId("details")).toContainText(type);
    await page.getByTestId("close-details").click();
    await page.getByTestId("whole").click();
    await expect.poll(() => page.evaluate(() => (window as any).testMap.isMoving())).toBe(false);
  }
});

test("Print: pick a map, change the paper, save the words, download the PDF", async ({ page }) => {
  await open(page, "views", "property_manager");
  const t = (id: string) => page.getByTestId(id);
  await t("print-map").click();
  await expect(t("print-window")).toBeFocused();
  await expect(t("print-map-property")).toHaveAttribute("aria-pressed", "true");
  await t("print-map-water").click();
  await expect(t("print-page-1")).toContainText("Irrigation map");
  await expect(t("print-notes")).toHaveValue(/Pipes are not shown/);
  await t("print-paper-big").click();
  await expect(t("print-count")).toHaveText("1 page, 11 × 17 in");
  await t("print-checklist").check();
  await expect(t("print-page-2")).toContainText("zone checklist");
  await t("print-callout").fill("Shut off at the street first");
  await expect(t("print-page-1")).toContainText("Shut off at the street first");
  await expect(t("print-saved")).toHaveText(/^Saved\. Everyone/);
  const file = page.waitForEvent("download");
  await t("print-pdf").click();
  const download = await file;
  expect(download.suggestedFilename()).toBe("Test Ranch Irrigation map.pdf");
  const pdf = readFileSync((await download.path())!, "latin1");
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf.match(/\/Type\/Page\//g)).toHaveLength(2);
  await expect(t("print-done")).toHaveText("Saved: Test Ranch Irrigation map.pdf");
  await page.keyboard.press("Escape");
  await expect(t("print-window")).toHaveCount(0);
  await expect(t("print-map")).toBeFocused();
  // The paper and the words are still there the next time.
  await t("print-map").click();
  await t("print-map-water").click();
  await expect(t("print-paper-big")).toHaveAttribute("aria-pressed", "true");
  await expect(t("print-callout")).toHaveValue("Shut off at the street first");
});
test("Print: an HOA Admin's words stay on that print; maps with nothing on them can't be picked", async ({ page }) => {
  await open(page, "water", "hoa_admin");
  const t = (id: string) => page.getByTestId(id);
  await t("print-map").click();
  await expect(t("print-map-snow")).toBeDisabled();
  await expect(t("print-map-trees")).toBeDisabled();
  await t("print-notes").fill("Only mine");
  await expect(t("print-saved")).toHaveText("Your changes are only for this print.");
  await expect(t("print-page-1")).toContainText("Only mine");
});
test("Print: a satellite picture that won't load says so, and No photo still prints", async ({ page }) => {
  await open(page, "pictures", "property_manager");
  const t = (id: string) => page.getByTestId(id);
  await t("print-map").click();
  await expect(t("print-retry")).toBeVisible({ timeout: 15000 });
  await t("print-pdf").click();
  await expect(t("print-failed")).toBeVisible({ timeout: 15000 });
  await t("print-failed").getByText("Close").click();
  await t("print-background-none").click();
  const file = page.waitForEvent("download");
  await t("print-pdf").click();
  await file;
});
test("Print: the browser gets one sheet for each page, at the size of the paper", async ({ page }) => {
  await open(page, "views", "property_manager");
  const t = (id: string) => page.getByTestId(id);
  await page.evaluate(() => {
    window.print = () => {
      document.body.dataset.sheets = [...document.querySelectorAll(".pm-sheets svg")].map((s) => s.getAttribute("width")).join();
    };
  });
  await t("print-map").click();
  await t("print-closeups-0").click();
  await t("print-tall-true").click();
  await t("print-now").click();
  await expect(page.locator("body")).toHaveAttribute("data-sheets", "8.5in", { timeout: 15000 });
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  await expect(page.locator(".pm-sheets")).toHaveCount(0);
});
test.describe("Print on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("opens from More and fits the screen", async ({ page }) => {
    await open(page, "views", "property_manager");
    const t = (id: string) => page.getByTestId(id);
    await t("phone-more").click();
    await t("print-map").click();
    await expect(t("print-page-1")).toBeVisible();
    await expect(t("print-paper-letter")).toBeHidden();
    await t("print-details").click();
    await expect(t("print-paper-letter")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});
