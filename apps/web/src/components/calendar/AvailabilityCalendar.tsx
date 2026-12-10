'use client';

import { DISPLAY_TIME_ZONE, type AvailabilityResponse } from '@sjbit/shared';
import { CalendarDays, ChevronLeft, ChevronRight, Radio } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';
import {
  buildDayHalfHourSlots,
  buildMonthCellsSummary,
  buildWeekDaysSummary,
  shiftDateIst,
  todayDateIst,
} from './calendar-slots';
import { ConsoleBackdrop } from './ConsoleBackdrop';
import { SlotGrid } from './SlotGrid';

export type CalendarViewMode = 'day' | 'week' | 'month';

export interface AvailabilityCalendarProps {
  availability?: AvailabilityResponse;
  selectedDate?: string;
  onDateChange?: (dateIst: string) => void;
  selectedRange?: { start: string; end: string } | null;
  onSelectSlot?: (slot: { start: string; end: string }) => void;
  onJoinWaitlist?: (slot: { start: string; end: string }) => void;
  onLiveUpdate?: () => void;
  venueId?: string;
  openTime?: string;
  closeTime?: string;
  minMinutes?: number;
  maxMinutes?: number;
  conflictSignal?: number;
  timezone?: string;
  className?: string;
}

const WEEKDAY_HEADINGS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

const apiBase = () => {
  if (typeof window !== 'undefined') return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  return process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
};

export function AvailabilityCalendar({
  availability,
  selectedDate,
  onDateChange,
  selectedRange,
  onSelectSlot,
  onJoinWaitlist,
  onLiveUpdate,
  venueId,
  openTime = '08:00',
  closeTime = '20:00',
  minMinutes = 30,
  maxMinutes = 480,
  conflictSignal = 0,
  timezone = DISPLAY_TIME_ZONE,
  className,
}: AvailabilityCalendarProps) {
  const [internalDate, setInternalDate] = useState<string>(() => selectedDate ?? todayDateIst());
  const activeDate = selectedDate ?? internalDate;

  const [view, setView] = useState<CalendarViewMode>('day');
  const [sseConnected, setSseConnected] = useState(false);

  const setDate = (next: string) => {
    setInternalDate(next);
    onDateChange?.(next);
  };

  // Subscribe to live slot updates via SSE when mounted for a specific venue.
  useEffect(() => {
    if (!venueId || typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(`${apiBase().replace(/\/$/, '')}/api/v1/events`, { withCredentials: true });
      source.onopen = () => setSseConnected(true);
      source.addEventListener('slot', (ev) => {
        try {
          const payload = JSON.parse((ev as MessageEvent<string>).data) as { venueId?: string };
          if (!payload.venueId || payload.venueId === venueId) {
            onLiveUpdate?.();
          }
        } catch {
          onLiveUpdate?.();
        }
      });
      source.onerror = () => setSseConnected(false);
    } catch {
      setSseConnected(false);
    }
    return () => {
      source?.close();
    };
  }, [venueId, onLiveUpdate]);

  const daySlots = useMemo(
    () => buildDayHalfHourSlots({ dateIst: activeDate, openTime, closeTime, availability }),
    [activeDate, openTime, closeTime, availability],
  );

  const weekDays = useMemo(
    () => buildWeekDaysSummary({ anchorDateIst: activeDate, openTime, closeTime, availability }),
    [activeDate, openTime, closeTime, availability],
  );

  const monthYm = activeDate.slice(0, 7);
  const monthCells = useMemo(
    () => buildMonthCellsSummary({ monthYm, openTime, closeTime, availability }),
    [monthYm, openTime, closeTime, availability],
  );

  const selectedMinutes = selectedRange
    ? Math.max(0, Math.round((Date.parse(selectedRange.end) - Date.parse(selectedRange.start)) / 60_000))
    : 0;

  return (
    <Card className={cn('space-y-4', className)}>
      <CardHeader className="pb-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <CardTitle>Availability Calendar</CardTitle>
          </div>
          <div className="flex items-center gap-2">
            {sseConnected && (
              <Badge variant="emerald" className="gap-1">
                <Radio className="h-3 w-3" strokeWidth={1.5} aria-hidden="true" />
                Live
              </Badge>
            )}
            <Badge variant="muted">{timezone}</Badge>
          </div>
        </div>
        <CardDescription>
          Drag across green slots or use arrow keys + Enter/Space. Buffer: {availability?.bufferMinutes ?? 15} min.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <ConsoleBackdrop selectedMinutes={selectedMinutes} />

        {/* Controls row: Day / Week / Month + date navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-full border border-[var(--line)] bg-[var(--surface)] p-0.5">
            {(['day', 'week', 'month'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={view === mode}
                onClick={() => setView(mode)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]',
                  view === mode
                    ? 'bg-[linear-gradient(135deg,var(--gold),var(--gold-2))] font-semibold text-[var(--on-gold)]'
                    : 'text-[var(--muted)] hover:text-[var(--ink)]',
                )}
              >
                {mode}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Previous day"
              onClick={() => setDate(shiftDateIst(activeDate, view === 'month' ? -28 : view === 'week' ? -7 : -1))}
            >
              <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </Button>
            <input
              type="date"
              aria-label="Select date in Asia/Kolkata"
              value={activeDate}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
              className="h-8 rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]"
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Next day"
              onClick={() => setDate(shiftDateIst(activeDate, view === 'month' ? 28 : view === 'week' ? 7 : 1))}
            >
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
            </Button>
          </div>
        </div>

        {view === 'day' && (
          <SlotGrid
            slots={daySlots}
            selectedRange={selectedRange}
            onSelectRange={onSelectSlot}
            minMinutes={minMinutes}
            maxMinutes={maxMinutes}
            conflictSignal={conflictSignal}
            onJoinWaitlist={onJoinWaitlist}
          />
        )}

        {view === 'week' && (
          <section className="grid grid-cols-2 gap-2 sm:grid-cols-7" aria-label="Weekly availability summary">
            {weekDays.map((day) => {
              const selected = day.dateIst === activeDate;
              return (
                <button
                  key={day.dateIst}
                  type="button"
                  onClick={() => {
                    setDate(day.dateIst);
                    setView('day');
                  }}
                  className={cn(
                    'flex flex-col items-start gap-1 rounded-xl border p-2.5 text-left text-xs transition-colors focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]',
                    selected
                      ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_14%,var(--surface))]'
                      : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--gold)]',
                  )}
                >
                  <span className="text-[11px] font-medium text-[var(--muted)]">{day.weekdayLabel}</span>
                  <span className="font-display text-base font-semibold tabular-nums text-[var(--ink)]">
                    {day.dayNumber}
                  </span>
                  <span className="text-[11px] text-emerald-400 tabular-nums">{day.freeCount} free</span>
                  {day.busyCount > 0 && (
                    <span className="text-[10px] text-[var(--muted)] tabular-nums">{day.busyCount} busy</span>
                  )}
                </button>
              );
            })}
          </section>
        )}

        {view === 'month' && (
          <div className="space-y-2">
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-[var(--muted)]">
              {WEEKDAY_HEADINGS.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
            <section className="grid grid-cols-7 gap-1" aria-label="Monthly availability overview">
              {monthCells.map((cell) => {
                const selected = cell.dateIst === activeDate;
                return (
                  <button
                    key={cell.dateIst}
                    type="button"
                    onClick={() => {
                      setDate(cell.dateIst);
                      setView('day');
                    }}
                    className={cn(
                      'flex flex-col items-center justify-center rounded-lg border py-2 text-xs tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-[var(--gold-ink)]',
                      !cell.inMonth && 'opacity-40',
                      selected
                        ? 'border-[var(--gold)] bg-[color-mix(in_srgb,var(--gold)_16%,var(--surface))] font-semibold'
                        : 'border-[var(--line)] bg-[var(--surface)] hover:border-[var(--gold)]',
                    )}
                  >
                    <span>{cell.dayNumber}</span>
                    {cell.blackout ? (
                      <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-[var(--muted)]" title="Blackout" />
                    ) : cell.busyCount > 0 ? (
                      <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-[var(--gold)]" title={`${cell.busyCount} busy blocks`} />
                    ) : (
                      <span className="mt-0.5 h-1.5 w-1.5 rounded-full bg-emerald-400" title="Available" />
                    )}
                  </button>
                );
              })}
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
