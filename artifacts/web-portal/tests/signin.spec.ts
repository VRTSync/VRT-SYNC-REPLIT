import { test, expect, type Page } from "@playwright/test";

const signIn = async (page: Page, role = "property_manager", mustChangePassword = false) => {
  await page.route("**/api/auth/login", (r) => r.fulfill({ json: {} }));
  await page.route("**/api/auth/me", (r) => r.fulfill({ json: { user: { role, username: "a@b.co", mustChangePassword } } }));
  for (const url of ["**/app", "**/app/**", "**/web/portfolio/**", "**/web/choose-password**"])
    await page.route(url, (r) => r.fulfill({ contentType: "text/html", body: "landed" }));
  await page.getByLabel("Email", { exact: true }).fill("a@b.co");
  await page.getByLabel("Password", { exact: true }).fill("example-only-value");
  await page.getByLabel("Password", { exact: true }).press("Enter");
  await expect(page.getByText("landed")).toBeVisible();
  const { pathname, search } = new URL(page.url());
  return pathname + search;
};

test("sign-in returns to the page people were on, and never leaves this app", async ({ page }) => {
  const from = async (next: string, ...who: [string?, boolean?]) => {
    await page.unrouteAll();
    await page.goto("/web/login" + (next && "?next=" + encodeURIComponent(next)));
    return signIn(page, ...who);
  };
  expect(await from("")).toBe("/app");
  expect(await from("/app/synchub?tab=late")).toBe("/app/synchub?tab=late");
  for (const bad of ["https://example.com", "//example.com", "/app/../../x\\y", "/app//example.com", "/application", "javascript:alert(1)", "/web/admin"])
    expect(await from(bad), bad).toBe("/app");
  expect(await from("/app/map", "client_admin")).toBe("/web/portfolio/dashboard");
  expect(await from("/app/map", "hoa_member", true)).toBe("/web/choose-password?next=" + encodeURIComponent("/app/map"));
});

test("signed-out deep links carry the page, and browsers can fill the fields", async ({ page }) => {
  await page.goto("/app/schedule?view=list");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/app/schedule?view=list");
  await expect(page.locator("#u")).toHaveAttribute("autocomplete", "username");
  await expect(page.locator("#p")).toHaveAttribute("autocomplete", "current-password");
  await page.setViewportSize({ width: 740, height: 360 });
  await page.locator("#fpOpen").scrollIntoViewIfNeeded();
  await expect(page.locator("#fpOpen")).toBeInViewport();
});
