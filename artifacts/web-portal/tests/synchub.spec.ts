import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * SyncHub list page. The built app (dist/app) and a small stand-in for the
 * SyncHub API are served to the browser directly, so no server, sign-in or
 * database is needed. Run `pnpm --filter @workspace/web-portal run build` first.
 */
const root = fileURLToPath(new URL('../', import.meta.url));
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.html': 'text/html' };

type Role = 'admin' | 'property_manager' | 'hoa_admin' | 'hoa_member' | 'contractor_manager' | 'contractor';
const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString();
let seq = 0;
function item(number: number, over: Record<string, any> = {}) {
  return {
    id: 'i' + number, number, type: 'service_request', category: 'landscape', title: 'Item ' + number, safety: false,
    createdAt: ago(5000 - number), status: { key: 'submitted', label: 'Submitted', tone: 'grey-blue', detail: null },
    waitingOn: { label: 'High Plains', tone: 'grey' }, needsMe: { needs: false, reason: null },
    locationText: null, photoCount: 0, updatedAt: ago(2 + ++seq / 1000), unread: 0, reopened: false, ...over,
  };
}
type Item = ReturnType<typeof item>;
const you = { waitingOn: { label: 'You', tone: 'red' }, needsMe: { needs: true, reason: 'Approve or decline' } };
const ended = (key: string, label: string, detail: string, tone = 'grey') => ({ status: { key, label, tone, detail }, waitingOn: { label: '—', tone: 'grey' } });
const standard = () => [
  item(1052, { type: 'extra_work', category: 'tree', title: 'Remove storm-damaged limb', locationText: 'Ridge Ct walkway', photoCount: 3, unread: 2, safety: true,
    status: { key: 'price_sent', label: 'Price sent', tone: 'teal', detail: '$480 · at or under the $500 limit' }, ...you }),
  item(1045, { title: 'Dog waste station knocked over', reopened: true, photoCount: 1, status: { key: 'reopened', label: 'Reopened', tone: 'red', detail: 'Reopened Dec 16' } }),
  item(1053, { category: 'snow', title: 'Ice on clubhouse steps', status: { key: 'scheduled', label: 'Scheduled · For Dec 18', tone: 'blue', detail: null } }),
  item(1044, { title: 'Missed trim', ...ended('completed', 'Completed', 'Completed Dec 12 · can reopen until Dec 26', 'green') }),
  item(1038, { category: 'tree', title: 'Dead pine', ...ended('handled_outside', 'Handled outside VRTSync', 'Handled outside VRTSync Dec 2 · The board picked a vendor · Front Range Arborists', 'slate') }),
  item(1036, { category: 'irrigation', title: 'Duplicate', ...ended('cancelled', 'Cancelled', 'Cancelled Nov 14') }),
];

interface Setup {
  role: Role;
  items?: Item[];
  communities?: { id: string; name: string }[];
  needsYou?: { total: number; communities: { id: string; count: number }[] };
  /** Return a status to fail a list request, or a promise to hold it. */
  onList?: (p: URLSearchParams) => number | void | Promise<number | void>;
  off?: boolean;
}
async function start(page: Page, s: Setup) {
  const requests: URLSearchParams[] = [];
  const communities = s.communities ?? [{ id: 'villas', name: 'Villas at The Boulders' }];
  const me = {
    user: { id: 'u1', role: s.role, displayName: 'Test User', username: 'test', hoaCommunityId: s.role.startsWith('hoa') ? 'villas' : null,
      companyName: s.role.startsWith('contractor') ? 'High Plains' : null },
    communities, defaultCommunityId: null,
  };
  const file = (p: string) => ({ body: readFileSync(p), contentType: TYPES[path.extname(p)] ?? 'application/octet-stream' });
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.pathname.startsWith('/app/assets/')) return route.fulfill(file(path.join(root, 'dist', url.pathname)));
    if (url.pathname === '/app' || url.pathname.startsWith('/app/')) return route.fulfill(file(path.join(root, 'dist/app/index.html')));
    if (url.pathname.startsWith('/portal-static/')) {
      const p = path.join(root, 'public/portal', url.pathname.slice('/portal-static/'.length));
      return existsSync(p) ? route.fulfill(file(p)) : route.fulfill({ status: 404 });
    }
    if (url.pathname === '/api/auth/me') return json(me);
    if (url.pathname === '/api/communities') return json(communities);
    if (url.pathname === '/api/synchub/needs-you') return json({ items: [], ...(s.needsYou ?? { total: 0, communities: [] }) });
    if (/^\/api\/synchub\/communities\/[^/]+\/items$/.test(url.pathname)) {
      const p = url.searchParams;
      requests.push(p);
      const status = await s.onList?.(p);
      if (status) return json({ error: 'nope' }, status);
      return json(answer(s, p));
    }
    if (url.pathname === '/api/synchub/items') {
      const all = answer(s, url.searchParams);
      const properties = all.items.length ? communities.map((c) => ({ ...c, total: all.items.length, needsMe: all.items.filter((i) => i.needsMe.needs).length, late: 0, items: all.items.slice(0, 3).map((i) => ({ ...i, id: c.id + i.id, communityId: c.id, communityName: c.name })) })) : [];
      return json({ ...all, community: null, properties, items: properties.flatMap((p) => p.items), nextCursor: null });
    }
    if (url.pathname.startsWith("/api/synchub/items/")) return json({error:"Not found"},404);
    if (url.pathname.startsWith('/api/')) return json(url.pathname.endsWith('unread-count') ? { count: 0 } : []);
    return route.abort();
  });
  return requests;
}
/** The same narrowing, counting, sorting and paging rules as the real list endpoint. */
function answer(s: Setup, p: URLSearchParams) {
  const q = (p.get('q') ?? '').toLowerCase();
  const done = (i: Item) => ['completed', 'closed', 'cancelled', 'declined', 'handled_outside'].includes(i.status.key);
  const seen = (s.off ? [] : s.items ?? standard()).filter((i) =>
    (!p.get('category') || i.category === p.get('category')) && (!p.get('kind') || i.type === p.get('kind')) &&
    (!q || [i.title, i.locationText, '#' + i.number].some((x) => x?.toLowerCase().includes(q))));
  const counts = { needs_me: seen.filter((i) => i.needsMe.needs).length, open: seen.filter((i) => !done(i)).length, unread: seen.filter((i) => i.unread).length, done: seen.filter(done).length };
  const filter = p.get('filter') ?? (counts.needs_me ? 'needs_me' : 'open');
  const finished = { completed: ['completed', 'closed'], outside: ['handled_outside'], cancelled: ['cancelled'], declined: ['declined'] }[p.get('finished') ?? ''];
  const rows = seen.filter((i) => filter === 'needs_me' ? i.needsMe.needs : filter === 'unread' ? i.unread : filter === 'done' ? done(i) && (!finished || finished.includes(i.status.key)) : !done(i));
  const readOnly = ['admin', 'hoa_member'].includes(s.role);
  const sort = p.get('sort') ?? (readOnly ? 'recent' : 'needs_me');
  rows.sort((a, b) => sort === 'newest' ? b.number - a.number : sort === 'oldest' ? a.number - b.number
    : (sort === 'needs_me' ? Number(b.needsMe.needs) - Number(a.needsMe.needs) : 0) || Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const from = Number(p.get('cursor') ?? 0);
  return {
    community: { id: 'villas', name: 'Villas at The Boulders' }, viewer: { kind: 'x', canCreate: false, crewFeatures: null, crewFeaturesRequestedAt: null },
    counts, items: rows.slice(from, from + 50), nextCursor: rows.length > from + 50 ? String(from + 50) : null, ...(s.off ? { crewFeaturesOff: true } : {}),
  };
}
const row = (page: Page, n: number) => page.getByTestId('row-item-' + n);
const rows = (page: Page) => page.locator('[data-testid^="row-item-"]');
const numbers = async (page: Page) => (await rows(page).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-testid')!.split('-').pop()))));
const chip = (page: Page, f: string) => page.getByTestId('chip-' + f);
const go = (page: Page, search = '') => page.goto('/app/synchub' + search);

test.beforeAll(() => {
  expect(existsSync(path.join(root, 'dist/app/index.html')), 'build the web portal first').toBe(true);
});

for (const role of ['admin', 'property_manager', 'hoa_admin', 'hoa_member', 'contractor_manager', 'contractor'] as const) {
  const id = role === 'contractor' ? 'my-work' : 'synchub';
  test(`sidebar for ${role}: SyncHub replaces Tasks and Requests, badge only where something can wait`, async ({ page }) => {
    await start(page, { role, needsYou: { total: 1, communities: [{ id: 'villas', count: 1 }] } });
    await go(page, '?filter=open');
    // Staff start on All properties.
    if (role === 'admin') await page.getByTestId('open-property-villas').click();
    await expect(page.getByTestId('link-nav-' + id)).toHaveAttribute('aria-current', 'page');
    for (const label of ['tasks', 'my-tasks', 'requests']) await expect(page.getByTestId('link-nav-' + label)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(3);
    const badge = page.getByTestId('badge-nav-synchub');
    if (role === 'admin' || role === 'hoa_member') await expect(badge).toHaveCount(0);
    else await expect(badge).toHaveText('1');
  });
}

test('All properties lists three work orders each; opening one shows them all, with a way back', async ({ page }) => {
  await start(page, {
    role: 'property_manager', communities: [{ id: 'villas', name: 'Villas at The Boulders' }, { id: 'college', name: 'College Hills' }],
    items: [1, 2, 3, 4, 5].map((n) => item(n, n < 5 ? you : {})),
  });
  await go(page, '?filter=open&q=work');
  await go(page, '?filter=open');
  await expect(page.getByTestId('band-synchub')).toContainText('All properties');
  const villas = page.getByTestId('property-villas');
  await expect(villas.locator('[data-testid^="row-item-"]')).toHaveCount(3);
  await expect(villas.locator('h2')).toContainText('4 need you');
  await expect(page.getByTestId('see-all-villas')).toHaveText('See all 5 at Villas at The Boulders, 1 more for you');
  await page.getByTestId('see-all-villas').click();
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByTestId('band-synchub')).toContainText('Villas at The Boulders');
  await expect(page).toHaveURL(/filter=open/);
  await page.getByTestId('back-all-properties').click();
  await expect(page.getByTestId('property-college')).toBeVisible();
});

test('phone: one row style, with what to do in the label', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mine = item(7, { ...you, title: 'Repair the drip line', locationText: 'Building 4', daysWaiting: 5, needsMe: { needs: true, reason: 'Approve or decline', todo: 'Approve $420' } });
  const late = item(8, { title: 'Prune the crabapples', daysLate: 1 });
  await start(page, { role: 'property_manager', items: [mine, late] });
  await go(page, '?filter=open');
  await expect(page.getByTestId('mini-7')).toHaveText('Repair the drip lineBuilding 4Approve $4205 days');
  await expect(page.getByTestId('mini-8')).toHaveText('Prune the crabapples1 day lateHigh Plains');
  await expect(page.getByTestId('synchub-now')).toHaveText('2 open');
  await expect(page.getByTestId('select-category')).toBeHidden();
  await page.getByTestId('button-filters').click();
  await expect(page.getByTestId('select-category')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('defaults to Needs me when something waits, else All open', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page);
  await expect(chip(page, 'needs_me')).toHaveAttribute('aria-pressed', 'true');
  expect(await numbers(page)).toEqual([1052]);
  await expect(page.getByTestId('pill-work-orders')).toHaveText('1 for you');
  await expect(page.getByTestId('pill-work-orders')).toHaveCSS('color', 'rgb(185, 28, 28)');
  await chip(page, 'done').click();
  await page.getByTestId('button-need-you').click();
  await expect(page).toHaveURL(/filter=needs_me/);

  await page.unrouteAll();
  await start(page, { role: 'property_manager', items: standard().filter((i) => !i.needsMe.needs) });
  await go(page);
  await expect(chip(page, 'open')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('pill-work-orders')).toHaveText('2 open');
  await expect(page.getByTestId('button-need-you')).toHaveCount(0);
});

test('chips, category, type and sort drive the URL and rows, survive a reload and add no history', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page);
  await expect(rows(page)).toHaveCount(1);
  const before = await page.evaluate(() => history.length);
  await chip(page, 'open').click();
  await expect(rows(page)).toHaveCount(3);
  await page.getByTestId('select-sort').selectOption('oldest');
  await expect.poll(() => numbers(page)).toEqual([1045, 1052, 1053]);
  await page.getByTestId('select-category').selectOption('tree');
  await expect.poll(() => numbers(page)).toEqual([1052]);
  await page.getByTestId('select-kind').selectOption('extra_work');
  await expect(page).toHaveURL('/app/synchub?filter=open&sort=oldest&category=tree&kind=extra_work');
  await expect(chip(page, 'open')).toContainText('1');
  await page.reload();
  await expect.poll(() => numbers(page)).toEqual([1052]);
  await expect(page.getByTestId('select-sort')).toHaveValue('oldest');
  await expect(page.getByTestId('select-kind')).toHaveValue('extra_work');
  await page.getByTestId('button-remove-category').click();
  await expect(page).not.toHaveURL(/category/);
  expect(await page.evaluate(() => history.length)).toBe(before);
});

test('unknown URL values are ignored', async ({ page }) => {
  const requests = await start(page, { role: 'property_manager' });
  await go(page, '?filter=bogus&category=roof&sort=price&kind=project');
  await expect(rows(page)).toHaveCount(1);
  expect(requests[0].toString()).toBe('');
});

test('Done and closed has a finished filter; handled outside shows the reason and vendor', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByTestId('select-finished')).toHaveCount(0);
  await chip(page, 'done').click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByTestId('text-list-count')).toHaveText('3 of 3 finished');
  await expect(row(page, 1044)).toHaveClass(/dim/);
  await expect(page.getByTestId('cell-waiting-1044')).toHaveText('Nobody');
  await page.getByTestId('select-finished').selectOption('outside');
  await expect.poll(() => numbers(page)).toEqual([1038]);
  await expect(page.getByTestId('cell-status-1038')).toContainText('The board picked a vendor · Front Range Arborists');
  await chip(page, 'open').click();
  await expect(page).toHaveURL('/app/synchub?filter=open');
});

test('search finds a number once typing pauses; × and Clear all reset', async ({ page }) => {
  const requests = await start(page, { role: 'property_manager' });
  await go(page, '?filter=open');
  await expect(rows(page)).toHaveCount(3);
  await page.getByTestId('input-synchub-search').pressSequentially('#1052', { delay: 30 });
  await expect.poll(() => numbers(page)).toEqual([1052]);
  await expect(page).toHaveURL(/q=%231052/);
  expect(requests.filter((p) => p.has('q')).map((p) => p.get('q'))).toEqual(['#1052']);
  await page.getByTestId('button-clear-search').click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByTestId('input-synchub-search')).toHaveValue('');
  await expect(page.getByTestId('button-clear-all')).toHaveCount(0);

  await page.getByTestId('select-category').selectOption('tree');
  await page.getByTestId('select-kind').selectOption('extra_work');
  await page.getByTestId('input-synchub-search').fill('limb');
  await expect(page.getByTestId('pill-search')).toBeVisible();
  await page.getByTestId('button-clear-all').click();
  await expect(rows(page)).toHaveCount(3);
  await expect(page).toHaveURL('/app/synchub?filter=open');
  await expect(page.getByTestId('input-synchub-search')).toHaveValue('');
});

test('rows show the unread dot, tags and meta line; opening one sets the item', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page, '?filter=open');
  await expect(page.getByTestId('dot-unread-1052')).toBeVisible();
  await expect(page.getByTestId('dot-unread-1045')).toHaveCount(0);
  await expect(page.getByTestId('tag-safety-1052')).toBeVisible();
  await expect(page.getByTestId('tag-reopened-1045')).toBeVisible();
  await expect(page.getByTestId('tag-reopened-1052')).toHaveCount(0);
  await expect(page.getByTestId('text-meta-1052')).toHaveText(/#1052\s*Extra Work\s*Trees\s*· Ridge Ct walkway\s*· 3 photos/);
  await expect(page.getByTestId('text-meta-1045')).toContainText('1 photo');
  await expect(page.getByTestId('text-meta-1053')).not.toContainText('photo');
  await row(page, 1045).click();
  await expect(page).toHaveURL('/app/synchub?filter=open&item=i1045');
  await page.goBack();
  await expect(page).toHaveURL('/app/synchub?filter=open');
  await row(page, 1053).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/item=i1053/);
});

test('Tab goes through chips, dropdowns, search, then rows', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page, '?filter=open');
  await expect(rows(page)).toHaveCount(3);
  await chip(page, 'needs_me').focus();
  const order = [];
  for (let i = 0; i < 9; i++) {
    order.push(await page.evaluate(() => document.activeElement!.getAttribute('data-testid')));
    await page.keyboard.press('Tab');
  }
  expect(order).toEqual(['chip-needs_me', 'chip-open', 'chip-unread', 'chip-done', 'select-category', 'select-kind', 'select-sort', 'input-synchub-search', 'row-item-1052']);
});

test('groups: two for a PM, none for a Board Member, who also has no Needs me', async ({ page }) => {
  await start(page, { role: 'property_manager' });
  await go(page, '?filter=open');
  await expect(page.getByTestId('group-waiting')).toContainText('Waiting on you · 1');
  await expect(page.getByTestId('group-rest')).toContainText('Everything else · 2');
  await page.getByTestId('select-sort').selectOption('newest');
  await expect(page.getByTestId('group-waiting')).toHaveCount(0);

  await page.unrouteAll();
  await start(page, { role: 'hoa_member', items: standard().map((i) => ({ ...i, needsMe: { needs: false, reason: null } })) });
  await go(page, '?filter=needs_me&sort=needs_me');
  await expect(rows(page)).toHaveCount(3);
  await expect(chip(page, 'needs_me')).toHaveCount(0);
  await expect(chip(page, 'open')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('group-rest')).toHaveCount(0);
  await expect(page.getByTestId('select-sort')).toHaveValue('recent');
});

test('crew: note, no schedule link, and no price in the status line', async ({ page }) => {
  const [limb] = standard();
  await start(page, { role: 'contractor', items: [{ ...limb, status: { key: 'approved', label: 'Approved', tone: 'teal', detail: null as any } }] });
  await go(page);
  await expect(page.getByTestId('text-crew-note')).toContainText("Open a job to read High Plains's instructions");
  await expect(page.getByTestId('band-synchub')).toContainText('Jobs High Plains has put you on.');
  await expect(page.getByTestId('cell-status-1052')).toHaveText('Approved');
  await expect(row(page, 1052)).not.toContainText('$');
  await expect(page.getByTestId('link-contract-schedule')).toHaveCount(0);
});

test('crew features off replaces the list', async ({ page }) => {
  await start(page, { role: 'contractor', off: true });
  await go(page);
  await expect(page.getByTestId('state-crew-features-off')).toHaveText("Crew features aren't on for High Plains, so jobs come to your Account Manager.");
  await expect(page.getByTestId('synchub-toolbar')).toHaveCount(0);
});

test('loading shows the toolbar and five shimmer rows', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((r) => { release = r; });
  await start(page, { role: 'property_manager', onList: () => held });
  await go(page);
  await expect(page.getByTestId('row-shimmer')).toHaveCount(5);
  await expect(page.getByTestId('synchub-toolbar')).toBeVisible();
  await expect(page.getByTestId('band-synchub')).toBeVisible();
  release();
  await expect(row(page, 1052)).toBeVisible();
});

test("couldn't load offers Try again", async ({ page }) => {
  let broken = true;
  // The app retries failures other than 401 and 403 twice before giving up.
  await start(page, { role: 'property_manager', onList: () => (broken ? 500 : undefined) });
  await go(page);
  await expect(page.getByTestId('state-error')).toContainText("Couldn't load SyncHub", { timeout: 10_000 });
  broken = false;
  await page.getByTestId('button-try-again').click();
  await expect(row(page, 1052)).toBeVisible();
});

test('no access: contractor wording, and choosing another property opens the full list', async ({ page }) => {
  await start(page, { role: 'contractor_manager', communities: [{ id: 'villas', name: 'Villas' }, { id: 'college', name: 'College Hills' }], onList: () => 403 });
  await go(page);
  await page.getByTestId('open-property-villas').click();
  await expect(page.getByTestId('state-no-access')).toContainText("You're not on this property any more");
  await expect(page.getByTestId('state-no-access')).toContainText("Your company's contract here has ended or you were taken off this property.");
  await expect(page.getByTestId('state-error')).toHaveCount(0);
  await page.getByTestId('button-choose-property').click();
  await expect(page.getByTestId('open-property-college')).toBeVisible();
});

test('each empty state', async ({ page }) => {
  const quiet = [item(1, {}), item(2, ended('cancelled', 'Cancelled', 'Cancelled Nov 14'))];
  for (const [state, search, items] of [
    ['brand-new', '', []],
    ['needs-me', '?filter=needs_me', quiet],
    ['unread', '?filter=unread', quiet],
    ['done', '?filter=done', [quiet[0]]],
    ['open', '', [quiet[1]]],
    ['no-match', '?q=pump', quiet],
  ] as [string, string, Item[]][]) {
    await page.unrouteAll();
    await start(page, { role: 'property_manager', items });
    await go(page, search);
    await expect(page.getByTestId('state-empty-' + state), state).toBeVisible();
  }
  await page.getByTestId('button-empty-clear').click();
  await expect(row(page, 1)).toBeVisible();
  await expect(page.getByTestId('input-synchub-search')).toHaveValue('');

  await page.unrouteAll();
  await start(page, { role: 'contractor', items: [] });
  await go(page);
  await expect(page.getByTestId('state-empty-brand-new')).toContainText('When High Plains puts you on a job, it shows up here.');
});

test('Show more: open loads the next page, finished opens 25 at a time across pages', async ({ page }) => {
  const many = [
    ...Array.from({ length: 60 }, (_, n) => item(2000 + n)),
    ...Array.from({ length: 60 }, (_, n) => item(3000 + n, ended('completed', 'Completed', 'Completed Dec 1', 'green'))),
  ];
  let fail = false;
  const requests = await start(page, { role: 'property_manager', items: many, onList: (p) => (fail && p.has('cursor') ? 500 : undefined) });
  await go(page);
  const count = page.getByTestId('text-list-count');
  const more = page.getByTestId('button-show-more');
  await expect(count).toHaveText('50 of 60 open');
  await expect(page.getByTestId('group-rest')).toContainText('Everything else · 60');
  await more.click();
  await expect(count).toHaveText('60 of 60 open');
  await expect(more).toHaveCount(0);
  expect(new Set(await numbers(page)).size).toBe(60);
  expect(requests.at(-1)!.get('filter')).toBe('open');

  await chip(page, 'done').click();
  await expect(count).toHaveText('25 of 60 finished');
  await more.click();
  await expect(count).toHaveText('50 of 60 finished');
  fail = true;
  await more.click();
  await expect(page.getByTestId('text-more-error')).toBeVisible({ timeout: 10_000 });
  await expect(count).toHaveText('50 of 60 finished');
  fail = false;
  await more.click();
  await expect(count).toHaveText('60 of 60 finished');
  await expect(more).toHaveCount(0);
});

test('at 800 px the columns collapse, waiting moves under the title and search takes its own line', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await start(page, { role: 'property_manager' });
  await go(page, '?filter=open');
  await expect(page.getByTestId('list-headings')).toHaveText('Work orderStatusWaiting onLast activity');
  await expect(page.getByTestId('cell-waiting-1052')).toBeVisible();
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.getByTestId('list-headings')).toBeHidden();
  await expect(page.getByTestId('cell-waiting-1052')).toBeHidden();
  await expect(page.getByTestId('cell-activity-1052')).toBeHidden();
  await expect(page.getByTestId('cell-status-1052')).toBeVisible();
  await expect(row(page, 1052).locator('.tabwait')).toHaveText('You');
  const chips = (await page.locator('.sh-chips').boundingBox())!;
  const search = (await page.locator('.sh-find').boundingBox())!;
  expect(search.y).toBeGreaterThanOrEqual(chips.y + chips.height);
  expect(search.width).toBeGreaterThan(600);
  for (const width of [1400, 1000, 800, 390]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `no sideways scroll at ${width}`).toBe(true);
  }
});

test('boxes stay white with a light grey border in dark mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await start(page, { role: 'property_manager' });
  await go(page);
  for (const id of ['input-synchub-search', 'select-category', 'select-kind', 'select-sort']) {
    await expect(page.getByTestId(id)).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(page.getByTestId(id)).toHaveCSS('border-top-color', 'rgb(229, 231, 235)');
  }
});

async function setupOrder(page: Page, role: Role = "property_manager", over: Record<string, unknown> = {}) {
  const items = standard(),
    needsYou = { total: 2, communities: [{ id: "villas", count: 2 }] };
  await start(page, { role, items, needsYou });
  const crew = role === "contractor";
  const state = {
    history: 0,
    reads: 0,
    status: 0,
    seen: false,
    version: 2,
    posts: [] as any[],
    photos: [] as any[],
    uploads: 0,
  };
  await page.route("**/api/objects/upload", (route) =>
    route.fulfill({ json: { uploadURL: new URL(`/put/${++state.uploads}`, route.request().url()).href } }),
  );
  await page.route("**/put/*", (route) => route.fulfill({ status: 200 }));
  await page.route("**/api/synchub/files/*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#328272"/></svg>',
    }),
  );
  await page.route("**/api/synchub/items/**", (route) => {
    const req = route.request();
    const [key, action] = new URL(req.url()).pathname.split("/items/")[1].split("/");
    const i = items.find((x) => x.id === key) ?? items[0];
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (state.status) return json({ error: "failed" }, state.status);
    if (action === "messages") return json({messages:[],nextCursor:null});
    if (action === "lanes") return json([]);
    if (action === "history") {
      state.history++;
      return json({
        events: [
          { text: "<b>Sam</b> sent it to <b>High Plains</b>", tone: "k", group: "step", at: ago(3) },
          { text: "<b>Lee</b> sent a price: $480", tone: "p", group: "money", at: ago(2) },
          { text: "<b>Jo</b> deleted a message in Everyone", tone: "", group: "people", at: ago(1) },
          { text: "<b>Sam</b> moved it from High Plains to West", tone: "r", group: "people", at: ago(0) },
        ],
      });
    }
    if (action === "read") {
      expect(req.postDataJSON()).toEqual({ laneKey: "all" });
      state.reads++;
      i.unread = 0;
      needsYou.total = 1;
      return json({ ok: true });
    }
    if (action === "unread") {
      i.unread = 1;
      return json({ ok: true });
    }
    if (action === "banner-seen") {
      expect(req.postDataJSON()).toEqual({ eventId: "move" });
      state.seen = true;
      return json({ ok: true });
    }
    if (action === "photos") {
      const body = req.postDataJSON();
      state.posts.push(body);
      if (state.version === 2) {
        state.version++;
        return json({ error: "stale" }, 409);
      }
      state.photos = body.photos.map((_: unknown, n: number) => ({
        fileId: String(n),
        kind: "item_photo",
        by: "Sam",
        at: ago(n),
      }));
      return json({ ok: true });
    }
    return json({
      ...i,
      communityId: "villas",
      communityName: "Villas",
      description: "Keep the path clear.\nUse the north gate.",
      location: { text: "Ridge Ct walkway", lat: 39.7, lng: -104.9 },
      createdBy: { name: "Sam" },
      contractor: { name: "High Plains" },
      photos: state.photos,
      actions: role === "property_manager" ? [{ key: "approve", style: "primary", label: "Approve" }] : [],
      canAddItemPhotos: role === "property_manager",
      version: state.version,
      ...(crew
        ? {
            status: { key: "approved", label: "Approved", tone: "teal" },
            needsMe: { needs: true, reason: "Mark it done" },
            instructions: [{ author: "From High Plains", body: "Check the walkway", at: ago(1), photos: [] }],
          }
        : {
            lanes: [{ key: "everyone",label:"Everyone",canWrite:role!=="hoa_member", unread: i.unread }],
            price: { cents: 48000, limitCents: 50000, overLimit: false },
          }),
      ...over,
      ...(state.seen ? { rerouteBanner: null } : {}),
    });
  });
  return state;
}
const full = "/app/synchub/items/i1052";
test("slide-in follows list order, returns focus and preserves the list on full-page return", async ({ page }) => {
  await setupOrder(page);
  await go(page, "?filter=open&sort=newest");
  await row(page, 1053).click();
  await expect(page.locator(".ib-pos")).toContainText("1 of 3 open");
  await page.getByTestId("next-item").click();
  await expect(page.getByTestId("item-title")).toContainText("Remove storm");
  await expect(page.locator(".ib-pos")).toContainText("2 of 3 open");
  await page.keyboard.press("Escape");
  await expect(row(page, 1053)).toBeFocused();
  await row(page, 1052).click();
  await page.getByTestId("open-full").click();
  await expect(page).toHaveURL(full);
  await expect(page.locator(".ib-pos")).toHaveCount(0);
  await page.getByTestId("close-item").click();
  await expect(page).toHaveURL("/app/synchub?filter=open&sort=newest");
});
test("read all refreshes the list and badge; manual unread stays until the next open", async ({ page }) => {
  const state = await setupOrder(page);
  await go(page);
  await expect(page.getByTestId("badge-nav-synchub")).toHaveText("2");
  await row(page, 1052).click();
  await expect(page.getByTestId("dot-unread-1052")).toHaveCount(0);
  await expect(page.getByTestId("badge-nav-synchub")).toHaveText("1");
  await page.getByTestId("item-menu").click();
  await page.getByTestId("mark-unread").click();
  await expect(page.getByText("Marked as unread")).toBeVisible();
  await expect(page.getByTestId("dot-unread-1052")).toBeVisible();
  expect(state.reads).toBe(1);
});
for (const role of [
  "property_manager",
  "contractor",
  "hoa_member",
  "admin",
  "hoa_admin",
  "contractor_manager",
] as Role[]) {
  test("item detail permissions: " + role, async ({ page }) => {
    const state = await setupOrder(page, role);
    await page.goto(full);
    const details = page.getByTestId("details");
    await expect(details).toBeVisible();
    if(role==="hoa_member")await expect(page.getByTestId("hub-item")).toContainText("Talk to the HOA Admin in Board only.");
    await expect(page.locator('[data-testid^="action-"]')).toHaveCount(Number(role === "property_manager"));
    await expect(page.getByTestId("add-photos")).toHaveCount(Number(role === "property_manager"));
    if (role === "contractor") {
      await expect(details).not.toContainText(/Price|limit|Approval|\$/);
      await expect(page.getByTestId("instructions")).toContainText("Check the walkway");
      await expect(page.getByTestId("history")).toHaveCount(0);
      expect(state.history).toBe(0);
      await page.getByTestId("item-menu").click();
      await expect(page.getByTestId("mark-unread")).toHaveCount(0);
    } else {
      await expect(details).toContainText("$480");
      await expect(details).toContainText("$500");
      await expect(page.getByTestId("history")).toBeVisible();
    }
    if (process.env.HUB_SHOTS) await page.screenshot({ path: `/tmp/order-${role}.jpg` });
  });
  test("item unavailable: " + role, async ({ page }) => {
    const state = await setupOrder(page, role);
    state.status = 404;
    await page.goto(full);
    await expect(page.getByTestId("item-state")).toContainText(
      role === "contractor"
        ? "You're not on this job."
        : role === "contractor_manager"
          ? "isn't routed to your company"
          : "doesn't exist or the link is old",
    );
    await page.getByTestId("back-item").click();
    await expect(page).toHaveURL("/app/synchub");
  });
}
test("retry and dismiss the reroute warning once", async ({ page }) => {
  const state = await setupOrder(page, "hoa_admin", {
    rerouteBanner: { eventId: "move", text: "<b>Sam</b> moved it" },
  });
  state.status = 500;
  await page.goto(full);
  await expect(page.getByTestId("item-state")).toContainText("Couldn't load");
  state.status = 0;
  await page.getByTestId("retry-item").click();
  await page.getByTestId("banner-seen").click();
  await expect(page.getByTestId("banner")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("details")).toBeVisible();
  await expect(page.getByTestId("banner")).toHaveCount(0);
  expect(state.seen).toBe(true);
});
test("former contractor and filtered history end at move", async ({ page }) => {
  await setupOrder(page, "contractor_manager", {
    former: { removedAt: ago(0), toCompany: "West", reason: "Contract changed" },
    price: null,
  });
  await page.goto(full);
  await expect(page.getByTestId("next-step")).toContainText("Moved to West");
  const events = page.locator(".ib-event:visible");
  await expect(events.last()).toContainText("moved it");
  await page.getByTestId("history-money").click();
  await expect(events).toHaveCount(1);
  await expect(events).toContainText("$480");
  await page.getByTestId("history-people").click();
  await expect(events.first()).toContainText("Jo deleted a message in Everyone");
  await page.getByTestId("history-step").click();
  await expect(events).toHaveCount(1);
  await page.getByTestId("history-all").click();
  await expect(events).toHaveCount(4);
});
test("batch photos retry once without re-upload and nested viewer restores focus", async ({ page }) => {
  const state = await setupOrder(page);
  await go(page);
  await row(page, 1052).click();
  await page
    .getByTestId("photo-input")
    .setInputFiles(
      ["a", "b"].map((name) => ({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from("sample") })),
    );
  const photo = page.getByTestId("photo-0");
  await expect(photo).toBeVisible();
  expect(state.posts.map((p) => p.version)).toEqual([2, 3]);
  expect(state.posts[0].photos).toEqual(state.posts[1].photos);
  expect(state.uploads).toBe(2);
  if (process.env.HUB_SHOTS) {
    await page.locator(".ib-panel").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: "/tmp/order-panel.jpg" });
  }
  await photo.click();
  await page.getByTestId("next-photo").click();
  await expect(page.locator(".ib-viewer img")).toHaveAttribute("src", "/api/synchub/files/1");
  await page.keyboard.press("Escape");
  await expect(photo).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(row(page, 1052)).toBeFocused();
});
for (const panel of [true, false])
  test("print only item sections " + (panel ? "panel" : "full"), async ({ page }) => {
    await setupOrder(page);
    await page.goto(panel ? "/app/synchub?item=i1052" : full);
    await expect(page.getByTestId("hub-item")).toBeVisible();
    await page.emulateMedia({ media: "print" });
    for (const selector of ["#sidebar", "#topbar", ".sh-list", ".ib-more"])
      await expect(page.locator(selector)).toBeHidden();
    for (const id of ["tracker", "description", "details", "photos", "history"])
      await expect(page.getByTestId(id)).toBeVisible();
  });
test("Schedule picker wording", async ({ page }) => {
  await start(page, { role: "admin" });
  await page.goto("/app/schedule");
  await expect(page.locator(".vrt-band-sub")).toHaveText("Choose a property to see its schedule.");
});

test("a full item brings its own property along, and choosing another leaves for that list", async ({ page }) => {
  await setupOrder(page, "admin");
  await page.route("**/api/communities", (r) =>
    r.fulfill({ json: [{ id: "next", name: "Next" }, { id: "villas", name: "Villas" }] }),
  );
  await page.addInitScript(() => {
    if (!localStorage.getItem("vrtsync_community_u1")) localStorage.setItem("vrtsync_community_u1", "next");
  });
  await page.goto(full);
  await expect(page.getByTestId("details")).toBeVisible();
  await expect(page.getByTestId("text-active-community")).toContainText("Villas");
  await expect(page).toHaveURL(full);
  await page.getByTestId("text-active-community").click();
  await page.getByTestId("button-community-next").click();
  await expect(page).toHaveURL("/app/synchub");
});
test("a refresh keeps a half-written work order until it is discarded", async ({ page }) => {
  await creation(page);
  const t = by(page);
  await page.addInitScript(() => localStorage.setItem("vrtsync_community_u1", "villas"));
  await go(page, "?new=service_request");
  await t("order-title").fill("Loose paver");
  await page.reload();
  await expect(t("create-restored")).toBeVisible();
  await expect(t("order-title")).toHaveValue("Loose paver");
  await t("close-create").click();
  await t("discard").click();
  await go(page, "?new=service_request");
  await expect(t("order-title")).toHaveValue("");
});
for (const width of [800, 390])
  test(`panel fits at ${width}px with details below photos`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await setupOrder(page);
    await go(page, "?filter=open&item=i1052");
    const panel = page.getByTestId("item-panel");
    await expect(panel).toHaveCSS("width", width + "px");
    await expect(page.getByTestId("details")).toBeVisible();
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    expect((await page.getByTestId("details").boundingBox())!.y).toBeGreaterThan(
      (await page.getByTestId("photos").boundingBox())!.y,
    );
    if (process.env.HUB_SHOTS) {
      await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      await page.screenshot({ path: `/tmp/order-${width}.jpg` });
    }
    await page.getByTestId("close-item").click();
    await expect(panel).toHaveCount(0);
  });

test('full-page return restores search and scroll, backdrop closes the drawer', async ({page}) => {
  const many = Array.from({length:40}, (_,n)=>item(2000+n));
  await start(page,{role:'property_manager', items:many});
  await page.route('**/api/synchub/items/i2038',route=>route.fulfill({json:{...many[38],location:{},createdBy:{name:'Sam'},actions:[],photos:[]}}));
  await go(page,'?filter=open&q=Item');
  await row(page,2038).click();
  const scroll=()=>page.locator('#page-content').evaluate(el=>el.scrollTop);
  const top=await scroll();expect(top).toBeGreaterThan(100);
  await page.getByTestId('open-full').click();
  await expect(page).toHaveURL('/app/synchub/items/i2038');
  await page.getByTestId('close-item').click();
  await expect(page.getByTestId('input-synchub-search')).toHaveValue('Item');
  await expect.poll(scroll).toBe(top);
  await row(page,2038).click();
  await page.getByTestId('item-shade').click({position:{x:8,y:10}});
  await expect(row(page,2038)).toBeFocused();
});

test('failed upload saves no batch, unread conflict shows the API wording', async ({page})=>{
  const state=await setupOrder(page);
  const message="There's nothing to mark unread yet.";
  await page.route('**/api/synchub/items/*/unread',route=>route.fulfill({status:409,json:{error:message}}));
  await page.route('**/put/2',route=>route.fulfill({status:500}));
  await page.goto(full);
  await page.getByTestId('photo-input').setInputFiles(['a','b'].map(name=>({name:name+'.png',mimeType:'image/png',buffer:Buffer.from('sample')})));
  await expect(page.getByTestId('photos')).toContainText("A photo didn't upload. Nothing was saved. Try again.");
  expect(state.posts).toHaveLength(0);
  await page.getByTestId('item-menu').click();await page.getByTestId('mark-unread').click();
  await expect(page.getByText(message)).toBeVisible();
});

test('Where falls back to coordinates without a token, or text alone without a pin',async({page})=>{
  await setupOrder(page);
  await page.goto(full);
  const where=page.getByTestId('where');
  await expect(where).toContainText('39.7, -104.9');
  await expect(page.getByTestId('open-map')).toHaveCount(0);
  await page.unrouteAll();
  await setupOrder(page,'property_manager',{location:{lat:null,lng:null,text:'North gate'}});
  await page.reload();await expect(where).toContainText('North gate');await expect(where).not.toContainText('39.7');
});

// Part C: the same portal and list fixture, with the creation endpoints enabled.
const by = (page: Page) => (id: string) => page.getByTestId(id);
async function creation(page: Page, role: Role = "property_manager") {
  const items: Item[] = [];
  await start(page, { role, items });
  const state = { bodies: [] as any[], fail: 0, uploads: 0, routes: 0, created: null as any };
  const options = (cat: string) =>
    ["High Plains", "West"].map((name, n) => ({
      companyId: "c" + n,
      name,
      holdsCategory: cat === "tree" || (cat === "irrigation" && !n),
      extraContractorReason: cat === "tree" ? ["East side", "West side"][n] : null,
    }));
  const old = {
    ...item(1052),
    ...ended("closed", "Closed", ""),
    communityId: "villas",
    communityName: "Villas",
    category: "irrigation",
    location: { lat: null, lng: null, text: "North garden" },
    title: "Fix sprinkler",
    photos: [],
    createdBy: { name: "Sam" },
    actions: [{ key: "follow_up", label: "Start a follow-up", style: "secondary" }],
  };
  await page.route("**/api/synchub/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url());
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (url.pathname.endsWith("/route-options")) {
      state.routes++;
      return json({ options: options(url.searchParams.get("category")!) });
    }
    if (url.pathname.endsWith("/items")) {
      if (req.method() === "GET")
        return json({
          ...answer({ items, role }, url.searchParams),
          community: { id: "villas", name: "Villas", approvalLimitCents: 50000 },
          viewer: { canCreate: !["contractor", "hoa_member"].includes(role) },
        });
      const d = req.postDataJSON();
      state.bodies.push(d);
      if (state.fail === 400) {
        state.fail = 0;
        return json({ error: "Pick one.", options: options("tree") }, 400);
      }
      if (state.fail) {
        state.fail = 0;
        return json({ error: "Please retry later" }, 500);
      }
      const contractor = options(d.category).find((o) => o.companyId === d.routeTo) ?? options("irrigation")[0];
      const order = {
        ...item(1057),
        ...d,
        communityId: "villas",
        communityName: "Villas",
        contractor,
        location: { ...d.location, text: d.locationText },
        actions: [],
        createdBy: { name: "Sam" },
        photos: [],
        followUpOf: d.followUpOfItemId ? { number: 1052, id: "i1052" } : null,
        ...(d.priceCents
          ? {
              status: { key: "price_sent", label: "Price sent", tone: "teal" },
              price: { cents: d.priceCents, limitCents: 50000, overLimit: true },
            }
          : {}),
      };
      items.unshift(order);
      state.created = order;
      return json(order, 201);
    }
    if (url.pathname.endsWith("/history"))
      return json({
        events:
          state.created && url.pathname.includes("i1052")
            ? [{ at: ago(0), text: "Sam started follow-up #1057", group: "step", tone: "k" }]
            : [],
      });
    if (url.pathname.endsWith("/i1052")) return json(old);
    if (url.pathname.endsWith("/i1057")) return json(state.created);
    return route.fallback();
  });
  await page.route("**/api/objects/upload", (r) =>
    r.fulfill({ json: { uploadURL: new URL("/put/" + ++state.uploads, r.request().url()).href } }),
  );
  await page.route("**/put/*", async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    await r.fulfill({ status: 200 });
  });
  return state;
}
async function fillOrder(page: Page) {
  const t = by(page);
  // Phone browsers get the form in three steps.
  const next = async () => { if (await t("create-next").isVisible()) await t("create-next").click(); };
  await t("category-irrigation").check();
  await expect(t("route-preview")).toBeVisible();
  await next();
  await t("order-title").fill("Fix the sprinkler");
  await next();
  await t("order-spot").fill("North garden");
}
async function captureOrder(page: Page, name: string) {
  if (process.env.HUB_SHOTS) {
    await page
      .getByTestId("create-panel")
      .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await page.screenshot({ path: `/tmp/l2c-${name}.jpg` });
  }
}
for (const role of ["property_manager", "hoa_admin", "contractor_manager"] as Role[])
  test("create menu and band " + role, async ({ page }) => {
    await creation(page, role);
    const t = by(page);
    await go(page);
    await expect(t("new-order-band")).toHaveCount(0);
    await expect(t("new-order-empty")).toBeVisible();
    await t("button-plus").click();
    const labels = await page.locator('[data-testid^="link-plus-"] b').allTextContents();
    expect(labels.map((s) => s.trim())).toEqual([
      "Service Request",
      "Extra Work",
    ]);
    await t("link-plus-extra-work").click();
    await expect(t("kind-extra_work")).toBeChecked();
    await t("cancel-create").click();
    await t("new-order-empty").click();
    await expect(t(role === "contractor_manager" ? "kind-extra_work" : "kind-service_request")).toBeChecked();
  });
for (const role of ["hoa_member", "contractor"] as Role[])
  test("create denied " + role, async ({ page }) => {
    await creation(page, role);
    await go(page, "?new=extra_work");
    await expect(page.getByText("You can't send work orders here")).toBeVisible();
    await expect(page).toHaveURL("/app/synchub");
    for (const id of ["new-order-band", "new-order-empty", "button-plus", "create-panel"])
      await expect(page.getByTestId(id)).toHaveCount(0);
  });
test("create validation, keyboard, routing choices and discard", async ({ page }) => {
  const state = await creation(page);
  const t = by(page);
  await go(page, "?new=service_request");
  await expect(t("order-title")).toBeEnabled();
  await captureOrder(page, "empty");
  await t("send-order").click();
  const box = t("missing-fields");
  for (const label of ["Category", "Title", "Where"]) await expect(box).toContainText(label);
  await expect(box).toBeFocused();
  await captureOrder(page, "missing");
  await t("kind-service_request").focus();
  await page.keyboard.press("ArrowRight");
  await expect(t("kind-extra_work")).toBeChecked();
  await fillOrder(page);
  await expect(t("route-preview")).toContainText("Goes to High Plains");
  await t("category-snow").check();
  await expect(t("route-preview")).toContainText("It waits for you to choose a contractor");
  await t("category-tree").check();
  await expect(t("route-preview")).toContainText("East side");
  await t("send-order").click();
  await expect(box).toContainText("Contractor");
  expect(state.bodies).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(t("keep-editing")).toBeVisible();
  await captureOrder(page, "discard");
  await t("keep-editing").click();
  await expect(t("order-title")).toHaveValue("Fix the sprinkler");
  await t("cancel-create").click();
  await t("discard").click();
  await expect(t("create-panel")).toHaveCount(0);
});
test("create HOA changes automatic route and sends safety and completion choice", async ({ page }) => {
  const state = await creation(page, "hoa_admin");
  const t = by(page);
  await go(page, "?new=service_request");
  await fillOrder(page);
  await t("change-route").click();
  await t("route-c1").click();
  await expect(t("route-preview")).toContainText("The Property Manager will be told.");
  await expect(t("require-completion")).toBeChecked();
  await t("require-completion").uncheck();
  await t("order-safety").check();
  await t("send-order").click();
  await expect(t("order-sent")).toBeVisible();
  expect(state.bodies[0]).toMatchObject({ routeTo: "c1", safety: true, requireCompletionPhoto: false });
  await t("open-created").click();
  await expect(t("details")).toContainText("West");
});
test("create price and PDF, account manager skips routing and sends for approval", async ({ page }) => {
  const state = await creation(page, "contractor_manager");
  const t = by(page);
  await go(page, "?new=extra_work");
  await fillOrder(page);
  await expect(t("order-safety")).toHaveCount(0);
  await t("order-price").fill("480");
  await expect(t("route-preview")).toContainText("The Property Manager approves");
  await t("order-price").fill("1,260");
  await t("order-price").blur();
  await expect(t("order-price")).toHaveValue("$1,260.00");
  await expect(t("route-preview")).toContainText("the HOA Admin approves");
  await t("order-pdf").setInputFiles({
    name: "quote.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF"),
  });
  await t("remove-pdf").scrollIntoViewIfNeeded();
  await captureOrder(page, "price");
  await t("send-order").click();
  await expect(t("order-sent")).toContainText("Price sent");
  expect(state.routes).toBe(0);
  expect(state.bodies[0].priceCents).toBe(126000);
  expect(state.bodies[0].quotePdf.fileName).toBe("quote.pdf");
  await t("send-another").click();
  await expect(t("kind-extra_work")).toBeChecked();
  await expect(t("order-title")).toHaveValue("");
});
test("create staff chooses a property before editing", async ({ page }) => {
  await creation(page, "admin");
  const t = by(page);
  await go(page);
  await t("button-plus").click();
  await t("link-plus-work-order").click();
  await expect(t("order-title")).toBeDisabled();
  await t("create-property").selectOption("villas");
  await expect(t("order-title")).toBeEnabled();
  await expect(t("text-active-community")).toContainText("Villas");
});
test("create uploads once and retries same key, opens new row", async ({ page }) => {
  const state = await creation(page);
  state.fail = 500;
  const t = by(page);
  await go(page, "?new=service_request");
  await fillOrder(page);
  await t("order-photos").setInputFiles(
    ["a", "b"].map((name) => ({ name: name + ".png", mimeType: "image/png", buffer: Buffer.from("image") })),
  );
  await t("send-order").click();
  await expect(page.getByText("Uploading photos 1 of 2…")).toBeVisible();
  await expect(t("order-title")).toBeDisabled();
  await expect(t("send-error")).toContainText("Please retry later");
  await expect(t("send-order")).toHaveText("Try again");
  await t("send-order").click();
  await expect(t("order-sent")).toContainText("#1057 is in");
  await captureOrder(page, "sent");
  expect(state.uploads).toBe(2);
  expect(state.bodies[1]).toEqual(state.bodies[0]);
  expect(state.bodies[0].clientKey).toBeTruthy();
  await expect(t("list-items").getByTestId("row-item-1057")).toHaveCount(1);
  await t("open-created").click();
  await expect(t("item-title")).toContainText("Fix the sprinkler");
});
test("create route conflict requires new selection", async ({ page }) => {
  const state = await creation(page);
  state.fail = 400;
  const t = by(page);
  await go(page, "?new=service_request");
  await fillOrder(page);
  await t("send-order").click();
  await expect(t("missing-fields")).toContainText("Contractor");
  await t("route-c1").click();
  await t("send-order").click();
  await expect(t("order-sent")).toBeVisible();
  expect(state.bodies[1].routeTo).toBe("c1");
});
test("create follow-up prefill, linked details and history", async ({ page }) => {
  const state = await creation(page);
  const t = by(page);
  await page.goto(full);
  await t("action-follow_up").click();
  await expect(t("order-title")).toHaveValue("Follow-up: Fix sprinkler");
  await expect(t("order-spot")).toHaveValue("North garden");
  await expect(t("order-description")).toHaveValue("");
  await expect(t("category-irrigation")).toBeChecked();
  await expect(t("route-preview")).toContainText("High Plains");
  await t("send-order").click();
  await t("open-created").click();
  expect(state.bodies[0].followUpOfItemId).toBe("i1052");
  await expect(t("follow-up-link")).toHaveText("#1052");
  await t("follow-up-link").click();
  await expect(t("history")).toContainText("started follow-up #1057");
});

test("create map uses property bounds and sends the moved pin without spot text", async ({ page }) => {
  const state = await creation(page);
  const t = by(page);
  await page.route("**/app-config/map", (r) => r.fulfill({ json: { mapboxToken: "test-map" } }));
  await page.route("**/api/communities/villas/bounds", (r) =>
    r.fulfill({
      json: {
        bounds: [
          [40.09, -105.21],
          [40.11, -105.19],
        ],
      },
    }),
  );
  await page.route("https://api.mapbox.com/**", (r) =>
    r.fulfill({
      contentType: "image/png",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: readFileSync(path.join(root, "public/portal/brand/topo-teal.png")),
    }),
  );
  await go(page, "?new=service_request");
  await t("category-irrigation").check();
  await t("order-title").fill("Leak");
  await t("pin-canvas").click();
  await expect(t("pin-marker")).toBeVisible();
  await t("remove-pin").click();
  await expect(t("pin-marker")).toHaveCount(0);
  await t("pin-canvas").click();
  const box = (await t("pin-marker").boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 55, box.y + 12, { steps: 6 });
  await page.mouse.up();
  await t("send-order").click();
  await expect(t("order-sent")).toBeVisible();
  expect(state.bodies[0].location.lat).toBeCloseTo(40.1, 2);
  expect(state.bodies[0].location.lng).toBeGreaterThan(-105.2);
});
for (const width of [800, 390])
  test("create panel fits " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await creation(page);
    await go(page, "?new=service_request");
    await fillOrder(page);
    const panel = page.getByTestId("create-panel");
    await expect(panel).toHaveCSS("width", width + "px");
    expect(await panel.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
    await captureOrder(page, "width-" + width);
    await page.getByTestId("close-create").click();
    await expect(page.getByTestId("discard")).toBeVisible();
  });

// Action windows use the portal's real shell, action registry, queries and uploads.
const quote = { name: "quote.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") };
const image = { name: "site.png", mimeType: "image/png", buffer: Buffer.from("site") };
const priceFor = (cents: number) => ({
  round: 1,
  sentAt: ago(1),
  limitCents: 50000,
  cents,
  overLimit: cents > 50000,
  quotePdf: { fileId: "file1", name: "Quote" },
});
async function windowFixture(
  page: Page,
  key: string,
  role: Role = "property_manager",
  fields: any = {},
  crewOn = true,
) {
  const menu = ["not_ours", "cancel", "reroute", "handled_outside"].includes(key);
  const fieldsForOrder: any = {
    category: "irrigation",
    contractor: { companyId: "hp", name: "High Plains" },
    price: priceFor(48000),
    actions: key ? [{ key, label: key.replaceAll("_", " "), style: menu ? "menu" : "primary" }] : [],
    ...fields,
  };
  const state = await setupOrder(page, role, fieldsForOrder);
  const t = by(page);
  const s = { posts: [] as any[], failure: 0, empty: false, pending: 0, read: false, changes: {} as any };
  await page.route("**/api/synchub/communities/*/route-options?*", (r) =>
    r.fulfill({
      json: {
        options: s.empty
          ? []
          : [
              { companyId: "hp", name: "High Plains", holdsCategory: true },
              { companyId: "west", name: "West", holdsCategory: true, extraContractorReason: "West side" },
            ],
      },
    }),
  );
  await page.route("**/api/synchub/communities/*/items*", (r) =>
    r.fulfill({
      json: {
        ...answer({ role }, new URL(r.request().url()).searchParams),
        community: { id: "villas", approvalLimitCents: 50000 },
        viewer: { crewFeatures: crewOn },
      },
    }),
  );
  await page.route("**/api/communities/*/crew", (r) =>
    r.fulfill({ json: [{ id: "crew1", displayName: "Supervisor" }] }),
  );
  await page.route("**/api/users?role=*", (r) =>
    r.fulfill({
      json: [
        { id: "h", role: "hoa_admin", hoaCommunityId: "villas", displayName: "Jo", isActive: true },
        { id: "pm", role: "property_manager", displayName: "Sam", isActive: true },
        { id: "other", role: "hoa_admin", hoaCommunityId: "away", displayName: "Elsewhere", isActive: true },
      ],
    }),
  );
  await page.route("**/api/communities/*/members", (r) =>
    r.fulfill({ json: [{ userId: "pm", role: "property_manager" }] }),
  );
  await page.route("**/api/synchub/overrides/pending", (r) => {
    s.pending++;
    return r.fulfill({ json: { overrides: [] } });
  });
  await page.route("**/api/synchub/items/i1052/**", (r) => {
    const req = r.request(),
      path = new URL(req.url()).pathname.split("/").at(-1)!;
    if (path === "messages")
      return r.fulfill({
        json: { messages: [line("old", "What's included: old"), line("new", "What's included: pruning")] },
      });
    if (req.method() !== "POST" || ["read", "unread", "banner-seen"].includes(path)) return r.fallback();
    const body = req.postDataJSON();
    s.posts.push({ path, ...body });
    if (s.failure) {
      const status = s.failure;
      s.failure = 0;
      state.version++;
      return r.fulfill({ status, json: { error: "Not allowed", version: state.version } });
    }
    if (["reroute", "cancel"].includes(path) && !body.confirmAfterAcceptance && !body.confirmAcknowledged)
      return r.fulfill({
        status: 409,
        json: { needsConfirm: true, ...(path === "reroute" ? { alreadyDone: ["Planned for Dec 24"] } : {}) },
      });
    if (path === "not-ours") return r.fulfill({ json: { id: "i1052", status: "needs_routing", version: 3 } });
    Object.assign(fieldsForOrder, { actions: [] }, s.changes);
    return r.fulfill({
      json: {
        ...standard()[0],
        ...fieldsForOrder,
        communityId: "villas",
        communityName: "Villas",
        location: {},
        photos: [],
        createdBy: { name: "Sam" },
        version: ++state.version,
      },
    });
  });
  async function open(panel = false) {
    if (panel) {
      await go(page);
      await row(page, 1052).click();
    } else await page.goto(full);
    if (menu) await t("item-menu").click();
    await t("action-" + key).click();
    await expect(t("action-window")).toBeVisible();
  }
  async function send(label?: string) {
    if (label) s.changes.status = { key: label.toLowerCase().replaceAll(" ", "_"), label, tone: "green" };
    await t("aw-submit").click();
    await expect(t("action-toast")).toBeVisible();
    await expect(t("action-window")).toHaveCount(0);
    if (label) await expect(t("hub-item")).toContainText(label);
  }
  return { s, t, open, send, state };
}
async function shot(page: Page, name: string) {
  if (process.env.HUB_SHOTS) await page.screenshot({ path: `/tmp/aw-${name}.jpg` });
}
test.describe("L2d", () => {
  test("HOA route, focus and cancel without discard", async ({ page }) => {
    const { t, s, open, send } = await windowFixture(page, "route", "hoa_admin", { contractor: null, status: {key:"needs_routing",label:"Needs a contractor"} });
    await open(true);
    await t("aw-note").fill("unsaved");
    await page.keyboard.press("Escape");
    await expect(t("action-route")).toBeFocused();
    await t("action-route").click();
    await expect(t("aw-note")).toHaveValue("");
    await expect(t("action-window")).toContainText("Irrigation is in their contract");
    await t("aw-companyId-hp").check();
    await expect(t("action-window")).toContainText("The Property Manager is told too");
    await shot(page, "route");
    await send("Submitted");
    expect(s.posts[0].companyId).toBe("hp");
  });
  test("no contractors offers outside only", async ({ page }) => {
    const { t, s, open } = await windowFixture(page, "route", "property_manager", {
      contractor: null,
      actions: [
        { key: "route", label: "Route" },
        { key: "handled_outside", style: "menu", label: "Outside" },
      ],
    });
    s.empty = true;
    await open();
    await expect(t("aw-submit")).toHaveText("Handled outside VRTSync");
    await t("aw-submit").click();
    await expect(t("aw-vendor")).toBeVisible();
    expect(s.posts).toHaveLength(0);
  });
  for (const key of ["reroute", "cancel"])
    test(key + " confirms after acceptance", async ({ page }) => {
      const { t, s, open, send } = await windowFixture(page, key,"property_manager",{status:{key:"acknowledged",label:"Acknowledged"}});
      await open();
      if (key === "reroute") {
        await expect(t("aw-companyId-hp")).toHaveCount(0);
        await t("aw-companyId-west").check();
        await t("aw-reason").fill("Changed contract area");
      } else {
        await t("aw-reason-duplicate").check();
        await t("aw-note").fill("Same work");
      }
      await t("aw-submit").click();
      await expect(t("aw-confirm")).toBeVisible();
      if (key === "reroute") await expect(t("action-window")).toContainText("Planned for Dec 24");
      await t("aw-submit").click();
      await expect(t("aw-error")).toBeVisible();
      expect(s.posts).toHaveLength(1);
      await t("aw-confirm").check();
      await send(key === "cancel" ? "Cancelled" : "Submitted");
      expect(s.posts[1][key === "cancel" ? "confirmAcknowledged" : "confirmAfterAcceptance"]).toBe(true);
    });
  test("not ours loses access without refetch", async ({ page }) => {
    const { t, s, open, send, state } = await windowFixture(page, "not_ours", "contractor_manager");
    await open(true);
    await t("aw-reason-other").check();
    await t("aw-note").fill("Not our area");
    const h = state.history;
    await send();
    await expect(t("item-panel")).toHaveCount(0);
    await expect(t("action-toast")).toHaveText("Sent back");
    expect(state.history).toBe(h);
    expect(s.posts[0].path).toBe("not-ours");
    await start(page,{role:"property_manager",items:[item(1052,{status:{key:"needs_routing",label:"Needs a contractor"},...you})]});
    await go(page,"?filter=needs_me");
    await expect(row(page,1052)).toContainText("Needs a contractor");
  });
  test("handled outside validates, uploads once and retries", async ({ page }) => {
    const { t, s, open, send, state } = await windowFixture(page, "handled_outside");
    await open();
    await t("aw-submit").click();
    await expect(t("aw-error")).toContainText(/Reason.*Note.*Who did the work/);
    await t("aw-reason-urgent").check();
    await t("aw-vendor").fill("Shop");
    await t("aw-note").fill("Urgent repair");
    await t("aw-photos").setInputFiles(image);
    await t("aw-pdf").setInputFiles(quote);
    s.failure = 500;
    await t("aw-submit").click();
    await expect(t("aw-submit")).toHaveText("Try again");
    await send("Handled outside VRTSync");
    expect(state.uploads).toBe(2);
    expect(s.posts[0]).toEqual(s.posts[1]);
  });
  test("acknowledge and guard instructions", async ({ page }) => {
    const { t, s, open, send } = await windowFixture(page, "acknowledge", "contractor_manager", {
      type: "service_request",
    });
    await open();
    await expect(t("action-window")).toContainText("Safety issue");
    await page.locator('[data-testid^="date-"]').first().click();
    await t("aw-crewUserId-crew1").check();
    await t("aw-instructions").fill("Cost $480");
    await expect(t("action-window")).toContainText("Leave prices out");
    await t("aw-submit").click();
    expect(s.posts).toHaveLength(0);
    await t("aw-instructions").fill("North gate");
    await send("Scheduled · For Dec 24");
    expect(s.posts[0]).toMatchObject({
      crewUserId: "crew1",
      crewInstructions: "North gate",
      plannedDate: expect.any(String),
    });
  });
  test("acknowledge without crew features links to request card", async ({ page }) => {
    const { t, open } = await windowFixture(
      page,
      "acknowledge",
      "contractor_manager",
      { type: "service_request" },
      false,
    );
    await open();
    await t("add-crew-features").click();
    await expect(t("crew-request")).toBeVisible();
    await t("request-crew").click();
    await expect(t("crew-request")).toContainText("Crew features requested");
  });
  test("assign crew and remove date", async ({ page }) => {
    const { t, s, open, send } = await windowFixture(page, "assign_crew", "contractor_manager");
    await open();
    await t("aw-crewUserId-crew1").check();
    await send();
    expect(s.posts[0].path).toBe("crew");
    const plan = await windowFixture(page, "plan", "contractor_manager", { plannedDate: "2026-12-29" });
    await plan.open();
    await t("date-none").click();
    await t("aw-note").fill("Delayed");
    await plan.send();
    expect(plan.s.posts[0]).toMatchObject({ plannedDate: null, note: "Delayed" });
  });
  for (const change of [false, true])
    test("send price, change=" + change, async ({ page }) => {
      const { t, s, open, send } = await windowFixture(page, "send_price", "contractor_manager", {
        price: change ? priceFor(126000) : null,
      });
      await open();
      await t("aw-price").fill(change ? "1,100" : "1,260");
      await t("aw-included").fill("Labor");
      await t("aw-pdf").setInputFiles(quote);
      await expect(t("action-window")).toContainText("HOA Admin approves");
      if (change) {
        await t("aw-submit").click();
        await expect(t("aw-error")).toContainText("Reason");
        await t("aw-reason").fill("Different materials");
      }
      s.changes.price = { ...priceFor(change ? 110000 : 126000), round: change ? 2 : 1 };
      await send("Price sent");
      expect(s.posts[0]).toMatchObject({
        priceCents: change ? 110000 : 126000,
        included: "Labor",
        quotePdf: { fileName: "quote.pdf" },
      });
    });
  test("PM approve after stale update keeps note", async ({ page }) => {
    const { t, s, open, send } = await windowFixture(page, "approve");
    await open();
    await expect(t("action-window")).toContainText("What's included: pruning");
    await expect(t("aw-quote-link")).toHaveAttribute("href", "/api/synchub/files/file1");
    await t("aw-note").fill("Approved as quoted");
    s.failure = 409;
    await t("aw-submit").click();
    await expect(t("aw-error")).toContainText("Someone else");
    await expect(t("aw-note")).toHaveValue("Approved as quoted");
    await shot(page, "approve");
    await send("Approved");
    expect(s.posts[1]).toMatchObject({ round: 1, version: 3, note: "Approved as quoted" });
  });
  test("screen recommendation only", async ({ page }) => {
    const { t, s, open, send } = await windowFixture(page, "screen", "property_manager", {
      price: priceFor(126000),
    });
    await open();
    await expect(t("action-window")).toContainText("$760 over");
    await expect(t("action-window")).not.toContainText("Decline instead");
    await t("aw-rec-decline").check();
    await t("aw-note").fill("Too expensive");
    await send();
    expect(s.posts[0].rec).toBe("decline");
  });
  for (const screened of [false, true])
    test("HOA decision screened=" + screened, async ({ page }) => {
      const { t, open, send } = await windowFixture(page, "approve", "hoa_admin", {
        price: priceFor(126000),
        screening: screened ? { by: "Sam", rec: "approve", note: "Good price" } : null,
      });
      await open();
      await expect(t("action-window")).toContainText(screened ? "Good price" : "hasn't reviewed this price yet");
      await t("aw-note").fill("Board agreed");
      await send("Approved");
    });
  for (const mode of ["revise", "close"])
    test("decline " + mode, async ({ page }) => {
      const { t, s, open, send } = await windowFixture(page, "decline");
      await open();
      await t("aw-mode-" + mode).check();
      if (mode === "close") await expect(t("aw-submit")).toHaveClass(/red/);
      await t("aw-note").fill("Over budget");
      await send(mode === "close" ? "Declined" : "Submitted");
      expect(s.posts[0]).toMatchObject({ mode, note: "Over budget", round: 1 });
    });
  for (const over of [false, true])
    test("staff override eligible people over=" + over, async ({ page }) => {
      const { t, s, open, send } = await windowFixture(page, "override", "admin", {
        price: priceFor(over ? 126000 : 48000),
      });
      await open();
      await t("aw-submit").click();
      await expect(t("aw-error")).toContainText("Who authorized");
      await t("aw-action-approve").check();
      await t("aw-authorizer").selectOption(over ? "h" : "pm");
      await expect(t("aw-authorizer").locator("option")).toHaveCount(2);
      await t("aw-authorizedVia-phone").check();
      await t("aw-authorizedAt").fill(ago(2).slice(0, 16));
      await t("aw-reason").fill("Confirmed the total by phone with the approver.");
      await t("aw-confirm").check();
      s.changes.override = { state: "pending" };
      await send("Approved");
      await expect(t("hub-item")).toContainText(
        "Staff override · waiting for " + (over ? "HOA Admin" : "Property Manager") + " to confirm",
      );
      expect(s.posts[0].confirm).toBe(true);
    });
});

test.describe("L2d finish and sign-in", () => {
  for (const extra of [true, false])
    test("crew completion extra=" + extra, async ({ page }) => {
      const { s, t, open, send } = await windowFixture(page, extra ? "crew_done" : "complete", "contractor", {
        type: extra ? "extra_work" : "service_request",
        price: undefined,
        requireCompletionPhoto: extra,
      });
      await open();
      expect(s.pending).toBe(0);
      await expect(t("aw-pdf")).toHaveCount(0);
      await expect(t("action-window")).not.toContainText("$");
      await expect(page.locator('[data-testid^="action-"]:not([data-testid="action-window"])')).toHaveCount(1);
      if (extra) {
        await t("aw-submit").click();
        await expect(t("aw-error")).toContainText("Photos");
        await t("aw-photos").setInputFiles(image);
      }
      await t("date-pick").click();
      for (const d of [ago(32), ago(-2)]) {
        await t("aw-date").fill(d.slice(0, 10));
        await t("aw-submit").click();
        await expect(t("aw-error")).toContainText("Completed on");
      }
      expect(s.posts).toHaveLength(0);
      await page.getByText("Yesterday", { exact: true }).click();
      await send(extra ? "Work done" : "Completed");
      expect(s.posts[0].path).toBe(extra ? "crew-done" : "complete");
    });
  for (const done of [true, false])
    test("AM invoice after crew=" + done, async ({ page }) => {
      const { s, t, open, send } = await windowFixture(page, "complete", "contractor_manager", {
        requireCompletionPhoto: true,
        status: { key: done ? "work_done" : "approved", label: done ? "Work done" : "Approved" },
        completion: done ? { on: "2026-12-21", photoCount: 2 } : null,
      });
      await open();
      await t("aw-submit").click();
      await expect(t("aw-error")).toContainText("Final invoice PDF");
      if (done) {
        await expect(t("aw-note")).toHaveCount(0);
        await expect(t("date-pick")).toHaveCount(0);
      } else await t("aw-photos").setInputFiles(image);
      await t("aw-pdf").setInputFiles(quote);
      await send("Completed");
      expect(s.posts[0].invoicePdf.fileName).toBe("quote.pdf");
      expect(!!s.posts[0].completedOn).toBe(!done);
    });
  test("reopen and retry a rejected action", async ({ page }) => {
    const { s, t, open, send } = await windowFixture(page, "reopen");
    await open();
    await t("aw-reason-damage").check();
    await t("aw-note").fill("Fence broken");
    s.failure = 403;
    await t("aw-submit").click();
    await expect(t("aw-error")).toHaveText("Not allowed");
    await send("Reopened");
    expect(s.posts[1].reason).toBe("damage");
  });
  test("old company sees banner but no actions", async ({ page }) => {
    await setupOrder(page, "contractor_manager", {
      actions: [],
      former: { toCompany: "West", removedAt: ago(0) },
      rerouteBanner: { text: "Moved to West", eventId: "move" },
    });
    await page.goto(full);
    await expect(page.getByTestId("banner")).toContainText("Moved to West");
    await page.getByTestId("item-menu").click();
    await expect(page.locator('[data-testid^="action-"]')).toHaveCount(0);
  });
  test("session reminder, dispute before work and next approval", async ({ page }) => {
    const { t } = await windowFixture(page, "", "hoa_admin");
    let takenBack=false;
    await page.route("**/api/synchub/items/i1052",async route=>{
      await route.fulfill({json:{...standard()[0],communityId:"villas",communityName:"Villas",location:{},photos:[],actions:[],createdBy:{name:"Lee"},price:priceFor(126000),version:takenBack?3:2,status:takenBack?{key:"price_sent",label:"Price sent"}:{key:"approved",label:"Approved"}}});
    });
    const posts: any[] = [];
    const overrides = [1, 2].map((n) => ({
      overrideId: "o" + n,
      itemId: "i1052",
      number: 1052,
      title: "Repair " + n,
      community: "Villas",
      action: "approve",
      priceCents: 126000,
      staffName: "Lee",
      authorizedAt: ago(1),
      authorizedVia: "phone",
      reason: "Approved by phone",
      proofFileId: "pdf",
    }));
    await page.route("**/api/synchub/overrides/**", async (r) => {
      if (r.request().method() === "GET") return r.fulfill({ json: { overrides } });
      posts.push(r.request().postDataJSON());
      overrides.shift();
      if(posts.at(-1).answer==="wrong")takenBack=true;
      await r.fulfill({ json: { status: { key: "price_sent" } } });
    });
    await page.goto(full);
    await expect(t("action-window")).toContainText("Repair 1");
    await t("aw-back").click();
    await page.reload();
    await expect(t("hub-item")).toBeVisible();
    await expect(t("action-window")).toHaveCount(0);
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await page.setViewportSize({ width: 390, height: 820 });
    await expect(t("hub-item")).toContainText("Approved");
    await t("answer-wrong").click();
    await t("aw-submit").click();
    await expect(t("aw-error")).toContainText("What's wrong");
    expect(posts).toHaveLength(0);
    await shot(page, "answer");
    await t("answer-note").fill("This was never authorized");
    await t("aw-submit").click();
    await expect(t("action-window")).toContainText("Repair 2");
    await expect(t("hub-item")).toContainText("Price sent");
    await t("answer-confirm").click();
    await t("aw-submit").click();
    await expect(t("action-window")).toHaveCount(0);
    expect(posts.map((x) => x.answer)).toEqual(["wrong", "confirm"]);
  });
  test("notification marks read and opens full detail", async ({ page }) => {
    const { t } = await windowFixture(page, "", "hoa_admin");
    let read = false;
    await page.route("**/api/notifications?limit=20", (r) =>
      r.fulfill({
        json: [{ id: "n1", title: "Work order", body: "New price", hubItemId: "i1052", createdAt: ago(1) }],
      }),
    );
    await page.route("**/api/notifications/n1/read", (r) => {
      read = r.request().method() === "PUT";
      return r.fulfill({ json: {} });
    });
    await go(page);
    await t("button-notifications").click();
    await t("button-notification-n1").click();
    await expect(page).toHaveURL(full);
    await expect(t("hub-item")).toBeVisible();
    expect(read).toBe(true);
  });
});

test('L2d pending check runs again after five minutes without blocking the page',async({page})=>{
  await page.clock.install();
  const {s,t}=await windowFixture(page,'','property_manager');
  await page.goto(full);
  await expect(t('hub-item')).toBeVisible();
  await expect.poll(()=>s.pending).toBeGreaterThan(0);
  const initial=s.pending;
  await page.clock.fastForward(300001);
  await expect.poll(()=>s.pending).toBeGreaterThan(initial);
});

// Part G: conversation lanes, refresh and pending sends.
function line(id: string, body: string, over: Record<string, any> = {}) {
  return {
    kind: "message",
    id,
    body,
    author: { name: "Jordan Lee", tag: "High Plains", initials: "JL", isYou: false },
    at: ago(1),
    mentions: [],
    photos: [],
    canReply: true,
    canEdit: false,
    canDelete: true,
    ...over,
  };
}
async function conversation(page: Page, role: Role = "property_manager", locked = false) {
  const board = role === "hoa_member",
    staff = role === "admin",
    am = role === "contractor_manager";
  const all = [
    { key: "everyone", label: "Everyone", canWrite: !board, unread: 0 },
    { key: "board", label: "Board only", canWrite: !staff, unread: 0 },
    { key: "company:west", label: "Westwind only", canWrite: !staff, unread: 0 },
    { key: "company:hp", label: "High Plains only", canWrite: !staff, unread: 0 },
  ];
  const lanes = all.filter((l, n) => staff || n === 0 || n === (role.startsWith("hoa") ? 1 : am ? 3 : 2));
  const mine = { name: "Morgan Hill", tag: "Westwind", initials: "MH", isYou: true };
  const order = await setupOrder(page, role, {
    locked,
    lanes,
    actions: [],
    contractor: { companyId: "hp", name: "High Plains" },
    ...(locked
      ? {
          status: { key: "completed", label: "Completed" },
          completion: { on: "2026-12-18", at: ago(5), by: "Jordan", photoCount: 1 },
        }
      : {}),
  });
  const threads: Record<string, any[]> = {
    everyone: [
      line("one", "Can we get this cleared before Friday?", { at: ago(2) }),
      { kind: "step", text: "<b>High Plains</b> acknowledged it", at: ago(1.5) },
      line("two", "Yes. We will start at the north gate.", {
        author: mine,
        canEdit: true,
        photos: [{ fileId: "p1" }, { fileId: "p2" }],
      }),
    ],
  };
  const state = {
    fail: false,
    expired: false,
    slow: false,
    crew: true,
    reads: [] as string[],
    posts: [] as any[],
    older: [] as any[][],
    gets: 0,
    order,
    threads,
    lanes,
  };
  const t = by(page);
  await page.route("**/api/synchub/communities/villas/items*", (r) =>
    r.fulfill({
      json: { ...answer({ role }, new URL(r.request().url()).searchParams), viewer: { crewFeatures: state.crew } },
    }),
  );
  await page.route("**/api/synchub/items/i1052/**", async (r) => {
    const req = r.request(),
      url = new URL(req.url()),
      path = url.pathname.split("/").at(-1),
      json = (data: unknown, status = 200) => r.fulfill({ json: data, status });
    if (path === "people")
      return json([
        { userId: "sam", name: "Sam Taylor", tag: "Westwind" },
        { userId: "jo", name: "Jordan Lee", tag: "High Plains" },
      ]);
    if (path === "read") {
      const k = req.postDataJSON().laneKey;
      state.reads.push(k);
      lanes.forEach((l) => {
        if (k === "all" || k === l.key) l.unread = 0;
      });
      return json({ ok: true });
    }
    if (path !== "messages") return r.fallback();
    if (req.method() === "GET") {
      state.gets++;
      const lane = url.searchParams.get("lane")!,
        n = Number(url.searchParams.get("before") || 0);
      return json({
        messages: n ? state.older[n - 1] : threads[lane] || [],
        nextCursor: n < state.older.length ? String(n + 1) : null,
      });
    }
    const b = req.postDataJSON();
    state.posts.push(b);
    if (state.fail) return r.abort();
    if (state.slow) await new Promise((resolve) => setTimeout(resolve, 600));
    const list = (threads[b.lane] ??= []);
    const prior = list.find((m) => m.clientKey === b.clientKey);
    if (prior) return json(prior);
    const replyTo = b.replyToMessageId
      ? { id: "one", authorName: "Jordan Lee", excerpt: "Can we get this cleared before Friday?" }
      : null;
    const m = line("sent" + list.length, b.body, {
      at: ago(0),
      clientKey: b.clientKey,
      crewVisible: b.crewVisible,
      author: mine,
      canEdit: true,
      replyTo,
      mentions: b.mentions.map((userId: string) => ({ userId, name: "Sam Taylor" })),
      photos: b.photos.map((_: unknown, n: number) => ({ fileId: "new" + n })),
    });
    list.push(m);
    return json(m, 201);
  });
  await page.route("**/api/synchub/messages/*", (r) => {
    const m = Object.values(threads)
        .flat()
        .find((m) => m.id === r.request().url().split("/").at(-1)),
      b = r.request().postDataJSON();
    if (state.expired)
      return r.fulfill({ status: 403, json: { error: "Messages can be edited for 10 minutes after sending." } });
    Object.assign(
      m,
      r.request().method() === "PATCH"
        ? { edited: true, body: b.body }
        : {
            deleted: { at: ago(0), by: "Morgan Hill" },
            body: null,
            photos: [],
            original: { body: m.body, reason: b.reason },
          },
    );
    return r.fulfill({ json: m });
  });
  async function open(panel = false) {
    if (panel) {
      await go(page);
      await row(page, 1052).click();
    } else await page.goto(full);
    await expect(t("message-list")).toBeVisible();
    await t("conversation").evaluate((el) => el.scrollIntoView({ block: "center" }));
  }
  return { t, state, open };
}
test.describe("L2e", () => {
  for (const role of ["property_manager", "contractor_manager", "hoa_admin", "admin", "hoa_member"] as Role[])
    test("lane privacy " + role, async ({ page }) => {
      const { t, state, open } = await conversation(page, role);
      await open();
      const lanes = t("conversation").getByRole("tab");
      await expect(lanes).toHaveCount(state.lanes.length);
      for (const l of state.lanes) await expect(t("lane-" + l.key)).toContainText(l.label);
      if (role === "hoa_member") {
        await expect(t("lane-board")).toHaveAttribute("aria-selected", "true");
        await t("lane-everyone").click();
        await expect(t("message-input")).toHaveCount(0);
        await t("go-board").click();
      } else {
        await expect(t("lane-who")).toContainText("Westwind");
        await expect(t("message-list").locator("[data-entry]")).toHaveText([
          /cleared/,
          /acknowledged/,
          /north gate/,
        ]);
        if (role === "admin") await expect(t("conversation")).toContainText("Posting as VRTSync Support.");
        await t("lane-" + state.lanes[1].key).click();
      }
      await expect(t("lane-who")).toHaveClass(/private/);
      await expect(lanes.nth(1).locator("svg")).toBeVisible();
      await expect(t("message-list")).toContainText("No messages");
      await expect(t("message-step")).toHaveCount(0);
      await expect.poll(() => state.reads).toContain(state.lanes[1].key);
      if (role === "admin") {
        await expect(t("conversation")).toContainText("Staff read this lane for support");
        await expect(t("message-input")).toHaveCount(0);
      }
    });
  test("mention, optimistic Enter, reply, quote jump and photo viewer", async ({ page }) => {
    const { t, state, open } = await conversation(page);
    await open(true);
    await shot(page, "conversation");
    await t("message-photo-two-0").click();
    await t("next-photo").click();
    await expect(page.locator(".ib-viewer img")).toHaveAttribute("src", "/api/synchub/files/p2");
    await page.keyboard.press("Escape");
    await expect(t("item-panel")).toBeVisible();
    await t("message-one").hover();
    await t("reply-one").click();
    await expect(t("conversation")).toContainText("Replying to Jordan");
    const box = t("message-input");
    await box.fill("@Sa");
    await expect(t("mention-sam")).toBeVisible();
    await box.press("Enter");
    await expect(box).toHaveValue("@Sam Taylor ");
    await box.press("Shift+Enter");
    await box.pressSequentially("Thanks!");
    state.slow = true;
    await box.press("Enter");
    await expect(t("pending-message")).toContainText("Thanks!");
    await expect(t("message-sent3").locator("mark")).toHaveText("@Sam Taylor");
    expect(state.posts[0]).toMatchObject({
      mentions: ["sam"],
      body: "@Sam Taylor \nThanks!",
      replyToMessageId: "one",
    });
    await t("quote-sent3").click();
    await expect(t("message-one")).toHaveClass(/cv-flash/);
    await expect(t("pending-message")).toHaveCount(0);
  });
  test("unsent photo retry survives lane switch and reuses key and photo", async ({ page }) => {
    const { t, state, open } = await conversation(page);
    await open();
    state.fail = true;
    await t("message-photos").setInputFiles(image);
    await t("message-send").click();
    await expect(t("pending-message")).toContainText("Not sent.");
    await t("lane-company:west").click();
    await expect(t("pending-message")).toHaveCount(0);
    await t("lane-everyone").click();
    state.fail = false;
    await t("pending-message").getByText("Try again").click();
    await expect(t("message-sent3")).toBeVisible();
    expect(state.posts[0]).toEqual(state.posts[1]);
    expect(state.order.uploads).toBe(1);
    expect(state.threads.everyone.length).toBe(4);
    state.fail = true;
    await t("message-input").fill("Remove this");
    await t("message-send").click();
    await t("pending-message").getByText("Delete").click();
    await expect(t("pending-message")).toHaveCount(0);
  });
  test("crew tag guards send and edit; instructions remain read-only", async ({ page }) => {
    const { t, state, open } = await conversation(page, "contractor_manager");
    await open();
    await expect(t("tag-crew")).toHaveCount(0);
    await t("lane-company:hp").click();
    await t("tag-crew").click();
    await t("message-input").fill("$480");
    await expect(t("message-send")).toBeDisabled();
    await expect(t("conversation")).toContainText("Leave prices out");
    await t("message-input").fill("Take the south path");
    await t("message-send").click();
    await expect(t("message-sent0")).toContainText("Crew can see this");
    expect(state.posts[0].crewVisible).toBe(true);
    await t("message-sent0").hover();
    await t("edit-sent0").click();
    await t("edit-body").fill("480 dollars");
    await expect(t("save-edit")).toBeDisabled();
    await setupOrder(page, "contractor", {
      actions: [],
      instructions: [{ author: "From High Plains", at: ago(0), body: state.posts[0].body, photos: [] }],
    });
    await page.reload();
    await expect(t("instructions")).toContainText("Take the south path");
    await expect(t("conversation")).toHaveCount(0);
  });
  test("edit, expiry, delete confirmation and staff only original", async ({ page }) => {
    const { t, state, open } = await conversation(page);
    await open(true);
    const row = t("message-two");
    await row.hover();
    await t("edit-two").click();
    await t("edit-body").press("Escape");
    await expect(t("item-panel")).toBeVisible();
    await row.hover();
    await t("edit-two").click();
    await t("edit-body").fill("New wording");
    await t("edit-body").press("Enter");
    await expect(row).toContainText("edited");
    state.expired = true;
    await row.hover();
    await t("edit-two").click();
    await t("edit-body").fill("Too late");
    await t("save-edit").click();
    await expect(row).toContainText("10 minutes");
    await expect(row).toContainText("New wording");
    state.expired = false;
    await row.hover();
    await t("delete-two").click();
    await expect(t("delete-confirm")).toBeVisible();
    await t("delete-reason").fill("Wrong details");
    await shot(page, "delete");
    await t("delete-confirm").click();
    await expect(row).toContainText("Message deleted by");
    await expect(t("original-two")).toHaveCount(0);
    const staff = await conversation(page, "admin");
    staff.state.threads.everyone = state.threads.everyone;
    await staff.open();
    await t("original-two").click();
    await expect(row).toContainText("Wrong details");
    await expect(row).toContainText("New wording");
  });
  test("locked thread allows replies only, mobile lane tabs fit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { t, open } = await conversation(page, "admin", true);
    await open();
    await expect(t("conversation")).toContainText("Completed Dec 18.");
    await expect(t("delete-two")).toHaveCount(0);
    await expect(t("edit-two")).toHaveCount(0);
    await shot(page, "mobile");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await t("message-one").hover();
    await t("reply-one").click();
    await t("message-input").fill("Thank you");
    await t("message-send").click();
    await expect(t("quote-sent3")).toBeVisible();
  });
  test("jump loads older pages, deleted reply is grey", async ({ page }) => {
    const { state, t, open } = await conversation(page);
    state.older = [[line("old", "Start", { at: ago(4) })], [line("older", "First", { at: ago(5) })]];
    state.threads.everyone.push(
      line("new", "Agree", { replyTo: { id: "older", authorName: "Sam", excerpt: "First" } }),
      line("deleted", "Reply", { replyTo: { id: "missing", deleted: true } }),
    );
    await open();
    await expect(t("message-deleted")).toContainText("Replying to a message that was deleted");
    await t("quote-new").click();
    await expect(t("message-older")).toHaveClass(/cv-flash/);
  });
  test("first unread lane and 15 second polling clear read markers", async ({ page }) => {
    await page.clock.install();
    const { t, state, open } = await conversation(page, "hoa_admin");
    state.lanes[1].unread = 2;
    await open();
    await expect(t("lane-board")).toHaveAttribute("aria-selected", "true");
    state.threads.board = [line("new", "Another person posted")];
    await page.clock.fastForward(15100);
    await expect(t("message-new")).toBeVisible();
    await expect.poll(() => state.reads).toContain("board");
    await expect(t("lane-board")).toHaveText("Board only");
  });
});

test("L2e older messages and new arrivals preserve reading position", async ({ page }) => {
  const { state, t, open } = await conversation(page);
  state.threads.everyone = Array.from({ length: 24 }, (_, n) =>
    line("r" + n, "Conversation line " + n, { at: ago(24 - n) }),
  );
  state.older = [Array.from({ length: 20 }, (_, n) => line("earlier" + n, "Earlier " + n, { at: ago(45 - n) }))];
  await open();
  const list = t("message-list");
  await list.evaluate((el) => (el.scrollTop = 0));
  await t("earlier").scrollIntoViewIfNeeded();
  const offset = () =>
    t("message-r0").evaluate(
      (el) => el.getBoundingClientRect().top - el.parentElement!.getBoundingClientRect().top,
    );
  const before = await offset();
  await t("earlier").click();
  await expect(t("message-earlier1")).toBeAttached();
  await expect.poll(offset).toBeCloseTo(before, 0);
  state.threads.everyone.push(line("fresh", "Posted just now", { at: ago(0) }));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(t("message-fresh")).toBeAttached();
  expect(await offset()).toBeCloseTo(before, 0);
});
test("L2e no crew toggle when off, ten photo cap and reply cleared on lane change", async ({ page }) => {
  const { state, t, open } = await conversation(page, "contractor_manager");
  state.crew = false;
  await open();
  await t("message-one").hover();
  await t("reply-one").click();
  await t("lane-company:hp").click();
  await expect(t("cancel-reply")).toHaveCount(0);
  await expect(t("tag-crew")).toHaveCount(0);
  await t("message-photos").setInputFiles(Array(11).fill(image));
  await expect(t("conversation")).toContainText("Choose up to 10 images");
  await expect(t("message-send")).toBeDisabled();
  await t("message-photos").setInputFiles(Array(10).fill(image));
  await expect(t("remove-attachment-9")).toBeVisible();
  await t("message-send").click();
  await expect(t("message-sent0")).toBeVisible();
  expect(state.posts[0].photos).toHaveLength(10);
  expect(state.posts[0].replyToMessageId).toBeUndefined();
});
test.describe("L2f", () => {
  for (const role of ["property_manager", "hoa_admin", "contractor", "contractor_manager"] as Role[])
    test("limit and request card for " + role, async ({ page }) => {
      const t = (id: string) => page.getByTestId(id);
      let cents = 50000,
        requestedAt: string | null = null;
      await start(page, { role });
      await page.route("**/api/synchub/communities/villas/items*", (r) => {
        const data = answer(
          {
            role,
            items: [
              item(1048, {
                title: "Tree removal",
                status: { key: "price_sent", label: "Price sent", detail: "$1,260", tone: "amber" },
                ...(cents >= 126000 ? you : { waitingOn: { label: "HOA Admin", tone: "grey" } }),
              }),
            ],
          },
          new URL(r.request().url()).searchParams,
        );
        return r.fulfill({
          json: {
            ...data,
            community: { ...data.community, approvalLimitCents: cents },
            viewer: { crewFeatures: role !== "contractor_manager", crewFeaturesRequestedAt: requestedAt },
          },
        });
      });
      await page.route("**/api/synchub/communities/villas/approval-limit", (r) => {
        const b = r.request().postDataJSON();
        expect(b).toEqual({ cents: 250000, reason: "Board approved" });
        cents = b.cents;
        return r.fulfill({ json: { approvalLimitCents: cents } });
      });
      await page.route("**/api/synchub/crew-features/request", (r) => {
        requestedAt = ago(0);
        return r.fulfill({ json: { requestedAt } });
      });
      await go(page, "?filter=open");
      await expect(row(page, 1048)).toBeVisible();
      if (role === "contractor") {
        await expect(t("approval-limit")).toHaveCount(0);
        return;
      }
      await expect(t("approval-limit")).toContainText("$500");
      if (role !== "property_manager") await expect(t("limit-change")).toHaveCount(0);
      if (role === "property_manager") {
        await expect(row(page, 1048)).toContainText("HOA Admin");
        await t("limit-change").click();
        await t("limit-amount").fill("0");
        await expect(t("action-window")).toContainText("every price");
        await t("limit-amount").fill("2,500");
        await t("aw-submit").click();
        await expect(t("aw-error")).toContainText("Say why");
        await t("limit-reason").fill("Board approved");
        await shot(page, "limit");
        await t("aw-submit").click();
        await expect(row(page, 1048)).toContainText("You");
        await expect(t("approval-limit")).toContainText("$2,500");
      }
      if (role === "contractor_manager") {
        await shot(page,"request");
        await t("crew-not-now").click();
        await page.reload();
        await expect(row(page, 1048)).toBeVisible();
        await expect(t("crew-request")).toHaveCount(0);
        await go(page, "?crew=request");
        await t("request-crew").click();
        await expect(t("crew-request")).toContainText("Crew features requested");
        await expect(t("request-crew")).toHaveCount(0);
      }
    });
  test("staff crew switch, failure and confirmation", async ({ page }) => {
    await start(page, { role: "admin" });
    const t = (id: string) => page.getByTestId(id);
    const hp = {
      id: "hp",
      kind: "contractor",
      name: "High Plains",
      isActive: true,
      userCount: 0,
      activeUserCount: 0,
      crewFeatures: false,
      crewFeaturesRequestedAt: ago(1) as string | null,
      crewFeaturesRequestedByName: "Jordan Lee",
    };
    await page.route("**/api/admin/users/overview", (r) =>
      r.fulfill({
        json: {
          companies: [hp, { ...hp, id: "pm", kind: "management_company", name: "Westwind" }],
          users: [],
          organizations: [],
          communities: [],
        },
      }),
    );
    let fail = true;
    await page.route("**/api/admin/companies/hp", (r) => {
      if (fail) {
        fail = false;
        return r.fulfill({ status: 400, json: { error: "Unable to save" } });
      }
      hp.crewFeatures = r.request().postDataJSON().crewFeatures;
      hp.crewFeaturesRequestedAt = null;
      return r.fulfill({ json: hp });
    });
    await page.goto("/app/users?tab=companies");
    await t("tab-companies").click();
    await expect(t("crew-tag-hp")).toHaveText("Crew features requested");
    await t("card-company-hp").click();
    await expect(t("crew-section")).toContainText("Jordan Lee");
    await t("crew-switch").click();
    await expect(t("crew-section")).toContainText("Unable to save");
    await expect(t("crew-switch")).toHaveAttribute("aria-checked", "false");
    await t("crew-switch").click();
    await expect(t("crew-switch")).toHaveAttribute("aria-checked", "true");
    await t("crew-switch").click();
    await expect(t("crew-off")).toBeVisible();
    expect(hp.crewFeatures).toBe(true);
    await shot(page, "switch");
    await t("crew-keep").click();
    await t("crew-switch").click();
    await t("crew-off").click();
    await expect(t("crew-switch")).toHaveAttribute("aria-checked", "false");
    await t("button-close-company-panel").click();
    await t("card-company-pm").click();
    await expect(t("company-panel-details")).toBeVisible();
    await expect(t("crew-section")).toHaveCount(0);
  });
  test("contract overlap responds to unsaved values and survives reload", async ({ page }) => {
    await start(page, { role: "admin" });
    const t = (id: string) => page.getByTestId(id);
    const companies = ["hp", "new"].map((id, i) => ({
      id,
      name: i ? "Summit" : "High Plains",
      kind: "contractor",
      isActive: true,
    }));
    const d = {
      id: "c",
      communityId: "villas",
      contractType: "Winter services",
      contractorCompanyId: "hp",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      isActive: true,
      extraContractorReason: null,
    };
    const shared = [{ otherCompany: "High Plains", category: "snow" }];
    await page.route("**/api/admin/companies?*", (r) => r.fulfill({ json: companies }));
    await page.route("**/api/contracts/c", (r) => r.fulfill({ json: d }));
    await page.route("**/api/contracts/c/shared-categories?*", (r) => {
      const p = new URL(r.request().url()).searchParams;
      return r.fulfill({
        json:
          p.get("companyId") === "new" && p.get("categories") === "snow" && p.get("endDate") === "2026-12-31"
            ? shared
            : [],
      });
    });
    await page.route("**/api/contracts/c/schedule", (r) => {
      if (r.request().method() === "PUT") Object.assign(d, r.request().postDataJSON().contract);
      return r.fulfill({
        json: {
          contracts: [
            {
              ...d,
              title: d.contractType,
              sharedCategories: d.contractorCompanyId === "new" ? shared : [],
              company: companies.find((c) => c.id === d.contractorCompanyId),
              rates: [],
              services: [{ name: "Snow clearing", id: "s", category: "snow", kind: "as_needed", windows: [] }],
            },
          ],
        },
      });
    });
    await page.goto("/app/schedule/contract/c/edit");
    await t("select-contract-company").selectOption("new");
    await expect(t("shared-categories")).toContainText("High Plains");
    await expect(t("button-save")).toBeDisabled();
    await t("extra-contractor-reason").fill("Separate north lot");
    await shot(page, "contract");
    await t("button-save").click();
    await expect.poll(() => d.extraContractorReason).toBe("Separate north lot");
    await page.reload();
    await expect(t("extra-contractor-reason")).toHaveValue("Separate north lot");
    await t("input-contract-end").fill("2026-02-01");
    await expect(t("shared-categories")).toHaveCount(0);
    await t("input-contract-end").fill("2026-12-31");
    await expect(t("extra-contractor-reason")).toHaveValue("Separate north lot");
  });
  test("reports staff only", async ({ page }) => {
    await start(page, { role: "property_manager" });
    await go(page, "/reports");
    await expect(page.getByTestId("reports-forbidden")).toContainText("This page is for VRTSync staff");
    await expect(page.getByTestId("link-nav-synchub-reports")).toHaveCount(0);
  });
  test("reports dates, counts, property, CSV, empty and drilldown", async ({ page }) => {
    const t = (id: string) => page.getByTestId(id);
    await start(page, { role: "admin" });
    let csv = "";
    await page.route("**/api/synchub/reports/**", (r) => {
      const url = new URL(r.request().url()),
        p = url.searchParams;
      const base = { itemId: "a", number: 1201, title: "Remove fallen tree", community: "Villas at The Boulders" },
        person = { name: "Morgan Hall", role: "Property Manager" };
      if (p.has("format")) {
        csv = url.search;
        return r.fulfill({
          headers: { "Content-Disposition": "attachment; filename=report.csv" },
          contentType: "text/csv",
          body: "Title",
        });
      }
      return r.fulfill({
        json: url.pathname.endsWith("overrides")
          ? {
              countsByState: { disputed: 1, pending: 0 },
              rows: [
                {
                  ...base,
                  overrideId: "o",
                  reason: "Recorded after call",
                  action: "Approved",
                  amountCents: 126000,
                  authorizedBy: person,
                  authorizedVia: "Phone",
                  recordedAt: ago(2),
                  staffName: "VRTSync Support",
                  state: "Disputed",
                  stateCode: "disputed",
                  answerNote: "Not authorized",
                  answeredAt: ago(1),
                },
              ],
            }
          : {
              countsByReason: { urgent: 1, other: 0 },
              rows:
                p.get("reason") === "other"
                  ? []
                  : [{ ...base, reason: "Urgent", outsideCompany: "Fir Co", markedBy: person, markedAt: ago(1) }],
            },
      });
    });
    await go(page, "/reports");
    await expect(t("link-nav-synchub-reports")).toHaveAttribute("aria-current", "page");
    await expect(t("link-nav-synchub")).not.toHaveAttribute("aria-current", "page");
    await expect(t("tab-overrides")).toContainText("1 disputed");
    await t("report-range").selectOption("custom");
    await t("report-from").fill("2026-11-01");
    await t("report-to").fill("2026-10-31");
    await expect(t("page-synchub-reports")).toContainText("The start date is after");
    await t("report-to").fill("2026-12-31");
    await t("report-property").selectOption("villas");
    await t("report-chip-other").click();
    await expect(t("report-empty")).toContainText("2026-11-01");
    await expect(t("report-csv")).toBeDisabled();
    await t("report-chip-urgent").click();
    const download = page.waitForEvent("download");
    await t("report-csv").click();
    await download;
    expect(csv).toContain("communityId=villas&reason=urgent&format=csv");
    await t("tab-overrides").click();
    await t("report-chip-disputed").click();
    await page.reload();
    await expect(t("report-row-o")).toContainText("$1,260");
    await expect(t("report-property")).toHaveCount(0);
    await shot(page, "reports");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.locator("#sidebar").evaluate(el => el.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
    expect(await t("report-table").evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
    await shot(page, "reports-mobile");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await t("report-row-o").press("Enter");
    await expect(page).toHaveURL(/items\/a$/);
    await page.goBack();
    await t("tab-outside").click();
    await t("report-row-a").click();
    await expect(page).toHaveURL(/items\/a$/);
  });
});

for (const role of ['admin', 'hoa_admin'] as const) {
  test(`old task notification for ${role} marks read and only staff fetch the task`, async ({page}) => {
    await start(page, { role });
    const calls: string[] = [];
    await page.route('**/api/notifications?*', r => r.fulfill({ json: [{ id: 'old', relatedTaskId: 'task', title: 'Legacy' }] }));
    await page.route('**/api/notifications/old/read', r => {
      calls.push(r.request().method());
      return r.fulfill({ json: {} });
    });
    await page.route('**/api/tasks/task', r => {
      calls.push('task');
      return r.fulfill({ json: { id: 'task', communityId: 'villas' } });
    });
    await page.route('**/web/admin/community/**', r => r.fulfill({ body: 'Staff tasks' }));
    await go(page, '');
    await page.getByTestId('button-notifications').click();
    await page.getByTestId('button-notification-old').click();
    if (role === 'admin') {
      await expect(page).toHaveURL(/\/web\/admin\/community\/villas\/tasks\?task=task$/);
      expect(calls).toEqual(['PUT', 'task']);
    } else {
      await expect(page.locator('.tb-notif-panel')).toContainText('This is from the old task list. New work is in SyncHub.');
      await expect(page.getByTestId('link-old-task-synchub')).toHaveAttribute('href', '/app/synchub');
      expect(calls).toEqual(['PUT']);
    }
  });
}

for (const [layerKey, category] of [
  ["trees", "tree"],
  ["irrigation", "irrigation"],
  ["community", "landscape"],
])
  test("MP4 create from " + layerKey, async ({ page }) => {
    const state = await creation(page, "contractor_manager");
    const t = by(page);
    await page.route("**/map-items", (r) =>
      r.fulfill({
        json: {
          items: [
            { id: "x", name: "Example", layerKey, type: category, subLayerKey: category, lat: 40, lng: -105 },
          ],
          layers: [],
          can: { edit: false },
        },
      }),
    );
    await go(page, "?new=service_request&asset=x");
    await expect(t("linked-asset")).toContainText("Example");
    await expect(t("category-" + category)).toBeChecked();
    await expect(t("order-title")).toHaveValue("");
    await t("order-title").fill("Fix this");
    await t("send-order").click();
    await expect(t("order-sent")).toBeVisible();
    expect(state.bodies[0]).toMatchObject({
      assetId: "x",
      location: { lat: 40, lng: -105 },
      locationText: "Example",
      category,
    });
    await go(page, "?new=service_request&asset=x");
    await t("unlink-asset").click();
    await expect(t("linked-asset")).toHaveCount(0);
    await expect(t("order-spot")).toHaveValue("");
    await go(page, "?new=service_request&asset=wrong");
    await expect(t("create-panel")).toContainText("That map item couldn't be found.");
    await expect(t("order-spot")).toHaveValue("");
  });

test("MP4 switching community clears the linked spot", async ({ page }) => {
  await creation(page);
  const t = by(page);
  await page.addInitScript(() => localStorage.setItem("vrtsync_community_u1", "villas"));
  await page.route("**/api/communities", (r) =>
    r.fulfill({
      json: [
        { id: "villas", name: "Villas" },
        { id: "next", name: "Next" },
      ],
    }),
  );
  await page.route("**/map-items", (r) =>
    r.fulfill({
      json: {
        items: [
          {
            id: "x",
            name: "Corner",
            layerKey: "trees",
            type: "tree",
            subLayerKey: "tree",
            lat: 40,
            lng: -105,
          },
        ],
        layers: [],
        can: { edit: false },
      },
    }),
  );
  await go(page, "?new=service_request&asset=x");
  await expect(t("linked-asset")).toBeVisible();
  await t("create-property").selectOption("next");
  await expect(t("linked-asset")).toHaveCount(0);
  await expect(t("order-spot")).toHaveValue("");
  await expect(page).not.toHaveURL(/asset=/);
});
test("MP4 Where links target the item and work order separately", async ({ page }) => {
  await setupOrder(page, "property_manager", { asset: { id: "x", name: "Spruce" } });
  await page.goto(full);
  const t = by(page);
  await expect(t("where-asset")).toHaveAttribute("href", "/app/map?community=villas&item=x");
  await expect(t("open-map")).toHaveAttribute("href", "/app/map?community=villas&wo=i1052");
});

test("MP4 follow-up retains the item when the pin moves", async ({ page }) => {
  const state = await creation(page);
  const t = by(page);
  await page.route("**/api/synchub/items/i1052", async (r) =>
    r.fulfill({
      json: {
        ...item(1052),
        title: "Sprinkler",
        category: "irrigation",
        communityId: "villas",
        asset: { id: "zone", name: "Zone 3" },
        location: { text: "Zone 3", lat: 40, lng: -105 },
        actions: [{ key: "follow_up" }],
      },
    }),
  );
  await page.route("**/map-items", (r) =>
    r.fulfill({
      json: {
        can: { edit: false },
        layers: [],
        items: [
          {
            id: "zone",
            name: "Zone 3",
            layerKey: "irrigation",
            subLayerKey: "zone",
            type: "zone",
            lat: 40,
            lng: -105,
          },
        ],
      },
    }),
  );
  await page.route("**/app-config/map", (r) => r.fulfill({ json: { mapboxToken: "test-map" } }));
  await page.route("https://api.mapbox.com/**", (r) =>
    r.fulfill({
      contentType: "image/png",
      headers: { "Access-Control-Allow-Origin": "*" },
      body: readFileSync(path.join(root, "public/portal/brand/topo-teal.png")),
    }),
  );
  await go(page, "?new=service_request&followUp=i1052");
  await expect(t("linked-asset")).toContainText("Zone 3");
  await expect(t("pin-marker")).toBeVisible();
  await t("pin-canvas").click({ position: { x: 50, y: 50 } });
  await expect(t("route-preview")).toContainText("High Plains");
  await t("send-order").click();
  await expect(t("order-sent")).toBeVisible();
  expect(state.bodies[0]).toMatchObject({ assetId: "zone", followUpOfItemId: "i1052" });
  expect(state.bodies[0].location.lng).not.toBe(-105);
});
