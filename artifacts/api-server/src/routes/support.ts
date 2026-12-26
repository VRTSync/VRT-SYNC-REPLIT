import type { Express, Request, RequestHandler } from "express";
import rateLimit from "express-rate-limit";
import * as schema from "@workspace/api-zod";
import { requireAuth } from "../auth";
import * as policy from "../policy";
import {
  SupportError,
  createRequest,
  contactRequest,
  mine,
  queue,
  detail,
  change,
} from "../support/store";
const thanks = {
  message:
    "Thanks. We'll call or email you using the details we already have on file.",
};
function valid<T>(
  schema: {
    safeParse: (x: unknown) => { success: true; data: T } | { success: false };
  },
  x: unknown,
): T {
  const result = schema.safeParse(x);
  if (!result.success) throw new SupportError(400, "Invalid input");
  return result.data;
}
function text(s: string) {
  if (!s.trim() || s.includes("\0"))
    throw new SupportError(400, "Enter valid text");
  return s.trim();
}
function guard(
  staff: boolean,
  fn: (req: Request) => Promise<unknown>,
  output: { parse: (x: unknown) => unknown },
): RequestHandler {
  return async (req, res) => {
    try {
      const user = req.currentUser!;
      policy.assertCan(
        staff ? policy.canRunCustomers(user) : policy.canAskSupport(user),
        "Access denied",
      );
      const data = await fn(req);
      res.json(output.parse(JSON.parse(JSON.stringify(data))));
    } catch (e) {
      if (e instanceof policy.ForbiddenError || e instanceof SupportError) {
        res
          .status(e instanceof SupportError ? e.status : 403)
          .json({ error: e.message });
        return;
      }
      // SQL errors can include message bodies and contact details. Never log them.
      res.status(500).json({ error: "Unable to process support request." });
    }
  };
}
export function registerSupportRoutes(app: Express) {
  const limit = rateLimit({
    windowMs: 3600000,
    limit: 5,
    standardHeaders: false,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(200).json(thanks);
    },
  });
  app.post("/api/support/locked-out", limit, async (req, res) => {
    const c = schema.RequestContactBody.safeParse(req.body);
    if (c.success && !c.data.website) {
      try {
        Object.entries(c.data).forEach(([k, v]) => {
          if (k !== "website") text(v);
        });
        await contactRequest(c.data);
      } catch (err) {
        if (!(err instanceof SupportError))
          return void res
            .status(503)
            .json({ error: "Unable to send. Try again." });
      }
    }
    res.json(thanks);
  });
  app.post(
    "/api/support",
    requireAuth,
    guard(
      false,
      async (req) => {
        const input = valid(schema.AskSupportBody, req.body);
        const page = input.page?.split(/[?#]/)[0].trim() || null;
        if (page && (page.length > 200 || page.includes("\0")))
          throw new SupportError(400, "Invalid page");
        const communityId = await policy.supportCommunity(
          req.currentUser!,
          input.communityId,
        );
        return createRequest(
          {
            source: "app",
            subject: text(input.subject),
            page,
            communityId,
            userId: req.currentUser!.id,
          },
          text(input.message),
        );
      },
      schema.AskSupportResponse,
    ),
  );
  app.get(
    "/api/support/mine",
    requireAuth,
    guard(
      false,
      (req) =>
        mine(
          req.currentUser!.id,
          !!valid(schema.MyRequestsQueryParams, req.query).countsOnly,
        ),
      schema.MyRequestsResponse,
    ),
  );
  app.put(
    "/api/support/:id/seen",
    requireAuth,
    guard(
      false,
      (req) =>
        change(
          valid(schema.SeeSupportParams, req.params).id,
          req.currentUser!.id,
          "seen",
        ),
      schema.SeeSupportResponse,
    ),
  );
  app.post(
    "/api/support/:id/messages",
    requireAuth,
    guard(
      false,
      (req) =>
        change(
          valid(schema.WriteBackParams, req.params).id,
          req.currentUser!.id,
          "back",
          text(valid(schema.WriteBackBody, req.body).body),
        ),
      schema.WriteBackResponse,
    ),
  );
  app.get(
    "/api/staff/support",
    requireAuth,
    guard(
      true,
      (req) => queue(valid(schema.SupportListQueryParams, req.query)),
      schema.SupportListResponse,
    ),
  );
  app.get(
    "/api/staff/support/:id",
    requireAuth,
    guard(
      true,
      (req) => detail(valid(schema.ReadSupportParams, req.params).id),
      schema.ReadSupportResponse,
    ),
  );
  app.post(
    "/api/staff/support/:id/messages",
    requireAuth,
    guard(
      true,
      (req) => {
        const input = valid(schema.AnswerSupportBody, req.body);
        return change(
          valid(schema.AnswerSupportParams, req.params).id,
          req.currentUser!.id,
          input.internal ? "note" : "reply",
          text(input.body),
        );
      },
      schema.AnswerSupportResponse,
    ),
  );
  app.post(
    "/api/staff/support/:id/solve",
    requireAuth,
    guard(
      true,
      (req) => {
        const note = valid(schema.SolveSupportBody, req.body ?? {})?.note;
        return change(
          valid(schema.SolveSupportParams, req.params).id,
          req.currentUser!.id,
          "solve",
          note ? text(note) : undefined,
        );
      },
      schema.SolveSupportResponse,
    ),
  );
}
