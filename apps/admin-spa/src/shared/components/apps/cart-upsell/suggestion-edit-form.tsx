'use client'

import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import Link from '@/components/layout/link'
import NoticeBar from '@/components/layout/notice-bar'
import { cartUpsellSuggestionsContent } from '@/data/cart-upsell-suggestions'
import { useCopy, useFormat } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { useRouter } from '@/lib/navigation'
import SuggestionLeftOutCard, { type LeftOut } from './suggestion-left-out-card'
import type { EditedPick } from './suggestion-pick-row'
import SuggestionPicksCard from './suggestion-picks-card'
import { SUGGESTIONS_HREF, type SuggestionProduct } from './suggestions-types'

type SuggestionEditFormProps = {
  suggestion: SuggestionProduct
  picking: boolean
  /** What picking again costs; null when it is not known yet or the credits do not cover it. */
  credits: number | null
  onPickAgain: () => Promise<void>
}

/** One product's picks being changed: the list, what was left out, then Save and approve. */
export default function SuggestionEditForm({
  suggestion,
  picking,
  credits,
  onPickAgain,
}: SuggestionEditFormProps) {
  // Hooks
  const { edit: copy, failed } = useCopy(cartUpsellSuggestionsContent)
  const f = useFormat()
  const router = useRouter()
  const [picks, setPicks] = useState<EditedPick[]>(() =>
    suggestion.picks.map((p) => ({
      id: p.productId,
      title: p.title,
      imageUrl: p.imageUrl,
      reason: p.reason,
    })),
  )
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)

  // Event handlers
  const handleAddAnyway = (item: LeftOut) =>
    setPicks([
      ...picks,
      { id: item.productId, title: item.title, imageUrl: item.imageUrl, reason: '' },
    ])
  const run = async (work: () => Promise<string>) => {
    setSaving(true)
    try {
      toast.success(await work())
      router.push(SUGGESTIONS_HREF)
    } catch (err) {
      toast.error(errorText(err, failed))
      setSaving(false)
    }
  }
  const handleSave = () =>
    run(async () => {
      const productIds = picks.map((p) => p.id)
      await api.cartUpsell.saveSuggestion({ productId: suggestion.productId, productIds })
      return productIds.length > 0 ? copy.saved : copy.savedEmpty
    })
  const handleKeep = () =>
    run(async () => {
      await api.cartUpsell.keepApprovedSuggestion({ productId: suggestion.productId })
      return copy.kept
    })

  // Render logic
  const busy = picking || saving
  const left = suggestion.leftOut.filter((l) => !picks.some((p) => p.id === l.productId))
  const again = copy.againDialog
  return (
    <>
      {suggestion.hasNewer ? (
        <NoticeBar
          action={
            <Button variant="outline" size="sm" disabled={busy} onClick={handleKeep}>
              {copy.keep}
            </Button>
          }
        >
          {copy.newer}
        </NoticeBar>
      ) : null}
      {suggestion.check ? <NoticeBar>{copy.check(suggestion.check)}</NoticeBar> : null}
      <SuggestionPicksCard
        productId={suggestion.productId}
        title={suggestion.title}
        picks={picks}
        picking={picking}
        busy={busy}
        onChange={setPicks}
        onPickAgain={credits === null ? undefined : () => setAsking(true)}
      />
      {left.length > 0 ? (
        <SuggestionLeftOutCard
          items={left}
          count={picks.length}
          disabled={busy}
          onAdd={handleAddAnyway}
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button loading={saving} disabled={picking} onClick={handleSave}>
          {picks.length > 0 ? copy.save : copy.saveEmpty}
        </Button>
        <Button variant="outline" nativeButton={false} render={<Link href={SUGGESTIONS_HREF} />}>
          {copy.cancel}
        </Button>
      </div>
      <ConfirmDialog
        open={asking}
        tone="default"
        title={again.title}
        body={again.body(again.credits(f.number(credits ?? 0), credits === 1))}
        confirmLabel={again.confirm}
        onOpenChange={setAsking}
        onConfirm={onPickAgain}
      />
    </>
  )
}
