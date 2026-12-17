import type { ScheduleService, ScheduleWindow, WindowState } from './api';

export interface PendingScheduleMarkPhoto {
  localUri: string;
  key: string;
  uploadURL?: string;
}

export interface PendingScheduleMarkLike {
  id: string;
  userId: string;
  communityId: string;
  windowId: string;
  serviceName: string;
  completedOn: string;
  note: string;
  photos: PendingScheduleMarkPhoto[];
  state: 'queued' | 'sending' | 'failed' | 'conflict';
  message?: string;
  createdAt: string;
}

export interface ScheduleRowItem {
  service: ScheduleService;
  window: ScheduleWindow;
  effectiveState: WindowState;
  pendingMark?: PendingScheduleMarkLike;
  isLate: boolean;
  isHoaGraceEnded: boolean;
}

export interface GroupedSchedule {
  need: {
    late: ScheduleRowItem[];
    open: ScheduleRowItem[];
  };
  up: {
    inSeason: ScheduleRowItem[];
    upcoming: ScheduleRowItem[];
  };
  done: ScheduleRowItem[];
  summary: {
    countedTotal: number;
    doneCount: number;
    openCount: number;
    lateCount: number;
  };
}

export interface StatusLine {
  accent?: string;
  accentTone?: 'red' | 'amber' | 'teal';
  text: string;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const CATEGORY_LABELS: Record<string, string> = {
  landscape: 'Landscape',
  irrigation: 'Irrigation',
  tree: 'Tree',
  snow: 'Snow',
};

export function getCategoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? (category ? category.charAt(0).toUpperCase() + category.slice(1) : 'Service');
}

export function isHoaRole(role: string | undefined | null): boolean {
  return role === 'hoa_admin' || role === 'hoa_member';
}

export function canSeeScheduleSwitch(role: string | undefined | null): boolean {
  return role === 'contractor_manager' || role === 'admin';
}

/** Parse YYYY-MM-DD into a UTC midnight epoch timestamp (avoids local timezone / DST drift). */
export function parseYmdUtc(ymd: string): number {
  const parts = ymd.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  return Date.UTC(y, m, d);
}

/** Exact whole-day difference: toYmd - fromYmd. */
export function diffDays(fromYmd: string, toYmd: string): number {
  return Math.round((parseYmdUtc(toYmd) - parseYmdUtc(fromYmd)) / 86_400_000);
}

/** Add delta days to YYYY-MM-DD and return YYYY-MM-DD. */
export function addDays(ymd: string, delta: number): string {
  const dt = new Date(parseYmdUtc(ymd) + delta * 86_400_000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Format YYYY-MM-DD as "Nov 30". */
export function formatShortDate(ymd: string): string {
  const parts = ymd.split('-');
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  const mon = MONTHS_SHORT[m] ?? '';
  return `${mon} ${d}`;
}

/** Format YYYY-MM-DD as "Nov 1, 2026". */
export function formatLongDate(ymd: string): string {
  const parts = ymd.split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  const mon = MONTHS_SHORT[m] ?? '';
  return `${mon} ${d}, ${y}`;
}

/** Format YYYY-MM-DD as "Tue, Dec 15". */
export function formatWeekdayShortDate(ymd: string): string {
  const dt = new Date(parseYmdUtc(ymd));
  const dow = DAYS_SHORT[dt.getUTCDay()] ?? '';
  return `${dow}, ${formatShortDate(ymd)}`;
}

/** Format YYYY-MM-DD into { month: "MAR", day: "1" } for upcoming date tiles. */
export function formatDateTileParts(ymd: string): { month: string; day: string } {
  const parts = ymd.split('-');
  const m = Number(parts[1]) - 1;
  const d = Number(parts[2]);
  return {
    month: (MONTHS_SHORT[m] ?? '').toUpperCase(),
    day: String(d),
  };
}

/** Format start..end range as "Nov 1 – Nov 30". */
export function formatShortRange(startYmd: string, endYmd: string): string {
  return `${formatShortDate(startYmd)} – ${formatShortDate(endYmd)}`;
}

/** Format contract range as "Nov 1, 2026 – Oct 31, 2027". */
export function formatLongRange(startYmd: string, endYmd: string): string {
  return `${formatLongDate(startYmd)} – ${formatLongDate(endYmd)}`;
}

/**
 * Valid dates for the "Earlier" date picker: up to `maxDays` back from `today`,
 * never before `windowStart` and never after `today`.
 */
export function getPickableDates(today: string, windowStart: string, maxDays = 30): string[] {
  const dates: string[] = [];
  for (let i = 0; i < maxDays; i++) {
    const d = addDays(today, -i);
    if (d < windowStart) break;
    dates.push(d);
  }
  return dates;
}

/**
 * Group contract services' windows into Needs doing / Coming up / Done lists
 * and compute summary counts, merging active pending marks (queued/sending).
 */
export function groupForList(
  services: ScheduleService[],
  today: string,
  role: string | undefined | null,
  pending: PendingScheduleMarkLike[] = [],
): GroupedSchedule {
  const hoa = isHoaRole(role);
  const pendingByWindow = new Map<string, PendingScheduleMarkLike>();
  for (const mark of pending) {
    // Keep the most recent entry per windowId if multiple exist
    pendingByWindow.set(mark.windowId, mark);
  }

  const late: ScheduleRowItem[] = [];
  const open: ScheduleRowItem[] = [];
  const inSeason: ScheduleRowItem[] = [];
  const upcoming: ScheduleRowItem[] = [];
  const done: ScheduleRowItem[] = [];

  let countedTotal = 0;
  let doneCount = 0;
  let openCount = 0;
  let lateCount = 0;

  for (const service of services) {
    const isCounted = service.kind === 'counted';

    for (const win of service.windows) {
      if (isCounted) {
        countedTotal += 1;
      }

      const pendingMark = pendingByWindow.get(win.id);
      const isPendingDone =
        !!pendingMark && (pendingMark.state === 'queued' || pendingMark.state === 'sending');

      if (win.state === 'past' && !isPendingDone) {
        continue;
      }

      const effectiveState: WindowState = isPendingDone ? 'done' : win.state;

      if (effectiveState === 'done') {
        if (isCounted) doneCount += 1;
        done.push({
          service,
          window: win,
          effectiveState: 'done',
          pendingMark,
          isLate: false,
          isHoaGraceEnded: false,
        });
        continue;
      }

      if (effectiveState === 'overdue') {
        const daysPast = diffDays(win.endDate, today);
        if (hoa && daysPast < 7) {
          // HOA 7-day grace period: listed under Now (open) in grey, not Past its window
          if (isCounted) openCount += 1;
          open.push({
            service,
            window: win,
            effectiveState: 'overdue',
            pendingMark,
            isLate: false,
            isHoaGraceEnded: true,
          });
        } else {
          if (isCounted) lateCount += 1;
          late.push({
            service,
            window: win,
            effectiveState: 'overdue',
            pendingMark,
            isLate: true,
            isHoaGraceEnded: false,
          });
        }
        continue;
      }

      if (effectiveState === 'open') {
        if (isCounted) openCount += 1;
        open.push({
          service,
          window: win,
          effectiveState: 'open',
          pendingMark,
          isLate: false,
          isHoaGraceEnded: false,
        });
        continue;
      }

      if (effectiveState === 'in_season') {
        inSeason.push({
          service,
          window: win,
          effectiveState: 'in_season',
          pendingMark,
          isLate: false,
          isHoaGraceEnded: false,
        });
        continue;
      }

      if (effectiveState === 'upcoming') {
        upcoming.push({
          service,
          window: win,
          effectiveState: 'upcoming',
          pendingMark,
          isLate: false,
          isHoaGraceEnded: false,
        });
      }
    }
  }

  // Sort deterministically
  late.sort((a, b) => a.window.endDate.localeCompare(b.window.endDate) || a.service.name.localeCompare(b.service.name));
  open.sort((a, b) => a.window.endDate.localeCompare(b.window.endDate) || a.service.name.localeCompare(b.service.name));
  upcoming.sort((a, b) => a.window.startDate.localeCompare(b.window.startDate) || a.service.name.localeCompare(b.service.name));
  inSeason.sort((a, b) => a.service.name.localeCompare(b.service.name));
  done.sort((a, b) => {
    const dateA = a.pendingMark?.completedOn ?? a.window.completion?.completedOn ?? '';
    const dateB = b.pendingMark?.completedOn ?? b.window.completion?.completedOn ?? '';
    return dateB.localeCompare(dateA) || a.service.name.localeCompare(b.service.name);
  });

  return {
    need: { late, open },
    up: { inSeason, upcoming },
    done,
    summary: {
      countedTotal,
      doneCount,
      openCount,
      lateCount,
    },
  };
}

/**
 * Format the status line shown under the service name on a ServiceRow.
 */
export function getRowStatusLine(
  item: ScheduleRowItem,
  today: string,
  role: string | undefined | null,
  currentUserName?: string,
): StatusLine {
  const { window: win, service, effectiveState, pendingMark, isHoaGraceEnded } = item;
  const hoa = isHoaRole(role);

  if (effectiveState === 'done') {
    if (pendingMark && (pendingMark.state === 'queued' || pendingMark.state === 'sending')) {
      const by = currentUserName ? ` · ${currentUserName}` : '';
      return { text: `Saved ${formatShortDate(pendingMark.completedOn)}${by}` };
    }
    if (win.completion) {
      return {
        text: `Done ${formatShortDate(win.completion.completedOn)} · ${win.completion.completedBy.name}`,
      };
    }
    return { text: 'Done' };
  }

  if (effectiveState === 'overdue') {
    if (hoa) {
      if (isHoaGraceEnded) {
        return { text: `Window ended ${formatShortDate(win.endDate)}` };
      }
      return {
        accent: 'Past its window',
        accentTone: 'amber',
        text: ` · ended ${formatShortDate(win.endDate)}`,
      };
    }
    const daysLate = Math.max(1, diffDays(win.endDate, today));
    return {
      accent: `${daysLate} ${daysLate === 1 ? 'day' : 'days'} late`,
      accentTone: 'red',
      text: ` · ended ${formatShortDate(win.endDate)}`,
    };
  }

  if (effectiveState === 'open') {
    const daysLeft = diffDays(today, win.endDate);
    if (daysLeft > 60) {
      return {
        accent: 'Open',
        accentTone: 'teal',
        text: ` · until ${formatShortDate(win.endDate)}`,
      };
    }
    const leftLabel =
      daysLeft <= 0
        ? 'Ends today'
        : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`;
    return {
      accent: leftLabel,
      accentTone: 'teal',
      text: ` · until ${formatShortDate(win.endDate)}`,
    };
  }

  if (effectiveState === 'upcoming') {
    return {
      text: `${getCategoryLabel(service.category)} · until ${formatShortDate(win.endDate)}`,
    };
  }

  if (effectiveState === 'in_season') {
    return {
      text: `${formatShortDate(win.startDate)} – ${formatShortDate(win.endDate)}`,
    };
  }

  return { text: formatShortRange(win.startDate, win.endDate) };
}

/** Label for repeating / on-request / as-needed tag on in-season rows. */
export function getInSeasonKindTag(kind: string): string {
  if (kind === 'repeating') return 'Repeating';
  if (kind === 'on_request') return 'On request';
  if (kind === 'as_needed') return 'As needed';
  return 'In season';
}
