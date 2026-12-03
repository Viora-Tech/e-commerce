import { describe, expect, it } from 'vitest'
import {
  dateFromDay,
  invoiceDateMessage,
  invoiceDateProblem,
  invoiceDateRange,
} from '../src/invoice-date'
import { restoreLockOf } from '../src/restore-invoice'

/** Noon IST on a day. */
const ist = (day: string) => new Date(`${day}T12:00:00+05:30`)
/** 3 Dec 2026, 15:00 IST. */
const now = new Date('2026-12-03T15:00:00+05:30')
const n = (number: string, day: string) => ({ number, at: ist(day) })

describe('where a number may be dated in its series', () => {
  it('a number in the middle moves only between its neighbours', () => {
    const range = invoiceDateRange({
      before: n('WM/26-27/101', '2026-12-02'),
      after: n('WM/26-27/103', '2026-12-03'),
      fyStartYear: 2026,
      now,
    })
    expect(range).toMatchObject({ from: '2026-12-02', to: '2026-12-03' })
    expect(invoiceDateProblem(range, '2026-12-02', now)).toBeNull()
    expect(invoiceDateProblem(range, '2026-12-03', now)).toBeNull()
    expect(invoiceDateProblem(range, '2026-12-01', now)).toBe('before_previous')
    expect(invoiceDateMessage('before_previous', range)).toContain('WM/26-27/101')
    expect(invoiceDateMessage('before_previous', range)).toContain('2 Dec 2026')
  })

  it('a later neighbour caps the date', () => {
    const range = invoiceDateRange({
      before: n('A/1', '2026-11-20'),
      after: n('A/3', '2026-11-25'),
      fyStartYear: 2026,
      now,
    })
    expect(range.to).toBe('2026-11-25')
    expect(invoiceDateProblem(range, '2026-11-26', now)).toBe('after_next')
    expect(invoiceDateMessage('after_next', range)).toContain('25 Nov 2026')
  })

  it('the first number in a series is bounded by the start of its financial year', () => {
    const range = invoiceDateRange({
      before: null,
      after: n('A/2', '2026-04-05'),
      fyStartYear: 2026,
      now,
    })
    expect(range).toMatchObject({ from: '2026-04-01', to: '2026-04-05' })
    expect(invoiceDateProblem(range, '2026-04-01', now)).toBeNull()
    expect(invoiceDateProblem(range, '2026-03-31', now)).toBe('other_year')
  })

  it('the last number in a series may move up to today, never the future', () => {
    const range = invoiceDateRange({
      before: n('A/9', '2026-11-30'),
      after: null,
      fyStartYear: 2026,
      now,
    })
    expect(range).toMatchObject({ from: '2026-11-30', to: '2026-12-03' })
    expect(invoiceDateProblem(range, '2026-12-03', now)).toBeNull()
    expect(invoiceDateProblem(range, '2026-12-04', now)).toBe('future')
  })

  it('gives the same 60 seconds of slack as the issue queue around midnight', () => {
    const late = new Date('2026-12-03T23:59:30+05:30')
    const range = invoiceDateRange({ before: null, after: null, fyStartYear: 2026, now: late })
    // 60 s of slack reaches into 4 Dec, as the issue queue allows.
    expect(range.to).toBe('2026-12-04')
    const early = new Date('2026-12-03T23:00:00+05:30')
    expect(invoiceDateProblem(range, '2026-12-04', early)).toBe('future')
  })

  it('cancelled neighbours bound the date like issued ones (the caller passes both)', () => {
    // seriesNeighbours reads issued and cancelled rows alike; the rule only sees dates.
    const range = invoiceDateRange({
      before: n('A/4 (cancelled)', '2026-12-01'),
      after: n('A/6 (cancelled)', '2026-12-02'),
      fyStartYear: 2026,
      now,
    })
    expect(invoiceDateProblem(range, '2026-11-30', now)).toBe('before_previous')
    expect(invoiceDateProblem(range, '2026-12-03', now)).toBe('after_next')
    expect(invoiceDateProblem(range, '2026-12-01', now)).toBeNull()
  })

  it('same-day neighbours leave exactly that day', () => {
    const range = invoiceDateRange({
      before: n('A/1', '2026-12-02'),
      after: n('A/3', '2026-12-02'),
      fyStartYear: 2026,
      now,
    })
    expect(range).toMatchObject({ from: '2026-12-02', to: '2026-12-02' })
    expect(invoiceDateProblem(range, '2026-12-02', now)).toBeNull()
  })

  it('never crosses into another financial year', () => {
    const april = new Date('2027-04-03T12:00:00+05:30')
    const range = invoiceDateRange({
      before: n('A/50', '2027-03-30'),
      after: null,
      fyStartYear: 2026,
      now: april,
    })
    expect(range.to).toBe('2027-03-31')
    expect(invoiceDateProblem(range, '2027-03-31', april)).toBeNull()
    expect(invoiceDateProblem(range, '2027-04-01', april)).toBe('other_year')
    expect(invoiceDateMessage('other_year', range)).toContain('2026-27')
  })

  it('refuses a malformed day', () => {
    const range = invoiceDateRange({ before: null, after: null, fyStartYear: 2026, now })
    expect(invoiceDateProblem(range, '3 Dec', now)).toBe('invalid')
    expect(invoiceDateProblem(range, '2026-13-45', now)).toBe('invalid')
  })

  it('stores today as now and another day as noon IST', () => {
    expect(dateFromDay('2026-12-03', now)).toBe(now)
    expect(dateFromDay('2026-12-02', now).toISOString()).toBe('2026-12-02T06:30:00.000Z')
  })
})

describe('undoing a cancel', () => {
  const row = (over: Partial<Parameters<typeof restoreLockOf>[0]> = {}) => ({
    kind: 'tax_invoice' as const,
    status: 'cancelled' as const,
    source: 'koomerce' as const,
    reportedPeriod: null,
    invoiceDate: new Date('2026-11-20T06:00:00Z'),
    issuedAt: new Date('2026-11-20T06:00:00Z'),
    snapshot: { einvoice: null },
    ...over,
  })
  const open = { filed: false, closed: false, credited: false, otherLive: false }
  const at = new Date('2026-12-03T06:00:00Z')

  it('is allowed while the month is open and before its GSTR-1 due date', () => {
    expect(restoreLockOf(row(), open, at)).toMatchObject({ restorable: true, reason: null })
    expect(restoreLockOf(row(), open, new Date('2026-12-11T19:00:00Z')).reason).toBe('due_passed')
  })

  it('is refused once filed or closed, or when another invoice bills the parcel', () => {
    expect(restoreLockOf(row(), { ...open, filed: true }, at).reason).toBe('filed')
    expect(restoreLockOf(row({ reportedPeriod: '2026-11' }), open, at).reason).toBe('filed')
    expect(restoreLockOf(row(), { ...open, closed: true }, at).reason).toBe('closed')
    expect(restoreLockOf(row(), { ...open, otherLive: true }, at).reason).toBe('other_live')
  })

  it('only applies to a cancelled tax invoice of our own', () => {
    expect(restoreLockOf(row({ status: 'issued' }), open, at).reason).toBe('not_cancelled')
    expect(restoreLockOf(row({ kind: 'credit_note' }), open, at).reason).toBe('not_tax_invoice')
    expect(restoreLockOf(row({ source: 'external' }), open, at).reason).toBe('external')
  })
})
