import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { takePaymentHi } from '@/data/hi/take-payment'
import { takePaymentCopy } from '@/data/take-payment'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { dueOf, linkSentAt, lookFor, orderOf } from '@/lib/draft-payment'
import type { DraftDetail, PaidWith } from '@/lib/draft-types'
import { clock, daysAgo, shortDate } from '@/lib/format'
import { tapHaptic } from '@/lib/motion'
import { queryClient } from '@/lib/query-client'
import { type SuccessKey, showSuccess } from '@/lib/success'
import { useDraft } from './use-draft'
import { useOnce } from './use-once'
import { refreshDrafts } from './use-save-draft'

/** "2:14 pm" today, "19 Dec, 2:14 pm" before. */
export const sentWords = (at: number): string => {
  const when = new Date(at)
  return daysAgo(when) === 0 ? clock(when) : `${shortDate(when)}, ${clock(when)}`
}

/** The order this draft became. `paid` false: it is made, but the money is not written down yet. */
export type MadeOrder = { id: string; number: number; paid: boolean }

/** What may or may not have happened; `paid` is an order meant to be marked as paid. */
type Doubt = 'link' | 'cod' | 'paid'

/**
 * Emails the payment link or makes the order, each at most once per decision. Every call reads the
 * draft first; when an answer never comes, the store is asked what happened and, if that does not
 * settle it, nothing is sent again until "Check again" has.
 */
export function useTakePayment(id: string) {
  const { problems } = useCopy(takePaymentCopy, takePaymentHi)
  const { busy, run } = useOnce()
  const draft = useDraft(id)
  const d = draft.data
  const sent = useQuery({
    queryKey: ['drafts', 'sent', id, d?.draftNumber],
    queryFn: () => (d ? linkSentAt(d) : null),
    enabled: !!d,
    staleTime: 0,
  })
  const [problem, setProblem] = useState<string | null>(null)
  const [doubt, setDoubt] = useState<Doubt | null>(null)
  /** Waits for someone's approval; asking twice would ask them twice. */
  const [queued, setQueued] = useState(false)
  const [linkDone, setLinkDone] = useState(false)
  const [made, setMade] = useState<MadeOrder | null>(null)

  // Helpers
  const keepSent = (at: number | null) =>
    queryClient.setQueryData(['drafts', 'sent', id, d?.draftNumber], at)

  /** `tick` names what worked, for the success tick; without it only a light tap is felt. */
  const finishOrder = (
    order: NonNullable<Awaited<ReturnType<typeof orderOf>>>,
    paid: boolean,
    tick?: SuccessKey,
  ) => {
    setDoubt(null)
    setMade({ id: order.id, number: order.number, paid })
    if (tick) showSuccess(tick, { n: order.number })
    else tapHaptic()
    void refreshDrafts()
    queryClient.invalidateQueries({ queryKey: ['dashboard'] }).catch(() => undefined)
  }

  /** True when the draft is still as the member sees it; says why not otherwise. */
  const stillSame = async (shown: DraftDetail): Promise<boolean> => {
    const now = await api.orders.getDraft({ id })
    queryClient.setQueryData(['drafts', 'get', id], now)
    if (!now) {
      const order = await orderOf(id).catch(() => null)
      if (order) finishOrder(order, true)
      return false
    }
    if (dueOf(now) === dueOf(shown) && now.email === shown.email) return true
    setProblem(problems.changed)
    return false
  }

  const refuse = (err: unknown) => {
    const waits = isQueued(err)
    setQueued(waits)
    setProblem(waits ? problems.queued : (errorMessage(err) ?? problems.failed))
  }

  /** Writes the money down on an order that is made; safe to repeat, since it pays what is left. */
  const record = async (paidWith: PaidWith, tick: SuccessKey) => {
    const order = await orderOf(id)
    if (!order) throw new Error('order not found')
    const left = order.balance.balancePaise
    if (left <= 0) {
      finishOrder(order, true, tick)
      return
    }
    try {
      await api.orders.collectPayment({
        orderId: id,
        amountPaise: left,
        method: 'manual',
        paidWith,
      })
      finishOrder(order, true, tick)
    } catch (err) {
      const now = await orderOf(id).catch(() => null)
      const paid = !!now && now.balance.balancePaise <= 0
      finishOrder(now ?? order, paid, paid ? tick : undefined)
      if (!paid && isQueued(err)) refuse(err)
    }
  }

  const sendLink = () =>
    run(async () => {
      if (!d || doubt || queued) return
      setProblem(null)
      const known = sent.data ?? null
      let before: number | null
      try {
        if (!(await stillSame(d))) return
        before = await linkSentAt(d)
      } catch {
        setProblem(problems.offline)
        return
      }
      keepSent(before)
      if (before !== null && before !== known) {
        setProblem(fill(problems.alreadySent, { at: sentWords(before) }))
        return
      }
      const landed = async () => {
        const at = await linkSentAt(d)
        return at !== null && at !== before ? at : null
      }
      try {
        await api.orders.sendInvoice({ id })
        keepSent((await landed().catch(() => null)) ?? Date.now())
      } catch (err) {
        if (isQueued(err) || !isUnsure(err)) {
          refuse(err)
          return
        }
        const at = await lookFor(landed)
        if (at === null) {
          setDoubt('link')
          setProblem(problems.unsureLink)
          return
        }
        keepSent(at)
      }
      tapHaptic()
      setLinkDone(true)
      void refreshDrafts()
    })

  const makeOrder = (how: { method: 'cod' } | { method: 'manual'; paidWith: PaidWith }) =>
    run(async () => {
      if (!d || doubt || queued) return
      setProblem(null)
      try {
        if (!(await stillSame(d))) return
      } catch {
        setProblem(problems.offline)
        return
      }
      let order: Awaited<ReturnType<typeof orderOf>> = null
      try {
        await api.orders.convertDraft({ id, paymentMethod: how.method })
        order = await lookFor(() => orderOf(id))
      } catch (err) {
        if (isQueued(err)) {
          refuse(err)
          return
        }
        // Refused because it is an order already, or no answer: the store knows which.
        order = await lookFor(() => orderOf(id), isUnsure(err) ? undefined : 0)
        if (!order && !isUnsure(err)) {
          refuse(err)
          return
        }
      }
      if (!order) {
        setDoubt(how.method === 'cod' ? 'cod' : 'paid')
        setProblem(problems.unsureOrder)
        return
      }
      if (how.method === 'cod') {
        finishOrder(order, true, 'orderMade')
        return
      }
      await record(how.paidWith, 'orderPaid').catch(() => finishOrder(order, false))
    })

  /** After an answer that never came: what did the store do? Sends nothing. */
  const check = () =>
    run(async () => {
      if (!d || !doubt) return
      try {
        const order = await orderOf(id)
        if (order) {
          setProblem(null)
          const paid = doubt !== 'paid' || order.balance.balancePaise <= 0
          finishOrder(order, paid, paid ? 'orderMade' : undefined)
          return
        }
        if (doubt === 'link') {
          const at = await linkSentAt(d)
          if (at !== null && at !== (sent.data ?? null)) {
            keepSent(at)
            setDoubt(null)
            setProblem(null)
            setLinkDone(true)
            return
          }
        }
        setProblem(doubt === 'link' ? problems.notSent : problems.notMade)
        setDoubt(null)
      } catch {
        setProblem(doubt === 'link' ? problems.unsureLink : problems.unsureOrder)
      }
    })

  const recordAgain = (paidWith: PaidWith) =>
    run(async () => {
      setProblem(null)
      await record(paidWith, 'markedPaid').catch(() => setProblem(problems.failed))
    })

  return {
    draft,
    sentAt: sent.data ?? null,
    sentKnown: !d || sent.isSuccess || sent.isError,
    busy,
    problem,
    doubt,
    queued,
    linkDone,
    made,
    clearProblem: () => setProblem(null),
    sendLink,
    makeOrder,
    check,
    recordAgain,
  }
}

export type TakePayment = ReturnType<typeof useTakePayment>
