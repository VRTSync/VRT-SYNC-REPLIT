import type { Express, Request } from "express";
import { z, ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as storage from "../synchub/storage";
import { SyncHubError } from "../synchub/errors";
import { route } from "./handler";

function hubRoute(fn: (req: Request, actor: policy.Actor) => Promise<unknown>) {
  return route(async (req, res) => {
    try {
      res.json(await fn(req, policy.actorFrom(req)));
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
}
