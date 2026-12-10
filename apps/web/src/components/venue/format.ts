import { DISPLAY_TIME_ZONE, type VenueType } from '@sjbit/shared';

export const VENUE_TYPE_LABEL: Record<VenueType, string> = {
  AUDITORIUM: 'Auditorium',
  SEMINAR_HALL: 'Seminar hall',
  SPORTS_HALL: 'Sports hall',
  MEETING_ROOM: 'Meeting room',
  LAB: 'Lab',
  OUTDOOR: 'Outdoor',
  OTHER: 'Other',
};

/** Money is integer paise everywhere; this is display only. */
export function formatPaise(paise: number): string {
  const rupees = Math.trunc(paise / 100);
  const rest = Math.abs(paise % 100);
  const whole = rupees.toLocaleString('en-IN');
  return rest === 0 ? `₹${whole}` : `₹${whole}.${String(rest).padStart(2, '0')}`;
}

/** 90 -> "1 h 30 min", 45 -> "45 min", 120 -> "2 h". */
export function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Wall-clock "HH:MM" or "HH:MM:SS" as stored (Asia/Kolkata) -> "9:30 am". */
export function formatWallClock(value: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return value;
  const hour = Number(match[1]);
  const suffix = hour >= 12 ? 'pm' : 'am';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12}:${match[2]} ${suffix}`;
}

/** UTC instant -> "Sat, 12 Dec, 9:30 am" in Asia/Kolkata. */
export function formatInstantIst(iso: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: DISPLAY_TIME_ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}
