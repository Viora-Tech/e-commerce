'use client'

import { cn } from '@commerce/ui/lib/utils'
import { Kbd } from '@commerce/ui/shadcn/kbd'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { modKey } from '@/lib/assistant-events'
import { SHORTCUTS, type ShortcutGroup } from '@/lib/customize-shortcuts'

const GROUPS: readonly ShortcutGroup[] = ['general', 'editing', 'view']

/**
 * Every editor shortcut (`lib/customize-shortcuts.ts`) in three groups, General, Editing and View,
 * split by thin lines (Figma "Editor sidebars · Shopify copy", frame 19): its name on the left and
 * each key in its own small grey key cap on the right. Shared by the Help panel and the shortcuts
 * dialog.
 */
export default function ShortcutList() {
  // Hooks
  const copy = useCopy(customizeContent.help)

  // Render logic
  const mod = modKey()

  return (
    <div className="flex flex-col">
      {GROUPS.map((group, index) => (
        <section
          key={group}
          className={cn('flex flex-col gap-2', index > 0 && 'mt-3 border-t border-border pt-3')}
        >
          <h3 className="text-caption font-medium text-muted-foreground">{copy.groups[group]}</h3>
          <dl className="flex flex-col gap-2">
            {SHORTCUTS.filter((s) => s.group === group).map(({ id, keys }) => (
              <div key={id} className="flex min-h-6 items-center gap-2">
                <dt className="min-w-0 flex-1 truncate text-caption leading-[1.1875rem] font-normal text-foreground">
                  {copy.keys[id]}
                </dt>
                <dd className="flex shrink-0 items-center gap-1">
                  {keys(mod)
                    .split(' ')
                    .map((key) => (
                      <Kbd key={key}>{key}</Kbd>
                    ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  )
}
