import { DISPLAY_TIME_ZONE, type AvailabilityResponse, type BusyBlock } from '@sjbit/shared';

const IST_OFFSET_MS = 330 * 60_000;
const HALF_HOUR_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

export type SlotState = 'free' | 'held' | 'booked' | 'blackout';

export interface DaySlotRow {
  index: number;
  label: string; // e.g. "09:00 – 09:30"
  shortStart: string; // e.g. "09:00"
  start: string; // UTC ISO
  end: string; // UTC ISO
  state: SlotState;
}

export interface WeekDayCell {
  dateIst: string;
  weekdayLabel: string;
  dayNumber: string;
  freeCount: number;
  busyCount: number;
}

export interface MonthDayCell {
  dateIst: string;
  dayNumber: number;
  inMonth: boolean;
  busyCount: number;
  blackout: boolean;
}

const clockToMin = (hhmm: string): number => {
  const [h, m] = hhmm.split(':');
  return Number(h ?? 0) * 60 + Number(m ?? 0);
};

const pad2 = (n: number) => String(n).padStart(2, '0');

export function istDayMidnightUtcMs(dateIst: string): number {
  const [y, m, d] = dateIst.split('-').map(Number);
  return Date.UTC(y || 2030, (m || 1) - 1, d || 1, 0, 0, 0, 0) - IST_OFFSET_MS;
}

export function todayDateIst(nowMs = Date.now()): string {
  const ist = new Date(nowMs + IST_OFFSET_MS);
  return `${ist.getUTCFullYear()}-${pad2(ist.getUTCMonth() + 1)}-${pad2(ist.getUTCDate())}`;
}

export function shiftDateIst(dateIst: string, deltaDays: number): string {
  const utc = istDayMidnightUtcMs(dateIst) + deltaDays * DAY_MS + IST_OFFSET_MS;
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function istWindowForDay(dateIst: string): { from: string; to: string } {
  const startMs = istDayMidnightUtcMs(dateIst);
  return {
    from: new Date(startMs).toISOString(),
    to: new Date(startMs + DAY_MS).toISOString(),
  };
}

export function formatIstClock(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: DISPLAY_TIME_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export function formatIstRangeLabel(startIso: string, endIso: string): string {
  const dateFmt = new Intl.DateTimeFormat('en-IN', {
    timeZone: DISPLAY_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  return `${dateFmt.format(new Date(startIso))} · ${formatIstClock(startIso)}–${formatIstClock(endIso)} IST`;
}

function slotStateForRange(startMs: number, endMs: number, busy: readonly BusyBlock[]): SlotState {
  let state: SlotState = 'free';
  for (const block of busy) {
    const bStart = Date.parse(block.start);
    const bEnd = Date.parse(block.end);
    if (startMs < bEnd && bStart < endMs) {
      if (block.kind === 'blackout') return 'blackout';
      if (block.kind === 'booked') state = 'booked';
      else if (block.kind === 'held' && state === 'free') state = 'held';
    }
  }
  return state;
}

/** Builds 30-minute Asia/Kolkata day rows between openTime and closeTime. */
export function buildDayHalfHourSlots(input: {
  dateIst: string;
  openTime?: string;
  closeTime?: string;
  availability?: AvailabilityResponse | null;
}): DaySlotRow[] {
  const openMin = clockToMin(input.openTime ?? '08:00');
  const closeMin = clockToMin(input.closeTime ?? '20:00');
  const dayStartMs = istDayMidnightUtcMs(input.dateIst);
  const busy = input.availability?.busy ?? [];

  const rows: DaySlotRow[] = [];
  let index = 0;
  for (let m = openMin; m + 30 <= closeMin; m += 30) {
    const startMs = dayStartMs + m * 60_000;
    const endMs = startMs + HALF_HOUR_MS;
    const sh = `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
    const em = m + 30;
    const eh = `${pad2(Math.floor(em / 60))}:${pad2(em % 60)}`;
    rows.push({
      index,
      label: `${sh} – ${eh}`,
      shortStart: sh,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      state: slotStateForRange(startMs, endMs, busy),
    });
    index += 1;
  }
  return rows;
}

export function isContiguousRangeFree(slots: readonly DaySlotRow[], fromIndex: number, toIndex: number): boolean {
  const lo = Math.min(fromIndex, toIndex);
  const hi = Math.max(fromIndex, toIndex);
  if (lo < 0 || hi >= slots.length) return false;
  for (let i = lo; i <= hi; i += 1) {
    if (slots[i]?.state !== 'free') return false;
  }
  return true;
}

export function buildWeekDaysSummary(input: {
  anchorDateIst: string;
  openTime?: string;
  closeTime?: string;
  availability?: AvailabilityResponse | null;
}): WeekDayCell[] {
  const anchorMs = istDayMidnightUtcMs(input.anchorDateIst) + IST_OFFSET_MS;
  const dow = new Date(anchorMs).getUTCDay();
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const weekStart = shiftDateIst(input.anchorDateIst, mondayOffset);

  const weekdayFmt = new Intl.DateTimeFormat('en-IN', { timeZone: DISPLAY_TIME_ZONE, weekday: 'short' });
  const cells: WeekDayCell[] = [];

  for (let i = 0; i < 7; i += 1) {
    const dateIst = shiftDateIst(weekStart, i);
    const daySlots = buildDayHalfHourSlots({
      dateIst,
      openTime: input.openTime,
      closeTime: input.closeTime,
      availability: input.availability,
    });
    const freeCount = daySlots.filter((s) => s.state === 'free').length;
    const busyCount = daySlots.length - freeCount;
    const sampleDate = new Date(istDayMidnightUtcMs(dateIst) + 12 * 3600_000);
    cells.push({
      dateIst,
      weekdayLabel: weekdayFmt.format(sampleDate),
      dayNumber: dateIst.slice(8, 10),
      freeCount,
      busyCount,
    });
  }
  return cells;
}

export function buildMonthCellsSummary(input: {
  monthYm: string; // YYYY-MM
  openTime?: string;
  closeTime?: string;
  availability?: AvailabilityResponse | null;
}): MonthDayCell[] {
  const [y, m] = input.monthYm.split('-').map(Number);
  const year = y || 2030;
  const month = m || 1;
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
  const leading = firstDow === 0 ? 6 : firstDow - 1; // Monday-first grid
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const totalCells = Math.ceil((leading + daysInMonth) / 7) * 7;

  const firstDayIst = `${year}-${pad2(month)}-01`;
  const gridStart = shiftDateIst(firstDayIst, -leading);

  const cells: MonthDayCell[] = [];
  for (let i = 0; i < totalCells; i += 1) {
    const dateIst = shiftDateIst(gridStart, i);
    const inMonth = dateIst.startsWith(`${year}-${pad2(month)}-`);
    const daySlots = buildDayHalfHourSlots({
      dateIst,
      openTime: input.openTime,
      closeTime: input.closeTime,
      availability: input.availability,
    });
    const busyCount = daySlots.filter((s) => s.state !== 'free').length;
    const blackout = daySlots.length > 0 && daySlots.every((s) => s.state === 'blackout');
    cells.push({
      dateIst,
      dayNumber: Number(dateIst.slice(8, 10)),
      inMonth,
      busyCount,
      blackout,
    });
  }
  return cells;
}
