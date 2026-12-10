import { SiteAsset } from '@/components/assets';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function AdminPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 6 · Admin Console</Badge>
      <h1 className="font-display text-3xl font-semibold">Administration & Reports</h1>
      <Card>
        <CardHeader>
          <CardTitle>Platform Control Deck</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-[var(--muted)]">
          <p>Phase 6 renders utilisation/revenue reports, audit logs, failed jobs, pricing rules, and site asset uploads.</p>
          <SiteAsset slot="I2" alt="Admin background" className="max-w-lg" />
        </CardContent>
      </Card>
    </section>
  );
}
