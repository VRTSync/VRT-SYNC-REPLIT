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

for (const [role, id, old] of [
  ['admin', 'synchub', []],
  ['property_manager', 'synchub', ['tasks']],
  ['hoa_admin', 'synchub', ['tasks', 'requests']],
  ['hoa_member', 'synchub', ['requests']],
  ['contractor_manager', 'synchub', ['tasks']],
  ['contractor', 'my-work', ['my-tasks']],
] as [Role, string, string[]][]) {
  test(`sidebar for ${role}: SyncHub link, old links kept, badge only where something can wait`, async ({ page }) => {
    await start(page, { role, needsYou: { total: 1, communities: [{ id: 'villas', count: 1 }] } });
    await go(page, '?filter=open');
    // Staff start on All properties, and never see counts on the picker either.
    if (role === 'admin') {
      await expect(page.getByTestId('badge-waiting-villas')).toHaveCount(0);
      await page.getByTestId('button-pick-community-villas').click();
    }
    await expect(page.getByTestId('link-nav-' + id)).toHaveAttribute('aria-current', 'page');
    for (const label of old) await expect(page.getByTestId('link-nav-' + label)).toBeVisible();
    await expect(rows(page)).toHaveCount(3);
    const badge = page.getByTestId('badge-nav-synchub');
    if (role === 'admin' || role === 'hoa_member') await expect(badge).toHaveCount(0);
    else await expect(badge).toHaveText('1');
  });
}

test('All properties shows the picker with what waits on each; picking one opens its list', async ({ page }) => {
  await start(page, {
    role: 'property_manager', communities: [{ id: 'villas', name: 'Villas at The Boulders' }, { id: 'college', name: 'College Hills' }],
    needsYou: { total: 2, communities: [{ id: 'villas', count: 2 }] },
  });
  await go(page);
  await expect(page.getByTestId('badge-waiting-villas')).toHaveText('2 waiting on you');
  await expect(page.getByTestId('badge-waiting-college')).toHaveCount(0);
  await page.getByTestId('button-pick-community-villas').click();
  await expect(row(page, 1052)).toBeVisible();
  await expect(page.getByTestId('band-synchub')).toContainText('Villas at The Boulders');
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
  await expect(page.getByTestId('cell-waiting-1044')).toHaveText('—');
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
  await expect(page.getByTestId('text-meta-1052')).toHaveText(/#1052\s*Extra Work\s*Tree\s*· Ridge Ct walkway\s*· 3 photos/);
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

test('no access: contractor wording, and choosing another property opens the picker', async ({ page }) => {
  await start(page, { role: 'contractor_manager', communities: [{ id: 'villas', name: 'Villas' }, { id: 'college', name: 'College Hills' }], onList: () => 403 });
  await go(page);
  await page.getByTestId('button-pick-community-villas').click();
  await expect(page.getByTestId('state-no-access')).toContainText("You're not on this property any more");
  await expect(page.getByTestId('state-no-access')).toContainText("Your company's contract here has ended or you were taken off this property.");
  await expect(page.getByTestId('state-error')).toHaveCount(0);
  await page.getByTestId('button-choose-property').click();
  await expect(page.getByTestId('button-pick-community-college')).toBeVisible();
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
      actions: [{ key: "approve", style: "primary", label: "Approve" }],
      canAddItemPhotos: role === "property_manager",
      version: state.version,
      ...(crew
        ? {
            status: { key: "approved", label: "Approved", tone: "teal" },
            needsMe: { needs: true, reason: "Mark it done" },
            instructions: [{ author: "From High Plains", body: "Check the walkway", at: ago(1), photos: [] }],
          }
        : {
            lanes: [{ key: "everyone", unread: i.unread }],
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
    await expect(page.locator('[data-testid^="action-"]')).toHaveCount(0);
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
test("work orders and Schedule picker wording", async ({ page }) => {
  await start(page, { role: "admin" });
  await go(page);
  await expect(page.locator(".vrt-picker-sub")).toHaveText("Choose a property to see its work orders.");
  await page.goto("/app/schedule");
  await expect(page.locator(".vrt-picker-sub")).toHaveText("Choose a property to see its schedule.");
});

test("property switch from a full item returns to the new list", async ({ page }) => {
  await setupOrder(page, "admin");
  await page.goto(full);
  await expect(page.getByTestId("details")).toBeVisible();
  await page.getByTestId("text-active-community").click();
  await page.getByTestId("button-community-villas").click();
  await expect(page).toHaveURL("/app/synchub");
  await expect(row(page, 1052)).toBeVisible();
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
