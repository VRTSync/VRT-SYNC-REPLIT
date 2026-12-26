/// <reference lib="dom" />
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../dist/app/", import.meta.url));
const setup = "/app/communities/a/onboarding";
async function fixture(page: Page, role = "admin") {
  const row = {
    id: "a",
    name: "Fox Hollow",
    city: "Denver",
    selfManaged: true,
    managementCompanyId: null,
    stage: "setup",
    openWorkOrders: 3,
    servicesDone: 4,
    servicesCounted: 7,
    people: 2,
    mappedItems: 5,
    stepsDone: 4,
    problemCount: 0,
    lastActiveAt: null,
  };
  const rows = [
    row,
    {
      ...row,
      id: "b",
      name: '=Fox, "Hill"',
      stage: "live",
      city: "@city",
      selfManaged: false,
      managementCompanyId: "m",
      managementCompany: "Pines",
      problemCount: 1,
    },
    ...Array.from({ length: 31 }, (_, i) => ({
      ...row,
      id: `p${i}`,
      name: `Oak ${i}`,
      stage: "paused",
    })),
  ];
  const contact = {
    id: "u",
    role: "hoa_admin",
    username: "test@example.test",
    displayName: "Test Contact",
    isActive: true,
    properties: [],
    hoaCommunityId: "a",
    lastActiveAt: null,
  };
  const overview = {
    communities: rows,
    organizations: [],
    companies: [
      { id: "m", name: "Pines", kind: "management_company", isActive: true },
      { id: "c", name: "Grounds", kind: "contractor", isActive: true },
    ],
    users: [
      contact,
      {
        ...contact,
        id: "mgr",
        companyId: "c",
        role: "contractor_manager",
        hoaCommunityId: null,
      },
    ],
  };
  const steps = {
    details: { state: "done" },
    map: {
      state: "started",
      missingDetails: 1,
      layers: ["community", "irrigation", "trees", "snow"].map((key, i) => ({
        key,
        name: i ? key : "Landscape",
        items: i ? 0 : 5,
        notNeeded: false,
      })),
    },
    contractor: { state: "done", company: true, accountManager: true },
    contract: {
      state: "done",
      contracts: [
        {
          id: "d",
          title: "Land",
          contractor: true,
          services: 1,
          startDate: "2026-01-01",
          endDate: "2026-12-31",
        },
      ],
    },
    people: { state: "done" },
    documents: { state: "none", files: 0 },
    first_sign_in: { state: "started" },
  };
  const detail = {
    ...row,
    steps,
    profile: {
      layersNotNeeded: [] as string[],
      liveAt: "2026-12-25T12:00:00Z",
    },
    address: "1 Main",
    next: "map",
    why: "Snow still to map.",
    mainContacts: [contact],
    approvalLimitCents: 50000,
  };
  const s = {
    calls: 0,
    empty: false,
    error: false,
    delay: false,
    refuse: true,
    duplicate: true,
    detail,
    patch: {},
    grants: 0,
    reads: 0,
  };
  await page.route("**/*", async (route) => {
    const request = route.request(),
      p = new URL(request.url()).pathname,
      method = request.method();
    const json = (json: unknown, status = 200) =>
      route.fulfill({ json, status });
    if (p.startsWith("/app/assets/"))
      return route.fulfill({ path: root + p.slice(5) });
    if (p === "/app" || p.startsWith("/app/"))
      return route.fulfill({ path: root + "index.html" });
    if (p.startsWith("/web/admin/"))
      return route.fulfill({
        contentType: "text/html",
        body: "Community view",
      });
    if (p === "/api/auth/me")
      return json({
        user: { id: "me", role, username: "staff" },
        communities: rows,
      });
    if (p === "/api/communities") return json(rows);
    if (p === "/api/admin/users/overview") return json(overview);
    if (p.startsWith("/api/staff/")) s.calls++;
    if (p === "/api/staff/home") {
      if (s.delay) await new Promise((resolve) => setTimeout(resolve, 500));
      if (s.error) return json({}, 500);
      const attention = s.empty
        ? []
        : Array.from({ length: 9 }, (_, i) => ({
            community: { ...rows[1], id: "b" + i },
            problems: [
              {
                id: "w",
                target: "work_order",
                text: "Safety work order",
                color: "red",
              },
            ],
          }));
      const onboarding = s.empty
        ? []
        : [
            { ...detail, community: row, stalled: false },
            {
              ...detail,
              community: { ...row, id: "z", name: "Stalled" },
              stalled: true,
            },
          ];
      return json({
        counts: {
          setup: onboarding.length,
          live: 9,
          attention: attention.length,
          paused: 0,
          people: 6,
        },
        attention,
        onboarding,
      });
    }
    if (p === "/api/staff/communities")
      return method === "GET"
        ? json(rows)
        : s.duplicate
          ? json(
              { error: "There is already a community called Fox Hollow." },
              409,
            )
          : json(row, 201);
    if (p === "/api/staff/communities/a") {
      if (method === "PATCH") {
        s.patch = request.postDataJSON();
        Object.assign(detail, s.patch);
        if ("layersNotNeeded" in s.patch) {
          detail.profile.layersNotNeeded = s.patch.layersNotNeeded as string[];
          for (const l of steps.map.layers)
            l.notNeeded = detail.profile.layersNotNeeded.includes(l.key);
        }
      } else s.reads++;
      return json(detail);
    }
    if (p.endsWith("/stage"))
      return s.refuse
        ? json({ error: "Missing", missing: ["map"] }, 409)
        : json({ stage: "live" });
    if (p.endsWith("/members")) {
      expect(request.postDataJSON()).toEqual({ companyId: "c" });
      s.grants++;
      return json({ added: 1 });
    }
    if (p.endsWith("/incomplete"))
      return json([{ assetType: "grass", mapLayerId: "m", featureRef: "f" }]);
    if (p === "/api/asset-types")
      return json([{ key: "grass", layerKey: "community" }]);
    if (p === "/api/objects/upload") return json({ uploadURL: "/stub-upload" });
    if (p === "/stub-upload") return json({});
    if (p === "/api/objects/confirm")
      return json({ objectPath: "/objects/file" });
    if (p === "/api/drive/files") {
      expect(request.postDataJSON().communityId).toBe("a");
      steps.documents.files++;
      steps.documents.state = "done";
      return json({}, 201);
    }
    if (p.startsWith("/api/") || p === "/app-config/map")
      return json({ count: 0, items: [], communities: [] });
    return route.abort();
  });
  return s;
}
test("Home prioritizes stalls, focuses counts, expands and links to work", async ({
  page,
}) => {
  await fixture(page);
  await page.goto("/app");
  const t = (s: string) => page.getByTestId(s);
  await expect(page.locator(".st-tile").first()).toContainText("Stalled");
  await expect(t("section-map")).toHaveCount(0);
  for (const k of ["setup", "attention"]) {
    await t("count-" + k).click();
    await expect(page.locator("#" + k)).toBeFocused();
  }
  await expect(t("attention-b8")).toHaveCount(0);
  await t("attention-all").click();
  await expect(t("attention-b8")).toBeVisible();
  await t("problem-b0-0").click();
  await expect(page).toHaveURL("/app/synchub/items/w");
});
test("Home loading, error, retry and all clear", async ({ page }) => {
  const s = await fixture(page);
  s.delay = s.error = true;
  await page.goto("/app");
  await expect(page.getByTestId("staff-loading")).toBeVisible();
  await expect(page.getByText(/Couldn't load/)).toBeVisible();
  s.delay = s.error = false;
  s.empty = true;
  await page.getByTestId("staff-retry").click();
  await expect(page.getByText(/Nobody is being/)).toBeVisible();
  await expect(page.getByText(/No community needs/)).toBeVisible();
});
test("filters, history, contact search, remembered view and CSV escaping", async ({
  page,
}) => {
  await fixture(page);
  await page.goto("/app/communities");
  const t = (s: string) => page.getByTestId(s);
  await expect(page.locator("tbody tr")).toHaveCount(30);
  await t("show-rest").click();
  await expect(page.locator("tbody tr")).toHaveCount(33);
  await t("filter-live").click();
  await t("filter-paused").click();
  await page.goBack();
  await expect(t("row-b")).toBeVisible();
  const file = page.waitForEvent("download");
  await t("download-list").click();
  const d = await file;
  expect(d.suggestedFilename()).toMatch(
    /^vrtsync-communities-\d{4}-\d\d-\d\d.csv$/,
  );
  const data = readFileSync(await d.path(), "utf8");
  expect(data).toContain(`"'=Fox, ""Hill"""`);
  expect(data).toContain(`"'@city"`);
  expect(data).not.toContain("Hollow");
  await t("filter-all").click();
  await t("community-search").fill("Test Contact");
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(t("open-a")).toHaveAttribute("href", setup);
  await t("view-Cards").click();
  await page.reload();
  await expect(t("card-a")).toBeVisible();
});
test("Start traps and restores focus, asks before discarding, handles duplicates and creates", async ({
  page,
}) => {
  const s = await fixture(page);
  await page.goto("/app");
  const t = (s: string) => page.getByTestId(s);
  await t("staff-start").click();
  await expect(t("community-name")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(t("panel-close")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(t("staff-start")).toBeFocused();
  await t("staff-start").click();
  await t("community-name").fill("Fox Hollow");
  page.once("dialog", (d) => d.dismiss());
  await page.keyboard.press("Escape");
  await t("community-address").fill("1 Main");
  await t("community-city").fill("Denver");
  await t("community-company").selectOption("self");
  await t("community-submit").click();
  await expect(page.getByText(/already a community/)).toBeVisible();
  s.duplicate = false;
  await t("community-name").fill("Fox Hollow Two");
  await t("community-submit").click();
  await expect(page).toHaveURL(setup);
});
test("seven assessed steps, edit diff, map, whole company, documents, live refusal and success", async ({
  page,
}) => {
  const s = await fixture(page);
  await page.goto(setup + "?step=details");
  const t = (s: string) => page.getByTestId(s);
  await t("edit-address").click();
  await t("community-city").fill("Aurora");
  await t("community-submit").click();
  await expect(t("part-address")).toContainText("Aurora");
  expect(s.patch).toEqual({ city: "Aurora" });
  await t("step-next").click();
  await expect(page.getByText(/1 missing details/)).toBeVisible();
  await t("toggle-snow").click();
  await expect(t("toggle-snow")).toHaveText("Undo");
  await t("toggle-snow").click();
  await expect(t("toggle-snow")).toHaveText("Not needed");
  await t("step-contractor").click();
  await t("choose").click();
  await t("contractor-company").selectOption("c");
  await expect(page.getByText(/1 person from Grounds/)).toBeVisible();
  expect(s.grants).toBe(0);
  await t("grant-access").click();
  await expect.poll(() => s.grants).toBe(1);
  await t("step-contract").click();
  await expect(t("edit-d")).toHaveAttribute(
    "href",
    "/app/schedule/contract/d/edit",
  );
  await t("step-people").click();
  await expect(t("part-property_manager")).toContainText("Not needed");
  await t("step-documents").click();
  await t("document-file").setInputFiles({
    name: "info.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("test"),
  });
  await expect(t("step-documents")).toContainText("Done");
  await t("step-first_sign_in").click();
  await expect(t("password-u")).toBeVisible();
  await t("step-live").click();
  await expect(t("mark-live")).toBeDisabled();
  s.detail.steps.map.state = "done";
  s.detail.stepsDone = 5;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(t("step-map")).toContainText("Done");
  const before = s.reads;
  page.on("dialog", (d) => d.accept());
  await t("mark-live").click();
  await expect(page.getByText("Still needed: Map")).toBeVisible();
  await expect.poll(() => s.reads).toBeGreaterThan(before);
  s.refuse = false;
  await t("mark-live").click();
  await expect(page).toHaveURL("/web/admin/community/a");
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem("staff-live:/web/admin/community/a"),
    ),
  ).toBe("Fox Hollow is live");
});
test("live is read only and Users accepts validated prefills", async ({
  page,
}) => {
  const s = await fixture(page);
  s.detail.stage = "live";
  await page.goto(setup + "?step=details");
  await expect(page.getByText(/went live/)).toBeVisible();
  await expect(page.getByTestId("edit-address")).toHaveCount(0);
  await page.goto("/app/users?add=1&role=hoa_member&community=a");
  await page.getByTestId("button-add-next").click();
  await expect(page.getByTestId("select-hoa-community")).toHaveValue("a");
  await page.goto("/app/users?add=1&role=bad&community=invalid");
  await expect(page.getByTestId("button-add-next")).toBeDisabled();
});
for (const role of [
  "hoa_admin",
  "hoa_member",
  "property_manager",
  "contractor",
  "contractor_manager",
  "client_admin",
  "commercial_viewer",
  "map_creator",
])
  test(role + " gets Not found without staff calls", async ({ page }) => {
    const s = await fixture(page, role);
    for (const url of ["/app/communities", setup]) {
      await page.goto(url);
      await expect(page.getByText("Page not found")).toBeVisible();
    }
    expect(s.calls).toBe(0);
  });
for (const width of [1440, 1100, 820, 390])
  test("staff responsive layout " + width, async ({ page }) => {
    await fixture(page);
    await page.setViewportSize({ width, height: 860 });
    for (const url of ["/app", "/app/communities", setup]) {
      await page.goto(url);
      await expect(page.locator(".st-page")).toBeVisible();
      if (url === "/app/communities")
        await expect(
          page.getByTestId(width < 600 ? "card-a" : "row-a"),
        ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      expect(
        await page
          .locator(".st-page :is(a,button,select,input):visible")
          .evaluateAll((els) =>
            els
              .filter((e) => e.getBoundingClientRect().height < 40)
              .map((e) => e.getAttribute("data-testid")),
          ),
      ).toEqual([]);
    }
  });

test("Create menu starts onboarding and picker opens legacy detail only on staff customer pages", async ({
  page,
}) => {
  await fixture(page);
  const t = (id: string) => page.getByTestId(id);
  await page.goto("/app");
  await t("button-plus").click();
  await t("link-plus-community").click();
  await expect(t("community-name")).toBeFocused();
  await page.keyboard.press("Escape");
  for (const url of ["/app", "/app/communities", setup]) {
    await page.goto(url);
    await expect(page.locator(".st-page")).toBeVisible();
    await t("button-community-switcher").click();
    await t("button-community-a").click();
    await expect(page).toHaveURL("/web/admin/community/a");
  }
  await page.goto("/app/users");
  await t("button-community-switcher").click();
  await t("button-community-a").click();
  await expect(t("text-active-community")).toHaveText("Fox Hollow");
  await expect(page).toHaveURL("/app/users");
});

test("Live count applies filter, management filter and sort survive Back", async ({
  page,
}) => {
  await fixture(page);
  const t = (key: string) => page.getByTestId(key);
  await page.goto("/app");
  await t("count-live").click();
  await expect(t("filter-live")).toHaveAttribute("aria-pressed", "true");
  await t("filter-all").click();
  await t("filter-company").selectOption("m");
  await expect(t("row-b")).toBeVisible();
  await expect(t("row-a")).toHaveCount(0);
  await t("community-sort").selectOption("problems");
  await t("filter-company").selectOption("self");
  await page.goBack();
  await expect(t("filter-company")).toHaveValue("m");
  await expect(t("community-sort")).toHaveValue("problems");
  await expect(t("open-b")).toHaveAttribute("href", "/web/admin/community/b");
});
test("no contract, declined live confirmation and no automatic activation", async ({
  page,
}) => {
  const s = await fixture(page);
  s.detail.steps.contract.contracts = [];
  await page.goto(setup + "?step=contract");
  await expect(page.getByTestId("part-dates")).toContainText(
    "No active contract",
  );
  await expect(page.getByTestId("new-contract")).toHaveAttribute(
    "href",
    "/web/admin/contracts",
  );
  s.detail.stepsDone = 5;
  await page.goto(setup + "?step=live");
  let puts = 0;
  page.on("request", (req) => {
    if (req.method() === "PUT") puts++;
  });
  page.once("dialog", (dialog) => dialog.dismiss());
  await page.getByTestId("mark-live").click();
  await expect(page.getByTestId("mark-live")).toBeEnabled();
  expect(puts).toBe(0);
});

for (const origin of ["Home", "Cards"])
  test(`Start from ${origin} keeps readable labels and unobstructed drawer controls`, async ({
    page,
  }) => {
    await fixture(page);
    const t = (id: string) => page.getByTestId(id);
    await page.goto(origin === "Home" ? "/app" : "/app/communities");
    if (origin === "Cards") {
      await t("view-Cards").click();
      await expect(t("card-a")).toBeVisible();
    } else await expect(t("attention-b0")).toBeVisible();
    await t("staff-start").click();
    await expect(t("community-name")).toBeFocused();
    const dialog = page.getByRole("dialog", { name: "Start onboarding" });
    expect(
      await dialog
        .locator("label")
        .evaluateAll((labels) =>
          labels
            .filter((l) => getComputedStyle(l).color === "rgb(255, 255, 255)")
            .map((l) => l.textContent),
        ),
    ).toEqual([]);
    for (const control of [
      "panel-close",
      "community-name",
      "community-address",
      "community-city",
      "community-company",
      "community-crmUrl",
      "community-submit",
    ]) {
      expect(
        await t(control).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
          );
        }),
        control,
      ).toBe(true);
    }
    await t("panel-close").click();
    await expect(dialog).toHaveCount(0);
    await expect(t("staff-start")).toBeFocused();
  });
