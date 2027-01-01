'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'

type PanelNotesProps = {
  /** Upcart's Recommendations (the empty cart's products) or Additional notes. */
  section: 'recommendations' | 'notes'
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

const INTRO = 'rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground'

/**
 * Two small modules: Recommendations (the heading over the products an empty cart shows) and
 * Additional notes (the note box's title and placeholder; checkout's order note starts with it).
 */
export default function PanelNotes({ section, config, onChange }: PanelNotesProps) {
  // Hooks
  const copy = useCopy(cartUpsellEditorContent)

  // Event handlers
  const handle = (patch: Partial<CartDrawerConfig['notes']>) =>
    onChange((c) => ({ ...c, notes: { ...c.notes, ...patch } }))

  // Early returns
  if (section === 'recommendations') {
    return (
      <div className="flex flex-col gap-4">
        <p className={INTRO}>{copy.recommendations.intro}</p>
        <EditorField id="cu-recs-title" label={copy.recommendations.title}>
          <Input
            id="cu-recs-title"
            maxLength={60}
            value={config.upsells.emptyTitle}
            onChange={(e) =>
              onChange((c) => ({ ...c, upsells: { ...c.upsells, emptyTitle: e.target.value } }))
            }
          />
        </EditorField>
      </div>
    )
  }

  // Render logic
  return (
    <div className="flex flex-col gap-4">
      <p className={INTRO}>{copy.notes.intro}</p>
      <EditorField id="cu-notes-title" label={copy.notes.title}>
        <Input
          id="cu-notes-title"
          maxLength={80}
          value={config.notes.title}
          onChange={(e) => handle({ title: e.target.value })}
        />
      </EditorField>
      <EditorField id="cu-notes-placeholder" label={copy.notes.placeholder}>
        <Input
          id="cu-notes-placeholder"
          maxLength={120}
          value={config.notes.placeholder}
          onChange={(e) => handle({ placeholder: e.target.value })}
        />
      </EditorField>
    </div>
  )
}
