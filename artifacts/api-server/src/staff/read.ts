import { and, eq, inArray, isNull, max, sql } from 'drizzle-orm';
import { communities, communityProfiles, companies, contracts, mapLayers, driveFiles, hubItems, invoices } from '@workspace/db';
import type { Actor } from '../policy';
import { propertyLayers } from '../routes/appDashboard';
import { scheduleCounts } from '../scheduleStorage';
import { todayInDenver } from '../scheduleDates';
import { isFinished } from '../synchub/flow';
import { db } from '../db';
import { attention } from './attention';
import { customerContact, onboarding, type Person } from './onboarding';

type Reader = Pick<typeof db, 'select' | 'execute'>;
function group<T extends { communityId: string }>(rows: T[]) {
  const buckets = new Map<string, T[]>();
  for (const row of rows) {
    const list = buckets.get(row.communityId) ?? [];
    list.push(row);
    buckets.set(row.communityId, list);
  }
  return (id: string) => buckets.get(id) ?? [];
}
function newest(dates: (Date | null)[]) {
  return dates.reduce<Date | null>((best, d) => d && (!best || d > best) ? d : best, null);
}

// Drizzle returns raw PostgreSQL timestamps as strings for execute(), unlike select().
function date(value: string) {
  return new Date(value.replace(' ', 'T') + 'Z');
}

// Both membership paths may point to the same user. Group before joining activity.
async function peopleFor(database: Reader, ids: string[]) {
  type Contact = Person & { communityId: string; displayName: string; username: string;
    companyId: string | null; companyName: string | null; joinedAt: Date | null };
  const { rows } = await database.execute<Omit<Contact,'joinedAt'|'addedAt'|'lastActiveAt'> & { joinedAt: string | null; addedAt: string; lastActiveAt: string | null }>(sql`
    with links as (
      select community_id, user_id, joined_at from community_members where community_id = any(${sql.param(ids)}::varchar[])
      union all
      select hoa_community_id, id, null from users where role in ('hoa_admin','hoa_member')
        and hoa_community_id = any(${sql.param(ids)}::varchar[])
    ), roster as (select community_id, user_id, max(joined_at) joined from links group by 1,2)
    select r.community_id "communityId", u.id, u.display_name "displayName", u.username, u.role, u.is_active "isActive",
      coalesce(u.hoa_community_id = r.community_id,false) hoa, r.joined is not null member,
      r.joined "joinedAt", coalesce(r.joined,u.created_at) "addedAt", a.last_active_at "lastActiveAt",
      c.id "companyId", c.name "companyName", coalesce(c.kind='contractor' and c.is_active,false) contractor
    from roster r join users u on u.id=r.user_id left join companies c on c.id=u.company_id
    left join user_activity a on a.user_id=u.id order by u.display_name,u.id`);
  return group(rows.map(r => ({ ...r, addedAt: date(r.addedAt), joinedAt: r.joinedAt ? date(r.joinedAt) : null,
    lastActiveAt: r.lastActiveAt ? date(r.lastActiveAt) : null })));
}

export async function staffPeople(id: string) {
  const [community] = await db.select({ id: communities.id }).from(communities)
    .where(and(eq(communities.id, id), isNull(communities.organizationId)));
  if (!community) return null;
  const roster = await peopleFor(db, [id]);
  return roster(id).filter(p => p.isActive).map(p => ({
    id: p.id, displayName: p.displayName, username: p.username, role: p.role,
    companyName: p.companyName, joinedAt: p.joinedAt?.toISOString() ?? null,
    lastActiveAt: p.lastActiveAt?.toISOString() ?? null,
  }));
}

async function assetsFor(database: Reader, ids: string[]) {
  const { rows } = await database.execute<{ communityId: string; key: string; items: number; missing: number;
    created: string; south: number | null; north: number; west: number; east: number }>(sql`
    with items as (
      select a.*, t.layer_key, t.required_keys,
        coalesce(latitude between -90 and 90 and longitude between -180 and 180,false) located
      from assets a join asset_types t on t.key=a.asset_type
      where community_id = any(${sql.param(ids)}::varchar[])
    ), classified as (
      select *, not is_archived and (located or (map_layer_id is not null and feature_ref is not null)) mapped from items
    )
    select community_id "communityId", layer_key key, max(created_at) created,
      (count(*) filter(where mapped))::int items,
      (count(*) filter(where mapped and exists (
        select 1 from jsonb_array_elements_text(required_keys) k where not exists
        (select 1 from asset_properties p where p.asset_id=a.id and p.key=k))))::int missing,
      min(latitude) filter(where mapped and located) south, max(latitude) filter(where mapped and located) north,
      min(longitude) filter(where mapped and located) west, max(longitude) filter(where mapped and located) east
    from classified a group by community_id,layer_key`);
  return group(rows.map(r => ({ ...r, created: date(r.created) })));
}

export async function readStaff(actor: Actor, id?: string, database: Reader = db, readinessOnly = false) {
  const communitiesRows = await database.select({ community: communities, profile: communityProfiles, managementCompany: companies.name })
    .from(communities).leftJoin(communityProfiles, eq(communities.id, communityProfiles.communityId))
    .leftJoin(companies, eq(companies.id, communityProfiles.managementCompanyId))
    .where(and(isNull(communities.organizationId), id === undefined ? undefined : eq(communities.id, id)))
    .orderBy(communities.name);
  const ids = communitiesRows.map(r => r.community.id);
  const openCounts = await database.execute<{ id: string; n: number }>(sql`
    select community_id id, count(*)::int n from support_requests
    where status <> 'solved' and community_id = any(${sql.param(ids)}::varchar[])
    group by community_id`);
  const support = new Map(openCounts.rows.map(row => [row.id, row.n]));
  const now = new Date(), today = todayInDenver(now);
  const people = await peopleFor(database, ids);
  const assets = await assetsFor(database, ids);
  const changes = group(await database.select({ communityId: mapLayers.communityId, created: max(mapLayers.createdAt) })
    .from(mapLayers).where(inArray(mapLayers.communityId, ids)).groupBy(mapLayers.communityId));
  const files = group(await database.select({ communityId: driveFiles.communityId, created: max(driveFiles.createdAt),
    total: sql<number>`count(*)::int` }).from(driveFiles).where(inArray(driveFiles.communityId, ids)).groupBy(driveFiles.communityId));
  const agreements = group(await database.select({ communityId: contracts.communityId, id: contracts.id, title: contracts.contractType,
    active: contracts.isActive, startDate: contracts.startDate, endDate: contracts.endDate, updated: contracts.updatedAt,
    contractorCompanyId: contracts.contractorCompanyId, companyName: companies.name,
    contractor: sql<boolean>`coalesce(${companies.kind}='contractor' and ${companies.isActive},false)`,
    hasPdf: sql<boolean>`coalesce(${contracts.pdfObjectKey},'') <> ''`,
    services: sql<number>`(select count(*)::int from contract_services where contract_id=${contracts.id} and archived_at is null)`,
  }).from(contracts).leftJoin(companies, eq(companies.id, contracts.contractorCompanyId))
    .where(inArray(contracts.communityId, ids)).orderBy(contracts.endDate));
  const work = group(await database.select({ communityId: hubItems.communityId, id: hubItems.id, title: hubItems.title,
    number: hubItems.number, category: hubItems.category, safety: hubItems.safety, type: hubItems.type, status: hubItems.status,
    latitude: hubItems.latitude, longitude: hubItems.longitude, createdAt: hubItems.createdAt,
    routedAt: hubItems.routedAt, acknowledgedAt: hubItems.acknowledgedAt,
    // Single-table Drizzle projections strip interpolated column qualifiers;
    // bare id inside EXISTS would resolve to the override, not the work order.
    disputed: sql<boolean>`exists(select 1 from hub_overrides o where o.item_id=hub_items.id and o.state='disputed')`,
  }).from(hubItems).where(inArray(hubItems.communityId, ids)).orderBy(hubItems.number));
  const year = Number(today.slice(0, 4));
  const bills = group(await database.select({ communityId: invoices.communityId, count: sql<number>`count(*)::int`,
    amount: sql<number>`sum(${invoices.cost})` }).from(invoices).where(and(inArray(invoices.communityId, ids),
      sql`${invoices.completionDate} >= ${year+'-01-01'} and ${invoices.completionDate} < ${(year+1)+'-01-01'}`))
    .groupBy(invoices.communityId));
  const schedule = await scheduleCounts(ids, actor, today, database);
  const layers = await propertyLayers(readinessOnly ? [] : ids, database);
  return communitiesRows.map(({ community: c, profile: stored, managementCompany }) => {
    const { id } = c;
    const profile = stored ?? { communityId: id, stage: 'live' as const, managementCompanyId: null, selfManaged: false,
      layersNotNeeded: [], crmUrl: null, startedAt: c.createdAt, updatedAt: c.createdAt, liveAt: null, liveBy: null };
    const members = people(id), active = members.filter(p => p.isActive);
    const contacts = active.filter(p => customerContact(p) || (p.member && p.role === 'contractor_manager'));
    const lastActiveAt = newest(active.filter(customerContact).map(p => p.lastActiveAt));
    const deals = agreements(id), docs = files(id)[0];
    let bounds = layers.get(id)?.bounds ?? null;
    let mappedItems = 0, missingDetails = 0;
    const mapped: Record<string, number> = {};
    for (const a of assets(id)) {
      mapped[a.key] = a.items;
      mappedItems += a.items;
      missingDetails += a.missing;
      if (a.south != null) bounds = bounds ? [
        [Math.min(bounds[0][0], a.south), Math.min(bounds[0][1], a.west)],
        [Math.max(bounds[1][0], a.north), Math.max(bounds[1][1], a.east)],
      ] : [[a.south,a.west],[a.north,a.east]];
    }
    const progress = onboarding({ ...c, ...profile, mapped, missingDetails, people: members, contracts: deals,
      files: docs?.total ?? 0, changes: [profile.updatedAt, docs?.created, changes(id)[0]?.created,
        newest(members.map(p => p.joinedAt)), ...assets(id).map(a => a.created), ...deals.map(d => d.updated)] }, now);
    const open = work(id).filter(w => !isFinished(w));
    const services = schedule[id];
    const problems = attention({ ...c, support: support.get(c.id), ...profile, lastActiveAt, work: open, overdue: services.overdue, contracts: deals }, now);
    const row = { id, name: c.name, city: c.city, stage: profile.stage, managementCompany, managementCompanyId: profile.managementCompanyId,
      selfManaged: profile.selfManaged, bounds, problemCount: problems.length, worstColor: problems[0]?.color ?? null,
      stepsDone: progress.stepsDone, openWorkOrders: open.length, servicesDone: services.doneThisYear,
      servicesCounted: services.countedTotal, mappedItems, people: active.length, lastActiveAt };
    return { row, progress, problems, peopleIds: active.map(p => p.id), detail: {
      ...c, ...row, profile, ...progress, problems, mainContacts: contacts,
      inSystem: { mappedItems, missingDetails, openWorkOrders: open.length, safety: open.filter(w => w.safety).length,
        services, people: active.length, nextContractEnd: deals.find(d => d.active && d.endDate >= today)?.endDate ?? null,
        invoicesThisYear: bills(id)[0]?.count ?? 0, invoiceAmount: bills(id)[0]?.amount ?? 0 },
      workOrderPins: open.map(({id, number, title, category, safety, latitude, longitude}) =>
        ({id, number, title, category, safety, latitude, longitude})),
    } };
  });
}

export function home(data: Awaited<ReturnType<typeof readStaff>>) {
  const onboarding = data.filter(d => d.row.stage === 'setup').map(d => ({ community: d.row, ...d.progress }));
  const attention = data.filter(d => d.problems.length).map(d => ({ community: d.row, problems: d.problems }))
    .sort((a,b) => Number(b.community.worstColor === 'red') - Number(a.community.worstColor === 'red')
      || b.problems.length - a.problems.length || a.community.name.localeCompare(b.community.name));
  return { counts: { setup: onboarding.length, attention: attention.length, live: data.filter(d => d.row.stage === 'live').length,
    paused: data.filter(d => d.row.stage === 'paused').length, people: new Set(data.flatMap(d => d.peopleIds)).size }, onboarding, attention };
}
