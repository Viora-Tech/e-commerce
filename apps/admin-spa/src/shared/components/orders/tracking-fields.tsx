'use client'

import {
  awbFromTrackingUrl,
  COURIERS,
  type Courier,
  type CourierId,
  courierById,
  courierMatches,
  detectCourier,
  isTrackingLink,
  resolveTracking,
  trackingUrlFor,
} from '@commerce/core/tracking-numbers'
import { cn } from '@commerce/ui/lib/utils'
import { Button } from '@commerce/ui/shadcn/button'
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@commerce/ui/shadcn/combobox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import type { ReactNode } from 'react'
import { orderDetailContent } from '@/data/order-detail'
import { useCopy } from '@/hooks/use-copy'

export type TrackingDraft = {
  trackingNumber: string
  courierId: CourierId
  /** True once the merchant picked a courier themselves; detection then stops overriding it. */
  picked: boolean
  /** What the merchant typed when the courier is "Other". */
  otherName: string
  /** "Other" courier's own tracking page, typed by the merchant (optional). */
  otherUrl?: string | undefined
  /** The link pasted as the number: kept with a picked courier too, gone once the number changes. */
  pastedUrl?: string | undefined
  /** The courier name came from the link (RapidShyp), so another link may change it. */
  linkNamed?: boolean | undefined
}

export const EMPTY_TRACKING: TrackingDraft = {
  trackingNumber: '',
  courierId: 'other',
  picked: false,
  otherName: '',
}

type TrackingFieldsProps = {
  value: TrackingDraft
  onChange: (next: TrackingDraft) => void
  /** Overrides the tracking number placeholder (Add tracking, where the number is required). */
  placeholder?: string
  /**
   * `columns` (Create shipment's Ship it yourself box): two columns from `md` up, `lead` beside
   * Tracking number, Courier beside Courier name, Tracking link full width. `stack` (default):
   * one column, as in Add tracking and the unfulfilled card.
   */
  layout?: 'stack' | 'columns'
  /** A field shown before Tracking number (the courier app picker); beside it in `columns`. */
  lead?: ReactNode
  /** Extra classes for the Courier search box (Create shipment gives it the inputs' surface). */
  courierClassName?: string
}

const WEB_LINK = /^https?:\/\/\S+$/i

/** A link being typed letter by letter: read on blur, not at its first eight digits. */
export function typingLink(before: string, after: string): boolean {
  return isTrackingLink(after) && after.length === before.length + 1 && after.startsWith(before)
}

/** The draft with this tracking link; its courier's name is filled while none was typed. */
function withLink(d: TrackingDraft, otherUrl: string): TrackingDraft {
  if (d.otherName.trim() && !d.linkNamed) return { ...d, otherUrl }
  const { courier } = resolveTracking({ trackingUrl: otherUrl })
  return { ...d, otherUrl, otherName: courier ?? '', linkNamed: courier !== null }
}

/** The draft with a link typed as the number: its AWB in the number, the link in the link box. */
function withPastedLink(d: TrackingDraft, text: string): TrackingDraft {
  // The courier stays "Other" unless picked, so the link box shows what was pasted.
  const next = { ...d, courierId: d.picked ? d.courierId : ('other' as const) }
  const { waybill, unreadableLink } = resolveTracking({ trackingNumber: text })
  if (unreadableLink) return { ...next, trackingNumber: text }
  const link = text.trim()
  const given = next.courierId === 'other' && WEB_LINK.test((d.otherUrl ?? '').trim())
  if (given) {
    const named = withLink(next, link)
    return { ...named, trackingNumber: waybill, otherUrl: d.otherUrl }
  }
  return { ...withLink(next, link), trackingNumber: waybill, pastedUrl: link }
}

/** The courier name and tracking link the fulfilment is saved with. */
export function trackingPayload(d: TrackingDraft): {
  courier?: string
  trackingNumber?: string
  trackingUrl?: string
} {
  const typedUrl = ((d.courierId === 'other' ? d.otherUrl : d.pastedUrl) ?? '').trim()
  const r = resolveTracking({
    trackingNumber: d.trackingNumber,
    /* A typed link is used only when it is a web address (the API refuses anything else). */
    trackingUrl: WEB_LINK.test(typedUrl) ? typedUrl : undefined,
    courier: d.courierId === 'other' ? d.otherName : courierById(d.courierId)?.name,
  })
  const { courier } = r
  /* A link with no number in it goes as typed: the server refuses it, rather than the parcel
     going out without tracking. */
  const trackingNumber = r.unreadableLink ? d.trackingNumber.trim() : r.waybill
  const trackingUrl = r.unreadableLink
    ? null
    : (r.trackingUrl ?? (r.waybill ? trackingUrlFor(d.courierId, r.waybill) : null))
  return {
    ...(courier ? { courier } : {}),
    ...(trackingNumber ? { trackingNumber } : {}),
    ...(trackingUrl ? { trackingUrl } : {}),
  }
}

/**
 * Tracking number first, like Shopify: pasting one picks the courier its
 * format belongs to, and the searchable list is always there to change it.
 */
export default function TrackingFields({
  value,
  onChange,
  placeholder,
  layout = 'stack',
  lead,
  courierClassName,
}: TrackingFieldsProps) {
  // Hooks
  const copy = useCopy(orderDetailContent)

  // Event handlers
  const handleNumber = (trackingNumber: string) => {
    // A link pasted as the number goes when the number changes: it was the other parcel's.
    const d =
      value.pastedUrl === undefined
        ? value
        : {
            ...(value.otherUrl === value.pastedUrl ? withLink(value, '') : value),
            pastedUrl: undefined,
          }
    if (isTrackingLink(trackingNumber) && !typingLink(value.trackingNumber, trackingNumber)) {
      onChange(withPastedLink(d, trackingNumber))
      return
    }
    if (value.picked) {
      onChange({ ...d, trackingNumber })
      return
    }
    const guess = detectCourier(trackingNumber)
    onChange({ ...d, trackingNumber, courierId: guess.courier ?? 'other' })
  }

  const handleNumberBlur = () => {
    if (isTrackingLink(value.trackingNumber)) onChange(withPastedLink(value, value.trackingNumber))
  }

  /* Only a link pasted, no number (#2488, 8 Dec 2026): the number is read from the link, since
     the link is saved only with one. The courier stays "Other" so the link is kept; the
     "Could be" hints offer the couriers the number fits. */
  const handleLink = (otherUrl: string) => {
    const awb = value.trackingNumber.trim() ? null : awbFromTrackingUrl(otherUrl)
    const next = { ...withLink(value, otherUrl), pastedUrl: undefined }
    onChange(awb ? { ...next, trackingNumber: awb } : next)
  }

  const handlePick = (courier: Courier | null) => {
    onChange({ ...value, courierId: courier?.id ?? 'other', picked: true })
  }

  // Render logic
  const c = copy.fulfilDialog
  const guess = detectCourier(value.trackingNumber)
  const selected = courierById(value.courierId)
  const detected =
    !value.picked && guess.courier && guess.courier === value.courierId
      ? courierById(guess.courier)
      : null
  const hints = value.courierId === 'other' ? guess.candidates : []
  const linkWithoutNumber = !value.trackingNumber.trim() && !!(value.otherUrl ?? '').trim()
  const { unreadableLink } = resolveTracking({ trackingNumber: value.trackingNumber })
  const link = value.courierId === 'other' ? null : trackingPayload(value).trackingUrl

  const number = (
    <Field>
      <FieldLabel htmlFor="fulfil-tracking">{c.tracking}</FieldLabel>
      <Input
        id="fulfil-tracking"
        className="font-mono"
        value={value.trackingNumber}
        placeholder={placeholder ?? c.trackingPlaceholder}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={unreadableLink || undefined}
        onChange={(e) => handleNumber(e.target.value)}
        onBlur={handleNumberBlur}
      />
      {unreadableLink ? <FieldError>{c.linkNoNumber}</FieldError> : null}
      {detected ? <FieldDescription>{c.detected(detected.name)}</FieldDescription> : null}
      {hints.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-muted-foreground">{c.couldBe}</span>
          {hints.map((id) => (
            <Button
              key={id}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => handlePick(courierById(id))}
            >
              {courierById(id)?.name}
            </Button>
          ))}
        </div>
      ) : null}
    </Field>
  )
  const courier = (
    <Field>
      <FieldLabel htmlFor="fulfil-courier">{c.courier}</FieldLabel>
      <Combobox
        items={COURIERS}
        value={selected}
        onValueChange={handlePick}
        itemToStringLabel={(item: Courier) => item.name}
        isItemEqualToValue={(a: Courier, b: Courier) => a.id === b.id}
        filter={courierMatches}
      >
        <ComboboxInput
          id="fulfil-courier"
          placeholder={c.courierSearch}
          className={cn('w-full', courierClassName)}
        />
        <ComboboxContent>
          <ComboboxEmpty>{c.courierNone}</ComboboxEmpty>
          <ComboboxList>
            {(item: Courier) => (
              <ComboboxItem key={item.id} value={item}>
                {item.name}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {link ? (
        <FieldDescription>
          <a href={link} target="_blank" rel="noreferrer" className="text-link underline">
            {c.openTracking}
          </a>
        </FieldDescription>
      ) : null}
    </Field>
  )
  const courierName =
    value.courierId === 'other' ? (
      <Field>
        <FieldLabel htmlFor="fulfil-courier-name">{c.otherName}</FieldLabel>
        <Input
          id="fulfil-courier-name"
          value={value.otherName}
          maxLength={60}
          placeholder={c.otherNamePlaceholder}
          onChange={(e) => onChange({ ...value, otherName: e.target.value, linkNamed: false })}
        />
      </Field>
    ) : null
  const trackingLink =
    value.courierId === 'other' ? (
      <Field>
        <FieldLabel htmlFor="fulfil-tracking-link">{c.otherUrl}</FieldLabel>
        <Input
          id="fulfil-tracking-link"
          type="url"
          inputMode="url"
          value={value.otherUrl ?? ''}
          maxLength={500}
          placeholder={c.otherUrlPlaceholder}
          onChange={(e) => handleLink(e.target.value)}
        />
        <FieldDescription>
          {linkWithoutNumber ? c.linkNeedsNumber : c.otherUrlHelp}
        </FieldDescription>
      </Field>
    ) : null

  return layout === 'columns' ? (
    <div className="flex flex-col gap-4">
      <div className={cn('grid items-start gap-4', lead ? 'md:grid-cols-2' : null)}>
        {lead}
        {number}
      </div>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {courier}
        {courierName}
      </div>
      {trackingLink}
    </div>
  ) : (
    <div className="flex flex-col gap-4">
      {lead}
      {number}
      {courier}
      {courierName}
      {trackingLink}
    </div>
  )
}
