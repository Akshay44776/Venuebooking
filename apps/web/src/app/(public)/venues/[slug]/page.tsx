import Link from 'next/link';
import { VenueImage } from '@/components/assets';
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default async function VenueDetailPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 1 · Venue Detail</Badge>
      <h1 className="font-display text-3xl font-semibold">{slug} [PLACEHOLDER]</h1>
      <VenueImage type="AUDITORIUM" alt={`${slug} stage`} aspect="2/1" />
      <Card>
        <CardHeader>
          <CardTitle>Stage Specifications [CONFIRM]</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-[var(--muted)]">
          <p>Phase 1 populates venue rules, floor plan zones, media gallery, and approval steps from /api/v1/venues/{slug}.</p>
          <Button asChild>
            <Link href="/book">Hold a slot for this venue</Link>
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
