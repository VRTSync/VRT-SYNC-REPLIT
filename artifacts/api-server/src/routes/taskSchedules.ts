import type { Express, Request, Response } from "express";
import { requireAdmin } from "../auth";
import { route, retired } from "./handler";
import * as storage from "../storage";

const RETIRED_TASK_SCHEDULES = "Task Auto-Generate has been retired. Use the Schedule instead.";

export function registerTaskScheduleRoutes(app: Express): void {
  // Task Schedules CRUD
  app.get("/api/task-schedules", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const communityId = req.query.communityId as string | undefined;
      const schedules = await storage.getTaskSchedules(communityId);
      res.json(schedules);
    } catch (error) {
      console.error("Get schedules error:", error);
      res.status(500).json({ error: "Failed to fetch schedules" });
    }
  }));

  app.post("/api/task-schedules", requireAdmin, retired(RETIRED_TASK_SCHEDULES));

  app.patch("/api/task-schedules/:id", requireAdmin, retired(RETIRED_TASK_SCHEDULES));

  app.delete("/api/task-schedules/:id", requireAdmin, retired(RETIRED_TASK_SCHEDULES));

  app.get("/api/task-schedules/:id/runs", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const runs = await storage.getScheduleRuns(req.params.id as string);
      res.json(runs);
    } catch (error) {
      console.error("Get schedule runs error:", error);
      res.status(500).json({ error: "Failed to fetch schedule runs" });
    }
  }));

  app.post("/api/task-schedules/run-now", requireAdmin, retired(RETIRED_TASK_SCHEDULES));
}
