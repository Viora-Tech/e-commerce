'use client'

import { Pencil } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@commerce/ui/shadcn/select'
import Link from '@/components/layout/link'
import MarketsSection from '@/components/markets/markets-section'
import { onlineStoreContent } from '@/data/online-store'
import { useCopy } from '@/hooks/use-copy'

type PageTemplateCardProps = {
  /** Page alternates of the live theme (`page.<suffix>`). */
  suffixes: string[]
  value: string
  /** Customize on this page's template; none before the page is saved. */
  contentHref?: string | undefined
  onChange: (suffix: string) => void
}

const DEFAULT = '__default'

/**
 * Shopify's page Template: the label above with a small button on its right (here, Edit content
 * in Customize), then the template select.
 */
export default function PageTemplateCard({
  suffixes,
  value,
  contentHref,
  onChange,
}: PageTemplateCardProps) {
  // Hooks
  const {
    form: { template: copy },
  } = useCopy(onlineStoreContent)

  // Event handlers
  const handleChange = (next: unknown) => {
    if (typeof next === 'string') onChange(next === DEFAULT ? '' : next)
  }

  // Render logic
  const items = [
    { value: DEFAULT, label: copy.default },
    ...suffixes.map((s) => ({ value: s, label: s })),
  ]

  return (
    <MarketsSection
      title={copy.heading}
      size="side"
      className="p-4"
      action={
        contentHref ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={copy.editContent}
            title={copy.editContent}
            nativeButton={false}
            render={<Link href={contentHref} />}
          >
            <Pencil aria-hidden="true" />
          </Button>
        ) : null
      }
    >
      <Select items={items} value={value || DEFAULT} onValueChange={handleChange}>
        <SelectTrigger className="w-full" aria-label={copy.heading}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {items.map((i) => (
            <SelectItem key={i.value} value={i.value}>
              {i.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </MarketsSection>
  )
}
