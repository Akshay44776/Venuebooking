import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function FeedbackPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 6 · Event Feedback</Badge>
      <Card>
        <CardHeader>
          <CardTitle>Post-Event Feedback & Damage Reports</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--muted)]">
          Phase 6 connects rating and damage reports to POST /api/v1/feedback and POST /api/v1/damage-reports.
        </CardContent>
      </Card>
    </section>
  );
}
