'use client'

import { cn } from '@commerce/ui/lib/utils'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@commerce/ui/shadcn/dialog'
import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { useRouter } from 'next/navigation'
import { type FormEvent, useRef, useState } from 'react'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import { ACCOUNT_CARD_TITLE } from '@/lib/account-classes'
import { type LeaveReviewResult, leaveReviewAction } from '@/lib/account-review-actions'
import { accountReviewWords } from '@/lib/account-review-words'
import { CK_BUTTON_PRIMARY, CK_BUTTON_SECONDARY, CK_INPUT, CK_LABEL } from '@/lib/checkout-classes'
import AccountError from './account-error'
import ReviewPhotos, { type ReviewPhoto } from './review-photos'
import ReviewStarPicker from './review-star-picker'

type ReviewSheetProps = {
  orderNumber: number
  productId: string
  productTitle: string
  variantTitle: string | null
  imageUrl: string | null
  /** The account's name, prefilled. */
  knownName: string
  /** The Reviews app's photo limit per review. */
  maxPhotos: number
  locale: string
}

/**
 * Phone: a sheet from the bottom with a handle (Figma 1440:16091). From `sm`: a centred dialog
 * (1440:16185). Mounted inside the account's `.ck` frame so it keeps the checkout palette.
 */
const SURFACE =
  'gap-4.5 bg-ck-bg! shadow-[0_1.5rem_3rem_rgb(0_0_0/0.5)] font-ck text-[0.9375rem] text-ck-ink! ring-ck-line! max-h-[92dvh] overflow-y-auto overscroll-contain p-5 pt-2.5 pb-7 max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-t-[1.25rem] max-sm:rounded-b-none sm:max-w-[30rem] sm:rounded-[0.75rem] sm:p-7'

/** "Leave a review" under a delivered item, and the sheet it opens. */
export default function ReviewSheet({
  orderNumber,
  productId,
  productTitle,
  variantTitle,
  imageUrl,
  knownName,
  maxPhotos,
  locale,
}: ReviewSheetProps) {
  // Hooks
  const router = useRouter()
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [frame, setFrame] = useState<HTMLElement | null>(null)
  const [rating, setRating] = useState(0)
  const [photos, setPhotos] = useState<ReviewPhoto[]>([])
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<LeaveReviewResult | null>(null)

  // Event handlers
  const handleOpen = () => {
    setFrame((trigger.current?.closest('.ck') as HTMLElement | null) ?? null)
    setOpen(true)
  }
  const handleOpenChange = (next: boolean) => {
    if (sending) return
    setOpen(next)
    // A sent review shows as "You reviewed this" once the page reloads its data.
    if (!next && result?.ok) router.refresh()
  }
  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (rating === 0) {
      setResult({ ok: false, error: 'rating', field: 'rating' })
      return
    }
    const body = new FormData(event.currentTarget)
    body.set('order_number', String(orderNumber))
    body.set('product_id', productId)
    body.set('rating', String(rating))
    for (const p of photos) body.append('photos', p.token)
    setSending(true)
    setResult(null)
    try {
      setResult(await leaveReviewAction(body))
    } catch {
      setResult({ ok: false, error: 'generic' })
    } finally {
      setSending(false)
    }
  }

  // Render logic
  const copy = accountReviewWords(locale)
  const failed = result && !result.ok ? result : null
  const done = result?.ok ? result.status : null
  const fieldMessage = failed?.field ? copy.errors[failed.error] : null
  const bodyError = failed?.field === 'body' ? fieldMessage : null
  const nameError = failed?.field === 'name' ? fieldMessage : null
  const ratingError = failed?.field === 'rating' ? fieldMessage : null
  const formError = failed && !failed.field ? copy.errors[failed.error] : null

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={handleOpen}
        className={`${CK_BUTTON_SECONDARY} h-10! self-start whitespace-nowrap`}
      >
        <CheckoutIcon name="star" className="size-4" />
        {copy.leave}
      </button>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent
          container={frame}
          overlayClassName="bg-ck-scrim"
          showCloseButton={false}
          className={SURFACE}
        >
          <span
            aria-hidden="true"
            className="mx-auto h-1 w-10 rounded-full bg-ck-line-strong sm:hidden"
          />
          <div className="flex items-center justify-between gap-3 max-sm:justify-center">
            <DialogTitle className={`${ACCOUNT_CARD_TITLE} text-[1.125rem]! sm:text-[1.25rem]!`}>
              {copy.title}
            </DialogTitle>
            <DialogClose
              aria-label={copy.close}
              className="flex size-10 items-center justify-center rounded-ck bg-transparent! p-0! text-ck-muted! outline-none hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] max-sm:hidden"
            >
              <CheckoutIcon name="plus" className="size-5 rotate-45" />
            </DialogClose>
          </div>

          <div className="flex items-center gap-3.5 rounded-ck bg-ck-canvas p-3">
            {imageUrl ? (
              <span className="size-16 shrink-0 overflow-hidden rounded-ck bg-ck-soft">
                {/* biome-ignore lint/performance/noImgElement: product media is on the store's CDN. */}
                <img src={imageUrl} alt="" className="size-full! object-cover" />
              </span>
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
              <p className="text-[0.9375rem] font-semibold wrap-anywhere">{productTitle}</p>
              <p className="text-[0.8125rem] text-ck-muted">
                {copy.meta(variantTitle, orderNumber)}
              </p>
              <span className="rounded-full bg-ck-success-soft px-2.5 py-0.5 text-[0.75rem] font-semibold text-ck-success">
                {copy.delivered}
              </span>
            </div>
          </div>

          {done ? (
            <div className="flex flex-col items-center gap-4 py-2 text-center" role="status">
              <CheckoutIcon name="check" className="size-8 text-ck-success" />
              <p className="text-[1.0625rem] font-semibold">
                {done === 'published' ? copy.thanksLive : copy.thanksHeld}
              </p>
              <DialogClose className={CK_BUTTON_PRIMARY}>{copy.done}</DialogClose>
            </div>
          ) : (
            <form className="flex flex-col gap-4.5" onSubmit={handleSubmit} noValidate>
              <div className="flex flex-col items-center gap-1.5 text-center">
                <p className="font-ck text-[1.375rem] font-bold">{copy.question}</p>
                <DialogDescription className="text-[0.875rem]! text-ck-muted!">
                  {copy.questionHint}
                </DialogDescription>
              </div>
              <div className="flex flex-col items-center gap-2">
                <ReviewStarPicker
                  value={rating}
                  onChange={(n) => {
                    setRating(n)
                    if (failed?.field === 'rating') setResult(null)
                  }}
                  copy={copy}
                  invalid={ratingError !== null}
                  errorId={ratingError ? 'review-rating-error' : undefined}
                  disabled={sending}
                />
                <AccountError id="review-rating-error" message={ratingError} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="review-title" className={CK_LABEL}>
                  {copy.reviewTitle}
                </label>
                <Input
                  id="review-title"
                  name="title"
                  maxLength={150}
                  placeholder={copy.reviewTitlePlaceholder}
                  disabled={sending}
                  className={`${CK_INPUT} h-11`}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="review-body" className={CK_LABEL}>
                  {copy.body}
                </label>
                <Textarea
                  id="review-body"
                  name="body"
                  required
                  maxLength={5000}
                  rows={4}
                  placeholder={copy.bodyPlaceholder}
                  disabled={sending}
                  aria-invalid={bodyError !== null || undefined}
                  aria-describedby={bodyError ? 'review-body-error' : undefined}
                  className={`${CK_INPUT} min-h-25 resize-y py-2.5 leading-normal`}
                />
                <AccountError id="review-body-error" message={bodyError} />
              </div>
              <ReviewPhotos
                photos={photos}
                max={maxPhotos}
                onChange={setPhotos}
                onError={setPhotoError}
                copy={copy}
                disabled={sending}
              />
              <AccountError message={photoError} />
              <div className="flex flex-col gap-1.5">
                <label htmlFor="review-name" className={CK_LABEL}>
                  {copy.name}
                </label>
                <Input
                  id="review-name"
                  name="name"
                  required
                  maxLength={80}
                  autoComplete="name"
                  defaultValue={knownName}
                  disabled={sending}
                  aria-invalid={nameError !== null || undefined}
                  aria-describedby={nameError ? 'review-name-error' : 'review-name-hint'}
                  className={`${CK_INPUT} h-11`}
                />
                <span id="review-name-hint" className="text-[0.8125rem] text-ck-muted">
                  {copy.nameHint}
                </span>
                <AccountError id="review-name-error" message={nameError} />
              </div>
              <AccountError message={formError} />
              <div className="flex gap-3">
                <DialogClose
                  disabled={sending}
                  className={cn(CK_BUTTON_SECONDARY, 'h-12 min-w-0 flex-1 whitespace-nowrap')}
                >
                  {copy.cancel}
                </DialogClose>
                <button
                  type="submit"
                  disabled={sending}
                  className={cn(CK_BUTTON_PRIMARY, 'h-12 min-w-0 flex-1 whitespace-nowrap')}
                >
                  {sending ? (
                    <CheckoutIcon
                      name="spinner"
                      className="size-4 animate-spin motion-reduce:animate-none"
                    />
                  ) : null}
                  {sending ? copy.sending : copy.submit}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
