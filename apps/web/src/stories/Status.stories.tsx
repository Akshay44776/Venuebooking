import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { BOOKING_STATUSES } from '@sjbit/shared';
import { LightRig, StatusChip } from '@/components/status';

function StatusDemo() {
  return (
    <div className="space-y-8">
      <div className="space-y-4">
        <h3 className="font-display text-lg font-semibold">LightRig Lifecycle States</h3>
        <LightRig status="APPROVED" />
        <LightRig status="CONFIRMED" isFreeBooking />
        <LightRig status="CHANGES_REQUESTED" />
        <LightRig status="REJECTED" />
        <LightRig status="CANCELLED" />
      </div>
      <div className="space-y-3">
        <h3 className="font-display text-lg font-semibold">StatusChip (All 13 Statuses)</h3>
        <div className="flex flex-wrap gap-2">
          {BOOKING_STATUSES.map((status) => (
            <StatusChip key={status} status={status} />
          ))}
        </div>
      </div>
    </div>
  );
}

const meta: Meta<typeof StatusDemo> = {
  title: 'Foundations/Status and LightRig',
  component: StatusDemo,
};

export default meta;
type Story = StoryObj<typeof StatusDemo>;

export const Lifecycle: Story = {};
