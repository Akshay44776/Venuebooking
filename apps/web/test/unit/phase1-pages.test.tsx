import type { VenueSummary } from '@sjbit/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginClient } from '@/app/(auth)/login/LoginClient';
import { TwoFactorClient } from '@/app/(auth)/login/two-factor/TwoFactorClient';
import { describeLoginError } from '@/app/(auth)/login/login-errors';
import { SiteAssetProvider } from '@/components/assets';
import { RulesAccordion } from '@/components/venue/RulesAccordion';
import { VenuesBrowser } from '@/components/venue/VenuesBrowser';
import { ApiClientError, apiClient } from '@/lib/api';

const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: replaceMock, push: vi.fn() }),
}));

function Wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <SiteAssetProvider initialManifest={{ assets: {} }}>{children}</SiteAssetProvider>
    </QueryClientProvider>
  );
}

const SAMPLE_VENUES: VenueSummary[] = [
  {
    id: '00000000-0000-4000-8000-000000000101',
    slug: 'main-auditorium',
    name: 'Main Auditorium',
    type: 'AUDITORIUM',
    capacity: 600,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Stage Lighting', 'Projector'],
    basePricePaise: 0,
  },
  {
    id: '00000000-0000-4000-8000-000000000102',
    slug: 'seminar-hall-1',
    name: 'Seminar Hall 1',
    type: 'SEMINAR_HALL',
    capacity: 150,
    coverUrl: null,
    coverAlt: null,
    amenities: ['Projector'],
    basePricePaise: 50000,
  },
];

describe('Phase 1 LoginClient, TwoFactorClient, VenuesBrowser & RulesAccordion', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders single Google sign-in button, DPDP notice, and fixed login error banner', () => {
    const err = describeLoginError('wrong_domain');
    render(
      <Wrapper>
        <LoginClient googleStartUrl="http://localhost:4000/api/v1/auth/google/start?returnTo=%2Fvenues" error={err} allowedDomain="sjbit.edu.in" />
      </Wrapper>,
    );

    const links = screen.getAllByRole('link', { name: /Continue with SJBIT Google account/i });
    expect(links).toHaveLength(1);
    expect(screen.getByText(/Privacy & consent notice/i)).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('SJBIT account');
  });

  it('renders TwoFactorClient 6-digit TOTP verification form and setup button', async () => {
    vi.spyOn(apiClient, 'call').mockImplementation(async (key) => {
      if (key === 'me.get') {
        return {
          id: '00000000-0000-4000-8000-000000000001',
          email: 'adm@sjbit.edu.in',
          name: 'Admin',
          role: 'ADMIN',
          departmentId: null,
          usn: null,
          isActive: true,
          twoFactor: { required: true, enrolled: false, verified: false },
        } as never;
      }
      return { assets: {} } as never;
    });

    render(
      <Wrapper>
        <TwoFactorClient returnTo="/admin" />
      </Wrapper>,
    );

    expect(await screen.findByText(/Role ADMIN requires TOTP verification/i)).toBeTruthy();
    expect(screen.getByLabelText(/6-digit authenticator code/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Set up authenticator app/i })).toBeTruthy();
  });

  it('renders VenuesBrowser masonry grid with signed-out prompt and working client-side amenity filtering', () => {
    vi.spyOn(apiClient, 'call').mockImplementation(async (key) => {
      if (key === 'me.get') throw new ApiClientError(401, 'UNAUTHENTICATED', 'no');
      if (key === 'siteAssets.manifest') return { assets: {} } as never;
      return { items: SAMPLE_VENUES, nextCursor: null } as never;
    });

    render(
      <Wrapper>
        <VenuesBrowser initialVenues={SAMPLE_VENUES} />
      </Wrapper>,
    );

    expect(screen.getByText('Main Auditorium')).toBeTruthy();
    expect(screen.getByText('Seminar Hall 1')).toBeTruthy();
    expect(screen.getByText(/Sign in for date filter/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Stage Lighting' }));
    expect(screen.getByText('Main Auditorium')).toBeTruthy();
    expect(screen.queryByText('Seminar Hall 1')).toBeNull();
  });

  it('expands and collapses items in RulesAccordion', () => {
    render(<RulesAccordion rules={'No food inside.\nQuiet after 9 PM.'} />);
    expect(screen.getByText('No food inside.')).toBeTruthy();
    expect(screen.queryByText('Quiet after 9 PM.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Rule 2/i }));
    expect(screen.getByText('Quiet after 9 PM.')).toBeTruthy();
  });
});
