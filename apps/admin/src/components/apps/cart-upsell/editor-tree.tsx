'use client'

import {
  ALWAYS_ON,
  CART_SECTION_GROUPS,
  type CartDrawerSection,
  type CartSectionKey,
  SECTION_GROUP,
} from '@commerce/core/cart-upsell'
import { Switch } from '@commerce/ui/shadcn/switch'
import { SortableList } from '@commerce/ui/sortable'
import { cartUpsellContent } from '@/data/cart-upsell'
import { useCopy } from '@/hooks/use-copy'

/** A section, or the drawer's Design (Upcart's first row under General). */
export type EditorPick = CartSectionKey | 'design'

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
 * The section tree (Upcart's and Shopify's): Design, then General, Header, Content and Footer,
 * each section with a grip on hover to reorder it inside its group and a switch to show or hide
 * it. Clicking a row opens its settings.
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
      <div className={rowClass(selected === 'design')}>
        <span className="w-6 shrink-0" />
        <button
          type="button"
          className="min-w-0 flex-1 truncate py-1.5 text-left text-body"
          aria-current={selected === 'design' || undefined}
          onClick={() => onSelect('design')}
        >
          {copy.designTab}
        </button>
      </div>
      {CART_SECTION_GROUPS.map((group) => {
        const rows: Row[] = sections
          .filter((s) => SECTION_GROUP[s.key] === group)
          .map((s) => ({ ...s, id: s.key }))
        return (
          <div key={group} className="flex flex-col gap-1">
            <p className="px-2 pb-0.5 text-caption font-medium text-muted-foreground">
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
                      {copy.sections[r.key]}
                    </button>
                    {locked ? null : (
                      <Switch
                        size="sm"
                        checked={r.enabled}
                        aria-label={copy.toggle(copy.sections[r.key], r.enabled)}
                        onCheckedChange={() => handleToggle(r.key)}
                      />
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
