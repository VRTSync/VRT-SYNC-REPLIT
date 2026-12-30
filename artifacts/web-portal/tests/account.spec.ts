import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

async function start(page: Page, role = "property_manager", o: { fail?: boolean } = {}) {
  const sent: any[] = [];
  const user: any = { id: "u1", role, displayName: "Morgan Reyes", username: "morgan@test.local", companyName: "Peak HOA", avatarUrl: null, createdAt: "2026-03-02T12:00:00Z", hoaCommunityId: role.startsWith("hoa") ? "a" : null };
  const alerts: any = { hubMessages: true, hubReminders: true };
  let fail = o.fail;
  await page.route("**/*", async (route) => {
    const r = route.request(), url = new URL(r.url()), p = url.pathname, method = r.method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p === "/objects/me.png") return route.fulfill({ body: PNG, contentType: "image/png" });
    if (p === "/put") return sent.push("put"), route.fulfill({ body: "" });
    if (p === "/api/objects/upload") return json({ uploadURL: "http://127.0.0.1:3100/put" });
    if (p === "/api/auth/me") {
      if (method === "PATCH") {
        const body = r.postDataJSON();
        sent.push(body);
        if (body.currentPassword === "wrong") return json({ message: "Current password is incorrect" }, 400);
        if (body.displayName) user.displayName = body.displayName;
        if ("avatarUrl" in body) user.avatarUrl = body.avatarUrl && "/objects/me.png";
        return json(user);
      }
      return json({ user, communities: [{ id: "a", name: "Fox Hollow" }, { id: "b", name: "Stone Creek" }].slice(0, role.startsWith("hoa") ? 1 : 2), defaultCommunityId: "a" });
    }
    if (p === "/api/notification-preferences") {
      if (fail) return (fail = false), json({ error: "no" }, 403);
      if (method === "PATCH") { sent.push(r.postDataJSON()); Object.assign(alerts, r.postDataJSON()); }
      return json(alerts);
    }
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 0, solved: 0, waitingOnUs: 0 }, requests: [] });
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app/account");
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("the name saves without a password and shows in the top bar", async ({ page }) => {
  const { sent, t } = await start(page);
  await expect(t("account-save")).toBeDisabled();
  await t("account-name").fill("Morgan R. Reyes");
  await t("account-save").click();
  await expect(t("text-user-name")).toHaveText("Morgan R. Reyes");
  expect(sent).toEqual([{ displayName: "Morgan R. Reyes" }]);
});

test("a photo shows in the top bar and can be removed", async ({ page }) => {
  const { sent, t } = await start(page);
  await t("account-photo-file").setInputFiles({ name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await expect(page.getByRole("alert")).toContainText("JPG, PNG or WebP");
  await t("account-photo-file").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: PNG });
  await expect(page.locator(".user-avatar img")).toBeVisible();
  await t("account-photo-remove").click();
  await expect(page.locator(".user-avatar img")).toHaveCount(0);
  expect(sent).toEqual(["put", { avatarUrl: "http://127.0.0.1:3100/put" }, { avatarUrl: null }]);
});

test("a new password follows the real rules and needs the old one", async ({ page }) => {
  const { sent, t } = await start(page);
  await t("account-pw-now").fill("wrong");
  await t("account-pw-new").fill("short");
  await expect(t("account-pw-save")).toBeDisabled();
  await t("account-pw-new").fill("granite-cedar-412");
  await t("account-pw-show").check();
  await expect(t("account-pw-new")).toHaveAttribute("type", "text");
  await t("account-pw-save").click();
  await expect(page.getByRole("alert")).toContainText("incorrect");
  await t("account-pw-now").fill("right");
  await t("account-pw-save").click();
  await expect(page.getByRole("status")).toContainText("Password changed");
  await expect(t("account-pw-new")).toHaveValue("");
  expect(sent.at(-1)).toEqual({ currentPassword: "right", newPassword: "granite-cedar-412" });
});

test("each switch saves only itself and what always comes is marked", async ({ page }) => {
  const { sent, t } = await start(page);
  await expect(t("account-always")).toContainText("Always on");
  await expect(t("account-always").getByRole("switch")).toHaveCount(0);
  await t("account-hubMessages").click();
  await expect(t("account-hubMessages")).toHaveAttribute("aria-checked", "false");
  await expect(t("account-hubReminders")).toHaveAttribute("aria-checked", "true");
  expect(sent).toEqual([{ hubMessages: false }]);
});

test("alerts that could not load offer another try", async ({ page }) => {
  const { t } = await start(page, "hoa_admin", { fail: true });
  await t("account-alerts-retry").click();
  await expect(t("account-hubMessages")).toBeVisible();
});

for (const [role, switches, always, who] of [
  ["hoa_admin", 2, 1, "Your Property Manager or VRTSync"], ["hoa_member", 1, 1, "Your HOA Admin or Property Manager"],
  ["contractor_manager", 2, 1, "VRTSync can change this"], ["contractor", 0, 1, "VRTSync can change this"], ["admin", 0, 0, "Users page"],
] as const) test(`${role} sees their own choices, on a phone too`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t } = await start(page, role);
  await expect(t("account-you")).toContainText(who);
  await expect(t("page-account").getByRole("switch")).toHaveCount(switches);
  await expect(t("account-always")).toHaveCount(always);
  await expect(t("account-access")).toContainText("March 2026");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
