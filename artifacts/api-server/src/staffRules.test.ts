import { it } from 'node:test';
import assert from 'node:assert/strict';
import { onboarding, required, type Facts, type Person } from './staff/onboarding';
import { attention, type Work } from './staff/attention';

const now = new Date('2026-12-25T18:00Z');
const ago = (days: number) => new Date(+now - days * 86400000);
const blank: Facts = { name: '', address: null, city: null, managementCompanyId: null, selfManaged: false,
  layersNotNeeded: [], mapped: {}, missingDetails: 0, people: [], contracts: [], files: 0, changes: [ago(12)] };
const admin: Person = { role: 'hoa_admin', id: 'a', isActive: true, member: false, hoa: true,
  contractor: false, addedAt: ago(20), lastActiveAt: ago(21) };
const pm = { ...admin, id: 'p', member: true, hoa: false, role: 'property_manager', lastActiveAt: ago(10) };
const manager = { ...pm, id: 'm', contractor: true, role: 'contractor_manager' };
const deal = { id: 'c', title: 'Landscape', active: true, contractor: true, hasPdf: false, services: 1,
  startDate: '2026-02-01', endDate: '2027-02-01' };
const full = { ...blank, name: 'A', address: 'B', city: 'C', managementCompanyId: 'co', files: 1,
  people: [admin,pm,manager], contracts: [deal], mapped: { community: 1, trees: 2, snow: 1, irrigation: 1 }, missingDetails: 3 };
const check = (f: Partial<Facts>) => onboarding({ ...full, ...f }, now);
it('empty, partial and complete steps, ordered reasons and change thresholds', () => {
  const empty = check(blank);
  assert.deepEqual(empty.missing, required);
  assert.equal(empty.why, 'Address or management company is missing. Nothing has changed in 12 days.');
  for (const step of Object.values(empty.steps)) assert.equal(step.state,'none');
  const partial = check({ city: '', mapped: { trees: 1 }, people: [admin,{ ...manager,role:'contractor' }],
    contracts: [{...deal, services:0}], files:0 });
  for (const k of [...required, 'first_sign_in'] as const) assert.equal(partial.steps[k].state, 'started');
  assert.equal(check({ changes: [ago(10)] }).stalled,true);
  const ready = check({ changes:[ago(12),ago(9)] });
  assert.equal(ready.next,'live');
  assert.equal(ready.why,'Ready to go live.');
  for (const step of Object.values(ready.steps)) assert.equal(step.state,'done');
});
it('requires one actual layer, accepts exemptions and ignores missing details and PDF', () => {
  const layersNotNeeded = ['snow','trees','community','irrigation'];
  assert.match(check({ mapped:{},layersNotNeeded }).why,/Nothing is mapped/);
  assert.equal(check({ mapped:{ trees:1 },layersNotNeeded,files:0 }).next,'live');
  assert.match(check({ mapped:{ trees:1 } }).why,/Landscape, Irrigation, Snow still to map/);
});
it('active roster, same contract, dated services and self management', () => {
  assert.match(check({people:[], contracts:[]}).why,/No contractor yet/);
  for (const m of [{...manager,member:false},{...manager,isActive:false},{...manager,contractor:false}]) {
    assert.match(check({people:[m]}).why,/No Account Manager/);
  }
  assert.match(check({contracts:[{...deal,active:false}]}).why,/No contract/);
  assert.match(check({contracts:[{...deal,services:0},{...deal,contractor:false}]}).why,/no services/);
  assert.match(check({people:[manager,pm,{...admin,isActive:false}]}).why,/No HOA Admin/);
  assert.match(check({people:[manager,admin]}).why,/No Property Manager/);
  assert.equal(check({people:[manager,admin],selfManaged:true,managementCompanyId:null}).next,'live');
});
const item: Work = { type:'service_request',status:'submitted',id:'w',number:1022,createdAt:ago(3),routedAt:ago(1.1),
  acknowledgedAt:null,disputed:true,safety:true };
const live = { id:'a', stage:'live',organizationId:null,work:[item],overdue:2,contracts:[deal],liveAt:ago(50),lastActiveAt:ago(34) };
const problems = (f: Partial<Parameters<typeof attention>[0]>) => attention({...live,...f},now);
it('red then amber, live HOA only', () => {
  assert.deepEqual(problems({}).map(p => p.text), ['Safety work order not acknowledged, 1 day','Staff approval disputed on #1022',
    '2 contract services overdue','Landscape contract ends in 38 days','Nobody has been active for 34 days']);
  for (const stage of ['setup','paused']) assert.deepEqual(problems({stage}),[]);
  assert.deepEqual(problems({organizationId:'org'}),[]);
});
it('acknowledgement, routing reset, closed disputes, renewal, and activity grace', () => {
  const quiet = {overdue:0, liveAt:ago(29), contracts:[deal,{...deal,startDate:'2027-02-02',endDate:'2028-01-01'}]};
  for (const w of [{...item,status:'completed' as const},{...item,disputed:false,routedAt:ago(1)},
    {...item,disputed:false,safety:false},{...item,disputed:false,acknowledgedAt:now}]) {
    assert.deepEqual(problems({...quiet,work:[w]}),[]);
  }
  assert.equal(problems({...quiet, work:[], liveAt:ago(30)}).length,1);
  assert.equal(problems({...quiet, work:[],liveAt:ago(50),lastActiveAt:ago(29)}).length,0);
  assert.equal(problems({...quiet, work:[],contracts:[{...deal,endDate:'2027-02-23'}]}).length,1);
});
