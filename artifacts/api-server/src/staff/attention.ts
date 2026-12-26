import { dayNumber, todayInDenver } from '../scheduleDates';
import { isFinished, type ItemState } from '../synchub/flow';
import type { Agreement } from './onboarding';

export type Work = ItemState & {
  id: string; number: number; safety: boolean; disputed: boolean;
  routedAt: Date | null; createdAt: Date; acknowledgedAt: Date | null;
};
type Problem = { color: 'red' | 'amber' | 'blue'; text: string; target: 'support' | 'work_order' | 'schedule' | 'contract' | 'people'; id: string };
const daysText = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
export function attention(f: {
  id: string; stage: string; organizationId: string | null; liveAt: Date | null;
  support?: number; lastActiveAt: Date | null; work: Work[]; overdue: number; contracts: Agreement[];
}, now: Date) {
  const problems: Problem[] = [];
  if (f.stage !== 'live' || f.organizationId != null) return problems;
  for (const item of f.work) {
    if (isFinished(item)) continue;
    const age = (+now - +(item.routedAt ?? item.createdAt)) / 86400000;
    if (item.safety && !item.acknowledgedAt && age > 1) problems.push({ color: 'red', target: 'work_order',
      id: item.id, text: `Safety work order not acknowledged, ${daysText(Math.floor(age))}` });
    if (item.disputed) problems.push({ color: 'red', target: 'work_order', id: item.id,
      text: `Staff approval disputed on #${item.number}` });
  }
  if (f.overdue) problems.push({ color: 'red', target: 'schedule', id: f.id,
    text: `${f.overdue} contract service${f.overdue === 1 ? '' : 's'} overdue` });
  const active = f.contracts.filter(c => c.active);
  const today = dayNumber(todayInDenver(now));
  for (const c of active) {
    const days = dayNumber(c.endDate) - today;
    if (days < 0 || days > 60 || active.some(other => other.title.trim().toLowerCase() === c.title.trim().toLowerCase()
      && other.startDate > c.startDate && other.endDate > c.endDate)) continue;
    problems.push({ color: 'amber', target: 'contract', id: c.id,
      text: `${c.title} contract ends in ${daysText(days)}` });
  }
  const since = Math.max(f.liveAt?.getTime() ?? 0, f.lastActiveAt?.getTime() ?? 0);
  const days = Math.floor((+now - since) / 86400000);
  if (since && days >= 30) problems.push({ color: 'amber', target: 'people', id: f.id,
    text: `Nobody has been active for ${days} days` });
  if (f.support) problems.push({color:'blue',target:'support',id:f.id,text:f.support+' support request'+(f.support===1?'':'s')});
  return problems;
}
