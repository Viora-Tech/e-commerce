'use client'

import type { CampaignSummary } from '@commerce/core'
import { BarChart3, ExternalLink } from '@commerce/ui/icons'
import { Alert, AlertTitle } from '@commerce/ui/shadcn/alert'
import { Button } from '@commerce/ui/shadcn/button'
import DataCard from '@/components/layout/data-card'
import KeyValueList from '@/components/layout/key-value-list'
import { metaAdsContent } from '@/data/meta-ads'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { perRupeeText } from '@/lib/meta-ads'

type CampaignHintCardProps = { campaign: CampaignSummary; adsManagerHref: string }

const TONE = { raise: 'success', keep: 'info', lower: 'danger', not_enough: 'info' } as const

/** One campaign's "Budget hint" (last 7 days): what to try, and a link to change it in Ads Manager. */
export default function CampaignHintCard({ campaign, adsManagerHref }: CampaignHintCardProps) {
  // Hooks
  const copy = useCopy(metaAdsContent)
  const f = useFormat()

  // Render logic
  const h = copy.hints
  const { hint, hintFigures } = campaign
  const v = perRupeeText(hintFigures.returnPerRupee, f.money, copy.none)
  const body =
    hint === 'raise'
      ? h.body.raise(v, hintFigures.orders)
      : hint === 'keep'
        ? h.body.keep(v, hintFigures.orders)
        : hint === 'lower'
          ? h.body.lower(v)
          : h.body.not_enough(hintFigures.orders)

  return (
    <DataCard title={h.titleOne} bodyClassName="flex flex-col gap-3">
      <Alert tone={TONE[hint]}>
        <BarChart3 />
        <AlertTitle>{h.heading[hint]}</AlertTitle>
      </Alert>
      <p className="text-body text-foreground">{body}</p>
      <KeyValueList
        variant="grid"
        rows={[
          {
            label: h.budgetNow,
            value: campaign.dailyBudgetPaise
              ? f.moneyWhole(campaign.dailyBudgetPaise)
              : h.budgetOnAdSets,
          },
          {
            label: h.tryBudget,
            value: campaign.suggestedBudgetPaise
              ? h.perDay(f.moneyWhole(campaign.suggestedBudgetPaise))
              : '',
            hidden: !campaign.suggestedBudgetPaise,
          },
          { label: h.slowly, value: h.slowlyValue, tone: 'muted' },
        ]}
      />
      <Button
        variant="secondary"
        nativeButton={false}
        render={<a href={adsManagerHref} target="_blank" rel="noreferrer" />}
      >
        <ExternalLink data-icon="inline-start" />
        {h.change}
      </Button>
      <p className="text-caption text-muted-foreground">{h.only}</p>
    </DataCard>
  )
}
