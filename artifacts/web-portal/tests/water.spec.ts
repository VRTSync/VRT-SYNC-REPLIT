import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const months = (july: number) => Object.fromEntries([2025, 2026].flatMap((y) => ["05", "06", "07"].map((m) => {
  const gallons = y === 2026 && m === "07" ? july : 100000;
  return [`${y}-${m}`, { gallons, cost: (gallons / 1000) * (y === 2026 ? 8 : 7), full: true }];
})));

async function start(page: Page, role: string, o: { empty?: boolean; fail?: number } = {}) {
  const sent: { method: string; path: string; body: any }[] = [];
  const staff = role === "admin";
  let fail = o.fail ?? 0;
  await page.clock.setFixedTime(new Date("2026-08-20T18:00:00Z"));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: role.startsWith("hoa") ? "a" : null, companyName: null }, communities: [{ id: "a", name: "Fox Hollow" }], defaultCommunityId: "a" });
    if (p === "/api/communities") return json([{ id: "a", name: "Fox Hollow" }]);
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 0, solved: 0, waitingOnUs: 0 }, requests: [] });
    if (p.startsWith("/api/app/water")) {
      if (method !== "GET") return sent.push({ method, path: p, body: route.request().postDataJSON?.() ?? null }), json({ saved: 1 });
      if (fail) return fail--, json({ error: "Not now" }, 403);
      return json({
        today: "2026-08-20", can: { edit: staff, work: role !== "hoa_member" },
        meters: o.empty ? [] : [{ id: "m1", name: "Pool", number: "4410", unit: "kgal", months: months(150000) }, { id: "m2", name: "Entry", number: "4411", unit: "kgal", months: months(100000) }],
        notes: [],
        bills: staff && !o.empty ? [{ id: "b1", meterId: "m1", from: "2026-07-01", to: "2026-07-31", gallons: 150000, cost: 1200, source: "Pasted" }] : [],
      });
    }
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app/water?community=a");
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("compares two years in gallons and dollars, and explains an unusual month", async ({ page }) => {
  const { t } = await start(page, "property_manager");
  await expect(t("water-total")).toHaveText("650,000 gallons in 2026 so far, $5,200");
  await expect(t("water-vs")).toHaveText("8% more than 2025, the 3 months both years have");
  await expect(t("water-look")).toContainText("50% more than last July. That's 50,000 extra gallons, about $400.");
  await t("by-dollars").click();
  await expect(t("water-total")).toHaveText("$5,200 in 2026 so far");
  await expect(t("water-rate")).toHaveText("1,000 gallons cost $8.00, up from $7.00");
  await t("water-see").click();
  await expect(t("water-meter")).toHaveValue("m1");
  await t("view-years").click();
  await t("water-table-toggle").click();
  await expect(t("water-table")).toContainText("$1,200");
  await expect(t("water-open-add")).toHaveCount(0);
  await expect(t("water-bills")).toHaveCount(0);
});

test("contractors have no Water page, and Board Members only look", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => void (r.url().includes("/api/app/water") && asked.push(r.url())));
  for (const role of ["contractor_manager", "contractor"]) {
    await start(page, role);
    await expect(page.getByText("Water is not part of your account")).toBeVisible();
    await expect(page.getByRole("link", { name: "Water", exact: true })).toHaveCount(0);
    await page.unrouteAll();
  }
  expect(asked).toEqual([]);
  const member = await start(page, "hoa_member");
  await expect(member.t("water-look")).toBeVisible();
  await expect(member.t("water-work")).toHaveCount(0);
});

test("staff paste bills, fix what is wrong, and save them once", async ({ page }) => {
  const { t, sent } = await start(page, "admin");
  await t("water-open-add").click();
  await t("water-paste").fill("Meter,From,To,Amount,Cost\n4410,2026-07-15,2026-08-14,110,880\n9999,8/1/2026,8/15/2026,12,\n");
  await expect(t("water-row")).toHaveCount(2);
  await expect(t("water-check")).toHaveText("1 line needs a fix, 1 new meter");
  await t("water-save").click();
  expect(sent).toEqual([]);
  await t("water-row").first().getByLabel("From").fill("2026-08-01");
  await expect(t("water-check")).toHaveText("2 bills are ready, 1 new meter");
  await t("water-save").click();
  await expect(t("water-add")).toHaveCount(0);
  expect(sent).toEqual([{ method: "POST", path: "/api/app/water/bills", body: { communityId: "a", unit: "kgal", bills: [
    { meter: "4410", from: "2026-08-01", to: "2026-08-14", amount: 110, cost: 880, source: "Pasted" },
    { meter: "9999", from: "2026-08-01", to: "2026-08-15", amount: 12, cost: null, source: "Pasted" },
  ] } }]);
});

test("says what is happening when there is nothing yet or it cannot load", async ({ page }) => {
  const none = await start(page, "hoa_admin", { empty: true });
  await expect(none.t("water-empty")).toContainText("VRTSync adds the water bills for you");
  await page.unrouteAll();
  const bad = await start(page, "hoa_admin", { fail: 1 });
  await bad.t("water-retry").click();
  await expect(bad.t("water-total")).toBeVisible();
});
