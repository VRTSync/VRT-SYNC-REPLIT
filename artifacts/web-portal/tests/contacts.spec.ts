import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
type Role = "admin" | "property_manager" | "hoa_admin" | "hoa_member" | "contractor_manager";
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const row = (id: string, contactType: string, name: string, o: object = {}) => ({ id, communityId: "a", contactType, name, title: null, company: null, phone: null, email: null, notes: null, ...o });
const start0 = () => [
  row("v", "Vendor", "Roof Co", { title: "Warranty", phone: "303.555.0165 ext. 12", email: "claims@test.local", notes: "Building 7" }),
  row("b", "HOA Board", "Board President", { email: "board@test.local" }),
  row("e", "Emergency", "After hours", { phone: "(303) 555-0110", notes: "Press 2" }),
  row("x", "Contractor", "Grounds Co", { communityId: "b", communityName: "Stone Creek", phone: "911" }),
] as any[];

async function start(page: Page, role: Role, at = "/contacts", o: { data?: any[]; fail?: number } = {}) {
  const sent: { method: string; path: string; body: any }[] = [];
  const communities = [{ id: "a", name: "Fox Hollow" }, { id: "b", name: "Stone Creek" }].slice(0, role.startsWith("hoa") ? 1 : 2);
  let list = o.data ?? start0();
  let fail = o.fail ?? 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: role.startsWith("hoa") ? "a" : null, companyName: null }, communities, defaultCommunityId: "a" });
    if (p === "/api/communities") return json(communities);
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 0, solved: 0, waitingOnUs: 0 }, requests: [] });
    if (p.startsWith("/api/contacts")) {
      const id = p.split("/")[3], body = route.request().postDataJSON?.() ?? null;
      if (method !== "GET") sent.push({ method, path: p, body });
      if (method === "POST") return list.push(row("n", body.contactType, body.name, body)), json({}, 201);
      if (method === "PUT") return json(Object.assign(list.find((x) => x.id === id), body));
      if (method === "DELETE") return (list = list.filter((x) => x.id !== id)), route.fulfill({ status: 204 });
      if (fail) return fail--, json({ error: "Internal error" }, 403);
      const c = url.searchParams.get("communityId");
      return json(list.filter((x) => !c || x.communityId === c));
    }
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app" + at);
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("emergency comes first, cards call and email, and search reads names, notes and numbers", async ({ page }) => {
  const { t } = await start(page, "property_manager");
  await expect(page.locator(".ct-group h2")).toHaveText(["Emergency", "HOA Board", "Vendors"]);
  await expect(t("contact-v").getByRole("link", { name: /Call Roof Co/ })).toHaveAttribute("href", "tel:3035550165,12");
  await expect(t("contact-v")).toContainText("(303) 555-0165 x12");
  await expect(t("contact-b").getByRole("link")).toHaveAttribute("href", "mailto:board@test.local");
  for (const text of ["building 7", "555-0165", "5550165", "warranty roof"]) {
    await t("contact-search").fill(text);
    await expect(page.locator(".ct-card")).toHaveCount(1);
    await expect(t("contact-v")).toBeVisible();
  }
  await t("contact-search").fill("zzz");
  await expect(t("contact-nothing")).toBeVisible();
});

test("add, edit and remove", async ({ page }) => {
  const { t, sent } = await start(page, "hoa_admin");
  await t("contact-add").click();
  await t("contact-save").click();
  for (const text of ["Enter a name.", "Pick a type.", "Add a phone number or an email."]) await expect(t("contact-form")).toContainText(text);
  expect(sent).toHaveLength(0);
  await t("contact-name").fill("Tree Co");
  await t("contact-type-Contractor").click();
  await t("contact-phone").fill("3035550144");
  await t("contact-save").click();
  await expect(t("contact-group-Contractor")).toContainText("Tree Co");
  await t("contact-open-v").click();
  await expect(t("contact-view")).toContainText("Building 7");
  await t("contact-edit").click();
  await t("contact-email").fill("nope");
  await t("contact-save").click();
  await expect(t("contact-form")).toContainText("Check the email.");
  await t("contact-email").fill("");
  await t("contact-save").click();
  await expect(t("contact-view")).toBeVisible();
  await expect(t("contact-email")).toHaveCount(0);
  await t("contact-remove").click();
  await t("contact-remove-yes").click();
  await expect(t("contact-v")).toHaveCount(0);
  expect(sent.map((s) => [s.method, s.path])).toEqual([["POST", "/api/contacts"], ["PUT", "/api/contacts/v"], ["DELETE", "/api/contacts/v"]]);
  expect(sent[0].body).toEqual({ communityId: "a", name: "Tree Co", contactType: "Contractor", title: null, company: null, phone: "(303) 555-0144", email: null, notes: null });
  expect(sent[1].body).toMatchObject({ email: null, phone: "(303) 555-0165 x12" });
  expect(sent[1].body).not.toHaveProperty("communityId");
});

test("Board Members look only. Account Managers have no contacts", async ({ page }) => {
  let { t } = await start(page, "hoa_member");
  await t("contact-open-v").click();
  await expect(t("contact-call")).toBeVisible();
  await expect(t("contact-edit")).toHaveCount(0);
  await expect(t("contact-remove")).toHaveCount(0);
  await expect(t("contact-add")).toHaveCount(0);
  await page.unrouteAll();
  ({ t } = await start(page, "contractor_manager"));
  await expect(page.getByText("Contacts are not part of your account.")).toBeVisible();
});

test("staff see every property and must pick one when adding", async ({ page }) => {
  const { t, sent } = await start(page, "admin");
  await expect(page.locator(".ct-group h2")).toHaveText(["Fox Hollow", "Stone Creek"]);
  await t("contact-add").click();
  await t("contact-name").fill("Gate Co");
  await t("contact-type-Vendor").click();
  await t("contact-phone").fill("303-555-0100");
  await t("contact-save").click();
  await expect(t("contact-form")).toContainText("Pick the property.");
  await t("contact-property").selectOption("b");
  await t("contact-save").click();
  await expect(t("contact-group-b")).toContainText("Gate Co");
  expect(sent[0].body.communityId).toBe("b");
  await page.goto("http://127.0.0.1:3100/app/contacts?community=b");
  await expect(page).toHaveURL(/\/app\/contacts$/);
  await expect(page.locator(".ct-group h2")).toHaveText(["Contractors", "Vendors"]);
});

test("empty, retry, and a phone never scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let { t } = await start(page, "property_manager", "/contacts", { fail: 1 });
  await t("contact-retry").click();
  await expect(t("contact-v")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.unrouteAll();
  ({ t } = await start(page, "hoa_member", "/contacts", { data: [] }));
  await expect(t("contact-empty")).toContainText("Your Property Manager or HOA Admin can add them.");
});
