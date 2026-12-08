AdminRouter.register('service-schedules', async function(container) {
  const { apiFetch } = AdminAPI;
  const esc = VRTUtils.esc;

  const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  function formatServiceType(type) {
    if (!type) return 'Service';
    return type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  container.innerHTML = `
    <div class="page-header" style="margin-top:16px">
      <h2 style="font-size:16px">Mowing &amp; Service Days</h2>
    </div>
    <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:24px;max-width:640px;margin-bottom:24px">
      <p style="font-size:14px;color:#374151;line-height:1.6;margin:0 0 16px">
        This has been replaced by the Schedule. Contract services, their windows and completions are set up and tracked there.
      </p>
      <a href="/app/schedule" class="btn btn-primary">Open the Schedule</a>
    </div>
    <div style="margin-top:24px">
      <h3 style="font-size:14px;font-weight:600;color:#374151;margin-bottom:12px">Existing setup (kept for reference)</h3>
      <div class="table-container">
        <table>
          <thead><tr>
            <th>Service Type</th>
            <th>Community</th>
            <th>Day</th>
            <th>Active</th>
          </tr></thead>
          <tbody id="ss-ref-tbody">
            <tr><td colspan="4" class="loading-spinner">Loading...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  const tbody = document.getElementById('ss-ref-tbody');
  if (!tbody) return;

  try {
    const communities = await apiFetch('/api/communities');
    const list = Array.isArray(communities) ? communities : [];
    const perCommunity = await Promise.all(
      list.map(async c => {
        try {
          const rows = await apiFetch(`/api/communities/${encodeURIComponent(c.id)}/service-schedules`);
          return (Array.isArray(rows) ? rows : []).map(s => ({ ...s, communityName: c.name }));
        } catch {
          return [];
        }
      }),
    );
    const allSchedules = perCommunity.flat();

    if (allSchedules.length === 0) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty-state">No existing service schedules</td></tr>';
      return;
    }

    tbody.innerHTML = allSchedules.map(s => `
      <tr>
        <td><strong>${esc(formatServiceType(s.serviceType))}</strong></td>
        <td>${esc(s.communityName || s.communityId.substring(0, 8))}</td>
        <td>${esc(DAY_NAMES[s.dayOfWeek] || 'Day ' + s.dayOfWeek)}</td>
        <td>${s.isActive ? 'Yes' : 'No'}</td>
      </tr>
    `).join('');
  } catch {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-state">Failed to load existing setup</td></tr>';
  }
});
