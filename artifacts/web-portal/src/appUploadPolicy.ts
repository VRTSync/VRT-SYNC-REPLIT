import type { Request, Response, NextFunction } from "express";

/**
 * The React app shares one document across routes, so its signed-upload host
 * must also be allowed when that document starts on Dashboard. Mounted only
 * under /app: the legacy portal keeps its existing policy verbatim.
 */
export function allowScheduleUploads(_req: Request, res: Response, next: NextFunction): void {
  const policy = res.getHeader("Content-Security-Policy");
  const connection = /(^|;)(\s*)connect-src 'self'(?=;|$)/;
  if (typeof policy !== "string" || !connection.test(policy)) {
    next(new Error("Expected the portal's self-only connection policy before enabling app uploads."));
    return;
  }
  res.setHeader(
    "Content-Security-Policy",
    policy.replace(connection, "$1$2connect-src 'self' https://storage.googleapis.com"),
  );
  next();
}
