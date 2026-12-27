import { queryClient } from '@spa/lib/query-client'
import { QueryClientProvider } from '@tanstack/react-query'
import { HeadContent, Outlet } from '@tanstack/react-router'
import { NuqsAdapter } from 'nuqs/adapters/tanstack-router'
import StepUpProvider from '@/components/auth/step-up-dialog'
import LocaleProvider from '@/components/layout/locale-provider'
import MotionProvider from '@/components/layout/motion-provider'
import ThemeProvider from '@/components/layout/theme-provider'
import { layoutContent } from '@/data/layout'
import { localize } from '@/lib/copy'
import { localeFromCookieHeader } from '@/lib/i18n'
import { parseRegion, REGION_COOKIE } from '@/lib/region'

/** One cookie's value from `document.cookie`. */
function readCookie(name: string): string | undefined {
  const hit = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`))
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : undefined
}

/**
 * The root layout's providers (apps/admin/src/app/layout.tsx), in the same order. Language and
 * region come from the same cookies the Next admin reads on the server.
 * HeadContent writes each route's `head` title; React moves the <title> into <head>.
 */
export default function RootProviders() {
  // Render logic
  const locale = localeFromCookieHeader(document.cookie)
  const region = parseRegion(readCookie(REGION_COOKIE))
  const copy = localize(layoutContent, locale)
  document.documentElement.lang = locale
  return (
    <QueryClientProvider client={queryClient}>
      <HeadContent />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-card focus:px-4 focus:py-2 focus:text-body focus:font-medium focus:text-foreground focus:shadow-card focus:outline-none focus:ring-2 focus:ring-ring"
      >
        {copy.skipToContent}
      </a>
      <ThemeProvider nonce={undefined}>
        <NuqsAdapter defaultOptions={{ history: 'push' }}>
          <LocaleProvider locale={locale} region={region}>
            <MotionProvider>
              <StepUpProvider>
                <Outlet />
              </StepUpProvider>
            </MotionProvider>
          </LocaleProvider>
        </NuqsAdapter>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
