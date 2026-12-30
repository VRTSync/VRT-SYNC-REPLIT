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
    problems: [],
    mapCreatorLockedAt: null as string | null,
    inSystem: {
      missingDetails: 1,
      safety: 1,
      services: { overdue: 1 },
      nextContractEnd: null,
      invoicesThisYear: 1,
    },
    workOrderPins: [
      {
        id: "w",
        title: "Repair gate",
        number: 1,
        latitude: 39,
        longitude: -105,
        safety: true,
      },
      {
        id: "m",
        title: "No coordinates",
        number: 2,
        latitude: null,
        longitude: null,
        safety: false,
      },
    ],
    profile: {
      crmUrl: null as string | null,
      layersNotNeeded: [] as string[],
      liveAt: "2026-12-25T12:00:00Z",
    },
    address: "1 Main",
    next: "map",
    why: "Snow still to map.",
    mainContacts: [contact],
    approvalLimitCents: 50000,
    boardMemberLimit: 4,
  };
  const s = {
    failPath: "",
    removed: false,
    packs: [1, 2],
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
    if (p === s.failPath) return json({}, 500);
    if (p === "/api/staff/communities/unknown") return json({}, 404);
    if (p === "/api/map-layers" || p === "/api/communities/a/assets")
      return json([]);
    if (p === "/app-config/map") return json({ mapboxToken: "fixture" });
    if (p === "/api/staff/communities/a/people")
      return json(
        s.empty
          ? []
          : [
              contact,
              {
                ...contact,
                id: "board",
                role: "hoa_member",
                joinedAt: "2026-01-01",
              },
              ...(s.removed
                ? []
                : [
                    {
                      ...contact,
                      id: "mgr",
                      displayName: "Crew manager",
                      role: "contractor_manager",
                      companyName: "Grounds",
                      joinedAt: "2026-02-01",
                    },
                  ]),
            ],
      );
    if (p === "/api/communities/a/members/mgr" && method === "DELETE") {
      s.removed = true;
      detail.people--;
      return json({});
    }
    if (p === "/api/synchub/communities/a/approval-limit") {
      expect(method).toBe("PATCH");
      detail.approvalLimitCents = request.postDataJSON().cents;
      return json({});
    }
    if (p === "/api/communities/a/map-creator-lock") {
      detail.mapCreatorLockedAt = request.postDataJSON().locked
        ? "2026-02-01"
        : null;
      return json({});
    }
    if (p === "/api/communities/a/generate-offline-pack") {
      s.packs.push(3);
      return json({});
    }
    if (p === "/api/offline-packs/1" && method === "DELETE") {
      s.packs.shift();
      return json({});
    }
    if (p === "/api/offline-packs")
      return json(
        s.empty
          ? []
          : s.packs.map((n) => ({
              id: String(n),
              packVersion: n,
              createdAt: "2026-01-02",
            })),
      );
    if (p === "/api/admin/summary")
      return json({ tasksCount: s.empty ? 0 : 12 });
    if (p === "/api/app/documents" && method === "GET")
      return json({
        folders: [],
        canEdit: true,
        files: s.empty
          ? []
          : [{ name: "Contract.pdf", id: "file", folderId: null, mime: "application/pdf", size: 10, addedBy: null, addedOn: "2026-01-02T12:00:00Z", href: "/api/app/documents/files/file" }],
      });
    if (p === "/api/app/invoices")
      return json({
        today: "2026-12-30",
        canAdd: true,
        canPlace: true,
        contractors: [],
        invoices: s.empty
          ? []
          : [{ id: "i", communityId: "a", communityName: "Fox Hollow", contractor: "Example Lawn", category: "landscape", title: "Fall cleanup", invoiceDate: "2026-12-01", amount: 500, note: null, pdf: null, work: null, place: { items: [], whole: true }, placing: false, canEdit: true }],
      });
    if (p === "/api/communities/a/schedule")
      return json({
        contracts: s.empty
          ? []
          : [
              {
                ...steps.contract.contracts[0],
                services: [
                  {
                    id: "mow",
                    name: "Mowing",
                    windows: [
                      {
                        id: "jan",
                        startDate: "2026-01-02",
                        endDate: "2026-01-03",
                        state: "overdue",
                      },
                    ],
                  },
                ],
              },
            ],
      });
    if (p === "/api/synchub/communities/a/items") {
      const finished =
        new URL(request.url()).searchParams.get("filter") === "done";
      return json({
        counts: { open: s.empty ? 0 : 11, done: 1 },
        nextCursor: null,
        items: Array.from(
          { length: s.empty ? 0 : finished ? 1 : 11 },
          (_, i) => ({
            id: "w" + i,
            title: finished ? "Finished gate" : "Repair gate",
            number: i + 1,
            type: "service_request",
            category: "tree",
            safety: i === 0,
            updatedAt: "2026-01-02",
            status: {
              key: finished ? "completed" : "needs_routing",
              label: "Status",
              tone: "blue",
            },
            waitingOn: { label: "Staff", tone: "blue" },
            needsMe: { needs: false },
          }),
        ),
      });
    }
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
    if (p === "/api/app/documents/files") {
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
  await expect(page).toHaveURL("/app/communities/a");
  await expect(page.getByText("Fox Hollow is live")).toBeVisible();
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
    for (const url of [
      "/app/communities",
      setup,
      "/app/communities/a?tab=people",
    ]) {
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

test("Create menu starts onboarding and picker opens the community view only on staff customer pages", async ({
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
    await expect(page).toHaveURL("/app/communities/a");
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
  await expect(t("open-b")).toHaveAttribute(
    "href",
    "/app/communities/b?company=m&sort=problems",
  );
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
const view = "/app/communities/a";
test("community tabs, records, links, remembered property and CRM", async ({
  page,
}) => {
  const s = await fixture(page),
    t = (key: string) => page.getByTestId(key);
  s.detail.openWorkOrders = 11;
  await page.goto(view + "?stage=live");
  await expect(t("communities-back")).toHaveAttribute(
    "href",
    "/app/communities?stage=live",
  );
  await expect(t("text-active-community")).toHaveText("Fox Hollow");
  await expect(t("tile-1")).toContainText("11");
  await t("crm-add").click();
  await expect(t("community-crmUrl")).toBeFocused();
  await page.keyboard.press("Escape");
  s.detail.profile.crmUrl = "https://crm.example/test";
  await page.reload();
  await expect(t("crm-open")).toHaveAttribute("target", "_blank");
  await expect(t("crm-open")).toHaveAttribute("rel", "noopener noreferrer");
  await t("tile-1").click();
  await expect(page.locator(".sh-row")).toHaveCount(10);
  await t("work-more").click();
  await expect(page.locator(".sh-row")).toHaveCount(11);
  await t("finished").click();
  await expect(t("panel-work")).toContainText("Finished gate");
  await t("tab-schedule").click();
  await expect(t("panel-schedule")).toContainText("Mowing");
  await expect(t("edit-d")).toHaveAttribute(
    "href",
    "/app/schedule/contract/d/edit",
  );
  await t("tab-documents").click();
  await expect(t("open-file")).toHaveAttribute(
    "href",
    "/api/app/documents/files/file",
  );
  await t("tab-invoices").click();
  await expect(t("panel-invoices")).toContainText("Fall cleanup");
  await expect(t("invoices-open")).toHaveAttribute(
    "href",
    "/app/invoices?community=a",
  );
  await page.goto("/app/communities/unknown");
  await expect(page.getByText("Page not found")).toBeVisible();
});
test("people and settings refresh after confirmed changes", async ({
  page,
}) => {
  const s = await fixture(page),
    t = (key: string) => page.getByTestId(key);
  s.detail.people = 3;
  await page.goto(view + "?tab=people");
  await expect(t("manage-u")).toBeVisible();
  await expect(t("remove-u")).toHaveCount(0);
  await expect(t("remove-board")).toHaveCount(0);
  page.once("dialog", async (d) => {
    expect(d.message()).toContain("Crew manager");
    await d.accept();
  });
  await t("remove-mgr").click();
  await expect(t("manage-mgr")).toHaveCount(0);
  expect(s.removed).toBeTruthy();
  await t("tab-overview").click();
  await expect(t("tile-3")).toContainText("2");
  await t("tab-settings").click();
  await expect(t("old-tasks")).toHaveAttribute(
    "href",
    "/web/admin/community/a/tasks",
  );
  await t("map-lock").click();
  await expect(t("map-lock")).toHaveText("Unlock map");
  await expect(t("delete-pack-2")).toHaveCount(0);
  await t("rebuild").click();
  await expect(t("panel-settings")).toContainText("v3");
  page.once("dialog", (d) => d.accept());
  await t("delete-pack-1").click();
  await expect(t("delete-pack-1")).toHaveCount(0);
  await t("board-limit-change").click();
  await t("board-limit").fill("0");
  await expect(t("board-limit-save")).toBeDisabled();
  await t("board-limit").fill("6");
  await t("board-limit-save").click();
  await expect(t("board-limit-change")).toBeVisible();
  expect(s.patch).toEqual({ boardMemberLimit: 6 });
  await t("limit-change").click();
  await expect(t("limit-amount")).toBeVisible();
  await t("limit-amount").fill("425");
  await t("aw-submit").click();
  await expect(t("panel-settings")).toContainText("$425");
  await t("edit-stage").click();
  await expect(t("community-stage")).toBeFocused();
});
test("multiple layers toggle independently and a safety pin opens its item", async ({
  page,
}) => {
  await fixture(page);
  const t = (key: string) => page.getByTestId(key);
  const groups = ["community", "trees", "snow", "irrigation"];
  const fetched = new Set<string>();
  await page.route("**/api/map-layers?*", (r) =>
    r.fulfill({
      json: groups.map((layerKey) => ({
        id: layerKey,
        layerKey,
        displayName: layerKey,
        isEnabled: true,
        communityId: "a",
      })),
    }),
  );
  await page.route("**/api/map-layers/*/geojson", (r) => {
    fetched.add(new URL(r.request().url()).pathname.split("/")[3]);
    return r.fulfill({
      json: {
        type: "Feature",
        properties: {},
        geometry: { type: "Point", coordinates: [-105, 39] },
      },
    });
  });
  await page.goto(view + "?tab=map");
  await expect(t("open-full-map")).toHaveAttribute("href", "/app/map?community=a");
  await expect(t("manage-assets")).toHaveAttribute(
    "href",
    "/web/admin/community/a/assets",
  );
  await expect(t("manage-layers")).toHaveAttribute(
    "href",
    "/web/admin/community/a/layers",
  );
  await expect(t("panel-map")).toContainText("1 work order has no location.");
  for (const key of ["community", "trees", "snow", "irrigation", "work"])
    await expect(t("layer-" + key)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => [...fetched].sort()).toEqual(groups.sort());
  await t("layer-trees").click();
  await t("layer-snow").click();
  await expect(t("layer-community")).toHaveAttribute("aria-pressed", "true");
  await expect(t("layer-trees")).toHaveAttribute("aria-pressed", "false");
  await expect(t("work-pin-w")).toHaveCSS(
    "background-color",
    "rgb(239, 68, 68)",
  );
  await t("layer-work").click();
  await expect(t("work-pin-w")).toHaveCount(0);
  await t("layer-work").click();
  await t("work-pin-w").click();
  await expect(page).toHaveURL("/app/synchub/items/w");
});
const states = [
  ["overview", "/api/staff/communities/a", "Nobody added"],
  ["map", "/api/map-layers", "Nothing is mapped"],
  ["work", "/api/synchub/communities/a/items", "No open work"],
  ["schedule", "/api/communities/a/schedule", "No contracts"],
  ["people", "/api/staff/communities/a/people", "Nobody added"],
  ["documents", "/api/app/documents", "No documents"],
  ["invoices", "/api/app/invoices", "No invoices"],
  ["settings", "/api/offline-packs", "No offline packs"],
];
for (const [key, path, empty] of states)
  test(key + " empty and isolated failure on phone", async ({ page }) => {
    const s = await fixture(page);
    s.empty = true;
    s.detail.mappedItems = 0;
    s.detail.workOrderPins = [];
    s.detail.mainContacts = [];
    s.detail.profile.crmUrl = "javascript:void(0)";
    await page.setViewportSize({ width: 390, height: 850 });
    await page.goto(view + "?tab=" + key);
    const panel = page.getByTestId("panel-" + key);
    await expect(panel).toContainText(empty);
    await expect(page.getByTestId("crm-open")).toHaveCount(0);
    await expect(page.getByTestId("tab-" + key)).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    s.failPath = path;
    await page.reload();
    await expect(panel.getByRole("alert").first()).toBeVisible({
      timeout: 12000,
    });
    const next = key === "work" ? "documents" : "work";
    await page.getByTestId("tab-" + next).click();
    await expect(page.getByTestId("panel-" + next)).toContainText(
      next === "work" ? "No open work" : "No documents",
    );
  });
test("Users handoff starts on this community and keyboard tabs select and scroll", async ({
  page,
}) => {
  await fixture(page);
  const t = (id: string) => page.getByTestId(id);
  await page.setViewportSize({ width: 390, height: 820 });
  await page.goto(view + "?tab=people");
  await expect(t("manage-u")).toHaveAttribute("href", "/app/users?person=u");
  await t("tab-people").press("End");
  await expect(t("tab-settings")).toBeInViewport();
  await expect(t("panel-settings")).toBeVisible();
  await t("tab-people").click();
  await t("add-person").click();
  await t("card-role-hoa_member").click();
  await t("button-add-next").click();
  await expect(t("select-hoa-community")).toHaveValue("a");
});
test("SyncHub remembers the property chosen by a community link", async ({
  page,
}) => {
  await fixture(page);
  await page.goto(view + "?tab=work");
  await expect(page.getByTestId("text-active-community")).toHaveText(
    "Fox Hollow",
  );
  await page.getByTestId("hub-open").click();
  await expect(page).toHaveURL("/app/synchub");
  await expect(page.getByTestId("text-active-community")).toHaveText(
    "Fox Hollow",
  );
});

test("commercial picker and map links retain the legacy branch tools", async ({
  page,
}) => {
  await fixture(page);
  const branch = { id: "branch", name: "Branch", organizationId: "org" };
  await page.route("**/api/communities", (r) => r.fulfill({ json: [branch] }));
  await page.route("**/api/staff/communities/branch", (r) =>
    r.fulfill({ status: 404, json: {} }),
  );
  const legacy = "/web/admin/community/branch";
  await page.route("**/web/admin/community/branch**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<div id="breadcrumb-area"></div><main></main><script>
 window.AdminRouter={register:(_,fn)=>window.renderCommunity=fn};
 window.AdminAPI={apiFetch:async path=>path==='/api/communities'?[${JSON.stringify(branch)}]:path.includes('summary')?{}:[]};
 window.VRTUtils={esc:String};window._renderMapLayers=el=>el.textContent='Layer tools';
 </script><script src="/admin-static/pages/community-detail.js"></script><script>renderCommunity(document.querySelector('main'),{id:'branch',tab:location.pathname.split('/')[5]})</script>`,
    }),
  );
  await page.route("**/admin-static/pages/community-detail.js", (r) =>
    r.fulfill({ path: root + "../public/admin/pages/community-detail.js" }),
  );
  await page.goto("/app");
  await page.getByTestId("button-community-switcher").click();
  await page.getByTestId("button-community-branch").click();
  await expect(page).toHaveURL(legacy);
  await expect(page.getByText("Active Assets")).toBeVisible();
  await page.locator("[data-tab=members]").click();
  await expect(page.locator("#open-add-members-btn")).toBeVisible();
  await page.locator("[data-tab=packs]").click();
  await expect(page.locator("#generate-pack-btn")).toBeVisible();
  await page.goto("/app/communities/branch?tab=map");
  await expect(page).toHaveURL(legacy + "/layers");
  await expect(page.getByTestId("back-to-community")).toHaveAttribute(
    "href",
    legacy,
  );
});
