import { VenueDetailClient } from './VenueDetailClient';

export const dynamic = 'force-dynamic';

export default async function VenueDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <VenueDetailClient slug={slug} />;
}
