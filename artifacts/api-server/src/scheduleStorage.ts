import { and, asc, eq, inArray, isNull, lte, gte, ne, sql } from "drizzle-orm";
import {
  assetTypes, contracts, companies, users, communityMembers, contractServices as services,
  contractServiceWindows as windows, contractServiceCompletions as completions,
  contractCompletionPhotos as photos, contractRates as rates,
  replaceContractScheduleSchema, completeContractServiceSchema, contractCompletionPhotoSchema,
  type Contract, type ReplaceContractSchedule, type ContractServiceCompletion,
  serviceCategoryEnum,
} from "@workspace/db";
import { db } from "./db";
import * as policy from "./policy";
import { dayNumber, todayInDenver, validateScheduleWindows, windowState, scheduleSummary } from "./scheduleDates";
import { ObjectStorageService, parseUploadURL } from "./objectStorage";
import { buildCommunityAclPolicy } from "./objectAcl";
import { validateContractorCompany } from "./storage";

export class ScheduleError extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}
const missing = (name: string): never => { throw new ScheduleError(404, `${name} not found`); };
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Actor = policy.Actor;

/** Exactly three schedule-data statements, including the empty result case.
 * Authentication/community membership lookups are policy overhead, not data
 * loading. Authors and photo counts are joined here, never queried per item.
 */
async function loadSchedule(
  scope: { communityId: string; on: string } | { contractId: string },
  actor: Actor,
) {
  if ("communityId" in scope) {
    policy.assertCan(await policy.canReadCommunitySchedule(actor, scope.communityId), "Access denied");
  }
  const company = policy.visibleContractFilter(actor);
  const selected = await db.select({ contract: contracts, company: { id: companies.id, name: companies.name } })
    .from(contracts).leftJoin(companies, eq(contracts.contractorCompanyId, companies.id))
    .where(and(
      "communityId" in scope ? and(eq(contracts.communityId, scope.communityId), eq(contracts.isActive, true),
        lte(contracts.startDate, scope.on), gte(contracts.endDate, scope.on)) : eq(contracts.id, scope.contractId),
      company === undefined ? undefined : company ? eq(contracts.contractorCompanyId, company) : sql`false`,
    )).orderBy(asc(contracts.startDate), asc(contracts.id));
  if ("contractId" in scope) {
    if (!selected.length) missing("Contract");
    policy.assertCan(await policy.canReadCommunitySchedule(actor, selected[0].contract.communityId), "Access denied");
  }
  const ids = selected.map(r => r.contract.id);
  const photoCounts = db.select({
    completionId: photos.completionId,
    count: sql<number>`count(*)::int`.as("photo_count"),
  }).from(photos).groupBy(photos.completionId).as("schedule_photo_counts");
  const items = await db.select({
    service: services, window: windows, completion: completions,
    author: { id: users.id, name: users.displayName },
    photoCount: sql<number>`coalesce(${photoCounts.count}, 0)::int`,
  }).from(services)
    .leftJoin(windows, and(eq(windows.serviceId, services.id), isNull(windows.archivedAt)))
    .leftJoin(completions, and(eq(completions.windowId, windows.id), isNull(completions.undoneAt)))
    .leftJoin(users, eq(completions.completedBy, users.id))
    .leftJoin(photoCounts, eq(photoCounts.completionId, completions.id))
    .where(and(ids.length ? inArray(services.contractId, ids) : sql`false`, isNull(services.archivedAt)))
    .orderBy(asc(services.sortOrder), asc(services.name), asc(services.id), asc(windows.seq));
  const allRates = await db.select().from(rates)
    .where(ids.length ? inArray(rates.contractId, ids) : sql`false`)
    .orderBy(asc(rates.sortOrder), asc(rates.label), asc(rates.id));
  const today = todayInDenver();
  const displayDate = "on" in scope ? scope.on : today;
  const result = [];
  for (const { contract, company: holder } of selected) {
    const canComplete = await policy.canCompleteContractService(actor, contract);
    const serviceMap = new Map<string, {
      id: string; name: string; description: string | null; category: string; kind: string;
      includedText: string | null; cadenceText: string | null; photoRequired: boolean; covers: string[];
      windows: { id: string; seq: number; startDate: string; endDate: string; state: ReturnType<typeof windowState>;
        completion: null | { id: string; completedOn: string; completedBy: { id: string; name: string };
          note: string | null; photoCount: number; canUndo: boolean } }[];
    }>();
    for (const row of items.filter(r => r.service.contractId === contract.id)) {
      const s = row.service;
      if (!serviceMap.has(s.id)) serviceMap.set(s.id, {
        id: s.id, name: s.name, description: s.description, category: s.category, kind: s.kind,
        includedText: s.includedText, cadenceText: s.cadenceText, photoRequired: s.photoRequired, covers: s.covers, windows: [],
      });
      if (row.window) {
        const c = row.completion;
        serviceMap.get(s.id)!.windows.push({
          id: row.window.id, seq: row.window.seq, startDate: row.window.startDate, endDate: row.window.endDate,
          state: windowState({ ...row.window, kind: s.kind }, c, displayDate),
          completion: c ? {
            id: c.id, completedOn: c.completedOn, completedBy: { id: c.completedBy, name: row.author!.name! },
            note: c.note, photoCount: row.photoCount,
            canUndo: await policy.canUndoCompletion(actor, contract, c, today),
          } : null,
        });
      }
    }
    const contractServices = [...serviceMap.values()];
    result.push({
      id: contract.id, title: contract.contractType, startDate: contract.startDate, endDate: contract.endDate,
      company: holder, hasPdf: !!contract.pdfObjectKey, summary: scheduleSummary(contractServices),
      services: contractServices,
      ...(policy.seesContractPrices(actor) ? {
        rates: allRates.filter(r => r.contractId === contract.id).map(r => ({
          label: r.label, amountCents: r.amountCents, unit: r.unit, note: r.note,
        })),
      } : {}),
      canComplete, canEdit: policy.canEditContractSchedule(actor),
    });
  }
  return { today, contracts: result };
}

/**
 * Contract services for the Reports page: done in these dates, late today, and due in the next 30 days.
 * Late follows the Schedule, which shows the contracts running today. Done also counts contracts that have since ended.
 */
export async function reportServices(actor: Actor, communityId: string, from: string, to: string) {
  policy.assertCan(await policy.canReadCommunitySchedule(actor, communityId), "Access denied");
  const today = todayInDenver(),
    soon = new Date((dayNumber(today) + 30) * 86400000).toISOString().slice(0, 10),
    company = policy.visibleContractFilter(actor);
  const rows = await db.select({
    id: windows.id, name: services.name, category: services.category, contractor: companies.name,
    end: windows.endDate, done: completions.completedOn, active: contracts.isActive, starts: contracts.startDate, ends: contracts.endDate,
  }).from(windows)
    .innerJoin(services, eq(services.id, windows.serviceId))
    .innerJoin(contracts, eq(contracts.id, services.contractId))
    .leftJoin(companies, eq(companies.id, contracts.contractorCompanyId))
    .leftJoin(completions, and(eq(completions.windowId, windows.id), isNull(completions.undoneAt)))
    .where(and(eq(contracts.communityId, communityId), eq(services.kind, "counted"), isNull(services.archivedAt), isNull(windows.archivedAt),
      company === undefined ? undefined : company ? eq(contracts.contractorCompanyId, company) : sql`false`));
  const line = (r: (typeof rows)[number], day: string, state: "done" | "late" | "next") =>
    ({ id: r.id, name: r.name, category: r.category, contractor: r.contractor, day, state });
  const due = rows.filter((r) => !r.done && r.active && r.ends >= today).sort((x, y) => x.end.localeCompare(y.end) || x.name.localeCompare(y.name));
  return [
    ...rows.filter((r) => r.done && r.done >= from && r.done <= to).sort((x, y) => y.done!.localeCompare(x.done!) || x.name.localeCompare(y.name)).map((r) => line(r, r.done!, "done")),
    ...due.filter((r) => r.end < today && r.starts <= today).map((r) => line(r, r.end, "late")),
    ...due.filter((r) => r.end >= today && r.end <= soon).map((r) => line(r, r.end, "next")),
  ];
}

export function getCommunitySchedule(communityId: string, on: string, actor: Actor) {
  return loadSchedule({ communityId, on }, actor);
}
export async function getContractSchedule(contractId: string, actor: Actor) {
  const schedule = await loadSchedule({ contractId }, actor);
  // For the editor only: other readers must not learn about a different contractor's contract here.
  if (!policy.canEditContractSchedule(actor)) return schedule;
  const [contract] = await db.select().from(contracts).where(eq(contracts.id, contractId));
  if (!contract) return missing("Contract");
  const shared = await sharedCategories(db, contract, schedule.contracts[0].services.map(s => s.category as ScheduleCategory));
  return { ...schedule, contracts: schedule.contracts.map(c => ({
    ...c, extraContractorReason: contract.extraContractorReason, sharedCategories: shared,
  })) };
}

export async function previewSharedCategories(id: string, draft: {
  companyId: string; startDate: string; endDate: string; categories: ScheduleCategory[];
}) {
  const [contract] = await db.select().from(contracts).where(eq(contracts.id, id));
  if (!contract) return missing("Contract");
  return sharedCategories(db, { ...contract, contractorCompanyId: draft.companyId,
    startDate: draft.startDate, endDate: draft.endDate }, draft.categories);
}

/** Categories another company's active contract also holds here on any of the same days. */
async function sharedCategories(database: Pick<typeof db, "selectDistinct">, contract: Contract, categories: ScheduleCategory[]) {
  if (!contract.contractorCompanyId || !categories.length) return [];
  return database.selectDistinct({ category: services.category, otherCompany: companies.name })
    .from(contracts)
    .innerJoin(services, and(eq(services.contractId, contracts.id), isNull(services.archivedAt)))
    .innerJoin(companies, eq(companies.id, contracts.contractorCompanyId))
    .where(and(
      eq(contracts.communityId, contract.communityId), eq(contracts.isActive, true),
      ne(contracts.id, contract.id), ne(contracts.contractorCompanyId, contract.contractorCompanyId),
      lte(contracts.startDate, contract.endDate), gte(contracts.endDate, contract.startDate),
      inArray(services.category, categories),
    )).orderBy(asc(companies.name), asc(services.category));
}

/** All mutations acquire this same contract lock first. This serializes
 * replace/complete/undo/photos, including omissions of entire parent services.
 * Re-read the user and lock membership so stale request actors cannot grant writes.
 */
async function lockedContext(tx: Tx, contractId: string, caller: Actor) {
  const [contract] = await tx.select().from(contracts).where(eq(contracts.id, contractId)).for("update");
  if (!contract) missing("Contract");
  const [user] = await tx.select().from(users).where(eq(users.id, caller.id)).for("share");
  policy.assertCan(!!user?.isActive, "Access denied");
  const actor = policy.actorFromUser(user);
  const [membership] = await tx.select().from(communityMembers).where(and(
    eq(communityMembers.userId, actor.id), eq(communityMembers.communityId, contract.communityId),
  )).for("share");
  return { contract, actor, member: !!membership };
}

export async function replaceContractSchedule(contractId: string, input: ReplaceContractSchedule, caller: Actor) {
  const body = replaceContractScheduleSchema.parse(input);
  await db.transaction(async tx => {
    const context = await lockedContext(tx, contractId, caller);
    const { actor } = context;
    let { contract } = context;
    policy.assertCan(policy.canEditContractSchedule(actor), "Access denied");
    const keys = new Set(body.services.flatMap(s => s.covers ?? []));
    if (keys.size) {
      const found = await tx.select({ key: assetTypes.key }).from(assetTypes).where(inArray(assetTypes.key, [...keys]));
      if (found.length !== keys.size) throw new ScheduleError(400, "Choose a valid map item type.");
    }
    if (body.contract) {
      const details = body.contract;
      if (details.endDate <= details.startDate) throw new ScheduleError(400, "The contract must end after it starts.");
      await validateContractorCompany(details.contractorCompanyId, tx);
      let contractorUserId = contract.contractorUserId;
      if (details.contractorCompanyId !== contract.contractorCompanyId && contractorUserId) {
        const [holder] = await tx.select().from(users).where(eq(users.id, contractorUserId));
        if (holder?.companyId !== details.contractorCompanyId) contractorUserId = null;
      }
      [contract] = await tx.update(contracts).set({
        contractType: details.title, startDate: details.startDate, endDate: details.endDate,
        contractorCompanyId: details.contractorCompanyId, contractorUserId,
        pdfObjectKey: details.pdfObjectKey, updatedAt: new Date(),
        ...(details.extraContractorReason === undefined ? {} : { extraContractorReason: details.extraContractorReason || null }),
      }).where(eq(contracts.id, contractId)).returning();
    }
    const oldServices = await tx.select().from(services).where(and(eq(services.contractId, contractId), isNull(services.archivedAt)));
    const serviceIds = oldServices.map(s => s.id);
    const oldWindows = serviceIds.length ? await tx.select().from(windows)
      .where(and(inArray(windows.serviceId, serviceIds), isNull(windows.archivedAt))) : [];
    const windowIds = oldWindows.map(w => w.id);
    const history = windowIds.length ? await tx.select().from(completions).where(inArray(completions.windowId, windowIds)) : [];
    const submittedServices = new Set<string>(), submittedWindows = new Set<string>();
    for (const s of body.services) {
      if (s.id) {
        if (submittedServices.has(s.id) || !oldServices.some(old => old.id === s.id)) {
          throw new ScheduleError(400, `${s.name}: service id does not belong to this contract or is duplicated.`);
        }
        submittedServices.add(s.id);
      }
      for (const w of s.windows) if (w.id) {
        if (submittedWindows.has(w.id) || !oldWindows.some(old => old.id === w.id && old.serviceId === s.id)) {
          throw new ScheduleError(400, `${s.name}: window id does not belong to this service and contract or is duplicated.`);
        }
        submittedWindows.add(w.id);
      }
    }
    // Validate ownership first, then completion locks, before touching schedule
    // rows. The common contract lock serializes this with complete and undo.
    const liveIds = new Set(history.filter(c => !c.undoneAt).map(c => c.windowId));
    for (const s of body.services) {
      const storedService = oldServices.find(old => old.id === s.id);
      if (s.id && s.kind !== "counted" && oldWindows.some(w => w.serviceId === s.id && liveIds.has(w.id))) {
        throw new ScheduleError(409, `${storedService!.name} has a visit marked done; it must stay Counted visits until that is undone.`);
      }
      for (const w of s.windows) if (w.id && liveIds.has(w.id)) {
        const old = oldWindows.find(old => old.id === w.id)!;
        if (w.startDate !== old.startDate || w.endDate !== old.endDate) {
          throw new ScheduleError(409, `${storedService!.name} window ${old.startDate} to ${old.endDate} is marked done; undo it before changing its dates.`);
        }
        if (validateScheduleWindows(contract, { ...s, windows: [w] })) {
          throw new ScheduleError(400, `${storedService!.name} window ${old.startDate} to ${old.endDate} is marked done and falls outside the new contract dates; undo it or keep the dates.`);
        }
      }
      const problem = validateScheduleWindows(contract, s);
      if (problem) throw new ScheduleError(400, problem);
    }
    const removed = oldWindows.filter(w => !submittedWindows.has(w.id));
    for (const w of removed) if (history.some(c => c.windowId === w.id && !c.undoneAt)) {
      const name = oldServices.find(s => s.id === w.serviceId)!.name;
      throw new ScheduleError(409, `${name} window ${w.startDate} to ${w.endDate} is marked done; undo it before removing the window.`);
    }
    // One save at a time per property, so two overlapping contracts can't each miss the other.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('contract_categories'), hashtext(${contract.communityId}))`);
    const shared = await sharedCategories(tx, contract, body.services.map(s => s.category));
    if (shared.length && (contract.extraContractorReason ?? "").trim().length < 10) {
      const company = shared[0].otherCompany;
      const held = shared.filter(s => s.otherCompany === company).map(s => s.category[0].toUpperCase() + s.category.slice(1));
      throw new ScheduleError(400, `${company} already holds ${held.join(" and ")} here. Say why a second contractor is needed.`, {
        code: "EXTRA_CONTRACTOR_REASON", categories: [...new Set(shared.map(s => s.category))],
      });
    }
    const now = new Date();
    for (const w of removed) {
      if (history.some(c => c.windowId === w.id)) {
        await tx.update(windows).set({ archivedAt: now, updatedAt: now }).where(eq(windows.id, w.id));
      } else await tx.delete(windows).where(eq(windows.id, w.id));
    }
    for (const s of oldServices.filter(s => !submittedServices.has(s.id))) {
      if (oldWindows.some(w => w.serviceId === s.id && history.some(c => c.windowId === w.id)) ||
          (await tx.select({ id: windows.id }).from(windows).where(eq(windows.serviceId, s.id))).length) {
        await tx.update(services).set({ archivedAt: now, updatedAt: now }).where(eq(services.id, s.id));
      } else await tx.delete(services).where(eq(services.id, s.id));
    }
    // Temporarily archive survivors to release their seq values. Everything is
    // invisible until commit; retained historical seq values never participate.
    if (submittedWindows.size) await tx.update(windows).set({ archivedAt: now })
      .where(inArray(windows.id, [...submittedWindows]));
    for (const { windows: incoming, id, photoRequired: incomingPhotoRequired, ...s } of body.services) {
      const storedService = id ? oldServices.find(old => old.id === id) : undefined;
      const photoRequired = s.kind !== "counted"
        ? false
        : incomingPhotoRequired !== undefined
          ? incomingPhotoRequired
          : (storedService?.photoRequired ?? false);
      const values = { ...s, covers: s.covers ?? storedService?.covers ?? [], description: s.description ?? null, includedText: s.includedText ?? null, cadenceText: s.cadenceText ?? null, photoRequired, updatedAt: now };
      const [saved] = id
        ? await tx.update(services).set(values).where(eq(services.id, id)).returning()
        : await tx.insert(services).values({ ...values, contractId }).returning();
      const ordered = incoming.map((w, i) => ({ ...w, position: i })).sort((a, b) =>
        a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.position - b.position);
      for (const [i, w] of ordered.entries()) {
        const values = { serviceId: saved.id, startDate: w.startDate, endDate: w.endDate, seq: i + 1, archivedAt: null, updatedAt: now };
        if (w.id) await tx.update(windows).set(values).where(eq(windows.id, w.id));
        else await tx.insert(windows).values(values);
      }
    }
    await tx.delete(rates).where(eq(rates.contractId, contractId));
    if (body.rates.length) await tx.insert(rates).values(body.rates.map(r => ({ ...r, contractId })));
  });
  return getContractSchedule(contractId, caller);
}

async function locateWindow(database: Pick<typeof db, "select">, windowId: string) {
  const [row] = await database.select({ window: windows, service: services }).from(windows)
    .innerJoin(services, eq(windows.serviceId, services.id)).where(eq(windows.id, windowId));
  return row ?? missing("Window");
}
async function locateCompletion(database: Pick<typeof db, "select">, completionId: string) {
  const [row] = await database.select({ completion: completions, window: windows, service: services }).from(completions)
    .innerJoin(windows, eq(completions.windowId, windows.id))
    .innerJoin(services, eq(windows.serviceId, services.id)).where(eq(completions.id, completionId));
  return row ?? missing("Completion");
}
function active(row: Awaited<ReturnType<typeof locateWindow>>) {
  if (row.window.archivedAt || row.service.archivedAt) missing("Window");
}
async function completionView(c: ContractServiceCompletion, actor: Actor, contract: Contract, member: boolean, tx: Tx) {
  const [author] = await tx.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, c.completedBy));
  const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(photos).where(eq(photos.completionId, c.id));
  return { id: c.id, completedOn: c.completedOn, completedBy: author, note: c.note,
    photoCount: count.n, canUndo: await policy.canUndoCompletion(actor, contract, c, todayInDenver(), member) };
}

async function attachPhotoInTx(
  tx: Tx,
  completionId: string,
  body: { uploadURL: string; idempotencyKey: string },
  actor: Actor,
  contract: Contract,
) {
  const strict = process.env.STRICT_UPLOAD_URL_VALIDATION !== "false";
  if (strict) {
    const parsed = parseUploadURL(body.uploadURL);
    if (!parsed.valid) throw new ScheduleError(400, parsed.reason ?? "Invalid upload URL", { code: "INVALID_UPLOAD_URL" });
  }
  const [existing] = await tx.select().from(photos).where(and(eq(photos.completionId, completionId), eq(photos.idempotencyKey, body.idempotencyKey)));
  if (existing) return { photo: existing, created: false };
  const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(photos).where(eq(photos.completionId, completionId));
  if (count.n >= 10) throw new ScheduleError(400, "At most 10 photos per completion.");
  // Object storage cannot participate in the SQL transaction: claim failures
  // roll back SQL, but a later SQL/connection failure may leave a claimed object.
  const objectPath = await new ObjectStorageService().claimObjectForCaller(
    body.uploadURL, actor.id, buildCommunityAclPolicy(actor.id, contract.communityId),
  );
  const [photo] = await tx.insert(photos).values({
    completionId, objectPath, idempotencyKey: body.idempotencyKey, uploadedBy: actor.id,
  }).returning();
  return { photo, created: true };
}

export async function completeWindow(
  windowId: string,
  input: { completedOn: string; note?: string | null; photos?: { uploadURL: string; idempotencyKey: string }[] },
  caller: Actor,
) {
  const body = completeContractServiceSchema.parse(input);
  return db.transaction(async tx => {
    const first = await locateWindow(tx, windowId);
    const { contract, actor, member } = await lockedContext(tx, first.service.contractId, caller);
    const row = await locateWindow(tx, windowId);
    policy.assertCan(await policy.canCompleteContractService(actor, contract, member), "Access denied");
    active(row);
    if (row.service.kind !== "counted") throw new ScheduleError(400, "Only counted services are marked done.");
    if (body.completedOn < row.window.startDate) throw new ScheduleError(400, `This window opens ${row.window.startDate}.`);
    if (body.completedOn > todayInDenver()) throw new ScheduleError(400, "The date can't be in the future.");
    if (row.service.photoRequired && (!body.photos || body.photos.length === 0)) {
      throw new ScheduleError(400, "This service needs at least one photo.", { code: "PHOTO_REQUIRED" });
    }
    // The partial unique index arbitrates duplicates, not a racy preflight read.
    let completion: ContractServiceCompletion;
    try {
      // A savepoint keeps the outer transaction usable after a unique violation.
      [completion] = await tx.transaction(async savepoint => savepoint.insert(completions).values({
        windowId, completedOn: body.completedOn, note: body.note, completedBy: actor.id,
      }).returning());
    } catch (error) {
      const cause = error as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
      const pgError = cause.cause ?? cause;
      if (pgError.code !== "23505" || pgError.constraint !== "contract_service_completions_live_idx") throw error;
      const [existing] = await tx.select().from(completions).where(and(eq(completions.windowId, windowId), isNull(completions.undoneAt)));
      throw new ScheduleError(409, "This window is already marked done.", {
        completion: await completionView(existing, actor, contract, member, tx),
      });
    }
    if (body.photos?.length) {
      // Object storage cannot participate in the SQL transaction: any claim or
      // validation failure rolls back the mark, but a photo claimed earlier in
      // the loop can still be left behind, as in addCompletionPhoto.
      for (const p of body.photos) {
        await attachPhotoInTx(tx, completion.id, p, actor, contract);
      }
    }
    return { completion: await completionView(completion, actor, contract, member, tx), window: { id: windowId, state: "done" } };
  });
}

export async function undoCompletion(completionId: string, caller: Actor) {
  return db.transaction(async tx => {
    const first = await locateCompletion(tx, completionId);
    const { contract, actor, member } = await lockedContext(tx, first.service.contractId, caller);
    const row = await locateCompletion(tx, completionId);
    policy.assertCan(await policy.canUndoCompletion(actor, contract, row.completion, todayInDenver(), member), "Access denied");
    if (row.completion.undoneAt) throw new ScheduleError(409, "Completion is already undone.");
    await tx.update(completions).set({ undoneAt: new Date(), undoneBy: actor.id }).where(eq(completions.id, completionId));
    return { id: row.window.id, seq: row.window.seq, startDate: row.window.startDate, endDate: row.window.endDate,
      state: windowState({ ...row.window, kind: row.service.kind }, null, todayInDenver()), completion: null };
  });
}

export async function addCompletionPhoto(completionId: string, input: { uploadURL: string; idempotencyKey: string }, caller: Actor) {
  const body = contractCompletionPhotoSchema.parse(input);
  return db.transaction(async tx => {
    const first = await locateCompletion(tx, completionId);
    const { contract, actor, member } = await lockedContext(tx, first.service.contractId, caller);
    policy.assertCan(await policy.canCompleteContractService(actor, contract, member), "Access denied");
    const row = await locateCompletion(tx, completionId);
    if (row.completion.undoneAt) throw new ScheduleError(409, "This done mark was undone; photos can't be added.");
    active(row);
    return attachPhotoInTx(tx, completionId, body, actor, contract);
  });
}

export async function listCompletionPhotos(completionId: string, actor: Actor) {
  const row = await locateCompletion(db, completionId);
  const [contract] = await db.select().from(contracts).where(eq(contracts.id, row.service.contractId));
  if (!contract || !policy.isContractVisible(actor, contract)) missing("Completion");
  policy.assertCan(await policy.canReadCommunitySchedule(actor, contract.communityId), "Access denied");
  return (await db.select().from(photos).where(eq(photos.completionId, completionId)).orderBy(asc(photos.createdAt), asc(photos.id)))
    .map(p => ({ id: p.id, url: p.objectPath }));
}

export type ScheduleCategory = (typeof serviceCategoryEnum.enumValues)[number];

export type CategoryScheduleCounts = {
  overdue: number;
  pastWindow: number;
  open: number;
  doneThisWeek: number;
  doneThisYear: number;
  countedTotal: number;
};

export type ScheduleCounts = CategoryScheduleCounts & {
  byCategory: Record<ScheduleCategory, CategoryScheduleCounts>;
};

export function emptyCategoryCounts(): CategoryScheduleCounts {
  return { overdue: 0, pastWindow: 0, open: 0, doneThisWeek: 0, doneThisYear: 0, countedTotal: 0 };
}

export function emptyScheduleCounts(): ScheduleCounts {
  return {
    ...emptyCategoryCounts(),
    byCategory: Object.fromEntries(
      serviceCategoryEnum.enumValues.map((c) => [c, emptyCategoryCounts()]),
    ) as Record<ScheduleCategory, CategoryScheduleCounts>,
  };
}

function isScheduleCategory(value: string): value is ScheduleCategory {
  return (serviceCategoryEnum.enumValues as readonly string[]).includes(value);
}

function weekRangeDays(today: string): { weekStart: number; weekEnd: number } {
  const todayDay = dayNumber(today);
  const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon=0..Sun=6
  const weekStart = todayDay - dow;
  return { weekStart, weekEnd: weekStart + 6 };
}

function accumulateCountedWindow(
  target: ScheduleCounts,
  category: string,
  state: ReturnType<typeof windowState>,
  endDate: string,
  completedOn: string | null,
  todayDay: number,
  weekStart: number,
  weekEnd: number,
  delayDays: number,
  wording: policy.ScheduleLateWording,
): "done" | "open" | "overdue" | "pastWindow" | "grace" | "upcoming" {
  const cat = isScheduleCategory(category) ? target.byCategory[category] : null;
  target.countedTotal++;
  if (cat) cat.countedTotal++;

  if (state === "done") {
    target.doneThisYear++;
    if (cat) cat.doneThisYear++;
    if (completedOn) {
      const compDay = dayNumber(completedOn);
      if (compDay >= weekStart && compDay <= weekEnd) {
        target.doneThisWeek++;
        if (cat) cat.doneThisWeek++;
      }
    }
    return "done";
  }
  if (state === "open") {
    target.open++;
    if (cat) cat.open++;
    return "open";
  }
  if (state === "overdue") {
    const daysLate = todayDay - dayNumber(endDate);
    if (daysLate > delayDays) {
      if (wording === "pastWindow") {
        target.pastWindow++;
        if (cat) cat.pastWindow++;
        return "pastWindow";
      }
      target.overdue++;
      if (cat) cat.overdue++;
      return "overdue";
    }
    return "grace";
  }
  return "upcoming";
}

/** Single-query schedule counts across all requested communities for the actor. */
export async function scheduleCounts(
  communityIds: string[],
  actor: Actor,
  today = todayInDenver(),
  database: Pick<typeof db, "select"> = db,
): Promise<Record<string, ScheduleCounts>> {
  const result: Record<string, ScheduleCounts> = {};
  for (const id of communityIds) result[id] = emptyScheduleCounts();
  if (communityIds.length === 0 || !policy.seesContractSchedule(actor)) return result;

  const company = policy.visibleContractFilter(actor);
  const rows = await database
    .select({
      communityId: contracts.communityId,
      category: services.category,
      kind: services.kind,
      startDate: windows.startDate,
      endDate: windows.endDate,
      completedOn: completions.completedOn,
      undoneAt: completions.undoneAt,
    })
    .from(contracts)
    .innerJoin(services, and(
      eq(services.contractId, contracts.id),
      isNull(services.archivedAt),
      eq(services.kind, "counted"),
    ))
    .innerJoin(windows, and(eq(windows.serviceId, services.id), isNull(windows.archivedAt)))
    .leftJoin(completions, and(eq(completions.windowId, windows.id), isNull(completions.undoneAt)))
    .where(and(
      inArray(contracts.communityId, communityIds),
      eq(contracts.isActive, true),
      lte(contracts.startDate, today),
      gte(contracts.endDate, today),
      company === undefined ? undefined : company ? eq(contracts.contractorCompanyId, company) : sql`false`,
    ));

  const todayDay = dayNumber(today);
  const { weekStart, weekEnd } = weekRangeDays(today);
  const delayDays = policy.seesScheduleLateAfterDays(actor);
  const wording = policy.scheduleLateWording(actor);

  for (const row of rows) {
    const bucket = result[row.communityId];
    if (!bucket) continue;
    const completion = row.completedOn ? { undoneAt: row.undoneAt } : null;
    const state = windowState({ startDate: row.startDate, endDate: row.endDate, kind: row.kind }, completion, today);
    accumulateCountedWindow(
      bucket, row.category, state, row.endDate, row.completedOn,
      todayDay, weekStart, weekEnd, delayDays, wording,
    );
  }

  return result;
}

export type DashboardScheduleWindow = {
  windowId: string;
  communityId: string;
  contractId: string;
  serviceId: string;
  serviceName: string;
  category: string;
  startDate: string;
  endDate: string;
  canComplete: boolean;
};

export type DashboardScheduleData = {
  counts: Record<string, ScheduleCounts>;
  overdue: DashboardScheduleWindow[];
  pastWindow: DashboardScheduleWindow[];
  open: DashboardScheduleWindow[];
  upcoming: DashboardScheduleWindow[];
  hasSnowService: Set<string>;
  hasSnowRate: Set<string>;
};

const SNOW_RATE_PATTERN = /snow|plow|ice\s*melt|shovel|de-?ic|salt|sanding|atv/i;

/** Batched schedule loader for /api/app/dashboard (counts + window details + snow metadata). */
export async function loadDashboardScheduleData(
  communityIds: string[],
  actor: Actor,
  today = todayInDenver(),
  includeSnowRates = false,
): Promise<DashboardScheduleData> {
  const counts: Record<string, ScheduleCounts> = {};
  for (const id of communityIds) counts[id] = emptyScheduleCounts();
  const overdue: DashboardScheduleWindow[] = [];
  const pastWindow: DashboardScheduleWindow[] = [];
  const open: DashboardScheduleWindow[] = [];
  const upcoming: DashboardScheduleWindow[] = [];
  const hasSnowService = new Set<string>();
  const hasSnowRate = new Set<string>();

  if (communityIds.length === 0 || !policy.seesContractSchedule(actor)) {
    return { counts, overdue, pastWindow, open, upcoming, hasSnowService, hasSnowRate };
  }

  const company = policy.visibleContractFilter(actor);
  const rows = await db
    .select({
      contractId: contracts.id,
      communityId: contracts.communityId,
      contractorCompanyId: contracts.contractorCompanyId,
      serviceId: services.id,
      serviceName: services.name,
      category: services.category,
      kind: services.kind,
      windowId: windows.id,
      startDate: windows.startDate,
      endDate: windows.endDate,
      completedOn: completions.completedOn,
      undoneAt: completions.undoneAt,
    })
    .from(contracts)
    .innerJoin(services, and(eq(services.contractId, contracts.id), isNull(services.archivedAt)))
    .leftJoin(windows, and(eq(windows.serviceId, services.id), isNull(windows.archivedAt)))
    .leftJoin(completions, and(eq(completions.windowId, windows.id), isNull(completions.undoneAt)))
    .where(and(
      inArray(contracts.communityId, communityIds),
      eq(contracts.isActive, true),
      lte(contracts.startDate, today),
      gte(contracts.endDate, today),
      company === undefined ? undefined : company ? eq(contracts.contractorCompanyId, company) : sql`false`,
    ))
    .orderBy(asc(services.sortOrder), asc(services.name), asc(windows.startDate), asc(windows.endDate));

  const todayDay = dayNumber(today);
  const { weekStart, weekEnd } = weekRangeDays(today);
  const delayDays = policy.seesScheduleLateAfterDays(actor);
  const wording = policy.scheduleLateWording(actor);

  const canCompleteCache = new Map<string, boolean>();
  const contractIdsForRates = new Set<string>();
  const contractCommunity = new Map<string, string>();

  for (const row of rows) {
    contractIdsForRates.add(row.contractId);
    contractCommunity.set(row.contractId, row.communityId);
    if (row.category === "snow") {
      hasSnowService.add(row.communityId);
    }
    if (row.kind !== "counted" || !row.windowId || !row.startDate || !row.endDate) {
      continue;
    }
    const bucket = counts[row.communityId];
    if (!bucket) continue;
    const completion = row.completedOn ? { undoneAt: row.undoneAt } : null;
    const state = windowState({ startDate: row.startDate, endDate: row.endDate, kind: row.kind }, completion, today);
    const classified = accumulateCountedWindow(
      bucket, row.category, state, row.endDate, row.completedOn,
      todayDay, weekStart, weekEnd, delayDays, wording,
    );

    if (classified === "done" || classified === "grace") continue;

    let canComplete = canCompleteCache.get(row.contractId);
    if (canComplete === undefined) {
      canComplete = await policy.canCompleteContractService(actor, {
        communityId: row.communityId,
        contractorCompanyId: row.contractorCompanyId,
      });
      canCompleteCache.set(row.contractId, canComplete);
    }

    const item: DashboardScheduleWindow = {
      windowId: row.windowId,
      communityId: row.communityId,
      contractId: row.contractId,
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      category: row.category,
      startDate: row.startDate,
      endDate: row.endDate,
      canComplete,
    };

    if (classified === "overdue") overdue.push(item);
    else if (classified === "pastWindow") pastWindow.push(item);
    else if (classified === "open") open.push(item);
    else if (classified === "upcoming") upcoming.push(item);
  }

  if (includeSnowRates && policy.seesContractPrices(actor) && contractIdsForRates.size > 0) {
    const rateRows = await db
      .select({ contractId: rates.contractId, label: rates.label, unit: rates.unit })
      .from(rates)
      .where(inArray(rates.contractId, [...contractIdsForRates]));
    for (const r of rateRows) {
      if (SNOW_RATE_PATTERN.test(r.label)) {
        const cid = contractCommunity.get(r.contractId);
        if (cid) hasSnowRate.add(cid);
      }
    }
  }

  return { counts, overdue, pastWindow, open, upcoming, hasSnowService, hasSnowRate };
}
