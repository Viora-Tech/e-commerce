/** SOURCE OF TRUTH: tests for how a serial is cleaned, matched and split out of a pasted list */
import { describe, expect, it } from 'vitest'
import { cleanSerial, parseSerialList, serialKey, warrantyDaysLeft } from './rules'

describe('serial rules', () => {
  it('compares serials without spaces or case, and keeps what was scanned', () => {
    expect(serialKey('  hl24k 00871\r\n')).toBe('HL24K00871')
    expect(serialKey('HL24K-00871')).toBe('HL24K-00871')
    expect(cleanSerial(' hl24k 00871\n')).toBe('hl24k 00871')
    expect(serialKey(' \t ')).toBe('')
  })

  it('reads a pasted list, one serial per line or split by commas, without blanks', () => {
    expect(parseSerialList('A1\r\n a 2 \n\n,A3;A4\tA5')).toEqual(['A1', 'a 2', 'A3', 'A4', 'A5'])
    expect(parseSerialList(' \n ')).toEqual([])
  })

  it('counts warranty days on the shop calendar', () => {
    const end = new Date('2027-12-14T18:29:59.999Z') // 14 Dec, end of day in India
    expect(warrantyDaysLeft(end, new Date('2026-12-19T04:00:00Z'))).toBe(360)
    expect(warrantyDaysLeft(end, new Date('2027-12-14T17:00:00Z'))).toBe(0)
    expect(warrantyDaysLeft(end, new Date('2028-01-01T00:00:00Z'))).toBe(0)
  })
})
