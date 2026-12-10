import { THEME_COOKIE } from '@sjbit/shared';
import type { Metadata } from 'next';
import { Inter, Playfair_Display } from 'next/font/google';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { SiteAssetProvider } from '@/components/assets';
import { AppShell } from '@/components/ui/AppShell';
import { ThemeProvider, type StageTheme } from '@/components/ui/ThemeProvider';
import { QueryProvider } from '@/lib/api';
import { LenisProvider } from '@/lib/motion';
import '@/styles/globals.css';

const playfair = Playfair_Display({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
});

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'SJBIT Venue Booking Platform',
  description: 'Book campus venues, route approvals, pay fees, and receive QR-verified confirmations.',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const rawTheme = cookieStore.get(THEME_COOKIE)?.value;
  const initialTheme: StageTheme | undefined =
    rawTheme === 'dark' || rawTheme === 'light' ? rawTheme : undefined;

  return (
    <html
      lang="en"
      data-theme={initialTheme}
      className={`${playfair.variable} ${inter.variable}`}
      suppressHydrationWarning
    >
      <body>
        <ThemeProvider initialTheme={initialTheme}>
          <QueryProvider>
            <SiteAssetProvider>
              <LenisProvider>
                <AppShell>{children}</AppShell>
              </LenisProvider>
            </SiteAssetProvider>
          </QueryProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
