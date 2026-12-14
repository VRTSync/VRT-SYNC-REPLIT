import { eq, and, desc, asc, ne, inArray, gte, lte, lt, gt, isNotNull, isNull, ilike, or, sql, count, getTableColumns } from "drizzle-orm";
export * from "./scheduleStorage";
import { todayInDenver } from "./scheduleDates";
import { db, pool } from "./db";
import { actorFromUser, canReadTask, canHoldContract } from "./policy";
import { isContractorSide } from "./auth";
import { getAssetTypeCache } from "./assetTypeCache";
import {
  users, communities, communityMembers, tasks, taskCompletions, attachments, pushTokens,
  assets, assetProperties, taskLinks, mapLayers, offlinePacks, taskTemplates, templateRuns,
  taskSchedules, scheduleRuns, scheduleRunItems, serviceSchedules, serviceVisits, assetNotes,
  notifications, driveFolders, driveFiles, invoices, contracts, contacts, pushTickets,
  assetAttachments,
  organizations, branchGroups, branchGroupMembers, branchGroupSets,
  waterSavingsScenarios,
  type User, type InsertUser, type Community, type CommunityMember,
  type Task, type TaskCompletion, type Attachment, type PushToken,
  type Asset, type AssetProperty, type TaskLink, type MapLayer as StoredMapLayer, type OfflinePack,
  type TaskTemplate, type TemplateRun,
  type TaskSchedule, type ScheduleRun, type ScheduleRunItem,
  type ServiceSchedule, type ServiceVisit, type AssetNote, type Notification,
  type DriveFolder, type DriveFile, type Invoice, type Contract,
  type Contact, type InsertContact, type PushTicket,
  type AssetAttachment,
  type TaskPageViewModel, type TaskPageTaskItem, type TaskPageCompletionItem,
  type Organization, type NewOrganization,
  type BranchGroup, type NewBranchGroup, type BranchGroupSet, type NewBranchGroupSet,
  type WaterSavingsScenario, type InsertWaterSavingsScenario,
  userRoleEnum,
  companies, normalizeCompanyName, type Company,
} from "@workspace/db";
import {
  resolveXeriscapePolygons,
  type XeriscapePolygonResolution,
} from "./xeriscapePolygonResolver";

// featureCount is an internal cache, not an addition to existing layer responses.
type MapLayer = Omit<StoredMapLayer, "featureCount">;
const { featureCount: cachedFeatureCount, ...publicLayerColumns } = getTableColumns(mapLayers);

export async function createUser(data: InsertUser & { mustChangePassword?: boolean }): Promise<User> {
  const [user] = await db.insert(users).values(data).returning();
  return user;
}

export async function getUserById(id: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.id, id));
  return user;
}

export async function revokeUserSessions(userId: string, exceptSid?: string): Promise<void> {
  await pool.query(
    "DELETE FROM user_sessions WHERE sess->>'userId' = $1" +
      (exceptSid !== undefined ? " AND sid <> $2" : ""),
    exceptSid !== undefined ? [userId, exceptSid] : [userId],
  );
}

export async function removeAllPushTokens(userId: string): Promise<void> {
  await db.delete(pushTokens).where(eq(pushTokens.userId, userId));
}

export async function getUserByUsername(username: string): Promise<User | undefined> {
  const [user] = await db.select().from(users).where(eq(users.username, username));
  return user;
}

export async function getUserByUsernameCaseInsensitive(username: string, excludeUserId?: string): Promise<User | undefined> {
  const lower = username.trim().toLowerCase();
  const cond = excludeUserId
    ? and(sql`lower(${users.username}) = ${lower}`, ne(users.id, excludeUserId))
    : sql`lower(${users.username}) = ${lower}`;
  const [user] = await db.select().from(users).where(cond);
  return user;
}

export async function getAllContractors(): Promise<User[]> {
  return db.select().from(users).where(eq(users.role, "contractor"));
}

export async function createCommunity(data: { name: string; description?: string }): Promise<Community> {
  const [community] = await db.insert(communities).values(data).returning();
  return community;
}

export async function getCommunities(): Promise<Community[]> {
  return db.select().from(communities).orderBy(communities.name);
}

export async function getCommunityById(id: string): Promise<Community | undefined> {
  const [community] = await db.select().from(communities).where(eq(communities.id, id));
  return community;
}

export async function updateCommunity(id: string, data: { name?: string; description?: string | null }): Promise<Community | undefined> {
  const [updated] = await db.update(communities).set(data).where(eq(communities.id, id)).returning();
  return updated;
}

export async function lockCommunityForMapCreator(id: string, lockedBy: string): Promise<Community | undefined> {
  const [updated] = await db.update(communities)
    .set({ isMapCreatorLocked: true, mapCreatorLockedAt: new Date(), mapCreatorLockedBy: lockedBy })
    .where(eq(communities.id, id))
    .returning();
  return updated;
}

export async function unlockCommunityForMapCreator(id: string): Promise<Community | undefined> {
  const [updated] = await db.update(communities)
    .set({ isMapCreatorLocked: false, mapCreatorLockedAt: null, mapCreatorLockedBy: null })
    .where(eq(communities.id, id))
    .returning();
  return updated;
}

export async function addCommunityMember(communityId: string, userId: string): Promise<CommunityMember> {
  const [member] = await db.insert(communityMembers).values({ communityId, userId }).returning();
  return member;
}

export async function removeCommunityMember(communityId: string, userId: string): Promise<void> {
  await db.delete(communityMembers).where(
    and(eq(communityMembers.communityId, communityId), eq(communityMembers.userId, userId))
  );
}

export async function getUserCommunities(userId: string): Promise<(CommunityMember & { community: Community })[]> {
  const members = await db.select().from(communityMembers)
    .innerJoin(communities, eq(communityMembers.communityId, communities.id))
    .where(eq(communityMembers.userId, userId));
  return members.map(m => ({ ...m.community_members, community: m.communities }));
}

export async function getCommunityMembers(communityId: string): Promise<(CommunityMember & { user: User; companyName: string | null })[]> {
  const members = await db.select().from(communityMembers)
    .innerJoin(users, eq(communityMembers.userId, users.id))
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(eq(communityMembers.communityId, communityId));
  return members.map(m => ({ ...m.community_members, user: m.users, companyName: m.companies?.name ?? null }));
}

export class WorkValidationError extends Error {
  readonly status = 400;
}

export async function validateContractorCompany(id: string, database: Pick<typeof db, "select"> = db): Promise<string> {
  const [company] = await database.select().from(companies).where(eq(companies.id, id));
  if (!company?.isActive || company.kind !== "contractor") throw new WorkValidationError("Company must be an active contractor");
  return company.id;
}

export async function validateTaskAssignee(communityId: string, assignedTo: string, database: Pick<typeof db, "select"> = db): Promise<User> {
  const [assignee] = await database.select().from(users).where(eq(users.id, assignedTo));
  const [member] = await database.select().from(communityMembers).where(and(
    eq(communityMembers.communityId, communityId), eq(communityMembers.userId, assignedTo),
  ));
  if (!assignee?.isActive || assignee.role !== "contractor" || !assignee.companyId || !member) {
    throw new WorkValidationError("Assignee must be a contractor with a company in this community");
  }
  const [company] = await database.select().from(companies).where(eq(companies.id, assignee.companyId));
  if (!company?.isActive || company.kind !== "contractor") {
    throw new WorkValidationError("Assignee must be a contractor with a company in this community");
  }
  return assignee;
}

export async function resolveTaskContractorCompany(
  communityId: string, assignedTo?: string | null, explicitCompanyId?: string | null,
  database: Pick<typeof db, "select"> = db,
): Promise<string | null> {
  if (assignedTo) {
    const [assignee] = await database.select().from(users).where(eq(users.id, assignedTo));
    if (assignee?.role !== "contractor" || !assignee.companyId) {
      throw new WorkValidationError("Assignee must be a contractor with a company");
    }
    await validateTaskAssignee(communityId, assignedTo, database);
    return assignee.companyId;
  }
  if (explicitCompanyId) return validateContractorCompany(explicitCompanyId, database);
  const holders = await database.select({ companyId: contracts.contractorCompanyId }).from(contracts)
    .where(and(eq(contracts.communityId, communityId), eq(contracts.isActive, true)));
  if (!holders.length || holders.some(h => !h.companyId)) return null;
  const ids = [...new Set(holders.map(h => h.companyId!))];
  if (ids.length !== 1) return null;
  const [company] = await database.select().from(companies).where(eq(companies.id, ids[0]));
  return company?.isActive && company.kind === "contractor" ? company.id : null;
}

export function toTaskView<T extends object>(task: T, viewer: { role: string }): T {
  return viewer.role === "contractor" ? { ...task, estimateCents: null } : task;
}

/** Preserve bundle shapes, redacting task projections as well as full task rows. */
export function toTaskResponse<T>(value: T, viewer: { role: string }): T {
  if (viewer.role !== "contractor" || value === null || typeof value !== "object" || value instanceof Date) return value;
  if (Array.isArray(value)) return value.map(item => toTaskResponse(item, viewer)) as T;
  const record = value as Record<string, unknown>;
  const result = Object.fromEntries(Object.entries(record).map(([key, item]) => [key, toTaskResponse(item, viewer)]));
  return ("id" in record && (record.type === "task" || ("title" in record && ("status" in record || "completedAt" in record)))
    ? toTaskView(result, viewer) : result) as T;
}

export async function createTask(data: {
  communityId: string;
  title: string;
  description?: string;
  status?: "pending" | "in_progress" | "completed" | "submitted" | "acknowledged";
  priority?: "low" | "medium" | "high" | "urgent";
  latitude?: number;
  longitude?: number;
  address?: string;
  assignedTo?: string;
  contractorCompanyId?: string | null;
  createdBy: string;
  startDate?: Date;
  dueDate?: Date;
  ticketType?: string;
  windowStart?: string;
  windowEnd?: string;
  origin?: string;
  category?: string;
}, database: Pick<typeof db, "select" | "insert"> = db): Promise<Task> {
  const contractorCompanyId = await resolveTaskContractorCompany(data.communityId, data.assignedTo, data.contractorCompanyId, database);
  const [task] = await database.insert(tasks).values({ ...data, contractorCompanyId }).returning();
  return task;
}

export async function createHoaTaskWithLink(data: Parameters<typeof createTask>[0], assetId?: string): Promise<Task> {
  return db.transaction(async tx => {
    const task = await createTask(data, tx);
    if (assetId) await tx.insert(taskLinks).values({ taskId: task.id, linkType: "asset", assetId,
      latitude: data.latitude, longitude: data.longitude });
    return task;
  });
}

export async function completeTaskAtomically(
  taskId: string, expectedVersion: number, data: Omit<Parameters<typeof createTaskCompletion>[0], "taskId">,
) {
  return db.transaction(async tx => {
    const [task] = await tx.update(tasks).set({ status: "completed", version: expectedVersion + 1, updatedAt: new Date() })
      .where(and(eq(tasks.id, taskId), eq(tasks.version, expectedVersion))).returning();
    if (!task) return null;
    const [completion] = await tx.insert(taskCompletions).values({ ...data, taskId }).returning();
    return { task, completion };
  });
}

export async function getTaskById(id: string): Promise<Task | undefined> {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, id));
  return task;
}

export async function getAllTasks(): Promise<Task[]> {
  return db.select().from(tasks).orderBy(desc(tasks.createdAt));
}

export async function getTasksByCommunity(communityId: string): Promise<Task[]> {
  return db.select().from(tasks)
    .where(eq(tasks.communityId, communityId))
    .orderBy(desc(tasks.createdAt));
}

export async function enrichTasksWithAssigneeName(taskList: Task[]): Promise<(Task & { assignedToName: string | null })[]> {
  const assigneeIds = [...new Set(taskList.map(t => t.assignedTo).filter((id): id is string => !!id))];
  const assigneeMap = new Map<string, string>();
  if (assigneeIds.length > 0) {
    const assignees = await db.select({ id: users.id, displayName: users.displayName })
      .from(users)
      .where(inArray(users.id, assigneeIds));
    assignees.forEach(a => assigneeMap.set(a.id, a.displayName));
  }
  return taskList.map(t => ({
    ...t,
    assignedToName: t.assignedTo ? (assigneeMap.get(t.assignedTo) ?? null) : null,
  }));
}

export async function getTasksDueInRange(from: Date, to: Date): Promise<Task[]> {
  return db.select().from(tasks)
    .where(and(
      gte(tasks.dueDate, from),
      lt(tasks.dueDate, to),
      ne(tasks.status, 'completed'),
      isNotNull(tasks.assignedTo),
    ));
}

/** Read the live company and membership on every query; absent scope never grants work. */
function managerTaskScope(userId: string) {
  return sql`EXISTS (SELECT 1 FROM users manager JOIN community_members m ON m.user_id = manager.id
    WHERE manager.id = ${userId} AND manager.role = 'contractor_manager'
    AND manager.company_id = ${tasks.contractorCompanyId} AND m.community_id = ${tasks.communityId})`;
}

async function contractorTaskScope(userId: string) {
  const user = await getUserById(userId);
  return user?.role === "contractor_manager" ? managerTaskScope(userId) : eq(tasks.assignedTo, userId);
}

export async function getCompanyCrew(communityId: string, companyId: string) {
  return db.select({ id: users.id, displayName: users.displayName }).from(users)
    .innerJoin(communityMembers, eq(communityMembers.userId, users.id))
    .innerJoin(companies, eq(companies.id, users.companyId))
    .where(and(eq(communityMembers.communityId, communityId), eq(users.companyId, companyId),
      eq(users.role, "contractor"), eq(users.isActive, true), eq(companies.isActive, true),
      eq(companies.kind, "contractor"))).orderBy(users.displayName);
}

export async function getTasksForUser(userId: string, communityId?: string): Promise<Task[]> {
  const user = await getUserById(userId);
  if (user?.role === "contractor_manager") {
    return db.select().from(tasks).where(and(
      await contractorTaskScope(userId),
      communityId ? eq(tasks.communityId, communityId) : undefined,
    )).orderBy(desc(tasks.createdAt));
  }
  const membership = user?.role === "contractor"
    ? sql`EXISTS (SELECT 1 FROM community_members m WHERE m.community_id = ${tasks.communityId} AND m.user_id = ${userId})`
    : undefined;
  if (communityId) {
    return db.select().from(tasks)
      .where(and(
        eq(tasks.communityId, communityId),
        eq(tasks.assignedTo, userId),
        membership
      ))
      .orderBy(desc(tasks.createdAt));
  }
  return db.select().from(tasks)
    .where(and(eq(tasks.assignedTo, userId),
      membership))
    .orderBy(desc(tasks.createdAt));
}

export async function deleteTask(id: string): Promise<boolean> {
  const result = await db.delete(tasks).where(eq(tasks.id, id)).returning();
  return result.length > 0;
}

export async function updateTask(id: string, expectedVersion: number, data: Partial<{
  title: string;
  description: string | null;
  status: "pending" | "in_progress" | "completed" | "submitted" | "acknowledged";
  priority: "low" | "medium" | "high" | "urgent";
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  assignedTo: string | null;
  contractorCompanyId: string | null;
  startDate: Date | null;
  dueDate: Date | null;
  ticketType: string | null;
  windowStart: string | null;
  windowEnd: string | null;
}>): Promise<Task | null> {
  const existing = await getTaskById(id);
  if (!existing || existing.version !== expectedVersion) return null;
  if (data.contractorCompanyId != null) await validateContractorCompany(data.contractorCompanyId);
  if (data.assignedTo) {
    const assignee = await validateTaskAssignee(existing.communityId, data.assignedTo);
    if (data.contractorCompanyId != null && data.contractorCompanyId !== assignee.companyId) {
      throw new WorkValidationError("Assignee works for a different contractor");
    }
    if (existing.contractorCompanyId && existing.contractorCompanyId !== assignee.companyId &&
        data.contractorCompanyId !== assignee.companyId) {
      throw new WorkValidationError("Assignee works for a different contractor");
    }
    data = { ...data, contractorCompanyId: assignee.companyId };
  } else if (data.contractorCompanyId !== undefined && existing.assignedTo && data.assignedTo === undefined) {
    const assignee = await getUserById(existing.assignedTo);
    if (assignee?.companyId !== data.contractorCompanyId) data = { ...data, assignedTo: null };
  }
  const setData: Record<string, unknown> = { version: expectedVersion + 1, updatedAt: new Date() };
  const allowedKeys = [
    "title", "description", "ticketType", "priority", "assignedTo",
    "startDate", "dueDate", "windowStart", "windowEnd", "address",
    "latitude", "longitude", "status", "contractorCompanyId",
  ] as const;
  for (const key of allowedKeys) {
    if (Object.hasOwn(data, key) && data[key] !== undefined) setData[key] = data[key];
  }
  if (data.status === 'acknowledged') {
    setData.acknowledgedAt = new Date();
  }
  const [updated] = await db.update(tasks)
    .set(setData)
    .where(and(eq(tasks.id, id), eq(tasks.version, expectedVersion)))
    .returning();
  return updated || null;
}

export async function createTaskCompletion(data: {
  taskId: string;
  completedBy: string;
  notes?: string;
  employeeSignOffName: string;
  timeSpentMinutes?: number;
  materialsUsed?: string;
  followUpNeeded?: string;
}): Promise<TaskCompletion> {
  const [completion] = await db.insert(taskCompletions).values(data).returning();
  return completion;
}

export async function getTaskCompletions(taskId: string): Promise<TaskCompletion[]> {
  return db.select().from(taskCompletions)
    .where(eq(taskCompletions.taskId, taskId))
    .orderBy(desc(taskCompletions.completedAt));
}

export async function createAttachment(data: {
  taskCompletionId?: string | null;
  taskId?: string | null;
  assetId?: string | null;
  fileRef: string;
  url: string;
  uploadedBy: string;
  idempotencyKey: string;
}): Promise<Attachment> {
  const [attachment] = await db.insert(attachments).values(data).returning();
  return attachment;
}

export async function getAttachmentsByAssetId(assetId: string): Promise<Attachment[]> {
  return db.select().from(attachments)
    .where(eq(attachments.assetId, assetId))
    .orderBy(desc(attachments.createdAt));
}

export async function getAttachmentByAssetIdAndIdempotencyKey(assetId: string, idempotencyKey: string): Promise<Attachment | null> {
  const [row] = await db.select().from(attachments).where(
    and(eq(attachments.assetId, assetId), eq(attachments.idempotencyKey, idempotencyKey))
  );
  return row ?? null;
}

export async function getAttachmentsByTaskId(taskId: string): Promise<Attachment[]> {
  return db.select().from(attachments)
    .where(and(eq(attachments.taskId, taskId), isNull(attachments.taskCompletionId)))
    .orderBy(desc(attachments.createdAt));
}

/** Apply task ownership before the community-level file ACL for account managers. */
export async function canManagerReadTaskObject(userId: string, objectPath: string): Promise<boolean> {
  const linked = await db.select({ taskId: attachments.taskId, completionTaskId: taskCompletions.taskId })
    .from(attachments).leftJoin(taskCompletions, eq(taskCompletions.id, attachments.taskCompletionId))
    .where(or(eq(attachments.fileRef, objectPath), eq(attachments.url, objectPath)));
  for (const row of linked) {
    for (const taskId of [row.taskId, row.completionTaskId]) {
      if (taskId && !(await canUserAccessTask(userId, taskId)).allowed) return false;
    }
  }
  return true;
}

export async function getAttachmentByIdempotencyKey(taskCompletionId: string, idempotencyKey: string): Promise<Attachment | null> {
  const [row] = await db.select().from(attachments).where(
    and(eq(attachments.taskCompletionId, taskCompletionId), eq(attachments.idempotencyKey, idempotencyKey))
  );
  return row || null;
}

export async function getAttachmentByTaskIdAndIdempotencyKey(taskId: string, idempotencyKey: string): Promise<Attachment | null> {
  const [row] = await db.select().from(attachments).where(
    and(eq(attachments.taskId, taskId), eq(attachments.idempotencyKey, idempotencyKey))
  );
  return row || null;
}

export async function getCompletionById(completionId: string): Promise<TaskCompletion | undefined> {
  const [row] = await db.select().from(taskCompletions).where(eq(taskCompletions.id, completionId));
  return row;
}

export async function getAttachmentsByCompletion(taskCompletionId: string): Promise<Attachment[]> {
  return db.select().from(attachments)
    .where(eq(attachments.taskCompletionId, taskCompletionId))
    .orderBy(desc(attachments.createdAt));
}

export async function registerPushToken(userId: string, token: string, platform: string, deviceId: string): Promise<PushToken> {
  const existing = await db.select().from(pushTokens)
    .where(and(eq(pushTokens.userId, userId), eq(pushTokens.deviceId, deviceId)));
  if (existing.length > 0) {
    const [updated] = await db.update(pushTokens)
      .set({ token, platform, updatedAt: new Date() })
      .where(eq(pushTokens.id, existing[0].id))
      .returning();
    return updated;
  }
  const [created] = await db.insert(pushTokens).values({ userId, token, platform, deviceId }).returning();
  return created;
}

export async function removePushTokenByDevice(userId: string, deviceId: string): Promise<void> {
  await db.delete(pushTokens).where(and(eq(pushTokens.userId, userId), eq(pushTokens.deviceId, deviceId)));
}

export async function removePushToken(userId: string, token: string): Promise<void> {
  await db.delete(pushTokens).where(and(eq(pushTokens.userId, userId), eq(pushTokens.token, token)));
}

export async function getTokensForUser(userId: string): Promise<PushToken[]> {
  return db.select().from(pushTokens).where(eq(pushTokens.userId, userId));
}

export async function pruneInvalidToken(token: string): Promise<void> {
  await db.delete(pushTokens).where(eq(pushTokens.token, token));
}

export async function getCompletedTasksWithDetails(communityId: string) {
  const completedTasks = await db.select().from(tasks)
    .where(and(eq(tasks.communityId, communityId), eq(tasks.status, 'completed')))
    .orderBy(desc(tasks.updatedAt));

  const result = await Promise.all(
    completedTasks.map(async (task) => {
      const completions = await getTaskCompletions(task.id);
      const completionsWithAttachments = await Promise.all(
        completions.map(async (c) => {
          const atts = await getAttachmentsByCompletion(c.id);
          return { ...c, attachments: atts };
        }),
      );
      return {
        id: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        address: task.address,
        completions: completionsWithAttachments,
      };
    }),
  );
  return result;
}

export async function isUserMemberOfCommunity(userId: string, communityId: string): Promise<boolean> {
  const [row] = await db.select().from(communityMembers)
    .where(and(eq(communityMembers.userId, userId), eq(communityMembers.communityId, communityId)));
  return !!row;
}

/** Storage-internal compatibility helper; routes must use policy.canReadTask instead. */
export async function canUserAccessTask(userId: string, taskId: string): Promise<{ allowed: boolean; task: Task | undefined }> {
  const [[task], [user]] = await Promise.all([
    db.select().from(tasks).where(eq(tasks.id, taskId)),
    db.select().from(users).where(eq(users.id, userId)),
  ]);
  if (!task) return { allowed: false, task: undefined };
  if (!user) return { allowed: false, task };
  return { allowed: await canReadTask(actorFromUser(user), task), task };
}

export async function getAllUsers(): Promise<User[]> {
  const rows = await db.select({ user: users, companyName: companies.name }).from(users)
    .leftJoin(companies, eq(users.companyId, companies.id)).orderBy(users.displayName);
  return rows.map(r => ({ ...r.user, companyName: r.companyName }));
}

export async function getUsersByCommunity(communityId: string): Promise<User[]> {
  const rows = await db.select({ user: users, companyName: companies.name }).from(users)
    .leftJoin(companies, eq(users.companyId, companies.id))
    .where(eq(users.hoaCommunityId, communityId))
    .orderBy(users.displayName);
  return rows.map(r => ({ ...r.user, companyName: r.companyName }));
}

export async function getClientUsersByOrg(organizationId: string): Promise<{
  id: string; username: string; displayName: string | null; role: string;
  isActive: boolean | null; createdAt: Date | null; organizationId: string | null;
}[]> {
  return db.select({
    id: users.id,
    username: users.username,
    displayName: users.displayName,
    role: users.role,
    isActive: users.isActive,
    createdAt: users.createdAt,
    organizationId: users.organizationId,
  }).from(users)
    .where(and(inArray(users.role, ["client_admin", "commercial_viewer"]), eq(users.organizationId, organizationId)))
    .orderBy(users.username);
}

/**
 * Return active contractor and contractor_manager users who belong to the
 * contractor company of a currently active contract for a community (or are
 * named directly by a legacy user-held contract) and are members of that
 * community. A contract is current only when today is within its inclusive
 * start/end date range.
 * DISTINCT is important because a contractor may match more than one active
 * contract for the same community.
 */
export async function getActiveContractorUserIdsForCommunity(communityId: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ userId: users.id })
    .from(contracts)
    .innerJoin(
      users,
      or(
        and(isNotNull(contracts.contractorCompanyId), eq(users.companyId, contracts.contractorCompanyId)),
        and(isNotNull(contracts.contractorUserId), eq(users.id, contracts.contractorUserId)),
      ),
    )
    .innerJoin(
      communityMembers,
      and(
        eq(communityMembers.communityId, communityId),
        eq(communityMembers.userId, users.id),
      ),
    )
    .where(and(
      eq(contracts.communityId, communityId),
      eq(contracts.isActive, true),
      lte(contracts.startDate, sql`CURRENT_DATE`),
      gte(contracts.endDate, sql`CURRENT_DATE`),
      inArray(users.role, ["contractor", "contractor_manager"]),
      eq(users.isActive, true),
    ));
  return rows.map((row) => row.userId);
}

export async function updateUserProfile(
  userId: string,
  updates: { username?: string; displayName?: string; password?: string; companyId?: string | null; mustChangePassword?: boolean },
): Promise<User | null> {
  if (Object.keys(updates).length === 0) {
    const [existing] = await db.select().from(users).where(eq(users.id, userId));
    return existing || null;
  }
  const [updated] = await db.update(users)
    .set(updates)
    .where(eq(users.id, userId))
    .returning();
  return updated || null;
}

export async function updateUserStatus(userId: string, isActive: boolean): Promise<User | null> {
  const [updated] = await db.update(users)
    .set({ isActive })
    .where(eq(users.id, userId))
    .returning();
  return updated || null;
}

export async function updateUserRole(userId: string, role: string, hoaCommunityId?: string | null, companyId?: string | null): Promise<User | null> {
  return db.transaction(async tx => {
    const [old] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    if (!old) return null;
    const isHoa = role === "hoa_admin" || role === "hoa_member";
    const wasHoa = old.role === "hoa_admin" || old.role === "hoa_member";
    const desiredCompany = isContractorSide(role) || role === "property_manager"
      ? (companyId === undefined ? (old.role === role || (isContractorSide(old.role) && isContractorSide(role)) ? old.companyId : null) : companyId)
      : null;
    const [updated] = await tx.update(users)
      .set({ role: role as User["role"], hoaCommunityId: isHoa ? hoaCommunityId ?? null : null, companyId: desiredCompany })
      .where(eq(users.id, userId)).returning();
    if (isHoa || wasHoa) {
      await tx.delete(communityMembers).where(and(eq(communityMembers.userId, userId),
        isHoa && hoaCommunityId ? ne(communityMembers.communityId, hoaCommunityId) : undefined));
    }
    if (isHoa && hoaCommunityId) {
      await tx.insert(communityMembers).values({ userId, communityId: hoaCommunityId }).onConflictDoNothing();
    }
    return updated;
  });
}

export async function getCompanyById(id: string): Promise<Company | undefined> {
  const [company] = await db.select().from(companies).where(eq(companies.id, id));
  return company;
}

export async function listCompanies(options: { search?: string; kind?: Company["kind"]; includeInactive?: boolean } = {}) {
  const search = options.search ? normalizeCompanyName(options.search) : null;
  // position() treats '%' and '_' literally, unlike an unescaped LIKE.
  return db.select({
    id: companies.id, name: companies.name, kind: companies.kind, isActive: companies.isActive,
    userCount: sql<number>`(select count(*)::integer from users company_users where company_users.company_id = companies.id)`,
  }).from(companies).where(and(
    options.includeInactive ? undefined : eq(companies.isActive, true),
    options.kind ? eq(companies.kind, options.kind) : undefined,
    search ? sql`position(${search} in ${companies.normalizedName}) > 0` : undefined,
  )).orderBy(companies.name);
}

export async function findSimilarCompanies(name: string, kind: Company["kind"]): Promise<Company[]> {
  const normalized = normalizeCompanyName(name);
  return db.select().from(companies).where(and(eq(companies.kind, kind),
    or(eq(companies.normalizedName, normalized),
      sql`position(${normalized} in ${companies.normalizedName}) > 0`,
      sql`position(${companies.normalizedName} in ${normalized}) > 0`))).orderBy(companies.name);
}

export async function createCompany(name: string, kind: Company["kind"]): Promise<Company> {
  const [company] = await db.insert(companies).values({ name: name.trim(), normalizedName: normalizeCompanyName(name), kind }).returning();
  return company;
}

export async function updateCompany(id: string, updates: { name?: string; isActive?: boolean }): Promise<Company | undefined> {
  const [company] = await db.update(companies).set({
    ...(updates.name === undefined ? {} : { name: updates.name.trim(), normalizedName: normalizeCompanyName(updates.name) }),
    ...(updates.isActive === undefined ? {} : { isActive: updates.isActive }),
  }).where(eq(companies.id, id)).returning();
  return company;
}

export async function setUserCompany(userId: string, companyId: string | null): Promise<User | undefined> {
  const [user] = await db.update(users).set({ companyId }).where(eq(users.id, userId)).returning();
  return user;
}

export async function getCompanyUserIds(companyId: string): Promise<string[]> {
  const rows = await db.select({ id: users.id }).from(users)
    .where(and(eq(users.companyId, companyId), eq(users.isActive, true)));
  return rows.map(r => r.id);
}

export async function countActiveCompanyUsers(companyId: string): Promise<number> {
  const [row] = await db.select({ total: count() }).from(users)
    .where(and(eq(users.companyId, companyId), eq(users.isActive, true)));
  return Number(row?.total ?? 0);
}

export async function countCurrentCompanyContracts(companyId: string, today = todayInDenver()): Promise<number> {
  const [row] = await db.select({ total: count() }).from(contracts)
    .where(and(
      eq(contracts.contractorCompanyId, companyId),
      eq(contracts.isActive, true),
      gte(contracts.endDate, today),
    ));
  return Number(row?.total ?? 0);
}

export async function removeCompanyCommunityMembers(communityId: string, companyId: string): Promise<{ removed: number }> {
  const removed = await db.delete(communityMembers).where(and(
    eq(communityMembers.communityId, communityId),
    inArray(communityMembers.userId, db.select({ id: users.id }).from(users).where(eq(users.companyId, companyId))),
  )).returning({ id: communityMembers.id });
  return { removed: removed.length };
}

export class PropertyNotFoundError extends Error {
  readonly status = 400;
  constructor() {
    super("Property not found");
    this.name = "PropertyNotFoundError";
  }
}

/** User, company label and initial property/HOA memberships commit or roll back together. */
export async function createAdminUser(
  data: typeof users.$inferInsert,
  communityIds?: string[],
): Promise<User & { communityCount: number }> {
  return db.transaction(async tx => {
    const uniqueCommunityIds = communityIds ? [...new Set(communityIds)] : [];
    if (uniqueCommunityIds.length > 0) {
      const existingComms = await tx.select({ id: communities.id })
        .from(communities)
        .where(inArray(communities.id, uniqueCommunityIds));
      if (existingComms.length !== uniqueCommunityIds.length) {
        throw new PropertyNotFoundError();
      }
    }
    const [user] = await tx.insert(users).values(data).returning();
    let communityCount = 0;
    if ((user.role === "hoa_admin" || user.role === "hoa_member") && user.hoaCommunityId) {
      await tx.insert(communityMembers).values({ userId: user.id, communityId: user.hoaCommunityId }).onConflictDoNothing();
      communityCount = 1;
    } else if (uniqueCommunityIds.length > 0) {
      await tx.insert(communityMembers)
        .values(uniqueCommunityIds.map(communityId => ({ userId: user.id, communityId })))
        .onConflictDoNothing();
      communityCount = uniqueCommunityIds.length;
    }
    return { ...user, communityCount };
  });
}

export async function replaceUserCommunities(
  userId: string,
  communityIds: string[],
): Promise<{ id: string; name: string }[]> {
  return db.transaction(async tx => {
    const uniqueIds = [...new Set(communityIds)];
    let found: { id: string; name: string }[] = [];
    if (uniqueIds.length > 0) {
      found = await tx.select({ id: communities.id, name: communities.name })
        .from(communities)
        .where(inArray(communities.id, uniqueIds))
        .orderBy(asc(communities.name));
      if (found.length !== uniqueIds.length) {
        throw new PropertyNotFoundError();
      }
    }
    await tx.delete(communityMembers).where(eq(communityMembers.userId, userId));
    if (uniqueIds.length > 0) {
      await tx.insert(communityMembers)
        .values(uniqueIds.map(communityId => ({ userId, communityId })))
        .onConflictDoNothing();
    }
    return found;
  });
}

export async function getAdminUsersOverview() {
  const today = todayInDenver();
  const [allUsers, allMemberships, allCompanies, allOrganizations, allCommunities, activeCurrentContracts] = await Promise.all([
    db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
      role: users.role,
      isActive: users.isActive,
      createdAt: users.createdAt,
      mustChangePassword: users.mustChangePassword,
      companyId: users.companyId,
      hoaCommunityId: users.hoaCommunityId,
      organizationId: users.organizationId,
    }).from(users),
    db.select({
      userId: communityMembers.userId,
      communityId: communities.id,
      communityName: communities.name,
    })
      .from(communityMembers)
      .innerJoin(communities, eq(communityMembers.communityId, communities.id))
      .orderBy(asc(communities.name)),
    db.select({
      id: companies.id,
      name: companies.name,
      kind: companies.kind,
      isActive: companies.isActive,
    }).from(companies).orderBy(asc(companies.name)),
    db.select({
      id: organizations.id,
      name: organizations.name,
    }).from(organizations).orderBy(asc(organizations.name)),
    db.select({
      id: communities.id,
      name: communities.name,
    }).from(communities).orderBy(asc(communities.name)),
    db.select({
      contractorCompanyId: contracts.contractorCompanyId,
    })
      .from(contracts)
      .where(and(
        isNotNull(contracts.contractorCompanyId),
        eq(contracts.isActive, true),
        gte(contracts.endDate, today),
      )),
  ]);

  const companyNameById = new Map(allCompanies.map(c => [c.id, c.name]));
  const orgNameById = new Map(allOrganizations.map(o => [o.id, o.name]));
  const communityNameById = new Map(allCommunities.map(c => [c.id, c.name]));
  const userCountByCompany = new Map<string, number>();
  const activeUserCountByCompany = new Map<string, number>();
  for (const u of allUsers) {
    if (u.companyId) {
      userCountByCompany.set(u.companyId, (userCountByCompany.get(u.companyId) ?? 0) + 1);
      if (u.isActive) {
        activeUserCountByCompany.set(u.companyId, (activeUserCountByCompany.get(u.companyId) ?? 0) + 1);
      }
    }
  }
  const currentContractCountByCompany = new Map<string, number>();
  for (const row of activeCurrentContracts) {
    if (row.contractorCompanyId) {
      currentContractCountByCompany.set(
        row.contractorCompanyId,
        (currentContractCountByCompany.get(row.contractorCompanyId) ?? 0) + 1,
      );
    }
  }

  const propsByUser = new Map<string, { id: string; name: string }[]>();
  for (const m of allMemberships) {
    const list = propsByUser.get(m.userId) ?? [];
    list.push({ id: m.communityId, name: m.communityName });
    propsByUser.set(m.userId, list);
  }

  const propertyRoles = new Set(["contractor", "contractor_manager", "property_manager"]);
  const roleOrder = new Map<string, number>(userRoleEnum.enumValues.map((r, i) => [r, i]));

  const overviewUsers = allUsers
    .map(u => {
      const properties = propertyRoles.has(u.role) ? (propsByUser.get(u.id) ?? []) : [];
      return {
        id: u.id,
        username: u.username,
        displayName: u.displayName,
        role: u.role,
        isActive: u.isActive,
        createdAt: u.createdAt,
        mustChangePassword: u.mustChangePassword,
        hasEmail: u.username.includes("@"),
        companyId: u.companyId ?? null,
        companyName: u.companyId ? (companyNameById.get(u.companyId) ?? null) : null,
        hoaCommunityId: u.hoaCommunityId ?? null,
        hoaCommunityName: u.hoaCommunityId ? (communityNameById.get(u.hoaCommunityId) ?? null) : null,
        organizationId: u.organizationId ?? null,
        organizationName: u.organizationId ? (orgNameById.get(u.organizationId) ?? null) : null,
        properties,
        propertyCount: properties.length,
      };
    })
    .sort((a, b) => {
      const ra = roleOrder.get(a.role) ?? 999;
      const rb = roleOrder.get(b.role) ?? 999;
      if (ra !== rb) return ra - rb;
      return a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" });
    });

  return {
    users: overviewUsers,
    companies: allCompanies.map(c => ({
      ...c,
      userCount: userCountByCompany.get(c.id) ?? 0,
      activeUserCount: activeUserCountByCompany.get(c.id) ?? 0,
      currentContractCount: currentContractCountByCompany.get(c.id) ?? 0,
    })),
    organizations: allOrganizations,
    communities: allCommunities,
  };
}

export async function getHoaUserCountByCommunity(communityId: string, role: string, excludeUserId?: string): Promise<number> {
  const conditions = [
    eq(users.hoaCommunityId, communityId),
    eq(users.role, role as any),
  ];
  if (excludeUserId) {
    conditions.push(ne(users.id, excludeUserId));
  }
  const result = await db.select({ count: sql<number>`count(*)` })
    .from(users)
    .where(and(...conditions));
  return Number(result[0]?.count ?? 0);
}

export async function deleteUser(userId: string): Promise<boolean> {
  await db.delete(communityMembers).where(eq(communityMembers.userId, userId));
  await db.delete(pushTokens).where(eq(pushTokens.userId, userId));
  const result = await db.delete(users).where(eq(users.id, userId)).returning();
  return result.length > 0;
}

export async function addCommunityMembers(communityId: string, userIds: string[]): Promise<{ added: number; skipped: number }> {
  if (!userIds.length) return { added: 0, skipped: 0 };
  // A duplicate must not abort a surrounding user-management transaction.
  const added = await db.insert(communityMembers)
    .values([...new Set(userIds)].map(userId => ({ communityId, userId })))
    .onConflictDoNothing().returning({ id: communityMembers.id });
  return { added: added.length, skipped: userIds.length - added.length };
}

export async function getUserCommunitiesList(userId: string): Promise<Community[]> {
  const rows = await db.select({ community: communities })
    .from(communityMembers)
    .innerJoin(communities, eq(communityMembers.communityId, communities.id))
    .where(eq(communityMembers.userId, userId))
    .orderBy(communities.name);
  return rows.map(r => r.community);
}

/** Card-only counts. Members deliberately stay zero to preserve the legacy UI contract. */
export async function getCommunityCardSummaries(): Promise<Record<string, {
  activeAssetsCount: number; tasksCount: number; mapLayersCount: number; membersCount: number;
}>> {
  const [communityRows, assetRows, taskRows, layerRows] = await Promise.all([
    db.select({ id: communities.id }).from(communities),
    db.select({
      communityId: assets.communityId,
      count: sql<number>`count(*) filter (where ${assets.isArchived} = false)`.mapWith(Number),
    }).from(assets).groupBy(assets.communityId),
    db.select({ communityId: tasks.communityId, count: count() }).from(tasks).groupBy(tasks.communityId),
    db.select({ communityId: mapLayers.communityId, count: count() }).from(mapLayers).groupBy(mapLayers.communityId),
  ]);
  const assetCounts = new Map(assetRows.map(row => [row.communityId, row.count]));
  const taskCounts = new Map(taskRows.map(row => [row.communityId, row.count]));
  const layerCounts = new Map(layerRows.map(row => [row.communityId, row.count]));
  return Object.fromEntries(communityRows.map(({ id }) => [id, {
    activeAssetsCount: assetCounts.get(id) ?? 0,
    tasksCount: taskCounts.get(id) ?? 0,
    mapLayersCount: layerCounts.get(id) ?? 0,
    // getAdminSummary omits membersCount; showing real counts needs separate approval.
    membersCount: 0,
  }]));
}

export async function getAdminSummary(communityId?: string) {
  const communityFilter = communityId ? eq(communities.id, communityId) : undefined;
  const assetCommunityFilter = communityId ? eq(assets.communityId, communityId) : undefined;
  const taskCommunityFilter = communityId ? eq(tasks.communityId, communityId) : undefined;
  const layerCommunityFilter = communityId ? eq(mapLayers.communityId, communityId) : undefined;

  const [[commRes], [activeRes], [archivedRes], [taskRes], [pendingRes], [completedRes], [layerRes]] = await Promise.all([
  db.select({ count: count() }).from(communities).where(communityFilter),
  db.select({ count: count() }).from(assets).where(
    assetCommunityFilter ? and(assetCommunityFilter, eq(assets.isArchived, false)) : eq(assets.isArchived, false)
  ),
  db.select({ count: count() }).from(assets).where(
    assetCommunityFilter ? and(assetCommunityFilter, eq(assets.isArchived, true)) : eq(assets.isArchived, true)
  ),
  db.select({ count: count() }).from(tasks).where(taskCommunityFilter),
  db.select({ count: count() }).from(tasks).where(
    taskCommunityFilter ? and(taskCommunityFilter, eq(tasks.status, 'pending')) : eq(tasks.status, 'pending')
  ),
  db.select({ count: count() }).from(tasks).where(
    taskCommunityFilter ? and(taskCommunityFilter, eq(tasks.status, 'completed')) : eq(tasks.status, 'completed')
  ),
  db.select({ count: count() }).from(mapLayers).where(layerCommunityFilter),
  ]);

  let incompleteAssetsCount = 0;
  const layerStats: { layerId: string; activeAssets: number; archivedAssets: number }[] = [];

  if (communityId) {
    const allActiveAssets = await db.select().from(assets).where(
      and(eq(assets.communityId, communityId), eq(assets.isArchived, false))
    );
    const allProps = allActiveAssets.length > 0
      ? await db.select().from(assetProperties).where(inArray(assetProperties.assetId, allActiveAssets.map(a => a.id)))
      : [];
    const propsByAsset = new Map<string, string[]>();
    allProps.forEach(p => {
      const existing = propsByAsset.get(p.assetId) || [];
      existing.push(p.key);
      propsByAsset.set(p.assetId, existing);
    });

    const allTypes = await getAssetTypeCache();
    const typeMap = new Map(allTypes.map(t => [t.key, t]));
    for (const asset of allActiveAssets) {
      const template = typeMap.get(asset.assetType);
      const required: string[] = template?.requiredKeys ?? [];
      const propKeys = propsByAsset.get(asset.id) || [];
      if (required.some((k: string) => !propKeys.includes(k))) {
        incompleteAssetsCount++;
      }
    }

    const communityLayers = await db.select({ id: mapLayers.id }).from(mapLayers).where(eq(mapLayers.communityId, communityId));
    // Filter by the selected layer IDs (not asset community): preserves the old
    // counts even for legacy cross-community asset/layer references.
    const grouped = communityLayers.length ? await db.select({
      layerId: assets.mapLayerId,
      active: sql<number>`count(*) filter (where not ${assets.isArchived})`.mapWith(Number),
      archived: sql<number>`count(*) filter (where ${assets.isArchived})`.mapWith(Number),
    }).from(assets).where(inArray(assets.mapLayerId, communityLayers.map(l => l.id)))
      .groupBy(assets.mapLayerId) : [];
    const countsByLayer = new Map(grouped.map(row => [row.layerId, row]));
    for (const layer of communityLayers) {
      const counts = countsByLayer.get(layer.id);
      layerStats.push({ layerId: layer.id, activeAssets: counts?.active ?? 0, archivedAssets: counts?.archived ?? 0 });
    }
  }

  return {
    communitiesCount: commRes.count,
    activeAssetsCount: activeRes.count,
    archivedAssetsCount: archivedRes.count,
    incompleteAssetsCount,
    tasksCount: taskRes.count,
    pendingTasksCount: pendingRes.count,
    completedTasksCount: completedRes.count,
    mapLayersCount: layerRes.count,
    layerStats,
  };
}

export async function createAsset(data: {
  communityId: string;
  assetType: Asset["assetType"];
  label: string;
  featureRef?: string;
  mapLayerId?: string;
  geometryType?: Asset["geometryType"];
  latitude?: number;
  longitude?: number;
  tags?: string[];
  createdBy?: string;
  updatedBy?: string;
  capturedAccuracyM?: number | null;
  capturedSampleCount?: number | null;
  capturedAt?: Date | null;
  capturedDeviceModel?: string | null;
  capturedUnderCanopy?: boolean;
}): Promise<Asset> {
  const [asset] = await db.insert(assets).values(data).returning();
  return asset;
}

export async function getAssetById(id: string): Promise<Asset | undefined> {
  const [asset] = await db.select().from(assets).where(eq(assets.id, id));
  return asset;
}

export async function getAssetsByMapLayer(communityId: string, mapLayerId: string): Promise<Asset[]> {
  return db.select().from(assets).where(
    and(eq(assets.communityId, communityId), eq(assets.mapLayerId, mapLayerId))
  );
}

export async function updateAssetArchived(id: string, isArchived: boolean): Promise<void> {
  await db.update(assets)
    .set({ isArchived, archivedAt: isArchived ? new Date() : null, updatedAt: new Date() })
    .where(eq(assets.id, id));
}

export async function createAssetFromFeature(data: {
  communityId: string;
  assetType: Asset["assetType"];
  label: string;
  featureRef: string;
  mapLayerId: string;
  geometryType: "point" | "polygon" | "line" | null;
  latitude: number | null;
  longitude: number | null;
  createdBy?: string;
}): Promise<Asset> {
  const [asset] = await db.insert(assets).values({
    communityId: data.communityId,
    assetType: data.assetType,
    label: data.label,
    featureRef: data.featureRef,
    mapLayerId: data.mapLayerId,
    geometryType: data.geometryType,
    latitude: data.latitude,
    longitude: data.longitude,
    isArchived: false,
    sourceUpdatedAt: new Date(),
    createdBy: data.createdBy,
  }).returning();
  return asset;
}

/** Convert a 0-based index to alphabetical key: 0→A, 25→Z, 26→AA … */
function toControllerKey(n: number): string {
  let result = "";
  let i = n;
  do {
    result = String.fromCharCode(65 + (i % 26)) + result;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return result;
}

/**
 * Atomically count existing controllers, auto-assign controllerKey + controllerColor,
 * insert the controller asset, and write its initial properties — all in one transaction.
 * Uses SELECT … FOR UPDATE to prevent key/color duplication under concurrent creates.
 */
export async function createControllerAssetAtomic(data: {
  communityId: string;
  label: string;
  featureRef?: string | null;
  mapLayerId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  createdBy: string;
  bodyProps: Record<string, string>;
  controllerColors: string[];
}): Promise<{ asset: Asset; resolvedKey: string; resolvedColor: string }> {
  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: assets.id })
      .from(assets)
      .where(
        and(
          eq(assets.communityId, data.communityId),
          eq(assets.assetType, "controller"),
          eq(assets.isArchived, false),
        ),
      )
      .for("update");

    const count = existing.length;
    const resolvedKey = data.bodyProps.controllerKey || toControllerKey(count);
    const resolvedColor =
      data.bodyProps.controllerColor ||
      data.controllerColors[count % data.controllerColors.length];

    const [asset] = await tx
      .insert(assets)
      .values({
        communityId: data.communityId,
        assetType: "controller",
        label: data.label,
        featureRef: data.featureRef,
        mapLayerId: data.mapLayerId,
        latitude: data.latitude,
        longitude: data.longitude,
        isArchived: false,
        sourceUpdatedAt: new Date(),
        createdBy: data.createdBy,
      })
      .returning();

    const propsToWrite = [
      { assetId: asset.id, key: "controllerKey", value: resolvedKey },
      { assetId: asset.id, key: "controllerColor", value: resolvedColor },
      ...Object.entries(data.bodyProps)
        .filter(([k]) => k !== "controllerKey" && k !== "controllerColor")
        .map(([key, value]) => ({ assetId: asset.id, key, value })),
    ];

    if (propsToWrite.length > 0) {
      await tx
        .insert(assetProperties)
        .values(propsToWrite)
        .onConflictDoUpdate({
          target: [assetProperties.assetId, assetProperties.key],
          set: { value: sql`excluded.value` },
        });
    }

    return { asset, resolvedKey, resolvedColor };
  });
}

export async function getAssetsForQuality(params: {
  communityId?: string;
  userId: string;
  role: string;
  hasAccuracy?: boolean;
  underCanopy?: boolean;
  minAccuracyM?: number;
  sort?: 'accuracy_asc' | 'accuracy_desc';
}): Promise<Asset[]> {
  const conditions: ReturnType<typeof eq>[] = [eq(assets.isArchived, false)];

  if (params.communityId) {
    if (params.role !== 'admin') {
      const memberCheck = await isUserMemberOfCommunity(params.userId, params.communityId);
      if (!memberCheck) return [];
    }
    conditions.push(eq(assets.communityId, params.communityId));
  } else if (params.role !== 'admin') {
    const userCommunities = await getUserCommunitiesList(params.userId);
    if (userCommunities.length === 0) return [];
    const communityIds = userCommunities.map((c) => c.id);
    conditions.push(inArray(assets.communityId, communityIds) as ReturnType<typeof eq>);
  }

  if (params.hasAccuracy === true)  conditions.push(isNotNull(assets.capturedAccuracyM) as ReturnType<typeof eq>);
  else if (params.hasAccuracy === false) conditions.push(isNull(assets.capturedAccuracyM) as ReturnType<typeof eq>);

  if (params.underCanopy === true)  conditions.push(eq(assets.capturedUnderCanopy, true));
  else if (params.underCanopy === false) conditions.push(eq(assets.capturedUnderCanopy, false));

  if (params.minAccuracyM != null) conditions.push(gt(assets.capturedAccuracyM, params.minAccuracyM) as ReturnType<typeof eq>);

  const orderClause =
    params.sort === 'accuracy_asc'
      ? sql`${assets.capturedAccuracyM} ASC NULLS LAST`
      : params.sort === 'accuracy_desc'
        ? sql`${assets.capturedAccuracyM} DESC NULLS LAST`
        : sql`${assets.capturedAccuracyM} ASC NULLS LAST`;

  return db.select().from(assets)
    .where(and(...conditions))
    .orderBy(orderClause, asc(assets.label));
}

export async function getAssetsByCommunitySorted(communityId: string, assetType?: string, includeArchived?: boolean): Promise<Asset[]> {
  const conditions = [eq(assets.communityId, communityId)];
  if (assetType) {
    conditions.push(eq(assets.assetType, assetType as Asset["assetType"]));
  }
  if (!includeArchived) {
    conditions.push(eq(assets.isArchived, false));
  }
  return db.select().from(assets)
    .where(and(...conditions))
    .orderBy(assets.label);
}

export async function updateAsset(id: string, expectedVersion: number, data: Partial<{
  label: string;
  featureRef: string | null;
  geometryType: Asset["geometryType"] | null;
  latitude: number | null;
  longitude: number | null;
  tags: string[];
  isArchived: boolean;
  updatedBy: string;
  capturedAccuracyM: number | null;
  capturedSampleCount: number | null;
  capturedAt: Date | null;
  capturedDeviceModel: string | null;
  capturedUnderCanopy: boolean;
}>): Promise<Asset | null> {
  const [updated] = await db.update(assets)
    .set({ ...data, version: expectedVersion + 1, updatedAt: new Date() })
    .where(and(eq(assets.id, id), eq(assets.version, expectedVersion)))
    .returning();
  return updated || null;
}

export async function getAssetProperties(assetId: string): Promise<AssetProperty[]> {
  return db.select().from(assetProperties)
    .where(eq(assetProperties.assetId, assetId))
    .orderBy(assetProperties.key);
}

/** Full property rows, bounded to 1,000 IDs per query; empty input does no I/O. */
export async function getAssetPropertiesForAssets(assetIds: string[]): Promise<Map<string, AssetProperty[]>> {
  const grouped = new Map<string, AssetProperty[]>();
  const ids = [...new Set(assetIds)];
  for (let offset = 0; offset < ids.length; offset += 1000) {
    const rows = await db.select().from(assetProperties)
      .where(inArray(assetProperties.assetId, ids.slice(offset, offset + 1000)))
      .orderBy(assetProperties.key);
    for (const row of rows) {
      const list = grouped.get(row.assetId) ?? [];
      list.push(row);
      grouped.set(row.assetId, list);
    }
  }
  return grouped;
}

/** Match the existing missing-field rule: key presence, even for empty values. */
export async function getMissingRequiredKeysForAssets(assetList: Asset[]): Promise<Map<string, string[]>> {
  const [properties, types] = await Promise.all([
    getAssetPropertiesForAssets(assetList.map(asset => asset.id)),
    getAssetTypeCache(),
  ]);
  const templates = new Map(types.map(type => [type.key, type]));
  return new Map(assetList.map(asset => {
    const present = new Set((properties.get(asset.id) ?? []).map(prop => prop.key));
    return [asset.id, (templates.get(asset.assetType)?.requiredKeys ?? []).filter(key => !present.has(key))];
  }));
}

export async function getAssetPropertiesBulk(assetIds: string[]): Promise<{ assetId: string; key: string; value: string }[]> {
  if (assetIds.length === 0) return [];
  const rows = await db.select({
    assetId: assetProperties.assetId,
    key: assetProperties.key,
    value: assetProperties.value,
  }).from(assetProperties)
    .where(inArray(assetProperties.assetId, assetIds));
  return rows;
}

/**
 * Resolve all active bluegrass assets for one community with the same resolver
 * used by the organization-wide portfolio feed.
 */
export async function getXeriscapeCommunityPolygons(communityId: string): Promise<XeriscapePolygonResolution | null> {
  const [community] = await db
    .select({ id: communities.id, name: communities.name })
    .from(communities)
    .where(eq(communities.id, communityId));
  if (!community) return null;

  const bluegrassAssets = await db
    .select()
    .from(assets)
    .where(and(
      eq(assets.communityId, communityId),
      eq(assets.assetType, "bluegrass_area"),
      eq(assets.isArchived, false),
    ));
  const assetIds = bluegrassAssets.map((asset) => asset.id);
  const layerIds = [...new Set(bluegrassAssets.map((asset) => asset.mapLayerId).filter(Boolean))] as string[];
  const [properties, layers] = await Promise.all([
    assetIds.length > 0 ? getAssetPropertiesBulk(assetIds) : Promise.resolve([]),
    layerIds.length > 0
      ? db.select(publicLayerColumns).from(mapLayers).where(inArray(mapLayers.id, layerIds))
      : Promise.resolve([]),
  ]);

  return resolveXeriscapePolygons({
    communities: [community],
    assets: bluegrassAssets,
    properties,
    layers,
  });
}

/**
 * Load and resolve all active bluegrass assets for an organization in four
 * batched reads: communities, assets, properties, and referenced map layers.
 */
export async function getPortfolioXeriscapePolygons(orgId: string): Promise<XeriscapePolygonResolution> {
  const orgCommunities = await db
    .select({ id: communities.id, name: communities.name })
    .from(communities)
    .where(eq(communities.organizationId, orgId))
    .orderBy(communities.name);
  if (orgCommunities.length === 0) {
    return resolveXeriscapePolygons({ communities: [], assets: [], properties: [], layers: [] });
  }

  const communityIds = orgCommunities.map((community) => community.id);
  const bluegrassAssets = await db
    .select()
    .from(assets)
    .where(and(
      inArray(assets.communityId, communityIds),
      eq(assets.assetType, "bluegrass_area"),
      eq(assets.isArchived, false),
    ));
  const assetIds = bluegrassAssets.map((asset) => asset.id);
  const layerIds = [...new Set(bluegrassAssets.map((asset) => asset.mapLayerId).filter(Boolean))] as string[];
  const [properties, layers] = await Promise.all([
    assetIds.length > 0 ? getAssetPropertiesBulk(assetIds) : Promise.resolve([]),
    layerIds.length > 0
      ? db.select(publicLayerColumns).from(mapLayers).where(inArray(mapLayers.id, layerIds))
      : Promise.resolve([]),
  ]);

  return resolveXeriscapePolygons({
    communities: orgCommunities,
    assets: bluegrassAssets,
    properties,
    layers,
  });
}

export async function getWaterSavingsCommunities(orgId: string) {
  return db
    .select({
      id: communities.id,
      name: communities.name,
      code: communities.code,
      address: communities.address,
      city: communities.city,
    })
    .from(communities)
    .where(eq(communities.organizationId, orgId))
    .orderBy(communities.name);
}

export async function getWaterSavingsCommunity(orgId: string, communityId: string) {
  const [community] = await db
    .select({
      id: communities.id,
      name: communities.name,
      code: communities.code,
      address: communities.address,
      city: communities.city,
    })
    .from(communities)
    .where(and(
      eq(communities.id, communityId),
      eq(communities.organizationId, orgId),
    ));
  return community ?? null;
}

export async function listWaterSavingsScenarios(orgId: string): Promise<WaterSavingsScenario[]> {
  return db
    .select()
    .from(waterSavingsScenarios)
    .where(eq(waterSavingsScenarios.organizationId, orgId))
    .orderBy(desc(waterSavingsScenarios.updatedAt));
}

export async function getWaterSavingsScenario(
  orgId: string,
  scenarioId: string,
): Promise<WaterSavingsScenario | null> {
  const [scenario] = await db
    .select()
    .from(waterSavingsScenarios)
    .where(and(
      eq(waterSavingsScenarios.id, scenarioId),
      eq(waterSavingsScenarios.organizationId, orgId),
    ));
  return scenario ?? null;
}

export async function createWaterSavingsScenario(
  data: InsertWaterSavingsScenario,
): Promise<WaterSavingsScenario> {
  const [scenario] = await db.insert(waterSavingsScenarios).values(data).returning();
  return scenario;
}

export async function updateWaterSavingsScenario(
  orgId: string,
  scenarioId: string,
  data: Partial<Pick<
    WaterSavingsScenario,
    "name" | "targetPct" | "tier" | "annualBudget" | "assumptionsJson" | "pinsJson" | "status"
  >>,
): Promise<WaterSavingsScenario | null> {
  const [scenario] = await db
    .update(waterSavingsScenarios)
    .set({ ...data, updatedAt: new Date() })
    .where(and(
      eq(waterSavingsScenarios.id, scenarioId),
      eq(waterSavingsScenarios.organizationId, orgId),
    ))
    .returning();
  return scenario ?? null;
}

export async function deleteWaterSavingsScenario(orgId: string, scenarioId: string): Promise<boolean> {
  const deleted = await db
    .delete(waterSavingsScenarios)
    .where(and(
      eq(waterSavingsScenarios.id, scenarioId),
      eq(waterSavingsScenarios.organizationId, orgId),
    ))
    .returning({ id: waterSavingsScenarios.id });
  return deleted.length > 0;
}

export async function waterSavingsPinsBelongToOrg(
  orgId: string,
  pins: Record<string, "in" | "out">,
): Promise<boolean> {
  const ids = Object.keys(pins);
  if (ids.length === 0) return true;
  const rows = await db
    .select({ id: assets.id })
    .from(assets)
    .innerJoin(communities, eq(assets.communityId, communities.id))
    .where(and(
      inArray(assets.id, ids),
      eq(assets.assetType, "bluegrass_area"),
      eq(assets.isArchived, false),
      eq(communities.organizationId, orgId),
    ));
  return rows.length === ids.length;
}

export async function upsertAssetProperty(assetId: string, key: string, value: string): Promise<void> {
  const [existing] = await db.select().from(assetProperties)
    .where(and(eq(assetProperties.assetId, assetId), eq(assetProperties.key, key)));
  if (existing) {
    await db.update(assetProperties)
      .set({ value, version: existing.version + 1, updatedAt: new Date() })
      .where(eq(assetProperties.id, existing.id));
  } else {
    await db.insert(assetProperties).values({ assetId, key, value });
  }
}

export async function upsertAssetProperties(assetId: string, props: { key: string; value: string }[]): Promise<AssetProperty[]> {
  const results: AssetProperty[] = [];
  for (const p of props) {
    const [existing] = await db.select().from(assetProperties)
      .where(and(eq(assetProperties.assetId, assetId), eq(assetProperties.key, p.key)));
    if (existing) {
      const [updated] = await db.update(assetProperties)
        .set({ value: p.value, version: existing.version + 1, updatedAt: new Date() })
        .where(eq(assetProperties.id, existing.id))
        .returning();
      results.push(updated);
    } else {
      const [created] = await db.insert(assetProperties).values({ assetId, key: p.key, value: p.value }).returning();
      results.push(created);
    }
  }
  return results;
}

export async function bulkUpsertAssetProperty(
  assetIds: string[],
  key: string,
  value: string,
  mode: "set_if_missing" | "overwrite"
): Promise<{ created: number; updated: number; skipped: number }> {
  let created = 0, updated = 0, skipped = 0;
  for (const assetId of assetIds) {
    const [existing] = await db.select().from(assetProperties)
      .where(and(eq(assetProperties.assetId, assetId), eq(assetProperties.key, key)));
    if (existing) {
      if (mode === "overwrite") {
        await db.update(assetProperties)
          .set({ value, version: existing.version + 1, updatedAt: new Date() })
          .where(eq(assetProperties.id, existing.id));
        updated++;
      } else {
        skipped++;
      }
    } else {
      await db.insert(assetProperties).values({ assetId, key, value }).returning();
      created++;
    }
  }
  return { created, updated, skipped };
}

export async function getIncompleteAssets(
  communityId: string,
  assetType?: string,
  mapLayerId?: string,
  missingKey?: string,
): Promise<(Asset & { missingRequiredKeys: string[] })[]> {
  const conditions = [eq(assets.communityId, communityId), eq(assets.isArchived, false)];
  if (assetType) conditions.push(eq(assets.assetType, assetType as Asset["assetType"]));
  if (mapLayerId) conditions.push(eq(assets.mapLayerId, mapLayerId));

  const allAssets = await db.select().from(assets)
    .where(and(...conditions))
    .orderBy(assets.label);

  const results: (Asset & { missingRequiredKeys: string[] })[] = [];
  const missingByAsset = await getMissingRequiredKeysForAssets(allAssets);
  for (const asset of allAssets) {
    const missing = missingByAsset.get(asset.id)!;
    if (missing.length === 0) continue;
    if (missingKey && !missing.includes(missingKey)) continue;
    results.push({ ...asset, missingRequiredKeys: missing });
  }
  return results;
}

export async function getTaskLink(taskId: string): Promise<(TaskLink & { asset?: Asset }) | null> {
  const [link] = await db.select().from(taskLinks).where(eq(taskLinks.taskId, taskId));
  if (!link) return null;
  if (link.assetId) {
    const asset = await getAssetById(link.assetId);
    return { ...link, asset };
  }
  return link;
}

export async function setTaskLink(taskId: string, data: {
  linkType: "asset" | "pin";
  assetId?: string;
  latitude?: number;
  longitude?: number;
}): Promise<TaskLink> {
  await db.delete(taskLinks).where(eq(taskLinks.taskId, taskId));
  const [link] = await db.insert(taskLinks).values({ taskId, ...data }).returning();
  return link;
}

export async function createMapLayer(data: {
  communityId: string;
  layerKey: string;
  subLayerKey: string;
  displayName: string;
  sourceFormat?: string;
  geojsonData?: string;
  color?: string;
}, featureCount?: number | null): Promise<MapLayer> {
  const [layer] = await db.insert(mapLayers).values({
    ...data, featureCount: featureCount === undefined ? layerFeatureCount(data.geojsonData) : featureCount,
  }).returning(publicLayerColumns);
  return layer;
}

export async function getMapLayersByCommunity(communityId: string, layerKey?: string): Promise<MapLayer[]> {
  if (layerKey) {
    return db.select(publicLayerColumns).from(mapLayers)
      .where(and(eq(mapLayers.communityId, communityId), eq(mapLayers.layerKey, layerKey)))
      .orderBy(mapLayers.displayName);
  }
  return db.select(publicLayerColumns).from(mapLayers)
    .where(eq(mapLayers.communityId, communityId))
    .orderBy(mapLayers.layerKey, mapLayers.displayName);
}

export async function getMapLayerById(id: string): Promise<MapLayer | undefined> {
  const [layer] = await db.select(publicLayerColumns).from(mapLayers).where(eq(mapLayers.id, id));
  return layer;
}

export async function getMapLayerByKeys(communityId: string, layerKey: string, subLayerKey: string): Promise<MapLayer | undefined> {
  const [layer] = await db.select(publicLayerColumns).from(mapLayers).where(
    and(
      eq(mapLayers.communityId, communityId),
      eq(mapLayers.layerKey, layerKey),
      eq(mapLayers.subLayerKey, subLayerKey),
    )
  );
  return layer;
}

export async function updateMapLayer(id: string, expectedVersion: number, data: Partial<{
  displayName: string;
  sourceFormat: string;
  geojsonData: string;
  color: string;
  strokeColor: string;
  strokeWeight: number;
  fillOpacity: string;
  isEnabled: boolean;
}>, featureCount?: number | null): Promise<MapLayer | null> {
  const [updated] = await db.update(mapLayers)
    .set({ ...data,
      ...(data.geojsonData !== undefined ? {
        featureCount: featureCount === undefined ? layerFeatureCount(data.geojsonData) : featureCount,
      } : {}),
      version: expectedVersion + 1, updatedAt: new Date() })
    .where(and(eq(mapLayers.id, id), eq(mapLayers.version, expectedVersion)))
    .returning(publicLayerColumns);
  return updated || null;
}

function layerFeatureCount(data: string | null | undefined): number | null {
  try {
    const geo = JSON.parse(data!);
    return Array.isArray(geo?.features) ? geo.features.length : null;
  } catch {
    return null;
  }
}

/** Do not transfer GeoJSON for cached layers; preserve the legacy NULL fallback. */
export async function getMapLayerSummaryMetadata(id: string) {
  const [layer] = await db.select({
    id: mapLayers.id, communityId: mapLayers.communityId,
    sourceFormat: mapLayers.sourceFormat,
    featureCount: cachedFeatureCount,
    geojsonData: sql<string | null>`case when ${cachedFeatureCount} is null then ${mapLayers.geojsonData} else null end`,
  }).from(mapLayers).where(eq(mapLayers.id, id));
  return layer;
}

export async function getMapLayerSummary(mapLayerId: string, communityId: string): Promise<{
  activeAssetCount: number;
  archivedAssetCount: number;
  incompleteAssetCount: number;
}> {
  const allLayerAssets = await db.select().from(assets)
    .where(and(eq(assets.communityId, communityId), eq(assets.mapLayerId, mapLayerId)));
  
  const active = allLayerAssets.filter(a => !a.isArchived);
  const archived = allLayerAssets.filter(a => a.isArchived);
  
  let incompleteCount = 0;
  const missingByAsset = await getMissingRequiredKeysForAssets(active);
  for (const asset of active) {
    if (missingByAsset.get(asset.id)!.length > 0) incompleteCount++;
  }
  
  return {
    activeAssetCount: active.length,
    archivedAssetCount: archived.length,
    incompleteAssetCount: incompleteCount,
  };
}

export async function deleteMapLayer(id: string): Promise<boolean> {
  const [deleted] = await db.delete(mapLayers).where(eq(mapLayers.id, id)).returning();
  return !!deleted;
}

export async function getAssetByFeatureRef(communityId: string, featureRef: string): Promise<(Asset & { properties: AssetProperty[] }) | null> {
  const [asset] = await db.select().from(assets)
    .where(and(eq(assets.communityId, communityId), eq(assets.featureRef, featureRef), eq(assets.isArchived, false)));
  if (!asset) return null;
  const props = await getAssetProperties(asset.id);
  return { ...asset, properties: props };
}

export async function createOfflinePack(data: {
  communityId: string;
  packVersion?: number;
  mbtilesRef?: string;
  manifestRef?: string;
  geojsonBundleRef?: string;
  assetIndexRef?: string;
  checksum?: string;
}): Promise<OfflinePack> {
  const [pack] = await db.insert(offlinePacks).values(data).returning();
  return pack;
}

export async function getLatestOfflinePack(communityId: string): Promise<OfflinePack | undefined> {
  const [pack] = await db.select().from(offlinePacks)
    .where(eq(offlinePacks.communityId, communityId))
    .orderBy(desc(offlinePacks.packVersion))
    .limit(1);
  return pack;
}

export async function getOfflinePackById(id: string): Promise<OfflinePack | undefined> {
  const [pack] = await db.select().from(offlinePacks).where(eq(offlinePacks.id, id));
  return pack;
}

export async function updateOfflinePack(id: string, data: Partial<{
  mbtilesRef: string;
  manifestRef: string;
  geojsonBundleRef: string;
  assetIndexRef: string;
  searchIndexRef: string;
  checksum: string;
}>): Promise<OfflinePack | null> {
  const [updated] = await db.update(offlinePacks)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(offlinePacks.id, id))
    .returning();
  return updated || null;
}

export async function listOfflinePacks(communityId: string): Promise<OfflinePack[]> {
  return db.select().from(offlinePacks)
    .where(eq(offlinePacks.communityId, communityId))
    .orderBy(desc(offlinePacks.packVersion));
}

export async function deleteOfflinePack(id: string): Promise<boolean> {
  const [deleted] = await db.delete(offlinePacks).where(eq(offlinePacks.id, id)).returning();
  return !!deleted;
}

export async function generateAssetIndex(communityId: string) {
  const communityAssets = await db.select().from(assets)
    .where(and(eq(assets.communityId, communityId), eq(assets.isArchived, false)));
  const allIds = communityAssets.map(a => a.id);
  let propsMap = new Map<string, { key: string; value: string }[]>();
  if (allIds.length > 0) {
    const allProps = await db.select().from(assetProperties)
      .where(inArray(assetProperties.assetId, allIds));
    for (const p of allProps) {
      const list = propsMap.get(p.assetId) || [];
      list.push({ key: p.key, value: p.value });
      propsMap.set(p.assetId, list);
    }
  }
  const index: Record<string, {
    assetId: string;
    label: string;
    assetType: string;
    properties: { key: string; value: string }[];
  }> = {};
  for (const a of communityAssets) {
    if (a.featureRef) {
      index[a.featureRef] = {
        assetId: a.id,
        label: a.label,
        assetType: a.assetType,
        properties: propsMap.get(a.id) || [],
      };
    }
  }
  return index;
}

export async function generatePackManifest(communityId: string) {
  const layers = await getMapLayersByCommunity(communityId);
  const community = await getCommunityById(communityId);
  return {
    communityId,
    communityName: community?.name || '',
    generatedAt: new Date().toISOString(),
    layers: layers.map(l => ({
      id: l.id,
      layerKey: l.layerKey,
      subLayerKey: l.subLayerKey,
      displayName: l.displayName,
      updatedAt: l.updatedAt,
    })),
  };
}

export async function generateGeojsonBundle(communityId: string) {
  const layers = await getMapLayersByCommunity(communityId);
  const bundle: Record<string, any> = {};
  for (const l of layers) {
    if (l.geojsonData) {
      try {
        bundle[l.id] = JSON.parse(l.geojsonData);
      } catch {
        bundle[l.id] = null;
      }
    }
  }
  return bundle;
}

export async function generateWorkHistorySnapshot(communityId: string, limit = 5, managerId?: string) {
  const communityAssets = await db.select({ id: assets.id }).from(assets)
    .where(eq(assets.communityId, communityId));
  if (communityAssets.length === 0) return {};

  const assetIds = communityAssets.map(a => a.id);
  const snapshot: Record<string, any[]> = {};

  const histories = await getAssetWorkHistoryForAssets(assetIds, managerId);
  for (const assetId of assetIds) {
    const history = histories.get(assetId) ?? [];
    if (history.length > 0) {
      snapshot[assetId] = history.slice(0, limit);
    }
  }
  return snapshot;
}

export async function generateSearchIndex(communityId: string, userId?: string, isAdmin = true) {
  const communityAssets = await db.select().from(assets)
    .where(and(eq(assets.communityId, communityId)));
  const allIds = communityAssets.map(a => a.id);
  let propsMap = new Map<string, Record<string, string>>();
  if (allIds.length > 0) {
    const allProps = await db.select().from(assetProperties)
      .where(inArray(assetProperties.assetId, allIds));
    for (const p of allProps) {
      const map = propsMap.get(p.assetId) || {};
      map[p.key] = p.value;
      propsMap.set(p.assetId, map);
    }
  }

  const searchAssets = communityAssets.map(a => {
    const props = propsMap.get(a.id) || {};
    return {
      id: a.id,
      assetType: a.assetType,
      label: a.label,
      featureRef: a.featureRef,
      isArchived: a.isArchived,
      latitude: a.latitude,
      longitude: a.longitude,
      props: {
        ...(props.serialNumber ? { serialNumber: props.serialNumber } : {}),
        ...(props.species ? { species: props.species } : {}),
        ...(props.brand ? { brand: props.brand } : {}),
        ...(props.zoneNumber ? { zoneNumber: props.zoneNumber } : {}),
        ...(props.size ? { size: props.size } : {}),
        ...(props.controllerRef ? { controllerRef: props.controllerRef } : {}),
        ...(props.name ? { name: props.name } : {}),
        ...(props.address ? { address: props.address } : {}),
      },
    };
  });

  const taskConditions: any[] = [eq(tasks.communityId, communityId)];
  if (!isAdmin && userId) {
    taskConditions.push(await contractorTaskScope(userId));
  }
  const communityTasks = await db.select().from(tasks)
    .where(and(...taskConditions));

  const taskLinksAll = communityTasks.length > 0
    ? await db.select({
        taskId: taskLinks.taskId,
        assetId: taskLinks.assetId,
      }).from(taskLinks)
        .where(and(
          inArray(taskLinks.taskId, communityTasks.map(t => t.id)),
          eq(taskLinks.linkType, 'asset'),
        ))
    : [];
  const taskLinkMap = new Map<string, string>();
  for (const tl of taskLinksAll) {
    if (tl.assetId) taskLinkMap.set(tl.taskId, tl.assetId);
  }

  const searchTasks = communityTasks.map(t => {
    const linkedAssetId = taskLinkMap.get(t.id);
    const linkedAsset = linkedAssetId
      ? communityAssets.find(a => a.id === linkedAssetId)
      : undefined;
    return {
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      dueDate: t.dueDate?.toISOString() || null,
      address: t.address,
      latitude: t.latitude,
      longitude: t.longitude,
      linkedAssetLabel: linkedAsset?.label || null,
      linkedAssetType: linkedAsset?.assetType || null,
    };
  });

  return { assets: searchAssets, tasks: searchTasks };
}

export async function getAssetWorkHistory(assetId: string, managerId?: string) {
  const linkedTasks = await db.select({ taskId: taskLinks.taskId })
    .from(taskLinks)
    .where(and(eq(taskLinks.assetId, assetId), eq(taskLinks.linkType, 'asset')));

  if (linkedTasks.length === 0) return [];

  const taskIds = linkedTasks.map(t => t.taskId);
  return getWorkHistoryForTasks(taskIds, managerId);
}

/** Batched equivalent of the single-asset lookup, including its company scope. */
export async function getAssetWorkHistoryForAssets(assetIds: string[], managerId?: string) {
  const selectHistory = (ids: string[]) => db.select({
    assetId: taskLinks.assetId,
    completion: taskCompletions,
    taskTitle: tasks.title,
    userDisplayName: users.displayName,
  }).from(taskLinks)
    .innerJoin(taskCompletions, eq(taskCompletions.taskId, taskLinks.taskId))
    .innerJoin(tasks, eq(taskCompletions.taskId, tasks.id))
    .innerJoin(users, eq(taskCompletions.completedBy, users.id))
    .where(and(inArray(taskLinks.assetId, ids), eq(taskLinks.linkType, "asset"),
      managerId ? managerTaskScope(managerId) : undefined))
    .orderBy(desc(taskCompletions.completedAt));
  const rows: Awaited<ReturnType<typeof selectHistory>> = [];
  const ids = [...new Set(assetIds)];
  for (let offset = 0; offset < ids.length; offset += 1000) {
    rows.push(...await selectHistory(ids.slice(offset, offset + 1000)));
  }
  type History = Awaited<ReturnType<typeof getWorkHistoryForTasks>>;
  const result = new Map<string, History>();
  const photos = await getWorkHistoryAttachments([...new Set(rows.map(row => row.completion.id))]);
  rows.sort((a, b) => b.completion.completedAt.getTime() - a.completion.completedAt.getTime());
  const seen = new Map<string, Set<string>>();
  for (const { assetId, completion: c, taskTitle, userDisplayName } of rows) {
    if (!assetId) continue;
    const completions = seen.get(assetId) ?? new Set<string>();
    if (completions.has(c.id)) continue; // duplicate links never duplicate a completion
    completions.add(c.id);
    seen.set(assetId, completions);
    const list = result.get(assetId) ?? [];
    list.push({
      id: c.id, type: "task_completion", completedAt: c.completedAt,
      completedBy: { id: c.completedBy, displayName: userDisplayName },
      employeeSignOffName: c.employeeSignOffName, notes: c.notes,
      timeSpentMinutes: c.timeSpentMinutes, materialsUsed: c.materialsUsed,
      followUpNeeded: c.followUpNeeded, task: { id: c.taskId, title: taskTitle },
      attachments: photos.get(c.id) ?? [],
    });
    result.set(assetId, list);
  }
  return result;
}

async function getWorkHistoryForTasks(taskIds: string[], managerId?: string) {

  const completionRows = await db.select({
    id: taskCompletions.id,
    taskId: taskCompletions.taskId,
    completedBy: taskCompletions.completedBy,
    notes: taskCompletions.notes,
    employeeSignOffName: taskCompletions.employeeSignOffName,
    timeSpentMinutes: taskCompletions.timeSpentMinutes,
    materialsUsed: taskCompletions.materialsUsed,
    followUpNeeded: taskCompletions.followUpNeeded,
    completedAt: taskCompletions.completedAt,
    taskTitle: tasks.title,
    userDisplayName: users.displayName,
  })
    .from(taskCompletions)
    .innerJoin(tasks, eq(taskCompletions.taskId, tasks.id))
    .innerJoin(users, eq(taskCompletions.completedBy, users.id))
    .where(and(inArray(taskCompletions.taskId, taskIds), managerId ? managerTaskScope(managerId) : undefined))
    .orderBy(desc(taskCompletions.completedAt));

  if (completionRows.length === 0) return [];

  const attachmentMap = await getWorkHistoryAttachments(completionRows.map(c => c.id));

  return completionRows.map(c => ({
    id: c.id,
    type: 'task_completion' as const,
    completedAt: c.completedAt,
    completedBy: {
      id: c.completedBy,
      displayName: c.userDisplayName,
    },
    employeeSignOffName: c.employeeSignOffName,
    notes: c.notes,
    timeSpentMinutes: c.timeSpentMinutes,
    materialsUsed: c.materialsUsed,
    followUpNeeded: c.followUpNeeded,
    task: {
      id: c.taskId,
      title: c.taskTitle,
    },
    attachments: attachmentMap.get(c.id) || [],
  }));
}

async function getWorkHistoryAttachments(completionIds: string[]) {
  const allAttachments: { id: string; url: string; taskCompletionId: string | null }[] = [];
  for (let offset = 0; offset < completionIds.length; offset += 1000) {
    allAttachments.push(...await db.select({
    id: attachments.id,
    url: attachments.url,
    taskCompletionId: attachments.taskCompletionId,
  })
    .from(attachments)
    .where(inArray(attachments.taskCompletionId, completionIds.slice(offset, offset + 1000))));
  }

  const attachmentMap = new Map<string, { id: string; url: string }[]>();
  for (const a of allAttachments) {
    if (!a.taskCompletionId) continue;
    const list = attachmentMap.get(a.taskCompletionId) || [];
    list.push({ id: a.id, url: a.url });
    attachmentMap.set(a.taskCompletionId, list);
  }

  return attachmentMap;
}

export async function getDashboardData(userId: string, communityId: string, isAdmin: boolean) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const weekEnd = new Date(todayStart);
  weekEnd.setDate(weekEnd.getDate() + 7);

  const baseConditions = isAdmin
    ? [eq(tasks.communityId, communityId), ne(tasks.status, "completed")]
    : [eq(tasks.communityId, communityId), await contractorTaskScope(userId), ne(tasks.status, "completed")];

  const dueTodayTasks = await db.select().from(tasks)
    .where(and(
      ...baseConditions,
      gte(tasks.dueDate, todayStart),
      lt(tasks.dueDate, todayEnd),
    ))
    .orderBy(asc(tasks.dueDate))
    .limit(5);

  const upcomingTasks = await db.select().from(tasks)
    .where(and(
      ...baseConditions,
      gte(tasks.dueDate, todayEnd),
      lte(tasks.dueDate, weekEnd),
    ))
    .orderBy(asc(tasks.dueDate))
    .limit(8);

  const followUpResults = await db
    .select({
      id: taskCompletions.id,
      taskId: taskCompletions.taskId,
      followUpNeeded: taskCompletions.followUpNeeded,
      completedAt: taskCompletions.completedAt,
      taskTitle: tasks.title,
      taskPriority: tasks.priority,
    })
    .from(taskCompletions)
    .innerJoin(tasks, eq(taskCompletions.taskId, tasks.id))
    .where(and(
      eq(tasks.communityId, communityId),
      ne(tasks.status, "completed"),
      isNotNull(taskCompletions.followUpNeeded),
      ne(taskCompletions.followUpNeeded, ''),
      ...(isAdmin ? [] : [await contractorTaskScope(userId)]),
    ))
    .orderBy(desc(taskCompletions.completedAt))
    .limit(5);

  const noDueDateTasks = await db.select().from(tasks)
    .where(and(
      ...baseConditions,
      ...[isAdmin ? undefined : await contractorTaskScope(userId)].filter(Boolean) as any[],
    ))
    .orderBy(desc(tasks.priority), desc(tasks.createdAt))
    .limit(10);

  const overdueTasks = noDueDateTasks.length === 0
    ? await db.select().from(tasks)
        .where(and(
          ...baseConditions,
          lt(tasks.dueDate, todayStart),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(5)
    : [];

  const hoaRequestCounts = await db.select({
    priority: tasks.priority,
    count: sql<number>`count(*)::int`,
  }).from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      eq(tasks.origin, "HOA"),
      inArray(tasks.status, ["submitted", "acknowledged"]),
      ...(isAdmin ? [] : [await contractorTaskScope(userId)]),
    ))
    .groupBy(tasks.priority);

  let urgentRequestCount = 0;
  let normalRequestCount = 0;
  for (const row of hoaRequestCounts) {
    if (row.priority === "urgent") {
      urgentRequestCount = row.count;
    } else {
      normalRequestCount += row.count;
    }
  }

  const hoaStatusCounts = await db.select({
    status: tasks.status,
    count: sql<number>`count(*)::int`,
  }).from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      eq(tasks.origin, "HOA"),
      inArray(tasks.status, ["submitted", "acknowledged"]),
      ...(isAdmin ? [] : [await contractorTaskScope(userId)]),
    ))
    .groupBy(tasks.status);

  let newRequestCount = 0;
  let acknowledgedRequestCount = 0;
  for (const row of hoaStatusCounts) {
    if (row.status === "submitted") {
      newRequestCount = row.count;
    } else if (row.status === "acknowledged") {
      acknowledgedRequestCount = row.count;
    }
  }

  const todayDateStr = todayStart.toISOString().split("T")[0];
  const inWindowTasks = await db.select().from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      ne(tasks.status, "completed"),
      isNotNull(tasks.windowStart),
      isNotNull(tasks.windowEnd),
      // @ts-ignore – drizzle PgDate accepts Date at runtime despite string-mode TS types
      lte(tasks.windowStart, new Date(todayDateStr + "T23:59:59.999Z")),
      // @ts-ignore
      gte(tasks.windowEnd, new Date(todayDateStr + "T00:00:00.000Z")),
      ...(isAdmin ? [] : [await contractorTaskScope(userId)]),
    ))
    .orderBy(asc(tasks.windowEnd), asc(tasks.priority))
    .limit(20);

  const comingUpTasks = await db.select().from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      ne(tasks.status, "completed"),
      isNotNull(tasks.windowStart),
      isNotNull(tasks.windowEnd),
      // @ts-ignore
      gt(tasks.windowStart, new Date(todayDateStr + "T23:59:59.999Z")),
      ...(isAdmin ? [] : [await contractorTaskScope(userId)]),
    ))
    .orderBy(asc(tasks.windowStart))
    .limit(3);

  return {
    dueTodayTasks,
    upcomingTasks,
    overdueTasks,
    urgentRequestCount,
    normalRequestCount,
    newRequestCount,
    acknowledgedRequestCount,
    inWindowTasks,
    comingUpTasks,
    followUpTasks: followUpResults.map(r => ({
      id: r.id,
      taskId: r.taskId,
      taskTitle: r.taskTitle,
      taskPriority: r.taskPriority,
      followUpNeeded: r.followUpNeeded,
      completedAt: r.completedAt,
    })),
  };
}

export type TaskSummary = {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: Date | null;
  windowStart: string | null;
  windowEnd: string | null;
  origin: string | null;
  assignedTo: string | null;
  communityId: string;
};

export type RecentCompletionSummary = {
  id: string;
  title: string;
  completedAt: Date;
  origin: string | null;
  priority: string;
  hasPhotos: boolean;
};

export type FollowUpSummary = {
  id: string;
  taskId: string;
  taskTitle: string;
  taskPriority: string;
  followUpNeeded: string | null;
  completedAt: Date;
};

export type HoaRequestSummary = {
  submittedCount: number;
  acknowledgedCount: number;
  topRequests: {
    id: string;
    title: string;
    priority: string;
    status: string;
    createdAt: Date;
  }[];
};

export type ServiceScheduleSummary = {
  id: string;
  serviceType: string;
  dayOfWeek: number;
  seasonStart: string | null;
  seasonEnd: string | null;
};

export type MapLayerAvailability = {
  layerKey: string;
  subLayerKey: string;
  displayName: string;
};

export type DashboardViewModel = {
  role: string;
  communityId: string;
  contractorWork?: {
    assignedActiveTasks: TaskSummary[];
    overdueTasks: TaskSummary[];
    requestsNeedingAcknowledgment: TaskSummary[];
    recentCompletions: RecentCompletionSummary[];
    followUpTasks: FollowUpSummary[];
    inWindowTasks: TaskSummary[];
    comingUpTasks: TaskSummary[];
  };
  hoaRequests?: {
    byLifecycleStatus: {
      submittedCount: number;
      acknowledgedCount: number;
      inProgressCount: number;
      completedRecentCount: number;
    };
    recentCommunityCompletions: RecentCompletionSummary[];
    upcomingWorkWindows: TaskSummary[];
    mapLayerAvailability: MapLayerAvailability[];
    mowingSchedules: ServiceScheduleSummary[];
  };
  communityActivity?: {
    recentCompletions: RecentCompletionSummary[];
    upcomingCommunityWork: TaskSummary[];
    serviceSchedules: ServiceScheduleSummary[];
    requestsSummary: HoaRequestSummary;
  };
  pmOverview?: {
    openRequests: TaskSummary[];
    overdueItems: TaskSummary[];
    recentCompletions: RecentCompletionSummary[];
    nextScheduledServiceWindows: TaskSummary[];
  };
};

async function buildRecentCompletions(communityId: string, limit = 8, assignedTo?: string): Promise<RecentCompletionSummary[]> {
  const conditions = [
    eq(tasks.communityId, communityId),
    eq(tasks.status, "completed" as const),
    ...(assignedTo ? [await contractorTaskScope(assignedTo)] : []),
  ] as const;

  const completedTaskRows = await db.select().from(tasks)
    .where(and(...conditions))
    .orderBy(desc(tasks.updatedAt))
    .limit(limit);

  const completedTaskIds = completedTaskRows.map(t => t.id);
  if (completedTaskIds.length === 0) return [];

  const completionRows = await db.select({
    taskId: taskCompletions.taskId,
    completedAt: taskCompletions.completedAt,
    id: taskCompletions.id,
  }).from(taskCompletions)
    .where(inArray(taskCompletions.taskId, completedTaskIds))
    .orderBy(desc(taskCompletions.completedAt));

  const completionMap = new Map<string, Date>();
  for (const c of completionRows) {
    if (!completionMap.has(c.taskId)) completionMap.set(c.taskId, c.completedAt);
  }

  const completionIds = completionRows.map(c => c.id);
  const attachmentCountMap = new Map<string, number>();
  if (completionIds.length > 0) {
    const attRows = await db.select({
      taskCompletionId: attachments.taskCompletionId,
      cnt: sql<number>`count(*)`,
    }).from(attachments)
      .where(inArray(attachments.taskCompletionId, completionIds))
      .groupBy(attachments.taskCompletionId);
    const completionToTask = new Map<string, string>();
    for (const c of completionRows) completionToTask.set(c.id, c.taskId);
    for (const row of attRows) {
      if (!row.taskCompletionId) continue;
      const tId = completionToTask.get(row.taskCompletionId);
      if (tId) attachmentCountMap.set(tId, (attachmentCountMap.get(tId) || 0) + Number(row.cnt));
    }
  }

  return completedTaskRows.map(t => ({
    id: t.id,
    title: t.title,
    completedAt: completionMap.get(t.id) ?? t.updatedAt,
    origin: t.origin,
    priority: t.priority,
    hasPhotos: (attachmentCountMap.get(t.id) || 0) > 0,
  }));
}

export async function getDashboardDataForRole(
  role: string,
  userId: string,
  communityId: string,
  _selectedCommunityId?: string,
): Promise<DashboardViewModel> {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayEnd = new Date(todayStart);
  todayEnd.setDate(todayEnd.getDate() + 1);
  const todayDateStr = todayStart.toISOString().split("T")[0];

  const viewModel: DashboardViewModel = { role, communityId };

  if (isContractorSide(role)) {
    const [assignedActiveTasks, overdueTasks, requestsNeedingAcknowledgment, followUpResults, inWindowTasks, comingUpTasks] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
        ))
        .orderBy(asc(tasks.dueDate), asc(tasks.priority))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          lt(tasks.dueDate, todayStart),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(10),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          eq(tasks.origin, "HOA"),
          eq(tasks.status, "submitted"),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(10),
      db.select({
        id: taskCompletions.id,
        taskId: taskCompletions.taskId,
        followUpNeeded: taskCompletions.followUpNeeded,
        completedAt: taskCompletions.completedAt,
        taskTitle: tasks.title,
        taskPriority: tasks.priority,
      }).from(taskCompletions)
        .innerJoin(tasks, eq(taskCompletions.taskId, tasks.id))
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          isNotNull(taskCompletions.followUpNeeded),
          ne(taskCompletions.followUpNeeded, ''),
        ))
        .orderBy(desc(taskCompletions.completedAt))
        .limit(5),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
          isNotNull(tasks.windowEnd),
          // @ts-ignore – drizzle PgDate accepts Date at runtime despite string-mode TS types
          lte(tasks.windowStart, new Date(todayDateStr + "T23:59:59.999Z")),
          // @ts-ignore
          gte(tasks.windowEnd, new Date(todayDateStr + "T00:00:00.000Z")),
        ))
        .orderBy(asc(tasks.windowEnd), asc(tasks.priority))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
          // @ts-ignore
          gt(tasks.windowStart, new Date(todayDateStr + "T23:59:59.999Z")),
        ))
        .orderBy(asc(tasks.windowStart))
        .limit(5),
    ]);

    const recentCompletions = await buildRecentCompletions(communityId, 8, userId);

    const toSummary = (t: typeof tasks.$inferSelect): TaskSummary => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      dueDate: t.dueDate, windowStart: t.windowStart, windowEnd: t.windowEnd,
      origin: t.origin, assignedTo: t.assignedTo, communityId: t.communityId,
    });

    viewModel.contractorWork = {
      assignedActiveTasks: assignedActiveTasks.map(toSummary),
      overdueTasks: overdueTasks.map(toSummary),
      requestsNeedingAcknowledgment: requestsNeedingAcknowledgment.map(toSummary),
      recentCompletions,
      followUpTasks: followUpResults.map(r => ({
        id: r.id,
        taskId: r.taskId,
        taskTitle: r.taskTitle,
        taskPriority: r.taskPriority,
        followUpNeeded: r.followUpNeeded,
        completedAt: r.completedAt,
      })),
      inWindowTasks: inWindowTasks.map(toSummary),
      comingUpTasks: comingUpTasks.map(toSummary),
    };

  } else if (role === "hoa_admin") {
    const [upcomingWorkWindows, hoaStatusCounts, mapLayerRows, mowingScheduleRows, recentCompletedCount] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
        ))
        .orderBy(asc(tasks.windowStart), asc(tasks.dueDate))
        .limit(10),
      db.select({
        status: tasks.status,
        cnt: sql<number>`count(*)::int`,
      }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged", "in_progress"]),
        ))
        .groupBy(tasks.status),
      db.select({
        layerKey: mapLayers.layerKey,
        subLayerKey: mapLayers.subLayerKey,
        displayName: mapLayers.displayName,
      }).from(mapLayers)
        .where(and(
          eq(mapLayers.communityId, communityId),
          eq(mapLayers.isEnabled, true),
        )),
      db.select().from(serviceSchedules)
        .where(and(
          eq(serviceSchedules.communityId, communityId),
          eq(serviceSchedules.isActive, true),
        )),
      db.select({ cnt: sql<number>`count(*)::int` }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.status, "completed"),
        )),
    ]);

    let submittedCount = 0;
    let acknowledgedCount = 0;
    let inProgressCount = 0;
    for (const row of hoaStatusCounts) {
      if (row.status === "submitted") submittedCount = row.cnt;
      else if (row.status === "acknowledged") acknowledgedCount = row.cnt;
      else if (row.status === "in_progress") inProgressCount = row.cnt;
    }
    const completedRecentCount = recentCompletedCount[0]?.cnt ?? 0;

    const recentCompletions = await buildRecentCompletions(communityId, 8);

    const toSummary = (t: typeof tasks.$inferSelect): TaskSummary => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      dueDate: t.dueDate, windowStart: t.windowStart, windowEnd: t.windowEnd,
      origin: t.origin, assignedTo: t.assignedTo, communityId: t.communityId,
    });

    viewModel.hoaRequests = {
      byLifecycleStatus: {
        submittedCount,
        acknowledgedCount,
        inProgressCount,
        completedRecentCount,
      },
      recentCommunityCompletions: recentCompletions,
      upcomingWorkWindows: upcomingWorkWindows.map(toSummary),
      mapLayerAvailability: mapLayerRows,
      mowingSchedules: mowingScheduleRows.map(s => ({
        id: s.id,
        serviceType: s.serviceType,
        dayOfWeek: s.dayOfWeek,
        seasonStart: s.seasonStart,
        seasonEnd: s.seasonEnd,
      })),
    };

  } else if (role === "hoa_member") {
    const [upcomingCommunityWork, mowingScheduleRows] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
        ))
        .orderBy(asc(tasks.windowStart), asc(tasks.dueDate))
        .limit(10),
      db.select().from(serviceSchedules)
        .where(and(
          eq(serviceSchedules.communityId, communityId),
          eq(serviceSchedules.isActive, true),
        )),
    ]);

    const recentCompletions = await buildRecentCompletions(communityId, 8);

    const [memberCountRows, topRequests] = await Promise.all([
      db.select({
        status: tasks.status,
        cnt: sql<number>`count(*)::int`,
      })
        .from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged"]),
        ))
        .groupBy(tasks.status),
      db.select({
        id: tasks.id,
        title: tasks.title,
        priority: tasks.priority,
        status: tasks.status,
        createdAt: tasks.createdAt,
      })
        .from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged"]),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(5),
    ]);

    const submittedCount = memberCountRows.find(r => r.status === "submitted")?.cnt ?? 0;
    const acknowledgedCount = memberCountRows.find(r => r.status === "acknowledged")?.cnt ?? 0;

    const toSummary = (t: typeof tasks.$inferSelect): TaskSummary => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      dueDate: t.dueDate, windowStart: t.windowStart, windowEnd: t.windowEnd,
      origin: t.origin, assignedTo: t.assignedTo, communityId: t.communityId,
    });

    viewModel.communityActivity = {
      recentCompletions,
      upcomingCommunityWork: upcomingCommunityWork.map(toSummary),
      serviceSchedules: mowingScheduleRows.map(s => ({
        id: s.id,
        serviceType: s.serviceType,
        dayOfWeek: s.dayOfWeek,
        seasonStart: s.seasonStart,
        seasonEnd: s.seasonEnd,
      })),
      requestsSummary: {
        submittedCount,
        acknowledgedCount,
        topRequests,
      },
    };

  } else if (role === "property_manager" || role === "admin") {
    const [openRequests, overdueItems, nextServiceWindows] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged"]),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          lt(tasks.dueDate, todayStart),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(10),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
          // @ts-ignore – drizzle PgDate accepts Date at runtime despite string-mode TS types
          gt(tasks.windowStart, new Date(todayDateStr + "T23:59:59.999Z")),
        ))
        .orderBy(asc(tasks.windowStart))
        .limit(5),
    ]);

    const recentCompletions = await buildRecentCompletions(communityId, 10);

    const toSummary = (t: typeof tasks.$inferSelect): TaskSummary => ({
      id: t.id, title: t.title, status: t.status, priority: t.priority,
      dueDate: t.dueDate, windowStart: t.windowStart, windowEnd: t.windowEnd,
      origin: t.origin, assignedTo: t.assignedTo, communityId: t.communityId,
    });

    viewModel.pmOverview = {
      openRequests: openRequests.map(toSummary),
      overdueItems: overdueItems.map(toSummary),
      recentCompletions,
      nextScheduledServiceWindows: nextServiceWindows.map(toSummary),
    };
  }

  return viewModel;
}

export type TaskPageFilters = {
  status?: string;
  priority?: string;
  assignedTo?: string;
};

function toTaskPageItem(t: typeof tasks.$inferSelect): TaskPageTaskItem {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    priority: t.priority,
    dueDate: t.dueDate,
    windowStart: t.windowStart,
    windowEnd: t.windowEnd,
    origin: t.origin,
    assignedTo: t.assignedTo,
    communityId: t.communityId,
    acknowledgedAt: t.acknowledgedAt,
  };
}

async function buildTaskPageCompletions(communityId: string, limit = 8, assignedTo?: string): Promise<TaskPageCompletionItem[]> {
  return buildRecentCompletions(communityId, limit, assignedTo);
}

export async function getTaskPageDataForRole(
  role: string,
  userId: string,
  communityId: string | null,
  filters: TaskPageFilters = {},
  _mode?: string,
): Promise<TaskPageViewModel> {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const meta = {
    generatedAt: now.toISOString(),
    role,
    communityId,
    filters: {
      status: filters.status,
      priority: filters.priority,
      assignedTo: filters.assignedTo,
    },
  };

  const VALID_ROLES = new Set(userRoleEnum.enumValues);
  if (!VALID_ROLES.has(role as (typeof userRoleEnum.enumValues)[number])) {
    throw new Error(`getTaskPageDataForRole: unrecognised role "${role}"`);
  }

  if (isContractorSide(role)) {
    if (!communityId) {
      return {
        role: role as "contractor" | "contractor_manager",
        meta,
        activeTasks: [],
        overdueTasks: [],
        pendingAcknowledgment: [],
        upcomingScheduled: [],
        recentCompletions: [],
      };
    }

    const [activeTasks, overdueTasks, pendingAcknowledgment, upcomingScheduled] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
        ))
        .orderBy(asc(tasks.dueDate), asc(tasks.priority))
        .limit(50),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          lt(tasks.dueDate, todayStart),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          eq(tasks.origin, "HOA"),
          eq(tasks.status, "submitted"),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          await contractorTaskScope(userId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
          // @ts-ignore – drizzle PgDate accepts Date at runtime despite string-mode TS types
          gt(tasks.windowStart, now),
        ))
        .orderBy(asc(tasks.windowStart))
        .limit(10),
    ]);

    const recentCompletions = await buildTaskPageCompletions(communityId, 10, userId);

    return {
      role: role as "contractor" | "contractor_manager",
      meta,
      activeTasks: activeTasks.map(toTaskPageItem),
      overdueTasks: overdueTasks.map(toTaskPageItem),
      pendingAcknowledgment: pendingAcknowledgment.map(toTaskPageItem),
      upcomingScheduled: upcomingScheduled.map(toTaskPageItem),
      recentCompletions,
    };
  }

  if (role === "hoa_admin") {
    if (!communityId) {
      return {
        role: "hoa_admin",
        meta,
        requestsByStatus: { submittedCount: 0, acknowledgedCount: 0, inProgressCount: 0, completedRecentCount: 0, topRequests: [] },
        upcomingCommunityWork: [],
        completedCommunityWork: [],
        contractorAssignments: [],
      };
    }

    const [statusCounts, topRequests, upcomingCommunityWork, contractorAssignments, completedRecentCountRows] = await Promise.all([
      db.select({
        status: tasks.status,
        cnt: sql<number>`count(*)::int`,
      }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged", "in_progress"]),
        ))
        .groupBy(tasks.status),
      db.select({
        id: tasks.id,
        title: tasks.title,
        priority: tasks.priority,
        status: tasks.status,
        createdAt: tasks.createdAt,
      }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged", "in_progress"]),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(10),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.windowStart),
        ))
        .orderBy(asc(tasks.windowStart), asc(tasks.dueDate))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          isNotNull(tasks.assignedTo),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(20),
      db.select({ cnt: sql<number>`count(*)::int` }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.status, "completed"),
        )),
    ]);

    let submittedCount = 0;
    let acknowledgedCount = 0;
    let inProgressCount = 0;
    for (const row of statusCounts) {
      if (row.status === "submitted") submittedCount = row.cnt;
      else if (row.status === "acknowledged") acknowledgedCount = row.cnt;
      else if (row.status === "in_progress") inProgressCount = row.cnt;
    }
    const completedRecentCount = completedRecentCountRows[0]?.cnt ?? 0;
    const completedCommunityWork = await buildTaskPageCompletions(communityId, 10);

    return {
      role: "hoa_admin",
      meta,
      requestsByStatus: { submittedCount, acknowledgedCount, inProgressCount, completedRecentCount, topRequests },
      upcomingCommunityWork: upcomingCommunityWork.map(toTaskPageItem),
      completedCommunityWork,
      contractorAssignments: contractorAssignments.map(toTaskPageItem),
    };
  }

  if (role === "hoa_member") {
    if (!communityId) {
      return {
        role: "hoa_member",
        meta,
        communityUpcoming: [],
        recentCompletions: [],
        myRequests: [],
      };
    }

    const [communityUpcoming, myRequests] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          inArray(tasks.status, ["pending", "in_progress", "acknowledged"]),
        ))
        .orderBy(asc(tasks.windowStart), asc(tasks.dueDate))
        .limit(20),
      db.select({
        id: tasks.id,
        title: tasks.title,
        priority: tasks.priority,
        status: tasks.status,
        createdAt: tasks.createdAt,
      }).from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.createdBy, userId),
          eq(tasks.origin, "HOA"),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(20),
    ]);

    const recentCompletions = await buildTaskPageCompletions(communityId, 8);

    return {
      role: "hoa_member",
      meta,
      communityUpcoming: communityUpcoming.map(toTaskPageItem),
      recentCompletions,
      myRequests,
    };
  }

  if (role === "property_manager" || role === "admin") {
    if (!communityId) {
      return {
        role: role as "property_manager" | "admin",
        meta,
        openRequests: [],
        overdueWork: [],
        activeTasks: [],
        completedSummary: [],
      };
    }

    const [openRequests, overdueWork, activeTasks] = await Promise.all([
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.origin, "HOA"),
          inArray(tasks.status, ["submitted", "acknowledged"]),
        ))
        .orderBy(desc(tasks.createdAt))
        .limit(30),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          ne(tasks.status, "completed"),
          lt(tasks.dueDate, todayStart),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(20),
      db.select().from(tasks)
        .where(and(
          eq(tasks.communityId, communityId),
          eq(tasks.status, "in_progress"),
        ))
        .orderBy(asc(tasks.dueDate))
        .limit(30),
    ]);

    const completedSummary = await buildTaskPageCompletions(communityId, 10);

    return {
      role: role as "property_manager" | "admin",
      meta,
      openRequests: openRequests.map(toTaskPageItem),
      overdueWork: overdueWork.map(toTaskPageItem),
      activeTasks: activeTasks.map(toTaskPageItem),
      completedSummary,
    };
  }

  return {
    role: role as "contractor",
    meta,
    activeTasks: [],
    overdueTasks: [],
    pendingAcknowledgment: [],
    upcomingScheduled: [],
    recentCompletions: [],
  };
}

export type SearchResult = {
  id: string;
  type: "asset" | "task";
  label: string;
  assetType?: string;
  status?: string;
  priority?: string;
  dueDate?: Date | null;
  communityId: string;
  latitude?: number | null;
  longitude?: number | null;
  address?: string | null;
  relevance: number;
  matchField?: string;
};

export async function searchAll(
  query: string,
  communityIds: string[],
  types: string[],
  userId: string,
  isAdmin: boolean,
): Promise<SearchResult[]> {
  const results: SearchResult[] = [];
  const q = query.trim().toLowerCase();
  if (!q || communityIds.length === 0) return results;
  const pattern = `%${q}%`;

  const searchAssets = types.length === 0 || types.includes("asset");
  const searchTasks = types.length === 0 || types.includes("task");

  if (searchAssets) {
    const assetRows = await db.select().from(assets)
      .where(and(
        inArray(assets.communityId, communityIds),
        eq(assets.isArchived, false),
        or(
          ilike(assets.label, pattern),
          ilike(assets.featureRef, pattern),
        ),
      ))
      .limit(30);

    for (const a of assetRows) {
      let relevance = 0;
      const labelLower = a.label.toLowerCase();
      if (labelLower === q) relevance = 100;
      else if (labelLower.startsWith(q)) relevance = 80;
      else if (labelLower.includes(q)) relevance = 60;
      else if (a.featureRef?.toLowerCase().includes(q)) relevance = 50;
      results.push({
        id: a.id, type: "asset", label: a.label, assetType: a.assetType,
        communityId: a.communityId, latitude: a.latitude, longitude: a.longitude,
        relevance, matchField: "label",
      });
    }

    const propSearchKeys = ["serialNumber", "name", "zoneNumber", "species", "controllerRef", "brand", "address"];
    const propMatches = await db.select({
      assetId: assetProperties.assetId,
      key: assetProperties.key,
      value: assetProperties.value,
    }).from(assetProperties)
      .innerJoin(assets, eq(assetProperties.assetId, assets.id))
      .where(and(
        inArray(assets.communityId, communityIds),
        eq(assets.isArchived, false),
        inArray(assetProperties.key, propSearchKeys),
        ilike(assetProperties.value, pattern),
      ))
      .limit(30);

    const alreadyFound = new Set(results.map(r => r.id));
    const assetIdsFromProps = propMatches
      .map(p => p.assetId)
      .filter(id => !alreadyFound.has(id));

    if (assetIdsFromProps.length > 0) {
      const uniqueIds = [...new Set(assetIdsFromProps)];
      const propAssets = await db.select().from(assets)
        .where(inArray(assets.id, uniqueIds));

      for (const a of propAssets) {
        const matchedProp = propMatches.find(p => p.assetId === a.id);
        const valLower = matchedProp?.value?.toLowerCase() || '';
        let relevance = 0;
        if (valLower === q) relevance = 90;
        else if (valLower.startsWith(q)) relevance = 70;
        else relevance = 50;
        results.push({
          id: a.id, type: "asset", label: a.label, assetType: a.assetType,
          communityId: a.communityId, latitude: a.latitude, longitude: a.longitude,
          relevance, matchField: matchedProp?.key,
          address: matchedProp?.key === "address" ? matchedProp.value : null,
        });
      }
    }
  }

  if (searchTasks) {
    const taskConditions = [
      inArray(tasks.communityId, communityIds),
      or(
        ilike(tasks.title, pattern),
        ilike(tasks.description, pattern),
        ilike(tasks.address, pattern),
      ),
    ];
    if (!isAdmin) {
      taskConditions.push(await contractorTaskScope(userId));
    }

    const taskRows = await db.select().from(tasks)
      .where(and(...taskConditions))
      .limit(30);

    for (const t of taskRows) {
      let relevance = 0;
      const titleLower = t.title.toLowerCase();
      if (titleLower === q) relevance = 100;
      else if (titleLower.startsWith(q)) relevance = 80;
      else if (titleLower.includes(q)) relevance = 65;
      else if (t.address?.toLowerCase().includes(q)) relevance = 55;
      else if (t.description?.toLowerCase().includes(q)) relevance = 40;
      results.push({
        id: t.id, type: "task", label: t.title, status: t.status, priority: t.priority,
        dueDate: t.dueDate, communityId: t.communityId, latitude: t.latitude,
        longitude: t.longitude, address: t.address, relevance,
      });
    }
  }

  results.sort((a, b) => b.relevance - a.relevance);
  return results.slice(0, 30);
}

export async function getTaskTemplates(communityType?: 'hoa' | 'commercial'): Promise<TaskTemplate[]> {
  if (communityType === 'hoa') {
    return db.select().from(taskTemplates)
      .where(or(eq(taskTemplates.scope, 'all'), eq(taskTemplates.scope, 'hoa')))
      .orderBy(desc(taskTemplates.createdAt));
  }
  if (communityType === 'commercial') {
    return db.select().from(taskTemplates)
      .where(or(eq(taskTemplates.scope, 'all'), eq(taskTemplates.scope, 'commercial')))
      .orderBy(desc(taskTemplates.createdAt));
  }
  return db.select().from(taskTemplates).orderBy(desc(taskTemplates.createdAt));
}

export async function getTaskTemplateById(id: string): Promise<TaskTemplate | undefined> {
  const [t] = await db.select().from(taskTemplates).where(eq(taskTemplates.id, id));
  return t;
}

export async function createTaskTemplate(data: Omit<TaskTemplate, 'id' | 'createdAt' | 'updatedAt'>): Promise<TaskTemplate> {
  const [t] = await db.insert(taskTemplates).values(data).returning();
  return t;
}

export async function updateTaskTemplate(id: string, data: Partial<Omit<TaskTemplate, 'id' | 'createdAt' | 'createdBy'>>): Promise<TaskTemplate | null> {
  const [t] = await db.update(taskTemplates)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(taskTemplates.id, id))
    .returning();
  return t || null;
}

export async function deleteTaskTemplate(id: string): Promise<void> {
  await db.delete(taskTemplates).where(eq(taskTemplates.id, id));
}

export async function getTargetAssets(
  communityId: string,
  targetType: string,
  targetAssetType?: string | null,
  targetMapLayerId?: string | null,
  targetAssetId?: string | null,
  includeArchived = false,
  limit?: number,
): Promise<Asset[]> {
  const conditions = [eq(assets.communityId, communityId)];
  if (!includeArchived) {
    conditions.push(eq(assets.isArchived, false));
  }

  if (targetType === 'asset_type' && targetAssetType) {
    conditions.push(eq(assets.assetType, targetAssetType as any));
  } else if (targetType === 'map_layer' && targetMapLayerId) {
    conditions.push(eq(assets.mapLayerId, targetMapLayerId));
  } else if (targetType === 'specific_asset' && targetAssetId) {
    conditions.push(eq(assets.id, targetAssetId));
  } else {
    return [];
  }

  let query = db.select().from(assets).where(and(...conditions)).orderBy(assets.label);
  if (limit) {
    query = query.limit(limit) as any;
  }
  return query;
}

export async function createTemplateRun(data: {
  templateId: string;
  communityId: string;
  createdBy: string;
  taskCountCreated: number;
  assignmentUserId?: string | null;
}): Promise<TemplateRun> {
  const [run] = await db.insert(templateRuns).values(data).returning();
  return run;
}

export async function getTemplateRuns(templateId?: string): Promise<TemplateRun[]> {
  const conditions = templateId ? [eq(templateRuns.templateId, templateId)] : [];
  return db.select().from(templateRuns)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(templateRuns.runAt));
}

export class WorkAccessError extends Error {
  readonly status = 403;
}

export async function bulkAssignTasks(taskIds: string[], assignedTo: string, managerId?: string): Promise<number> {
  return db.transaction(async tx => {
    const rows = await tx.select().from(tasks).where(inArray(tasks.id, taskIds)).for("update");
    if (managerId) {
      const [manager] = await tx.select().from(users).where(eq(users.id, managerId)).for("share");
      const memberships = await tx.select().from(communityMembers).where(eq(communityMembers.userId, managerId)).for("share");
      if (!manager?.companyId || manager.role !== "contractor_manager" ||
          rows.length !== new Set(taskIds).size ||
          rows.some(task => task.contractorCompanyId !== manager.companyId ||
            !memberships.some(m => m.communityId === task.communityId))) {
        throw new WorkAccessError("You do not have access to these tasks");
      }
    }
    for (const task of rows) {
      const assignee = await validateTaskAssignee(task.communityId, assignedTo, tx);
      if (task.contractorCompanyId && task.contractorCompanyId !== assignee.companyId) {
        throw new WorkValidationError("Assignee works for a different contractor");
      }
      await tx.update(tasks).set({ assignedTo, contractorCompanyId: assignee.companyId,
        version: task.version + 1, updatedAt: new Date() }).where(eq(tasks.id, task.id));
    }
    return rows.length;
  });
}

// --- Task Schedules ---

export async function getTaskSchedules(communityId?: string): Promise<TaskSchedule[]> {
  const conditions = communityId ? [eq(taskSchedules.communityId, communityId)] : [];
  return db.select().from(taskSchedules)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(taskSchedules.createdAt));
}

export async function getTaskScheduleById(id: string): Promise<TaskSchedule | undefined> {
  const [schedule] = await db.select().from(taskSchedules).where(eq(taskSchedules.id, id));
  return schedule;
}

export async function createTaskSchedule(data: {
  communityId: string;
  templateId: string;
  frequency: "weekly" | "monthly" | "once";
  daysOfWeek?: string | null;
  dayOfMonth?: number | null;
  timezone: string;
  startDate: Date;
  endDate?: Date | null;
  nextRunAt?: Date | null;
  assignToUserId?: string | null;
  isEnabled: boolean;
  createdBy: string;
}): Promise<TaskSchedule> {
  const [schedule] = await db.insert(taskSchedules).values(data).returning();
  return schedule;
}

export async function updateTaskSchedule(id: string, data: Partial<{
  frequency: "weekly" | "monthly" | "once";
  daysOfWeek: string | null;
  dayOfMonth: number | null;
  timezone: string;
  startDate: Date;
  endDate: Date | null;
  nextRunAt: Date | null;
  assignToUserId: string | null;
  isEnabled: boolean;
}>): Promise<TaskSchedule | undefined> {
  const [updated] = await db.update(taskSchedules)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(taskSchedules.id, id))
    .returning();
  return updated;
}

export async function deleteTaskSchedule(id: string): Promise<void> {
  await db.delete(scheduleRunItems).where(
    inArray(scheduleRunItems.runId,
      db.select({ id: scheduleRuns.id }).from(scheduleRuns).where(eq(scheduleRuns.scheduleId, id))
    )
  );
  await db.delete(scheduleRuns).where(eq(scheduleRuns.scheduleId, id));
  await db.delete(taskSchedules).where(eq(taskSchedules.id, id));
}

export async function getEnabledDueSchedules(): Promise<TaskSchedule[]> {
  return db.select().from(taskSchedules)
    .where(and(
      eq(taskSchedules.isEnabled, true),
      lte(taskSchedules.nextRunAt, new Date()),
    ))
    .orderBy(asc(taskSchedules.nextRunAt));
}

export async function getScheduleRuns(scheduleId: string, limit = 20): Promise<ScheduleRun[]> {
  return db.select().from(scheduleRuns)
    .where(eq(scheduleRuns.scheduleId, scheduleId))
    .orderBy(desc(scheduleRuns.runAt))
    .limit(limit);
}

export async function createScheduleRun(data: {
  scheduleId: string;
  windowStart: Date;
  windowEnd: Date;
  createdCount: number;
  skippedCount: number;
  status: "success" | "failure";
  errorMessage?: string | null;
}): Promise<ScheduleRun> {
  const [run] = await db.insert(scheduleRuns).values(data).returning();
  return run;
}

export async function createScheduleRunItem(runId: string, taskId: string): Promise<void> {
  await db.insert(scheduleRunItems).values({ runId, taskId });
}

export async function taskExistsWithInstanceKey(key: string): Promise<boolean> {
  const [row] = await db.select({ id: tasks.id }).from(tasks)
    .where(eq(tasks.scheduleInstanceKey, key))
    .limit(1);
  return !!row;
}

export async function createTaskWithInstanceKey(data: {
  contractorCompanyId?: string | null;
  communityId: string;
  title: string;
  description?: string;
  priority?: "low" | "medium" | "high" | "urgent";
  latitude?: number;
  longitude?: number;
  assignedTo?: string;
  createdBy: string;
  dueDate?: Date;
  scheduleInstanceKey: string;
}): Promise<Task> {
  const contractorCompanyId = await resolveTaskContractorCompany(data.communityId, data.assignedTo, data.contractorCompanyId);
  const [task] = await db.insert(tasks).values({ ...data, contractorCompanyId }).returning();
  return task;
}

export async function updateScheduleNextRunAt(id: string, nextRunAt: Date | null): Promise<void> {
  await db.update(taskSchedules)
    .set({ nextRunAt, updatedAt: new Date() })
    .where(eq(taskSchedules.id, id));
}

export async function getServiceSchedulesByCommunity(communityId: string): Promise<ServiceSchedule[]> {
  return db.select().from(serviceSchedules)
    .where(eq(serviceSchedules.communityId, communityId))
    .orderBy(asc(serviceSchedules.dayOfWeek));
}

export async function getServiceScheduleById(id: string): Promise<ServiceSchedule | undefined> {
  const [schedule] = await db.select().from(serviceSchedules).where(eq(serviceSchedules.id, id));
  return schedule;
}

export async function createServiceSchedule(data: {
  communityId: string;
  serviceType?: "mowing_visit" | "snow_clearing" | "irrigation_service" | "tree_care" | "landscape_service" | "general_service";
  dayOfWeek: number;
  seasonStart?: string | null;
  seasonEnd?: string | null;
  notes?: string | null;
  isActive?: boolean;
}): Promise<ServiceSchedule> {
  const [schedule] = await db.insert(serviceSchedules).values(data).returning();
  return schedule;
}

export async function updateServiceSchedule(id: string, data: {
  dayOfWeek?: number;
  seasonStart?: string | null;
  seasonEnd?: string | null;
  notes?: string | null;
  isActive?: boolean;
}): Promise<ServiceSchedule | undefined> {
  const [updated] = await db.update(serviceSchedules)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(serviceSchedules.id, id))
    .returning();
  return updated;
}

export async function deleteServiceSchedule(id: string): Promise<boolean> {
  await db.delete(serviceVisits).where(eq(serviceVisits.scheduleId, id));
  const result = await db.delete(serviceSchedules).where(eq(serviceSchedules.id, id)).returning();
  return result.length > 0;
}

export async function getServiceVisits(scheduleId: string, opts?: { from?: string; to?: string }): Promise<ServiceVisit[]> {
  const conditions = [eq(serviceVisits.scheduleId, scheduleId)];
  if (opts?.from) conditions.push(gte(serviceVisits.serviceDate, opts.from));
  if (opts?.to) conditions.push(lte(serviceVisits.serviceDate, opts.to));
  return db.select().from(serviceVisits)
    .where(and(...conditions))
    .orderBy(asc(serviceVisits.serviceDate));
}

export async function getServiceVisitsByCommunity(communityId: string, opts?: { from?: string; to?: string }): Promise<ServiceVisit[]> {
  const conditions = [eq(serviceVisits.communityId, communityId)];
  if (opts?.from) conditions.push(gte(serviceVisits.serviceDate, opts.from));
  if (opts?.to) conditions.push(lte(serviceVisits.serviceDate, opts.to));
  return db.select().from(serviceVisits)
    .where(and(...conditions))
    .orderBy(asc(serviceVisits.serviceDate));
}

export async function upsertServiceVisit(data: {
  scheduleId: string;
  communityId: string;
  serviceDate: string;
  completedAt?: Date | null;
  completedBy?: string | null;
  employeeSignOffName?: string;
  notes?: string | null;
}): Promise<ServiceVisit> {
  const [visit] = await db.insert(serviceVisits)
    .values(data)
    .onConflictDoUpdate({
      target: [serviceVisits.scheduleId, serviceVisits.serviceDate],
      set: {
        completedAt: data.completedAt ?? new Date(),
        completedBy: data.completedBy,
        employeeSignOffName: data.employeeSignOffName ?? '',
        notes: data.notes,
        updatedAt: new Date(),
      },
    })
    .returning();
  return visit;
}

export async function getAssetNotes(assetId: string) {
  return db
    .select({
      id: assetNotes.id,
      assetId: assetNotes.assetId,
      communityId: assetNotes.communityId,
      createdBy: assetNotes.createdBy,
      noteText: assetNotes.noteText,
      createdAt: assetNotes.createdAt,
      creatorName: users.displayName,
    })
    .from(assetNotes)
    .leftJoin(users, eq(assetNotes.createdBy, users.id))
    .where(eq(assetNotes.assetId, assetId))
    .orderBy(desc(assetNotes.createdAt));
}

export async function getHoaRequests(communityId: string) {
  const hoaTasks = await db.select().from(tasks)
    .where(and(eq(tasks.communityId, communityId), eq(tasks.origin, 'HOA')))
    .orderBy(desc(tasks.createdAt));

  if (hoaTasks.length === 0) return [];

  const taskIds = hoaTasks.map(t => t.id);

  const completionsRows = await db.select({
    taskId: taskCompletions.taskId,
    completedAt: taskCompletions.completedAt,
  }).from(taskCompletions)
    .where(inArray(taskCompletions.taskId, taskIds));

  const latestCompletionMap = new Map<string, Date>();
  for (const row of completionsRows) {
    const existing = latestCompletionMap.get(row.taskId);
    if (!existing || row.completedAt > existing) {
      latestCompletionMap.set(row.taskId, row.completedAt);
    }
  }

  const completionIds = await db.select({
    id: taskCompletions.id,
    taskId: taskCompletions.taskId,
  }).from(taskCompletions)
    .where(inArray(taskCompletions.taskId, taskIds));

  let attachmentCounts = new Map<string, number>();
  if (completionIds.length > 0) {
    const attRows = await db.select({
      taskCompletionId: attachments.taskCompletionId,
      cnt: sql<number>`count(*)`,
    }).from(attachments)
      .where(inArray(attachments.taskCompletionId, completionIds.map(c => c.id)))
      .groupBy(attachments.taskCompletionId);

    const completionToTask = new Map<string, string>();
    for (const c of completionIds) {
      completionToTask.set(c.id, c.taskId);
    }
    for (const row of attRows) {
      if (!row.taskCompletionId) continue;
      const tId = completionToTask.get(row.taskCompletionId);
      if (tId) {
        attachmentCounts.set(tId, (attachmentCounts.get(tId) || 0) + Number(row.cnt));
      }
    }
  }

  const assetIds = hoaTasks.map(t => t.assetId).filter((id): id is string => !!id);
  let assetLabelMap = new Map<string, string>();
  if (assetIds.length > 0) {
    const assetRows = await db.select({ id: assets.id, label: assets.label })
      .from(assets)
      .where(inArray(assets.id, assetIds));
    for (const a of assetRows) {
      assetLabelMap.set(a.id, a.label);
    }
  }

  const sixtyDaysAgo = new Date();
  sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

  return hoaTasks.map(task => {
    const latestCompletedAt = latestCompletionMap.get(task.id) ?? null;
    const isArchived = task.status === 'completed' && latestCompletedAt != null && latestCompletedAt <= sixtyDaysAgo;
    return {
      id: task.id,
      title: task.title,
      description: task.description ?? null,
      status: task.status,
      priority: task.priority,
      createdAt: task.createdAt,
      completedAt: latestCompletedAt,
      isArchived,
      assetId: task.assetId ?? null,
      assetLabel: task.assetId ? (assetLabelMap.get(task.assetId) ?? null) : null,
      latitude: task.latitude ?? null,
      longitude: task.longitude ?? null,
      attachmentCount: attachmentCounts.get(task.id) || 0,
      category: task.category ?? null,
    };
  });
}

export async function getHoaDashboardData(communityId: string) {
  const community = await getCommunityById(communityId);

  const upcomingTasks = await db.select().from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      ne(tasks.status, "completed"),
    ))
    .orderBy(asc(tasks.windowStart), asc(tasks.dueDate))
    .limit(10);

  const completedTaskRows = await db.select().from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      eq(tasks.status, "completed"),
    ))
    .orderBy(desc(tasks.updatedAt))
    .limit(8);

  const completedTaskIds = completedTaskRows.map(t => t.id);

  let completionMap = new Map<string, Date>();
  let attachmentCountMap = new Map<string, number>();

  if (completedTaskIds.length > 0) {
    const completionRows = await db.select({
      taskId: taskCompletions.taskId,
      completedAt: taskCompletions.completedAt,
      id: taskCompletions.id,
    }).from(taskCompletions)
      .where(inArray(taskCompletions.taskId, completedTaskIds))
      .orderBy(desc(taskCompletions.completedAt));

    for (const c of completionRows) {
      if (!completionMap.has(c.taskId)) {
        completionMap.set(c.taskId, c.completedAt);
      }
    }

    const completionIds = completionRows.map(c => c.id);
    if (completionIds.length > 0) {
      const attRows = await db.select({
        taskCompletionId: attachments.taskCompletionId,
        cnt: sql<number>`count(*)`,
      }).from(attachments)
        .where(inArray(attachments.taskCompletionId, completionIds))
        .groupBy(attachments.taskCompletionId);

      const completionToTask = new Map<string, string>();
      for (const c of completionRows) {
        completionToTask.set(c.id, c.taskId);
      }
      for (const row of attRows) {
        if (!row.taskCompletionId) continue;
        const tId = completionToTask.get(row.taskCompletionId);
        if (tId) {
          attachmentCountMap.set(tId, (attachmentCountMap.get(tId) || 0) + Number(row.cnt));
        }
      }
    }
  }

  const recentCompletions = completedTaskRows.map(t => ({
    id: t.id,
    title: t.title,
    completedAt: completionMap.get(t.id) ?? t.updatedAt,
    origin: t.origin,
    priority: t.priority,
    hasPhotos: (attachmentCountMap.get(t.id) || 0) > 0,
  }));

  const hoaRequests = await db.select().from(tasks)
    .where(and(
      eq(tasks.communityId, communityId),
      eq(tasks.origin, "HOA"),
      or(eq(tasks.status, "submitted"), eq(tasks.status, "acknowledged")),
    ))
    .orderBy(desc(tasks.createdAt));

  const submittedCount = hoaRequests.filter(r => r.status === "submitted").length;
  const acknowledgedCount = hoaRequests.filter(r => r.status === "acknowledged").length;
  const topRequests = hoaRequests.slice(0, 5).map(r => ({
    id: r.id,
    title: r.title,
    priority: r.priority,
    status: r.status,
    createdAt: r.createdAt,
  }));

  const mowingSchedules = await db.select().from(serviceSchedules)
    .where(and(
      eq(serviceSchedules.communityId, communityId),
      eq(serviceSchedules.isActive, true),
    ));

  return {
    community: community ? { id: community.id, name: community.name } : null,
    upcomingTasks: upcomingTasks.map(t => ({
      id: t.id,
      title: t.title,
      status: t.status,
      windowStart: t.windowStart,
      windowEnd: t.windowEnd,
      dueDate: t.dueDate,
      origin: t.origin,
      priority: t.priority,
      assetId: t.assetId,
    })),
    recentCompletions,
    requestsSummary: {
      submittedCount,
      acknowledgedCount,
      topRequests,
    },
    mowingSchedules: mowingSchedules.map(s => ({
      id: s.id,
      serviceType: s.serviceType,
      dayOfWeek: s.dayOfWeek,
      seasonStart: s.seasonStart,
      seasonEnd: s.seasonEnd,
    })),
  };
}

export async function createAssetNote(data: {
  assetId: string;
  communityId: string;
  createdBy: string;
  noteText: string;
  idempotencyKey?: string;
}): Promise<AssetNote> {
  if (data.idempotencyKey) {
    const [existing] = await db
      .select()
      .from(assetNotes)
      .where(eq(assetNotes.idempotencyKey, data.idempotencyKey));
    if (existing) return existing;
  }
  const [note] = await db.insert(assetNotes).values(data).returning();
  return note;
}

export async function deleteAssetNote(noteId: string): Promise<boolean> {
  const result = await db.delete(assetNotes).where(eq(assetNotes.id, noteId)).returning();
  return result.length > 0;
}

export async function getAssetNoteById(noteId: string): Promise<AssetNote | undefined> {
  const [note] = await db.select().from(assetNotes).where(eq(assetNotes.id, noteId));
  return note;
}

export async function getCommunityBounds(communityId: string): Promise<{ bounds: [[number, number], [number, number]]; center: [number, number] } | null> {
  const layers = await db.select(publicLayerColumns).from(mapLayers).where(eq(mapLayers.communityId, communityId));
  if (layers.length === 0) return null;

  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  let hasCoords = false;

  function extractCoords(coords: any): void {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      const lng = coords[0];
      const lat = coords[1];
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        hasCoords = true;
      }
      return;
    }
    for (const item of coords) {
      extractCoords(item);
    }
  }

  for (const layer of layers) {
    if (!layer.geojsonData) continue;
    try {
      const geojson = JSON.parse(layer.geojsonData);
      const features = geojson.features || (geojson.type === 'Feature' ? [geojson] : []);
      for (const feature of features) {
        if (feature.geometry && feature.geometry.coordinates) {
          extractCoords(feature.geometry.coordinates);
        }
      }
    } catch {
    }
  }

  if (!hasCoords) return null;

  return {
    bounds: [[minLat, minLng], [maxLat, maxLng]],
    center: [(minLat + maxLat) / 2, (minLng + maxLng) / 2],
  };
}

export type NotificationPreferences = {
  taskAssigned: boolean;
  dueReminders: boolean;
  syncFailure: boolean;
  taskCompleted: boolean;
  requestSubmitted: boolean;
  requestCompleted: boolean;
  requestStatusUpdates: boolean;
};

const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  taskAssigned: true,
  dueReminders: true,
  syncFailure: true,
  taskCompleted: true,
  requestSubmitted: true,
  requestCompleted: true,
  requestStatusUpdates: true,
};

export async function getUserNotificationPreferences(userId: string): Promise<NotificationPreferences> {
  const [user] = await db.select({ notificationPreferences: users.notificationPreferences }).from(users).where(eq(users.id, userId));
  if (!user || !user.notificationPreferences) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  return { ...DEFAULT_NOTIFICATION_PREFERENCES, ...(user.notificationPreferences as NotificationPreferences) };
}

export async function setUserNotificationPreferences(userId: string, prefs: NotificationPreferences): Promise<void> {
  await db.update(users).set({ notificationPreferences: prefs }).where(eq(users.id, userId));
}

export async function createNotification(data: {
  communityId: string;
  recipientUserId: string;
  type: string;
  title: string;
  body: string;
  relatedTaskId?: string;
}): Promise<Notification> {
  const [notif] = await db.insert(notifications).values(data).returning();
  return notif;
}

export async function getNotificationsForUser(userId: string, limit = 50, offset = 0): Promise<Notification[]> {
  return db.select().from(notifications)
    .where(eq(notifications.recipientUserId, userId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
    .offset(offset);
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  const [result] = await db.select({ count: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(
      eq(notifications.recipientUserId, userId),
      sql`${notifications.readAt} IS NULL`,
    ));
  return result?.count ?? 0;
}

export async function markNotificationRead(id: string, userId: string): Promise<Notification | null> {
  const [notif] = await db.update(notifications)
    .set({ readAt: new Date() })
    .where(and(
      eq(notifications.id, id),
      eq(notifications.recipientUserId, userId),
    ))
    .returning();
  return notif ?? null;
}

export async function markAllNotificationsRead(userId: string): Promise<void> {
  await db.update(notifications)
    .set({ readAt: new Date() })
    .where(and(
      eq(notifications.recipientUserId, userId),
      sql`${notifications.readAt} IS NULL`,
    ));
}

/** @deprecated Use getHoaAdminsForCommunity to notify all admins, not just the first. */
export async function getHoaAdminForCommunity(communityId: string): Promise<User | null> {
  const members = await db.select().from(communityMembers)
    .innerJoin(users, eq(communityMembers.userId, users.id))
    .where(and(
      eq(communityMembers.communityId, communityId),
      eq(users.role, "hoa_admin"),
    ))
    .limit(1);
  return members.length > 0 ? members[0].users : null;
}

export async function getHoaAdminsForCommunity(communityId: string): Promise<User[]> {
  const members = await db.select().from(communityMembers)
    .innerJoin(users, eq(communityMembers.userId, users.id))
    .where(and(
      eq(communityMembers.communityId, communityId),
      eq(users.role, "hoa_admin"),
    ));
  return members.map(m => m.users);
}

export async function getPropertyManagersForCommunity(communityId: string): Promise<User[]> {
  const members = await db.select().from(communityMembers)
    .innerJoin(users, eq(communityMembers.userId, users.id))
    .where(and(
      eq(communityMembers.communityId, communityId),
      eq(users.role, "property_manager"),
    ));
  return members.map(m => m.users);
}

export async function getContractorsForCommunity(communityId: string): Promise<User[]> {
  const members = await db.select().from(communityMembers)
    .innerJoin(users, eq(communityMembers.userId, users.id))
    .where(and(
      eq(communityMembers.communityId, communityId),
      inArray(users.role, ["contractor", "admin"]),
    ));
  return members.map(m => m.users);
}

export async function getDriveFolders(communityId: string, parentId?: string | null): Promise<(DriveFolder & { creatorName?: string })[]> {
  const conditions = [eq(driveFolders.communityId, communityId)];
  if (parentId) {
    conditions.push(eq(driveFolders.parentId, parentId));
  } else {
    conditions.push(isNull(driveFolders.parentId));
  }
  const rows = await db.select({
    folder: driveFolders,
    creatorName: users.displayName,
  }).from(driveFolders)
    .leftJoin(users, eq(driveFolders.createdBy, users.id))
    .where(and(...conditions))
    .orderBy(asc(driveFolders.name));
  return rows.map(r => ({ ...r.folder, creatorName: r.creatorName || undefined }));
}

export async function getDriveFiles(communityId: string, folderId?: string | null): Promise<(DriveFile & { uploaderName?: string })[]> {
  const conditions = [eq(driveFiles.communityId, communityId)];
  if (folderId) {
    conditions.push(eq(driveFiles.folderId, folderId));
  } else {
    conditions.push(isNull(driveFiles.folderId));
  }
  const rows = await db.select({
    file: driveFiles,
    uploaderName: users.displayName,
  }).from(driveFiles)
    .leftJoin(users, eq(driveFiles.uploadedBy, users.id))
    .where(and(...conditions))
    .orderBy(asc(driveFiles.name));
  return rows.map(r => ({ ...r.file, uploaderName: r.uploaderName || undefined }));
}

export async function getDriveFolder(id: string): Promise<DriveFolder | null> {
  const [folder] = await db.select().from(driveFolders).where(eq(driveFolders.id, id));
  return folder || null;
}

export async function createDriveFolder(data: { communityId: string; parentId?: string | null; name: string; createdBy: string }): Promise<DriveFolder> {
  const [folder] = await db.insert(driveFolders).values(data).returning();
  return folder;
}

export async function updateDriveFolder(id: string, data: { name: string }): Promise<DriveFolder> {
  const [folder] = await db.update(driveFolders).set({ ...data, updatedAt: new Date() }).where(eq(driveFolders.id, id)).returning();
  return folder;
}

export async function deleteDriveFolder(id: string): Promise<void> {
  const childFolders = await db.select().from(driveFolders).where(eq(driveFolders.parentId, id)).limit(1);
  if (childFolders.length > 0) throw new Error("FOLDER_NOT_EMPTY");
  const childFiles = await db.select().from(driveFiles).where(eq(driveFiles.folderId, id)).limit(1);
  if (childFiles.length > 0) throw new Error("FOLDER_NOT_EMPTY");
  await db.delete(driveFolders).where(eq(driveFolders.id, id));
}

export async function createDriveFile(data: { communityId: string; folderId?: string | null; name: string; fileRef: string; mimeType?: string | null; sizeBytes?: number | null; uploadedBy: string }): Promise<DriveFile> {
  const [file] = await db.insert(driveFiles).values(data).returning();
  return file;
}

export async function updateDriveFile(id: string, data: { name: string }): Promise<DriveFile> {
  const [file] = await db.update(driveFiles).set({ ...data, updatedAt: new Date() }).where(eq(driveFiles.id, id)).returning();
  return file;
}

export async function deleteDriveFile(id: string): Promise<DriveFile> {
  const [file] = await db.delete(driveFiles).where(eq(driveFiles.id, id)).returning();
  return file;
}

export async function getDriveFile(id: string): Promise<DriveFile | null> {
  const [file] = await db.select().from(driveFiles).where(eq(driveFiles.id, id));
  return file || null;
}

export async function getManagerInvoices(userId: string, communityId?: string) {
  return db.select({ invoice: invoices, communityName: communities.name }).from(invoices)
    .innerJoin(communities, eq(communities.id, invoices.communityId))
    .where(and(
      sql`EXISTS (SELECT 1 FROM users manager JOIN community_members m ON m.user_id = manager.id
        WHERE manager.id = ${userId} AND manager.role = 'contractor_manager'
        AND manager.company_id = ${invoices.contractorCompanyId} AND m.community_id = ${invoices.communityId})`,
      communityId ? eq(invoices.communityId, communityId) : undefined,
    )).orderBy(desc(invoices.completionDate)).then(rows => rows.map(r => ({ ...r.invoice, communityName: r.communityName })));
}

export async function getInvoices(communityId?: string): Promise<(Invoice & { communityName?: string })[]> {
  if (communityId) {
    const rows = await db.select({
      invoice: invoices,
      communityName: communities.name,
    }).from(invoices)
      .leftJoin(communities, eq(invoices.communityId, communities.id))
      .where(eq(invoices.communityId, communityId))
      .orderBy(desc(invoices.completionDate));
    return rows.map(r => ({ ...r.invoice, communityName: r.communityName || undefined }));
  }
  const rows = await db.select({
    invoice: invoices,
    communityName: communities.name,
  }).from(invoices)
    .leftJoin(communities, eq(invoices.communityId, communities.id))
    .orderBy(desc(invoices.completionDate));
  return rows.map(r => ({ ...r.invoice, communityName: r.communityName || undefined }));
}

export async function getInvoicesByOrganization(organizationId: string): Promise<(Invoice & { communityName?: string })[]> {
  const rows = await db.select({
    invoice: invoices,
    communityName: communities.name,
  }).from(invoices)
    .innerJoin(communities, eq(invoices.communityId, communities.id))
    .where(eq(communities.organizationId, organizationId))
    .orderBy(desc(invoices.completionDate));
  return rows.map(r => ({ ...r.invoice, communityName: r.communityName || undefined }));
}

export async function getInvoiceById(id: string): Promise<(Invoice & { communityName?: string }) | null> {
  const rows = await db.select({
    invoice: invoices,
    communityName: communities.name,
  }).from(invoices)
    .leftJoin(communities, eq(invoices.communityId, communities.id))
    .where(eq(invoices.id, id));
  if (rows.length === 0) return null;
  return { ...rows[0].invoice, communityName: rows[0].communityName || undefined };
}

export async function createInvoice(data: {
  contractorCompanyId?: string | null;
  communityId: string;
  contractor: string;
  completionDate: string;
  serviceType: string;
  cost: number;
  notes?: string | null;
  pdfObjectKey?: string | null;
  attachmentLabel?: string | null;
  attachmentLayerId?: string | null;
  status?: "draft" | "submitted" | "approved" | "paid" | "void" | null;
  invoiceNumber?: string | null;
  dueDate?: string | null;
  /** ISO-8601 string or null; coerced to Date before writing. */
  paidAt?: string | null;
  referenceNumber?: string | null;
  source?: string | null;
  sourceBatch?: string | null;
}): Promise<Invoice> {
  const { paidAt, ...rest } = data;
  let contractorCompanyId = data.contractorCompanyId;
  if (contractorCompanyId != null) await validateContractorCompany(contractorCompanyId);
  if (contractorCompanyId === undefined) {
    const [company] = await db.select().from(companies).where(and(
      eq(companies.normalizedName, normalizeCompanyName(data.contractor)),
      eq(companies.kind, "contractor"), eq(companies.isActive, true),
    ));
    contractorCompanyId = company?.id ?? null;
  }
  const [invoice] = await db.insert(invoices).values({
    ...rest,
    contractorCompanyId,
    paidAt: paidAt != null ? new Date(paidAt) : null,
  }).returning();
  return invoice;
}

export async function updateInvoice(id: string, data: Partial<{
  contractorCompanyId: string | null;
  contractor: string;
  completionDate: string;
  serviceType: string;
  cost: number;
  notes: string | null;
  pdfObjectKey: string | null;
  attachmentLabel: string | null;
  attachmentLayerId: string | null;
  status: "draft" | "submitted" | "approved" | "paid" | "void" | null;
  invoiceNumber: string | null;
  dueDate: string | null;
  /** ISO-8601 string or null; coerced to Date before writing. */
  paidAt: string | null;
  referenceNumber: string | null;
  source: string | null;
  sourceBatch: string | null;
}>): Promise<Invoice | null> {
  if (data.contractorCompanyId != null) await validateContractorCompany(data.contractorCompanyId);
  const { paidAt, ...restData } = data;
  // Only include paidAt in the SET clause when the caller explicitly passed it
  // (undefined = caller did not mention this field → leave it alone in the DB).
  const paidAtPatch = paidAt !== undefined
    ? { paidAt: paidAt != null ? new Date(paidAt) : null }
    : {};
  const [invoice] = await db.update(invoices)
    .set({ ...restData, ...paidAtPatch, updatedAt: new Date() })
    .where(eq(invoices.id, id))
    .returning();
  return invoice || null;
}

export async function deleteInvoice(id: string): Promise<void> {
  await db.delete(invoices).where(eq(invoices.id, id));
}

/**
 * Atomically delete all invoices and tasks belonging to a specific import batch.
 *
 * The shared batch identifier must be the value stored in both
 * `invoices.source_batch` and `tasks.origin` for the import run.
 * Both deletes run in a single transaction — either both commit or neither does,
 * so there are no orphaned rows in either direction.
 *
 * Returns the count of rows removed from each table.
 */
export async function deleteImportBatch(
  sourceBatch: string,
): Promise<{ invoicesDeleted: number; tasksDeleted: number }> {
  return db.transaction(async (tx) => {
    const deletedInvoices = await tx
      .delete(invoices)
      .where(eq(invoices.sourceBatch, sourceBatch))
      .returning({ id: invoices.id });
    const deletedTasks = await tx
      .delete(tasks)
      .where(eq(tasks.origin, sourceBatch))
      .returning({ id: tasks.id });
    return {
      invoicesDeleted: deletedInvoices.length,
      tasksDeleted: deletedTasks.length,
    };
  });
}

export async function getContracts(communityId?: string, contractorUserId?: string): Promise<(Contract & { communityName?: string; contractorName?: string })[]> {
  const conditions = [];
  if (communityId) conditions.push(eq(contracts.communityId, communityId));
  if (contractorUserId) conditions.push(eq(contracts.contractorUserId, contractorUserId));

  const rows = await db.select({
    contract: contracts,
    communityName: communities.name,
    contractorName: users.displayName,
  }).from(contracts)
    .leftJoin(communities, eq(contracts.communityId, communities.id))
    .leftJoin(users, eq(contracts.contractorUserId, users.id))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(contracts.createdAt));
  return rows.map(r => ({ ...r.contract, communityName: r.communityName || undefined, contractorName: r.contractorName || undefined }));
}

export async function getContractById(id: string): Promise<(Contract & { communityName?: string; contractorName?: string }) | null> {
  const rows = await db.select({
    contract: contracts,
    communityName: communities.name,
    contractorName: users.displayName,
  }).from(contracts)
    .leftJoin(communities, eq(contracts.communityId, communities.id))
    .leftJoin(users, eq(contracts.contractorUserId, users.id))
    .where(eq(contracts.id, id));
  if (rows.length === 0) return null;
  return { ...rows[0].contract, communityName: rows[0].communityName || undefined, contractorName: rows[0].contractorName || undefined };
}

type ContractWrite = {
  communityId: string;
  contractorUserId?: string;
  contractorCompanyId?: string;
  contractType: string;
  startDate: string;
  endDate: string;
  servicesIncluded?: string[];
  pdfObjectKey?: string | null;
  isActive?: boolean;
};

async function resolveContractHolder(
  data: Pick<ContractWrite, "contractorUserId" | "contractorCompanyId">,
  database: Pick<typeof db, "select">, existing?: Contract,
) {
  // A changed legacy user infers its company. A changed company alone retains
  // the effective user and must agree with it; neither field silently wins.
  const userId = data.contractorUserId ?? existing?.contractorUserId ?? null;
  const [user] = userId ? await database.select().from(users).where(eq(users.id, userId)) : [];
  if (userId && (!user || !canHoldContract(user))) throw new WorkValidationError("Selected user is not a contractor");
  const companyId = data.contractorCompanyId ??
    (data.contractorUserId !== undefined ? user?.companyId : existing?.contractorCompanyId) ?? user?.companyId;
  if (!companyId) throw new WorkValidationError("Contractor must have a company");
  await validateContractorCompany(companyId, database);
  if (user && user.companyId !== companyId) throw new WorkValidationError("Contractor user and company must match");
  return { contractorUserId: userId, contractorCompanyId: companyId };
}

export async function createContract(data: ContractWrite): Promise<Contract> {
  return db.transaction(async tx => {
    const holder = await resolveContractHolder(data, tx);
    const [contract] = await tx.insert(contracts).values({ ...data, ...holder }).returning();
    return contract;
  });
}

export async function updateContract(id: string, data: Partial<Omit<ContractWrite, "communityId">>): Promise<Contract | null> {
  return db.transaction(async tx => {
    const [existing] = await tx.select().from(contracts).where(eq(contracts.id, id)).for("update");
    if (!existing) return null;
    const holder = await resolveContractHolder(data, tx, existing);
    const [contract] = await tx.update(contracts).set({ ...data, ...holder, updatedAt: new Date() })
      .where(eq(contracts.id, id)).returning();
    return contract;
  });
}

export async function deleteContract(id: string): Promise<void> {
  await db.delete(contracts).where(eq(contracts.id, id));
}

/* ─── Contacts ──────────────────────────────────────────────────────────── */
export async function getContacts(communityId?: string): Promise<(Contact & { communityName?: string })[]> {
  if (communityId) {
    return db.select().from(contacts).where(eq(contacts.communityId, communityId)).orderBy(contacts.name);
  }
  const rows = await db.select({
    id: contacts.id,
    communityId: contacts.communityId,
    name: contacts.name,
    title: contacts.title,
    company: contacts.company,
    phone: contacts.phone,
    email: contacts.email,
    contactType: contacts.contactType,
    notes: contacts.notes,
    createdAt: contacts.createdAt,
    communityName: communities.name,
  }).from(contacts)
    .leftJoin(communities, eq(contacts.communityId, communities.id))
    .orderBy(contacts.name);
  return rows.map(r => ({ ...r, communityName: r.communityName ?? undefined }));
}

export async function getContactsForCommunities(communityIds: string[]): Promise<(Contact & { communityName?: string })[]> {
  if (communityIds.length === 0) return [];
  const rows = await db.select({
    id: contacts.id,
    communityId: contacts.communityId,
    name: contacts.name,
    title: contacts.title,
    company: contacts.company,
    phone: contacts.phone,
    email: contacts.email,
    contactType: contacts.contactType,
    notes: contacts.notes,
    createdAt: contacts.createdAt,
    communityName: communities.name,
  }).from(contacts)
    .leftJoin(communities, eq(contacts.communityId, communities.id))
    .where(inArray(contacts.communityId, communityIds))
    .orderBy(contacts.name);
  return rows.map(r => ({ ...r, communityName: r.communityName ?? undefined }));
}

export async function getContactById(id: string): Promise<Contact | undefined> {
  const [contact] = await db.select().from(contacts).where(eq(contacts.id, id));
  return contact;
}

export async function createContact(data: InsertContact): Promise<Contact> {
  const [contact] = await db.insert(contacts).values(data).returning();
  return contact;
}

export async function updateContact(id: string, data: Partial<InsertContact>): Promise<Contact | null> {
  const [contact] = await db.update(contacts).set(data).where(eq(contacts.id, id)).returning();
  return contact || null;
}

export async function deleteContact(id: string): Promise<void> {
  await db.delete(contacts).where(eq(contacts.id, id));
}

export async function insertPushTickets(entries: { ticketId: string; token: string }[]): Promise<void> {
  if (entries.length === 0) return;
  await db.insert(pushTickets).values(entries);
}

export async function getPendingPushTicketsOlderThan(cutoff: Date): Promise<PushTicket[]> {
  return db.select().from(pushTickets).where(lt(pushTickets.createdAt, cutoff));
}

export async function deletePushTicketsByIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(pushTickets).where(inArray(pushTickets.id, ids));
}

export async function addAssetAttachment(data: {
  assetId: string;
  communityId: string;
  fileRef: string;
  url: string;
  uploadedBy: string;
  idempotencyKey: string;
  capturedAt?: Date;
}): Promise<AssetAttachment> {
  const [attachment] = await db.insert(assetAttachments).values(data).returning();
  return attachment;
}

export async function getAssetAttachmentByIdempotencyKey(
  assetId: string,
  idempotencyKey: string,
): Promise<AssetAttachment | null> {
  const [row] = await db
    .select()
    .from(assetAttachments)
    .where(and(eq(assetAttachments.assetId, assetId), eq(assetAttachments.idempotencyKey, idempotencyKey)));
  return row || null;
}

export async function getAssetAttachments(assetId: string): Promise<AssetAttachment[]> {
  return db
    .select()
    .from(assetAttachments)
    .where(eq(assetAttachments.assetId, assetId))
    .orderBy(desc(assetAttachments.createdAt));
}

export async function deleteAssetAttachment(assetId: string, attachmentId: string): Promise<boolean> {
  const result = await db
    .delete(assetAttachments)
    .where(and(eq(assetAttachments.id, attachmentId), eq(assetAttachments.assetId, assetId)))
    .returning({ id: assetAttachments.id });
  return result.length > 0;
}

// ---------------------------------------------------------------------------
// Admin Dashboard Aggregate Endpoint
// ---------------------------------------------------------------------------

export interface AdminDashboardData {
  totals: {
    communities: number;
    communitiesOnboarding: number;
    communitiesAddedThisMonth: number;
    activeAssets: number;
    assetsAddedThisMonth: number;
    incompleteAssets: number;
    completenessPct: number;
    mapLayers: number;
  };
  exceptions: {
    communitiesWithOverdueWork: number;
    requestsUnacknowledged48h: { count: number; oldestDays: number | null };
    communitiesQuiet14d: number;
    onboardingStalled30d: number;
  };
  activityTrend: Array<{
    isoWeek: string;
    completedCount: number;
    openCount: number;
  }>;
  reliability: {
    onTimeServicePct30d: null;
    missedServices30d: null;
    photoProofPct30d: number | null;
  };
  business: {
    invoicedThisMonthCents: number;
    unpaidOver30dCents: null;
    unpaidOver30dCount: null;
    contractsExpiring60d: number;
    contractsExpiredUnrenewed: number;
  };
  completenessDistribution: {
    pct98to100: number;
    pct90to98: number;
    pct70to90: number;
    pctBelow70: number;
  };
  users: {
    active30d: null;
    contractorsActive7d: null;
    hoaMembersAddedThisMonth: number;
  };
}

// Cancelling or declining a client work order stamps cancelled_at / declined_at and
// deliberately leaves `status` unchanged. Every task count on the admin dashboard must
// therefore exclude both terminal states, or withdrawn work shows up as open/unacknowledged.
const NOT_TERMINAL = "cancelled_at IS NULL AND declined_at IS NULL";

// Origins whose completions are never eligible for the photo-rate KPI — these are
// historical imports that never carried a field photo opportunity.
export const IMPORT_ORIGINS = ['master_bill_import', 'contract_schedule'] as const;
/** Returns SQL predicate fragments (IS DISTINCT FROM) excluding import-origin rows for the given tasks-table alias.
 *  Uses IS DISTINCT FROM instead of NOT IN so that NULL-origin rows (ordinary contractor/admin work) are never dropped. */
export function importOriginExclude(tableAlias: string = 't'): string {
  return IMPORT_ORIGINS
    .map(o => `${tableAlias}.origin IS DISTINCT FROM '${o}'`)
    .join(' AND ');
}

export async function getAdminDashboard(): Promise<AdminDashboardData> {
  const t0 = Date.now();

  // ── Load all active assets + properties once; used for multiple metrics ───
  const allTypeRows = await getAssetTypeCache();
  const typeTemplateMap = new Map(allTypeRows.map(t => [t.key, t]));
  const allActiveAssets = await db
    .select({ id: assets.id, assetType: assets.assetType, communityId: assets.communityId })
    .from(assets)
    .where(eq(assets.isArchived, false));

  const allProps = allActiveAssets.length > 0
    ? await db
        .select({ assetId: assetProperties.assetId, key: assetProperties.key })
        .from(assetProperties)
        .where(inArray(assetProperties.assetId, allActiveAssets.map(a => a.id)))
    : [];

  const propKeysByAsset = new Map<string, Set<string>>();
  for (const p of allProps) {
    if (!propKeysByAsset.has(p.assetId)) propKeysByAsset.set(p.assetId, new Set());
    propKeysByAsset.get(p.assetId)!.add(p.key);
  }

  // Per-community completeness (using ASSET_TYPE_TEMPLATES required keys — same as getAdminSummary)
  // completeCount[communityId] = number of complete active assets
  // totalCount[communityId]    = total active assets
  const completeCountByCommunity = new Map<string, number>();
  const totalCountByCommunity = new Map<string, number>();
  let globalIncomplete = 0;

  for (const asset of allActiveAssets) {
    const cid = asset.communityId;
    totalCountByCommunity.set(cid, (totalCountByCommunity.get(cid) ?? 0) + 1);
    const template = typeTemplateMap.get(asset.assetType);
    const required: string[] = template?.requiredKeys ?? [];
    const propKeys = propKeysByAsset.get(asset.id) ?? new Set<string>();
    const isComplete = required.every(k => propKeys.has(k));
    if (isComplete) {
      completeCountByCommunity.set(cid, (completeCountByCommunity.get(cid) ?? 0) + 1);
    } else {
      globalIncomplete++;
    }
  }

  const totalActive = allActiveAssets.length;
  const completenessPct = totalActive > 0 ? Math.round(((totalActive - globalIncomplete) / totalActive) * 100) : 100;

  console.log(`[admin/dashboard] asset data loaded (${Date.now() - t0}ms)`);

  // ── SQL aggregates (run in parallel for speed) ────────────────────────────
  const t1 = Date.now();
  const [
    totalsResult,
    exceptionsResult,
    trendResult,
    photoProofResult,
    businessResult,
    usersResult,
  ] = await Promise.all([
    // totals: counts that don't need ASSET_TYPE_TEMPLATES
    pool.query<{
      communities: string;
      communities_added_this_month: string;
      active_assets: string;
      assets_added_this_month: string;
      map_layers: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM communities)::text AS communities,
        (SELECT COUNT(*) FROM communities WHERE created_at >= date_trunc('month', now()))::text AS communities_added_this_month,
        (SELECT COUNT(*) FROM assets WHERE is_archived = false)::text AS active_assets,
        (SELECT COUNT(*) FROM assets WHERE is_archived = false AND created_at >= date_trunc('month', now()))::text AS assets_added_this_month,
        (SELECT COUNT(*) FROM map_layers)::text AS map_layers
    `),

    // exceptions
    pool.query<{
      communities_overdue: string;
      unack_count: string;
      unack_oldest_days: string | null;
      communities_quiet: string;
      onboarding_stalled: string;
    }>(`
      SELECT
        (
          -- NOTE: cancelled_at/declined_at IS NULL excludes both terminal client states from overdue counts
          SELECT COUNT(DISTINCT community_id)
          FROM tasks
          WHERE due_date < now()
            AND status NOT IN ('completed')
            AND ${NOT_TERMINAL}
        )::text AS communities_overdue,
        (
          SELECT COUNT(*)
          FROM tasks
          WHERE status = 'submitted'
            AND created_at < now() - interval '48 hours'
            AND ${NOT_TERMINAL}
        )::text AS unack_count,
        (
          SELECT EXTRACT(DAY FROM now() - MIN(created_at))::text
          FROM tasks
          WHERE status = 'submitted'
            AND created_at < now() - interval '48 hours'
            AND ${NOT_TERMINAL}
        ) AS unack_oldest_days,
        (
          SELECT COUNT(DISTINCT c.id)
          FROM communities c
          WHERE GREATEST(
            COALESCE((SELECT MAX(tc.completed_at) FROM task_completions tc JOIN tasks t ON t.id = tc.task_id WHERE t.community_id = c.id), 'epoch'::timestamp),
            COALESCE((SELECT MAX(sv.completed_at) FROM service_visits sv WHERE sv.community_id = c.id), 'epoch'::timestamp),
            COALESCE((SELECT MAX(an.created_at) FROM asset_notes an WHERE an.community_id = c.id), 'epoch'::timestamp)
          ) < now() - interval '14 days'
        )::text AS communities_quiet,
        (
          SELECT COUNT(DISTINCT c2.id)
          FROM communities c2
          WHERE NOT EXISTS (
            SELECT 1 FROM assets a
            WHERE a.community_id = c2.id
              AND a.created_at >= now() - interval '30 days'
              AND a.is_archived = false
          )
          AND (SELECT COUNT(*) FROM assets a2 WHERE a2.community_id = c2.id AND a2.is_archived = false) = 0
        )::text AS onboarding_stalled
    `),

    // activityTrend: last 8 ISO weeks
    pool.query<{ iso_week: string; completed_count: string; open_count: string }>(`
      WITH weeks AS (SELECT generate_series(0, 7) AS offset_weeks),
      week_bounds AS (
        SELECT
          date_trunc('week', now()) - (offset_weeks * interval '1 week') AS week_start,
          date_trunc('week', now()) - (offset_weeks * interval '1 week') + interval '7 days' AS week_end,
          to_char(date_trunc('week', now()) - (offset_weeks * interval '1 week'), 'IYYY-IW') AS iso_week
        FROM weeks
      )
      SELECT
        wb.iso_week,
        (SELECT COUNT(*) FROM task_completions tc WHERE tc.completed_at >= wb.week_start AND tc.completed_at < wb.week_end)::text AS completed_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.created_at >= wb.week_start AND t.created_at < wb.week_end AND t.status NOT IN ('completed') AND ${NOT_TERMINAL})::text AS open_count
      FROM week_bounds wb
      ORDER BY wb.week_start ASC
    `),

    // photoProofPct30d — excludes import-origin completions (not eligible for field photos)
    pool.query<{ photo_proof_pct: string | null }>(`
      SELECT
        CASE WHEN COUNT(DISTINCT tc.id) > 0
          THEN ROUND(
            COUNT(DISTINCT tc.id) FILTER (WHERE a.id IS NOT NULL)::numeric
            / COUNT(DISTINCT tc.id)::numeric * 100,
            1
          )::text
          ELSE NULL
        END AS photo_proof_pct
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      LEFT JOIN attachments a ON a.task_completion_id = tc.id
      WHERE tc.completed_at >= now() - interval '30 days'
        AND ${importOriginExclude()}
    `),

    // business
    pool.query<{
      invoiced_cents: string;
      contracts_expiring_60d: string;
      contracts_expired_unrenewed: string;
    }>(`
      SELECT
        COALESCE((SELECT SUM(cost * 100) FROM invoices WHERE completion_date >= date_trunc('month', now())), 0)::text AS invoiced_cents,
        (SELECT COUNT(*) FROM contracts WHERE end_date BETWEEN CURRENT_DATE AND CURRENT_DATE + interval '60 days' AND is_active = true)::text AS contracts_expiring_60d,
        (SELECT COUNT(*) FROM contracts WHERE end_date < CURRENT_DATE AND is_active = true)::text AS contracts_expired_unrenewed
    `),

    // users
    pool.query<{ hoa_added_this_month: string }>(`
      SELECT COUNT(*)::text AS hoa_added_this_month
      FROM users
      WHERE role = 'hoa_member'
        AND created_at >= date_trunc('month', now())
    `),
  ]);

  console.log(`[admin/dashboard] SQL aggregates (${Date.now() - t1}ms)`);

  // ── Per-community completeness → communitiesOnboarding + distribution ─────
  // Fetch all community IDs so communities with zero assets are included
  const allCommunityIds = await db.select({ id: communities.id }).from(communities);

  let communitiesOnboarding = 0;
  const dist = { pct98to100: 0, pct90to98: 0, pct70to90: 0, pctBelow70: 0 };

  for (const { id } of allCommunityIds) {
    const total = totalCountByCommunity.get(id) ?? 0;
    const complete = completeCountByCommunity.get(id) ?? 0;
    const pct = total === 0 ? 0 : (complete / total) * 100;
    if (pct < 90) communitiesOnboarding++;
    if (pct >= 98) dist.pct98to100++;
    else if (pct >= 90) dist.pct90to98++;
    else if (pct >= 70) dist.pct70to90++;
    else dist.pctBelow70++;
  }

  const tr = totalsResult.rows[0];
  const er = exceptionsResult.rows[0];
  const br = businessResult.rows[0];
  const photoProofPct = photoProofResult.rows[0]?.photo_proof_pct != null
    ? Number(photoProofResult.rows[0].photo_proof_pct)
    : null;

  console.log(`[admin/dashboard] total wall-clock (${Date.now() - t0}ms)`);

  return {
    totals: {
      communities: Number(tr.communities),
      communitiesOnboarding,
      communitiesAddedThisMonth: Number(tr.communities_added_this_month),
      activeAssets: Number(tr.active_assets),
      assetsAddedThisMonth: Number(tr.assets_added_this_month),
      incompleteAssets: globalIncomplete,
      completenessPct,
      mapLayers: Number(tr.map_layers),
    },
    exceptions: {
      communitiesWithOverdueWork: Number(er.communities_overdue),
      requestsUnacknowledged48h: {
        count: Number(er.unack_count),
        oldestDays: er.unack_oldest_days != null ? Number(er.unack_oldest_days) : null,
      },
      communitiesQuiet14d: Number(er.communities_quiet),
      onboardingStalled30d: Number(er.onboarding_stalled),
    },
    activityTrend: trendResult.rows.map(r => ({
      isoWeek: r.iso_week,
      completedCount: Number(r.completed_count),
      openCount: Number(r.open_count),
    })),
    reliability: {
      onTimeServicePct30d: null, // service_schedules stores day_of_week patterns, not per-date rows
      missedServices30d: null,   // service_schedules stores day_of_week patterns, not per-date rows
      photoProofPct30d: photoProofPct,
    },
    business: {
      invoicedThisMonthCents: Math.round(Number(br.invoiced_cents)),
      unpaidOver30dCents: null,  // invoices table has no status column
      unpaidOver30dCount: null,  // invoices table has no status column
      contractsExpiring60d: Number(br.contracts_expiring_60d),
      contractsExpiredUnrenewed: Number(br.contracts_expired_unrenewed),
    },
    completenessDistribution: dist,
    users: {
      active30d: null,           // users table has no last-login/activity timestamp
      contractorsActive7d: null, // users table has no last-login/activity timestamp
      hoaMembersAddedThisMonth: Number(usersResult.rows[0]?.hoa_added_this_month ?? 0),
    },
  };
}

// ─── Organization CRUD ────────────────────────────────────────────────────────

export async function createOrganization(data: NewOrganization): Promise<Organization> {
  const [org] = await db.insert(organizations).values(data).returning();
  return org;
}

export async function getOrganizationById(id: string): Promise<Organization | undefined> {
  const [org] = await db.select().from(organizations).where(eq(organizations.id, id));
  return org;
}

export async function listOrganizations(): Promise<Organization[]> {
  return db.select().from(organizations).orderBy(organizations.name);
}

export async function updateOrganization(id: string, data: Partial<NewOrganization>): Promise<Organization | undefined> {
  const [updated] = await db.update(organizations).set(data).where(eq(organizations.id, id)).returning();
  return updated;
}

export async function deleteOrganization(id: string): Promise<boolean> {
  const result = await db.delete(organizations).where(eq(organizations.id, id)).returning();
  return result.length > 0;
}

// ─── Branch (community with organizationId) helpers ──────────────────────────

export async function listBranchesByOrg(orgId: string): Promise<Community[]> {
  return db.select().from(communities)
    .where(eq(communities.organizationId, orgId))
    .orderBy(communities.code, communities.name);
}

export async function orgHasBranches(orgId: string): Promise<boolean> {
  const [row] = await db.select({ count: count() }).from(communities)
    .where(eq(communities.organizationId, orgId));
  return Number(row?.count ?? 0) > 0;
}

export async function createBranch(data: {
  organizationId: string;
  name: string;
  code: string;
  address?: string;
  city?: string;
  description?: string;
}): Promise<Community> {
  // Single atomic insert so a duplicate-code unique violation leaves no orphaned community row
  const [branch] = await db.insert(communities).values({
    name: data.name,
    description: data.description ?? null,
    organizationId: data.organizationId,
    code: data.code,
    address: data.address ?? null,
    city: data.city ?? null,
  }).returning();
  return branch;
}

export async function getBranchOrgId(communityId: string): Promise<string | null | undefined> {
  // Returns undefined if not found, null if found but not a branch (no organizationId)
  const [row] = await db.select({ organizationId: communities.organizationId })
    .from(communities).where(eq(communities.id, communityId));
  if (!row) return undefined;
  return row.organizationId ?? null;
}

export async function deleteBranch(communityId: string): Promise<{
  deleted: boolean; notABranch?: boolean; conflict?: string;
}> {
  // Only delete communities that belong to an organization (i.e. commercial branches)
  const [existing] = await db.select({ id: communities.id, organizationId: communities.organizationId })
    .from(communities).where(eq(communities.id, communityId));
  if (!existing) return { deleted: false };
  if (!existing.organizationId) return { deleted: false, notABranch: true };

  // Preflight: exhaustively check every community-scoped cascade-FK table using a single raw
  // SQL query. Raw SQL avoids TypeScript column-type issues and naturally covers ALL tables
  // (tasks, assets, members, layers, notes, template_runs, task_schedules, export_jobs,
  //  service_schedules, service_visits, asset_attachments, contacts, notifications,
  //  drive_folders, drive_files, invoices, contracts, offline_packs).
  const preflightSQL = `
    SELECT tbl, cnt FROM (VALUES
      ('tasks',            (SELECT COUNT(*) FROM tasks            WHERE community_id = $1)),
      ('assets',           (SELECT COUNT(*) FROM assets           WHERE community_id = $1)),
      ('members',          (SELECT COUNT(*) FROM community_members WHERE community_id = $1)),
      ('map layers',       (SELECT COUNT(*) FROM map_layers       WHERE community_id = $1)),
      ('asset notes',      (SELECT COUNT(*) FROM asset_notes      WHERE community_id = $1)),
      ('template runs',    (SELECT COUNT(*) FROM template_runs    WHERE community_id = $1)),
      ('task schedules',   (SELECT COUNT(*) FROM task_schedules   WHERE community_id = $1)),
      ('export jobs',      (SELECT COUNT(*) FROM exports          WHERE community_id = $1)),
      ('service schedules',(SELECT COUNT(*) FROM service_schedules WHERE community_id = $1)),
      ('service visits',   (SELECT COUNT(*) FROM service_visits   WHERE community_id = $1)),
      ('asset attachments',(SELECT COUNT(*) FROM asset_attachments WHERE community_id = $1)),
      ('contacts',         (SELECT COUNT(*) FROM contacts         WHERE community_id = $1)),
      ('notifications',    (SELECT COUNT(*) FROM notifications    WHERE community_id = $1)),
      ('drive folders',    (SELECT COUNT(*) FROM drive_folders    WHERE community_id = $1)),
      ('drive files',      (SELECT COUNT(*) FROM drive_files      WHERE community_id = $1)),
      ('invoices',         (SELECT COUNT(*) FROM invoices         WHERE community_id = $1)),
      ('contracts',        (SELECT COUNT(*) FROM contracts        WHERE community_id = $1)),
      ('offline packs',    (SELECT COUNT(*) FROM offline_packs    WHERE community_id = $1))
    ) AS t(tbl, cnt)
    WHERE cnt > 0
  `;
  const { rows: conflictRows } = await pool.query(preflightSQL, [communityId]);
  if (conflictRows.length > 0) {
    const parts = conflictRows.map((r: { tbl: string; cnt: string }) => `${r.cnt} ${r.tbl}`);
    return { deleted: false, conflict: `Branch still has ${parts.join(', ')} — remove them first` };
  }

  const result = await db.delete(communities).where(eq(communities.id, communityId)).returning();
  return { deleted: result.length > 0 };
}

export async function updateBranch(communityId: string, data: {
  code?: string;
  address?: string | null;
  city?: string | null;
  name?: string;
  description?: string | null;
}): Promise<Community | undefined> {
  const [updated] = await db.update(communities).set(data).where(eq(communities.id, communityId)).returning();
  return updated;
}

// ─── Branch Group CRUD ────────────────────────────────────────────────────────

export async function getCommunityIdsForOrganization(orgId: string): Promise<string[]> {
  const orgComms = await db
    .select({ id: communities.id })
    .from(communities)
    .where(eq(communities.organizationId, orgId));
  return orgComms.map(community => community.id);
}

export async function createBranchGroup(orgId: string, data: {
  name: string;
  color?: string;
  sortOrder?: number;
}): Promise<BranchGroup> {
  const [group] = await db.insert(branchGroups).values({
    organizationId: orgId,
    name: data.name,
    color: data.color,
    sortOrder: data.sortOrder ?? 0,
  }).returning();
  return group;
}

export async function listBranchGroups(orgId: string): Promise<BranchGroup[]> {
  return db.select().from(branchGroups)
    .where(eq(branchGroups.organizationId, orgId))
    .orderBy(branchGroups.sortOrder, branchGroups.name);
}

export async function listBranchGroupsWithMembers(
  orgId: string,
): Promise<(BranchGroup & { memberIds: string[]; memberCount: number })[]> {
  const groups = await listBranchGroups(orgId);
  if (groups.length === 0) return [];
  const groupIds = groups.map(g => g.id);
  const memberRows = await db.select({
    groupId: branchGroupMembers.groupId,
    communityId: branchGroupMembers.communityId,
  }).from(branchGroupMembers).where(inArray(branchGroupMembers.groupId, groupIds));
  const membersByGroup = new Map<string, string[]>();
  for (const row of memberRows) {
    if (!membersByGroup.has(row.groupId)) membersByGroup.set(row.groupId, []);
    membersByGroup.get(row.groupId)!.push(row.communityId);
  }
  return groups.map(g => {
    const ids = membersByGroup.get(g.id) ?? [];
    return { ...g, memberIds: ids, memberCount: ids.length };
  });
}

export async function updateBranchGroup(id: string, data: Partial<NewBranchGroup>): Promise<BranchGroup | undefined> {
  const [updated] = await db.update(branchGroups).set(data).where(eq(branchGroups.id, id)).returning();
  return updated;
}

export async function deleteBranchGroup(id: string): Promise<boolean> {
  const result = await db.delete(branchGroups).where(eq(branchGroups.id, id)).returning();
  return result.length > 0;
}

// ─── Branch group sets ────────────────────────────────────────────────────────

export async function getGroupSets(orgId: string): Promise<(BranchGroupSet & { groupCount: number })[]> {
  const sets = await db.select().from(branchGroupSets)
    .where(eq(branchGroupSets.organizationId, orgId))
    .orderBy(branchGroupSets.sortOrder, branchGroupSets.name);
  if (sets.length === 0) return [];
  const groups = await db.select({ setId: branchGroups.setId })
    .from(branchGroups)
    .where(eq(branchGroups.organizationId, orgId));
  const counts = new Map<string, number>();
  for (const g of groups) {
    if (g.setId) counts.set(g.setId, (counts.get(g.setId) ?? 0) + 1);
  }
  return sets.map(s => ({ ...s, groupCount: counts.get(s.id) ?? 0 }));
}

export async function createGroupSet(orgId: string, data: {
  name: string;
  sortOrder?: number;
}): Promise<BranchGroupSet> {
  const [set] = await db.insert(branchGroupSets).values({
    organizationId: orgId,
    name: data.name,
    sortOrder: data.sortOrder ?? 0,
  }).returning();
  return set;
}

export async function updateGroupSet(id: string, data: Partial<NewBranchGroupSet>): Promise<BranchGroupSet | undefined> {
  const [updated] = await db.update(branchGroupSets).set(data).where(eq(branchGroupSets.id, id)).returning();
  return updated;
}

export async function deleteGroupSet(id: string): Promise<boolean> {
  // Groups in the set fall back to set_id NULL via ON DELETE SET NULL, and
  // the FK's referential-action UPDATE fires branch_groups_propagate_set_id_trg,
  // which nulls member rows' set_id too (verified empirically).
  const result = await db.delete(branchGroupSets).where(eq(branchGroupSets.id, id)).returning();
  return result.length > 0;
}

export async function setBranchGroupMembers(groupId: string, communityIds: string[]): Promise<void> {
  await db.transaction(async (tx) => {
    const [group] = await tx.select().from(branchGroups).where(eq(branchGroups.id, groupId));
    await tx.delete(branchGroupMembers).where(eq(branchGroupMembers.groupId, groupId));
    if (communityIds.length > 0) {
      // Move semantics: assigning a location to a group in a set removes its
      // existing membership in any other group of the same set, in the same
      // transaction.  Reassigning North → Central must not 500.
      if (group?.setId) {
        const siblingGroupIds = tx
          .select({ id: branchGroups.id })
          .from(branchGroups)
          .where(and(eq(branchGroups.setId, group.setId), ne(branchGroups.id, groupId)));
        await tx.delete(branchGroupMembers).where(and(
          inArray(branchGroupMembers.communityId, communityIds),
          inArray(branchGroupMembers.groupId, siblingGroupIds),
        ));
      }
      // set_id is intentionally NOT supplied — a DB trigger derives it from
      // branch_groups so bulk loads and future callers are covered too.
      await tx.insert(branchGroupMembers).values(
        communityIds.map((communityId) => ({ groupId, communityId }))
      );
    }
  });
}

// ─── Portfolio query ──────────────────────────────────────────────────────────

export async function getPortfolioForOrg(orgId: string): Promise<{
  organization: Organization;
  branches: Community[];
  groups: (BranchGroup & { branchIds: string[] })[];
  groupSets: BranchGroupSet[];
} | null> {
  const org = await getOrganizationById(orgId);
  if (!org) return null;

  const [branches, groups, rawGroupSets] = await Promise.all([
    listBranchesByOrg(orgId),
    listBranchGroups(orgId),
    db.select().from(branchGroupSets)
      .where(eq(branchGroupSets.organizationId, orgId))
      .orderBy(branchGroupSets.sortOrder, branchGroupSets.name),
  ]);

  // Load all group members for this org's groups in one query
  const groupIds = groups.map(g => g.id);
  let memberRows: { groupId: string; communityId: string }[] = [];
  if (groupIds.length > 0) {
    memberRows = await db.select({
      groupId: branchGroupMembers.groupId,
      communityId: branchGroupMembers.communityId,
    }).from(branchGroupMembers).where(inArray(branchGroupMembers.groupId, groupIds));
  }

  const membersByGroup = new Map<string, string[]>();
  for (const row of memberRows) {
    if (!membersByGroup.has(row.groupId)) membersByGroup.set(row.groupId, []);
    membersByGroup.get(row.groupId)!.push(row.communityId);
  }

  const groupsWithMembers = groups.map(g => ({
    ...g,
    branchIds: membersByGroup.get(g.id) ?? [],
  }));

  return { organization: org, branches, groups: groupsWithMembers, groupSets: rawGroupSets };
}

// ─── Portfolio Phase 2b: read aggregates ─────────────────────────────────────

export async function getPortfolioDashboard(orgId: string) {
  const t0 = Date.now();

  // Compute ISO week bounds (Mon–Sun) in server local time
  const now = new Date();
  const dayOfWeek = now.getDay(); // 0=Sun, 1=Mon, ...
  const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const weekStartDate = new Date(now);
  weekStartDate.setDate(now.getDate() + diffToMonday);
  weekStartDate.setHours(0, 0, 0, 0);
  const weekEndDate = new Date(weekStartDate);
  weekEndDate.setDate(weekStartDate.getDate() + 6);
  weekEndDate.setHours(23, 59, 59, 999);
  const weekStart = weekStartDate.toISOString().slice(0, 10); // YYYY-MM-DD
  const weekEnd = weekEndDate.toISOString().slice(0, 10);

  const [
    totalsResult,
    workOrdersResult,
    photoProofResult,
    thisWeekResult,
    thisWeekItemsResult,
    byGroupResult,
  ] = await Promise.all([
    // totals: branch + asset counts for the org
    pool.query<{
      branches: string;
      assets_mapped: string;
      irrigation_zones: string;
      trees: string;
      snow_zones: string;
      services_logged: string;
    }>(`
      SELECT
        (SELECT COUNT(*) FROM communities WHERE organization_id = $1)::text AS branches,
        (SELECT COUNT(*) FROM assets a
           JOIN communities c ON c.id = a.community_id
          WHERE c.organization_id = $1 AND a.is_archived = false)::text AS assets_mapped,
        (SELECT COUNT(*) FROM assets a
           JOIN communities c ON c.id = a.community_id
          WHERE c.organization_id = $1 AND a.is_archived = false AND a.asset_type = 'zone')::text AS irrigation_zones,
        (SELECT COUNT(*) FROM assets a
           JOIN communities c ON c.id = a.community_id
          WHERE c.organization_id = $1 AND a.is_archived = false AND a.asset_type = 'tree')::text AS trees,
        (SELECT COUNT(*) FROM assets a
           JOIN communities c ON c.id = a.community_id
          WHERE c.organization_id = $1 AND a.is_archived = false AND a.asset_type = 'snow_area')::text AS snow_zones,
        -- servicesLogged: task completions + completed service visits for the org's communities, all time
        (
          (SELECT COUNT(*) FROM task_completions tc
             JOIN tasks t ON t.id = tc.task_id
             JOIN communities c ON c.id = t.community_id
            WHERE c.organization_id = $1)
          +
          (SELECT COUNT(*) FROM service_visits sv
             JOIN communities c ON c.id = sv.community_id
            WHERE c.organization_id = $1 AND sv.status = 'completed')
        )::text AS services_logged
    `, [orgId]),

    // work orders: non-completed, non-cancelled, non-declined task counts
    // NOTE: cancelled_at IS NULL AND declined_at IS NULL excludes both terminal client states from all open counts
    pool.query<{
      total: string;
      awaiting_approval: string;
      scheduled: string;
    }>(`
      SELECT
        -- total open: excludes completed, cancelled, and declined tasks
        (SELECT COUNT(*) FROM tasks t
           JOIN communities c ON c.id = t.community_id
          WHERE c.organization_id = $1
            AND t.status != 'completed'
            AND t.cancelled_at IS NULL
            AND t.declined_at IS NULL)::text AS total,
        (SELECT COUNT(*) FROM tasks t
           JOIN communities c ON c.id = t.community_id
          WHERE c.organization_id = $1
            AND t.status != 'completed'
            AND t.cancelled_at IS NULL
            AND t.estimate_cents IS NOT NULL
            AND t.approved_at IS NULL
            AND t.declined_at IS NULL)::text AS awaiting_approval,
        -- tasks table has no scheduled_date column; using start_date / window_start as nearest proxy
        (SELECT COUNT(*) FROM tasks t
           JOIN communities c ON c.id = t.community_id
          WHERE c.organization_id = $1
            AND t.status != 'completed'
            AND t.cancelled_at IS NULL
            AND t.declined_at IS NULL
            AND (t.start_date > now() OR t.window_start > CURRENT_DATE))::text AS scheduled
    `, [orgId]),

    // photoProofPct: field-logged completions with ≥1 attachment / field-logged completions (org scope);
    // import-origin completions are excluded — they were never eligible to carry a photo.
    // Returns NULL (not '0') when no field-logged completions exist, so the UI can show '—'.
    pool.query<{ photo_proof_pct: string | null }>(`
      SELECT
        CASE WHEN COUNT(DISTINCT tc.id) > 0
          THEN ROUND(
            COUNT(DISTINCT tc.id) FILTER (WHERE a.id IS NOT NULL)::numeric
            / COUNT(DISTINCT tc.id)::numeric * 100,
            1
          )::text
          ELSE NULL
        END AS photo_proof_pct
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      JOIN communities c ON c.id = t.community_id
      LEFT JOIN attachments a ON a.task_completion_id = tc.id
      WHERE c.organization_id = $1
        AND ${importOriginExclude()}
    `, [orgId]),

    // thisWeek: overdue tasks + missed visits = needsAttention; distinct branches with ≥1 completed visit
    pool.query<{
      needs_attention: string;
      branches_covered: string;
    }>(`
      WITH org_communities AS (
        SELECT id FROM communities WHERE organization_id = $1
      )
      SELECT
        (
          -- overdue tasks (due_date < now, not completed)
          (SELECT COUNT(*) FROM tasks t
            WHERE t.community_id IN (SELECT id FROM org_communities)
              AND t.due_date < now()
              AND t.status != 'completed')
          +
          -- missed service visits
          (SELECT COUNT(*) FROM service_visits sv
            WHERE sv.community_id IN (SELECT id FROM org_communities)
              AND sv.status = 'missed')
        )::text AS needs_attention,
        -- branches covered: distinct community_ids with ≥1 completed visit this week
        (SELECT COUNT(DISTINCT sv.community_id)
           FROM service_visits sv
          WHERE sv.community_id IN (SELECT id FROM org_communities)
            AND sv.service_date >= $2
            AND sv.service_date <= $3
            AND sv.status = 'completed')::text AS branches_covered
    `, [orgId, weekStart, weekEnd]),

    // thisWeek items: per-day, per-serviceType, per-status — distinct branch counts
    pool.query<{ service_date: string; label: string; status: string; branch_count: string }>(`
      SELECT
        sv.service_date::text AS service_date,
        INITCAP(REPLACE(ss.service_type::text, '_', ' ')) AS label,
        sv.status::text AS status,
        COUNT(DISTINCT sv.community_id)::text AS branch_count
      FROM service_visits sv
      JOIN service_schedules ss ON ss.id = sv.schedule_id
      JOIN communities c ON c.id = sv.community_id
      WHERE c.organization_id = $1
        AND sv.service_date >= $2
        AND sv.service_date <= $3
      GROUP BY sv.service_date, ss.service_type, sv.status
      ORDER BY sv.service_date, ss.service_type, sv.status
    `, [orgId, weekStart, weekEnd]),

    // byGroup: per group — branch count, services, open tasks, photoProofPct
    pool.query<{
      id: string;
      name: string;
      branch_count: string;
      services_count: string;
      open_tasks: string;
      photo_proof_pct: string | null;
      spend_ytd_cents: string;
    }>(`
      SELECT
        bg.id,
        bg.name,
        COUNT(DISTINCT bgm.community_id)::text AS branch_count,
        -- services: task completions + completed service visits in group communities
        COALESCE((
          (SELECT COUNT(*)
             FROM task_completions tc
             JOIN tasks t ON t.id = tc.task_id
            WHERE t.community_id IN (
              SELECT community_id FROM branch_group_members WHERE group_id = bg.id
            ))
          +
          (SELECT COUNT(*)
             FROM service_visits sv
            WHERE sv.community_id IN (
              SELECT community_id FROM branch_group_members WHERE group_id = bg.id
            ) AND sv.status = 'completed')
        ), 0)::text AS services_count,
        -- open_tasks: excludes completed, client-cancelled, and client-declined tasks
        COALESCE((
          SELECT COUNT(*)
            FROM tasks t
           WHERE t.community_id IN (
             SELECT community_id FROM branch_group_members WHERE group_id = bg.id
           )
             AND t.status != 'completed'
             AND t.cancelled_at IS NULL
             AND t.declined_at IS NULL
        ), 0)::text AS open_tasks,
        -- photoProofPct per group; NULL when no field-logged completions (import-origin excluded)
        (SELECT
          CASE WHEN COUNT(DISTINCT tc2.id) > 0
            THEN ROUND(
              COUNT(DISTINCT tc2.id) FILTER (WHERE att.id IS NOT NULL)::numeric
              / COUNT(DISTINCT tc2.id)::numeric * 100,
              1
            )::text
            ELSE NULL
          END
          FROM task_completions tc2
          JOIN tasks t2 ON t2.id = tc2.task_id
          LEFT JOIN attachments att ON att.task_completion_id = tc2.id
         WHERE t2.community_id IN (
           SELECT community_id FROM branch_group_members WHERE group_id = bg.id
         )
           AND ${importOriginExclude('t2')}
        ) AS photo_proof_pct
         ,
         -- Spend YTD from the same invoice source and year boundary as Portfolio Analytics.
         -- Restrict invoices to this organization so inconsistent memberships cannot leak spend.
         COALESCE((
           SELECT SUM(i.cost * 100)
             FROM invoices i
             JOIN communities ic ON ic.id = i.community_id
            WHERE ic.organization_id = $1
              AND i.community_id IN (
                SELECT bgm2.community_id
                  FROM branch_group_members bgm2
                 WHERE bgm2.group_id = bg.id
              )
              AND i.completion_date >= date_trunc('year', now())
         ), 0)::text AS spend_ytd_cents
      FROM branch_groups bg
      LEFT JOIN branch_group_members bgm ON bgm.group_id = bg.id
      WHERE bg.organization_id = $1
      GROUP BY bg.id, bg.name
      ORDER BY bg.sort_order, bg.name
    `, [orgId]),
  ]);

  console.log(`[portfolio/dashboard] org=${orgId} SQL aggregates (${Date.now() - t0}ms)`);

  const tr = totalsResult.rows[0];
  const wr = workOrdersResult.rows[0];
  const twr = thisWeekResult.rows[0];
  const branchCount = Number(tr?.branches ?? 0);
  const photoProofPctRaw = photoProofResult.rows[0]?.photo_proof_pct;
  const photoProofPct = photoProofPctRaw != null ? Number(photoProofPctRaw) : null;

  return {
    totals: {
      branches: branchCount,
      // branchesActive: same as branches (no activity-based filtering; all org communities are considered active)
      branchesActive: branchCount,
      assetsMapped: Number(tr?.assets_mapped ?? 0),
      irrigationZones: Number(tr?.irrigation_zones ?? 0),
      trees: Number(tr?.trees ?? 0),
      snowZones: Number(tr?.snow_zones ?? 0),
      servicesLogged: Number(tr?.services_logged ?? 0),
      photoProofPct,
    },
    openWorkOrders: {
      total: Number(wr?.total ?? 0),
      awaitingApproval: Number(wr?.awaiting_approval ?? 0),
      scheduled: Number(wr?.scheduled ?? 0),
    },
    thisWeek: (() => {
      const weekItems = thisWeekItemsResult.rows;
      // scheduled = branches with status 'scheduled' this week; completed = branches with status 'completed'
      const scheduled = weekItems
        .filter(r => r.status === 'scheduled')
        .reduce((sum, r) => sum + Number(r.branch_count), 0);
      const completed = weekItems
        .filter(r => r.status === 'completed')
        .reduce((sum, r) => sum + Number(r.branch_count), 0);
      // Group into per-day structure; items use {label, status, branchCount} as required by Phase 3 contract
      const dayMap = new Map<string, { label: string; status: string; branchCount: number }[]>();
      for (const r of weekItems) {
        const arr = dayMap.get(r.service_date) ?? [];
        arr.push({ label: r.label, status: r.status, branchCount: Number(r.branch_count) });
        dayMap.set(r.service_date, arr);
      }
      const days = Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, items]) => ({ date, items }));
      return {
        weekStart,
        weekEnd,
        scheduled,
        completed,
        needsAttention: Number(twr?.needs_attention ?? 0),
        branchesCovered: Number(twr?.branches_covered ?? 0),
        days,
      };
    })(),
    byGroup: byGroupResult.rows.map(r => ({
      groupId: r.id,
      name: r.name,
      branches: Number(r.branch_count),
      services: Number(r.services_count),
      openItems: Number(r.open_tasks),
      photoProofPct: r.photo_proof_pct != null ? Number(r.photo_proof_pct) : null,
      spendYtdCents: Number(r.spend_ytd_cents ?? 0),
    })),
    // snowSeason: null — service_type enum only contains 'mowing_visit';
    // snow visits cannot be identified until the enum is extended (tracked in the service-type schema task)
    snowSeason: null,
  };
}

export async function getPortfolioBranches(orgId: string) {
  const t0 = Date.now();
  const currentYear = new Date().getFullYear();

  // Grouped aggregates joined to the branch list — no correlated per-row subqueries.
  // getBranchMapPoints (cached) supplies lat/lng so the dashboard's map preview
  // needs no second network request beyond this endpoint.
  const [branchRows, groupMemberRows, mapPoints] = await Promise.all([
    pool.query<{
      id: string;
      code: string | null;
      name: string;
      city: string | null;
      address: string | null;
      asset_count: string;
      irrigation_zones: string;
      trees: string;
      services_ytd: string;
      last_service_at: string | null;
      last_service_label: string | null;
      open_work_orders: string;
    }>(`
      WITH org_coms AS (
        SELECT id, code, name, city, address
          FROM communities
         WHERE organization_id = $1
      ),
      -- asset counts grouped by community
      asset_agg AS (
        SELECT community_id,
          COUNT(*) FILTER (WHERE is_archived = false)             AS total_assets,
          COUNT(*) FILTER (WHERE is_archived = false AND asset_type = 'zone')  AS irrigation_zones,
          COUNT(*) FILTER (WHERE is_archived = false AND asset_type = 'tree')  AS trees
        FROM assets
        WHERE community_id IN (SELECT id FROM org_coms)
        GROUP BY community_id
      ),
      -- task completions YTD grouped by community
      tc_ytd AS (
        SELECT t.community_id, COUNT(*) AS cnt
          FROM task_completions tc
          JOIN tasks t ON t.id = tc.task_id
         WHERE t.community_id IN (SELECT id FROM org_coms)
           AND tc.completed_at >= date_trunc('year', now())
         GROUP BY t.community_id
      ),
      -- completed service visits YTD grouped by community
      sv_ytd AS (
        SELECT community_id, COUNT(*) AS cnt
          FROM service_visits
         WHERE community_id IN (SELECT id FROM org_coms)
           AND status = 'completed'
           AND completed_at >= date_trunc('year', now())
         GROUP BY community_id
      ),
      -- most-recent task completion per community (for last-service)
      last_tc AS (
        SELECT DISTINCT ON (t.community_id)
          t.community_id,
          tc.completed_at,
          t.title AS label
        FROM task_completions tc
        JOIN tasks t ON t.id = tc.task_id
        WHERE t.community_id IN (SELECT id FROM org_coms)
        ORDER BY t.community_id, tc.completed_at DESC NULLS LAST
      ),
      -- most-recent completed service visit per community (for last-service)
      last_sv AS (
        SELECT DISTINCT ON (sv.community_id)
          sv.community_id,
          sv.completed_at,
          INITCAP(REPLACE(ss.service_type::text, '_', ' ')) AS label
        FROM service_visits sv
        JOIN service_schedules ss ON ss.id = sv.schedule_id
        WHERE sv.community_id IN (SELECT id FROM org_coms)
          AND sv.status = 'completed'
        ORDER BY sv.community_id, sv.completed_at DESC NULLS LAST
      ),
      -- open (non-completed, non-cancelled, non-declined) task count grouped by community
      -- NOTE: cancelled_at/declined_at IS NULL excludes both terminal client states from open counts
      open_wo AS (
        SELECT community_id, COUNT(*) AS cnt
          FROM tasks
         WHERE community_id IN (SELECT id FROM org_coms)
           AND status != 'completed'
           AND cancelled_at IS NULL
           AND declined_at IS NULL
         GROUP BY community_id
      )
      SELECT
        c.id,
        c.code,
        c.name,
        c.city,
        c.address,
        COALESCE(aa.total_assets,  0)::text AS asset_count,
        COALESCE(aa.irrigation_zones, 0)::text AS irrigation_zones,
        COALESCE(aa.trees, 0)::text AS trees,
        (COALESCE(tc.cnt, 0) + COALESCE(sv.cnt, 0))::text AS services_ytd,
        -- lastServiceAt: greater of the two most-recent timestamps
        GREATEST(ltc.completed_at, lsv.completed_at)::text AS last_service_at,
        -- lastServiceLabel: label from the newer of the two last-service sources
        CASE
          WHEN ltc.completed_at IS NULL AND lsv.completed_at IS NULL THEN NULL
          WHEN ltc.completed_at IS NULL THEN lsv.label
          WHEN lsv.completed_at IS NULL THEN ltc.label
          WHEN ltc.completed_at >= lsv.completed_at THEN ltc.label
          ELSE lsv.label
        END AS last_service_label,
        -- openWorkOrders: no reliable "work order" column; counting all non-completed tasks
        COALESCE(owo.cnt, 0)::text AS open_work_orders
      FROM org_coms c
      LEFT JOIN asset_agg   aa  ON aa.community_id  = c.id
      LEFT JOIN tc_ytd      tc  ON tc.community_id  = c.id
      LEFT JOIN sv_ytd      sv  ON sv.community_id  = c.id
      LEFT JOIN last_tc     ltc ON ltc.community_id = c.id
      LEFT JOIN last_sv     lsv ON lsv.community_id = c.id
      LEFT JOIN open_wo     owo ON owo.community_id = c.id
      ORDER BY c.code, c.name
    `, [orgId]),

    // fetch groupIds per branch in one grouped query
    pool.query<{ community_id: string; group_id: string }>(`
      SELECT bgm.community_id, bgm.group_id
        FROM branch_group_members bgm
        JOIN branch_groups bg ON bg.id = bgm.group_id
       WHERE bg.organization_id = $1
    `, [orgId]),

    getBranchMapPoints(orgId),
  ]);

  console.log(`[portfolio/branches] org=${orgId} (${Date.now() - t0}ms)`);

  // Build groupIds map
  const groupIdsByBranch = new Map<string, string[]>();
  for (const row of groupMemberRows.rows) {
    if (!groupIdsByBranch.has(row.community_id)) groupIdsByBranch.set(row.community_id, []);
    groupIdsByBranch.get(row.community_id)!.push(row.group_id);
  }

  // lat/lng lookup for the dashboard map preview (null when the branch is unmapped)
  const coordById = new Map(mapPoints.branches.map(b => [b.id, b]));

  return branchRows.rows.map(r => ({
    id: r.id,
    code: r.code ?? null,
    name: r.name,
    city: r.city ?? null,
    address: r.address ?? null,
    groupIds: groupIdsByBranch.get(r.id) ?? [],
    assetCount: Number(r.asset_count),
    irrigationZones: Number(r.irrigation_zones),
    trees: Number(r.trees),
    servicesYtd: Number(r.services_ytd),
    lastServiceAt: r.last_service_at ?? null,
    lastServiceLabel: r.last_service_label ?? null,
    openWorkOrders: Number(r.open_work_orders),
    lat: coordById.get(r.id)?.lat ?? null,
    lng: coordById.get(r.id)?.lng ?? null,
    // onTimePct: omitted — no service visit materialization (visits don't have on-time tracking yet)
  }));
}

export async function getPortfolioBranchDetail(orgId: string, communityId: string) {
  const t0 = Date.now();

  // Verify the community belongs to this org — return null if not (route turns this into 403)
  const community = await getCommunityById(communityId);
  if (!community || community.organizationId !== orgId) return null;

  const [layersResult, inventoryResult, recentServicesResult, openWorkOrdersResult, groupIdsResult, servicesTotalResult, photoProofResult] = await Promise.all([
    // layers: data-driven from DB (never hardcoded list)
    pool.query<{ id: string; name: string; type: string; sub_layer_key: string | null; asset_count: string; color: string | null; stroke_color: string | null; stroke_weight: string | null; fill_opacity: string | null; has_geometry: boolean }>(`
      SELECT
        ml.id,
        ml.display_name AS name,
        ml.layer_key AS type,
        ml.sub_layer_key,
        COALESCE((SELECT COUNT(*) FROM assets a WHERE a.map_layer_id = ml.id AND a.is_archived = false), 0)::text AS asset_count,
        ml.color,
        ml.stroke_color,
        ml.stroke_weight::text,
        ml.fill_opacity::text,
        (ml.geojson_data IS NOT NULL AND jsonb_array_length(COALESCE((ml.geojson_data::jsonb -> 'features'), '[]'::jsonb)) > 0) AS has_geometry
      FROM map_layers ml
      WHERE ml.community_id = $1
      ORDER BY ml.layer_key, ml.sub_layer_key
    `, [communityId]),

    // inventory: per (assetType, layerId) count of active assets
    pool.query<{ asset_type: string; map_layer_id: string | null; count: string }>(`
      SELECT
        a.asset_type,
        a.map_layer_id,
        COUNT(*)::text AS count
      FROM assets a
      WHERE a.community_id = $1 AND a.is_archived = false
      GROUP BY a.asset_type, a.map_layer_id
      ORDER BY a.asset_type, a.map_layer_id
    `, [communityId]),

    // recentServices: top 8 per layer_key (attributed task completions) + top 8 unattributed,
    // using ROW_NUMBER windowed per-partition so each category always has its own allocation.
    // task_completions are attributed to a layer via tasks.asset_id → assets.map_layer_id → map_layers.layer_key.
    // service_visits have no asset link, so layer_key is NULL for them (grouped with other unattributed rows).
    pool.query<{
      id: string;
      date: string;
      title: string;
      type: string;
      photo_count: string;
      amount_cents: string | null;
      layer_key: string | null;
    }>(`
      SELECT id, date, title, type, photo_count, amount_cents, layer_key
      FROM (
        SELECT
          id, date, title, type, photo_count, amount_cents, layer_key,
          ROW_NUMBER() OVER (
            PARTITION BY COALESCE(layer_key, '__unattr__')
            ORDER BY date DESC
          ) AS rn
        FROM (
          SELECT
            tc.id,
            tc.completed_at::text AS date,
            t.title,
            'task_completion' AS type,
            COALESCE((SELECT COUNT(*) FROM attachments att WHERE att.task_completion_id = tc.id), 0)::text AS photo_count,
            NULL::text AS amount_cents,
            ml.layer_key
          FROM task_completions tc
          JOIN tasks t ON t.id = tc.task_id
          LEFT JOIN assets a ON a.id = t.asset_id
          LEFT JOIN map_layers ml ON ml.id = a.map_layer_id
          WHERE t.community_id = $1
          UNION ALL
          SELECT
            sv.id,
            sv.completed_at::text AS date,
            INITCAP(REPLACE(ss.service_type::text, '_', ' ')) AS title,
            'service_visit' AS type,
            '0'::text AS photo_count,
            NULL::text AS amount_cents,
            NULL::text AS layer_key
          FROM service_visits sv
          JOIN service_schedules ss ON ss.id = sv.schedule_id
          WHERE sv.community_id = $1 AND sv.status = 'completed' AND sv.completed_at IS NOT NULL
        ) combined
      ) ranked
      WHERE rn <= 8
      ORDER BY date DESC
    `, [communityId]),

    // openWorkOrders: non-completed, non-cancelled, non-declined tasks.
    // Attributed to a layer via tasks.asset_id → assets.map_layer_id → map_layers.layer_key (may be NULL).
    // origin is returned so the UI can derive whether the item was flagged by HP or client.
    // NOTE: cancelled_at/declined_at IS NULL excludes both terminal client states from open counts
    pool.query<{
      id: string;
      title: string;
      status: string;
      estimate_cents: string | null;
      approved_at: string | null;
      created_at: string;
      origin: string | null;
      layer_key: string | null;
    }>(`
      SELECT
        t.id,
        t.title,
        t.status,
        t.estimate_cents::text,
        t.approved_at::text,
        t.created_at::text,
        t.origin,
        ml.layer_key
      FROM tasks t
      LEFT JOIN assets a ON a.id = t.asset_id
      LEFT JOIN map_layers ml ON ml.id = a.map_layer_id
      WHERE t.community_id = $1
        AND t.status != 'completed'
        AND t.cancelled_at IS NULL
        AND t.declined_at IS NULL
      ORDER BY t.created_at DESC
    `, [communityId]),

    // groupIds for this branch
    pool.query<{ group_id: string }>(`
      SELECT bgm.group_id
        FROM branch_group_members bgm
        JOIN branch_groups bg ON bg.id = bgm.group_id
       WHERE bgm.community_id = $1
         AND bg.organization_id = $2
    `, [communityId, orgId]),

    // servicesTotal: task completions + completed service visits YTD (same window as Locations page)
    pool.query<{ total: string }>(`
      SELECT (
        COALESCE((
          SELECT COUNT(*) FROM task_completions tc
          JOIN tasks t ON t.id = tc.task_id
          WHERE t.community_id = $1
            AND tc.completed_at >= date_trunc('year', now())
        ), 0)
        +
        COALESCE((
          SELECT COUNT(*) FROM service_visits
          WHERE community_id = $1
            AND status = 'completed'
            AND completed_at >= date_trunc('year', now())
        ), 0)
      )::text AS total
    `, [communityId]),

    // photoProofPct: field-logged completions with ≥1 photo / field-logged completions, rounded 1 dp.
    // Import-origin completions excluded — they were never eligible to carry a photo.
    // Returns NULL (not '0') when no field-logged completions exist, so the UI can show '—'.
    pool.query<{ pct: string | null }>(`
      SELECT
        CASE WHEN COUNT(DISTINCT tc.id) > 0
          THEN ROUND(
            COUNT(DISTINCT tc.id) FILTER (WHERE att.id IS NOT NULL)::numeric
            / COUNT(DISTINCT tc.id)::numeric * 100,
            1
          )::text
          ELSE NULL
        END AS pct
      FROM task_completions tc
      JOIN tasks t ON t.id = tc.task_id
      LEFT JOIN attachments att ON att.task_completion_id = tc.id
      WHERE t.community_id = $1
        AND ${importOriginExclude()}
    `, [communityId]),
  ]);

  console.log(`[portfolio/branch-detail] org=${orgId} branch=${communityId} (${Date.now() - t0}ms)`);

  return {
    branch: {
      id: community.id,
      code: (community as any).code ?? null,
      name: community.name,
      city: (community as any).city ?? null,
      address: (community as any).address ?? null,
      groupIds: groupIdsResult.rows.map(r => r.group_id),
    },
    layers: layersResult.rows.map(r => ({
      id: r.id,
      name: r.name,
      type: r.type,
      subLayerKey: r.sub_layer_key ?? null,
      assetCount: Number(r.asset_count),
      color: r.color ?? null,
      strokeColor: r.stroke_color ?? null,
      strokeWeight: r.stroke_weight != null ? Number(r.stroke_weight) : null,
      fillOpacity: r.fill_opacity != null ? Number(r.fill_opacity) : null,
      hasGeometry: r.has_geometry ?? false,
    })),
    inventory: inventoryResult.rows.map(r => ({
      assetType: r.asset_type,
      layerId: r.map_layer_id ?? null,
      count: Number(r.count),
    })),
    recentServices: recentServicesResult.rows.map(r => ({
      id: r.id,
      date: r.date,
      title: r.title,
      type: r.type,
      photoCount: Number(r.photo_count),
      amountCents: r.amount_cents != null ? Number(r.amount_cents) : null,
      layerKey: r.layer_key ?? null,
    })),
    openWorkOrders: openWorkOrdersResult.rows.map(r => ({
      id: r.id,
      // ref: short-form WO identifier, matching the work-orders endpoint convention
      ref: 'WO-' + r.id.replace(/-/g, '').slice(0, 8).toUpperCase(),
      title: r.title,
      status: r.status,
      estimateCents: r.estimate_cents != null ? Number(r.estimate_cents) : null,
      approvedAt: r.approved_at ?? null,
      openedAt: r.created_at,
      // origin drives the "flagged by" display: 'client' = client org, else Contractor
      origin: r.origin ?? null,
      // layerKey: derived via asset → map_layer; null when task has no linked asset
      layerKey: r.layer_key ?? null,
    })),
    // servicesTotal: count of completed task_completions + completed service_visits YTD,
    // matching the Locations page "Services YTD" window (date_trunc('year', now())).
    servicesTotal: Number(servicesTotalResult.rows[0]?.total ?? 0),
    // photoProofPct: field-logged completions with ≥1 photo / field-logged completions (rounded 1 dp).
    // Import-origin completions excluded. null when no field-logged completions exist (UI shows '—').
    photoProofPct: photoProofResult.rows[0]?.pct != null ? Number(photoProofResult.rows[0].pct) : null,
    // snowSeason: null — service_type enum only contains 'mowing_visit';
    // snow visits cannot be identified until the enum is extended (tracked in the service-type schema task)
    snowSeason: null,
  };
}

/** Extract all leaf [lng, lat] coordinate pairs from any GeoJSON geometry/feature/collection. */
function extractAllCoords(obj: any): number[][] {
  if (!obj || typeof obj !== 'object') return [];
  // Direct coordinate arrays
  if (Array.isArray(obj)) {
    if (obj.length >= 2 && typeof obj[0] === 'number' && typeof obj[1] === 'number') {
      return [obj as number[]];
    }
    return obj.flatMap((item: any) => extractAllCoords(item));
  }
  if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
    return obj.features.flatMap((f: any) => extractAllCoords(f));
  }
  if (obj.type === 'Feature' && obj.geometry) {
    return extractAllCoords(obj.geometry);
  }
  if (obj.coordinates) {
    return extractAllCoords(obj.coordinates);
  }
  return [];
}
export async function getPortfolioGroups(orgId: string) {
  const t0 = Date.now();

  const [groupRows, groupMemberRows] = await Promise.all([
    // per group: id, name, color + metrics
    pool.query<{
      id: string;
      name: string;
      color: string | null;
      sort_order: number;
      set_id: string | null;
      set_name: string | null;
      branch_count: string;
      // services per branch (avg) — use per-branch totals and average them
      services_per_branch: string | null;
      open_items: string;
      photo_proof_pct: string | null;
      asset_count: string;
      irrigation_zones: string;
      trees: string;
    }>(`
      SELECT
        bg.id,
        bg.name,
        bg.color,
        bg.sort_order,
        bg.set_id,
        bgs.name AS set_name,
        COUNT(DISTINCT bgm.community_id)::text AS branch_count,
        -- servicesPerBranch: avg services per branch in group (per-branch average, not raw total)
        CASE WHEN COUNT(DISTINCT bgm.community_id) = 0 THEN NULL
          ELSE ROUND(
            COALESCE((
              SELECT SUM(branch_svc.svc_count)
                FROM (
                  SELECT t.community_id,
                    (SELECT COUNT(*) FROM task_completions tc2
                       JOIN tasks t2 ON t2.id = tc2.task_id
                      WHERE t2.community_id = t.community_id) +
                    (SELECT COUNT(*) FROM service_visits sv2
                      WHERE sv2.community_id = t.community_id AND sv2.status = 'completed')
                    AS svc_count
                    FROM (SELECT DISTINCT community_id FROM branch_group_members WHERE group_id = bg.id) t
                ) branch_svc
            ), 0)::numeric
            / COUNT(DISTINCT bgm.community_id)::numeric,
            2
          )
        END::text AS services_per_branch,
        -- openItems: non-completed task count across group branches
        COALESCE((
          SELECT COUNT(*)
            FROM tasks t
           WHERE t.community_id IN (
             SELECT community_id FROM branch_group_members WHERE group_id = bg.id
           )
             AND t.status != 'completed'
        ), 0)::text AS open_items,
        -- photoProofPct: field-logged completions rate across group; NULL when none exist (import-origin excluded)
        (SELECT
          CASE WHEN COUNT(DISTINCT tc3.id) > 0
            THEN ROUND(
              COUNT(DISTINCT tc3.id) FILTER (WHERE att.id IS NOT NULL)::numeric
              / COUNT(DISTINCT tc3.id)::numeric * 100,
              1
            )::text
            ELSE NULL
          END
          FROM task_completions tc3
          JOIN tasks t3 ON t3.id = tc3.task_id
          LEFT JOIN attachments att ON att.task_completion_id = tc3.id
         WHERE t3.community_id IN (
           SELECT community_id FROM branch_group_members WHERE group_id = bg.id
         )
           AND ${importOriginExclude('t3')}
        ) AS photo_proof_pct,
        -- asset inventory across group branches (same shape as the branches page counts)
        COALESCE((
          SELECT COUNT(*) FROM assets a
           WHERE a.is_archived = false
             AND a.community_id IN (
               SELECT community_id FROM branch_group_members WHERE group_id = bg.id
             )
        ), 0)::text AS asset_count,
        COALESCE((
          SELECT COUNT(*) FROM assets a
           WHERE a.is_archived = false AND a.asset_type = 'zone'
             AND a.community_id IN (
               SELECT community_id FROM branch_group_members WHERE group_id = bg.id
             )
        ), 0)::text AS irrigation_zones,
        COALESCE((
          SELECT COUNT(*) FROM assets a
           WHERE a.is_archived = false AND a.asset_type = 'tree'
             AND a.community_id IN (
               SELECT community_id FROM branch_group_members WHERE group_id = bg.id
             )
        ), 0)::text AS trees
      FROM branch_groups bg
      LEFT JOIN branch_group_sets bgs ON bgs.id = bg.set_id
      LEFT JOIN branch_group_members bgm ON bgm.group_id = bg.id
      WHERE bg.organization_id = $1
      GROUP BY bg.id, bg.name, bg.color, bg.sort_order, bg.set_id, bgs.name
      ORDER BY bg.sort_order, bg.name
    `, [orgId]),

    // branchIds per group
    pool.query<{ group_id: string; community_id: string }>(`
      SELECT bgm.group_id, bgm.community_id
        FROM branch_group_members bgm
        JOIN branch_groups bg ON bg.id = bgm.group_id
       WHERE bg.organization_id = $1
    `, [orgId]),
  ]);

  console.log(`[portfolio/groups] org=${orgId} (${Date.now() - t0}ms)`);

  const branchIdsByGroup = new Map<string, string[]>();
  for (const row of groupMemberRows.rows) {
    if (!branchIdsByGroup.has(row.group_id)) branchIdsByGroup.set(row.group_id, []);
    branchIdsByGroup.get(row.group_id)!.push(row.community_id);
  }

  return groupRows.rows.map(r => ({
    id: r.id,
    name: r.name,
    color: r.color ?? null,
    sortOrder: r.sort_order,
    setId: r.set_id ?? null,
    setName: r.set_name ?? null,
    branchIds: branchIdsByGroup.get(r.id) ?? [],
    metrics: {
      branches: Number(r.branch_count),
      servicesPerBranch: r.services_per_branch != null ? Number(r.services_per_branch) : null,
      openItems: Number(r.open_items),
      photoProofPct: r.photo_proof_pct != null ? Number(r.photo_proof_pct) : null,
      assets: Number(r.asset_count),
      irrigationZones: Number(r.irrigation_zones),
      trees: Number(r.trees),
    },
  }));
}

export async function getPortfolioGroupSets(orgId: string): Promise<Array<{
  id: string | null;
  name: string;
  sortOrder: number;
  groups: Array<{
    id: string;
    name: string;
    color: string | null;
    sortOrder: number;
    branchIds: string[];
    branchCount: number;
    servicesPerBranch: number | null;
    openItems: number;
    photoProofPct: number | null;
    assets: number;
    irrigationZones: number;
    trees: number;
  }>;
}>> {
  // Reuses getPortfolioGroups' metric SQL wholesale — no parallel metrics
  // implementation.  This function only buckets those groups by set.
  const [sets, groups] = await Promise.all([
    db.select().from(branchGroupSets)
      .where(eq(branchGroupSets.organizationId, orgId))
      .orderBy(branchGroupSets.sortOrder, branchGroupSets.name),
    getPortfolioGroups(orgId),
  ]);

  const toSetGroup = (g: Awaited<ReturnType<typeof getPortfolioGroups>>[number]) => ({
    id: g.id,
    name: g.name,
    color: g.color,
    sortOrder: g.sortOrder,
    branchIds: g.branchIds,
    branchCount: g.metrics.branches,
    servicesPerBranch: g.metrics.servicesPerBranch,
    openItems: g.metrics.openItems,
    photoProofPct: g.metrics.photoProofPct,
    assets: g.metrics.assets,
    irrigationZones: g.metrics.irrigationZones,
    trees: g.metrics.trees,
  });

  const result = sets.map((s) => ({
    id: s.id as string | null,
    name: s.name,
    sortOrder: s.sortOrder,
    groups: groups.filter(g => g.setId === s.id).map(toSetGroup),
  }));

  // Groups with no set land in a synthetic trailing "Ungrouped" bucket.
  const ungrouped = groups.filter(g => g.setId === null).map(toSetGroup);
  if (ungrouped.length > 0) {
    result.push({
      id: null,
      name: "Ungrouped",
      sortOrder: Number.MAX_SAFE_INTEGER,
      groups: ungrouped,
    });
  }

  return result;
}

export async function getPortfolioAnalytics(orgId: string) {
  const t0 = Date.now();

  // ── 1. All communities for this org ──────────────────────────────────────
  const comms = await db
    .select({ id: communities.id, code: (communities as any).code, name: communities.name, city: (communities as any).city, address: (communities as any).address })
    .from(communities)
    .where(eq(communities.organizationId, orgId))
    .orderBy((communities as any).code, communities.name);

  const communityIds = comms.map(c => c.id);

  if (communityIds.length === 0) {
    return { locations: [], groupSets: [], assetTypes: [] };
  }

  // ── 2. Parallel aggregate queries ─────────────────────────────────────────
  const [assetCountRows, sqFtRows, svcYtdRows, spendYtdRows, groupMemberRows, groupSetsData] = await Promise.all([

    // 2a. Asset counts by community + asset_type
    pool.query<{ community_id: string; asset_type: string; cnt: string }>(`
      SELECT community_id, asset_type, COUNT(*)::text AS cnt
        FROM assets
       WHERE community_id = ANY($1) AND is_archived = false
       GROUP BY community_id, asset_type
    `, [communityIds]),

    // 2b. sqFt totals by community + asset_type from asset_properties.
    //     total_count = ALL non-archived assets of that type (denominator for coverage note).
    //     covered_count = assets with a valid numeric sqFt value.
    //     sqft_total = sum of those valid values.
    //     The EXISTS filter is intentionally absent so total_count is never understated.
    pool.query<{
      community_id: string;
      asset_type: string;
      sqft_total: string;
      covered_count: string;
      total_count: string;
    }>(`
      SELECT
        a.community_id,
        a.asset_type,
        COALESCE(SUM(
          CASE WHEN ap.value ~ '^[0-9]+(\\.[0-9]+)?$'
               THEN ap.value::numeric ELSE 0 END
        ), 0)::text AS sqft_total,
        COUNT(ap.id) FILTER (WHERE ap.value ~ '^[0-9]+(\\.[0-9]+)?$')::text AS covered_count,
        COUNT(a.id)::text AS total_count
      FROM assets a
      LEFT JOIN asset_properties ap ON ap.asset_id = a.id AND ap.key = 'sqFt'
      WHERE a.community_id = ANY($1) AND a.is_archived = false
      GROUP BY a.community_id, a.asset_type
    `, [communityIds]),

    // 2c. Services YTD: task_completions + completed service_visits this year
    pool.query<{ community_id: string; cnt: string }>(`
      SELECT t.community_id, COUNT(*)::text AS cnt
        FROM task_completions tc
        JOIN tasks t ON t.id = tc.task_id
       WHERE t.community_id = ANY($1)
         AND tc.completed_at >= date_trunc('year', now())
       GROUP BY t.community_id
      UNION ALL
      SELECT community_id, COUNT(*)::text AS cnt
        FROM service_visits
       WHERE community_id = ANY($1)
         AND status = 'completed'
         AND completed_at >= date_trunc('year', now())
       GROUP BY community_id
    `, [communityIds]),

    // 2d. Spend YTD from invoices (cost column, dollars)
    pool.query<{ community_id: string; spend_cents: string }>(`
      SELECT community_id,
             COALESCE(SUM(cost * 100), 0)::text AS spend_cents
        FROM invoices
       WHERE community_id = ANY($1)
         AND completion_date >= date_trunc('year', now())
       GROUP BY community_id
    `, [communityIds]),

    // 2e. Group membership: community → group_id
    pool.query<{ community_id: string; group_id: string; group_name: string; group_color: string | null; set_id: string | null; set_name: string | null; set_sort_order: string }>(`
      SELECT
        bgm.community_id,
        bg.id AS group_id,
        bg.name AS group_name,
        bg.color AS group_color,
        bg.set_id,
        bgs.name AS set_name,
        COALESCE(bgs.sort_order, 2147483647)::text AS set_sort_order
      FROM branch_group_members bgm
      JOIN branch_groups bg ON bg.id = bgm.group_id
      LEFT JOIN branch_group_sets bgs ON bgs.id = bg.set_id
      WHERE bg.organization_id = $1
      ORDER BY bgs.sort_order NULLS LAST, bg.sort_order, bg.name
    `, [orgId]),

    // 2f. Group sets (for filter chips) — reuse existing function
    getPortfolioGroupSets(orgId),
  ]);

  console.log(`[portfolio/analytics] org=${orgId} communities=${communityIds.length} (${Date.now() - t0}ms)`);

  // ── 3. Build lookup maps ──────────────────────────────────────────────────

  // Asset counts: communityId → assetType → count
  const assetCountMap = new Map<string, Map<string, number>>();
  for (const row of assetCountRows.rows) {
    if (!assetCountMap.has(row.community_id)) assetCountMap.set(row.community_id, new Map());
    assetCountMap.get(row.community_id)!.set(row.asset_type, Number(row.cnt));
  }

  // sqFt totals: communityId → assetType → { total, covered, count }
  const sqFtMap = new Map<string, Map<string, { total: number; covered: number; totalCount: number }>>();
  for (const row of sqFtRows.rows) {
    if (!sqFtMap.has(row.community_id)) sqFtMap.set(row.community_id, new Map());
    sqFtMap.get(row.community_id)!.set(row.asset_type, {
      total:      Number(row.sqft_total),
      covered:    Number(row.covered_count),
      totalCount: Number(row.total_count),
    });
  }

  // Services YTD: communityId → total count
  const svcYtdMap = new Map<string, number>();
  for (const row of svcYtdRows.rows) {
    svcYtdMap.set(row.community_id, (svcYtdMap.get(row.community_id) ?? 0) + Number(row.cnt));
  }

  // Spend YTD: communityId → cents
  const spendYtdMap = new Map<string, number>();
  for (const row of spendYtdRows.rows) {
    spendYtdMap.set(row.community_id, Number(row.spend_cents));
  }

  // Group membership: communityId → array of { groupId, groupName, color, setId, setName }
  const groupsByComm = new Map<string, Array<{ groupId: string; groupName: string; color: string | null; setId: string | null; setName: string | null }>>();
  for (const row of groupMemberRows.rows) {
    if (!groupsByComm.has(row.community_id)) groupsByComm.set(row.community_id, []);
    groupsByComm.get(row.community_id)!.push({
      groupId:   row.group_id,
      groupName: row.group_name,
      color:     row.group_color,
      setId:     row.set_id,
      setName:   row.set_name,
    });
  }

  // ── 4. Collect distinct asset types ordered by catalogue sort_order ─────────
  //     Use the live asset_types catalogue (cached) for sort_order and label;
  //     fall back to alphabetical key for types not in the catalogue.
  const assetTypeSet = new Set<string>();
  for (const typeMap of assetCountMap.values()) {
    for (const [at, cnt] of typeMap.entries()) {
      if (cnt > 0) assetTypeSet.add(at);
    }
  }
  const catalogueRows = await getAssetTypeCache();
  const catalogueMap = new Map(catalogueRows.map(r => [r.key, r]));
  const assetTypes = Array.from(assetTypeSet)
    .map(key => {
      const cat      = catalogueMap.get(key);
      const layerKey = cat?.layerKey ?? null;
      const layerInfo = layerKey ? (MAP_LAYER_DISPLAY[layerKey] ?? null) : null;
      // Area-capable comes from the catalogue, not from whether any asset happens
      // to carry a value: a type whose assets are ALL missing sqFt must still count
      // towards the coverage denominator so the shortfall stays visible.
      const propKeys = [
        ...(Array.isArray(cat?.requiredKeys) ? cat!.requiredKeys : []),
        ...(Array.isArray(cat?.optionalKeys) ? cat!.optionalKeys : []),
      ];
      return {
        key,
        label:      cat?.label ?? key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
        sortOrder:  cat?.sortOrder ?? 9999,
        layerKey,
        layerName:  layerInfo ? layerInfo.name  : null,
        layerColor: layerInfo ? layerInfo.color : null,
        hasSqFt:    propKeys.includes('sqFt'),
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label));

  // ── 5. Assemble per-location rows ─────────────────────────────────────────
  const locations = comms.map(c => {
    const typeMap  = assetCountMap.get(c.id) ?? new Map<string, number>();
    const sqMap    = sqFtMap.get(c.id)       ?? new Map<string, { total: number; covered: number; totalCount: number }>();
    const groups   = groupsByComm.get(c.id)  ?? [];

    // Per-type breakdown (all types, 0 if absent)
    const assetBreakdown: Record<string, { count: number; sqFtTotal: number; sqFtCovered: number; sqFtCount: number }> = {};
    for (const { key: at } of assetTypes) {
      const sq = sqMap.get(at);
      assetBreakdown[at] = {
        count:       typeMap.get(at) ?? 0,
        sqFtTotal:   sq ? sq.total      : 0,
        sqFtCovered: sq ? sq.covered    : 0,
        sqFtCount:   sq ? sq.totalCount : 0,
      };
    }

    return {
      id:         c.id,
      code:       c.code       ?? null,
      name:       c.name,
      city:       c.city       ?? null,
      address:    c.address    ?? null,
      servicesYtd: svcYtdMap.get(c.id) ?? 0,
      spendYtdCents: spendYtdMap.get(c.id) ?? 0,
      groupIds:   groups.map(g => g.groupId),
      assets:     assetBreakdown,
    };
  });

  return { locations, groupSets: groupSetsData, assetTypes };
}
const MAP_LAYER_DISPLAY: Record<string, { name: string; color: string; assetTypes: readonly string[] }> = {
  community:  { name: 'Landscape',  color: '#2E8B57', assetTypes: ['bluegrass_area','native_area','landscape_bed','pet_station'] },
  irrigation: { name: 'Irrigation', color: '#3498db', assetTypes: ['backflow','controller','zone','master_valve','flow_meter','qc_iso_valve','isolation_valve','quick_connect','wire_splice'] },
  snow:       { name: 'Snow',       color: '#64748b', assetTypes: ['plow','atv','hand_shovel','ice_melt','slicer','storage_area'] },
  trees:      { name: 'Trees',      color: '#7c9a3f', assetTypes: ['tree'] },
};

// Reverse lookup: assetType → layerKey (built once at module load)
const _assetTypeToLayerKey: Record<string, string> = {};
for (const [lk, info] of Object.entries(MAP_LAYER_DISPLAY)) {
  for (const at of info.assetTypes) _assetTypeToLayerKey[at] = lk;
}

export type BranchMapLayerCount = { key: string; name: string; count: number; color: string };

export async function getBranchMapPoints(orgId: string): Promise<{
  branches: Array<{
    id: string; code: string | null; name: string; city: string | null; address: string | null;
    lat: number; lng: number;
    assetCount: number; openWorkOrders: number; servicesYtd: number;
    servicedThisWeek: boolean;
    lastServiceAt: string | null; lastServiceLabel: string | null;
    layerCounts: BranchMapLayerCount[];
    hasGeometry: boolean;
  }>;
  unmapped: Array<{ id: string; code: string | null; name: string }>;
}> {
  const cached = branchMapPointsCache.get(orgId);
  if (cached && cached.expiresAt > Date.now()) return cached.data;

  // 1. Load all communities for this org
  const comms = await db.select().from(communities).where(eq(communities.organizationId, orgId)).orderBy(communities.name);
  const communityIds = comms.map(c => c.id);

  if (communityIds.length === 0) {
    const result = { branches: [], unmapped: [] };
    branchMapPointsCache.set(orgId, { data: result, expiresAt: Date.now() + 60_000 });
    return result;
  }

  // 2. Batch-load all map layers for centroid computation (one query instead of N)
  const allLayers = await db
    .select({ communityId: mapLayers.communityId, layerKey: mapLayers.layerKey, geojsonData: mapLayers.geojsonData })
    .from(mapLayers)
    .where(inArray(mapLayers.communityId, communityIds));

  // Group layers by communityId
  const layersByCommunity = new Map<string, typeof allLayers>();
  for (const l of allLayers) {
    if (!layersByCommunity.has(l.communityId)) layersByCommunity.set(l.communityId, []);
    layersByCommunity.get(l.communityId)!.push(l);
  }

  // 3. Batch queries for all per-community stats — run in parallel
  const [
    assetTypeRows,
    openWoRows,
    svcYtdRows,
    lastSvcRows,
    svcWeekRows,
  ] = await Promise.all([
    // 3a. Asset counts by community + asset_type (for assetCount and layerCounts)
    pool.query<{ community_id: string; asset_type: string; cnt: string }>(
      `SELECT community_id, asset_type, COUNT(*)::text AS cnt
         FROM assets
        WHERE community_id = ANY($1) AND is_archived = false
        GROUP BY community_id, asset_type`,
      [communityIds]
    ),

    // 3b. Open work orders: excludes completed, cancelled, and declined tasks
    pool.query<{ community_id: string; cnt: string }>(
      `SELECT community_id, COUNT(*)::text AS cnt
         FROM tasks
        WHERE community_id = ANY($1)
          AND status != 'completed'
          AND cancelled_at IS NULL
          AND declined_at IS NULL
        GROUP BY community_id`,
      [communityIds]
    ),

    // 3c. Services YTD: task completions + completed service visits this calendar year
    pool.query<{ community_id: string; cnt: string }>(
      `SELECT t.community_id, COUNT(*)::text AS cnt
         FROM task_completions tc
         JOIN tasks t ON t.id = tc.task_id
        WHERE t.community_id = ANY($1)
          AND tc.completed_at >= date_trunc('year', now())
        GROUP BY t.community_id
       UNION ALL
       SELECT community_id, COUNT(*)::text AS cnt
         FROM service_visits
        WHERE community_id = ANY($1)
          AND status = 'completed'
          AND completed_at >= date_trunc('year', now())
        GROUP BY community_id`,
      [communityIds]
    ),

    // 3d. Most-recent completed service per community (label + timestamp)
    pool.query<{ community_id: string; completed_at: string; label: string }>(
      `SELECT DISTINCT ON (community_id) community_id, completed_at, label
         FROM (
           SELECT t.community_id,
                  tc.completed_at::text AS completed_at,
                  t.title               AS label
             FROM task_completions tc
             JOIN tasks t ON t.id = tc.task_id
            WHERE t.community_id = ANY($1)
           UNION ALL
           SELECT sv.community_id,
                  sv.completed_at::text AS completed_at,
                  INITCAP(REPLACE(ss.service_type::text, '_', ' ')) AS label
             FROM service_visits sv
             JOIN service_schedules ss ON ss.id = sv.schedule_id
            WHERE sv.community_id = ANY($1)
              AND sv.status = 'completed'
         ) combined
        ORDER BY community_id, completed_at DESC NULLS LAST`,
      [communityIds]
    ),

    // 3e. Serviced this week: task_completions or completed service_visits in the last 7 days
    pool.query<{ community_id: string }>(
      `SELECT DISTINCT t.community_id
         FROM task_completions tc
         JOIN tasks t ON t.id = tc.task_id
        WHERE t.community_id = ANY($1)
          AND tc.completed_at >= NOW() - INTERVAL '7 days'
       UNION
       SELECT DISTINCT community_id
         FROM service_visits
        WHERE community_id = ANY($1)
          AND status = 'completed'
          AND completed_at >= NOW() - INTERVAL '7 days'`,
      [communityIds]
    ),
  ]);

  // 4. Build lookup maps from batch results
  // Asset counts: community → layerKey → count
  const assetCountByComm   = new Map<string, number>();
  const layerCountByComm   = new Map<string, Map<string, number>>(); // communityId → layerKey → count
  for (const row of assetTypeRows.rows) {
    const prev = assetCountByComm.get(row.community_id) ?? 0;
    assetCountByComm.set(row.community_id, prev + Number(row.cnt));
    const lk = _assetTypeToLayerKey[row.asset_type];
    if (lk) {
      if (!layerCountByComm.has(row.community_id)) layerCountByComm.set(row.community_id, new Map());
      const m = layerCountByComm.get(row.community_id)!;
      m.set(lk, (m.get(lk) ?? 0) + Number(row.cnt));
    }
  }

  // Open WOs
  const openWoByComm = new Map<string, number>();
  for (const row of openWoRows.rows) openWoByComm.set(row.community_id, Number(row.cnt));

  // Services YTD (sum task_completions + service_visits rows)
  const svcYtdByComm = new Map<string, number>();
  for (const row of svcYtdRows.rows) {
    svcYtdByComm.set(row.community_id, (svcYtdByComm.get(row.community_id) ?? 0) + Number(row.cnt));
  }

  // Last service
  const lastSvcByComm = new Map<string, { at: string; label: string }>();
  for (const row of lastSvcRows.rows) lastSvcByComm.set(row.community_id, { at: row.completed_at, label: row.label });

  // Serviced this week
  const servicedThisWeekSet = new Set<string>(svcWeekRows.rows.map(r => r.community_id));

  // 5. Compute centroids and assemble result
  const branches: Array<{
    id: string; code: string | null; name: string; city: string | null; address: string | null;
    lat: number; lng: number;
    assetCount: number; openWorkOrders: number; servicesYtd: number;
    servicedThisWeek: boolean;
    lastServiceAt: string | null; lastServiceLabel: string | null;
    layerCounts: BranchMapLayerCount[];
    hasGeometry: boolean;
  }> = [];
  const unmapped: Array<{ id: string; code: string | null; name: string }> = [];

  for (const community of comms) {
    const layers = layersByCommunity.get(community.id) ?? [];

    // Compute centroid: prefer outline layer, else bbox of all layers
    let centroid: [number, number] | null = null;
    const outlineLayer = layers.find(l => l.layerKey === 'outline' && l.geojsonData);
    if (outlineLayer?.geojsonData) {
      try { centroid = bboxCentroid(extractAllCoords(JSON.parse(outlineLayer.geojsonData))); } catch (_) {}
    }
    if (!centroid) {
      const allCoords: number[][] = [];
      for (const layer of layers) {
        if (!layer.geojsonData) continue;
        try { allCoords.push(...extractAllCoords(JSON.parse(layer.geojsonData))); } catch (_) {}
      }
      centroid = bboxCentroid(allCoords);
    }

    // Build layerCounts array (only layers with count > 0)
    const lkMap = layerCountByComm.get(community.id);
    const layerCounts: BranchMapLayerCount[] = Object.entries(MAP_LAYER_DISPLAY)
      .map(([key, info]) => ({ key, name: info.name, count: lkMap?.get(key) ?? 0, color: info.color }))
      .filter(lc => lc.count > 0);

    const lastSvc = lastSvcByComm.get(community.id);

    if (centroid) {
      branches.push({
        id:               community.id,
        code:             (community as any).code ?? null,
        name:             community.name,
        city:             (community as any).city ?? null,
        address:          (community as any).address ?? null,
        lat:              centroid[0],
        lng:              centroid[1],
        assetCount:       assetCountByComm.get(community.id) ?? 0,
        openWorkOrders:   openWoByComm.get(community.id) ?? 0,
        servicesYtd:      svcYtdByComm.get(community.id) ?? 0,
        servicedThisWeek: servicedThisWeekSet.has(community.id),
        lastServiceAt:    lastSvc?.at ?? null,
        lastServiceLabel: lastSvc?.label ?? null,
        layerCounts,
        hasGeometry: true,
      });
    } else {
      unmapped.push({
        id:   community.id,
        code: (community as any).code ?? null,
        name: community.name,
      });
    }
  }

  const result = { branches, unmapped };
  branchMapPointsCache.set(orgId, { data: result, expiresAt: Date.now() + 60_000 });
  return result;
}

const branchMapPointsCache = new Map<string, { data: Awaited<ReturnType<typeof getBranchMapPoints>>; expiresAt: number }>();

/** Compute bbox centroid from coordinate pairs. Returns [lat, lng] or null. */
function bboxCentroid(coords: number[][]): [number, number] | null {
  if (coords.length === 0) return null;
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const pair of coords) {
    const lng = pair[0], lat = pair[1];
    if (!isFinite(lng) || !isFinite(lat)) continue;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!isFinite(minLng)) return null;
  return [(minLat + maxLat) / 2, (minLng + maxLng) / 2];
}
