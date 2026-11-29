'use client'

import type { CartDrawerConfig } from '@commerce/core/cart-upsell'
import { Input } from '@commerce/ui/shadcn/input'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import { cartUpsellExtrasContent } from '@/data/cart-upsell-extras'
import { useCopy } from '@/hooks/use-copy'
import EditorField from './editor-field'
import type { ConfigPatch } from './editor-state'

type PanelTimerProps = {
  config: CartDrawerConfig
  onChange: (patch: ConfigPatch) => void
}

type Timer = CartDrawerConfig['timer']

/**
 * The urgency timer: minutes, the text with `{time}`, and what happens at zero. It counts once
 * per shopper visit and holds nothing, so the help asks for honest words.
 */
export default function PanelTimer({ config, onChange }: PanelTimerProps) {
  // Hooks
  const { timer: copy } = useCopy(cartUpsellExtrasContent)

  // Event handlers
  const handle = (patch: Partial<Timer>) =>
    onChange((c) => ({ ...c, timer: { ...c.timer, ...patch } }))

  const handleEnd = (v: string[]) => {
    const next = v[0]
    if (next === 'hide' || next === 'text') handle({ end: next })
  }

  // Render logic
  const t = config.timer
  return (
    <div className="flex flex-col gap-4">
      <p className="rounded-md bg-muted px-3 py-2 text-caption text-muted-foreground">
        {copy.intro}
      </p>
      <EditorField id="cu-timer-min" label={copy.minutes}>
        <Input
          id="cu-timer-min"
          type="number"
          min={1}
          max={60}
          value={t.minutes}
          onChange={(e) =>
            handle({ minutes: Math.min(60, Math.max(1, Math.round(Number(e.target.value) || 1))) })
          }
        />
      </EditorField>
      <EditorField id="cu-timer-text" label={copy.text} help={copy.textHelp}>
        <Input
          id="cu-timer-text"
          maxLength={120}
          value={t.text}
          onChange={(e) => handle({ text: e.target.value })}
        />
      </EditorField>
      <EditorField id="cu-timer-end" label={copy.end}>
        <ToggleGroup
          variant="segmented"
          aria-label={copy.end}
          value={[t.end]}
          onValueChange={handleEnd}
        >
          <ToggleGroupItem value="hide" className="px-3">
            {copy.hide}
          </ToggleGroupItem>
          <ToggleGroupItem value="text" className="px-3">
            {copy.showText}
          </ToggleGroupItem>
        </ToggleGroup>
      </EditorField>
      {t.end === 'text' ? (
        <EditorField id="cu-timer-endtext" label={copy.endText}>
          <Input
            id="cu-timer-endtext"
            maxLength={120}
            value={t.endText}
            onChange={(e) => handle({ endText: e.target.value })}
          />
        </EditorField>
      ) : null}
    </div>
  )
}
