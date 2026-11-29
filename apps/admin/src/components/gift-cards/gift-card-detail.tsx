'use client'

import { Pencil, SlidersHorizontal } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { useState } from 'react'
import { toast } from 'sonner'
import ActionMenu from '@/components/layout/action-menu'
import ConfirmDialog from '@/components/layout/confirm-dialog'
import PageColumns from '@/components/layout/page-columns'
import PageHeader from '@/components/layout/page-header'
import ProoflyPageBody from '@/components/layout/proofly-page-body'
import StatusLabel from '@/components/status/status-label'
import { giftCardDetailContent } from '@/data/gift-card-detail'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { routes } from '@/lib/routes'
import AdjustBalanceDialog from './adjust-balance-dialog'
import CustomerSection from './customer-section'
import GiftCardSummary from './gift-card-summary'
import GiftCardTimeline from './gift-card-timeline'
import NotesSection from './notes-section'
import SideSection from './side-section'
import UsageLimitDialog from './usage-limit-dialog'

export type GiftCardDetailData = NonNullable<Awaited<ReturnType<typeof api.giftCards.get>>>

type GiftCardDetailProps = { initial: GiftCardDetailData }

type Dialog = 'disable' | 'adjust' | 'usage' | null

/**
 * One gift card, laid out like Shopify's: the code ending as the title with its status,
 * Disable, More actions and Send gift card at the top; the summary, balances and timeline on
 * the left; Created by, Customer and Notes down the right.
 */
export default function GiftCardDetail({ initial }: GiftCardDetailProps) {
  // Hooks
  const copy = useCopy(giftCardDetailContent)
  const [card, setCard] = useState(initial)
  const [busy, setBusy] = useState<'toggle' | 'send' | null>(null)
  const [dialog, setDialog] = useState<Dialog>(null)

  // Helpers
  const reload = async () => {
    const next = await api.giftCards.get({ id: card.id })
    if (next) setCard(next)
  }

  const setDisabled = async (disabled: boolean) => {
    setBusy('toggle')
    try {
      await api.giftCards.setDisabled({ id: card.id, disabled })
      toast.success(disabled ? copy.disabled : copy.enabled)
      await reload()
    } catch {
      toast.error(copy.failed)
    } finally {
      setBusy(null)
    }
  }

  // Event handlers
  const handleToggle = () => {
    if (card.disabledAt) void setDisabled(false)
    else setDialog('disable')
  }

  const handleSend = async () => {
    setBusy('send')
    try {
      const r = await api.giftCards.resend({ id: card.id })
      const ok = r.find((d) => d.ok)
      if (ok) toast.success(copy.sent(ok.to))
      else toast.error(r[0]?.error ?? copy.sendFailed)
      await reload()
    } catch (err) {
      toast.error(errorText(err, copy.sendFailed))
    } finally {
      setBusy(null)
    }
  }

  const handleNote = async (note: string | null) => {
    try {
      await api.giftCards.update({ id: card.id, note })
      await reload()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
      throw err
    }
  }

  // Render logic
  const canSend = card.canResend && Boolean(card.recipientEmail || card.customerEmail)
  const createdBy =
    card.source === 'purchase'
      ? card.orderNumber
        ? copy.createdBy.purchase(card.orderNumber)
        : copy.createdBy.purchased
      : (card.createdBy ?? copy.createdBy.unknown)

  return (
    <ProoflyPageBody>
      <PageHeader
        title={card.lastCharacters}
        back={{ label: copy.breadcrumb, href: routes.products.giftCards() }}
        badges={<StatusLabel kind="giftCard" value={card.state} variant="soft" />}
        actions={
          <>
            <Button
              variant="outline"
              onClick={handleToggle}
              loading={busy === 'toggle'}
              disabled={busy !== null}
            >
              {card.disabledAt ? copy.enable : copy.disable}
            </Button>
            <ActionMenu
              label={copy.moreActions}
              trigger="button"
              variant="outline"
              items={[
                {
                  label: copy.adjust.title,
                  icon: Pencil,
                  disabled: Boolean(card.disabledAt),
                  onSelect: () => setDialog('adjust'),
                },
                {
                  label: copy.usage.title,
                  icon: SlidersHorizontal,
                  onSelect: () => setDialog('usage'),
                },
              ]}
            />
            <Button
              onClick={handleSend}
              loading={busy === 'send'}
              disabled={busy !== null || !canSend}
            >
              {copy.send}
            </Button>
          </>
        }
      />
      <PageColumns
        main={
          <div className="flex flex-col gap-6">
            <GiftCardSummary card={card} onChanged={reload} />
            <GiftCardTimeline transactions={card.transactions} deliveredAt={card.deliveredAt} />
          </div>
        }
        side={
          <div className="flex flex-col gap-4">
            <SideSection title={copy.createdBy.heading}>
              <p className="text-body text-foreground break-words">{createdBy}</p>
            </SideSection>
            <CustomerSection card={card} onChanged={reload} />
            <NotesSection note={card.note} onSave={handleNote} />
          </div>
        }
      />
      <ConfirmDialog
        tone="destructive"
        open={dialog === 'disable'}
        onOpenChange={(open) => !open && setDialog(null)}
        title={copy.confirmDisable.title}
        body={copy.confirmDisable.body}
        confirmLabel={copy.confirmDisable.confirm}
        cancelLabel={copy.confirmDisable.cancel}
        onConfirm={() => setDisabled(true)}
      />
      <AdjustBalanceDialog
        open={dialog === 'adjust'}
        onOpenChange={(open) => !open && setDialog(null)}
        card={card}
        onChanged={reload}
      />
      <UsageLimitDialog
        open={dialog === 'usage'}
        onOpenChange={(open) => !open && setDialog(null)}
        card={card}
        onChanged={reload}
      />
    </ProoflyPageBody>
  )
}
