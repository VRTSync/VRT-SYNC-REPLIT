AdminRouter.register('schedules', async function(container) {
  const { apiFetch } = AdminAPI;
  const esc = VRTUtils.esc;

  const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function formatFrequency(schedule) {
    if (schedule.frequency === 'weekly' && schedule.daysOfWeek) {
      const days = schedule.daysOfWeek.split(',').map(d => DAY_NAMES[parseInt(d, 10)] || d).join(', ');
      return `Weekly (${days})`;
    }
    if (schedule.frequency === 'monthly' && schedule.dayOfMonth) {
      return `Monthly (Day ${schedule.dayOfMonth})`;
    }
    return schedule.frequency ? schedule.frequency.charAt(0).toUpperCase() + schedule.frequency.slice(1) : '—';
  }

  container.innerHTML = `
    <div class="page-header" style="margin-top:16px">
      <h2 style="font-size:16px">Task Auto-Generate</h2>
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
            <th>Template</th>
            <th>Community</th>
            <th>Frequency</th>
            <th>Active</th>
          </tr></thead>
          <tbody id="schedules-ref-tbody">
            <tr><td colspan="4" class="loading-spinner">Loading...</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  `;

  let schedules = [];
  let templates = [];
  let communities = [];

  try {
    [schedules, templates, communities] = await Promise.all([
      apiFetch('/api/task-schedules'),
      apiFetch('/api/task-templates'),
      apiFetch('/api/communities'),
    ]);
  } catch {
    const tbody = document.getElementById('schedules-ref-tbody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="empty-state">Failed to load existing setup</td></tr>';
    return;
  }

  const templateMap = {};
  (templates || []).forEach(t => { templateMap[t.id] = t; });
  const communityMap = {};
  (communities || []).forEach(c => { communityMap[c.id] = c; });

  const tbody = document.getElementById('schedules-ref-tbody');
  if (!tbody) return;

  if (!Array.isArray(schedules) || schedules.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" class="empty-state">No existing task schedules</td></tr>';
    return;
  }

  tbody.innerHTML = schedules.map(s => {
    const tmpl = templateMap[s.templateId];
    const comm = communityMap[s.communityId];
    return `
      <tr>
        <td><strong>${esc(tmpl?.name || s.templateId.substring(0, 8))}</strong></td>
        <td>${esc(comm?.name || s.communityId.substring(0, 8))}</td>
        <td>${esc(formatFrequency(s))}</td>
        <td>${s.isEnabled ? 'Yes' : 'No'}</td>
      </tr>
    `;
  }).join('');
});
