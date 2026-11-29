'use client'

import { ALWAYS_ON, type CartDrawerConfig } from '@commerce/core/cart-upsell'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'
import type { ConfigPatch } from './editor-state'
import type { EditorPick } from './editor-tree'
import PanelAddons from './panel-addons'
import PanelDesign from './panel-design'
import PanelFooter from './panel-footer'
import PanelGeneral from './panel-general'
import PanelRewards from './panel-rewards'
import PanelTimer from './panel-timer'
import PanelUpsells from './panel-upsells'

type EditorPanelProps = {
  section: EditorPick
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

/**
 * The middle column (Upcart's): the section's name with Shown or Hidden, then its settings.
 * The switch that shows or hides it sits on its row in the tree.
 */
export default function EditorPanel({ section, config, onChange }: EditorPanelProps) {
  // Hooks
  const { editor: copy } = useCopy(cartUpsellContent)

  // Render logic
  const toggles = section !== 'design' && !ALWAYS_ON.has(section)
  const on = config.sections.some((s) => s.key === section && s.enabled)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h2 className="text-body-strong">
          {section === 'design' ? copy.designTab : copy.sections[section]}
        </h2>
        {toggles ? (
          <StatusChip tone={on ? 'success' : 'neutral'}>{on ? copy.shown : copy.hidden}</StatusChip>
        ) : null}
      </div>
      <PanelBody section={section} config={config} onChange={onChange} />
    </div>
  )
}

/** The selected section's settings (or the drawer's Design) for the middle column. */
function PanelBody({ section, config, onChange }: EditorPanelProps) {
  if (section === 'design') return <PanelDesign config={config} onChange={onChange} />
  if (section === 'rewards') return <PanelRewards config={config} onChange={onChange} />
  if (section === 'upsells') return <PanelUpsells config={config} onChange={onChange} />
  if (section === 'timer') return <PanelTimer config={config} onChange={onChange} />
  if (section === 'addons') return <PanelAddons config={config} onChange={onChange} />
  if (section === 'settings' || section === 'announcement' || section === 'lineItems') {
    return <PanelGeneral section={section} config={config} onChange={onChange} />
  }
  return <PanelFooter section={section} config={config} onChange={onChange} />
}
