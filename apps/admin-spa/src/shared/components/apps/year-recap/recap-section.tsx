import type { ReactNode } from 'react'
import DataCard from '@/components/layout/data-card'

type RecapSectionProps = {
  title: string
  help: string
  children: ReactNode
  bodyClassName?: string
}

/** One settings block of the Year recap page (Figma 1452:14366): words on the left, the card on the right. */
export default function RecapSection({ title, help, children, bodyClassName }: RecapSectionProps) {
  return (
    <section className="grid gap-3 border-t border-border pt-6 first:border-t-0 first:pt-0 lg:grid-cols-[18rem_1fr] lg:gap-8">
      <div className="flex flex-col gap-1">
        <h2 className="text-card-title font-semibold text-ink-strong">{title}</h2>
        <p className="text-body text-muted-foreground">{help}</p>
      </div>
      <DataCard bodyClassName={bodyClassName ?? 'flex flex-col gap-4'}>{children}</DataCard>
    </section>
  )
}
