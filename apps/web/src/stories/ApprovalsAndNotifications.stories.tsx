import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ApprovalDeck, type ApprovalRequestItem } from '@/components/approval/ApprovalDeck';
import { NotificationBell } from '@/components/notifications/NotificationBell';

const SAMPLE_REQUESTS: ApprovalRequestItem[] = [
  {
    id: '00000000-0000-4000-8000-000000000501',
    stepOrder: 1,
    totalSteps: 3,
    venueName: 'Main Auditorium',
    requesterName: 'Asha Kulkarni',
    requestedAt: '2030-10-01T08:00:00.000Z',
    booking: {
      id: '00000000-0000-4000-8000-000000000601',
      reference: 'SJB-3010-001050',
      venueId: '00000000-0000-4000-8000-000000000101',
      requesterId: '00000000-0000-4000-8000-000000000001',
      sponsorId: null,
      clubId: null,
      title: 'Annual Convocation Rehearsal',
      description: 'Stage lighting & seating layout walkthrough with student volunteers.',
      organiser: 'Cultural Committee',
      eventType: 'Rehearsal',
      expectedAttendance: 450,
      status: 'UNDER_REVIEW',
      time: { start: '2030-10-20T04:30:00.000Z', end: '2030-10-20T07:30:00.000Z' },
      seriesId: '00000000-0000-4000-8000-000000000777',
      pricePaise: 0,
      depositPaise: 0,
      holdExpiresAt: null,
      createdAt: '2030-10-01T08:00:00.000Z',
      updatedAt: '2030-10-01T08:00:00.000Z',
    },
    timeline: [
      { id: 't1', stepOrder: 1, decision: 'PENDING', comment: null, approverName: 'Faculty Sponsor', decidedAt: null },
      { id: 't2', stepOrder: 2, decision: 'PENDING', comment: null, approverName: 'CSE HOD', decidedAt: null },
      { id: 't3', stepOrder: 3, decision: 'PENDING', comment: null, approverName: 'Venue Manager', decidedAt: null },
    ],
  },
];

function ApprovalsAndNotificationsDemo() {
  return (
    <div className="space-y-8 p-4">
      <div className="flex items-center justify-between border-b border-[var(--line)] pb-4">
        <span className="font-display text-lg font-semibold">Header Notification Bell Preview</span>
        <NotificationBell
          initialItems={[
            {
              id: 'n1',
              channel: 'IN_APP',
              template: 'booking.approval_needed',
              payload: {},
              createdAt: '2030-10-01T08:00:00.000Z',
              readAt: null,
            },
          ]}
        />
      </div>
      <ApprovalDeck requests={SAMPLE_REQUESTS} onDecision={async () => {}} />
    </div>
  );
}

const meta: Meta<typeof ApprovalsAndNotificationsDemo> = {
  title: 'Stage/Phase3ApprovalsAndNotifications',
  component: ApprovalsAndNotificationsDemo,
};

export default meta;
type Story = StoryObj<typeof ApprovalsAndNotificationsDemo>;

export const Showcase: Story = {};
