'use client'

import { ALWAYS_ON, type CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Button } from '@commerce/ui/shadcn/button'
import StatusChip from '@/components/layout/status-chip'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'
import type { ConfigPatch } from './editor-state'
import type { EditorPick } from './editor-tree'
import PanelAddons from './panel-addons'
import PanelCode from './panel-code'
import PanelDesign from './panel-design'
import PanelFooter from './panel-footer'
import PanelGeneral from './panel-general'
import PanelNotes from './panel-notes'
import PanelRewards from './panel-rewards'
import PanelTimer from './panel-timer'
import PanelUpsells from './panel-upsells'

type EditorPanelProps = {
  section: EditorPick
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

/**
 * The middle column (Upcart's module page): the module's name with Active or Disabled and an
 * Enable or Disable button on the right, then its settings.
 */
export default function EditorPanel({ section, config, onChange }: EditorPanelProps) {
  // Hooks
  const copy = useCopy(cartUpsellEditorContent)

  // Event handlers
  const handleToggle = () =>
    onChange((c) => ({
      ...c,
      sections: c.sections.map((s) => (s.key === section ? { ...s, enabled: !s.enabled } : s)),
    }))

  // Render logic
  const module = section !== 'design' && section !== 'code'
  const locked = module && ALWAYS_ON.has(section)
  const on = config.sections.some((s) => s.key === section && s.enabled)
  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-8 items-center gap-2">
        <h2 className="text-body-strong">{copy.sections[section]}</h2>
        {module ? (
          <StatusChip tone={on ? 'success' : 'neutral'}>
            {locked ? copy.module.alwaysOn : on ? copy.module.active : copy.module.disabled}
          </StatusChip>
        ) : null}
        {module && !locked ? (
          <Button
            size="sm"
            variant={on ? 'outline' : 'default'}
            className="ml-auto"
            onClick={handleToggle}
          >
            {on ? copy.module.disable : copy.module.enable}
          </Button>
        ) : null}
      </div>
      <PanelBody section={section} config={config} onChange={onChange} />
    </div>
  )
}

/** The selected module's settings (or the drawer's Design, or Custom code). */
function PanelBody({ section, config, onChange }: EditorPanelProps) {
  if (section === 'design') return <PanelDesign config={config} onChange={onChange} />
  if (section === 'code') return <PanelCode config={config} onChange={onChange} />
  if (section === 'rewards') return <PanelRewards config={config} onChange={onChange} />
  if (section === 'upsells') return <PanelUpsells config={config} onChange={onChange} />
  if (section === 'timer') return <PanelTimer config={config} onChange={onChange} />
  if (section === 'addons') return <PanelAddons config={config} onChange={onChange} />
  if (section === 'recommendations' || section === 'notes') {
    return <PanelNotes section={section} config={config} onChange={onChange} />
  }
  if (section === 'settings' || section === 'announcement' || section === 'lineItems') {
    return <PanelGeneral section={section} config={config} onChange={onChange} />
  }
  return <PanelFooter section={section} config={config} onChange={onChange} />
}
