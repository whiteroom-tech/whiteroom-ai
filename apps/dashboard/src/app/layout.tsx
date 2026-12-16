import type { Metadata } from 'next';
import { Chakra_Petch, IBM_Plex_Mono, Inter, Jost } from 'next/font/google';
import { TEXT_SIZE_BOOT } from '@/lib/text-size';
import './globals.css';
import { AnalyticsInit } from './analytics-init';
import { roiNavOn } from '@/lib/roi/flag';
import { Providers } from './providers';
import { headers } from 'next/headers';
import { auth } from '@/auth';
import { orgConsoleOn } from '@/lib/org-console';
import { orgDepartmentsOn } from '@/lib/org-departments-flag';
import { orgBaselineOn } from '@/lib/org-baseline-flag';
import { NONCE_HEADER } from '@/lib/csp';
import { savedTimeZone } from '@/lib/saved-zone';

export const metadata: Metadata = {
  title: { default: 'WhiteRoom', template: '%s · WhiteRoom' },
  description: 'Agent governance dashboard',
  icons: {
    icon: [
      { url: '/favicon.svg', type: 'image/svg+xml' },
      { url: '/favicon.ico', sizes: 'any' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
};

// Self-hosted by next/font (no request to Google). Each sets a CSS variable on
// <html> that globals.css's --font-* tokens read. Each variable carries a
// metric-matched fallback face (adjustFontFallback), so the swap doesn't move
// text. Don't pass `fallback`: it drops that face. System fallbacks live in
// globals.css instead.
const jost = Jost({ subsets: ['latin'], variable: '--font-jost', display: 'swap' });
// Ids and number columns: not on every first paint, so not preloaded.
const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex-mono', display: 'swap', preload: false });
// Brand wordmarks, unchanged: Chakra Petch 700 (sidebar, sign-in, console,
// admin) and Inter 900 (BrandLink, on the sign-in, error and not-found pages only).
const wordmark = Chakra_Petch({ subsets: ['latin'], weight: '700', variable: '--font-wordmark', display: 'swap' });
const wordmarkBrand = Inter({ subsets: ['latin'], weight: '900', variable: '--font-wordmark-brand', display: 'swap', preload: false });
const FONT_CLASSES = [jost, plexMono, wordmark, wordmarkBrand].map((f) => f.variable).join(' ');

const THEME_BOOT = "try{var t=localStorage.getItem('wr_theme');if(t==='light'||t==='dark'||t==='system')document.documentElement.setAttribute('data-wr-theme',t);"+TEXT_SIZE_BOOT+"}catch(e){}";

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;
  const timeZone = await savedTimeZone(session?.user?.id);
  return (
    <html lang="en" className={`dark ${FONT_CLASSES}`} suppressHydrationWarning>
      <head>
        {/* Before first paint: pin the stored theme and text size so no page
            flashes the other one while React hydrates (see globals.css). */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body className="bg-navy-950 text-navy-50 antialiased">
        <Providers session={session} timeZone={timeZone} orgNoticeFor={orgConsoleOn() ? session?.user?.id ?? null : null} orgBaselineFor={orgBaselineOn() ? session?.user?.id ?? null : null}
          orgDepartmentFor={orgBaselineOn() && orgDepartmentsOn() ? session?.user?.id ?? null : null} businessCaseOn={roiNavOn()}>
          <AnalyticsInit />
          {children}
        </Providers>
      </body>
    </html>
  );
}
