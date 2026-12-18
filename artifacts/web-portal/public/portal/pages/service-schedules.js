PortalRouter.register('service-schedule', async function (container) {
  var ctx = PortalState.getCommunityContext();
  var community = ctx.activeCommunity;
  var M = PortalModules;

  var replacementCard =
    '<div class="portal-module" style="margin-bottom:16px">' +
      '<div class="pm-body" style="padding:18px 20px">' +
        '<p style="font-size:14px;color:var(--gray-700, #374151);line-height:1.6;margin:0 0 12px">' +
          'This has been replaced by the Schedule. Contract services, their windows and completions are set up and tracked there.' +
        '</p>' +
        '<a href="/app/schedule" class="btn btn-primary">Open the Schedule</a>' +
      '</div>' +
    '</div>';

  container.innerHTML = M.pageHeader('Service Schedule', community || null) + replacementCard;
});
