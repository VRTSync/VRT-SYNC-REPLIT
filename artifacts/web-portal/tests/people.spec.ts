import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
type Role = "admin" | "property_manager" | "hoa_admin" | "hoa_member" | "contractor_manager";
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const person = (id: string, role: string, name: string, o: object = {}) => ({ id, role, name, signIn: id + "@test.local", communityId: "a", isActive: true, waiting: false, lastActiveAt: new Date().toISOString(), ...o });
const start0 = () => [
  person("h", "hoa_admin", "Dana Whitfield"), person("b", "hoa_member", "Luis Ortega"), person("n", "hoa_member", "Priya Nair", { waiting: true, lastActiveAt: null }),
  person("o", "hoa_member", "Tom Becker", { isActive: false }), person("e", "hoa_member", "Ellen Shaw", { communityId: "b" }),
] as any[];

async function start(page: Page, role: Role, at = "/users", o: { data?: any[]; fail?: number; limit?: number } = {}) {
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
    if (p.startsWith("/api/app/people")) {
      const id = p.split("/")[4], body = route.request().postDataJSON?.() ?? null, pm = role === "property_manager";
      if (method !== "GET") {
        sent.push({ method, path: p, body });
        if (body.email === "taken@test.local") return json({ error: "Someone already signs in with that email." }, 409);
        if (method === "POST") return list.push(person("new", body.role, body.name, { signIn: body.email, communityId: body.communityId, lastActiveAt: null, waiting: true })), json({ id: "new" }, 201);
        const row = list.find((x) => x.id === id);
        if (body.role) list.forEach((x) => { if (x.communityId === row.communityId && x.role === "hoa_admin") x.role = "hoa_member"; });
        if (body.email) row.signIn = body.email;
        for (const k of ["name", "role", "isActive"]) if (k in body) row[k] = body[k];
        return json({ ok: true });
      }
      if (fail) return fail--, json({ error: "Internal error" }, 403);
      const c = url.searchParams.get("communityId"), own = (x: any) => !c || x.communityId === c;
      return json({ people: list.filter(own).map((x) => ({ ...x, you: !pm && x.id === "h", canManage: pm || x.role === "hoa_member" })), others: [{ id: "m", name: "Morgan Reyes", role: "property_manager", company: null, communityId: "a" }].filter(own), canAdd: pm ? ["hoa_admin", "hoa_member"] : ["hoa_member"], boardLimits: { a: o.limit ?? 4, b: 4 } });
    }
    if (p === "/api/support" && method === "POST") return sent.push({ method, path: p, body: route.request().postDataJSON() }), json({ id: "s" }, 201);
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app" + at);
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("the list says who is on, who has not signed in, and who else can look", async ({ page }) => {
  const { t } = await start(page, "property_manager");
  await expect(t("people-hoa_admin-a")).toContainText("Dana Whitfield");
  await expect(t("people-hoa_member-a")).toContainText("2 of 4");
  await expect(t("person-n")).toContainText("Hasn't signed in yet");
  await expect(t("people-others-a")).toContainText("Morgan Reyes");
  await expect(t("person-o")).toBeHidden();
  await t("people-off-a").getByText("Access turned off").click();
  await expect(t("person-o")).toContainText("Access is off");
});

test("adding someone gives a sign-in message that is shown once", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: "http://127.0.0.1:3100" });
  const { t, sent } = await start(page, "property_manager");
  await t("person-add").click();
  await t("person-create").click();
  for (const text of ["Pick what they are.", "Enter their name.", "Enter their email address."]) await expect(t("person-add-drawer")).toContainText(text);
  await t("person-role-hoa_admin").click();
  await expect(t("person-add-drawer")).toContainText("already has an HOA Admin");
  await t("person-role-hoa_member").click();
  await t("person-name").fill("Nora Quinn");
  await t("person-email").fill("taken@test.local");
  await t("person-create").click();
  await expect(t("person-add-drawer").getByRole("alert")).toContainText("already signs in");
  await t("person-email").fill("Nora@Test.Local");
  await t("person-create").click();
  await expect(t("person-added")).toContainText("Nora Quinn can sign in");
  const { password, ...body } = sent.at(-1)!.body;
  expect(body).toEqual({ communityId: "a", role: "hoa_member", name: "Nora Quinn", email: "nora@test.local" });
  expect(password).toMatch(/^[a-z]+-[a-z]+-[a-z]+-\d{3}$/);
  await t("person-copy").click();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("Hi Nora, you now have access to VRTSync.");
  expect(text).toContain("http://127.0.0.1:3100/web/login");
  expect(text).toContain(password);
  await t("person-done").click();
  await expect(page.locator("body")).not.toContainText(password);
  await expect(t("people-hoa_member-a")).toContainText("3 of 4");
});

test("forgotten password, details, hand over, and access off and on", async ({ page }) => {
  const { t, sent } = await start(page, "property_manager");
  await t("person-b").click();
  await t("person-password").click();
  await t("person-yes").click();
  await expect(t("person-handover")).toContainText("Hi Luis, here is a new temporary password");
  await expect(t("person-handover")).toContainText(sent[0].body.password);
  await t("person-edit").click();
  await t("person-email").fill("nope");
  await expect(t("person-save")).toBeDisabled();
  await t("person-email").fill("luis2@test.local");
  await t("person-save").click();
  await expect(t("person-view")).toContainText("luis2@test.local");
  await t("person-swap").click();
  await expect(t("person-view")).toContainText("Dana Whitfield a Board Member");
  await t("person-yes").click();
  await expect(t("people-hoa_admin-a")).toContainText("Luis Ortega");
  await t("person-off").click();
  await t("person-yes").click();
  await expect(t("person-on")).toBeVisible();
  expect(sent.slice(1).map((s) => [s.path, s.body])).toEqual([["/api/app/people/b", { name: "Luis Ortega", email: "luis2@test.local" }], ["/api/app/people/b", { role: "hoa_admin" }], ["/api/app/people/b", { isActive: false }]]);
});

test("an HOA Admin manages the board only, and can ask for more places", async ({ page }) => {
  const { t, sent } = await start(page, "hoa_admin", "/users", { limit: 2 });
  await expect(t("person-add")).toContainText("Add Board Member");
  await t("person-h").click();
  await expect(t("person-view")).toContainText("This is you");
  await expect(t("person-edit")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await t("person-b").click();
  await expect(t("person-password")).toBeVisible();
  await expect(t("person-swap")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(t("people-open-hoa_member-a")).toHaveCount(0);
  await t("people-more-a").click();
  await expect(t("people-full-a")).toContainText("Sent.");
  expect(sent.at(-1)).toMatchObject({ path: "/api/support", body: { communityId: "a", subject: "More Board Member places" } });
});

test("Board Members and Account Managers don't have the page", async ({ page }) => {
  for (const role of ["hoa_member", "contractor_manager"] as const) {
    await start(page, role);
    await expect(page.getByText("Managing users is not part of your account.")).toBeVisible();
    await page.unrouteAll();
  }
});

test("all properties, retry, and a phone never scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t, sent } = await start(page, "property_manager", "/users", { fail: 1 });
  await t("people-retry").click();
  await expect(t("person-b")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await t("text-active-community").click();
  await t("button-community-all").click();
  await t("people-open-hoa_admin-b").click();
  await t("person-name").fill("Ari Cole");
  await t("person-email").fill("ari@test.local");
  await t("person-create").click();
  await expect(t("person-added")).toBeVisible();
  expect(sent.at(-1)!.body).toMatchObject({ communityId: "b", role: "hoa_admin" });
});
