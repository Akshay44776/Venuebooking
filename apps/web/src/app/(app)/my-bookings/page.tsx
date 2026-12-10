import { SiteAsset } from '@/components/assets';
import { LightRig, StatusChip } from '@/components/status';
import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function MyBookingsPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <div className="space-y-2">
        <Badge variant="gold">Phase 4 · My Bookings & Tickets</Badge>
        <h1 className="font-display text-3xl font-semibold">My Bookings</h1>
      </div>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>Sample Booking Lifecycle</CardTitle>
            <StatusChip status="SUBMITTED" />
          </div>
        </CardHeader>
        <CardContent className="space-y-6">
          <LightRig status="SUBMITTED" />
          <SiteAsset slot="J6" alt="No bookings yet" className="mx-auto max-w-sm" />
        </CardContent>
      </Card>
    </section>
  );
}
