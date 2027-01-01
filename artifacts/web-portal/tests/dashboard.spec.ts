/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
import { expect, test, type Page } from "@playwright/test";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const roles = ["property_manager", "contractor_manager", "contractor", "hoa_admin", "hoa_member"];
const widths = [1440, 1100, 820, 600, 390];
const today = "2026-12-25";
const row = (n: number) => ({
  id: `i${n}`,
  number: n,
  title: `Work ${n}`,
  category: n === 1 ? "tree" : "snow",
  type: "service_request",
  safety: n === 1,
  updatedAt: "2026-12-25T15:00:00Z",
  createdAt: "2026-12-24T15:00:00Z",
  status: { key: n === 0 ? "moved" : "submitted", label: "Submitted", tone: "grey-blue", detail: null },
  waitingOn: { label: "Team", tone: "grey" },
  needsMe: { needs: true, reason: "Route it" },
  locationText: "Hidden location",
  photoCount: 3,
  unread: 0,
  reopened: false,
});

async function setup(page: Page, role: string) {
  const hoa = role.startsWith("hoa");
  const crew = role === "contractor";
  const state = {
    empty: false,
    off: false,
    failed: false,
    read: 0,
    readError: false,
    picture: false,
    listError: false,
    hold: Promise.resolve(),
    search: "",
    lastList: "",
  };
  const communities = Array.from({ length: hoa ? 1 : 14 }, (_, i) => ({
    id: `c${i}`,
    name: i ? `Estate ${i}` : "Villas at The Boulders",
  }));
  const user = { role, id: "u1", username: "test", displayName: "Test User", hoaCommunityId: hoa ? "c0" : null };
  const file = (f: string) => ({
    body: readFileSync(f),
    contentType:
      (
        { ".css": "text/css", ".js": "text/javascript", ".html": "text/html", ".png": "image/png" } as Record<
          string,
          string
        >
      )[path.extname(f)] || "application/octet-stream",
  });
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url()),
      p = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (p.startsWith("/app/assets/")) return route.fulfill(file(path.join(root, "dist", p)));
    if (p === "/app" || p.startsWith("/app/")) return route.fulfill(file(path.join(root, "dist/app/index.html")));
    if (p.startsWith("/portal-static/")) {
      const f = path.join(root, "public/portal", p.slice(15));
      return existsSync(f) ? route.fulfill(file(f)) : route.abort();
    }
    if (p === "/api/auth/me") return json({ user, communities, defaultCommunityId: null });
    if (p === "/api/communities") return json(communities);
    if (p === "/app-config/map") return json({ mapboxToken: "mock" });
    if (url.hostname === "api.mapbox.com") {
      if (p.includes("/static/")) state.picture = true;
      return route.abort();
    }
    if (p === "/api/synchub/needs-you") return json({ total: 0, communities: [], items: [] });
    if (p.endsWith("/unread-count")) return json({ count: state.read ? 0 : 1 });
    if (p === "/api/notifications/n1/read") {
      if (route.request().method() === "PUT") state.read++;
      return json({}, state.readError ? 500 : 200);
    }
    if (p === "/api/search") {
      state.search = url.searchParams.get("types") || "";
      return json([{ id: "i1", type: "work_order", label: "#1 Work", communityId: "c0" }]);
    }
    if (p === "/api/app/dashboard/properties")
      return json({
        today,
        properties: communities.map((c, i) => ({
          ...c,
          city: "Denver",
          bounds: i
            ? null
            : [
                [39, -106],
                [40, -105],
              ],
          center: null,
          views: { community: 1, irrigation: 1, trees: 0, snow: 0 },
          assetCount: 2,
          layerCount: 2,
          schedule: { overdue: i ? 0 : 2, pastWindow: 0, doneThisYear: 5, countedTotal: 9, open: 1 },
          work: state.failed
            ? null
            : {
                needsYou: i ? 0 : 5,
                safety: i ? 0 : 1,
                open: state.empty ? 0 : 7,
                byCategory: { tree: 1, landscape: 0, irrigation: 0, snow: 6 },
              },
        })),
      });
    if (p === "/api/app/dashboard") {
      const id = url.searchParams.get("communityId");
      const targets = communities.filter((c) => !id || c.id === id);
      const groups =
        state.empty || state.off || role === "admin" || role === "hoa_member"
          ? []
          : targets.map((c, i) => {
              const total = state.failed ? 1 : i === 0 ? 5 : i <= 9 ? 3 : 2;
              return {
                communityId: c.id,
                name: c.name,
                total,
                safety: !i && !state.failed ? 1 : 0,
                late: 0,
                summary: [{ label: "Route it", count: total }],
                moreWorkOrders: Math.max(0, total - (id ? 5 : 3)),
              };
            });
      const needs = groups.flatMap((g) =>
        Array.from({ length: g.total - g.moreWorkOrders }, (_, i) => ({
          key: g.communityId + i,
          communityId: g.communityId,
          propertyName: g.name,
          kind: state.failed ? "schedule" : "work_order",
          category: state.failed ? null : "tree",
          title: state.failed ? "Services due" : `Work ${i}`,
          detail: "#1 · waiting since today",
          safety: !!g.safety && !i,
          action: { label: "Route it", href: state.failed ? "/schedule" : "/synchub/items/i1" },
        })),
      );
      const activityGroups = state.empty
        ? []
        : [
            {
              communityId: targets[0].id,
              name: targets[0].name,
              unread: 1,
              items: ["2026-12-25", "2026-12-21"].map((d, i) => ({
                id: `n${i + 1}`,
                title: "Work 1",
                number: 1,
                category: "tree",
                at: d + "T18:00:00Z",
                text: "Update",
                kind: "message",
                unread: !i,
                href: "/synchub/items/i1",
              })),
            },
          ];
      return json({
        today,
        scope: id ? { kind: "property", communityId: id, name: targets[0].name } : { kind: "all" },
        needs,
        needsGroups: groups,
        needsTotal: groups.reduce((n, g) => n + g.total, 0),
        activityGroups,
        workUnavailable: state.failed,
        crewFeaturesOff: state.off,
        strip: crew
          ? [{ key: "open", label: "Open for your crew", value: "5", href: "/synchub", tone: "open" }]
          : [],
        comingUp: state.empty
          ? []
          : [
              {
                communityId: targets[0].id,
                propertyName: targets[0].name,
                when: "Tomorrow",
                text: "Pruning",
                source: crew ? "Work order" : "Schedule",
                href: crew ? "/synchub/items/i1" : "/schedule",
              },
            ],
      });
    }
    if (p.endsWith("/items")) {
      state.lastList = p + url.search;
      await state.hold;
      if (state.listError) return json({}, 500);
      return json({
        community: communities[0],
        viewer: { kind: "board", canCreate: false },
        counts: { needs_me: 1, open: 7, unread: 0, done: 0 },
        nextCursor: null,
        items: state.empty
          ? []
          : Array.from({ length: 8 }, (_, i) => row(i)).filter(
              (r) => !url.searchParams.has("category") || url.searchParams.get("category") === r.category,
            ),
      });
    }
    if (p.startsWith("/api/synchub/items/")) return json({}, 404);
    if (p.startsWith("/api/")) return json([]);
    return route.abort();
  });
  return state;
}
const start = async (page: Page) => {
  await page.goto("/app/");
  await expect(page.getByTestId("section-activity")).toBeVisible();
};
for (const role of roles) {
  const hoa = role.startsWith("hoa"),
    board = role === "hoa_member",
    crew = role === "contractor",
    staff = role === "admin";
  test(`${role}: dashboard layout and Create`, async ({ page }) => {
    await setup(page, role);
    await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
    await start(page);
    const t = (id: string) => page.getByTestId(id);
    await expect(t("footer-classic-dashboard")).toHaveCount(staff ? 1 : 0);
    if (crew || board) {
      await expect(t("button-plus")).toHaveCount(0);
      await expect(t("button-band-primary")).toHaveCount(0);
    } else {
      await expect(t("create-note")).toBeVisible();
      await page.keyboard.press("Escape");
      await start(page);
      await expect(t("create-note")).toHaveCount(0);
      await t("button-plus").hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await t("button-plus").press("ArrowDown");
      const choices = page.locator("[data-testid^=link-plus-]");
      await expect(choices.locator("b")).toHaveText(
        staff ? ["Work order", "User", "Community"] : ["Service Request", "Extra Work"],
      );
      await expect(choices.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(choices.nth(1)).toBeFocused();
      await expect(choices.first()).toHaveCSS("animation-name", "none");
      await page.keyboard.press("Escape");
      await expect(t("button-plus")).toBeFocused();
      if (!staff)
        await expect(t("button-band-primary")).toHaveAttribute("href", "/app/synchub?new=service_request");
    }
    for (const width of widths) {
      await page.setViewportSize({ width, height: 960 });
      await expect
        .poll(() =>
          page.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll("#page-content,.vrt-dash,#topbar")].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        .toBe(true);
      if (!staff) {
        const tooSmall = await page
          .locator(".d-customer :is(button,a,[role=link]),#topbar button")
          .evaluateAll((nodes) =>
            nodes
              .filter((n) => {
                const { height, width } = n.getBoundingClientRect();
                return width > 0 && height > 0 && (width < 39.9 || height < 39.9);
              })
              .map((n) => n.getAttribute("data-testid")),
          );
        expect(tooSmall).toEqual([]);
        if (!hoa)
          await expect(t("input-find-property").locator("..")).toHaveCSS("background-color", "rgb(255, 255, 255)");
      }
      if (!staff && width < 1100) {
        const top = async (id: string) => (await t(id).boundingBox())!.y;
        expect(await top(board ? "section-open" : "section-needs")).toBeLessThan(await top("section-map"));
        expect(await top("section-map")).toBeLessThan(await top("section-coming-up"));
      }
      if (!crew && !board) await expect(t("button-plus").locator("span")).toBeVisible({ visible: width >= 600 });
      if (process.env.HUB_SHOTS) await page.screenshot({ path: `/tmp/dashboard-${role}-${width}.png` });
    }
    if (staff) {
      await expect(t("property-row-c0")).toBeVisible();
      await expect(t("section-open")).toHaveCount(0);
    }
    await t("button-activity-view-all").click();
    await expect(t("button-notifications")).toHaveAttribute("aria-expanded", "true");
  });
  test(`${role}: activity and search`, async ({ page }) => {
    const state = await setup(page, role);
    state.readError = crew;
    await start(page);
    await page.getByTestId("activity-row-n1").click();
    await expect(page).toHaveURL("/app/synchub/items/i1");
    await expect.poll(() => state.read).toBe(1);
    if (!crew) await expect(page.getByTestId("badge-unread-count")).toHaveText("");
    await start(page);
    await page.getByLabel("Search work orders and mapped items").fill("#1");
    await page.getByTestId("option-search-work_order-i1").click();
    expect(state.search).toBe("asset,work_order");
    await expect(page).toHaveURL("/app/synchub/items/i1");
  });
  if (staff) continue;
  if (!hoa)
    test(`${role}: independent groups, safety, scoped more and property cards`, async ({ page }) => {
      const state = await setup(page, role);
      await start(page);
      const t = (id: string) => page.getByTestId(id);
      await page.keyboard.press("Escape");
      await expect(page.locator(".d-group-head")).toHaveCount(14);
      await expect(t("section-needs").locator(".vrt-sec-count")).toHaveText("40");
      await expect(page.locator(".d-group-head[aria-expanded=true]")).toHaveCount(1);
      await expect(t("group-c0")).toHaveAttribute("aria-expanded", "true");
      await t("group-c1").click();
      await expect(page.locator(".d-group-head[aria-expanded=true]")).toHaveCount(2);
      await t("group-c0").click();
      await expect(t("group-c0")).toContainText("Safety");
      await t("group-c0").click();
      const card = t("button-open-property-c0");
      await expect(card).toContainText(crew ? "for your crew" : "need you");
      await expect(card.locator(".d-figures")).toHaveCount(crew ? 0 : 1);
      if (!crew) await expect(card).toContainText("2 services overdue");
      await card.scrollIntoViewIfNeeded();
      await expect.poll(() => state.picture).toBe(true);
      await expect(card.locator("img")).toHaveCount(0);
      await expect(page.locator(".d-property")).toHaveCount(6);
      await t("input-find-property").fill("Estate 9");
      await expect(t("button-open-property-c9")).toBeVisible();
      await t("input-find-property").clear();
      await t("all-cards").click();
      await expect(page.locator(".d-property")).toHaveCount(14);
      await t("more-c0").click();
      await expect(page).toHaveURL("/app/synchub?filter=needs_me");
      await expect.poll(() => state.lastList).toContain("communities/c0/items?filter=needs_me");
    });
  test(`${role}: property work, layers and navigation`, async ({ page }) => {
    const state = await setup(page, role);
    await start(page);
    const t = (id: string) => page.getByTestId(id);
    await page.keyboard.press("Escape");
    if (!hoa) await t("button-open-property-c0").click();
    await expect(t("dashboard-scope-label")).toContainText("Today at");
    await expect(page.locator(".d-group-head")).toHaveCount(0);
    await expect(t("section-activity")).toContainText("Earlier");
    await t("button-layer-irrigation").click();
    await start(page);
    await expect(t("button-layer-irrigation")).toHaveAttribute("aria-selected", "true");
    if (crew) {
      await expect(t("section-open")).toHaveCount(0);
      await t("strip-open").click();
      await expect(page).toHaveURL("/app/synchub");
      return;
    }
    if (board) {
      await expect(t("badge-read-only")).toBeVisible();
      await expect(t("board-more")).toHaveText("2 more in SyncHub");
      await expect(t("board-i1")).toContainText("waiting on Team");
      await t("board-i1").click();
    } else {
      await expect(page.locator(".sh-row")).toHaveCount(5);
      await expect(t("row-item-0")).toHaveCount(0);
      await expect(t("section-open")).not.toContainText("Hidden location");
      await expect(t("filter-landscape")).toBeDisabled();
      await t("filter-tree").click();
      await expect(page.locator(".sh-row")).toHaveCount(1);
      expect(state.lastList).toContain("category=tree");
      await t("filter-tree").click();
      await expect(t("filter-tree")).toHaveAttribute("aria-pressed", "false");
      await expect(page.locator(".sh-row")).toHaveCount(5);
      await t("row-item-1").click();
    }
    await expect(page).toHaveURL("/app/synchub/items/i1");
  });
  test(`${role}: partial failure and empty`, async ({ page }) => {
    const state = await setup(page, role);
    state.failed = true;
    await start(page);
    const t = (id: string) => page.getByTestId(id);
    await expect(t(board ? "retry-open" : "retry-work")).toBeVisible();
    if (!board) {
      await expect(t("section-needs")).toContainText("Services due");
      await expect(t("section-needs").locator(".vrt-sec-count")).toHaveCount(0);
    }
    if (!hoa) await expect(t("button-open-property-c0")).toContainText("Work orders unavailable");
    state.failed = false;
    state.empty = true;
    await t(board ? "retry-open" : "retry-work").click();
    await expect(t("state-activity-empty")).toBeVisible();
    await expect(board ? page.getByText("No open work orders right now.") : t("state-needs-empty")).toBeVisible();
    if (crew) {
      state.off = true;
      await start(page);
      await expect(t("crew-off")).toBeVisible();
    }
  });
}
test("Open work loads independently and retries", async ({ page }) => {
  const state = await setup(page, "hoa_admin");
  let release!: () => void;
  state.hold = new Promise<void>((r) => (release = r));
  state.listError = true;
  await start(page);
  await expect(page.getByText("Loading work orders…")).toBeVisible();
  release();
  await expect(page.getByTestId("retry-open")).toBeVisible();
  state.listError = false;
  await page.getByTestId("retry-open").click();
  await expect(page.getByTestId("row-item-1")).toBeVisible();
});
test("Property picker and schedule link keep the chosen property", async ({ page }) => {
  await setup(page, "property_manager");
  await start(page);
  const t = (id: string) => page.getByTestId(id);
  await t("dismiss-create").click();
  await t("button-community-switcher").click();
  await t("button-community-c2").click();
  await expect(t("dashboard-scope-label")).toContainText("Estate 2");
  await t("coming-row-0").click();
  await expect(page).toHaveURL("/app/schedule");
  await expect(t("text-active-community")).toContainText("Estate 2");
});

test("Create skips the note without storage and has no hover tip on touch", async ({ browser }) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    baseURL: "http://localhost:3100",
  });
  try {
    const page = await context.newPage();
    await page.addInitScript(() =>
      Object.defineProperty(window, "localStorage", {
        get() {
          throw new Error("unavailable");
        },
      }),
    );
    await setup(page, "property_manager");
    await start(page);
    await expect(page.getByTestId("create-note")).toHaveCount(0);
    await page.getByTestId("button-plus").focus();
    await expect(page.locator("[role=tooltip]")).toBeHidden();
    await page.getByTestId("button-plus").tap();
    await expect(page.getByTestId("link-plus-service-request")).toContainText(
      "Covered by the contract, no charge",
    );
  } finally {
    await context.close();
  }
});

test("Needs item switches to the correct property before opening", async ({ page }) => {
  await setup(page, "property_manager");
  await start(page);
  await page.getByTestId("dismiss-create").click();
  await page.getByTestId("group-c2").click();
  await page.getByTestId("button-need-c20").click();
  await expect(page).toHaveURL("/app/synchub/items/i1");
  await expect(page.getByTestId("text-active-community")).toHaveText("Estate 2");
});

test('Legacy portal picker opens the new dashboard on the chosen property', async ({page}) => {
  await setup(page, "property_manager");
  await page.route('/web/pm/old-bookmark', r => r.fulfill({ path: 'dist/templates/pm-shell.html' }));
  await page.route(/\/(common|admin)-static\//, r => r.continue());
  await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
  await page.goto('/web/pm/old-bookmark');
  await page.getByTestId('pick-community-c2').click();
  await expect(page).toHaveURL('/app');
  await expect(page.getByTestId('button-community-switcher')).toContainText('Estate 2');
});

test('dashboard links preserve the selected property and layer', async ({ page }) => {
  await setup(page, 'hoa_admin');
  await start(page);
  await page.getByTestId('dismiss-create').click();
  for (const [layer, view] of [['community', 'community'], ['irrigation', 'irrigation']]) {
    await page.getByTestId('button-layer-' + layer).click();
    await expect(page.getByTestId('link-open-full-map')).toHaveAttribute('href', `/app/map?community=c0&view=${view}`);
  }
});
