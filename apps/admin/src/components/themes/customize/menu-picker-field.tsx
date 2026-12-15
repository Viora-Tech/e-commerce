'use client'

import { ExternalLink } from '@commerce/ui/icons'
import { cn } from '@commerce/ui/lib/utils'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import Link from 'next/link'
import { customizeContent } from '@/data/customize'
import { useCopy } from '@/hooks/use-copy'
import { CHROME_FOCUS } from '@/lib/customize-chrome'
import { FIELD_CONTROL } from '@/lib/customize-field-styles'
import { useStoreMenus } from '@/lib/customize-store-menus'
import { routes } from '@/lib/routes'

type MenuPickerFieldProps = {
  id?: string | undefined
  value: string | undefined
  onChange: (handle: string) => void
  readOnly?: boolean | undefined
}

/**
 * A footer Menu block's menu, Shopify's way: pick one of the store's menus by name (saved as its
 * handle); its links are never edited here, "Edit menu" opens it in Content → Menus.
 */
export default function MenuPickerField({ id, value, onChange, readOnly }: MenuPickerFieldProps) {
  // Hooks
  const copy = useCopy(customizeContent.menuPicker)
  const store = useStoreMenus()

  // Render logic
  const menus = store?.menus ?? []
  const items = Object.fromEntries(menus.map((m) => [m.handle, m.title]))
  const current = menus.find((m) => m.handle === value)

  return (
    <div className="flex flex-col gap-1.5">
      <Select
        items={items}
        value={value ?? null}
        disabled={readOnly || menus.length === 0}
        onValueChange={(v) => typeof v === 'string' && onChange(v)}
      >
        <SelectTrigger id={id} className={cn(FIELD_CONTROL, 'w-full')}>
          <SelectValue placeholder={store ? copy.none : copy.loading} />
        </SelectTrigger>
        <SelectContent>
          {menus.map((m) => (
            <SelectItem key={m.handle} value={m.handle}>
              {m.title}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {current ? (
        <Link
          href={routes.content.menu(current.id)}
          target="_blank"
          className={cn(
            'flex w-fit items-center gap-1 rounded-sm text-xs font-medium text-link hover:underline',
            CHROME_FOCUS,
          )}
        >
          {copy.edit}
          <ExternalLink aria-hidden className="size-3" />
        </Link>
      ) : null}
      <p className="text-xs leading-[1.0625rem] text-muted-foreground">{copy.hint}</p>
    </div>
  )
}
