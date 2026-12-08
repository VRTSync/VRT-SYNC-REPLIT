AdminRouter.register('imports/contract-tasks', async function(container) {
  container.innerHTML = `
    <div class="page-header" style="margin-top:16px">
      <h2 style="font-size:16px">Import Tasks</h2>
    </div>
    <div style="background:#fff;border:1px solid #e5e7eb;border-radius:10px;padding:24px;max-width:640px">
      <p style="font-size:14px;color:#374151;line-height:1.6;margin:0 0 16px">
        This has been replaced by the Schedule. Contract services, their windows and completions are set up and tracked there.
      </p>
      <a href="/app/schedule" class="btn btn-primary">Open the Schedule</a>
    </div>
  `;
});
