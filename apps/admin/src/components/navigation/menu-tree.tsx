'use client'

import { MENU_MAX_LEVELS } from '@commerce/core/navigation-tree'
import { SortableTree, type SortableTreeLabels } from '@commerce/ui/sortable'
import { findNode } from '@commerce/ui/sortable/tree'
import { MENU_INDENT_REM, type MenuItem, menusContent } from '@/data/menus'
import { useCopy } from '@/hooks/use-copy'
import type { MenuLinkProblem } from './link-problems'
import MenuAddRow from './menu-add-row'
import type { ItemErrors } from './menu-item-check'
import MenuRowContent from './menu-row-content'

type MenuTreeProps = {
  items: MenuItem[]
  onChange: (items: MenuItem[]) => void
  /** Items open in the inline editor, and the one that just opened (its label takes focus). */
  editing: string[]
  focusId: string | null
  errors: ReadonlyMap<string, ItemErrors>
  pickedTitles: ReadonlyMap<string, string>
  onEdit: (id: string) => void
  onItemChange: (item: MenuItem, pickedTitle?: string) => void
  onDone: (id: string) => void
  onRemove: (id: string) => void
  /** Adds an item in place, open in the editor; null adds at the top level. */
  onAdd: (parentId: string | null) => void
  /** Broken or hidden links by item id, from the link check. */
  problems?: ReadonlyMap<string, MenuLinkProblem> | undefined
}

/** Broken links hidden inside a closed parent, so it shows a marker instead of opening. */
function nestedProblems(
  items: MenuItem[],
  id: string,
  problems: ReadonlyMap<string, MenuLinkProblem> | undefined,
): number {
  const count = (nodes: MenuItem[]): number =>
    nodes.reduce((n, node) => n + (problems?.has(node.id) ? 1 : 0) + count(node.children ?? []), 0)
  return problems?.size ? count(findNode(items, id)?.children ?? []) : 0
}

/** The nestable, draggable list of menu items (Shopify's menu editor), on the shared SortableTree. */
export default function MenuTree({
  items,
  onChange,
  editing,
  focusId,
  errors,
  pickedTitles,
  onEdit,
  onItemChange,
  onDone,
  onRemove,
  onAdd,
  problems,
}: MenuTreeProps) {
  // Hooks
  const copy = useCopy(menusContent)
  const labels: SortableTreeLabels = { ...copy.a11y, handle: copy.item.drag }

  // Render logic
  return (
    <>
      <SortableTree
        items={items}
        onChange={onChange}
        getTitle={(item) => item.title}
        labels={labels}
        maxLevels={MENU_MAX_LEVELS}
        indentRem={MENU_INDENT_REM}
        startCollapsed
        renderRow={(row) => (
          <MenuRowContent
            item={row.item as MenuItem}
            depth={row.depth}
            state={row.state}
            carried={row.carried}
            hasChildren={row.hasChildren}
            collapsed={row.collapsed}
            grip={row.handle}
            problem={problems?.get(row.item.id)}
            nestedProblems={row.collapsed ? nestedProblems(items, row.item.id, problems) : 0}
            editing={row.state !== 'overlay' && editing.includes(row.item.id)}
            errors={errors.get(row.item.id)}
            pickedTitle={pickedTitles.get(row.item.id)}
            autoFocus={focusId === row.item.id}
            onToggle={row.onToggle}
            onEdit={() => onEdit(row.item.id)}
            onRemove={() => onRemove(row.item.id)}
            onChange={onItemChange}
            onDone={() => onDone(row.item.id)}
          />
        )}
        renderAfterGroup={(parent) => (
          <MenuAddRow
            parentTitle={parent.item.title}
            depth={parent.depth + 1}
            onAdd={() => onAdd(parent.id)}
          />
        )}
      />
      <ul>
        <MenuAddRow parentTitle={null} depth={0} onAdd={() => onAdd(null)} />
      </ul>
    </>
  )
}
