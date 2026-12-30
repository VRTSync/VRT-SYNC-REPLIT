import type { Express, Request, Response } from "express";
import { ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as page from "../invoicePage";
import * as places from "../places";
import { ObjectForbiddenError, ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { route } from "./handler";

function send(fn: (a: policy.Actor, req: Request, res: Response) => Promise<unknown>) {
  return route(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const result = await fn(policy.actorFrom(req), req, res);
      // A file sends itself. Answering here too would cut it off before it starts.
      if (result !== undefined && !res.headersSent) res.json(result);
    } catch (e) {
      if (e instanceof places.PlaceError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof ZodError) return void res.status(400).json({ error: "Check what you entered and try again." });
      if (e instanceof ObjectForbiddenError) return void res.status(403).json({ error: "You do not own this file" });
      if (e instanceof ObjectNotFoundError) return void res.status(404).json({ error: "File not found" });
      throw e;
    }
  });
}
const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function registerInvoicePageRoutes(app: Express): void {
  app.get("/api/app/invoices", requireAuth, send((a, req) =>
    page.invoicePage(a, { communityId: text(req.query.communityId), assetId: text(req.query.assetId) })));
  app.post("/api/app/invoices", requireAuth, send(async (a, req, res) => {
    const saved = await page.addInvoice(a, req.body);
    res.status(201);
    return saved;
  }));
  app.put("/api/app/invoices/:id", requireAuth, send((a, req) => page.editInvoice(a, String(req.params.id), req.body)));
  app.delete("/api/app/invoices/:id", requireAuth, send((a, req) => page.removeInvoice(a, String(req.params.id))));
  app.get("/api/app/invoices/:id/pdf", requireAuth, send(async (a, req, res) => {
    const f = await page.invoicePdf(a, String(req.params.id));
    const objects = new ObjectStorageService();
    const file = await objects.getObjectEntityFile(f.path);
    res.set("Content-Disposition", `inline; filename="${f.name}"`);
    // The shared downloader writes max-age even at zero. Pin this response only.
    const set = res.setHeader.bind(res);
    res.setHeader = (key, value) => set(key, key.toLowerCase() === "cache-control" ? "private, no-store" : value);
    await objects.downloadObject(file, res, 0);
    return undefined;
  }));
  app.get("/api/staff/places", requireAuth, send((a, req) => places.toPlace(a, req.query.countsOnly === "1")));
  app.get("/api/staff/places/:id", requireAuth, send((a, req) => places.onePlace(a, String(req.params.id), req.query.kind)));
  app.put("/api/staff/places/:id", requireAuth, send((a, req) => places.savePlace(a, String(req.params.id), req.body)));
}
