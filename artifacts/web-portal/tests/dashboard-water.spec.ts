import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const use = (gallons: number) => ({ gallons, cost: null, full: true });
const water = (now: number) => ({
  today: "2026-12-31", can: { edit: false, work: true }, notes: [], bills: [],
  meters: [{ id: "m", name: "Pool", number: "1", unit: "gal", months: { "2025-07": use(100000), "2026-07": use(190000), "2025-11": use(100000), "2026-11": use(now) } }],
});

async function start(page: Page, role: string, now = 145000, bills = true) {
  const asked: string[] = [];
  const two = !role.startsWith("hoa"), communities = [{ id: "a", name: "Fox Hollow" }, { id: "b", name: "Elk Run" }].slice(0, two ? 2 : 1);
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname;
    const json = (body: unknown) => route.fulfill({ json: body });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: two ? null : "a", companyName: null }, communities, defaultCommunityId: null });
    if (p === "/api/communities") return json(communities);
    if (p === "/app-config/map") return json({ mapboxToken: "" });
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/app/water")) {
      asked.push(p);
      const empty = { ...water(now), meters: [] };
      if (p.endsWith("/all")) return json({ properties: bills ? [{ id: "a", name: "Fox Hollow", ...water(now) }, { id: "b", name: "Elk Run", ...water(100000) }] : [] });
      return json(bills ? water(url.searchParams.get("communityId") === "a" ? now : 100000) : empty);
    }
    if (p === "/api/app/dashboard/properties") return json({ today: "2026-12-31", properties: [] });
    if (p === "/api/app/dashboard") {
      const id = url.searchParams.get("communityId");
      return json({ today: "2026-12-31", scope: id ? { kind: "property", communityId: id, name: "Fox Hollow" } : { kind: "all" }, person: { name: "Test User", role, company: null, assignedCount: 2 }, strip: [], needs: [], comingUp: [], activityGroups: [], needsGroups: [], needsTotal: 0, workUnavailable: false, crewFeaturesOff: false, layerPreference: null });
    }
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app/");
  await expect(page.getByTestId("section-coming-up")).toBeVisible();
  return asked;
}

test("one property shows its water, and only a recent unusual month", async ({ page }) => {
  await start(page, "hoa_admin");
  await expect(page.getByTestId("dash-water")).toContainText("335,000 gallons in 2026");
  await expect(page.getByTestId("dash-water")).toContainText("68% more than the same months of 2025");
  await expect(page.getByTestId("dash-water-look")).toHaveText("Pool, November45% more than last November");
  await page.getByTestId("dash-water-open").click();
  await expect(page.getByTestId("page-water")).toBeVisible();
});

test("All properties lists only the ones with unusual water, and opens that one", async ({ page }) => {
  const asked = await start(page, "property_manager");
  const watch = page.getByTestId("dash-water-watch");
  await expect(watch).toContainText("Fox Hollow");
  await expect(watch).not.toContainText("Elk Run");
  expect(new Set(asked)).toEqual(new Set(["/api/app/water/all"]));
  await watch.getByRole("link").click();
  await expect(page.getByTestId("page-water")).toContainText("Fox Hollow");
});

test("nothing unusual, no bills, and contractors", async ({ page }) => {
  await start(page, "property_manager", 100000);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("dash-water-watch")).toHaveCount(0);
  await page.unrouteAll();
  await start(page, "hoa_member", 145000, false);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("dash-water")).toHaveCount(0);
  await page.unrouteAll();
  for (const role of ["contractor_manager", "contractor"]) {
    const asked = await start(page, role);
    await page.waitForLoadState("networkidle");
    expect(asked, role).toEqual([]);
    await page.unrouteAll();
  }
});
