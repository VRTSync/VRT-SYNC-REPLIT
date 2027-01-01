import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const work = (number: number, title: string, o: object = {}) => ({ id: "w" + number, number, title, category: "tree", type: "extra_work", contractor: "Green Co", place: "Pool", priceCents: 42000, finishedOn: null, waiting: null, status: "Approved", decision: false, safety: false, outside: null, ...o });
const full = {
  finished: [work(1, "Remove the aspen", { finishedOn: "2026-12-10" }), work(2, "Fix the fence", { finishedOn: "2026-12-05", category: "site", contractor: null, outside: "Fence Co" })],
  open: [work(3, "Replace the spruce", { decision: true, waiting: "Waiting on the HOA Admin, 3 days", status: "Price sent" }), work(4, "Grind the stump")],
  services: [{ id: "s1", name: "Bed cleanup", category: "landscape", contractor: "Green Co", day: "2026-12-12", state: "done" }, { id: "s2", name: "Backflow test", category: "irrigation", contractor: "Green Co", day: "2026-12-20", state: "late" }],
  invoices: [],
};
const oak = { id: "oak", type: "tree", lat: 40, lng: -105, layerKey: "trees", subLayerKey: "tree", name: "Oak 1", named: true, props: { species: "Oak" }, sqFt: null, missing: [], updatedAt: "2026-12-01" };

async function start(page: Page, role: string, o: { empty?: boolean; fail?: number; water?: boolean } = {}) {
  const asked: string[] = [];
  let fail = o.fail ?? 0;
  await page.clock.setFixedTime(new Date("2026-12-31T18:00:00Z"));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: role.startsWith("hoa") ? "a" : null, companyName: null }, communities: [{ id: "a", name: "Fox Hollow" }], defaultCommunityId: "a" });
    if (p === "/api/communities") return json([{ id: "a", name: "Fox Hollow" }]);
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 0, solved: 0, waitingOnUs: 0 }, requests: [] });
    if (p === "/api/app/water") {
      if (o.water === false) return json({ error: "Not now" }, 403);
      const use = (gallons: number) => ({ gallons, cost: null, full: true });
      return json({ today: "2026-12-31", can: { edit: false, work: true, cost: true }, notes: [], bills: [], meters: o.empty ? [] : [{ id: "m", name: "Pool", number: "1", unit: "gal", months: { "2025-07": use(100000), "2026-07": use(150000) } }] });
    }
    if (p === "/api/app/reports/property") {
      asked.push(url.searchParams.get("from") + " " + url.searchParams.get("to"));
      if (fail) return fail--, json({ error: "Not now" }, 403);
      return json({ today: "2026-12-31", community: "Fox Hollow", ...(o.empty ? { finished: [], open: [], services: [], invoices: [] } : full) });
    }
    if (/map-items$/.test(p)) return json({ community: { id: "a", name: "Fox Hollow" }, layers: [], items: o.empty ? [] : [oak], types: [], can: {}, openSuggestions: 0 });
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app/reports?community=a");
  return { asked, t: (id: string) => page.getByTestId(id) };
}

test("one screen that says what was done, what is late and what needs a decision", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { t, asked } = await start(page, "property_manager");
  await expect(t("report-counts")).toHaveText(/2Work orders finished1Contract services done2Open today→1Need a decision→/);
  await expect(t("report-decisions")).toContainText("Waiting on the HOA Admin, 3 days");
  await expect(t("report-decisions")).not.toContainText("Grind the stump");
  await expect(t("report-services")).toContainText("Was due Dec 20");
  await expect(t("report-finished")).not.toContainText("Remove the aspen");
  await expect(t("report-water")).toContainText("50% more than");
  // All of it fits without scrolling.
  await expect.poll(async () => { const b = (await t("report-water").boundingBox())!; return b.y + b.height; }).toBeLessThanOrEqual(900);
  await t("report-period").selectOption("2026-11");
  await expect(t("report-dates")).toHaveText("Nov 1 to Nov 30, 2026");
  expect(asked).toEqual(["2026-10-01 2026-12-31", "2026-11-01 2026-11-30"]);
});

test("the board packet prints what was chosen, and remembers", async ({ page }) => {
  const { t } = await start(page, "hoa_member");
  await t("report-open-print").click();
  const packet = page.locator(".rp-print");
  await expect(packet).toContainText("Remove the aspen");
  await t("part-finished").click();
  await expect(packet).not.toContainText("Remove the aspen");
  const [saved] = await Promise.all([page.waitForEvent("download"), t("report-pdf").click()]);
  expect(saved.suggestedFilename()).toBe("Fox Hollow board packet 2026-12-31.pdf");
  await t("report-print-close").click();
  await page.reload();
  await t("report-open-print").click();
  await expect(t("part-finished")).toHaveAttribute("aria-pressed", "false");
});

test("everything mapped on the property, with a spreadsheet", async ({ page }) => {
  const { t } = await start(page, "hoa_admin");
  await t("tab-property").click();
  await expect(t("inventory-counts")).toContainText("Trees");
  const [saved] = await Promise.all([page.waitForEvent("download"), t("report-csv").click()]);
  expect(readFileSync(await saved.path(), "utf8")).toContain("Trees,Trees,Oak 1,Oak,");
});

test("empty, failed and not allowed", async ({ page }) => {
  const none = await start(page, "admin", { empty: true });
  await expect(none.t("report-decisions")).toContainText("Nothing is waiting for a yes or no");
  await expect(none.t("report-water")).toContainText("No water bills yet");
  await page.unrouteAll();
  const bad = await start(page, "hoa_admin", { fail: 1, water: false });
  await bad.t("report-retry").click();
  await expect(bad.t("report-counts")).toBeVisible();
  await expect(bad.t("report-water")).toContainText("could not load");
  await page.unrouteAll();
  const am = await start(page, "contractor_manager");
  await expect(page.getByText("Reports are not part of your account")).toBeVisible();
  expect(am.asked).toEqual([]);
});
