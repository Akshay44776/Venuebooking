import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { VENUE_TYPES, type VenueSummary } from '@sjbit/shared';
import { SiteAsset, VenueImage, VenuePlaceholder } from '@/components/assets';
import { AvailabilityCalendar } from '@/components/calendar/AvailabilityCalendar';
import { AuroraBackground } from '@/components/venue/AuroraBackground';
import { VenueCard } from '@/components/venue/VenueCard';
import { VenueConstellation } from '@/components/venue/VenueConstellation';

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
        <VenueCard venue={DEMO_VENUE} isAvailableNow />
        <AvailabilityCalendar />
      </div>
      <VenueConstellation
        zones={[
          { id: 'main', name: 'Main Floor', capacity: 350, path: 'M 20 20 L 240 20 L 240 160 L 20 160 Z' },
          { id: 'balcony', name: 'Balcony', capacity: 150, path: 'M 270 30 L 420 30 L 420 140 L 270 140 Z' },
        ]}
      />
      <div className="relative h-48 overflow-hidden rounded-[var(--radius-card)] border border-[var(--line)]">
        <AuroraBackground />
        <div className="relative z-10 flex h-full items-center justify-center text-sm font-medium text-[#F4F1E8]">
          Aurora Shader / EffectsBudget Preview
        </div>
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
