'use client';

import { DISPLAY_TIME_ZONE, type AvailabilityResponse } from '@sjbit/shared';
import { CalendarDays } from 'lucide-react';
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui';
import { cn } from '@/lib/utils';

export interface AvailabilityCalendarProps {
  availability?: AvailabilityResponse;
  selectedDate?: string;
  onSelectSlot?: (slot: { start: string; end: string }) => void;
  timezone?: string;
  className?: string;
}

/** Phase 0 placeholder with final prop types; Phase 2 replaces with interactive grid + SSE updates. */
export function AvailabilityCalendar({
  availability,
  selectedDate,
  onSelectSlot,
  timezone = DISPLAY_TIME_ZONE,
  className,
}: AvailabilityCalendarProps) {
  const busyCount = availability?.busy.length ?? 0;

  return (
    <Card className={cn('space-y-4', className)}>
      <CardHeader className="pb-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-[var(--gold-ink)]" strokeWidth={1.5} aria-hidden="true" />
            <CardTitle>Availability Calendar</CardTitle>
          </div>
          <Badge variant="muted">{timezone}</Badge>
        </div>
        <CardDescription>
          {selectedDate ? `Selected date: ${selectedDate}` : 'Select a date and slot (Asia/Kolkata display, UTC storage).'}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {['09:00–11:00', '11:15–13:15', '14:00–16:00', '16:15–18:15'].map((label, i) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                const day = selectedDate ?? '2030-01-01';
                const startHour = 9 + i * 2;
                onSelectSlot?.({
                  start: `${day}T${String(startHour).padStart(2, '0')}:00:00.000Z`,
                  end: `${day}T${String(startHour + 2).padStart(2, '0')}:00:00.000Z`,
                });
              }}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-xs font-medium text-[var(--ink)] tabular-nums hover:border-[var(--gold)]"
            >
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[var(--muted)] tabular-nums">
          Busy blocks loaded: {busyCount} · Buffer: {availability?.bufferMinutes ?? 15} min [PLACEHOLDER]
        </p>
      </CardContent>
    </Card>
  );
}
