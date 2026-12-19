/** SOURCE OF TRUTH: outbound message step unit tests — WHAT: a send the suppression list stopped records a skipped message and never runs the step's after-send writes (the abandoned list's "Reminder sent") / WHY: 17 Dec: checkouts showed "Reminder sent" while every channel said "Not sent". No database: the transaction is a recorder. */
import type { StoreTx } from '@commerce/db'
import type { MarketingSend, NotificationChannel } from '@commerce/notifications'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../marketing/send', () => ({ deliverMarketing: vi.fn() }))

import { suppressedError } from '../../email-suppression/guard'
import { deliverMarketing } from '../../marketing/send'
import type { ActionRunInput } from '../executor'
import { messageExecutor, type Planned } from './outbound'

const writes: Record<string, unknown>[] = []
const tx = {
  update: () => ({
    set: (values: Record<string, unknown>) => ({
      where: async () => {
        writes.push(values)
      },
    }),
  }),
} as unknown as StoreTx

function executor(after: () => Promise<void>) {
  const plan: Planned = {
    kind: 'send',
    messageId: 'm1',
    channel: { id: 'ses' } as NotificationChannel,
    messages: [{} as MarketingSend],
    done: { summary: 'Emailed asha@x.in' },
    after,
  }
  return messageExecutor<Record<string, never>>(
    'marketing.send_email',
    async () => plan,
    async () => ({ summary: '', wouldRun: true }),
  )
}

const input = { tx } as unknown as ActionRunInput<Record<string, never>>

beforeEach(() => {
  writes.length = 0
  vi.mocked(deliverMarketing).mockReset()
})

describe('outbound message step', () => {
  it('runs the after-send writes when the message went out', async () => {
    vi.mocked(deliverMarketing).mockResolvedValue({ ok: true, providerRef: 'p1' })
    const after = vi.fn(async () => {})
    const r = await executor(after).run(input)
    expect(after).toHaveBeenCalledTimes(1)
    expect(r.summary).toBe('Emailed asha@x.in')
    expect(writes[0]).toMatchObject({ status: 'sent' })
  })

  it('records a suppressed address as skipped and never marks the cart reminded', async () => {
    vi.mocked(deliverMarketing).mockResolvedValue(suppressedError('hard_bounce'))
    const after = vi.fn(async () => {})
    const r = await executor(after).run(input)
    expect(after).not.toHaveBeenCalled()
    expect(r).toMatchObject({ noop: true, output: { skipped: 'suppressed' } })
    expect(writes[0]).toMatchObject({ status: 'skipped' })
  })
})
