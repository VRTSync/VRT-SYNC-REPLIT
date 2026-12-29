import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
type Role = "admin" | "property_manager" | "hoa_admin" | "hoa_member" | "contractor_manager" | "contractor";
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const pdf = { name: "Invoice 7.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") };
const zone = (n: number, lng: number) => ({ id: "z" + n, type: "zone", lat: 40, lng, layerKey: "irrigation", subLayerKey: "zone", name: "Clock C zone " + n, named: true, props: {}, sqFt: null, missing: [], updatedAt: "2026-12-01" });
const items = [zone(1, -105.0001), zone(11, -105.00001), zone(2, -105.01), { ...zone(3, -105), id: "oak", type: "tree", layerKey: "trees", subLayerKey: "tree", name: "Oak" }];
const base = { communityId: "a", communityName: "Fox Hollow", contractor: "High Plains", category: "irrigation", note: null, place: { items: [], whole: false }, placing: false, canEdit: false, work: null };
const rows = () => [
  { ...base, id: "w1", title: "Repair the drip line", invoiceDate: "2026-12-20", amount: 485, pdf: { name: "HP 4125.pdf", href: "/api/synchub/files/f1" }, work: { href: "/synchub/items/w1", label: "Work order #1044" }, place: { items: [{ id: "z11", name: "Clock C zone 11" }], whole: false } },
  { ...base, id: "h1", title: "November maintenance", category: "landscape", invoiceDate: "2026-11-30", amount: null, pdf: { name: "HP 4061.pdf", href: "/api/app/invoices/h1/pdf" }, place: { items: [], whole: true }, canEdit: true },
  { ...base, id: "t1", title: "Grind a stump", contractor: "Tree Co", category: "tree", invoiceDate: "2026-11-12", amount: 380, pdf: null, placing: true, work: { href: "/synchub/items/t1", label: "Work order #1014" } },
];
const waiting = { id: "t1", kind: "work_order", communityId: "a", communityName: "Fox Hollow", contractor: "Tree Co", category: "irrigation", title: "Raise two heads", on: "2026-11-12", spot: "By the pool", note: null, pin: [-105, 40], href: "/synchub/items/t1", pdf: null };

async function start(page: Page, role: Role, at = "/invoices", o: { list?: any[]; fail?: number } = {}) {
  const sent: { method: string; path: string; body: any }[] = [];
  const communities = [{ id: "a", name: "Fox Hollow" }, { id: "b", name: "Stone Creek" }].slice(0, role.startsWith("hoa") ? 1 : 2);
  let list = o.list ?? rows(), queue: any[] = [waiting], fail = o.fail ?? 0;
  const manages = role === "admin" || role === "contractor_manager";
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.host === "upload.test") return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: role.startsWith("hoa") ? "a" : null, companyName: null }, communities, defaultCommunityId: "a" });
    if (p === "/api/communities") return json(communities);
    if (p === "/app-config/map") return json({ mapboxToken: "" });
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 1, solved: 0, waitingOnUs: 1 }, requests: [] });
    if (/map-items$/.test(p)) return json({ community: communities[0], layers: [], items, types: [], can: {}, openSuggestions: 0 });
    if (method !== "GET") sent.push({ method, path: p, body: route.request().postDataJSON?.() ?? null });
    if (p === "/api/objects/upload") return json({ uploadURL: "https://upload.test/x" });
    if (p === "/api/staff/places") return json({ count: queue.length, items: url.searchParams.has("countsOnly") ? [] : queue });
    if (p.startsWith("/api/staff/places/")) {
      if (method === "GET") return json({ ...waiting, id: p.split("/").pop(), title: "Repair the drip line", place: { items: ["z11"], whole: false } });
      queue = [];
      return json({ ok: true });
    }
    if (p === "/api/app/invoices" && method === "GET") {
      if (fail) return fail--, json({ error: "Internal error" }, 403);
      return json({ today: "2026-12-29", invoices: list.filter((i) => !url.searchParams.get("communityId") || i.communityId === url.searchParams.get("communityId")).map((i) => ({ ...i, canEdit: i.canEdit && manages })), canAdd: manages, canPlace: role === "admin", contractors: role === "admin" ? ["High Plains", "Tree Co"] : [] });
    }
    if (p.startsWith("/api/app/invoices")) {
      if (method === "DELETE") list = list.filter((i) => i.id !== p.split("/").pop());
      return json({ id: "new" }, method === "POST" ? 201 : 200);
    }
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app" + at);
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("a plain list with what each invoice was for, and nothing about paying", async ({ page }) => {
  const { t } = await start(page, "property_manager");
  await expect(t("invoice-w1")).toContainText("Clock C zone 11");
  await expect(t("invoice-w1")).toContainText("$485");
  await expect(t("invoice-h1")).toContainText("Whole property");
  await expect(t("invoice-hint")).toContainText("There may be others");
  await expect(t("page-invoices")).not.toContainText(/paid|due|draft/i);
  await expect(t("invoice-add")).toHaveCount(0);
  await t("invoice-search").fill("zone 11");
  await expect(page.locator(".inv-row")).toHaveCount(1);
  await t("invoice-search").fill("nothing like it");
  await page.getByText("Show all invoices").click();
  await t("invoice-contractor").selectOption("Tree Co");
  await expect(page.locator(".inv-row")).toHaveCount(1);
});
test("details open the PDF, the work order and the map item", async ({ page }) => {
  const { t } = await start(page, "hoa_admin");
  await t("invoice-w1").click();
  await expect(t("invoice-pdf")).toHaveAttribute("href", "/api/synchub/files/f1");
  await expect(t("invoice-work")).toHaveAttribute("href", "/app/synchub/items/w1");
  await expect(t("invoice-map")).toHaveAttribute("href", "/app/map?item=z11");
  for (const id of ["invoice-edit", "invoice-remove", "invoice-place"]) await expect(t(id)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(t("invoice-details")).toHaveCount(0);
  await t("invoice-t1").click();
  await expect(t("invoice-details")).toContainText("VRTSync is adding this to the map");
});
test("an Account Manager adds one; the place is optional", async ({ page }) => {
  const { t, sent } = await start(page, "contractor_manager");
  await t("invoice-add").click();
  await t("invoice-save").click();
  await expect(t("invoice-add-drawer")).toContainText("Attach the PDF.");
  await expect(t("invoice-from")).toHaveCount(0);
  await t("invoice-file").setInputFiles(pdf);
  await t("invoice-title").fill("Raise two heads");
  await t("invoice-type").selectOption("irrigation");
  await expect(t("place-skip")).toContainText("VRTSync will put it on the map");
  // A number has to match whole: zone 1 is not zone 11.
  await t("place-search").fill("zone 1");
  await expect(t("place-results").locator(".pl-row")).toHaveCount(1);
  await t("place-z1").click();
  await t("place-search").fill("");
  await expect(t("place-z1")).toHaveAttribute("aria-pressed", "true");
  await t("invoice-save").click();
  await expect(t("invoice-add-drawer")).toHaveCount(0);
  const post = sent.find((s) => s.path === "/api/app/invoices")!;
  expect(post.body).toMatchObject({ communityId: "a", title: "Raise two heads", category: "irrigation", amount: null, pdf: { url: "https://upload.test/x", name: "Invoice 7.pdf" }, place: { items: ["z1"], whole: false } });
});
test("staff say who it is from, edit, remove and correct a place", async ({ page }) => {
  const { t, sent } = await start(page, "admin", "/invoices?community=a");
  await expect(page).toHaveURL(/\/app\/invoices$/);
  await t("invoice-add").click();
  await t("invoice-save").click();
  await expect(t("invoice-add-drawer")).toContainText("Say who it is from.");
  await t("invoice-close").click();
  await t("invoice-h1").click();
  await t("invoice-edit").click();
  await t("place-whole").click();
  await t("invoice-save").click();
  await expect.poll(() => sent.at(-1)?.method).toBe("PUT");
  expect(sent.at(-1)!.body).toMatchObject({ contractor: "High Plains", place: { items: [], whole: false } });
  await t("invoice-remove").click();
  await t("invoice-remove-yes").click();
  await expect(t("invoice-h1")).toHaveCount(0);
  await t("invoice-w1").click();
  await t("invoice-place").click();
  await expect(t("place-z11")).toHaveAttribute("aria-pressed", "true");
  await t("place-z11").click();
  await expect(t("place-save")).toBeDisabled();
  await t("place-z1").click();
  await t("place-save").click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ kind: "work_order", items: ["z1"], whole: false });
});
test("staff place what nobody could, from Support", async ({ page }) => {
  const { t, sent } = await start(page, "admin", "/support");
  await expect(t("link-nav-support")).toContainText("2");
  await t("to-place-t1").click();
  await expect(t("place-drawer")).toContainText("By the pool");
  // Closest first, and nothing far away.
  await expect(page.locator(".pl-row b")).toHaveText(["Clock C zone 11", "Clock C zone 1"]);
  await t("place-z11").click();
  await t("place-save").click();
  await expect(t("place-queue")).toContainText("Everything finished so far is on the map.");
  expect(sent.at(-1)).toMatchObject({ method: "PUT", path: "/api/staff/places/t1", body: { kind: "work_order", items: ["z11"], whole: false } });
});
test("empty, failed and not allowed", async ({ page }) => {
  let { t } = await start(page, "hoa_member", "/invoices", { list: [] });
  await expect(t("invoice-empty")).toContainText("No invoices here yet");
  await page.unrouteAll();
  ({ t } = await start(page, "hoa_member", "/invoices", { fail: 1 }));
  await t("invoice-retry").click();
  await expect(t("invoice-w1")).toBeVisible();
  await page.unrouteAll();
  await start(page, "contractor");
  await expect(page.locator("#page-content")).toContainText("Invoices are not part of your account.");
});
test("fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t } = await start(page, "contractor_manager");
  await expect(t("invoice-w1")).toBeVisible();
  expect(await page.locator("#page-content").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await t("invoice-add").click();
  await t("invoice-type").selectOption("irrigation");
  expect(await t("invoice-add-drawer").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});
