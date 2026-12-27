import { useLoaderData } from '@tanstack/react-router'
import AppearanceSettings from '@/components/settings/appearance-settings'

/** Account › Appearance: the Next page's AppearanceSettings, unchanged. */
export default function AppearanceRoutePage() {
  // Hooks
  const { productLayout } = useLoaderData({ from: '/_admin/account/appearance/' })

  // Render logic
  return <AppearanceSettings productLayout={productLayout} />
}
