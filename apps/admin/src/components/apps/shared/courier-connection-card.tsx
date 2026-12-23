'use client'

import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import Link from '@/components/layout/link'
import { routes } from '@/lib/routes'

type CourierConnectionRow = { label: string; value: string }

type CourierConnectionCardProps = {
  /** The courier id ("delhivery"): Edit opens its Connect page. */
  provider: string
  copy: { title: string; edit: string }
  /** Account, key, tracking updates and pickup, from the saved fields (secrets come masked). */
  rows: CourierConnectionRow[]
}

export type { CourierConnectionRow }

/** Figma 928:11256 "Connection": account, API key, tracking updates and pickup, with Edit. */
export default function CourierConnectionCard({
  provider,
  copy,
  rows,
}: CourierConnectionCardProps) {
  return (
    <DataCard
      title={copy.title}
      action={
        <Button
          variant="ghost"
          size="sm"
          nativeButton={false}
          render={<Link href={routes.apps.connect(provider)} />}
        >
          {copy.edit}
        </Button>
      }
      bodyClassName="flex flex-col gap-3"
    >
      <dl className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <div key={r.label} className="flex items-baseline justify-between gap-3">
            <dt className="text-caption text-muted-foreground">{r.label}</dt>
            <dd className="min-w-0 truncate text-right text-caption text-foreground">{r.value}</dd>
          </div>
        ))}
      </dl>
    </DataCard>
  )
}
