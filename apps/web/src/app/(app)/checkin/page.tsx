import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function CheckinPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 4 · QR Gate Check-in</Badge>
      <Card>
        <CardHeader>
          <CardTitle>Gate Check-in Scanner</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--muted)]">
          Phase 4 mounts qr-scanner here (allowed by Permissions-Policy camera=(self)) and calls POST /api/v1/checkin/scan.
        </CardContent>
      </Card>
    </section>
  );
}
