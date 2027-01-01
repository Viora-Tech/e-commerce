import { describe, expect, it } from 'vitest'
import { readSerialCsv } from './serial-csv'

describe('readSerialCsv', () => {
  it('reads the two columns in any order, with a byte mark, quotes and other columns', () => {
    expect(
      readSerialCsv('\ufeffSerial number,Product,SKU\r\n"SN-1","Mouse, black",M-1\r\n'),
    ).toEqual({ ok: true, rows: [{ sku: 'M-1', serial: 'SN-1' }], incomplete: 0, shortened: 0 })
  })

  it('keeps zeros in front and counts lines with something missing', () => {
    expect(readSerialCsv('sku,serial\nM-1,000871\nM-1,\n,SN-2\n')).toEqual({
      ok: true,
      rows: [{ sku: 'M-1', serial: '000871' }],
      incomplete: 2,
      shortened: 0,
    })
  })

  it('leaves out numbers a spreadsheet shortened', () => {
    expect(readSerialCsv('sku,serial\nM-1,8.90605E+12\nM-1,SN-2E+1\nM-1,12E45\n')).toEqual({
      ok: true,
      rows: [
        { sku: 'M-1', serial: 'SN-2E+1' },
        { sku: 'M-1', serial: '12E45' },
      ],
      incomplete: 0,
      shortened: 1,
    })
    expect(readSerialCsv('sku,serial\nM-1,8.90605E+12')).toEqual({ ok: false, reason: 'shortened' })
  })

  it('says what is wrong with the file', () => {
    expect(readSerialCsv('code,number\nM-1,SN-1')).toEqual({ ok: false, reason: 'columns' })
    expect(readSerialCsv('sku,serial\n')).toEqual({ ok: false, reason: 'rows' })
  })
})
