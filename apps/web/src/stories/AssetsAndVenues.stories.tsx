import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { VENUE_TYPES, type VenueSummary } from '@sjbit/shared';
import { SiteAsset, VenueImage, VenuePlaceholder } from '@/components/assets';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { VenueCard } from '@/components/venue/VenueCard';

const DEMO_VENUE: VenueSummary = {
  id: '00000000-0000-4000-8000-000000000101',
  slug: 'main-auditorium',
  name: 'Main Auditorium [PLACEHOLDER]',
  type: 'AUDITORIUM',
  capacity: 100,
  coverUrl: null,
  coverAlt: null,
  amenities: ['Stage Lighting', 'Acoustic PA', 'Projector'],
  basePricePaise: 0,
};

function AssetsAndVenuesDemo() {
  return (
    <div className="space-y-8">
      <div className="grid gap-4 md:grid-cols-2">
        <SiteAsset slot="B1" alt="Hero poster fallback" />
        <VenueImage type="AUDITORIUM" alt="Auditorium fallback" aspect="16/9" />
      </div>
      <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {VENUE_TYPES.map((type) => (
          <VenuePlaceholder key={type} type={type} aspect="4/5" />
        ))}
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <VenueCard venue={DEMO_VENUE} />
        <AvailabilityCalendar />
      </div>
    </div>
  );
}

const meta: Meta<typeof AssetsAndVenuesDemo> = {
  title: 'Foundations/Assets and Venues',
  component: AssetsAndVenuesDemo,
};

export default meta;
type Story = StoryObj<typeof AssetsAndVenuesDemo>;

export const PlaceholdersAndCards: Story = {};
