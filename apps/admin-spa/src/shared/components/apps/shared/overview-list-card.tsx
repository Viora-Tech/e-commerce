/**
 * SOURCE OF TRUTH KEYWORDS: OverviewListCard, OverviewList
 * WHAT:  one list card on a provider app's Overview: what the app can do (green ticks), what it
 *        cannot do yet (info marks), or plain bullets.
 * WHY:   ProviderOverviewPage and the app-frame AppOverviewPage draw the same lists.
 * WHERE: components/apps/shared/{provider-overview-page,app-overview-page}.tsx.
 */
import { CircleCheck, InfoIcon } from '@commerce/ui/icons'
import DataCard from '@/components/layout/data-card'

export type OverviewList = {
  heading: string
  items: string[]
  bulleted?: boolean
  /** Every item is something the app cannot do yet: an info mark, muted, never a green tick. */
  unavailable?: boolean | undefined
  /** What the provider cannot do yet, under the list with an info mark (Figma "Delhivery · Overview"). */
  notAvailable?: string[] | undefined
}

type OverviewListCardProps = { list: OverviewList }

export default function OverviewListCard({ list }: OverviewListCardProps) {
  return (
    <DataCard title={list.heading}>
      <ul className={list.bulleted ? 'flex list-disc flex-col gap-2 pl-5' : 'flex flex-col gap-2'}>
        {list.items.map((item) => (
          <li
            key={item}
            className={
              list.bulleted
                ? 'text-body text-muted-foreground'
                : list.unavailable
                  ? 'flex items-start gap-2 text-body text-muted-foreground'
                  : 'flex items-start gap-2 text-body text-foreground'
            }
          >
            {list.bulleted ? null : list.unavailable ? (
              <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            ) : (
              <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
            )}
            {item}
          </li>
        ))}
        {(list.notAvailable ?? []).map((item) => (
          <li key={item} className="flex items-start gap-2 text-body text-muted-foreground">
            <InfoIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {item}
          </li>
        ))}
      </ul>
    </DataCard>
  )
}
