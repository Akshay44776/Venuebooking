import { BookingWizard } from '@/components/booking/BookingWizard';

export const dynamic = 'force-dynamic';

export default async function BookPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const str = (key: string) => {
    const val = sp[key];
    return typeof val === 'string' ? val : Array.isArray(val) ? (val[0] ?? null) : null;
  };

  return (
    <BookingWizard
      initialVenueQuery={str('venue')}
      initialStart={str('start')}
      initialEnd={str('end')}
    />
  );
}
