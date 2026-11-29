'use client'

import type { CartDrawerConfig, CartSectionKey } from '@commerce/core/cart-upsell'
import type { ConfigPatch } from './editor-state'
import PanelDesign from './panel-design'
import PanelFooter from './panel-footer'
import PanelGeneral from './panel-general'
import PanelRewards from './panel-rewards'
import PanelUpsells from './panel-upsells'

type EditorPanelProps = {
  section: CartSectionKey
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
  tab: 'settings' | 'design'
}

/** The middle column: the selected section's settings, or the drawer's Design. */
export default function EditorPanel({ section, config, onChange, tab }: EditorPanelProps) {
  // Early returns
  if (tab === 'design') return <PanelDesign config={config} onChange={onChange} />
  if (section === 'rewards') return <PanelRewards config={config} onChange={onChange} />
  if (section === 'upsells') return <PanelUpsells config={config} onChange={onChange} />
  if (section === 'settings' || section === 'announcement' || section === 'lineItems') {
    return <PanelGeneral section={section} config={config} onChange={onChange} />
  }

  // Render logic
  return <PanelFooter section={section} config={config} onChange={onChange} />
}
