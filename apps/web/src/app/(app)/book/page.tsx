import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { Badge } from '@/components/ui';

export default function BookPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <div className="space-y-2">
        <Badge variant="gold">Phase 2 · Slot Hold & Booking</Badge>
        <h1 className="font-display text-3xl font-semibold">Reserve a Venue</h1>
        <p className="text-sm text-[var(--muted)]">
          Phase 2 connects this flow to /api/v1/venues/:id/availability, /api/v1/bookings/hold, and /api/v1/bookings.
        </p>
      </div>
      <AvailabilityCalendar />
    </section>
  );
}
