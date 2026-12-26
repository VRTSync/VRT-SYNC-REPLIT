/// <reference lib="dom" />
import { test, expect, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../dist/app/", import.meta.url));
const thanks =
  "Thanks. We'll call or email you using the details we already have on file.";
const unsafe = "<img onerror> javascript:bad https://example.org";
for (const width of [1280, 390])
  test(`support conversation and badges at ${width}`, async ({
    page,
    context,
  }) => {
    const staff = await context.newPage();
    const place = { name: "Fox Hollow", id: "a" };
    const r = {
      id: "request",
      number: 1,
      subject: "Question",
      person: "Ellen Example",
      role: "hoa_admin",
      source: "app",
      userId: "hoa",
      community: place.name,
      communityId: "a",
      status: "new",
      page: "Schedule",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      unseen: false,
    };
    const messages: {
      body: string;
      fromStaff: boolean;
      internal?: boolean;
      createdAt: string;
    }[] = [];
    let fail = false,
      read = false;
    async function setup(p: Page, admin: boolean) {
      await p.setViewportSize({ width, height: 820 });
      if (!admin) await p.clock.install();
      await p.route("**/*", async (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          path = url.pathname;
        const json = (json: unknown, status = 200) =>
          route.fulfill({ json, status });
        if (path.startsWith("/app/assets/"))
          return route.fulfill({ path: root + path.slice(5) });
        if (path.startsWith("/app"))
          return route.fulfill({ path: root + "index.html" });
        if (path === "/api/auth/me")
          return json({
            user: {
              id: admin ? "staff" : "hoa",
              role: admin ? "admin" : "hoa_admin",
              username: "Test",
              hoaCommunityId: "a",
            },
            communities: [place],
          });
        if (path === "/api/map-layers") return json([]);
        if (path === "/api/app/dashboard/properties")
          return json({ properties: [] });
        if (path === "/api/app/dashboard")
          return json({
            today: "2026-12-25",
            scope: { kind: "property", communityId: "a", name: place.name },
            needs: [],
            needsGroups: [],
            needsTotal: 0,
            activityGroups: [],
            workUnavailable: false,
            crewFeaturesOff: false,
            strip: [],
            comingUp: [],
          });
        if (path === "/api/communities") return json([place]);
        if (path === "/api/staff/home")
          return json({
            counts: { setup: 0, live: 1, attention: 0, paused: 0, people: 1 },
            attention: [],
            onboarding: [],
          });
        if (path === "/api/support/mine")
          return fail
            ? json({}, 500)
            : json({
                unseen: Number(r.unseen),
                requests: messages.length
                  ? [{ ...r, messages: messages.filter((m) => !m.internal) }]
                  : [],
              });
        if (path === "/api/staff/support") {
          const exists = messages.length > 0,
            solved = r.status === "solved";
          return fail
            ? json({}, 500)
            : json({
                counts: {
                  open: Number(exists && !solved),
                  solved: Number(solved),
                  waitingOnUs: Number(
                    exists && ["new", "working"].includes(r.status),
                  ),
                },
                requests:
                  exists &&
                  solved === (url.searchParams.get("status") === "solved")
                    ? [r]
                    : [],
              });
        }
        if (path === "/api/staff/support/request")
          return json({ ...r, messages });
        if (path === "/api/support" || path.endsWith("/messages")) {
          const input = req.postDataJSON();
          messages.push({
            body: input.message || input.body,
            fromStaff: admin,
            internal: input.internal,
            createdAt: new Date().toISOString(),
          });
          r.status = admin ? (input.internal ? "working" : "waiting") : "new";
          r.unseen = admin && !input.internal;
          return json({ id: r.id });
        }
        if (path.endsWith("/solve")) {
          r.status = "solved";
          return json({ id: r.id });
        }
        if (path.endsWith("/seen")) {
          r.unseen = false;
          return json({ id: r.id });
        }
        if (path.endsWith("/read")) {
          read = true;
          return json({});
        }
        if (path === "/api/notifications")
          return json([
            {
              id: "n",
              type: "support.reply",
              supportRequestId: r.id,
              title: "Support replied",
              body: "Open request",
              createdAt: r.createdAt,
            },
          ]);
        if (path.endsWith("unread-count"))
          return json({ count: Number(r.unseen) });
        return json({});
      });
    }
    await setup(page, false);
    await setup(staff, true);
    const t = (id: string) => page.getByTestId(id),
      u = (id: string) => staff.getByTestId(id);
    await staff.goto("/app/support");
    await expect(staff.getByText("No open requests.")).toBeVisible();
    await page.goto("/app/");
    await t("button-profile").click();
    await t("account-help").click();
    await expect(page.getByText("No requests yet.")).toBeVisible();
    await t("help-subject").fill("Question");
    await t("help-message").fill(unsafe);
    await t("help-send").click();
    await expect(page.getByText(/Sent. We/)).toBeVisible();
    await expect(page.getByRole("dialog").locator("article img")).toHaveCount(
      0,
    );
    await expect(page.getByRole("dialog").locator("article a")).toHaveAttribute(
      "rel",
      "noopener noreferrer nofollow",
    );
    await t("support-close").click();
    await staff.clock.fastForward(60000);
    await expect(u("badge-nav-support")).toHaveText("1");
    await u("ticket-request").click();
    await expect(staff).toHaveURL(/support\?id=request/);
    await expect(staff.getByText(unsafe, { exact: true })).toBeVisible();
    await u("staff-note").fill("Private");
    await u("staff-save").click();
    await expect(staff.locator("article").getByText("Private")).toBeVisible();
    await expect(staff.getByText(/Ellen gets an alert/)).toBeVisible();
    await u("staff-reply").fill("A reply");
    await u("staff-send").click();
    await expect(staff.locator("article").getByText("A reply")).toBeVisible();
    await expect(u("badge-nav-support")).toHaveCount(0);
    await page.clock.fastForward(60000);
    await expect(t("badge-nav-help")).toHaveText("1");
    await t("button-notifications").click();
    await t("button-notification-n").click();
    await expect(page).toHaveURL(/help=request/);
    await expect(page.getByText("A reply")).toBeVisible();
    expect(read).toBe(true);
    await expect(t("badge-nav-help")).toHaveCount(0);
    await expect(page.getByText("Private")).toHaveCount(0);
    await expect(t("help-response")).toBeVisible();
    await t("help-response").fill("Thanks");
    await t("help-back").click();
    await expect(
      page.locator("article").getByText("Thanks", { exact: true }),
    ).toBeVisible();
    await staff.clock.fastForward(60000);
    await expect(staff.getByText("Thanks", { exact: true })).toBeVisible();
    await u("staff-solve").click();
    await expect(u("staff-solve")).toHaveCount(0);
    for (const p of [page, staff])
      expect(
        await p
          .getByRole("dialog")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    fail = true;
    await staff.goto("/app/support");
    await expect(u("support-retry")).toBeVisible();
    await page.goto("/app/?help=request");
    await expect(t("support-retry")).toBeVisible();
    fail = false;
    await t("support-retry").click();
    await expect(
      page.locator("article").getByText("Thanks", { exact: true }),
    ).toBeVisible();
  });
test("locked out form has neutral copy and no overflow", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.route("**/api/support/locked-out", (route) =>
    route.fulfill({ json: { message: "different" } }),
  );
  await page.goto("/web/login");
  await page.getByTestId("locked-open").click();
  for (const k of ["name", "username", "community", "reach", "message"])
    await page.getByTestId("locked-" + k).fill("test");
  await page.getByTestId("locked-send").click();
  await expect(page.getByText(thanks)).toBeVisible();
  expect(
    await page
      .getByRole("dialog")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("staff home separates open from waiting and sign-in requests cannot be answered in-app", async ({
  page,
}) => {
  const ticket = {
    id: "locked",
    number: 22,
    source: "sign_in",
    status: "new",
    subject: "Can't sign in",
    contactName: "Test",
    contactUsername: "test",
    contactReach: "unverified",
    contactCommunity: "Fox",
    person: "Test",
    matchId: "found",
    matchName: "Matched account",
    messages: [],
    createdAt: "2026-12-20T00:00:00Z",
    updatedAt: "2026-12-20T00:00:00Z",
  };
  const counts = { open: 2, solved: 0, waitingOnUs: 1 };
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/app/assets/"))
      return route.fulfill({ path: root + path.slice(5) });
    if (path.startsWith("/app"))
      return route.fulfill({ path: root + "index.html" });
    const json = (json: unknown) => route.fulfill({ json });
    if (path === "/api/auth/me")
      return json({
        user: { id: "staff", role: "admin", username: "Test" },
        communities: [],
      });
    if (path === "/api/communities") return json([]);
    if (path === "/api/staff/home")
      return json({
        counts: { live: 0, paused: 0, setup: 0, attention: 0, people: 1 },
        attention: [],
        onboarding: [],
      });
    if (path === "/api/staff/support")
      return json({
        counts,
        requests: [ticket, { ...ticket, id: "answered", status: "waiting" }],
      });
    if (path === "/api/staff/support/locked") return json(ticket);
    return json({});
  });
  const t = (id: string) => page.getByTestId(id);
  await page.goto("/app/");
  await expect(t("badge-nav-support")).toHaveText("1");
  await expect(t("count-support")).toContainText("2");
  await expect(t("ticket-answered")).toHaveCount(0);
  await t("ticket-locked").click();
  await expect(t("staff-note")).toBeVisible();
  await expect(t("staff-reply")).toHaveCount(0);
  await expect(t("staff-send")).toHaveCount(0);
  await expect(t("support-person")).toHaveAttribute(
    "href",
    "/app/users?person=found",
  );
  await expect(page.getByText("They wrote · Not checked")).toBeVisible();
  await expect(page.getByText(/Make sure it's really them/)).toBeVisible();
  await expect(page.getByText(/What you did/)).toBeVisible();
});
