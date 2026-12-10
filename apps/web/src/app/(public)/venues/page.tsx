import { parseVenueFilters } from '@/components/venue/filters';
import { VenuesBrowser } from '@/components/venue/VenuesBrowser';

export const dynamic = 'force-dynamic';

export default async function VenuesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const initialFilters = parseVenueFilters(params);
  return <VenuesBrowser initialFilters={initialFilters} />;
}
