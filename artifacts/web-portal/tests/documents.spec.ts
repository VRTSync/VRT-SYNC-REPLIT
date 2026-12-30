import { expect, test, type Page } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The built app with a small stand-in for the API. Run `pnpm --filter @workspace/web-portal run build` first. */
const root = fileURLToPath(new URL("../", import.meta.url));
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".html": "text/html" };
type Role = "admin" | "property_manager" | "hoa_admin" | "hoa_member" | "contractor_manager";
const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? "application/octet-stream" });
const pdf = (name: string, size = 20) => ({ name, mimeType: "application/pdf", buffer: Buffer.alloc(size, 1) });
const doc = (id: string, folderId: string | null, name: string, addedOn: string) => ({ id, folderId, name, mime: "application/pdf", size: 2048, addedOn, addedBy: "Tester", href: "/api/app/documents/files/" + id });
const start0 = () => ({
  folders: [{ id: "ins", parentId: null, name: "Insurance" }, { id: "coi", parentId: "ins", name: "Certificates" }, { id: "con", parentId: null, name: "Contracts" }] as any[],
  files: [doc("m", "ins", "Master policy.pdf", "2026-08-14T12:00:00Z"), doc("c", "coi", "Tree Co COI.pdf", "2026-06-01T12:00:00Z"), doc("s", null, "Contact sheet.pdf", "2026-12-02T12:00:00Z")] as any[],
});

async function start(page: Page, role: Role, at = "/documents", o: { data?: ReturnType<typeof start0>; fail?: number; failUpload?: number } = {}) {
  const sent: { method: string; path: string; body: any }[] = [];
  const communities = [{ id: "a", name: "Fox Hollow" }, { id: "b", name: "Stone Creek" }].slice(0, role.startsWith("hoa") ? 1 : 2);
  const d = o.data ?? start0();
  let fail = o.fail ?? 0, failUpload = o.failUpload ?? 0, n = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()), p = url.pathname, method = route.request().method();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.host === "upload.test") return route.fulfill({ status: method === "PUT" && failUpload-- > 0 ? 500 : 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) { const f = path.join(root, "public/portal", p.slice(15)); return existsSync(f) ? route.fulfill(file(f)) : route.fulfill({ status: 404 }); }
    if (p === "/api/auth/me") return json({ user: { id: "u1", role, displayName: "Test User", username: "test", hoaCommunityId: role.startsWith("hoa") ? "a" : null, companyName: null }, communities, defaultCommunityId: "a" });
    if (p === "/api/communities") return json(communities);
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [] });
    if (p.startsWith("/api/staff/support")) return json({ counts: { open: 0, solved: 0, waitingOnUs: 0 }, requests: [] });
    if (p === "/api/objects/upload") return json({ uploadURL: "https://upload.test/x" });
    if (p === "/api/app/documents/counts") return json({ counts: { a: d.files.length } });
    if (p === "/api/app/documents") {
      if (fail) return fail--, json({ error: "Internal error" }, 403);
      return json(url.searchParams.get("communityId") === "a" ? { ...d, canEdit: role !== "hoa_member" } : { folders: [], files: [], canEdit: role !== "hoa_member" });
    }
    const m = p.match(/^\/api\/app\/documents\/(folders|files)(?:\/(.+))?$/);
    if (m) {
      const body = route.request().postDataJSON?.() ?? null, list = d[m[1] as "folders" | "files"], row = list.find((x) => x.id === m[2]);
      sent.push({ method, path: p, body });
      if (method === "POST" && list === d.folders && body.communityId === "a" && list.some((x) => x.name === body.name)) return json({ error: `There is already a folder called ${body.name} here.` }, 409);
      if (method === "POST") list.push(m[1] === "folders" ? { id: "n" + ++n, parentId: body.parentId, name: body.name } : doc("n" + ++n, body.folderId, body.name, "2026-12-29T12:00:00Z"));
      if (method === "DELETE") list.splice(list.indexOf(row), 1);
      if (method === "PATCH") { if (body.name) row.name = body.name; if ("folderId" in body) row[m[1] === "files" ? "folderId" : "parentId"] = body.folderId; }
      return json({ id: "x" }, method === "POST" ? 201 : 200);
    }
    return json([]);
  });
  await page.goto("http://127.0.0.1:3100/app" + at);
  return { sent, t: (id: string) => page.getByTestId(id) };
}

test("folders open, Back works, and search covers every folder", async ({ page }) => {
  const { t } = await start(page, "property_manager");
  await expect(t("doc-folder-ins")).toContainText("2 files");
  await expect(t("doc-folder-con")).toContainText("Empty");
  await t("doc-folder-ins").click();
  await t("doc-folder-coi").click();
  await expect(t("doc-open-c")).toHaveAttribute("href", "/api/app/documents/files/c");
  await expect(t("doc-open-c")).toHaveAttribute("target", "_blank");
  await page.goBack();
  await expect(t("doc-open-m")).toBeVisible();
  await expect(t("doc-open-c")).toHaveCount(0);
  await t("doc-search").fill("insurance coi");
  await expect(t("doc-files")).toContainText("Insurance › Certificates");
  await t("doc-search").fill("zzz");
  await expect(t("doc-nothing")).toContainText("Nothing matches");
});

test("new folder, rename keeps the ending, move, and delete", async ({ page }) => {
  const { t, sent } = await start(page, "hoa_admin");
  await t("doc-new-folder").click();
  await t("doc-name").fill("Insurance");
  await t("doc-save").click();
  await expect(t("doc-new").getByRole("alert")).toContainText("already a folder");
  await t("doc-name").fill("Roofing");
  await t("doc-save").click();
  await expect(t("doc-folders")).toContainText("Roofing");
  await t("doc-more-s").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await t("doc-name").fill("Contacts");
  await t("doc-save").click();
  await expect(t("doc-open-s")).toContainText("Contacts.pdf");
  await t("doc-more-s").click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  await expect(t("doc-save")).toBeDisabled();
  await t("doc-move").locator("label", { hasText: "Contracts" }).click();
  await t("doc-save").click();
  await expect(t("doc-open-s")).toHaveCount(0);
  await expect(t("doc-folder-con")).toContainText("1 file");
  await t("doc-more-ins").click();
  await page.getByRole("menuitem", { name: "Move" }).click();
  await expect(t("doc-move")).not.toContainText("Certificates");
  await page.keyboard.press("Escape");
  await t("doc-more-ins").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(t("doc-remove")).toContainText("Move or delete those first");
  await expect(t("doc-save")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await t("doc-folder-con").click();
  await t("doc-more-s").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await t("doc-save").click();
  await expect(t("doc-nothing")).toContainText("This folder is empty");
  expect(sent.map((s) => [s.method, s.path, s.body])).toEqual([
    ["POST", "/api/app/documents/folders", { communityId: "a", parentId: null, name: "Insurance" }],
    ["POST", "/api/app/documents/folders", { communityId: "a", parentId: null, name: "Roofing" }],
    ["PATCH", "/api/app/documents/files/s", { name: "Contacts.pdf" }],
    ["PATCH", "/api/app/documents/files/s", { folderId: "con" }],
    ["DELETE", "/api/app/documents/files/s", null],
  ]);
});

test("several files upload into the open folder, and a failed one can be tried again", async ({ page }) => {
  const { t, sent } = await start(page, "property_manager", "/documents?folder=con", { failUpload: 1 });
  await expect(t("doc-nothing")).toBeVisible();
  await t("doc-file").setInputFiles([pdf("One.pdf"), pdf("Two.pdf"), pdf("Empty.pdf", 0)]);
  await expect(t("doc-files")).toContainText("Two.pdf");
  await expect(t("doc-sending")).toContainText("This file is empty.");
  await t("doc-sending").locator("div", { hasText: "One.pdf" }).getByRole("button", { name: "Try again" }).click();
  await expect(t("doc-files")).toContainText("One.pdf");
  expect(sent.map((s) => s.body)).toEqual(["Two.pdf", "One.pdf"].map((name) => ({ communityId: "a", folderId: "con", name, url: "https://upload.test/x" })));
  const drop = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(["x"], "Dropped.pdf", { type: "application/pdf" })); return d; });
  await t("page-documents").dispatchEvent("dragover", { dataTransfer: drop });
  await expect(page.getByText("Drop to add to Contracts")).toBeVisible();
  await t("page-documents").dispatchEvent("drop", { dataTransfer: drop });
  await expect(t("doc-files")).toContainText("Dropped.pdf");
});

test("Board Members look and download only. Account Managers have no documents", async ({ page }) => {
  let { t } = await start(page, "hoa_member");
  await expect(t("doc-open-s")).toBeVisible();
  await expect(t("doc-upload")).toHaveCount(0);
  await expect(t("doc-new-folder")).toHaveCount(0);
  await expect(t("doc-more-ins")).toHaveCount(0);
  await t("doc-more-s").click();
  await expect(page.getByRole("menuitem")).toHaveText(["Download"]);
  await expect(page.getByRole("menuitem")).toHaveAttribute("href", "/api/app/documents/files/s?download=1");
  await page.unrouteAll();
  ({ t } = await start(page, "contractor_manager"));
  await expect(page.getByText("Documents are not part of your account.")).toBeVisible();
});

test("staff pick a property, links open the right one, and starters fill an empty one", async ({ page }) => {
  const { t, sent } = await start(page, "admin");
  await expect(t("doc-property-a")).toContainText("3 files");
  await expect(t("doc-property-b")).toContainText("Empty");
  await t("doc-property-b").click();
  await expect(t("doc-empty")).toBeVisible();
  await t("doc-starters").click();
  await expect.poll(() => sent.length).toBe(6);
  expect(sent.every((s) => s.body.communityId === "b")).toBe(true);
  await page.goto("http://127.0.0.1:3100/app/documents?community=a");
  await expect(t("doc-folder-ins")).toBeVisible();
  await expect(page).toHaveURL(/\/app\/documents$/);
});

test("an error can be retried, and a phone never scrolls sideways", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { t } = await start(page, "property_manager", "/documents", { fail: 1 });
  await t("doc-retry").click();
  await expect(t("doc-folder-ins")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await t("doc-more-s").click();
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
});
