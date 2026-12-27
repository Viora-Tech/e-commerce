import '../recap.css'
import type { Metadata, Viewport } from 'next'
import { headers } from 'next/headers'
import type { ReactNode } from 'react'
import { MARKET_HEADERS } from '@/lib/markets'
import { recapFontVariables } from '@/lib/recap-fonts'

type Props = { children: ReactNode }

export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true },
  referrer: 'no-referrer',
  formatDetection: { telephone: false, date: false, address: false, email: false },
}

export const viewport: Viewport = {
  themeColor: '#0b0a0f',
  colorScheme: 'dark',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
}

/**
 * The document of a customer's private Year recap link (`/recap/<token>`,
 * `lib/recap-routing.ts`): the recap's own ink, violet and cyan look, with none of the theme's header,
 * scripts or pixels. The proxy routes here.
 */
export default async function RecapLayout({ children }: Props) {
  // Hooks
  const locale = (await headers()).get(MARKET_HEADERS.locale)

  // Render logic
  return (
    <html lang={locale === 'hi' ? 'hi' : 'en'} className={`${recapFontVariables} bg-recap-ink`}>
      <body className="min-h-dvh bg-recap-ink font-recap-body text-recap-text antialiased">
        {children}
      </body>
    </html>
  )
}
