import {
  canSeeScheduleSwitch,
  diffDays,
  formatShortDate,
  getPickableDates,
  getRowStatusLine,
  groupForList,
  type PendingScheduleMarkLike,
} from '@/lib/schedule/model';
import type { ScheduleService } from '@/lib/schedule/api';

const SAMPLE_SERVICES: ScheduleService[] = [
  {
    id: 's1',
    name: 'Clean-ups',
    description: 'Fall clean-up',
    category: 'landscape',
    kind: 'counted',
    includedText: 'Leaf removal',
    cadenceText: null,
    photoRequired: false,
    windows: [
      {
        id: 'w1',
        seq: 1,
        startDate: '2026-11-01',
        endDate: '2026-11-30',
        state: 'overdue',
        completion: null,
      },
      {
        id: 'w2',
        seq: 2,
        startDate: '2026-12-01',
        endDate: '2026-12-10',
        state: 'overdue', // 5 days past on 2026-12-15 -> HOA grace period
        completion: null,
      },
      {
        id: 'w3',
        seq: 3,
        startDate: '2026-11-15',
        endDate: '2026-12-31',
        state: 'open',
        completion: null,
      },
    ],
  },
  {
    id: 's2',
    name: 'Backflow testing',
    description: null,
    category: 'irrigation',
    kind: 'counted',
    includedText: 'Annual test',
    cadenceText: null,
    photoRequired: true,
    windows: [
      {
        id: 'w4',
        seq: 1,
        startDate: '2026-11-01',
        endDate: '2027-10-31',
        state: 'open', // > 60 days left
        completion: null,
      },
    ],
  },
  {
    id: 's3',
    name: 'Spring aeration',
    description: null,
    category: 'landscape',
    kind: 'counted',
    includedText: null,
    cadenceText: null,
    photoRequired: false,
    windows: [
      {
        id: 'w5',
        seq: 1,
        startDate: '2027-03-01',
        endDate: '2027-05-15',
        state: 'upcoming',
        completion: null,
      },
      {
        id: 'w6',
        seq: 2,
        startDate: '2026-09-01',
        endDate: '2026-09-30',
        state: 'past',
        completion: null,
      },
    ],
  },
  {
    id: 's4',
    name: 'Weekly turf service',
    description: null,
    category: 'landscape',
    kind: 'repeating',
    includedText: 'Mow weekly',
    cadenceText: null,
    photoRequired: false,
    windows: [
      {
        id: 'w7',
        seq: 1,
        startDate: '2026-05-01',
        endDate: '2026-09-30',
        state: 'in_season',
        completion: null,
      },
    ],
  },
];

describe('schedule model', () => {
  const today = '2026-12-15';

  it('restricts Tasks | Schedule switch to contractor_manager and admin only', () => {
    expect(canSeeScheduleSwitch('contractor_manager')).toBe(true);
    expect(canSeeScheduleSwitch('admin')).toBe(true);
    expect(canSeeScheduleSwitch('contractor')).toBe(false);
    expect(canSeeScheduleSwitch('property_manager')).toBe(false);
    expect(canSeeScheduleSwitch('hoa_admin')).toBe(false);
    expect(canSeeScheduleSwitch('hoa_member')).toBe(false);
    expect(canSeeScheduleSwitch('map_creator')).toBe(false);
    expect(canSeeScheduleSwitch(undefined)).toBe(false);
  });

  it('groups windows for Account Manager with overdue from day 1 and excludes past', () => {
    const grouped = groupForList(SAMPLE_SERVICES, today, 'contractor_manager', []);

    expect(grouped.need.late.map(r => r.window.id)).toEqual(['w1', 'w2']);
    expect(grouped.need.open.map(r => r.window.id)).toEqual(['w3', 'w4']);
    expect(grouped.up.inSeason.map(r => r.window.id)).toEqual(['w7']);
    expect(grouped.up.upcoming.map(r => r.window.id)).toEqual(['w5']);
    expect(grouped.done).toHaveLength(0);

    // Past window w6 is excluded from all lists
    const allIds = [
      ...grouped.need.late,
      ...grouped.need.open,
      ...grouped.up.inSeason,
      ...grouped.up.upcoming,
      ...grouped.done,
    ].map(r => r.window.id);
    expect(allIds).not.toContain('w6');

    expect(grouped.summary).toEqual({
      countedTotal: 6,
      doneCount: 0,
      openCount: 2,
      lateCount: 2,
    });

    const w1Line = getRowStatusLine(grouped.need.late[0], today, 'contractor_manager');
    expect(w1Line).toEqual({
      accent: '15 days late',
      accentTone: 'red',
      text: ' · ended Nov 30',
    });

    const w3Line = getRowStatusLine(grouped.need.open[0], today, 'contractor_manager');
    expect(w3Line).toEqual({
      accent: '16 days left',
      accentTone: 'teal',
      text: ' · until Dec 31',
    });

    const w4Line = getRowStatusLine(grouped.need.open[1], today, 'contractor_manager');
    expect(w4Line).toEqual({
      accent: 'Open',
      accentTone: 'teal',
      text: ' · until Oct 31',
    });
  });

  it('applies 7-day grace period for HOA Admin and Board Member', () => {
    for (const hoaRole of ['hoa_admin', 'hoa_member'] as const) {
      const grouped = groupForList(SAMPLE_SERVICES, today, hoaRole, []);

      // w1 ended Nov 30 (15 days ago -> >= 7 days -> Past its window in amber)
      expect(grouped.need.late.map(r => r.window.id)).toEqual(['w1']);
      // w2 ended Dec 10 (5 days ago -> < 7 days -> Now in grey)
      expect(grouped.need.open.map(r => r.window.id)).toEqual(['w2', 'w3', 'w4']);

      expect(grouped.summary.lateCount).toBe(1);
      expect(grouped.summary.openCount).toBe(3);

      const pastLine = getRowStatusLine(grouped.need.late[0], today, hoaRole);
      expect(pastLine).toEqual({
        accent: 'Past its window',
        accentTone: 'amber',
        text: ' · ended Nov 30',
      });

      const graceLine = getRowStatusLine(grouped.need.open[0], today, hoaRole);
      expect(graceLine).toEqual({
        text: 'Window ended Dec 10',
      });
    }
  });

  it('merges queued pending marks into Done and updates summary counts', () => {
    const pending: PendingScheduleMarkLike[] = [
      {
        id: 'm1',
        userId: 'u1',
        communityId: 'c1',
        windowId: 'w1',
        serviceName: 'Clean-ups',
        completedOn: '2026-12-15',
        note: 'Done offline',
        photos: [{ localUri: 'file:///photo.jpg', key: 'k1' }],
        state: 'queued',
        createdAt: '2026-12-15T10:00:00Z',
      },
    ];

    const grouped = groupForList(SAMPLE_SERVICES, today, 'contractor_manager', pending);

    expect(grouped.need.late.map(r => r.window.id)).toEqual(['w2']);
    expect(grouped.done.map(r => r.window.id)).toEqual(['w1']);
    expect(grouped.summary.doneCount).toBe(1);
    expect(grouped.summary.lateCount).toBe(1);

    const doneLine = getRowStatusLine(grouped.done[0], today, 'contractor_manager', 'Alex');
    expect(doneLine.text).toBe('Saved Dec 15 · Alex');
  });

  it('computes pickable dates bounded by windowStart and today', () => {
    expect(diffDays('2026-11-30', '2026-12-15')).toBe(15);
    expect(formatShortDate('2026-12-15')).toBe('Dec 15');

    const dates = getPickableDates('2026-12-15', '2026-12-12', 30);
    expect(dates).toEqual(['2026-12-15', '2026-12-14', '2026-12-13', '2026-12-12']);
  });
});
