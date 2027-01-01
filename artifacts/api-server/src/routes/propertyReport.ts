import type { Express } from "express";
import { ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import { PlaceError } from "../places";
import { propertyReport } from "../propertyReport";
import { route } from "./handler";

export function registerPropertyReportRoutes(app: Express): void {
  app.get("/api/app/reports/property", requireAuth, route(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      res.json(await propertyReport(policy.actorFrom(req), req.query));
    } catch (e) {
      if (e instanceof PlaceError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof ZodError) return void res.status(400).json({ error: "Choose the dates again." });
      throw e;
    }
  }));
}
