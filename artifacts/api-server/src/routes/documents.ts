import type { Express, Request, Response } from "express";
import { ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as docs from "../documents";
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
      if (e instanceof docs.DocumentError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof ZodError) return void res.status(400).json({ error: "Check what you entered and try again." });
      if (e instanceof ObjectForbiddenError) return void res.status(403).json({ error: "You do not own this file" });
      if (e instanceof ObjectNotFoundError) return void res.status(404).json({ error: "File not found" });
      throw e;
    }
  });
}
const created = (res: Response, body: unknown) => (res.status(201), body);

export function registerDocumentRoutes(app: Express): void {
  app.get("/api/app/documents", requireAuth, send((a, req) => {
    const id = req.query.communityId;
    if (typeof id !== "string" || !id) throw new docs.DocumentError(400, "Pick a property.");
    return docs.documentsPage(a, id);
  }));
  app.get("/api/app/documents/counts", requireAuth, send((a) => docs.documentCounts(a)));
  app.post("/api/app/documents/folders", requireAuth, send(async (a, req, res) => created(res, await docs.addFolder(a, req.body))));
  app.patch("/api/app/documents/folders/:id", requireAuth, send((a, req) => docs.changeFolder(a, String(req.params.id), req.body)));
  app.delete("/api/app/documents/folders/:id", requireAuth, send((a, req) => docs.removeFolder(a, String(req.params.id))));
  app.post("/api/app/documents/files", requireAuth, send(async (a, req, res) => created(res, await docs.addFile(a, req.body))));
  app.patch("/api/app/documents/files/:id", requireAuth, send((a, req) => docs.changeFile(a, String(req.params.id), req.body)));
  app.delete("/api/app/documents/files/:id", requireAuth, send((a, req) => docs.removeFile(a, String(req.params.id))));
  app.get("/api/app/documents/files/:id", requireAuth, send(async (a, req, res) => {
    const f = await docs.openFile(a, String(req.params.id));
    const objects = new ObjectStorageService();
    const file = await objects.getObjectEntityFile(f.path);
    const plain = f.name.replace(/[^a-zA-Z0-9_. -]/g, "_");
    const full = encodeURIComponent(f.name.replace(/\p{Cs}/gu, "_")).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
    res.set("Content-Disposition", `${f.inBrowser && req.query.download !== "1" ? "inline" : "attachment"}; filename="${plain}"; filename*=UTF-8''${full}`);
    // The shared downloader writes max-age even at zero. Pin this response only.
    const set = res.setHeader.bind(res);
    res.setHeader = (key, value) => set(key, key.toLowerCase() === "cache-control" ? "private, no-store" : value);
    await objects.downloadObject(file, res, 0);
    return undefined;
  }));
}
