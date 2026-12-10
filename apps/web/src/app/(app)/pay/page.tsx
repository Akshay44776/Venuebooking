import { Badge, Card, CardContent, CardHeader, CardTitle } from '@/components/ui';

export default function PayPage() {
  return (
    <section className="stage-container space-y-6 py-12">
      <Badge variant="gold">Phase 4 · Razorpay Checkout</Badge>
      <Card>
        <CardHeader>
          <CardTitle>Booking Payment</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-[var(--muted)]">
          Phase 4 mounts Razorpay Checkout orders from /api/v1/payments/order and verifies signatures on the server.
        </CardContent>
      </Card>
    </section>
  );
}
