'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { SiteAsset } from '@/components/assets';
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Skeleton } from '@/components/ui';
import { ApiClientError, apiClient } from '@/lib/api';
import { ApprovalDeck, type ApprovalDecisionSubmission, type ApprovalRequestItem } from './ApprovalDeck';

export function ApproverInboxClient() {
  const queryClient = useQueryClient();
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [extraItems, setExtraItems] = useState<ApprovalRequestItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  const inboxQuery = useQuery({
    queryKey: ['approvals', 'inbox', cursor ?? 'head'],
    queryFn: () => apiClient.call('approvals.inbox', { query: { limit: 25, ...(cursor ? { cursor } : {}) } }),
    retry: false,
  });

  const handleDecision = async (approvalId: string, payload: ApprovalDecisionSubmission) => {
    await apiClient.call('approvals.decide', {
      params: { id: approvalId },
      body: {
        decision: payload.decision,
        ...(payload.comment ? { comment: payload.comment } : {}),
        ...(payload.applyToSeries ? ({ applyToSeries: true } as unknown as Record<string, never>) : {}),
      },
    });
    setNotice(`Decision ${payload.decision} saved.`);
    setExtraItems((prev) => prev.filter((item) => item.id !== approvalId));
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['approvals', 'inbox'] }),
      queryClient.invalidateQueries({ queryKey: ['notifications'] }),
    ]);
  };

  if (inboxQuery.isLoading) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Approver Inbox</Badge>
        <h1 className="font-display text-3xl font-semibold">Pending Approval Requests</h1>
        <Skeleton className="h-72 w-full rounded-[var(--radius-card)]" />
      </section>
    );
  }

  if (inboxQuery.error instanceof ApiClientError && inboxQuery.error.status === 401) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Approver Inbox</Badge>
        <h1 className="font-display text-3xl font-semibold">Approver Sign-In Required</h1>
        <Card>
          <CardHeader>
            <CardTitle>Authenticate to review campus requests</CardTitle>
            <CardDescription>Approvals are never processed without an authenticated institutional session.</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/login?returnTo=/approver">
              <Button>Sign in with SJBIT Google account</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  if (inboxQuery.error instanceof ApiClientError && inboxQuery.error.status === 403) {
    return (
      <section className="stage-container space-y-6 py-12">
        <Badge variant="gold">Approver Inbox</Badge>
        <h1 className="font-display text-3xl font-semibold">Reviewer Role Required</h1>
        <Card>
          <CardHeader>
            <CardTitle>Faculty, HOD, Venue Manager, or Admin access required</CardTitle>
            <CardDescription>Students and club leads can track their booking approvals on My Bookings.</CardDescription>
          </CardHeader>
          <CardContent>
            <Link href="/my-bookings">
              <Button variant="outline">Go to My Bookings</Button>
            </Link>
          </CardContent>
        </Card>
      </section>
    );
  }

  const items: ApprovalRequestItem[] = [
    ...(extraItems.length > 0 ? extraItems : []),
    ...(inboxQuery.data?.items ?? []),
  ];

  const uniqueItems = Array.from(new Map(items.map((item) => [item.id, item])).values());

  return (
    <section className="stage-container space-y-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Badge variant="gold">Stage S12 · Approval Deck</Badge>
          <h1 className="font-display text-3xl font-semibold tracking-tight">Approver Inbox</h1>
        </div>
        {notice && <Badge variant="emerald">{notice}</Badge>}
      </div>

      {uniqueItems.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>All caught up</CardTitle>
            <CardDescription>No pending booking approvals are waiting on your step right now.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <SiteAsset slot="J7" alt="Approver inbox clear" className="mx-auto max-w-sm" />
          </CardContent>
        </Card>
      ) : (
        <ApprovalDeck requests={uniqueItems} onDecision={handleDecision} />
      )}

      {inboxQuery.data?.nextCursor && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setExtraItems(uniqueItems);
              setCursor(inboxQuery.data?.nextCursor ?? undefined);
            }}
          >
            Load more pending requests
          </Button>
        </div>
      )}
    </section>
  );
}
