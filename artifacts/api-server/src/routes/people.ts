import type { Express, Request, Response } from "express";
import { ZodError } from "zod/v4";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import * as people from "../people";
import { route } from "./handler";

function send(fn: (a: policy.Actor, req: Request, res: Response) => Promise<unknown>) {
  return route(async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    try {
      res.json(await fn(policy.actorFrom(req), req, res));
    } catch (e) {
      if (e instanceof people.PeopleError) return void res.status(e.status).json({ error: e.message });
      if (e instanceof ZodError) return void res.status(400).json({ error: "Check what you entered and try again." });
      throw e;
    }
  });
}

export function registerPeopleRoutes(app: Express): void {
  app.get("/api/app/people", requireAuth, send((a, req) => people.peoplePage(a, typeof req.query.communityId === "string" && req.query.communityId ? req.query.communityId : undefined)));
  app.post("/api/app/people", requireAuth, send(async (a, req, res) => {
    const added = await people.addPerson(a, req.body);
    res.status(201);
    return added;
  }));
  app.patch("/api/app/people/:id", requireAuth, send((a, req) => people.changePerson(a, String(req.params.id), req.body)));
}
