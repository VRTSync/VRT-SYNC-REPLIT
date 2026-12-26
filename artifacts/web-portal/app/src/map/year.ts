import type { Work as Job } from "./data";
import { date } from "./state";
import type { ScheduleContract } from "../schedule/api";
export const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
export function calendar(now = new Date()) {
  const [year, month] = date(now).split("-").map(Number);
  return { year, month, first: month <= 2 ? year - 1 : year };
}
export function jobs(year: number, done: Job[], contracts: ScheduleContract[]) {
  const records: { id: string; name: string; category: string; day: string; job?: Job; covers?: string[] }[] =
    [];
  for (const job of done)
    if (job.finishedOn)
      records.push({ id: job.id, day: job.finishedOn, name: job.title, category: job.category, job });
  for (const c of contracts)
    for (const s of c.services)
      for (const w of s.windows)
        if (w.completion)
          records.push({
            id: w.completion.id,
            day: w.completion.completedOn,
            name: s.name,
            category: s.category,
            covers: s.covers,
          });
  return records
    .filter((r) => r.day.startsWith(year + "-"))
    .map((r) => ({ ...r, month: Number(r.day.slice(5, 7)) - 1 }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

// The community schedule is a point-in-time read. Include seasonal contracts
// from earlier months without using the staff-only contracts endpoint.
export async function yearSchedules(
  year: number,
  throughMonth: number,
  read: (day: string) => Promise<ScheduleContract[]>,
) {
  const dates = Array.from(
    { length: throughMonth },
    (_, i) => `${year}-${String(i + 1).padStart(2, "0")}-01`,
  );
  const snapshots: ScheduleContract[][] = [];
  let cursor = 0;
  async function worker() {
    while (cursor < dates.length) {
      const index = cursor++;
      snapshots[index] = await read(dates[index]);
    }
  }
  await Promise.all(Array.from({ length: 3 }, worker));
  return [...new Map(snapshots.flat().map((c) => [c.id, c])).values()];
}
