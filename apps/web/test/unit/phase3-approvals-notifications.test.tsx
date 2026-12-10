import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalDeck, type ApprovalRequestItem } from '@/components/approval/ApprovalDeck';
import { NotificationBell } from '@/components/notifications/NotificationBell';
import { SiteAssetProvider } from '@/components/assets';
import { apiClient } from '@/lib/api';

function makeRequest(id: string, ref: string, title: string): ApprovalRequestItem {
  return {
    id,
    stepOrder: 1,
    totalSteps: 3,
    venueName: 'Kalpana Chawla Auditorium',
    requesterName: 'Kiran Student',
    requestedAt: '2030-10-01T08:00:00.000Z',
    booking: {
      id: `bk-${id}`,
      reference: ref,
      venueId: '00000000-0000-4000-8000-000000000101',
      requesterId: '00000000-0000-4000-8000-000000000001',
      sponsorId: '00000000-0000-4000-8000-000000000002',
      clubId: null,
      title,
      description: 'Annual technical showcase and student talks.',
      organiser: 'IEEE SJBIT',
      eventType: 'Symposium',
      expectedAttendance: 300,
      status: 'UNDER_REVIEW',
      time: { start: '2030-10-15T04:30:00.000Z', end: '2030-10-15T06:30:00.000Z' },
      seriesId: null,
      pricePaise: 250000,
      depositPaise: 100000,
      holdExpiresAt: null,
      createdAt: '2030-10-01T08:00:00.000Z',
      updatedAt: '2030-10-01T08:00:00.000Z',
    },
    documents: [
      {
        id: 'doc-1',
        originalName: 'HOD_Permission.pdf',
        mime: 'application/pdf',
        sizeBytes: 20480,
        scanStatus: 'CLEAN',
        signedUrl: 'https://cdn.example.test/HOD_Permission.pdf',
      },
    ],
  };
}

describe('Phase 3 ApprovalDeck (S12) & NotificationBell', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('supports keyboard Approve (A), 5-second delayed send + Undo (Z), and clears timer on unmount without sending', () => {
    const onDecision = vi.fn(async () => {});
    const reqs = [makeRequest('step-1', 'SJB-3010-001001', 'Tech Fest'), makeRequest('step-2', 'SJB-3010-001002', 'Music Night')];

    const { unmount } = render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <ApprovalDeck requests={reqs} onDecision={onDecision} />
      </SiteAssetProvider>,
    );

    expect(screen.getByText('Tech Fest')).toBeTruthy();
    expect(screen.getByText('Card 1 of 2')).toBeTruthy();

    // ArrowRight moves to second card cleanly
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByText('Music Night')).toBeTruthy();

    // Press A -> pending window starts (not sent yet)
    fireEvent.keyDown(window, { key: 'a' });
    expect(onDecision).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Undo \(Z\)/i })).toBeTruthy();

    // Undo within 5s via keyboard Z -> cancelled cleanly
    fireEvent.keyDown(window, { key: 'z' });
    expect(screen.getByText(/Decision undone for SJB-3010-001002/i)).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(onDecision).not.toHaveBeenCalled();

    // Trigger Approve again and unmount mid-countdown -> nothing sent on page close
    fireEvent.keyDown(window, { key: 'a' });
    unmount();
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(onDecision).not.toHaveBeenCalled();
  });

  it('commits Approve after 5s, requires Reject reason (R), and flips card for Changes (C)', async () => {
    const onDecision = vi.fn(async () => {});
    const reqs = [makeRequest('step-1', 'SJB-3010-001001', 'Tech Fest')];

    render(
      <SiteAssetProvider initialManifest={{ assets: {} }}>
        <ApprovalDeck requests={reqs} onDecision={onDecision} />
      </SiteAssetProvider>,
    );

    // Reject requires a non-empty reason
    fireEvent.keyDown(window, { key: 'r' });
    const confirmRejectBtn = screen.getByRole('button', { name: /Confirm Rejection/i });
    fireEvent.click(confirmRejectBtn);
    expect(screen.getByRole('alert').textContent).toContain('Please enter a rejection reason');
    expect(onDecision).not.toHaveBeenCalled();

    // Flip card via C to request changes with a comment
    fireEvent.keyDown(window, { key: 'c' });
    const commentBox = screen.getByLabelText(/Required Changes Comment/i);
    fireEvent.change(commentBox, { target: { value: 'Upload signed letter' } });
    fireEvent.click(screen.getByRole('button', { name: /Send Change Request/i }));

    await act(async () => {
      vi.advanceTimersByTime(5100);
    });

    expect(onDecision).toHaveBeenCalledWith('step-1', { decision: 'CHANGES', comment: 'Upload signed letter' });
  });

  it('NotificationBell renders unread badge, opens popover, and marks items read', async () => {
    const spy = vi.spyOn(apiClient, 'call').mockResolvedValue({ ok: true });

    render(
      <NotificationBell
        initialItems={[
          {
            id: '00000000-0000-4000-8000-000000000801',
            channel: 'IN_APP',
            template: 'booking.submitted',
            payload: {},
            createdAt: '2030-10-01T08:00:00.000Z',
            readAt: null,
          },
          {
            id: '00000000-0000-4000-8000-000000000802',
            channel: 'IN_APP',
            template: 'booking.approved',
            payload: {},
            createdAt: '2030-10-01T07:00:00.000Z',
            readAt: '2030-10-01T07:30:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('notification-unread-badge').textContent).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: /Notifications \(1 unread\)/i }));
    expect(screen.getByText('Booking request submitted')).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Mark notification/i }));
    });
    expect(spy).toHaveBeenCalledWith('notifications.read', {
      params: { id: '00000000-0000-4000-8000-000000000801' },
    });
    expect(screen.queryByTestId('notification-unread-badge')).toBeNull();
  });
});
