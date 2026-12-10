import Link from 'next/link';
import { SiteAsset } from '@/components/assets';
import { Button } from '@/components/ui';

export default function NotFound() {
  return (
    <section className="stage-container py-16">
      <div className="mx-auto max-w-2xl space-y-6 text-center">
        <SiteAsset slot="J1" alt="Ghost light on an empty stage" className="mx-auto max-w-lg" />
        <h1 className="font-display text-3xl font-semibold">The stage is dark here</h1>
        <p className="text-sm text-[var(--muted)]">
          This route does not exist or has moved backstage. Return to the main hall to browse SJBIT venues.
        </p>
        <Button asChild>
          <Link href="/">Back to main stage</Link>
        </Button>
      </div>
    </section>
  );
}
