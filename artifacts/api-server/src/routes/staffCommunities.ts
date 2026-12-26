import type { Express, Request, Response } from 'express';
import { ZodError } from 'zod/v4';
import { requireAuth } from '../auth';
import * as policy from '../policy';
import { GetStaffCommunityPeopleParams, GetStaffCommunityPeopleResponse } from '@workspace/api-zod';
import { home, readStaff, staffPeople } from '../staff/read';
import { editCommunity, setStage, StaffError, startCommunity } from '../staff/write';
import { route } from './handler';

function staff(fn: (req: Request, res: Response) => Promise<unknown>) {
  return route(async (req, res) => {
    policy.assertCan(policy.canRunCustomers(req.currentUser!), 'Staff access required');
    try { await fn(req, res); }
    catch (err) {
      if (err instanceof StaffError) return void res.status(err.status).json({ error: err.message, missing: err.missing });
      if (err instanceof ZodError) return void res.status(400).json({ error: 'Invalid input', details: err.flatten() });
      throw err;
    }
  });
}
export function registerStaffCommunityRoutes(app: Express) {
  app.get('/api/staff/home', requireAuth, staff(async (req,res) => res.json(home(await readStaff(policy.actorFrom(req))))));
  app.get('/api/staff/communities', requireAuth, staff(async (req,res) => {
    res.json((await readStaff(policy.actorFrom(req))).map(d => d.row));
  }));
  app.get('/api/staff/communities/:id', requireAuth, staff(async (req,res) => {
    const [result] = await readStaff(policy.actorFrom(req), req.params.id as string);
    if (!result) throw new StaffError(404, 'Community not found');
    res.json(result.detail);
  }));
  app.get('/api/staff/communities/:id/people', requireAuth, staff(async (req,res) => {
    const { id } = GetStaffCommunityPeopleParams.parse(req.params);
    const people = await staffPeople(id);
    if (!people) throw new StaffError(404, 'Community not found');
    res.json(GetStaffCommunityPeopleResponse.parse(people));
  }));
  app.post('/api/staff/communities', requireAuth, staff(async (req,res) => res.status(201).json(await startCommunity(req.body))));
  app.patch('/api/staff/communities/:id', requireAuth, staff(async (req,res) => res.json(await editCommunity(req.params.id as string, req.body))));
  app.put('/api/staff/communities/:id/stage', requireAuth, staff(async (req,res) => {
    res.json(await setStage(policy.actorFrom(req), req.params.id as string, req.body));
  }));
}
