'use client'

import {
  CART_SECTION_GROUPS,
  type CartDrawerSection,
  type CartSectionKey,
  SECTION_GROUP,
} from '@commerce/core/cart-upsell'
import { EyeOff } from '@commerce/ui/icons'
import { SortableList } from '@commerce/ui/sortable'
import { cartUpsellContent } from '@/data/cart-upsell'
import { cartUpsellEditorContent } from '@/data/cart-upsell-editor'
import { useCopy } from '@/hooks/use-copy'

/** A section, the drawer's Design (first under General) or the Custom code settings (last). */
export type EditorPick = CartSectionKey | 'design' | 'code'

type EditorTreeProps = {
  sections: CartDrawerSection[]
  selected: EditorPick
  onSelect: (key: EditorPick) => void
  onChange: (sections: CartDrawerSection[]) => void
}

type Row = CartDrawerSection & { id: string }

/** A row's look: the selected row filled, the rest on hover. */
const rowClass = (active: boolean) =>
  `group flex items-center gap-1 rounded-md pr-2 ${active ? 'bg-muted' : 'hover:bg-muted/60'}`

/**
 * Upcart's module list: General (Design, Header), Body and Footer, each module with a grip on
 * hover to reorder it inside its group and an eye-slash when it is off (Enable and Disable sit
 * on the module's own page), then Settings (Custom code) at the bottom.
 */
export default function EditorTree({ sections, selected, onSelect, onChange }: EditorTreeProps) {
  // Hooks
  const { editor: base } = useCopy(cartUpsellContent)
  const copy = useCopy(cartUpsellEditorContent)

  // Event handlers
  const handleReorder = (group: string, rows: Row[]) => {
    const next = CART_SECTION_GROUPS.flatMap((g) =>
      g === group
        ? rows.map(({ key, enabled }) => ({ key, enabled }))
        : sections.filter((s) => SECTION_GROUP[s.key] === g),
    )
    onChange(next)
  }

  // Render logic
  const plainRow = (pick: 'design' | 'code') => (
    <div className={rowClass(selected === pick)}>
      <span className="w-6 shrink-0" />
      <button
        type="button"
        className="min-w-0 flex-1 truncate py-1.5 text-left text-body"
        aria-current={selected === pick || undefined}
        onClick={() => onSelect(pick)}
      >
        {copy.sections[pick]}
      </button>
    </div>
  )

  return (
    <nav className="flex flex-col gap-4" aria-label={base.title}>
      {CART_SECTION_GROUPS.map((group) => {
        const rows: Row[] = sections
          .filter((s) => SECTION_GROUP[s.key] === group)
          .map((s) => ({ ...s, id: s.key }))
        return (
          <div key={group} className="flex flex-col gap-0.5">
            <p className="px-2 pb-0.5 text-caption font-medium text-muted-foreground">
              {copy.groups[group]}
            </p>
            {group === 'general' ? plainRow('design') : null}
            <SortableList
              items={rows}
              onReorder={(next) => handleReorder(group, next)}
              getTitle={(r) => copy.sections[r.key]}
              labels={base.sortable}
              className="flex flex-col gap-0.5"
              renderItem={(r, { handle }) => {
                const active = r.key === selected
                const name = copy.sections[r.key]
                return (
                  <div className={rowClass(active)}>
                    <span className="flex w-6 shrink-0 justify-center opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      {handle}
                    </span>
                    <button
                      type="button"
                      className={`min-w-0 flex-1 truncate py-1.5 text-left text-body ${
                        r.enabled ? '' : 'text-muted-foreground'
                      }`}
                      aria-current={active || undefined}
                      onClick={() => onSelect(r.key)}
                    >
                      {name}
                    </button>
                    {r.enabled ? null : (
                      <EyeOff
                        aria-label={copy.hiddenIcon(name)}
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                    )}
                  </div>
                )
              }}
            />
          </div>
        )
      })}
      <div className="flex flex-col gap-0.5 border-t border-line pt-3">{plainRow('code')}</div>
    </nav>
  )
}
