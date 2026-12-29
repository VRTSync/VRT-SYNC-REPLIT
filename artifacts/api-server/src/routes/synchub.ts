import { ObjectStorageService, ObjectNotFoundError } from "../objectStorage";
import type { Express, Request, Response } from "express";
import { z, ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as storage from "../synchub/storage";
import * as reports from "../synchub/reports";
import { SyncHubError } from "../synchub/errors";
import { route } from "./handler";

type Report = Awaited<ReturnType<typeof reports.overrides | typeof reports.handledOutside>>;
function sendReport(res: Response, { csv, fileName, ...json }: Report) {
  res.set("Cache-Control", "private, no-store");
  if (csv === undefined) return json;
  res.type("text/csv").attachment(fileName).send(csv);
  return undefined;
}
function hubRoute(fn: (req: Request, actor: policy.Actor, res: Response) => Promise<unknown>, status?: number) {
  return route(async (req, res) => {
    try {
      const result = await fn(req, policy.actorFrom(req), res);
      if (result === undefined) return;
      res.status(status ?? res.statusCode).json(result);
    } catch (e) {
      if (e instanceof SyncHubError) return void res.status(e.status).json({ error: e.message, ...e.extra });
      if (e instanceof ZodError)
        return void res.status(400).json({ error: "Invalid input", details: e.flatten() });
      throw e;
    }
  });
}
export function registerSyncHubRoutes(app: Express) {
  app.get("/api/synchub/communities/:communityId/map", requireAuth,
    hubRoute((req, a) => storage.mapWork(a, String(req.params.communityId), req.query.year)));
  app.get("/api/assets/:id/work", requireAuth, hubRoute((req, a) => storage.assetWork(a, String(req.params.id))));
  app.get(
    "/api/synchub/communities/:communityId/items",
    requireAuth,
    hubRoute((req, a) => storage.listItems(a, String(req.params.communityId), req.query)),
  );
  app.get(
    "/api/synchub/items",
    requireAuth,
    hubRoute((req, a) => storage.listAllItems(a, req.query)),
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
    hubRoute(async (req, a, res) => {
      const result = await storage.markRead(a, String(req.params.id), z.string().min(1).max(60).parse(req.body?.laneKey));
      if (result === null) return void res.status(204).end();
      return result;
    }),
  );
  app.post(
    "/api/synchub/items/:id/unread",
    requireAuth,
    hubRoute((req, a) => storage.markUnread(a, String(req.params.id))),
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
    "/api/synchub/needs-you",
    requireAuth,
    hubRoute((_, a) => storage.needsYou(a)),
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

  app.patch(
    "/api/synchub/communities/:communityId/approval-limit",
    requireAuth,
    hubRoute((r, a) => storage.setApprovalLimit(a, String(r.params.communityId), r.body)),
  );
  app.post(
    "/api/synchub/crew-features/request",
    requireAuth,
    hubRoute((_, a) => storage.requestCrewFeatures(a)),
  );
  app.get(
    "/api/synchub/reports/handled-outside",
    requireAuth,
    hubRoute(async (r, a, res) => sendReport(res, await reports.handledOutside(a, r.query))),
  );
  app.get(
    "/api/synchub/reports/overrides",
    requireAuth,
    hubRoute(async (r, a, res) => sendReport(res, await reports.overrides(a, r.query))),
  );

  app.get(
    "/api/synchub/items/:id/lanes/:laneKey/people",
    requireAuth,
    hubRoute((r, a) => storage.lanePeople(a, String(r.params.id), String(r.params.laneKey))),
  );
  app.get(
    "/api/synchub/items/:id/messages",
    requireAuth,
    hubRoute((r, a) => storage.conversation(a, String(r.params.id), r.query)),
  );
  app.post(
    "/api/synchub/items/:id/messages",
    requireAuth,
    hubRoute(async (r, a, res) => {
      const saved = await storage.postMessage(a, String(r.params.id), r.body);
      res.status(saved.status);
      return saved.message;
    }),
  );
  app.patch(
    "/api/synchub/messages/:messageId",
    requireAuth,
    hubRoute((r, a) => storage.updateMessage(a, String(r.params.messageId), r.body, false)),
  );
  app.delete(
    "/api/synchub/messages/:messageId",
    requireAuth,
    hubRoute((r, a) => storage.updateMessage(a, String(r.params.messageId), r.body, true)),
  );
  app.get(
    "/api/synchub/files/:fileId",
    requireAuth,
    hubRoute(async (r, a, res) => {
      res.set("Cache-Control", "private, no-store");
      const f = await storage.downloadInfo(a, String(r.params.fileId));
      const objects = new ObjectStorageService();
      try {
        const file = await objects.getObjectEntityFile(f.objectPath);
        const name = (f.fileName || `${f.kind}.${f.contentType.split("/")[1]}`).replace(/[^a-zA-Z0-9_. -]/g, "_");
        res.set("Content-Disposition", `inline; filename="${name}"`);
        // The shared downloader writes max-age even at zero. Pin this response only.
        const set = res.setHeader.bind(res);
        res.setHeader = (key, value) =>
          set(key, key.toLowerCase() === "cache-control" ? "private, no-store" : value);
        await objects.downloadObject(file, res, 0);
      } catch (e) {
        if (e instanceof ObjectNotFoundError) throw new SyncHubError(404, "File not found");
        throw e;
      }
    }),
  );
}
