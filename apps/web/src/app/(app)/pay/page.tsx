import type { PaymentKind } from '@sjbit/shared';
import { PayClient } from '@/components/ticket/PayClient';

export const dynamic = 'force-dynamic';

export default async function PayPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const bookingId = typeof sp.bookingId === 'string' ? sp.bookingId : null;
  const kindRaw = typeof sp.kind === 'string' ? sp.kind.toUpperCase() : 'FEE';
  const kind: PaymentKind = kindRaw === 'DEPOSIT' ? 'DEPOSIT' : 'FEE';

  return <PayClient bookingId={bookingId} kind={kind} />;
}
