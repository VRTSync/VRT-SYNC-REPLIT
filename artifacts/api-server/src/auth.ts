import { Request, Response, NextFunction } from "express";
import rateLimit from "express-rate-limit";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { pool, db } from "./db";
import * as storage from "./storage";
import { publicRegisterSchema, loginSchema, users, type User } from "@workspace/db";
import { ObjectStorageService, ObjectForbiddenError } from "./objectStorage";
import { passwordProblem } from "./routes/userRules";

const PgSession = connectPgSimple(session);

export function setupSession(app: any) {
  const sessionSecret = process.env.SESSION_SECRET;
  if (!sessionSecret) {
    console.error("SESSION_SECRET environment variable is required");
    process.exit(1);
  }
  app.use(
    session({
      store: new PgSession({
        pool: pool as any,
        tableName: "user_sessions",
        createTableIfMissing: true,
      }),
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
        maxAge: 30 * 24 * 60 * 60 * 1000,
        sameSite: "lax",
      },
    })
  );
}

declare module "express-session" {
  interface SessionData {
    userId: string;
    hoaCommunityId?: string;
    organizationId?: string;
  }
}

declare global {
  namespace Express {
    interface Request {
      currentUser?: User;
    }
  }
}

export async function loadCurrentUser(req: Request, res: Response, next: NextFunction): Promise<void> {
  req.currentUser = undefined;
  if (!req.session?.userId) return void next();
  try {
    const user = await storage.getUserById(req.session.userId);
    if (!user || user.isActive === false) {
      req.session.destroy((err) => {
        if (err) return void res.status(500).json({ message: "Internal error" });
        next();
      });
      return;
    }
    req.currentUser = user;
    recordActivity(user.id);
    // Legacy handlers still read scope from the session. Keep those fields
    // authoritative too: a null assignment means access was removed, not that
    // the previous login-time assignment may be used as a fallback.
    // Permissions must read the user record, not these session fields.
    if (isHoaRole(user.role) && user.hoaCommunityId) {
      req.session.hoaCommunityId = user.hoaCommunityId;
    } else {
      delete req.session.hoaCommunityId;
    }
    if (isClientRole(user.role) && user.organizationId) {
      req.session.organizationId = user.organizationId;
    } else {
      delete req.session.organizationId;
    }
    next();
  } catch {
    res.status(500).json({ message: "Internal error" });
  }
}

export function isHoaRole(role: string): boolean {
  return role === 'hoa_admin' || role === 'hoa_member';
}

export function isMapCreatorRole(role: string): boolean {
  return role === 'map_creator';
}

export function isClientRole(role: string): boolean {
  return role === 'client_admin' || role === 'commercial_viewer';
}

export function isClientEditor(role: string): boolean {
  return role === 'client_admin';
}

export function isContractorSide(role: string): boolean {
  return role === "contractor" || role === "contractor_manager";
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return void res.status(401).json({ message: "Not authenticated" });
  }
  next();
}

export function requirePasswordChosen(req: Request, res: Response, next: NextFunction): void {
  if (!req.currentUser?.mustChangePassword) return void next();
  if (!req.path.startsWith("/api/")) return void next();
  const method = req.method.toUpperCase();
  if (
    (method === "GET" && req.path === "/api/auth/me") ||
    (method === "PATCH" && req.path === "/api/auth/me") ||
    (method === "POST" && req.path === "/api/auth/logout") ||
    (method === "POST" && req.path === "/api/auth/login")
  ) {
    return void next();
  }
  res.status(403).json({
    message: "Choose a new password to continue.",
    code: "PASSWORD_CHANGE_REQUIRED",
  });
}

export function enforceHoaScoping(req: Request, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return void res.status(401).json({ message: "Not authenticated" });
  }
  const hoaCommunityId = isHoaRole(req.currentUser.role) ? req.currentUser.hoaCommunityId : null;
  if (!hoaCommunityId) {
    return next();
  }
  // /api/app/dashboard ignores communityId for HOA roles and locks them to their own property.
  if (req.path === "/app/dashboard" || req.path === "/api/app/dashboard") {
    return next();
  }
  const communityId =
    req.params.id || req.params.communityId ||
    req.query.communityId ||
    req.body?.communityId;
  if (communityId && communityId !== hoaCommunityId) {
    return void res.status(403).json({ message: "Access denied: HOA users can only access their assigned community" });
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return void res.status(401).json({ message: "Not authenticated" });
  }
  if (req.currentUser.role !== "admin") {
    return void res.status(403).json({ message: "Admin access required" });
  }
  next();
}

export async function requireClient(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.currentUser) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  if (!isClientRole(req.currentUser.role)) {
    res.status(403).json({ message: "Client access required" });
    return;
  }
  next();
}

export async function enforceOrgScoping(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.currentUser) {
    // Unauthenticated requests are handled downstream; don't block here
    next();
    return;
  }
  try {
    const user = req.currentUser;
    if (!isClientRole(user.role)) {
      // Non-client roles are not org-scoped; pass through
      next();
      return;
    }
    const userOrgId = user.organizationId;
    if (!userOrgId) {
      res.status(403).json({ message: "Access denied: client user has no organization" });
      return;
    }
    // Check if a specific organizationId appears in params/query/body
    const targetOrgId = (req.params as any).organizationId ?? (req.query as any).organizationId ?? req.body?.organizationId;
    if (targetOrgId && targetOrgId !== userOrgId) {
      res.status(403).json({ message: "Access denied: cross-organization access is not allowed" });
      return;
    }
    // Check if a specific community is targeted — enforce it belongs to the same org.
    //
    // This middleware runs as app.use("/api", ...) before any route is matched, so
    // req.params is not populated with named route parameters (:id, etc.).  We must
    // derive a community-scoped :id from originalUrl instead of req.params.id, and
    // only do so for the /api/communities/:id sub-tree to avoid treating invoice,
    // task, contract, etc. resource IDs as community IDs.
    const communityFromPath = /^\/api\/communities\/([^/?]+)/.exec(req.originalUrl)?.[1];
    const communityId =
      communityFromPath ||
      (req.params as any).communityId ||
      req.query.communityId ||
      req.body?.communityId;
    if (communityId) {
      const community = await storage.getCommunityById(communityId as string);
      if (!community) {
        res.status(404).json({ message: "Community not found" });
        return;
      }
      if (community.organizationId !== userOrgId) {
        res.status(403).json({ message: "Access denied: community belongs to a different organization" });
        return;
      }
    }
    next();
  } catch {
    res.status(500).json({ message: "Internal error" });
  }
}

export function requireAdminOrMapCreator(req: Request, res: Response, next: NextFunction) {
  if (!req.currentUser) {
    return void res.status(401).json({ message: "Not authenticated" });
  }
  if (req.currentUser.role !== "admin" && !isMapCreatorRole(req.currentUser.role)) {
    return void res.status(403).json({ message: "Admin or map creator access required" });
  }
  next();
}

/**
 * requireClientOrAdmin — passes for admin OR any commercial client role (manager or viewer).
 * Uses the current user loaded before routing.
 */
export async function requireClientOrAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.currentUser) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  if (req.currentUser.role !== "admin" && !isClientRole(req.currentUser.role)) {
    res.status(403).json({ message: "Client admin or admin access required" });
    return;
  }
  next();
}

/**
 * requireClientEditorOrAdmin — passes for admin OR Commercial Manager (client_admin),
 * refusing Commercial Viewers and any other role with 403.
 */
export async function requireClientEditorOrAdmin(req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!req.currentUser) {
    res.status(401).json({ message: "Not authenticated" });
    return;
  }
  if (req.currentUser.role !== "admin" && !isClientEditor(req.currentUser.role)) {
    res.status(403).json({ message: "Commercial Viewers can view only." });
    return;
  }
  next();
}

/**
 * refuseCommercialViewer — blocks Commercial Viewers from shared non-portfolio write routes
 * (such as object upload/delete/confirm) while leaving other roles untouched.
 */
export function refuseCommercialViewer(req: Request, res: Response, next: NextFunction): void {
  if (req.currentUser?.role === "commercial_viewer") {
    res.status(403).json({ message: "Commercial Viewers can view only." });
    return;
  }
  next();
}

// Rate limiters for auth endpoints
// Verification: send 11 rapid POSTs to /api/auth/login — the 11th returns 429.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many login attempts. Try again later." },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Try again later." },
});

export function registerAuthRoutes(app: any) {
  app.post("/api/auth/register", authLimiter, async (req: Request, res: Response) => {
    try {
      const parsed = publicRegisterSchema.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({ message: "Invalid input", errors: parsed.error.flatten() });
      }

      const pwProblem = passwordProblem(parsed.data.password, parsed.data.username);
      if (pwProblem) {
        return void res.status(400).json({ message: pwProblem });
      }

      const existing = await storage.getUserByUsername(parsed.data.username);
      if (existing) {
        return void res.status(409).json({ message: "Username already taken" });
      }

      const hashedPassword = await bcrypt.hash(parsed.data.password, 10);
      const user = await storage.createUser({
        username: parsed.data.username,
        password: hashedPassword,
        displayName: parsed.data.displayName,
        role: "contractor",
      });

      // Regenerate session to prevent fixation and cross-user bleed
      await new Promise<void>((resolve, reject) =>
        req.session.regenerate((err) => (err ? reject(err) : resolve()))
      );
      req.session.userId = user.id;
      await new Promise<void>((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve()))
      );
      const { password: _, ...safeUser } = user;
      res.status(201).json(safeUser);
    } catch (error) {
      console.error("Register error:", error);
      res.status(500).json({ message: "Registration failed" });
    }
  });

  app.post("/api/auth/login", loginLimiter, async (req: Request, res: Response) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return void res.status(400).json({ message: "Invalid input" });
      }

      let user = await storage.getUserByUsername(parsed.data.username);
      if (!user && parsed.data.username.includes("@")) {
        user = await storage.getUserByUsernameCaseInsensitive(parsed.data.username);
      }
      if (!user) {
        return void res.status(401).json({ message: "Invalid credentials" });
      }

      const valid = await bcrypt.compare(parsed.data.password, user.password);
      if (!valid) {
        return void res.status(401).json({ message: "Invalid credentials" });
      }
      if (user.isActive === false) {
        return void res.status(403).json({ message: "This account has been deactivated" });
      }

      // Regenerate session to prevent fixation and cross-user bleed
      await new Promise<void>((resolve, reject) =>
        req.session.regenerate((err) => (err ? reject(err) : resolve()))
      );
      req.session.userId = user.id;
      if (isHoaRole(user.role) && user.hoaCommunityId) {
        req.session.hoaCommunityId = user.hoaCommunityId;
      }
      if (isClientRole(user.role) && user.organizationId) {
        req.session.organizationId = user.organizationId;
      }
      const { password: _, ...safeUser } = user;
      await new Promise<void>((resolve, reject) =>
        req.session.save((err) => (err ? reject(err) : resolve()))
      );
      res.json(safeUser);
    } catch (error) {
      console.error("Login error:", error);
      res.status(500).json({ message: "Login failed" });
    }
  });

  app.post("/api/auth/logout", authLimiter, async (req: Request, res: Response) => {
    const userId = req.session?.userId;
    const { deviceId } = req.body ?? {};
    if (userId && deviceId) {
      try {
        await storage.removePushTokenByDevice(userId, deviceId);
      } catch (err) {
        console.error("Failed to remove push token on logout:", err);
      }
    }
    req.session.destroy((err) => {
      if (err) {
        return void res.status(500).json({ message: "Logout failed" });
      }
      res.json({ message: "Logged out" });
    });
  });

  app.post("/api/auth/verify-password", authLimiter, requireAuth, async (req: Request, res: Response) => {
    try {
      const userId = req.session.userId!;
      const { currentPassword } = req.body;
      if (!currentPassword || typeof currentPassword !== "string") {
        return void res.status(400).json({ message: "Current password is required" });
      }
      const user = await storage.getUserById(userId);
      if (!user) {
        return void res.status(401).json({ message: "User not found" });
      }
      const valid = await bcrypt.compare(currentPassword, user.password);
      if (!valid) {
        return void res.status(400).json({ message: "Current password is incorrect" });
      }
      res.json({ verified: true });
    } catch (error) {
      console.error("Verify password error:", error);
      res.status(500).json({ message: "Failed to verify password" });
    }
  });

  app.patch("/api/auth/me", authLimiter, requireAuth, async (req: Request, res: Response) => {
    try {
      const userId = req.session.userId!;
      const { displayName, currentPassword, newPassword, avatarUrl } = req.body;

      if (displayName !== undefined && (typeof displayName !== "string" || displayName.trim().length === 0)) {
        return void res.status(400).json({ message: "Display name cannot be empty" });
      }

      const user = await storage.getUserById(userId);
      if (!user) {
        return void res.status(401).json({ message: "User not found" });
      }

      const updates: { displayName?: string; password?: string; avatarUrl?: string | null; mustChangePassword?: boolean } = {};

      if (displayName !== undefined) {
        if (!currentPassword || typeof currentPassword !== "string") {
          return void res.status(400).json({ message: "Current password is required to update your display name" });
        }
        const valid = await bcrypt.compare(currentPassword, user.password);
        if (!valid) {
          return void res.status(400).json({ message: "Current password is incorrect" });
        }
        updates.displayName = displayName.trim();
      }

      if (avatarUrl !== undefined) {
        if (avatarUrl === null || avatarUrl === "") {
          updates.avatarUrl = null;
        } else if (typeof avatarUrl !== "string") {
          return void res.status(400).json({ message: "Invalid avatar URL" });
        } else {
          try {
            const objectStorageService = new ObjectStorageService();
            const objectPath = objectStorageService.normalizeObjectEntityPath(avatarUrl);
            if (!objectPath.startsWith("/objects/")) {
              return void res.status(400).json({ message: "Invalid avatar URL" });
            }
            const objectFile = await objectStorageService.getObjectEntityFile(objectPath);
            const [metadata] = await objectFile.getMetadata();
            const contentType = (metadata.contentType || "").split(";")[0].trim().toLowerCase();
            if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(contentType)) {
              return void res.status(400).json({ message: "Avatar must be an image" });
            }
            const normalized = await objectStorageService.claimObjectForCaller(avatarUrl, req.session.userId!, {
              owner: userId,
              visibility: "public",
            });
            if (!normalized.startsWith("/objects/")) {
              return void res.status(400).json({ message: "Invalid avatar URL" });
            }
            updates.avatarUrl = normalized;
          } catch (err) {
            if (err instanceof ObjectForbiddenError) {
              return void res.status(403).json({ message: "You do not own this file" });
            }
            console.error("Avatar ACL error:", err);
            return void res.status(400).json({ message: "Failed to save avatar" });
          }
        }
      }

      if (newPassword !== undefined) {
        if (!currentPassword) {
          return void res.status(400).json({ message: "Current password is required to set a new password" });
        }
        const pwProblem = passwordProblem(newPassword, user.username);
        if (pwProblem) {
          return void res.status(400).json({ message: pwProblem });
        }
        const valid = await bcrypt.compare(currentPassword, user.password);
        if (!valid) {
          return void res.status(400).json({ message: "Current password is incorrect" });
        }
        if (user.mustChangePassword) {
          const sameAsCurrent = await bcrypt.compare(newPassword, user.password);
          if (sameAsCurrent) {
            return void res.status(400).json({ message: "Choose a password different from the temporary one." });
          }
          updates.mustChangePassword = false;
        }
        updates.password = await bcrypt.hash(newPassword, 10);
      }

      if (Object.keys(updates).length === 0) {
        const { password: _, ...safeUser } = user;
        return void res.json(safeUser);
      }

      const [updated] = await db
        .update(users)
        .set(updates)
        .where(eq(users.id, userId))
        .returning();

      if (!updated) {
        return void res.status(500).json({ message: "Failed to update user" });
      }
      if (updates.password) {
        await storage.revokeUserSessions(userId, req.sessionID);
      }

      const { password: _, ...safeUser } = updated;
      res.json(safeUser);
    } catch (error) {
      console.error("Update me error:", error);
      res.status(500).json({ message: "Failed to update account" });
    }
  });

  app.get("/api/auth/me", async (req: Request, res: Response) => {
    if (!req.currentUser) {
      return void res.status(401).json({ message: "Not authenticated" });
    }
    const user = req.currentUser;
    const { password: _, ...safeUser } = user;
    const companyName = user.companyId ? (await storage.getCompanyById(user.companyId))?.name ?? null : null;

    let communities: any[] = [];
    if (user.role === "admin") {
      communities = await storage.getCommunities();
    } else if (isHoaRole(user.role) && user.hoaCommunityId) {
      const community = await storage.getCommunityById(user.hoaCommunityId);
      if (community) {
        communities = [community];
      }
    } else {
      const memberships = await storage.getUserCommunities(user.id);
      communities = memberships.map((m) => m.community);
    }

    const defaultCommunityId = isHoaRole(user.role) && user.hoaCommunityId
      ? user.hoaCommunityId
      : (communities.length > 0 ? communities[0].id : null);

    res.json({
      user: { ...safeUser, companyId: user.companyId ?? null, companyName },
      communities,
      defaultCommunityId,
    });
  });
}

const recentlyActive = new Map<string, number>();
function recordActivity(id: string) {
  const now = Date.now();
  if ((recentlyActive.get(id) ?? 0) > now) return;
  recentlyActive.delete(id);
  if (recentlyActive.size >= 10000) recentlyActive.delete(recentlyActive.keys().next().value!);
  recentlyActive.set(id, now + 12 * 3600000);
  void writeActivity(id).catch(() => {
    // Retry after a short cooldown rather than flooding a failing database.
    if (recentlyActive.has(id)) recentlyActive.set(id, Date.now() + 60000);
  });
}
async function writeActivity(id: string) {
  await pool.query(`INSERT INTO user_activity (user_id, last_active_at) VALUES ($1, now())
    ON CONFLICT (user_id) DO UPDATE SET last_active_at = now()
    WHERE user_activity.last_active_at < now() - interval '12 hours'`, [id]);
}
