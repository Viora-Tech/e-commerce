'use client'

import type { StorePreferences } from '@commerce/core/preferences'
import { Button } from '@commerce/ui/shadcn/button'
import Link from '@/components/layout/link'
import { preferencesContent } from '@/data/preferences'
import { useCopy } from '@/hooks/use-copy'
import { routes } from '@/lib/routes'
import PreferencesSection from './preferences-section'
import TextSetting from './text-setting'

type PreferencesTrackingProps = {
  tracking: StorePreferences['tracking']
  /** Validation messages keyed by dotted path (`tracking.ga4`). */
  errors: Partial<Record<string, string>>
  onChange: (patch: Partial<StorePreferences['tracking']>) => void
}

/**
 * Online Store › Preferences › Analytics and marketing: the Google tag IDs, and a pointer to the
 * Pixels app where the Meta pixel moved. Tags load only after the visitor's consent.
 */
export default function PreferencesTracking({
  tracking,
  errors,
  onChange,
}: PreferencesTrackingProps) {
  // Hooks
  const copy = useCopy(preferencesContent.tracking)

  // Render logic
  return (
    <PreferencesSection title={copy.heading} description={copy.body}>
      <TextSetting
        id="tracking-ga4"
        label={copy.ga4}
        value={tracking.ga4}
        placeholder={copy.ga4Placeholder}
        onChange={(ga4) => onChange({ ga4 })}
        help={copy.analytics}
        error={errors['tracking.ga4']}
      />
      <TextSetting
        id="tracking-gtm"
        label={copy.gtm}
        value={tracking.gtm}
        placeholder={copy.gtmPlaceholder}
        onChange={(gtm) => onChange({ gtm })}
        help={copy.analytics}
        error={errors['tracking.gtm']}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-body font-medium">{copy.metaPixel}</span>
          <span className="text-caption text-muted-foreground">{copy.metaPixelMoved}</span>
        </div>
        <Button
          variant="outline"
          render={<Link href={routes.apps.page('pixels')} />}
          nativeButton={false}
        >
          {copy.metaPixelLink}
        </Button>
      </div>
      <TextSetting
        id="tracking-google-ads"
        label={copy.googleAds}
        value={tracking.googleAds}
        placeholder={copy.googleAdsPlaceholder}
        onChange={(googleAds) => onChange({ googleAds })}
        help={copy.marketing}
        error={errors['tracking.googleAds']}
      />
    </PreferencesSection>
  )
}
