'use client'

import type { Theme } from '@commerce/core/theme'
import { customizeThemeSettingsContent } from '@/data/customize-theme-settings'
import { useCopy } from '@/hooks/use-copy'
import SliderField from './customize/slider-field'
import MediaSlot from './media-slot'

type BrandSettingsProps = {
  theme: Theme
  onChange: (next: Theme) => void
}

/**
 * Theme settings › Logo and favicon (Figma "Editor sidebars · Shopify copy", frame 62): the logo
 * and its width on a desktop and on a phone, a second logo for dark pages while dark mode is on,
 * and the browser tab's icon. Presets never touch these.
 */
export default function BrandSettings({ theme, onChange }: BrandSettingsProps) {
  // Hooks
  const copy = useCopy(customizeThemeSettingsContent.brand)

  // Helpers
  const setBrand = (patch: Partial<Theme['brand']>) =>
    onChange({ ...theme, brand: { ...theme.brand, ...patch } })

  // Render logic
  const brand = theme.brand

  return (
    <>
      <MediaSlot
        label={copy.logo}
        shape="wide"
        value={brand.logo}
        onChange={(logo) => setBrand({ logo })}
      />
      {brand.logo ? (
        <>
          <SliderField
            label={copy.widthDesktop}
            value={brand.logoWidth}
            min={60}
            max={320}
            step={4}
            unit="px"
            onChange={(logoWidth) => setBrand({ logoWidth })}
          />
          <SliderField
            label={copy.widthPhone}
            // Until it is set, phones show the logo at its desktop width.
            value={brand.logoWidthPhone ?? brand.logoWidth}
            min={60}
            max={320}
            step={4}
            unit="px"
            onChange={(logoWidthPhone) => setBrand({ logoWidthPhone })}
          />
        </>
      ) : null}
      {brand.logo && theme.darkMode.enabled ? (
        <MediaSlot
          label={copy.darkLogo}
          shape="wide"
          onDark
          value={brand.logoDark ?? null}
          note={brand.logoDark ? undefined : copy.darkLogoUnset}
          onChange={(logoDark) => setBrand({ logoDark })}
        />
      ) : null}
      <hr className="my-1 border-border" />
      <MediaSlot
        label={copy.favicon}
        shape="icon"
        value={brand.favicon}
        note={copy.faviconSize}
        noteTitle={copy.faviconHelp}
        onChange={(favicon) => setBrand({ favicon })}
      />
    </>
  )
}
