import { SiteAsset } from '@/components/assets';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function ApproverPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 3 · Approver Inbox</Badge>
      <h1 className="font-display text-3xl font-semibold">Approver Inbox</h1>
      <Card>
        <CardHeader>
          <CardTitle>Pending Review Queue</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-[var(--muted)]">
          <p>Phase 3 connects faculty, HOD, and venue manager decisions to GET /api/v1/approvals/inbox.</p>
          <SiteAsset slot="J7" alt="Approver inbox clear" className="mx-auto max-w-sm" />
        </CardContent>
      </Card>
    </section>
  );
}
