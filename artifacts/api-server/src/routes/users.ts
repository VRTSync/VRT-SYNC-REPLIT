import type { Express, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { userRoleEnum } from "@workspace/db";
import { requireAuth, requireAdmin, isClientRole, isContractorSide } from "../auth";
import * as storage from "../storage";
import * as policy from "../policy";
import { route } from "./handler";
import {
  checkHoaLimits,
  companySelectionError,
  normalizeEmailUsername,
  passwordProblem,
  PROPERTY_ASSIGNABLE_ROLES,
  targetHasHoaRole,
} from "./userRules";

export function registerUserRoutes(app: Express): void {
  app.get("/api/users", requireAuth, route(async (req: Request, res: Response) => {
    try {
      const user = await storage.getUserById(req.session.userId!);
      if (!user) return void res.status(401).json({ error: "Not authenticated" });
      const actor = policy.actorFromUser(user);
      const communityId = req.query.communityId as string | undefined;
      const access = await policy.userListAccess(actor, communityId);

      /* Super Admin: return all users */
      if (access === "all") {
        let allUsers = await storage.getAllUsers();
        const roleFilter = req.query.role as string | undefined;
        if (roleFilter) {
          allUsers = allUsers.filter(u => u.role === roleFilter);
        }
        return void res.json(allUsers.map(({ password: _, ...u }) => u));
      }
      if (access === "community_required") return void res.status(400).json({ error: "communityId is required for this role" });
      if (access === "not_member") return void res.status(403).json({ error: "Not a member of this community" });
      if (access === "other_community") return void res.status(403).json({ error: "Access denied" });
      if (access === "community") {
        const communityUsers = await storage.getUsersByCommunity(communityId!);
        return void res.json(communityUsers.map(({ password: _, ...u }) => u));
      }
      return void res.status(403).json({ error: "Not authorized" });
    } catch (error) {
      console.error("Get users error:", error);
      res.status(500).json({ error: "Failed to fetch users" });
    }
  }));

  app.put("/api/users/:id/role", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const { role, hoaCommunityId, companyId } = req.body;
      const validRoles = userRoleEnum.enumValues;
      if (!validRoles.includes(role as (typeof validRoles)[number])) {
        return void res.status(400).json({ error: "Invalid role" });
      }
      if (req.params.id === req.session.userId) {
        return void res.status(400).json({ error: "Cannot change your own role" });
      }
      if (targetHasHoaRole(role) && !hoaCommunityId) {
        return void res.status(400).json({ error: "HOA roles require a community assignment" });
      }
      if (targetHasHoaRole(role) && hoaCommunityId) {
        const limitCheck = await checkHoaLimits(hoaCommunityId, role, req.params.id as string);
        if (limitCheck) {
          return void res.status(400).json({ error: limitCheck });
        }
      }
      const targetUser = await storage.getUserById(req.params.id as string);
      if (!targetUser) {
        return void res.status(404).json({ error: "User not found" });
      }
      const commercialError = policy.commercialRoleChangeError(targetUser, role);
      if (commercialError) {
        return void res.status(400).json({ error: commercialError });
      }
      const effectiveCompanyId = companyId === undefined && isContractorSide(targetUser?.role || "") && isContractorSide(role)
        ? targetUser?.companyId : companyId;
      const companyError = companyId === undefined && role !== "contractor_manager" ? null : await companySelectionError(role, effectiveCompanyId);
      if (companyError) return void res.status(400).json({ error: companyError });
      const updated = await storage.updateUserRole(req.params.id as string, role, targetHasHoaRole(role) ? hoaCommunityId : null, companyId);
      if (!updated) {
        return void res.status(404).json({ error: "User not found" });
      }
      await storage.revokeUserSessions(req.params.id as string);
      const { password: _, ...safeUser } = updated;
      res.json(safeUser);
    } catch (error) {
      console.error("Update role error:", error);
      res.status(500).json({ error: "Failed to update role" });
    }
  }));

  app.get("/api/admin/users/overview", requireAdmin, route(async (_req: Request, res: Response) => {
    try {
      const overview = await storage.getAdminUsersOverview();
      res.json(overview);
    } catch (error) {
      console.error("Get admin users overview error:", error);
      res.status(500).json({ error: "Failed to fetch users overview" });
    }
  }));

  app.post("/api/admin/users", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const { username, password, displayName, role, hoaCommunityId, organizationId, companyId, communityIds, mustChangePassword } = req.body;
      if (!username || !password) {
        return void res.status(400).json({ error: "username and password are required" });
      }
      const normalizedUsername = normalizeEmailUsername(username);
      if (!normalizedUsername) {
        return void res.status(400).json({ error: "Use the person's email address as their sign-in name." });
      }
      const pwProblem = passwordProblem(password, normalizedUsername);
      if (pwProblem) {
        return void res.status(400).json({ error: pwProblem });
      }
      const validRoles = userRoleEnum.enumValues;
      if (role && !validRoles.includes(role as (typeof validRoles)[number])) {
        return void res.status(400).json({ error: `role must be one of: ${validRoles.join(', ')}` });
      }
      const effectiveRole = (role || "contractor") as (typeof validRoles)[number];
      if (targetHasHoaRole(effectiveRole) && !hoaCommunityId) {
        return void res.status(400).json({ error: "HOA roles require a community assignment" });
      }
      if (targetHasHoaRole(effectiveRole) && hoaCommunityId) {
        const limitCheck = await checkHoaLimits(hoaCommunityId, effectiveRole);
        if (limitCheck) {
          return void res.status(400).json({ error: limitCheck });
        }
      }
      if (isClientRole(role) && !organizationId) {
        return void res.status(400).json({ error: "Commercial roles require a commercial client" });
      }
      if (!isClientRole(role) && organizationId) {
        return void res.status(400).json({ error: "Commercial client is only valid for commercial roles" });
      }
      let validatedCommunityIds: string[] | undefined;
      if (communityIds !== undefined) {
        if (!PROPERTY_ASSIGNABLE_ROLES.has(effectiveRole)) {
          return void res.status(400).json({ error: "Properties can only be set for crew supervisors, account managers and property managers." });
        }
        if (!Array.isArray(communityIds) || communityIds.length > 200 || !communityIds.every((id) => typeof id === "string" && id.length > 0)) {
          return void res.status(400).json({ error: "communityIds must be an array of at most 200 ids" });
        }
        validatedCommunityIds = communityIds;
      }
      const existing = await storage.getUserByUsernameCaseInsensitive(normalizedUsername);
      if (existing) {
        return void res.status(409).json({ error: "Username already taken" });
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      const companyError = await companySelectionError(effectiveRole, companyId);
      if (companyError) return void res.status(400).json({ error: companyError });
      const user = await storage.createAdminUser({
        username: normalizedUsername,
        password: hashedPassword,
        displayName: displayName || normalizedUsername,
        role: effectiveRole,
        hoaCommunityId: targetHasHoaRole(effectiveRole) ? hoaCommunityId : undefined,
        organizationId: isClientRole(role) ? organizationId : undefined,
        companyId: companyId ?? null,
        mustChangePassword: mustChangePassword === undefined ? true : Boolean(mustChangePassword),
      }, validatedCommunityIds);
      const { password: _, ...safeUser } = user;
      res.status(201).json(safeUser);
    } catch (error) {
      if (error && (error as any).name === "PropertyNotFoundError") {
        return void res.status(400).json({ error: (error as Error).message });
      }
      console.error("Create user error:", error);
      res.status(500).json({ error: "Failed to create user" });
    }
  }));

  app.patch("/api/admin/users/:id", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const userId = req.params.id as string;
      const { username, displayName, newPassword, companyId, mustChangePassword } = req.body ?? {};
      const existing = await storage.getUserById(userId);
      if (!existing) {
        return void res.status(404).json({ error: "User not found" });
      }
      const updates: { username?: string; displayName?: string; password?: string; companyId?: string | null; mustChangePassword?: boolean } = {};
      if (username !== undefined) {
        const normalizedUsername = normalizeEmailUsername(username);
        if (!normalizedUsername) {
          return void res.status(400).json({ error: "Use the person's email address as their sign-in name." });
        }
        const conflict = await storage.getUserByUsernameCaseInsensitive(normalizedUsername, userId);
        if (conflict) {
          return void res.status(409).json({ error: "That email is already in use" });
        }
        updates.username = normalizedUsername;
      }
      if (displayName !== undefined) {
        if (typeof displayName !== "string" || displayName.trim().length === 0) {
          return void res.status(400).json({ error: "Display name cannot be empty" });
        }
        updates.displayName = displayName.trim();
      }
      if (newPassword !== undefined) {
        const pwProblem = passwordProblem(newPassword, updates.username ?? existing.username);
        if (pwProblem) {
          return void res.status(400).json({ error: pwProblem });
        }
        updates.password = await bcrypt.hash(newPassword, 10);
        updates.mustChangePassword = mustChangePassword === undefined ? true : Boolean(mustChangePassword);
      } else if (typeof mustChangePassword === "boolean") {
        updates.mustChangePassword = mustChangePassword;
      }
      if (companyId !== undefined) updates.companyId = companyId;
      if (Object.keys(updates).length === 0) {
        return void res.status(400).json({ error: "No changes provided" });
      }
      const companyError = companyId === undefined ? null : await companySelectionError(existing.role, companyId);
      if (companyError) return void res.status(400).json({ error: companyError });
      const updated = await storage.updateUserProfile(userId, updates);
      if (!updated) {
        return void res.status(500).json({ error: "Failed to update user" });
      }
      if (updates.password) await storage.revokeUserSessions(userId);
      const { password: _, ...safeUser } = updated;
      res.json(safeUser);
    } catch (error) {
      console.error("Admin update user error:", error);
      res.status(500).json({ error: "Failed to update user" });
    }
  }));

  app.put("/api/admin/users/:id/communities", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const userId = req.params.id as string;
      const { communityIds } = req.body ?? {};
      if (!Array.isArray(communityIds) || communityIds.length > 200 || !communityIds.every((id) => typeof id === "string" && id.length > 0)) {
        return void res.status(400).json({ error: "communityIds must be an array of at most 200 ids" });
      }
      const existing = await storage.getUserById(userId);
      if (!existing) {
        return void res.status(404).json({ error: "User not found" });
      }
      if (!PROPERTY_ASSIGNABLE_ROLES.has(existing.role)) {
        return void res.status(400).json({ error: "Properties can only be set for crew supervisors, account managers and property managers." });
      }
      const properties = await storage.replaceUserCommunities(userId, communityIds);
      res.json({ properties });
    } catch (error) {
      if (error && (error as any).name === "PropertyNotFoundError") {
        return void res.status(400).json({ error: (error as Error).message });
      }
      console.error("Replace user communities error:", error);
      res.status(500).json({ error: "Failed to update user properties" });
    }
  }));

  app.delete("/api/admin/users/:id", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const userId = req.params.id as string;
      if (userId === req.session.userId) {
        return void res.status(400).json({ error: "Cannot delete yourself" });
      }
      const user = await storage.getUserById(userId);
      if (!user) {
        return void res.status(404).json({ error: "User not found" });
      }
      await storage.deleteUser(userId);
      await storage.revokeUserSessions(userId);
      await storage.removeAllPushTokens(userId);
      res.json({ message: "User deleted" });
    } catch (error) {
      console.error("Delete user error:", error);
      res.status(500).json({ error: "Failed to delete user" });
    }
  }));

  app.get("/api/users/:id/communities", requireAdmin, route(async (req: Request, res: Response) => {
    try {
      const comms = await storage.getUserCommunitiesList(req.params.id as string);
      res.json(comms);
    } catch (error) {
      console.error("Get user communities error:", error);
      res.status(500).json({ error: "Failed to fetch user communities" });
    }
  }));

  /* ── Status toggle (admin, PM, HOA Admin) ───────────────────────────────── */
  app.put("/api/users/:id/status", requireAuth, route(async (req: Request, res: Response) => {
    try {
      const user = await storage.getUserById(req.session.userId!);
      if (!user) return void res.status(401).json({ error: "Not authenticated" });
      const actor = policy.actorFromUser(user);
      if (!policy.canManageUserStatus(actor)) {
        return void res.status(403).json({ error: "Not authorized" });
      }
      const targetUser = await storage.getUserById(req.params.id as string);
      if (!targetUser) return void res.status(404).json({ error: "User not found" });
      if (req.params.id === req.session.userId) {
        return void res.status(400).json({ error: "Cannot change your own status" });
      }
      const access = await policy.portalTargetAccess(actor, targetUser, "status");
      if (access === "no_community" || access === "not_in_community") {
        return void res.status(403).json({ error: "User is not in your community" });
      }
      if (access === "hoa_member_only") {
        return void res.status(403).json({ error: "HOA Admins can only manage HOA Members" });
      }
      const { isActive } = req.body;
      if (typeof isActive !== "boolean") {
        return void res.status(400).json({ error: "isActive (boolean) is required" });
      }
      if (isActive && targetUser.isActive === false && targetUser.hoaCommunityId) {
        const limitCheck = await checkHoaLimits(targetUser.hoaCommunityId, targetUser.role, targetUser.id);
        if (limitCheck) return void res.status(400).json({ error: limitCheck });
      }
      const updated = await storage.updateUserStatus(req.params.id as string, isActive);
      if (!updated) return void res.status(404).json({ error: "User not found" });
      if (!isActive) {
        await storage.revokeUserSessions(req.params.id as string);
        await storage.removeAllPushTokens(req.params.id as string);
      }
      const { password: _, ...safeUser } = updated;
      res.json(safeUser);
    } catch (error) {
      console.error("Update user status error:", error);
      res.status(500).json({ error: "Failed to update user status" });
    }
  }));
}
