/**
 * The two app queues' worker code that worker-rs copies (apps/worker-rs/src/jobs/queue_workers/
 * app_events.rs): the run line's fields and order, and when the `failed` listeners run their handler.
 * The expected text is the same as the Rust tests there, so both sides are pinned to one output.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const core = {
  dispatchAppJob: vi.fn(),
  dispatchAppJobFailure: vi.fn(),
  recordAppEventFailure: vi.fn(),
}

vi.mock('@commerce/core', async () => {
  // The real rule (packages/core/src/plugins/events.ts), so the Rust copy is checked against it.
  const { isFinalJobFailure } = await import('../../../packages/core/src/plugins/events')
  return { ...core, isFinalJobFailure }
})
vi.mock('@commerce/core/registries', () => ({ getRegistries: () => ({}), registriesForStore: vi.fn() }))
vi.mock('@commerce/db', () => ({ withStore: vi.fn() }))
vi.mock('@commerce/queue', () => ({ QUEUE_LIMITS: {}, KEEP_FINISHED: {}, fairProcessor: vi.fn(), Worker: vi.fn() }))
vi.mock('./sweeps', () => ({ rustWorkerJobs: () => new Set() }))

const logged: Array<[string, string, unknown]> = []
vi.mock('@commerce/observability/logging', () => ({
  logger: {
    info: (m: string, f: unknown) => logged.push(['info', m, f]),
    warn: (m: string, f: unknown) => logged.push(['warn', m, f]),
  },
}))

const { onAppEventFailed, onAppJobFailed, runAppJob } = await import('./app-events')

const deps = {} as never
const JOB = { storeId: 's1', pluginId: 'invoices', name: 'render-pdf', data: { email: 'a@b.c' } }
const EVENT = { storeId: 's1', event: 'order.paid', orderId: 'o1', pluginId: 'gst-invoices' } as never
const IMPORT = { storeId: 's1', pluginId: 'shopify-import', name: 'run', data: { runId: 'r1' } }

beforeEach(() => {
  logged.length = 0
  for (const f of Object.values(core)) f.mockReset()
})

describe('runAppJob (the run line)', () => {
  it('logs app job done with the fields in the order worker-rs prints them, never the job data', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(1012)
    core.dispatchAppJob.mockResolvedValue({ ran: true })
    expect(await runAppJob(deps, { data: JOB, attemptsMade: 0 })).toEqual({ ran: true })
    now.mockRestore()
    expect(logged).toHaveLength(1)
    const [level, message, fields] = logged[0]!
    expect([level, message]).toEqual(['info', 'app job done'])
    // The same text as app_events.rs `run_line_fields_in_ts_order_without_data`.
    expect(JSON.stringify(fields)).toBe(
      '{"area":"app","jobName":"render-pdf","pluginId":"invoices","storeId":"s1","attempt":1,"ms":12,"outcome":"ok"}',
    )
  })

  it('says no handler when the app has none', async () => {
    core.dispatchAppJob.mockResolvedValue({ ran: false })
    await runAppJob(deps, { data: JOB, attemptsMade: 0 })
    expect(logged[0]?.[2]).toMatchObject({ outcome: 'no handler' })
  })

  it('logs app job failed (warn) with the next attempt number and throws the same error', async () => {
    const boom = new Error('send to a@b.c failed')
    core.dispatchAppJob.mockRejectedValue(boom)
    await expect(runAppJob(deps, { data: JOB, attemptsMade: 2 })).rejects.toBe(boom)
    const [level, message, fields] = logged[0]!
    expect([level, message]).toEqual(['warn', 'app job failed'])
    expect(fields).toMatchObject({ attempt: 3, outcome: 'failed' })
    expect(JSON.stringify(fields)).not.toContain('a@b.c')
  })
})

describe('listeners (the same cases as app_events.rs listener_decision_like_ts)', () => {
  const job = <T>(data: T, attemptsMade: number, attempts?: number) => ({ data, attemptsMade, opts: { attempts } })

  it('skip a failure that will be retried', () => {
    expect(onAppJobFailed(deps, job(IMPORT, 1, 3), new Error('boom'))).toBeUndefined()
    expect(onAppEventFailed(deps, job(EVENT, 2, 3), new Error('boom'))).toBeUndefined()
    expect(core.dispatchAppJobFailure).not.toHaveBeenCalled()
    expect(core.recordAppEventFailure).not.toHaveBeenCalled()
  })

  it('run the handler on the last attempt, with no attempts option, and on a stall-out', async () => {
    core.dispatchAppJobFailure.mockResolvedValue({ ran: true })
    core.recordAppEventFailure.mockResolvedValue(undefined)
    await onAppJobFailed(deps, job(IMPORT, 3, 3), new Error('boom'))
    await onAppJobFailed(deps, job(IMPORT, 1), new Error('boom'))
    await onAppJobFailed(deps, job(IMPORT, 1, 5), new Error('job stalled more than allowable limit'))
    await onAppEventFailed(deps, job(EVENT, 3, 3), new Error('hook threw'))
    expect(core.dispatchAppJobFailure.mock.calls.map((c) => c[2])).toEqual([
      'boom',
      'boom',
      'job stalled more than allowable limit',
    ])
    expect(core.dispatchAppJobFailure.mock.calls[0]?.[1]).toBe(IMPORT)
    expect(core.recordAppEventFailure.mock.calls[0]?.slice(1)).toEqual([EVENT, 'hook threw'])
  })

  it('have nothing to do without job data', () => {
    expect(onAppJobFailed(deps, undefined, new Error('boom'))).toBeUndefined()
    expect(onAppJobFailed(deps, job(undefined as never, 3, 3), new Error('boom'))).toBeUndefined()
  })

  it('log a handler that throws with the fields in the order worker-rs prints them', async () => {
    core.recordAppEventFailure.mockRejectedValue(new Error('db down'))
    core.dispatchAppJobFailure.mockRejectedValue(new Error('db down'))
    await onAppEventFailed(deps, job(EVENT, 3, 3), new Error('boom'))
    await onAppJobFailed(deps, job(IMPORT, 3, 3), new Error('boom'))
    // worker-rs logs the Error as its message (app_events.rs listener_error_lines_in_ts_order).
    const shown = logged.map(([level, m, f]) => {
      const { error, ...rest } = f as { error: Error }
      return [level, m, JSON.stringify({ ...rest, error: error.message })]
    })
    expect(shown).toEqual([
      ['warn', 'app event failure could not be recorded', '{"storeId":"s1","pluginId":"gst-invoices","error":"db down"}'],
      ['warn', 'app job failure handler failed', '{"storeId":"s1","pluginId":"shopify-import","jobName":"run","error":"db down"}'],
    ])
  })
})
