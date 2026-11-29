'use client'

import {
  ALWAYS_ON,
  CART_SECTION_GROUPS,
  type CartDrawerSection,
  type CartSectionKey,
  SECTION_GROUP,
} from '@commerce/core/cart-upsell'
import { SortableList } from '@commerce/ui/sortable'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'

type EditorTreeProps = {
  sections: CartDrawerSection[]
  selected: CartSectionKey
  onSelect: (key: CartSectionKey) => void
  onChange: (sections: CartDrawerSection[]) => void
}

type Row = CartDrawerSection & { id: string }

/**
 * The section tree: General, Header, Content and Footer, each section with an On/Off pill and
 * a grip to reorder it inside its group. Clicking a row opens its settings.
 */
export default function EditorTree({ sections, selected, onSelect, onChange }: EditorTreeProps) {
  // Hooks
  const { editor: copy } = useCopy(cartUpsellContent)

  // Event handlers
  const handleReorder = (group: string, rows: Row[]) => {
    const next = CART_SECTION_GROUPS.flatMap((g) =>
      g === group
        ? rows.map(({ key, enabled }) => ({ key, enabled }))
        : sections.filter((s) => SECTION_GROUP[s.key] === g),
    )
    onChange(next)
  }

  const handleToggle = (key: CartSectionKey) => {
    onChange(sections.map((s) => (s.key === key ? { ...s, enabled: !s.enabled } : s)))
  }

  // Render logic
  return (
    <nav className="flex flex-col gap-4" aria-label={copy.title}>
      {CART_SECTION_GROUPS.map((group) => {
        const rows: Row[] = sections
          .filter((s) => SECTION_GROUP[s.key] === group)
          .map((s) => ({ ...s, id: s.key }))
        return (
          <div key={group} className="flex flex-col gap-1">
            <p className="px-2 text-caption font-medium text-muted-foreground">
              {copy.groups[group]}
            </p>
            <SortableList
              items={rows}
              onReorder={(next) => handleReorder(group, next)}
              getTitle={(r) => copy.sections[r.key]}
              labels={copy.sortable}
              className="flex flex-col gap-0.5"
              renderItem={(r, { handle }) => {
                const locked = ALWAYS_ON.has(r.key)
                const active = r.key === selected
                return (
                  <div
                    className={`group flex items-center gap-1 rounded-md pr-1 ${active ? 'bg-muted' : 'hover:bg-muted/60'}`}
                  >
                    <span className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                      {handle}
                    </span>
                    <button
                      type="button"
                      className="min-w-0 flex-1 truncate py-1.5 text-left text-body"
                      aria-current={active || undefined}
                      onClick={() => onSelect(r.key)}
                    >
                      {copy.sections[r.key]}
                    </button>
                    {locked ? null : (
                      <button
                        type="button"
                        aria-pressed={r.enabled}
                        aria-label={copy.toggle(copy.sections[r.key], r.enabled)}
                        onClick={() => handleToggle(r.key)}
                        className={`rounded-full px-2 py-0.5 text-caption font-medium transition-colors ${
                          r.enabled
                            ? 'bg-success/15 text-success'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {r.enabled ? copy.on : copy.off}
                      </button>
                    )}
                  </div>
                )
              }}
            />
          </div>
        )
      })}
    </nav>
  )
}
