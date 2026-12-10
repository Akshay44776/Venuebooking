import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { GoldenTicket } from '@/components/ticket/GoldenTicket';

function GoldenTicketDemo() {
  return (
    <div className="mx-auto max-w-xl p-4">
      <GoldenTicket
        venueName="Kalpana Chawla Auditorium"
        qrValue="SJB1.eyJiaWQiOiJhay0xIiwidmlkIjoidm4tMSIsInJlZiI6IlNKQi0zMDEwLTAwMTA1MCIsInMiOjE5MTg3MDAwMDAsImUiOjE5MTg3MTAwMDB9.demo"
        skipEnvelope
        booking={{
          id: '00000000-0000-4000-8000-000000000601',
          reference: 'SJB-3010-001050',
          venueId: '00000000-0000-4000-8000-000000000101',
          requesterId: '00000000-0000-4000-8000-000000000001',
          sponsorId: null,
          clubId: null,
          title: 'Annual Convocation Ceremonies',
          description: null,
          organiser: 'SJBIT Cultural Committee',
          eventType: 'Convocation',
          expectedAttendance: 500,
          status: 'CONFIRMED',
          time: { start: '2030-10-20T04:30:00.000Z', end: '2030-10-20T07:30:00.000Z' },
          seriesId: null,
          pricePaise: 250000,
          depositPaise: 50000,
          holdExpiresAt: null,
          createdAt: '2030-10-01T08:00:00.000Z',
          updatedAt: '2030-10-01T08:00:00.000Z',
        }}
      />
    </div>
  );
}

const meta: Meta<typeof GoldenTicketDemo> = {
  title: 'Stage/Phase4GoldenTicket',
  component: GoldenTicketDemo,
};

export default meta;
type Story = StoryObj<typeof GoldenTicketDemo>;

export const Showcase: Story = {};
