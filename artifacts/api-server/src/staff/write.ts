import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod/v4';
import { communities, communityProfiles, companies, LAYER_KEYS } from '@workspace/db';
import { db } from '../db';
import type { Actor } from '../policy';
import { createCommunity } from '../storage';
import { readStaff } from './read';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export class StaffError extends Error {
  constructor(readonly status: number, message: string, readonly missing?: string[]) { super(message); }
}
const text = z.string().trim().min(1);
const fields = z.object({
  name: text, address: text, city: text, description: z.string().nullable().optional(),
  managementCompanyId: text.nullish(), selfManaged: z.boolean().optional(),
  crmUrl: z.string().trim().max(500).refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return /^https:\/\//i.test(value) && url.protocol === 'https:' && !url.username && !url.password;
    } catch { return false; }
  }).nullish().transform(value => value === '' ? null : value),
  layersNotNeeded: z.array(z.enum(LAYER_KEYS)).optional(),
});
const changes = fields.partial().extend({ boardMemberLimit: z.number().int().min(1).max(50).optional() });
const stageInput = z.object({ stage: z.enum(['live','paused']) });

async function uniqueName(tx: Tx, name: string, id?: string) {
  const normalized = sql`lower(regexp_replace(${name}, '[[:space:]]+', '', 'g'))`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('staff_community'),hashtext(${normalized}))`);
  const [other] = await tx.select({ name: communities.name }).from(communities).where(and(isNull(communities.organizationId),
    id ? ne(communities.id, id) : undefined, sql`lower(regexp_replace(${communities.name}, '[[:space:]]+', '', 'g'))=${normalized}`)).limit(1);
  if (other) throw new StaffError(409, `There is already a community called ${other.name}.`);
}
async function management(tx: Tx, companyId?: string | null, self?: boolean) {
  if (!!companyId === !!self) throw new StaffError(400, 'Choose a management company or self-managed.');
  if (companyId) {
    const [company] = await tx.select().from(companies).where(eq(companies.id, companyId)).for('share');
    if (!company?.isActive || company.kind !== 'management_company') throw new StaffError(400, 'Choose an active management company.');
  }
}
async function locked(tx: Tx, id: string) {
  const [community] = await tx.select().from(communities).where(and(eq(communities.id, id), isNull(communities.organizationId))).for('update');
  if (!community) throw new StaffError(404, 'Community not found');
  const [profile] = await tx.select().from(communityProfiles).where(eq(communityProfiles.communityId, id)).for('update');
  if (profile) return profile;
  const [fallback] = await tx.insert(communityProfiles).values({ communityId: id, stage: 'live', liveAt: new Date() }).returning();
  return fallback;
}
export async function startCommunity(input: unknown) {
  const { name,address,city,description,...profile } = fields.parse(input);
  return db.transaction(async tx => {
    await uniqueName(tx, name);
    await management(tx, profile.managementCompanyId, profile.selfManaged);
    const community = await createCommunity({ name,address,city,description }, profile, tx);
    return { ...community, stage: 'setup' };
  });
}
export async function editCommunity(id: string, input: unknown) {
  const { name,address,city,description,boardMemberLimit,...profile } = changes.parse(input);
  return db.transaction(async tx => {
    const old = await locked(tx, id);
    if (name) await uniqueName(tx, name, id);
    if (profile.selfManaged !== undefined || profile.managementCompanyId !== undefined) {
      if (profile.selfManaged && profile.managementCompanyId === undefined) profile.managementCompanyId = null;
      if (profile.managementCompanyId && profile.selfManaged === undefined) profile.selfManaged = false;
      await management(tx, profile.managementCompanyId === undefined ? old.managementCompanyId : profile.managementCompanyId,
        profile.selfManaged ?? old.selfManaged);
    }
    if ([name,address,city,description,boardMemberLimit].some(v => v !== undefined)) {
      await tx.update(communities).set({ name,address,city,description,boardMemberLimit }).where(eq(communities.id, id));
    }
    const [updated] = await tx.update(communityProfiles).set({ ...profile, updatedAt: new Date() })
      .where(eq(communityProfiles.communityId, id)).returning();
    return updated;
  });
}
export async function setStage(actor: Actor, id: string, input: unknown) {
  const { stage } = stageInput.parse(input);
  return db.transaction(async tx => {
    const old = await locked(tx, id);
    if (old.stage === stage) return old;
    if (old.stage === 'setup') {
      if (stage !== 'live') throw new StaffError(409, 'Only live communities can be paused.');
      // Keep the evidence for every required step stable until the promotion commits.
      await tx.execute(sql`select id from contracts where community_id=${id} for share`);
      await tx.execute(sql`select id from contract_services where contract_id in (select id from contracts where community_id=${id}) for share`);
      await tx.execute(sql`select id from community_members where community_id=${id} for share`);
      await tx.execute(sql`select id from users where hoa_community_id=${id} or id in (select user_id from community_members where community_id=${id}) for share`);
      await tx.execute(sql`select id from companies where id in (select company_id from users join community_members m on users.id=m.user_id where m.community_id=${id}
        union select contractor_company_id from contracts where community_id=${id}) for share`);
      await tx.execute(sql`select id from assets where community_id=${id} and not is_archived for share`);
      await tx.execute(sql`select key from asset_types where key in (select asset_type from assets where community_id=${id}) for share`);
      const [current] = await readStaff(actor, id, tx, true);
      if (current.progress.missing.length) throw new StaffError(409, 'Required steps are incomplete.', current.progress.missing);
    }
    const now = new Date();
    const [updated] = await tx.update(communityProfiles).set({ stage, updatedAt: now,
      ...(old.stage === 'setup' ? { liveAt: now, liveBy: actor.id } : {}) }).where(eq(communityProfiles.communityId, id)).returning();
    return updated;
  });
}
