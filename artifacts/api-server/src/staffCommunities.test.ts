import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { it, before, after, mock } from 'node:test';
import type { Server } from 'node:http';
import type pg from 'pg';
import express from 'express';
import { userRoleEnum } from '@workspace/db';
import { db, pool } from './db';
import { fixtureDb } from './testUtils/fixtureDb';
import { loadCurrentUser, registerAuthRoutes } from './auth';
import { registerStaffCommunityRoutes } from './routes/staffCommunities';
import { registerCommunityRoutes } from './routes/communities';
import { createBranch, createCommunity } from './storage';
import { canRunCustomers } from './policy';

let client: pg.PoolClient, server: Server, base: string, admin: string, company: string, org: string;
let writes = 0, failActivity = false;
const statements: string[] = [];
const api = '/api/staff/communities';
const home = '/api/staff/home';
const details = {name:'Fox Hollow '+randomUUID(),address:'1 Street',city:'Denver',selfManaged:true,crmUrl:'https://crm.example/1'};
async function request(path: string, method = 'GET', body?: object, user = admin, status = 200) {
  const res = await fetch(base+path, { method, headers: {'x-user':user,'content-type':'application/json'},body:JSON.stringify(body) });
  const data = await res.json() as any;
  assert.equal(res.status,status,`${method} ${path}: ${JSON.stringify(data).slice(0,300)}`);
  return data;
}
async function insert(query: string, params: unknown[] = []): Promise<string> {
  return (await client.query(query+' returning id',params)).rows[0].id;
}
async function user(role: string, community: string | null = null, employer: string | null = null) {
  return insert(`insert into users(username,password,display_name,role,hoa_community_id,company_id,organization_id)
    values($1,'fixture','Test',$2,$3,$4,$5)`, [randomUUID(),role,community,employer,['client_admin','commercial_viewer'].includes(role)?org:null]);
}
before(async () => {
  assert.notEqual(process.env.NODE_ENV,'production');
  client = await pool.connect();
  await client.query('BEGIN');
  const fixture = fixtureDb(client,{logger:{logQuery(q){statements.push(q);}}});
  mock.method(db,'transaction',fixture.transaction);
  mock.method(pool,'query',async (q: string | pg.QueryConfig, args: unknown[]) => {
    const text = typeof q === 'string' ? q : q.text;
    statements.push(text);
    if (/insert into user_activity/i.test(text)) {
      writes++;
      if (failActivity) throw new Error('simulated outage');
    }
    return client.query(q,args);
  });
  org = await insert(`insert into organizations(name) values('Test')`);
  company = await insert(`insert into companies(name,normalized_name,kind) values('Contractor',$1,'contractor')`,[randomUUID()]);
  admin = await user('admin');
  const app = express();
  app.use(express.json());
  app.use((req,res,next) => {
    req.session = {userId:req.header('x-user')} as typeof req.session;
    req.log = {error:console.error} as typeof req.log;
    next();
  });
  app.use(loadCurrentUser);
  registerAuthRoutes(app);
  registerCommunityRoutes(app);
  registerStaffCommunityRoutes(app);
  server = app.listen(0,'127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  base = 'http://127.0.0.1:'+ (server.address() as {port:number}).port;
});
after(async () => {
  server?.close();
  mock.restoreAll();
  await client?.query('ROLLBACK');
  client?.release();
  await pool.end();
});
it('records activity once, respects the database throttle, survives a failed write',async () => {
  const person = await user('contractor');
  await request('/api/auth/me','GET',undefined,person);
  await request('/api/auth/me','GET',undefined,person);
  assert.equal(writes,1);
  const other = await user('contractor');
  await client.query(`insert into user_activity values($1,now()-interval '3 hours')`,[other]);
  await request('/api/auth/me','GET',undefined,other);
  assert.equal((await client.query(`select 1 from user_activity where user_id=$1 and last_active_at < now()-interval '2 hours'`,[other])).rowCount,1);
  failActivity = true;
  try { await request('/api/auth/me','GET',undefined,await user('contractor')); } finally { failActivity=false; }
  assert.equal(writes,3);
});
it('denies all seven staff operations to each other role and isolates both legacy responses',async () => {
  assert.equal(canRunCustomers({role:'admin',isActive:false}),false);
  const c = await request(api,'POST',{...details,name:randomUUID()},admin,201);
  for (const role of userRoleEnum.enumValues.filter(r => r !== 'admin')) {
    const actor = await user(role,role.startsWith('hoa_')?c.id:null);
    await client.query('insert into community_members(community_id,user_id) values ($1,$2)',[c.id,actor]);
    for (const [path,method] of [[home,'GET'],[api,'GET'],[api+'/'+c.id,'GET'],[api+'/'+c.id+'/people','GET'],[api,'POST'],[api+'/'+c.id,'PATCH'],[api+'/'+c.id+'/stage','PUT']]) {
      await request(path,method,method==='GET'?undefined:{},actor,403);
    }

    for (const path of ['/api/auth/me','/api/communities']) {
      const response = await request(path,'GET',undefined,actor);
      assert.doesNotMatch(JSON.stringify(response),/crm|stage|management_?company|last_?active/i);
    }
  }
});
it('includes account-only HOA access, omits inactive people and isolates activity from members',async () => {
  const c = await request(api,'POST',{...details,name:randomUUID()},admin,201);
  const board = await user('hoa_member',c.id), inactive = await user('hoa_member',c.id);
  await client.query('update users set is_active=false where id=$1',[inactive]);
  await client.query('insert into user_activity values ($1,now())',[board]);
  const roster = await request(`${api}/${c.id}/people`);
  assert.equal(roster.length,1);
  assert.equal(roster[0].id,board);
  assert.ok(Date.parse(roster[0].lastActiveAt));
  assert.equal(roster[0].joinedAt,null);
  assert.equal((await request(`${api}/${c.id}`)).inSystem.people,roster.length);
  await client.query('insert into community_members(community_id,user_id) values ($1,$2)',[c.id,board]);
  const members = await request(`/api/communities/${c.id}/members`,'GET',undefined,board);
  assert.equal(members.length,1);
  assert.doesNotMatch(JSON.stringify(members), /lastActive/i);
});
it('rolls back the community when profile creation fails',async () => {
  const name = randomUUID();
  await assert.rejects(createCommunity({name},{managementCompanyId:randomUUID()}),/community_profiles/);
  assert.equal((await client.query('select id from communities where name=$1',[name])).rowCount,0);
});
it('keeps old creation and patch, starts Map Creator onboarding and excludes Live branches',async () => {
  for (const actor of [admin,await user('map_creator')]) {
    const c = await request('/api/communities','POST',{name:randomUUID(),extra:true},actor,201);
    await request('/api/communities/'+c.id,'PATCH',{name:'Edited',description:'Changed'});
    const d = await request(api+'/'+c.id);
    assert.equal(d.stage,'setup');
    assert.equal(d.description,'Changed');
  }
  const branch = await createBranch({name:'Branch',organizationId:org,code:'ABC'});
  await request(`${api}/${branch.id}/people`,'GET',undefined,admin,404);
  assert.equal((await client.query('select stage from community_profiles where community_id=$1',[branch.id])).rows[0].stage,'live');
  assert.ok(!(await request(api)).some((r:any)=>r.id===branch.id));
  for (const [method,body] of [['GET',undefined],['PATCH',{city:'Other'}],['PUT',{stage:'paused'}]] as const) {
    await request(api+'/'+branch.id+(method==='PUT'?'/stage':''),method,body,admin,404);
  }
});
it('validates profile, refuses duplicates, rechecks before going live, and resumes without a new gate',async () => {
  for (const invalid of [{name:' '},{city:''},{address:''},{selfManaged:false},{managementCompanyId:company,selfManaged:false},
    {layersNotNeeded:['other']},...['http://example.org','https://a:b@example.org','https://example.org/'+'a'.repeat(500)].map(crmUrl=>({crmUrl}))]) {
    await request(api,'POST',{...details,...invalid},admin,400);
  }
  const c = await request(api,'POST',details,admin,201);
  const url = api+'/'+c.id;
  const duplicate = await request(api,'POST',{...details,name:details.name.toUpperCase().replaceAll(' ','')},admin,409);
  assert.equal(duplicate.error,`There is already a community called ${details.name}.`);
  assert.equal((await request(url)).profile.crmUrl,details.crmUrl);
  assert.equal((await request(url,'PATCH',{crmUrl:'',layersNotNeeded:['snow','irrigation','community']})).crmUrl,null);
  await request(url+'/stage','PUT',{stage:'paused'},admin,409);
  const promote = (status=200) => request(url+'/stage','PUT',{stage:'live'},admin,status);
  assert.deepEqual((await promote(409)).missing,['map','contractor','contract','people']);
  const hoa = await user('hoa_admin',c.id), manager = await user('contractor_manager',null,company);
  await client.query('insert into community_members(community_id,user_id) values ($1,$2),($1,$3)',[c.id,hoa,manager]);
  const roster = await request(url+'/people');
  assert.deepEqual(roster.map((p:{id:string})=>p.id).sort(), [hoa,manager].sort());
  assert.equal(roster[0].lastActiveAt,null);
  await client.query(`insert into assets(community_id,asset_type,label,latitude,longitude) values ($1,'tree','Tree',39,-105)`,[c.id]);
  const deal = await insert(`insert into contracts(community_id,contract_type,contractor_company_id,start_date,end_date)
    values ($1,'Landscape',$2,current_date-90,current_date+35)`,[c.id,company]);
  const service = await insert(`insert into contract_services(contract_id,name,kind,category) values($1,'Mow','counted','landscape')`,[deal]);
  await client.query(`insert into contract_service_windows(service_id,seq,start_date,end_date) values($1,1,current_date-40,current_date-20)`,[service]);
  await client.query(`insert into hub_items(number,community_id,type,category,title,safety,created_side,created_by,status,created_at)
    values (-1022,$1,'service_request','tree','Tree',true,'hoa',$2,'needs_routing',now()-interval '28 hours')`,[c.id,hoa]);
  const ready = await request(url);
  assert.equal(ready.next,'live');
  assert.equal(ready.people,2);
  assert.equal(ready.problems.length,0);
  assert.equal(ready.workOrderPins.length,1);
  assert.equal((await request(home)).onboarding.find((r:any)=>r.community.id===c.id).next,ready.next);
  assert.equal((await request(api)).find((r:any)=>r.id===c.id).stepsDone,5);
  await client.query('update contract_services set archived_at=now() where id=$1',[service]);
  assert.deepEqual((await promote(409)).missing,['contract']);
  await client.query('update contract_services set archived_at=null where id=$1',[service]);
  statements.length=0;
  const live = await promote();
  assert.ok(statements.some(q=>/community_profiles.*for update/i.test(q)));
  assert.equal(live.liveBy,admin);
  const current = await request(url);
  assert.deepEqual(current.problems.map((p:any)=>p.target),['work_order','schedule','contract']);
  assert.deepEqual((await request(home)).attention.find((r:any)=>r.community.id===c.id).problems,current.problems);
  assert.equal((await request(api)).find((r:any)=>r.id===c.id).problemCount,3);
  await request(url+'/stage','PUT',{stage:'paused'});
  await client.query('update users set is_active=false where id=$1',[hoa]);
  assert.deepEqual((await request(url)).problems,[]);
  assert.equal((await promote()).liveAt,live.liveAt);
});
it('reruns migration on existing data without resetting stages; only unanimous PM companies are backfilled',async () => {
  const migration = readFileSync(new URL('../../../lib/db/migrations/0034_staff_profiles.sql',import.meta.url),'utf8');
  const mgmt = await insert(`insert into companies(name,normalized_name,kind) values('Management',$1,'management_company')`,[randomUUID()]);
  const a = await insert('insert into communities(name) values ($1)',[randomUUID()]);
  const b = await insert('insert into communities(name) values ($1)',[randomUUID()]);
  const pm = await user('property_manager',null,mgmt);
  await client.query('insert into community_members(community_id,user_id) values($1,$3),($2,$3),($2,$4)',[a,b,pm,await user('property_manager')]);
  assert.equal((await request(api+'/'+a)).stage,'live');
  const setup = await request(api,'POST',{...details,name:randomUUID()},admin,201);
  await client.query(migration);
  await client.query(migration);
  assert.equal((await request(api+'/'+a)).managementCompanyId,mgmt);
  assert.equal((await request(api+'/'+b)).managementCompanyId,null);
  assert.equal((await request(api+'/'+setup.id)).stage,'setup');
  await request(api+'/'+setup.id,'PATCH',{managementCompanyId:mgmt});
  const managed = await request(api+'/'+setup.id);
  assert.equal(managed.selfManaged,false);
  assert.equal(managed.managementCompany,'Management');
  assert.equal(managed.people,0);
  assert.ok(!(await request('/api/communities','GET',undefined,pm)).some((r:any)=>r.id===setup.id));
  await request(api+'/'+setup.id,'PATCH',{name:details.name},admin,409);
  await request(api+'/'+setup.id,'PATCH',{selfManaged:true});
  assert.equal((await request(api+'/'+setup.id)).managementCompanyId,null);
  assert.equal((await client.query('select 1 from communities c left join community_profiles p on p.community_id=c.id where p.community_id is null')).rowCount,0);
});
it('shows a disputed staff approval on all three reads only while its item is unfinished',async () => {
  const id = await insert('insert into communities(name) values ($1)',[randomUUID()]);
  await client.query(`insert into community_profiles(community_id,stage,live_at) values ($1,'live',now())`,[id]);
  const hoa = await user('hoa_admin',id);
  const work = await insert(`insert into hub_items(number,community_id,type,category,title,created_side,created_by,status,contractor_company_id)
    values (-1023,$1,'extra_work','tree','Prune','hoa',$2,'approved',$3)`,[id,hoa,company]);
  await client.query(`insert into hub_overrides(item_id,staff_user_id,action,price_round,authorized_by_user_id,authorized_via,authorized_at,reason,state)
    values ($1,$2,'approve',1,$3,'phone',now(),'Fixture','disputed')`,[work,admin,hoa]);
  const dispute = {id:work,target:'work_order',color:'red',text:'Staff approval disputed on #-1023'};
  for (const finished of [false,true]) {
    if (finished) await client.query(`update hub_items set status='completed' where id=$1`,[work]);
    const detail = await request(api+'/'+id);
    const attention = (await request(home)).attention.find((r:any)=>r.community.id===id);
    const row = (await request(api)).find((r:any)=>r.id===id);
    assert.deepEqual(detail.problems,finished?[]:[dispute]);
    assert.deepEqual(attention?.problems,finished?undefined:[dispute]);
    assert.equal(row.problemCount,finished?0:1);
    assert.equal(row.worstColor,finished?null:'red');
  }
});
it('same home and list query counts with exactly 3 and 30 communities',async () => {
  const prefix = randomUUID();
  await client.query(`create temp view communities as select * from public.communities where name like '${prefix}%'`);
  async function measure(n:number) {
    await client.query(`insert into public.communities(name) select $1 || i::text from generate_series(1,$2::int) i`,[prefix,n]);
    const counts = [];
    for (const path of [api,home]) {
      statements.length=0;
      const result = await request(path);
      assert.equal(path===api?result.length:result.counts.live,n===3?3:30);
      counts.push(statements.length);
    }
    return counts;
  }
  const small = await measure(3);
  assert.ok(small.every(n=>n>1));
  assert.deepEqual(await measure(27),small);
  console.log('Staff list/home query counts including user lookup:', small);
});
