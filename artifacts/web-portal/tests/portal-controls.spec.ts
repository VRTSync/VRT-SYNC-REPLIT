import { test, expect, type Page } from '@playwright/test';

// Real scripts and the real login response CSP; fixture APIs do not require
// production data or mutate an installed catalogue.
async function harness(page: Page, portal = false) {
  await page.goto('/web/login');
  await page.evaluate(() => {
    document.body.innerHTML = '<main id="page-content"></main>';
    const w = window as any;
    w.calls = [];
    w.pages = {};
    w.AdminRouter = w.PortalRouter = {
      register: (name: string, fn: unknown) => { w.pages[name] = fn; },
      navigate: (...args: unknown[]) => w.calls.push(['navigate', ...args]),
      refresh: () => w.calls.push(['refresh']),
    };
    w.AdminState = { getCommunities: () => [{ id: 'c1', name: 'North & South' }] };
    w.PortalState = { getCommunityContext: () => ({
      role: 'hoa_admin', activeCommunity: { id: 'c1', name: 'North & South' },
    }) };
    w.AdminAPI = {
      showToast: () => {},
      apiFetch: async (url: string, options: any) => {
        w.calls.push(['api', url, options]);
        if (url.startsWith('/api/users')) return [{ id: 'u1', displayName: 'Crew & Co' }];
        if (url.startsWith('/api/asset-types')) {
          if (options?.method === 'PATCH') return { isActive: true };
          if (options?.method === 'DELETE') return {};
          return [{ key: 'test_type', label: 'Test Type', layerKey: 'snow', subLayerKey: 'test', isActive: true }];
        }
        if (url.startsWith('/api/invoices')) return [{
          id: 'i1', communityId: 'c1', contractor: 'Crew', completionDate: '2026-11-01', serviceType: 'Mowing', cost: 50,
        }];
        return [];
      },
    };
    w.PortalAPI = { apiFetch: async () => { throw new Error('Fixture retry'); } };
  });
  await page.addScriptTag({ url: '/common-static/utils.js' });
  if (portal) await page.addScriptTag({ url: '/portal-static/portal-modules.js' });
}

test('login reset panel opens, closes, and ignores clicks inside the panel', async ({ page }) => {
  await page.goto('/web/login');
  await page.locator('#fpOpen').click();
  await expect(page.locator('#fpBackdrop')).toBeVisible();
  await page.locator('#fpModal h3').click();
  await expect(page.locator('#fpBackdrop')).toBeVisible();
  await page.locator('#fpClose').click();
  await expect(page.locator('#fpBackdrop')).toBeHidden();
  await page.locator('#fpOpen').click();
  await page.locator('#fpBackdrop').click({ position: { x: 5, y: 5 } });
  await expect(page.locator('#fpBackdrop')).toBeHidden();
  await page.locator('#fpOpen').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#fpBackdrop')).toBeHidden();
});

test('admin invoice and contract helpers initialize before populated filters render', async ({ page }) => {
  await harness(page);
  for (const route of ['invoices', 'contracts']) {
    await page.addScriptTag({ url: `/admin-static/pages/${route}.js` });
    await page.evaluate(async route => (window as any).pages[route](document.querySelector('main')), route);
    await expect(page.locator('h1')).toHaveText(route === 'invoices' ? 'Invoices' : 'Contracts');
  }
  await page.evaluate(() => (window as any).pages.invoices(document.querySelector('main')));
  await expect(page.locator('#invoices-tbody')).toContainText('Crew');
  await page.locator('#inv-community-filter').selectOption('c1');
  await expect.poll(() => page.evaluate(() => (window as any).calls.at(-1)[1])).toBe('/api/invoices?communityId=c1');
});

test('asset type row actions survive rerenders and retain the deactivation confirmation', async ({ page }) => {
  await harness(page);
  await page.addScriptTag({ url: '/admin-static/pages/asset-types.js' });
  await page.evaluate(() => (window as any).pages['asset-types'](document.querySelector('main')));
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await expect(page.locator('#modal-title')).toHaveText('Edit: test_type');
  await page.locator('#modal-cancel').click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
  expect(await page.evaluate(() => (window as any).calls.filter((c: any) => c[2]?.method === 'DELETE').length)).toBe(0);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Deactivate', exact: true }).click();
  await page.locator('#status-filter').selectOption('all');
  await page.getByRole('button', { name: 'Reactivate', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Deactivate', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).calls.filter((c: any) => c[2]?.method === 'DELETE').length)).toBe(1);
  expect(await page.evaluate(() => (window as any).calls.filter((c: any) => c[2]?.method === 'PATCH').length)).toBe(1);
});

const route = 'invoices';
test(`${route} retry delegates exactly once after repeated renders`, async ({ page }) => {
  await harness(page, true);
  await page.addScriptTag({ url: `/portal-static/pages/${route}.js` });
  await page.evaluate(async route => {
    for (let i = 0; i < 3; i++) await (window as any).pages[route](document.querySelector('main'));
  }, route);
  await page.getByRole('button', { name: 'Retry' }).click();
  expect(await page.evaluate(() => (window as any).calls)).toEqual([['refresh']]);
});

// Exercise each built customer shell and its real menu and topbar scripts.
// Keep tiles, the API and destination pages independent of live accounts.
for (const [role, shell] of Object.entries({
  property_manager: 'pm', hoa_admin: 'hoa', hoa_member: 'hoa', contractor_manager: 'contractor', contractor: 'contractor',
})) {
  test(`Map navigation, quick actions and notifications for ${role}`, async ({ page }) => {
    const errors: string[] = [];
    const reads: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    const account = `/web/${shell}/reports`;
    await page.route(account, r => r.fulfill({ path: `dist/templates/${shell}-shell.html` }));
    await page.route('https://fonts.googleapis.com/**', r => r.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('/leaflet-map.html', r => r.fulfill({ contentType: 'text/html', body: '<body></body>' }));
    await page.route(/\/app(?:[/?]|$)/, r => r.fulfill({ contentType: 'text/html', body: '<main>Destination</main>' }));
    await page.route('**/api/**', r => {
      const path = new URL(r.request().url()).pathname;
      if (path === '/api/drive') return r.fulfill({ json: { folders: [], files: [] } });
      if (path === '/api/auth/me') return r.fulfill({ json: { user: { id: 'u', role } } });
      if (path === '/api/communities') return r.fulfill({ json: [{ id: 'a', name: 'First' }] });
      if (path === '/api/notifications') return r.fulfill({ json: [
        { id: 'old', relatedTaskId: 't', title: 'Old' }, { id: 'hub', relatedTaskId: 't', hubItemId: 'i', title: 'Work' },
      ] });
      if (r.request().method() === 'PUT') reads.push(path);
      return r.fulfill({ json: [] });
    });
    const links = ['dashboard', 'map', ...(role === 'contractor' ? ['my-work'] : ['schedule', 'synchub'])];
    for (const link of links) {
      await page.goto(account);
      await expect(page.getByTestId('link-nav-map')).toHaveAttribute('href', '/app/map?community=a');
      await expect(page.locator('#nav-links a[href*="/tasks"], #nav-links a[href*="/requests"]')).toHaveCount(0);
      if (role === 'contractor') await expect(page.getByTestId('link-nav-schedule')).toHaveCount(0);
      await page.getByTestId('link-nav-' + link).click();
      const dest = link === 'map' ? '/app/map?community=a' : link === 'dashboard' ? '/app' : link === 'schedule' ? '/app/schedule' : '/app/synchub';
      await expect(page).toHaveURL(dest);
    }
    await page.goto(account);
    await expect(page.getByTestId('link-nav-map')).toHaveAttribute('href', '/app/map?community=a');
    if (shell !== 'contractor') {
      await expect(page.getByTestId('link-nav-invoices')).toHaveAttribute('href', '/app/invoices');
      await expect(page.getByTestId('link-nav-documents')).toHaveAttribute('href', '/app/documents');
      await expect(page.getByTestId('link-nav-contacts')).toHaveAttribute('href', '/app/contacts');
      if (role !== 'hoa_member') await expect(page.getByTestId('link-nav-users')).toHaveAttribute('href', '/app/users');
      const tools = ['Reports'];
      for (const tool of tools) {
        await page.getByTestId('link-nav-' + tool.toLowerCase()).click();
        await expect(page.locator('#page-content h1').first()).toHaveText(tool);
      }
    }
    const create = page.getByTestId('button-create');
    if (role === 'hoa_member' || role === 'contractor') await expect(create).toHaveCount(0);
    else {
      await create.click();
      await expect(page.getByTestId('create-service-request')).toHaveAttribute('href', '/app/synchub?new=service_request');
      await expect(page.getByTestId('create-extra-work')).toHaveAttribute('href', '/app/synchub?new=extra_work');
    }
    for (const id of ['old', 'hub']) {
      await page.goto(account);
      await page.getByTestId('button-notifications').click();
      await page.getByTestId('button-notification-' + id).click();
      await expect(page).toHaveURL(id === 'old' ? '/app/synchub' : '/app/synchub/items/i');
    }
    expect(reads).toEqual(['/api/notifications/old/read', '/api/notifications/hub/read']);
    expect(errors).toEqual([]);
  });
}
