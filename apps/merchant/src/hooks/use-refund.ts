import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { refundHi } from '@/data/hi/refund'
import { refundCopy } from '@/data/refund'
import { api } from '@/lib/api'
import { isQueued, isUnsure } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { money } from '@/lib/format'
import { queryClient } from '@/lib/query-client'
import { clearMark, readMark, saveMark } from '@/lib/refund-mark'
import {
  markOutcome,
  type RefundMark,
  type RefundPayment,
  type RefundWay,
  refundAmount,
  refundablePayments,
} from '@/lib/refund-plan'
import type { HandMethod } from '@/lib/return-types'
import { showSuccess } from '@/lib/success'
import { useOnce } from './use-once'
import { useOrder } from './use-orders'

/** How often the order is read again while a refund's answer is missing. */
const CHECK_MS = 15_000

/** Can the gateways take it back? Asked fresh each time the page opens. */
export function useRefundOptions(orderId: string, enabled: boolean) {
  return useQuery({
    queryKey: ['orders', 'refundOptions', orderId],
    queryFn: () => api.orders.refundOptions({ orderId }),
    enabled,
    staleTime: 0,
  })
}

export type RefundAsk = {
  payment: RefundPayment
  amountPaise: number
  way: RefundWay
  method: HandMethod
  reason: string
}

type Finished = { kind: 'done' | 'queued'; amountPaise: number; way: RefundWay; gateway: string }

/** Everything that shows this order's money. */
const refreshMoney = () =>
  Promise.all(
    [['orders'], ['activity'], ['home'], ['dashboard'], ['customers'], ['returns']].map(
      (queryKey) => queryClient.invalidateQueries({ queryKey }),
    ),
  ).catch(() => undefined)

/**
 * One refund of one order. The order is read again right before it goes, the try is written down
 * on the phone, and it goes out once. Without a clear answer nothing more can be sent until the
 * order itself shows what happened (lib/refund-plan.ts, `markOutcome`).
 */
export function useRefund(orderId: string) {
  const copy = useCopy(refundCopy, refundHi)
  const order = useOrder(orderId)
  const { busy, run } = useOnce()
  const [mark, setMark] = useState<RefundMark | 'unreadable' | null | undefined>(undefined)
  const [finished, setFinished] = useState<Finished | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refused, setRefused] = useState(false)

  useEffect(() => {
    readMark(orderId).then(setMark, () => setMark('unreadable'))
  }, [orderId])

  const { data, dataUpdatedAt, refetch } = order
  const outcome = busy
    ? null
    : mark === 'unreadable'
      ? 'absent'
      : mark && data
        ? markOutcome(mark, data.refunds, dataUpdatedAt)
        : null

  const forget = async () => {
    await clearMark(orderId)
    setMark(null)
  }

  // The order answered for the lost call: it is there, or the gateway turned it down.
  useEffect(() => {
    if (!mark || mark === 'unreadable' || (outcome !== 'done' && outcome !== 'failed')) return
    const payment = data?.payments.find((p) => p.id === mark.paymentId)
    if (outcome === 'done') {
      setFinished({
        kind: 'done',
        amountPaise: mark.amountPaise,
        way: mark.way,
        gateway: payment?.provider ?? '',
      })
      showSuccess('refunded', { amount: money(mark.amountPaise) })
    } else {
      setRefused(true)
    }
    clearMark(orderId)
      .then(() => setMark(null))
      .catch(() => undefined)
    refreshMoney()
  }, [outcome, mark, data, orderId])

  useEffect(() => {
    if (outcome !== 'waiting') return
    const timer = setInterval(() => refetch(), CHECK_MS)
    return () => clearInterval(timer)
  }, [outcome, refetch])

  /** `onSettled` runs once nothing is on its way any more, whatever the answer. */
  const send = (ask: RefundAsk, onSettled: () => void) =>
    run(async () => {
      setError(null)
      setRefused(false)
      const { payment, amountPaise, way } = ask
      // A try from another copy of this page, still without its answer.
      const open = await readMark(orderId).catch(() => 'unreadable' as const)
      if (open) {
        setMark(open)
        onSettled()
        return
      }
      // How the order stands now: somebody else may have refunded it from the computer.
      const fresh = await refetch()
      if (!fresh.isSuccess || !fresh.data) {
        setError(copy.notRead)
        return
      }
      const now = refundablePayments(fresh.data).find((p) => p.id === payment.id) ?? null
      if (now?.leftPaise !== payment.leftPaise || refundAmount(amountPaise, now) === null) {
        setError(copy.changed)
        onSettled()
        return
      }
      const sent: RefundMark = {
        paymentId: payment.id,
        amountPaise,
        way,
        before: fresh.data.refunds.map((r) => r.id),
        at: Date.now(),
      }
      try {
        await saveMark(orderId, sent)
      } catch {
        setError(copy.notSaved)
        return
      }
      setMark(sent)
      const result = { amountPaise, way, gateway: payment.provider }
      try {
        const row = await api.orders.refund({
          paymentId: payment.id,
          amountPaise,
          ...(ask.reason ? { reason: ask.reason } : {}),
          ...(way === 'manual' ? { manual: true, method: ask.method } : {}),
          // Money given as store credit never expires; credit that comes back keeps its own date.
          ...(way === 'store_credit'
            ? { method: 'store_credit' as const, storeCreditExpiresOn: null }
            : {}),
        })
        if (row && row.status !== 'failed') {
          setFinished({ kind: 'done', ...result })
          showSuccess('refunded', { amount: money(amountPaise) })
        } else {
          setError(copy.failed)
        }
        await forget().catch(() => undefined)
      } catch (err) {
        if (isQueued(err)) {
          setFinished({ kind: 'queued', ...result })
          await forget().catch(() => undefined)
        } else if (!isUnsure(err)) {
          setError(errorMessage(err) ?? copy.failed)
          await forget().catch(() => undefined)
        } else {
          // The mark stays, and the page reads the order until it knows. Counted from now, as the
          // call itself may have hung for a while.
          const late = { ...sent, at: Date.now() }
          await saveMark(orderId, late).catch(() => undefined)
          setMark(late)
        }
      }
      onSettled()
      // Not waited for: a page behind this one that loads slowly must not hold back the answer.
      refreshMoney()
    })

  return {
    order,
    mark,
    outcome,
    finished,
    error: refused ? copy.refused : error,
    busy,
    send,
    forget,
    /** The phone has said whether an earlier try still waits for its answer. */
    ready: mark !== undefined,
  }
}
