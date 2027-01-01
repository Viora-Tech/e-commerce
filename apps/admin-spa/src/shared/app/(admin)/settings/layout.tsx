import type { ReactNode } from 'react'
import SettingsFrame from '@/components/settings/settings-frame'
import SettingsNav from '@/components/settings/settings-nav'

type SettingsLayoutProps = { children: ReactNode }

/**
 * Settings area, Shopify's settings mode (owner, 1 Dec 2026): the main sidebar itself becomes the
 * settings menu (`AdminSidebar` → `SettingsSidebarNav`), so the page carries no menu column of its
 * own and every settings page shares one centred content column; the email editor alone takes the
 * full width (`SettingsFrame`). Phones keep `SettingsNav`: search on the home list, a back link
 * elsewhere, since the sidebar there sits in a drawer.
 */
export default function SettingsLayout({ children }: SettingsLayoutProps) {
  return <SettingsFrame nav={<SettingsNav />}>{children}</SettingsFrame>
}
