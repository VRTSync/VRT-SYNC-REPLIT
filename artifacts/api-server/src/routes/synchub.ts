import type { Express, Request } from "express";
import { z, ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as storage from "../synchub/storage";
import { SyncHubError } from "../synchub/errors";
import { route } from "./handler";

function hubRoute(fn: (req: Request, actor: policy.Actor) => Promise<unknown>, status = 200) {
  return route(async (req, res) => {
    try {
      const result = await fn(req, policy.actorFrom(req));
      res.status(status).json(result);
    } catch (e) {
      if (e instanceof SyncHubError) return void res.status(e.status).json({ error: e.message, ...e.extra });
      if (e instanceof ZodError)
        return void res.status(400).json({ error: "Invalid input", details: e.flatten() });
      throw e;
    }
  });
}
export function registerSyncHubRoutes(app: Express) {
  app.get(
    "/api/synchub/communities/:communityId/items",
    requireAuth,
    hubRoute((req, a) => storage.listItems(a, String(req.params.communityId), req.query)),
  );
  app.get(
    "/api/synchub/items/:id",
    requireAuth,
    hubRoute((req, a) => storage.getItem(a, String(req.params.id))),
  );
  app.get(
    "/api/synchub/items/:id/history",
    requireAuth,
    hubRoute((req, a) => storage.getHistory(a, String(req.params.id))),
  );
  app.post(
    "/api/synchub/items/:id/read",
    requireAuth,
    hubRoute((req, a) =>
      storage.markRead(a, String(req.params.id), z.string().min(1).max(60).parse(req.body?.laneKey)),
    ),
  );
  app.post(
    "/api/synchub/items/:id/banner-seen",
    requireAuth,
    hubRoute((req, a) =>
      storage.markBannerSeen(a, String(req.params.id), z.string().min(1).parse(req.body?.eventId)),
    ),
  );

  app.get(
    "/api/synchub/communities/:communityId/route-options",
    requireAuth,
    hubRoute((r, a) => storage.routeOptions(a, String(r.params.communityId), r.query.category)),
  );
  app.get(
    "/api/synchub/overrides/pending",
    requireAuth,
    hubRoute((_, a) => storage.pendingOverrides(a)),
  );
  app.post(
    "/api/synchub/communities/:communityId/items",
    requireAuth,
    hubRoute((r, a) => storage.createItem(a, String(r.params.communityId), r.body), 201),
  );
  app.post(
    "/api/synchub/overrides/:overrideId/answer",
    requireAuth,
    hubRoute((r, a) => storage.answerOverride(a, String(r.params.overrideId), r.body)),
  );
  app.post(
    "/api/synchub/items/:id/route",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "route", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/reroute",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "reroute", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/not-ours",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "not_ours", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/handled-outside",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "handled_outside", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/acknowledge",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "acknowledge", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/plan",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "plan", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/crew",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "assign_crew", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/price",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "send_price", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/screen",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "screen", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/approve",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "approve", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/decline",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "decline", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/override",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "override", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/crew-done",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "crew_done", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/complete",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "complete", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/reopen",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "reopen", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/cancel",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "cancel", r.body)),
  );
  app.post(
    "/api/synchub/items/:id/photos",
    requireAuth,
    hubRoute((r, a) => storage.changeItem(a, String(r.params.id), "add_item_photos", r.body)),
  );
}
