'use client'

import { NativeSelect, NativeSelectOption } from '@commerce/ui/shadcn/native-select'
import { ToggleGroup, ToggleGroupItem } from '@commerce/ui/shadcn/toggle-group'
import type { CheckoutIconName } from '@/components/checkout/checkout-icon'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { returnsPageContent } from '@/data/returns-page'
import {
  CK_INPUT,
  CK_INPUT_HEIGHT,
  CK_LABEL,
  CK_PANEL,
  CK_PICKED,
  CK_UNPICKED,
} from '@/lib/checkout-classes'
import type { ReturnsItem, ReturnsKind, ReturnsOrderView } from '@/lib/returns-choices'
import { needsVideo, type ReturnsDraft } from '@/lib/returns-draft'
import ReturnsUploads from './returns-uploads'

type ReturnsWhatProps = {
  view: ReturnsOrderView
  picked: ReturnsItem[]
  kinds: ReturnsKind[]
  draft: ReturnsDraft
  disabled: boolean
  onDraft: (patch: Partial<ReturnsDraft>) => void
  onBusy: (busy: boolean) => void
}

const copy = returnsPageContent.what
const ALL: { kind: ReturnsKind; icon: CheckoutIconName }[] = [
  { kind: 'refund', icon: 'refresh' },
  { kind: 'exchange', icon: 'arrow' },
  { kind: 'warranty', icon: 'shield' },
]
const SELECT = `w-full *:data-[slot=native-select]:h-13 *:data-[slot=native-select]:rounded-ck *:data-[slot=native-select]:border-ck-line *:data-[slot=native-select]:bg-ck-field *:data-[slot=native-select]:px-3.5 *:data-[slot=native-select]:text-[1rem] *:data-[slot=native-select]:text-ck-ink lg:*:data-[slot=native-select]:text-[0.9375rem]`
const CARD =
  'flex h-auto! min-h-20 flex-1 flex-col items-start! justify-start! gap-1.5 rounded-ck! border p-3.5! text-left whitespace-normal! text-ck-ink! hover:bg-transparent! data-pressed:bg-ck-accent-soft! disabled:opacity-50'

/** Step 4 (Figma 1418:316): refund, exchange or warranty, then the reason and the proof. */
export default function ReturnsWhat({
  view,
  picked,
  kinds,
  draft,
  disabled,
  onDraft,
  onBusy,
}: ReturnsWhatProps) {
  // Event handlers
  const handleKind = (v: string[]) => {
    const kind = v[0] as ReturnsKind | undefined
    if (kind) onDraft({ kind })
  }

  // Render logic
  const only = picked.length === 1 ? picked[0] : undefined

  return (
    <div className="flex flex-col gap-5">
      <ToggleGroup
        value={draft.kind ? [draft.kind] : []}
        onValueChange={handleKind}
        aria-label={returnsPageContent.what.title}
        className="grid! w-full grid-cols-3 gap-2.5"
      >
        {ALL.map((k) => (
          <ToggleGroupItem
            key={k.kind}
            value={k.kind}
            disabled={disabled || !kinds.includes(k.kind)}
            className={`${CARD} ${draft.kind === k.kind ? CK_PICKED : CK_UNPICKED}`}
          >
            <CheckoutIcon name={k.icon} className="size-5.5 text-ck-accent-lift" />
            <span className="text-[0.875rem] font-semibold">{copy.kinds[k.kind].title}</span>
            <span className="hidden text-[0.6875rem] text-ck-muted sm:block">
              {copy.kinds[k.kind].body}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {picked.length > 1 ? (
        <p className="text-[0.8125rem] text-ck-muted">{copy.oneItemOnly}</p>
      ) : null}

      {draft.kind ? (
        <div className={`${CK_PANEL} flex flex-col gap-4 p-4 sm:p-5`}>
          {draft.kind === 'refund' ? (
            <label className="flex flex-col gap-2" htmlFor="returns-reason">
              <span className={CK_LABEL}>{copy.reason}</span>
              <NativeSelect
                id="returns-reason"
                className={SELECT}
                value={draft.reason}
                disabled={disabled}
                onChange={(e) => onDraft({ reason: e.target.value })}
              >
                <NativeSelectOption value="">{copy.reasonPick}</NativeSelectOption>
                {view.reasons.map((r) => (
                  <NativeSelectOption key={r.code} value={r.code}>
                    {r.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          ) : null}
          {draft.kind === 'exchange' && only ? (
            <label className="flex flex-col gap-2" htmlFor="returns-swap">
              <span className={CK_LABEL}>{copy.swapTo}</span>
              <NativeSelect
                id="returns-swap"
                className={SELECT}
                value={draft.variantId}
                disabled={disabled}
                onChange={(e) => onDraft({ variantId: e.target.value })}
              >
                <NativeSelectOption value="">{copy.swapPick}</NativeSelectOption>
                {only.swaps.map((s) => (
                  <NativeSelectOption key={s.variantId} value={s.variantId}>
                    {s.title}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          ) : null}
          {draft.kind === 'warranty' ? (
            <label className="flex flex-col gap-2" htmlFor="returns-problem">
              <span className={CK_LABEL}>{copy.problem}</span>
              <NativeSelect
                id="returns-problem"
                className={SELECT}
                value={draft.problem}
                disabled={disabled}
                onChange={(e) => onDraft({ problem: e.target.value })}
              >
                <NativeSelectOption value="">{copy.problemPick}</NativeSelectOption>
                {view.problems.map((p) => (
                  <NativeSelectOption key={p.code} value={p.code}>
                    {p.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
          ) : null}
          {draft.kind === 'warranty' && only?.warranty?.askSerial ? (
            <label className="flex flex-col gap-2">
              <span className={CK_LABEL}>{copy.serial}</span>
              <input
                className={`${CK_INPUT} ${CK_INPUT_HEIGHT} font-mono slashed-zero`}
                value={draft.serial}
                maxLength={100}
                autoComplete="off"
                disabled={disabled}
                onChange={(e) => onDraft({ serial: e.target.value })}
              />
              <span className="text-[0.75rem] text-ck-muted">{copy.serialHint}</span>
            </label>
          ) : null}
          {draft.kind !== 'exchange' ? (
            <ReturnsUploads
              files={draft.files}
              videoRequired={needsVideo(draft, view.videoReasons)}
              photosRequired={draft.kind === 'refund'}
              withVideo
              disabled={disabled}
              onChange={(files) => onDraft({ files })}
              onBusy={onBusy}
            />
          ) : null}
          <label className="flex flex-col gap-2">
            <span className={CK_LABEL}>
              {draft.kind === 'refund' ? copy.noteRequired : copy.note}
            </span>
            <textarea
              className={`${CK_INPUT} min-h-20 py-3`}
              rows={3}
              maxLength={1000}
              value={draft.note}
              disabled={disabled}
              onChange={(e) => onDraft({ note: e.target.value })}
            />
          </label>
        </div>
      ) : null}
    </div>
  )
}
