import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { BookingStepper } from '@/components/booking/BookingStepper';
import { HoldTimer } from '@/components/booking/HoldTimer';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { istDayMidnightUtcMs } from '@/components/calendar/calendar-slots';

function BookingEngineDemo() {
  const dateIst = '2030-03-10';
  const dayStart = istDayMidnightUtcMs(dateIst);
  const availability = {
    venueId: 'demo',
    from: new Date(dayStart).toISOString(),
    to: new Date(dayStart + 24 * 3600_000).toISOString(),
    bufferMinutes: 15,
    busy: [
      {
        start: new Date(dayStart + 9 * 3600_000).toISOString(),
        end: new Date(dayStart + 10 * 3600_000).toISOString(),
        kind: 'held' as const,
      },
      {
        start: new Date(dayStart + 11 * 3600_000).toISOString(),
        end: new Date(dayStart + 12.5 * 3600_000).toISOString(),
        kind: 'booked' as const,
      },
    ],
  };

  return (
    <div className="space-y-8 p-4">
      <BookingStepper currentStep={2} />
      <HoldTimer expiresAt={new Date(Date.now() + 45_000).toISOString()} serverTimeMs={Date.now()} />
      <AvailabilityCalendar venueId="demo" selectedDate={dateIst} openTime="08:00" closeTime="14:00" availability={availability} />
    </div>
  );
}

const meta: Meta<typeof BookingEngineDemo> = {
  title: 'Stage/Phase2BookingEngine',
  component: BookingEngineDemo,
};

export default meta;
type Story = StoryObj<typeof BookingEngineDemo>;

export const Showcase: Story = {};
