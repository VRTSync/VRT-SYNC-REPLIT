import type { Express, Request } from "express";
import { ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import { PlaceError } from "../places";
import * as water from "../water";
import { route } from "./handler";

const send = (fn: (a: policy.Actor, req: Request) => Promise<unknown>) =>
  route(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      res.json(await fn(policy.actorFrom(req), req));
    } catch (e) {
      if (e instanceof PlaceError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof ZodError) return void res.status(400).json({ error: "Check what you entered and try again." });
      throw e;
    }
  });

export function registerWaterRoutes(app: Express): void {
  app.get("/api/app/water", requireAuth, send((a, req) => water.waterPage(a, typeof req.query.communityId === "string" ? req.query.communityId : undefined)));
  app.get("/api/app/water/all", requireAuth, send((a) => water.waterForAll(a)));
  app.post("/api/app/water/bills", requireAuth, send((a, req) => water.addBills(a, req.body)));
  app.delete("/api/app/water/bills/:id", requireAuth, send((a, req) => water.removeBill(a, String(req.params.id))));
  app.patch("/api/app/water/meters/:id", requireAuth, send((a, req) => water.nameMeter(a, String(req.params.id), req.body)));
  app.put("/api/app/water/notes", requireAuth, send((a, req) => water.explain(a, req.body)));
  app.put("/api/app/water/work", requireAuth, send((a, req) => water.checking(a, req.body)));
}
